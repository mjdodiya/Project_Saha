import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { sahaBackgroundService } from '@/ble/SahaBackgroundService';
import {
  ConversationDesign,
  MessagesDesign,
  type ConversationPreview,
} from '@/design/ChatDesign';
import { useBleContext } from '@/hooks/BleContext';

export default function ChatScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    deviceId?: string;
    deviceName?: string;
    conversationId?: string;
    peerNodeId?: string;
    deviceAddress?: string;
  }>();
  const targetDeviceId = params.deviceAddress ?? params.deviceId ?? params.conversationId ?? null;
  const targetDeviceName = params.deviceName ?? params.peerNodeId ?? null;
  const { scanner, peripheral, chat, connectToPeer } = useBleContext();
  const { devices } = scanner;
  const { nodeId: myNodeId } = peripheral;
  const {
    connectionState,
    messages,
    peerIdentity,
    errorMessage,
    sendMessage,
    disconnect,
  } = chat;

  useEffect(() => {
    if (targetDeviceId) {
      void connectToPeer(targetDeviceId, targetDeviceName);
    }
  }, [targetDeviceId, targetDeviceName, connectToPeer]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [storedConversations, setStoredConversations] = useState<
    Array<{ conversationId: string; preview: string; timestamp: number }>
  >([]);

  useEffect(() => {
    if (!targetDeviceId && sahaBackgroundService.isAvailable()) {
      void sahaBackgroundService.getAllStoredConversations().then((list) => {
        setStoredConversations(list);
      });
    }
  }, [targetDeviceId]);

  const displayName = peerIdentity
    ? `Node ${peerIdentity}`
    : targetDeviceName ||
      (targetDeviceId
        ? `Device (${targetDeviceId.slice(-5)})`
        : 'SAHA Broadcast');

  const handleSend = async () => {
    if (!inputText.trim() || isSending) return;
    const message = inputText;
    setInputText('');
    setIsSending(true);
    await sendMessage(message);
    setIsSending(false);
  };

  if (!targetDeviceId) {
    const knownIds = new Set<string>();
    const conversations: ConversationPreview[] = [];

    devices.forEach((device) => {
      knownIds.add(device.id);
      const stored = storedConversations.find(
        (c) => c.conversationId === device.id,
      );
      const deviceMessage = messages.find((message) =>
        message.senderId.includes(device.id.slice(-4)),
      );
      conversations.push({
        id: device.id,
        name: device.name ?? (device.isSahaDevice ? 'SAHA Node' : 'BLE Device'),
        preview:
          deviceMessage?.text ?? stored?.preview ?? 'Start a conversation',
        time: deviceMessage
          ? formatTime(deviceMessage.timestamp)
          : stored
            ? formatTime(stored.timestamp)
            : 'now',
        isActive: device.isSahaDevice,
        onPress: () =>
          router.push({
            pathname: '/chat',
            params: {
              deviceId: device.id,
              deviceName:
                device.name ??
                (device.isSahaDevice ? 'SAHA Node' : 'BLE Device'),
            },
          }),
      });
    });

    storedConversations.forEach((conv) => {
      if (!knownIds.has(conv.conversationId)) {
        conversations.push({
          id: conv.conversationId,
          name: conv.conversationId.startsWith('SAHA-')
            ? conv.conversationId
            : `Node ${conv.conversationId}`,
          preview: conv.preview,
          time: formatTime(conv.timestamp),
          isActive: false,
          onPress: () =>
            router.push({
              pathname: '/chat',
              params: {
                deviceId: conv.conversationId,
                deviceName: conv.conversationId.startsWith('SAHA-')
                  ? conv.conversationId
                  : `Node ${conv.conversationId}`,
              },
            }),
        });
      }
    });

    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <MessagesDesign conversations={conversations} />
      </>
    );
  }

  const connectionLabel =
    connectionState === 'connected'
      ? `Connected as ${myNodeId || 'Me'}`
      : connectionState === 'connecting'
        ? 'Connecting'
        : connectionState === 'discovering'
          ? 'Discovering'
          : 'Disconnected';
  const connectionColor =
    connectionState === 'connected'
      ? '#19B66A'
      : connectionState === 'error'
        ? '#D94B4B'
        : '#E5A526';

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ConversationDesign
        displayName={displayName}
        connectionLabel={connectionLabel}
        connectionColor={connectionColor}
        messages={messages}
        inputText={inputText}
        isSending={isSending}
        isConnecting={
          connectionState === 'connecting' || connectionState === 'discovering'
        }
        errorMessage={errorMessage}
        onBack={() => router.back()}
        onDisconnect={() => void disconnect()}
        onReconnect={() => void connectToPeer(targetDeviceId, targetDeviceName)}
        onInputChange={setInputText}
        onSend={() => void handleSend()}
      />
    </>
  );
}

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}
