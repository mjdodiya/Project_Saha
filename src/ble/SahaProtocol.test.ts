import { describe, expect, test } from 'bun:test';

import {
  createChatMessage,
  createPing,
  createPong,
  decodeMessage,
  encodeMessage,
  validateMessage,
} from './SahaProtocol';

describe('SAHA message protocol', () => {
  test('creates and validates a chat message', () => {
    const message = createChatMessage(
      'SAHA-ABCD',
      'Hello',
      'msg-123',
      1788712345,
    );

    expect(message).toEqual({
      type: 'message',
      id: 'msg-123',
      senderId: 'SAHA-ABCD',
      timestamp: 1788712345,
      payload: 'Hello',
    });
    expect(validateMessage(message)).toBe(true);
  });

  test('creates a ping', () => {
    expect(createPing('test-123')).toEqual({ type: 'ping', id: 'test-123' });
  });

  test('creates a pong with the request id', () => {
    expect(createPong('test-123')).toEqual({ type: 'pong', id: 'test-123' });
  });

  test('encodes and decodes a chat message', () => {
    const message = createChatMessage('SAHA-ABCD', 'こんにちは', 'msg-1', 100);

    expect(decodeMessage(encodeMessage(message))).toEqual(message);
  });

  test('rejects missing message fields', () => {
    expect(
      validateMessage({ type: 'message', id: 'msg-1', payload: 'Hello' }),
    ).toBe(false);
    expect(validateMessage({ type: 'ping' })).toBe(false);
  });

  test('rejects unknown message types', () => {
    expect(
      validateMessage({ type: 'broadcast', id: 'msg-1', payload: 'Hello' }),
    ).toBe(false);
  });

  test('rejects extra fields on ping and pong', () => {
    expect(
      validateMessage({ type: 'ping', id: 'test-1', payload: 'unexpected' }),
    ).toBe(false);
    expect(
      validateMessage({ type: 'pong', id: 'test-1', senderId: 'SAHA-ABCD' }),
    ).toBe(false);
  });

  test('rejects malformed JSON payloads', () => {
    expect(() => decodeMessage('{not-json')).toThrow(
      'Invalid SAHA message JSON',
    );
    expect(() =>
      decodeMessage(JSON.stringify({ type: 'message', id: 'msg-1' })),
    ).toThrow('Invalid SAHA message');
  });

  test('rejects invalid constructor values', () => {
    expect(() => createPong('')).toThrow('Invalid SAHA message');
    expect(() => createChatMessage('', 'Hello')).toThrow(
      'Invalid SAHA message',
    );
  });

  test('rejects invalid timestamps and non-string types', () => {
    expect(
      validateMessage({
        type: 'message',
        id: 'msg-1',
        senderId: 'SAHA-1',
        timestamp: -1,
        payload: 'Hi',
      }),
    ).toBe(false);

    expect(
      validateMessage({
        type: 'message',
        id: 'msg-1',
        senderId: 'SAHA-1',
        timestamp: 123.456,
        payload: 'Hi',
      }),
    ).toBe(false);

    expect(
      validateMessage({
        type: 'message',
        id: 'msg-1',
        senderId: 'SAHA-1',
        timestamp: NaN,
        payload: 'Hi',
      }),
    ).toBe(false);

    expect(
      validateMessage({
        type: 'message',
        id: 'msg-1',
        senderId: 'SAHA-1',
        timestamp: Infinity,
        payload: 'Hi',
      }),
    ).toBe(false);

    expect(
      validateMessage({
        type: 'message',
        id: 'msg-1',
        senderId: 'SAHA-1',
        timestamp: 100,
        payload: 12345, // Not a string
      }),
    ).toBe(false);
  });
});
