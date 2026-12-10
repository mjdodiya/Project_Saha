/**
 * Versioned, bounded framing for bytes carried over SAHA's BLE RX/TX GATT
 * characteristics. This module has no React Native or cryptographic dependency.
 */
export const BLE_FRAME_VERSION = 1;
export const BLE_FRAME_HEADER_BYTES = 12;
export const BLE_FRAME_MAX_FRAGMENT_PAYLOAD_BYTES = 180;
export const BLE_FRAME_MAX_FRAGMENTS = 64;
export const BLE_FRAME_MAX_MESSAGE_BYTES = 8 * 1024;
export const BLE_FRAME_MAX_ASSEMBLIES_PER_PEER = 16;
export const BLE_FRAME_ASSEMBLY_TTL_MS = 30_000;

const FRAME_MAGIC = 0x53; // "S" for SAHA
const RESERVED_HEADER_BYTES = 2;

export type BleFrame = {
  messageId: number;
  fragmentIndex: number;
  fragmentCount: number;
  payload: Uint8Array;
};

export type ReassemblyResult =
  | { status: "pending" | "duplicate" | "dropped-limit" | "expired" }
  | { status: "complete"; messageId: number; payload: Uint8Array };

type Assembly = {
  fragmentCount: number;
  fragments: Map<number, Uint8Array>;
  receivedBytes: number;
  updatedAt: number;
};

/** Splits an opaque message into independently validated BLE frames. */
export function fragmentBleMessage(
  messageId: number,
  payload: Uint8Array,
  maxFragmentPayloadBytes = BLE_FRAME_MAX_FRAGMENT_PAYLOAD_BYTES,
): Uint8Array[] {
  assertMessageId(messageId);
  assertFragmentPayloadLimit(maxFragmentPayloadBytes);
  if (payload.length === 0 || payload.length > BLE_FRAME_MAX_MESSAGE_BYTES) {
    throw new RangeError("BLE message payload must contain 1 to 8192 bytes");
  }

  const fragmentCount = Math.ceil(payload.length / maxFragmentPayloadBytes);
  if (fragmentCount > BLE_FRAME_MAX_FRAGMENTS) {
    throw new RangeError("BLE message requires too many fragments");
  }

  const frames: Uint8Array[] = [];
  for (let fragmentIndex = 0; fragmentIndex < fragmentCount; fragmentIndex++) {
    const start = fragmentIndex * maxFragmentPayloadBytes;
    frames.push(
      encodeBleFrame({
        messageId,
        fragmentIndex,
        fragmentCount,
        payload: payload.slice(start, start + maxFragmentPayloadBytes),
      }),
    );
  }
  return frames;
}

export function encodeBleFrame(frame: BleFrame): Uint8Array {
  assertFrame(frame);
  const encoded = new Uint8Array(BLE_FRAME_HEADER_BYTES + frame.payload.length);
  const view = new DataView(encoded.buffer);
  encoded[0] = FRAME_MAGIC;
  encoded[1] = BLE_FRAME_VERSION;
  view.setUint32(2, frame.messageId, false);
  encoded[6] = frame.fragmentIndex;
  encoded[7] = frame.fragmentCount;
  view.setUint16(8, frame.payload.length, false);
  // Bytes 10-11 are reserved for an incompatible future version and must be 0.
  encoded[10] = 0;
  encoded[11] = 0;
  encoded.set(frame.payload, BLE_FRAME_HEADER_BYTES);
  return encoded;
}

export function decodeBleFrame(encoded: Uint8Array): BleFrame {
  if (encoded.length < BLE_FRAME_HEADER_BYTES) {
    throw new RangeError("BLE frame is shorter than its header");
  }
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  if (encoded[0] !== FRAME_MAGIC || encoded[1] !== BLE_FRAME_VERSION) {
    throw new TypeError("Unsupported BLE frame magic or version");
  }
  if (
    encoded[10] !== 0 ||
    encoded[11] !== 0 ||
    RESERVED_HEADER_BYTES !== 2
  ) {
    throw new TypeError("BLE frame reserved bytes must be zero");
  }

  const payloadLength = view.getUint16(8, false);
  if (
    payloadLength === 0 ||
    payloadLength > BLE_FRAME_MAX_FRAGMENT_PAYLOAD_BYTES ||
    encoded.length !== BLE_FRAME_HEADER_BYTES + payloadLength
  ) {
    throw new RangeError("BLE frame has an invalid payload length");
  }

  const frame: BleFrame = {
    messageId: view.getUint32(2, false),
    fragmentIndex: encoded[6]!,
    fragmentCount: encoded[7]!,
    payload: encoded.slice(BLE_FRAME_HEADER_BYTES),
  };
  assertFrame(frame);
  return frame;
}

/**
 * Reassembles opaque frames independently per BLE peer. Invalid frames throw;
 * bounded-resource drops are reported so callers can disconnect or log them.
 */
