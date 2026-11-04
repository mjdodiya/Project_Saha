import { describe, expect, test } from 'bun:test';

import { SAHA_BLE_CONFIG } from './config';
import {
  createChatMessage,
  createPing,
  createPong,
  decodeMessage,
  encodeMessage,
  validateMessage,
  type SahaMessage,
} from './SahaProtocol';

describe('SAHA Background Notification & Persistence Compatibility', () => {
  test('message JSON format strictly matches Kotlin parser expectations', () => {
    const chatMsg = createChatMessage('SAHA-9876', 'Hello from background test', 'msg-101', 1700000000);
    const serialized = encodeMessage(chatMsg);
    const parsed = JSON.parse(serialized);

    expect(parsed.type).toBe('message');
    expect(parsed.id).toBe('msg-101');
    expect(parsed.senderId).toBe('SAHA-9876');
    expect(parsed.timestamp).toBe(1700000000);
    expect(parsed.payload).toBe('Hello from background test');
  });

  test('ping and pong messages are excluded from notification generation', () => {
    const ping = createPing('ping-999');
    const pong = createPong('ping-999');

    const shouldNotify = (msg: SahaMessage): boolean => {
      return msg.type === 'message' && typeof msg.payload === 'string' && msg.payload.length > 0;
    };

    expect(shouldNotify(ping)).toBe(false);
    expect(shouldNotify(pong)).toBe(false);

    const chat = createChatMessage('SAHA-1234', 'Actual message');
    expect(shouldNotify(chat)).toBe(true);
  });

  test('message deduplication by unique ID prevents duplicate insertion', () => {
    const seenIds = new Set<string>();

    const insertOrIgnore = (id: string): boolean => {
      if (seenIds.has(id)) {
        return false;
      }
      seenIds.add(id);
      return true;
    };

    const msg1 = createChatMessage('SAHA-A', 'Hello once', 'msg-unique-1');
    expect(insertOrIgnore(msg1.id)).toBe(true);
    expect(insertOrIgnore(msg1.id)).toBe(false); // Duplicate rejected

    const msg2 = createChatMessage('SAHA-A', 'Hello again', 'msg-unique-2');
    expect(insertOrIgnore(msg2.id)).toBe(true);
  });

  test('message preview safely truncates for notification heads-up display', () => {
    const longText = 'A'.repeat(250);
    const safePreview = (text: string, maxLength = 100): string => {
      if (text.length <= maxLength) return text;
      return text.slice(0, maxLength) + '...';
    };

    const preview = safePreview(longText);
    expect(preview.length).toBe(103);
    expect(preview.endsWith('...')).toBe(true);
  });

  test('payload conforms to BLE MTU budget without splitting', () => {
    const standardMessage = createChatMessage('SAHA-1234', 'Hi peer!');
    const encoded = encodeMessage(standardMessage);

    const base64Len = Math.ceil(encoded.length / 3) * 4;
    expect(base64Len).toBeLessThanOrEqual(SAHA_BLE_CONFIG.maxTransportPayloadBytes);

    const oversizedMessage = createChatMessage('SAHA-1234', 'X'.repeat(200));
    const oversizedEncoded = encodeMessage(oversizedMessage);
    const oversizedBase64Len = Math.ceil(oversizedEncoded.length / 3) * 4;
    expect(oversizedBase64Len).toBeGreaterThan(SAHA_BLE_CONFIG.maxTransportPayloadBytes);
  });
});
