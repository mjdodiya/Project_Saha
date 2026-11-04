import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type {
  Characteristic,
  Device,
  Subscription,
} from 'react-native-ble-plx';

import { decodeBase64, encodeBase64 } from '@/ble/BleConnection';
import { bleManager } from '@/ble/BleManager';
import {
  IDENTITY_CHARACTERISTIC_UUID,
  RX_CHARACTERISTIC_UUID,
  SAHA_BLE_CONFIG,
  SAHA_SERVICE_UUID,
  TX_CHARACTERISTIC_UUID,
} from '@/ble/config';
import { sahaBackgroundService } from '@/ble/SahaBackgroundService';
import { sahaBlePeripheral } from '@/ble/SahaBlePeripheral';
import {
  createChatMessage,
  decodeMessage,
  encodeMessage,
} from '@/ble/SahaProtocol';
import type { ChatConnectionState, ChatMessage } from '@/ble/types';

export function useBleChat(
  targetDeviceId?: string | null,
  targetDeviceName?: string | null,
) {
  const [connectionState, setConnectionState] =
    useState<ChatConnectionState>('disconnected');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [peerIdentity, setPeerIdentity] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const connectedDeviceRef = useRef<Device | null>(null);
  const txSubscriptionRef = useRef<Subscription | null>(null);
  const disconnectSubscriptionRef = useRef<Subscription | null>(null);
  const peerIdentityRef = useRef<string | null>(null);
  const connectionStateRef = useRef<ChatConnectionState>('disconnected');
  const connectionAttemptRef = useRef(0);
  const connectionInFlightRef = useRef(false);
  const localNodeIdRef = useRef('UNKNOWN');
  const seenMessageIdsRef = useRef(new Set<string>());
  const activePeerIdRef = useRef<string | null>(targetDeviceId || null);

  const updateConnectionState = useCallback((state: ChatConnectionState) => {
    connectionStateRef.current = state;
    setConnectionState(state);
  }, []);

  // Helper to add a message to chat history state with deduplication
  const addMessage = useCallback(
    ({
      id,
      senderId,
      receiverId,
      content,
      isSelf,
      status,
      timestamp,
    }: {
      id: string;
      senderId: string;
      receiverId: string;
      content: string;
      isSelf: boolean;
      status: ChatMessage['status'];
      timestamp?: number;
    }) => {
      if (seenMessageIdsRef.current.has(id)) return;
      seenMessageIdsRef.current.add(id);

      console.log(
        `[SAHA-BLE][CHAT] Adding message to state - ID: ${id}, Sender: ${senderId}, IsSelf: ${isSelf}`,
      );
      const newMessage: ChatMessage = {
        id,
        senderId,
        receiverId,
        content,
        text: content,
        timestamp: timestamp ?? Date.now(),
        isSelf,
        status,
      };
      setMessages((prev) => [...prev, newMessage]);
    },
    [],
  );

  // Load persisted messages from SQLite for a conversation
  const loadStoredMessages = useCallback(
    async (peerId: string) => {
      if (!sahaBackgroundService.isAvailable()) return;
      try {
        const stored = await sahaBackgroundService.getStoredMessages(peerId);
        if (stored && stored.length > 0) {
          stored.forEach((msg) => {
            addMessage({
              id: msg.id,
              senderId: msg.senderId,
              receiverId: msg.receiverId,
              content: msg.content || msg.text,
              isSelf: msg.isSelf,
              status: msg.status,
              timestamp: msg.timestamp,
            });
          });
        }
      } catch (err) {
        console.log('[SAHA-BLE][CHAT] Error loading stored messages:', err);
      }
    },
    [addMessage],
  );

  // Sync foreground state with native service for notification suppression
  useEffect(() => {
    const handleAppStateChange = (nextAppState: string) => {
      const isForeground = nextAppState === 'active';
      sahaBackgroundService.setAppForegroundState(
        isForeground,
        activePeerIdRef.current,
      );
    };

    const sub = AppState.addEventListener('change', handleAppStateChange);
    sahaBackgroundService.setAppForegroundState(
      AppState.currentState === 'active',
      activePeerIdRef.current,
    );

    return () => {
      sub.remove();
      sahaBackgroundService.setAppForegroundState(false, null);
    };
  }, []);

  // Update active peer ref and load database history when peer changes
  useEffect(() => {
    activePeerIdRef.current = targetDeviceId || null;
    sahaBackgroundService.setAppForegroundState(
      AppState.currentState === 'active',
      targetDeviceId || null,
    );

    if (targetDeviceId) {
      void loadStoredMessages(targetDeviceId);
    }
  }, [targetDeviceId, loadStoredMessages]);

  // Disconnect central session cleanly
  const disconnect = useCallback(async () => {
    connectionAttemptRef.current += 1;
    connectionInFlightRef.current = false;
    console.log('[SAHA-BLE][CENTRAL] Disconnecting BLE chat session...');

    if (sahaBackgroundService.isAvailable()) {
      await sahaBackgroundService.disconnectCentral();
    }

    if (txSubscriptionRef.current) {
      const subscription = txSubscriptionRef.current;
      txSubscriptionRef.current = null;
      subscription.remove();
    }
    if (disconnectSubscriptionRef.current) {
      disconnectSubscriptionRef.current.remove();
      disconnectSubscriptionRef.current = null;
    }
    const connectedDevice = connectedDeviceRef.current;
    connectedDeviceRef.current = null;
    if (connectedDevice) {
      try {
        await connectedDevice.cancelConnection();
      } catch (err) {
        console.log('[SAHA-BLE][CENTRAL] Disconnect warning/error:', err);
      }
    }
    updateConnectionState('disconnected');
  }, [updateConnectionState]);

  // Connect as Central to target peripheral device
  const connectToPeer = useCallback(
    async (deviceId: string, deviceName?: string | null) => {
      activePeerIdRef.current = deviceId;
      sahaBackgroundService.setAppForegroundState(
        AppState.currentState === 'active',
        deviceId,
      );
      void loadStoredMessages(deviceId);

      if (connectionInFlightRef.current || connectedDeviceRef.current) {
        return;
      }

      const attemptId = connectionAttemptRef.current + 1;
      connectionAttemptRef.current = attemptId;
      connectionInFlightRef.current = true;
      peerIdentityRef.current = null;
      setPeerIdentity(null);
      setErrorMessage(null);
      updateConnectionState('connecting');

      console.log(
        `[SAHA-BLE][CENTRAL] Initiating BLE connection to peripheral: ${deviceId}`,
      );

      // On Android, use native foreground Central manager for background resilience
      // Native Central is the single owner of Central GATT client connections.
      if (sahaBackgroundService.isAvailable()) {
        try {
          const result = await sahaBackgroundService.connectCentral(deviceId);
          if (result.state === 'connected' || (result.state as string) === 'ready') {
            updateConnectionState('connected');
            if (result.peerIdentity) {
              peerIdentityRef.current = result.peerIdentity;
              setPeerIdentity(result.peerIdentity);
            }
          } else if (result.state === 'error') {
            setErrorMessage(result.error || 'Connection failed');
            updateConnectionState('error');
          }
          connectionInFlightRef.current = false;
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Native central connect failed';
          console.log('[SAHA-BLE][CENTRAL] Native central connect error:', err);
          setErrorMessage(msg);
          updateConnectionState('error');
          connectionInFlightRef.current = false;
          return;
        }
      }

      // Fallback to react-native-ble-plx
      const rawManager = bleManager.getNativeManager();
      if (!rawManager) {
        const err = 'Native BLE manager is unavailable';
        setErrorMessage(err);
        updateConnectionState('error');
        connectionInFlightRef.current = false;
        return;
      }

      try {
        const device = await rawManager.connectToDevice(deviceId, {
          timeout: 10000,
        });
        if (connectionAttemptRef.current !== attemptId) {
          await device.cancelConnection();
          return;
        }
        connectedDeviceRef.current = device;

        try {
          await bleManager.requestMtu(device, SAHA_BLE_CONFIG.requestedMtu);
        } catch (error) {
          console.log('[SAHA-BLE][CENTRAL] MTU request skipped', error);
        }

        updateConnectionState('discovering');
        await device.discoverAllServicesAndCharacteristics();

        try {
          const identityChar: Characteristic =
            await device.readCharacteristicForService(
              SAHA_SERVICE_UUID,
              IDENTITY_CHARACTERISTIC_UUID,
            );
          if (identityChar.value) {
            const identity = decodeBase64(identityChar.value);
            peerIdentityRef.current = identity;
            setPeerIdentity(identity);
          }
        } catch (readErr) {
          console.log('[SAHA-BLE][CENTRAL] Identity characteristic read skipped', readErr);
        }

        txSubscriptionRef.current?.remove();
        txSubscriptionRef.current = device.monitorCharacteristicForService(
          SAHA_SERVICE_UUID,
          TX_CHARACTERISTIC_UUID,
          (error, characteristic) => {
            if (error) {
              console.log('[SAHA-BLE][CENTRAL][TX] Notification subscription error:', error.message);
              return;
            }
            if (characteristic?.value) {
              const decodedText = decodeBase64(characteristic.value);
              const protocolMessage = decodeMessage(decodedText);
              if (protocolMessage.type !== 'message') return;

              addMessage({
                id: protocolMessage.id,
                senderId: protocolMessage.senderId,
                receiverId: localNodeIdRef.current,
                content: protocolMessage.payload,
                isSelf: false,
                status: 'received',
                timestamp: protocolMessage.timestamp * 1000,
              });
            }
          },
        );

        disconnectSubscriptionRef.current?.remove();
        disconnectSubscriptionRef.current = rawManager.onDeviceDisconnected(
          deviceId,
          (error) => {
            if (connectionAttemptRef.current !== attemptId) return;
            connectionInFlightRef.current = false;
            setErrorMessage(error ? `Connection lost: ${error.message}` : 'Connection lost');
            connectedDeviceRef.current = null;
            txSubscriptionRef.current?.remove();
            txSubscriptionRef.current = null;
            disconnectSubscriptionRef.current?.remove();
            disconnectSubscriptionRef.current = null;
            updateConnectionState('disconnected');
          },
        );

        if (connectionAttemptRef.current !== attemptId) {
          txSubscriptionRef.current?.remove();
          txSubscriptionRef.current = null;
          await device.cancelConnection();
          connectedDeviceRef.current = null;
          return;
        }

        updateConnectionState('connected');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to connect to BLE device';
        if (connectionAttemptRef.current === attemptId) {
          txSubscriptionRef.current?.remove();
          txSubscriptionRef.current = null;
          disconnectSubscriptionRef.current?.remove();
          disconnectSubscriptionRef.current = null;
          const failedDevice = connectedDeviceRef.current;
          connectedDeviceRef.current = null;
          if (failedDevice) {
            try {
              await failedDevice.cancelConnection();
            } catch {}
          }
          setErrorMessage(msg);
          updateConnectionState('error');
        }
      } finally {
        if (connectionAttemptRef.current === attemptId) {
          connectionInFlightRef.current = false;
        }
      }
    },
    [addMessage, updateConnectionState, loadStoredMessages],
  );

  // Single unified listener for all incoming messages (both Central and Peripheral native receive paths)
  useEffect(() => {
    if (!sahaBackgroundService.isAvailable()) return;

    const messageSub = sahaBackgroundService.onMessageReceived((msg) => {
      addMessage({
        id: msg.id,
        senderId: msg.senderId,
        receiverId: msg.receiverId || localNodeIdRef.current,
        content: msg.content || msg.text,
        isSelf: false,
        status: 'received',
        timestamp: msg.timestamp,
      });
    });

    const stateSub = sahaBackgroundService.onCentralStateChange((event) => {
      if (event.state === 'connected' || (event.state as string) === 'ready') {
        updateConnectionState('connected');
        if (event.peerIdentity) {
          peerIdentityRef.current = event.peerIdentity;
          setPeerIdentity(event.peerIdentity);
        }
      } else if (event.state === 'connecting') {
        updateConnectionState('connecting');
      } else if (event.state === 'discovering' || (event.state as string) === 'configuring') {
        updateConnectionState('discovering');
      } else if (event.state === 'error') {
        updateConnectionState('error');
        setErrorMessage(event.error || 'Connection error');
      } else if (event.state === 'disconnected') {
        updateConnectionState('disconnected');
        peerIdentityRef.current = null;
        setPeerIdentity(null);
      }
    });

    return () => {
      messageSub.remove();
      stateSub.remove();
    };
  }, [addMessage, updateConnectionState]);

  useEffect(() => {
    void sahaBlePeripheral.getNodeId().then((nodeId) => {
      localNodeIdRef.current = nodeId;
    });
  }, []);

  // Connect to target device on mount if provided
  useEffect(() => {
    let connectTimer: ReturnType<typeof setTimeout> | null = null;

    if (targetDeviceId) {
      connectTimer = setTimeout(() => {
        void connectToPeer(targetDeviceId, targetDeviceName);
      }, 0);
    }

    return () => {
      if (connectTimer) clearTimeout(connectTimer);
      // NOTE: We intentionally do NOT call disconnect() on unmount
      // so the background connection stays active when leaving the screen!
    };
  }, [targetDeviceId, targetDeviceName, connectToPeer]);

  // Send message over BLE
  const sendMessage = useCallback(
    async (text: string): Promise<boolean> => {
      if (!text.trim()) {
        return false;
      }

      const trimmedText = text.trim();
      const outgoingMessage = createChatMessage(
        localNodeIdRef.current,
        trimmedText,
      );
      const receiverId =
        peerIdentityRef.current || targetDeviceName || targetDeviceId || 'peer';

      const addFailedMessage = (message: string) => {
        setErrorMessage(message);
        addMessage({
          id: outgoingMessage.id,
          senderId: outgoingMessage.senderId,
          receiverId,
          content: outgoingMessage.payload,
          isSelf: true,
          status: 'failed',
          timestamp: outgoingMessage.timestamp * 1000,
        });
      };

      if (
        connectionStateRef.current === 'connecting' ||
        connectionStateRef.current === 'discovering'
      ) {
        addFailedMessage('Cannot send while connecting');
        return false;
      }

      const serializedMessage = encodeMessage(outgoingMessage);

      // 1. On Android, route exclusively through native Central or Peripheral manager
      if (sahaBackgroundService.isAvailable()) {
        const centralSent = await sahaBackgroundService.sendCentralMessage(serializedMessage);
        if (centralSent) {
          await sahaBackgroundService.saveMessage({
            id: outgoingMessage.id,
            conversationId: receiverId,
            senderId: outgoingMessage.senderId,
            receiverId,
            content: outgoingMessage.payload,
            text: outgoingMessage.payload,
            timestamp: outgoingMessage.timestamp * 1000,
            isSelf: true,
            status: 'sent',
          });
          addMessage({
            id: outgoingMessage.id,
            senderId: outgoingMessage.senderId,
            receiverId,
            content: outgoingMessage.payload,
            isSelf: true,
            status: 'sent',
            timestamp: outgoingMessage.timestamp * 1000,
          });
          return true;
        }

        // Peripheral Mode: send TX notification to connected Centrals
        if (sahaBlePeripheral.isAvailable()) {
          const success = await sahaBlePeripheral.sendNotification(serializedMessage);
          if (success) {
            await sahaBackgroundService.saveMessage({
              id: outgoingMessage.id,
              conversationId: receiverId,
              senderId: outgoingMessage.senderId,
              receiverId,
              content: outgoingMessage.payload,
              text: outgoingMessage.payload,
              timestamp: outgoingMessage.timestamp * 1000,
              isSelf: true,
              status: 'sent',
            });
            addMessage({
              id: outgoingMessage.id,
              senderId: outgoingMessage.senderId,
              receiverId,
              content: outgoingMessage.payload,
              isSelf: true,
              status: 'sent',
              timestamp: outgoingMessage.timestamp * 1000,
            });
            return true;
          }
        }

        addFailedMessage('Failed to send message: no active BLE connection');
        return false;
      }

      // 2. Fallback to react-native-ble-plx for non-native / test environments
      if (
        connectedDeviceRef.current &&
        connectionStateRef.current === 'connected'
      ) {
        try {
          const base64Payload = encodeBase64(serializedMessage);
          if (base64Payload.length > SAHA_BLE_CONFIG.maxTransportPayloadBytes) {
            addFailedMessage('Message is too large for the current BLE payload limit');
            return false;
          }

          await connectedDeviceRef.current.writeCharacteristicWithResponseForService(
            SAHA_SERVICE_UUID,
            RX_CHARACTERISTIC_UUID,
            base64Payload,
          );

          addMessage({
            id: outgoingMessage.id,
            senderId: outgoingMessage.senderId,
            receiverId,
            content: outgoingMessage.payload,
            isSelf: true,
            status: 'sent',
            timestamp: outgoingMessage.timestamp * 1000,
          });
          return true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to send RX write';
          addFailedMessage(`Send failed: ${msg}`);
          return false;
        }
      }

      addFailedMessage('No active BLE connection to send message');
      return false;
    },
    [addMessage, targetDeviceId, targetDeviceName],
  );

  return {
    connectionState,
    messages,
    peerIdentity,
    errorMessage,
    sendMessage,
    connectToPeer,
    disconnect,
    isConnected:
      connectionState === 'connected' ||
      (!targetDeviceId && sahaBlePeripheral.isAvailable()),
  };
}