export class BleFrameReassembler {
  private readonly peers = new Map<string, Map<number, Assembly>>();

  accept(peerId: string, encoded: Uint8Array, now = Date.now()): ReassemblyResult {
    if (!peerId) {
      throw new TypeError("BLE peer ID must not be empty");
    }
    this.expire(now);
    const frame = decodeBleFrame(encoded);
    const assemblies = this.peers.get(peerId) ?? new Map<number, Assembly>();
    this.peers.set(peerId, assemblies);
    let assembly = assemblies.get(frame.messageId);

    if (!assembly) {
      if (assemblies.size >= BLE_FRAME_MAX_ASSEMBLIES_PER_PEER) {
        return { status: "dropped-limit" };
      }
      assembly = {
        fragmentCount: frame.fragmentCount,
        fragments: new Map(),
        receivedBytes: 0,
        updatedAt: now,
      };
      assemblies.set(frame.messageId, assembly);
    }

    if (assembly.fragmentCount !== frame.fragmentCount) {
      assemblies.delete(frame.messageId);
      this.deleteEmptyPeer(peerId, assemblies);
      throw new TypeError("BLE frame fragment count conflicts with assembly");
    }

    const prior = assembly.fragments.get(frame.fragmentIndex);
    if (prior) {
      if (!bytesEqual(prior, frame.payload)) {
        assemblies.delete(frame.messageId);
        this.deleteEmptyPeer(peerId, assemblies);
        throw new TypeError("BLE frame fragment conflicts with assembly");
      }
      assembly.updatedAt = now;
      return { status: "duplicate" };
    }

    if (assembly.receivedBytes + frame.payload.length > BLE_FRAME_MAX_MESSAGE_BYTES) {
      assemblies.delete(frame.messageId);
      this.deleteEmptyPeer(peerId, assemblies);
      return { status: "dropped-limit" };
    }

    assembly.fragments.set(frame.fragmentIndex, frame.payload);
    assembly.receivedBytes += frame.payload.length;
    assembly.updatedAt = now;
    if (assembly.fragments.size !== assembly.fragmentCount) {
      return { status: "pending" };
    }

    const payload = joinFragments(assembly);
    assemblies.delete(frame.messageId);
    this.deleteEmptyPeer(peerId, assemblies);
    return { status: "complete", messageId: frame.messageId, payload };
  }

  /** Drops all incomplete messages for one disconnected peer. */
  removePeer(peerId: string): void {
    this.peers.delete(peerId);
  }

  /** Returns the number of incomplete messages removed after their TTL. */
  expire(now = Date.now()): number {
    let removed = 0;
    for (const [peerId, assemblies] of this.peers) {
      for (const [messageId, assembly] of assemblies) {
        if (now - assembly.updatedAt >= BLE_FRAME_ASSEMBLY_TTL_MS) {
          assemblies.delete(messageId);
          removed++;
        }
      }
      this.deleteEmptyPeer(peerId, assemblies);
    }
    return removed;
  }

  private deleteEmptyPeer(peerId: string, assemblies: Map<number, Assembly>): void {
    if (assemblies.size === 0) {
      this.peers.delete(peerId);
    }
  }
}

function assertFrame(frame: BleFrame): void {
  assertMessageId(frame.messageId);
  if (
    !Number.isInteger(frame.fragmentCount) ||
    frame.fragmentCount < 1 ||
    frame.fragmentCount > BLE_FRAME_MAX_FRAGMENTS ||
    !Number.isInteger(frame.fragmentIndex) ||
    frame.fragmentIndex < 0 ||
    frame.fragmentIndex >= frame.fragmentCount ||
    frame.payload.length === 0 ||
    frame.payload.length > BLE_FRAME_MAX_FRAGMENT_PAYLOAD_BYTES
  ) {
    throw new RangeError("BLE frame fields are invalid");
  }
}

function assertMessageId(messageId: number): void {
  if (!Number.isInteger(messageId) || messageId < 0 || messageId > 0xffff_ffff) {
    throw new RangeError("BLE message ID must be an unsigned 32-bit integer");
  }
}

function assertFragmentPayloadLimit(limit: number): void {
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > BLE_FRAME_MAX_FRAGMENT_PAYLOAD_BYTES
  ) {
    throw new RangeError("BLE fragment payload limit is invalid");
  }
}

function joinFragments(assembly: Assembly): Uint8Array {
  const payload = new Uint8Array(assembly.receivedBytes);
  let offset = 0;
  for (let index = 0; index < assembly.fragmentCount; index++) {
    const fragment = assembly.fragments.get(index);
    if (!fragment) {
      throw new Error("BLE assembly completed without every fragment");
    }
    payload.set(fragment, offset);
    offset += fragment.length;
  }
  return payload;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}
