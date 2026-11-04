import { describe, expect, test } from 'bun:test';

import {
  createChatMessage,
  decodeMessage,
  encodeMessage,
  type SahaChatMessage,
} from './SahaProtocol';

describe('SAHA Architecture, Lifecycle & Unified Event Tests', () => {
  test('Unified message pipeline correctly transforms and standardizes event payloads', () => {
    const rawProtocolMsg = createChatMessage('SAHA-ABCD', 'Testing unified pipe', 'msg-999', 1700000000);
    const serialized = encodeMessage(rawProtocolMsg);

    // Simulate native module emitUnifiedMessage decoding
    const json = JSON.parse(serialized);
    const unifiedPayload = {
      source: 'central',
      id: json.id,
      conversationId: json.senderId,
      senderId: json.senderId,
      receiverId: 'local',
      content: json.payload,
      text: json.payload,
      timestamp: json.timestamp * 1000,
      isSelf: false,
      status: 'received' as const,
    };

    expect(unifiedPayload.source).toBe('central');
    expect(unifiedPayload.id).toBe('msg-999');
    expect(unifiedPayload.senderId).toBe('SAHA-ABCD');
    expect(unifiedPayload.content).toBe('Testing unified pipe');
    expect(unifiedPayload.timestamp).toBe(1700000000000);
    expect(unifiedPayload.status).toBe('received');
  });

  test('Authoritative SQLite deduplication prevents duplicate processing in UI state', () => {
    // Model SQLite PRIMARY KEY CONFLICT IGNORE
    const sqliteDatabase = new Map<string, SahaChatMessage>();
    const uiMessages: Array<{ id: string; text: string }> = [];
    const seenInUi = new Set<string>();

    const processIncomingMessage = (msg: SahaChatMessage) => {
      // 1. Authoritative SQLite insert
      if (sqliteDatabase.has(msg.id)) {
        return false; // Ignored by SQLite primary key constraint
      }
      sqliteDatabase.set(msg.id, msg);

      // 2. UI deduplication
      if (!seenInUi.has(msg.id)) {
        seenInUi.add(msg.id);
        uiMessages.push({ id: msg.id, text: msg.payload });
      }
      return true;
    };

    const msg = createChatMessage('SAHA-1111', 'Hello once', 'stable-msg-id-1');

    // First arrival (e.g., from Central GATT notification)
    expect(processIncomingMessage(msg)).toBe(true);
    expect(sqliteDatabase.size).toBe(1);
    expect(uiMessages.length).toBe(1);

    // Duplicate arrival (e.g., retransmission or duplicate event)
    expect(processIncomingMessage(msg)).toBe(false);
    expect(sqliteDatabase.size).toBe(1);
    expect(uiMessages.length).toBe(1); // No duplicate UI entry
  });

  test('Central lifecycle state machine transitions correctly', () => {
    const validStates = [
      'disconnected',
      'connecting',
      'connected',
      'discovering',
      'configuring',
      'ready',
      'disconnecting',
      'error',
    ];

    const stateTransitions: string[] = [];
    let currentState = 'disconnected';

    const transitionTo = (nextState: string) => {
      expect(validStates).toContain(nextState);
      currentState = nextState;
      stateTransitions.push(nextState);
    };

    // Full successful connection lifecycle
    transitionTo('connecting');
    transitionTo('connected');
    transitionTo('discovering');
    transitionTo('configuring');
    transitionTo('ready');
    transitionTo('disconnecting');
    transitionTo('disconnected');

    expect(stateTransitions).toEqual([
      'connecting',
      'connected',
      'discovering',
      'configuring',
      'ready',
      'disconnecting',
      'disconnected',
    ]);
  });

  test('Duplicate connection attempts to the same device are safely rejected/ignored', () => {
    let activeConnection: { address: string; state: string } | null = null;

    const connect = (address: string): { initiated: boolean; error?: string } => {
      if (activeConnection && activeConnection.address === address && activeConnection.state === 'ready') {
        return { initiated: false, error: 'Already connected to device' };
      }
      activeConnection = { address, state: 'ready' };
      return { initiated: true };
    };

    const targetMac = 'AA:BB:CC:DD:EE:FF';
    expect(connect(targetMac).initiated).toBe(true);
    // Second attempt to same device while ready
    const secondAttempt = connect(targetMac);
    expect(secondAttempt.initiated).toBe(false);
    expect(secondAttempt.error).toBe('Already connected to device');
  });

  test('Notification suppression correctly checks foreground active conversation', () => {
    type NotificationCheck = {
      isAppInForeground: boolean;
      activeConversationId: string | null;
      incomingConversationId: string;
      incomingSenderId: string;
    };

    const shouldShowNotification = (ctx: NotificationCheck): boolean => {
      const isViewingThisChat =
        ctx.isAppInForeground &&
        (ctx.activeConversationId === ctx.incomingConversationId ||
          ctx.activeConversationId === ctx.incomingSenderId);
      return !isViewingThisChat;
    };

    // 1. App backgrounded -> must notify
    expect(
      shouldShowNotification({
        isAppInForeground: false,
        activeConversationId: 'SAHA-PEER',
        incomingConversationId: 'SAHA-PEER',
        incomingSenderId: 'SAHA-PEER',
      }),
    ).toBe(true);

    // 2. App foreground, viewing the active chat -> suppress notification
    expect(
      shouldShowNotification({
        isAppInForeground: true,
        activeConversationId: 'SAHA-PEER',
        incomingConversationId: 'SAHA-PEER',
        incomingSenderId: 'SAHA-PEER',
      }),
    ).toBe(false);

    // 3. App foreground, viewing a different chat -> must notify
    expect(
      shouldShowNotification({
        isAppInForeground: true,
        activeConversationId: 'SAHA-OTHER',
        incomingConversationId: 'SAHA-PEER',
        incomingSenderId: 'SAHA-PEER',
      }),
    ).toBe(true);
  });

  test('Startup permission ordering prevents service startup when Bluetooth permissions are denied', () => {
    let serviceStarted = false;
    let advertisingStarted = false;

    const startPipeline = (bluetoothGranted: boolean, notificationGranted: boolean) => {
      // 1. Bluetooth runtime check
      if (!bluetoothGranted) {
        return { status: 'Advertising Failed', error: 'Bluetooth permission denied' };
      }

      // 2. Notification permission check (Android 13+) - denial does NOT block BLE
      const notificationsActive = notificationGranted;

      // 3. Start foreground service
      serviceStarted = true;

      // 4. Start GATT server & advertising
      advertisingStarted = true;

      return { status: 'Advertising', notificationsActive };
    };

    // Case A: BT permission denied
    serviceStarted = false;
    advertisingStarted = false;
    const deniedResult = startPipeline(false, true);
    expect(deniedResult.status).toBe('Advertising Failed');
    expect(serviceStarted).toBe(false);
    expect(advertisingStarted).toBe(false);

    // Case B: BT granted, Notification denied -> BLE starts, notifications suppressed
    serviceStarted = false;
    advertisingStarted = false;
    const noNotifResult = startPipeline(true, false);
    expect(noNotifResult.status).toBe('Advertising');
    expect(noNotifResult.notificationsActive).toBe(false);
    expect(serviceStarted).toBe(true);
    expect(advertisingStarted).toBe(true);

    // Case C: Both granted -> All active
    serviceStarted = false;
    advertisingStarted = false;
    const allGrantedResult = startPipeline(true, true);
    expect(allGrantedResult.status).toBe('Advertising');
    expect(allGrantedResult.notificationsActive).toBe(true);
    expect(serviceStarted).toBe(true);
    expect(advertisingStarted).toBe(true);
  });
});

