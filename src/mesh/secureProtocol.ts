import { noise } from "@libp2p/noise";
import type { Connection, PeerId, Stream } from "@libp2p/interface";
import { peerIdFromString } from "@libp2p/peer-id";
import { yamux } from "@libp2p/yamux";
import {
  createLibp2p,
  type Libp2p,
  type Libp2pInit,
} from "libp2p";

import { normalizeDisplayName, normalizePeerId } from "./pairing";
import type { DeviceIdentity } from "./identity";
import type { PeerTrustStore, TrustedPeer } from "./trustStore";

export const SAHA_PRIVATE_MESSAGE_PROTOCOL = "/saha/private-message/1.0.0";

const PROTOCOL_VERSION = 1;
const MAX_MESSAGE_BYTES = 4096;
const MAX_RECORD_BYTES = MAX_MESSAGE_BYTES + 256;
const MAX_BUFFERED_BYTES = MAX_RECORD_BYTES * 2 + 8;

export interface SecureMessage {
  peerId: string;
  displayName: string;
  text: string;
}

export type SecureMessageListener = (message: SecureMessage) => void;

export interface SecureProtocolOptions {
  identity: DeviceIdentity;
  displayName: string;
  trustStore: PeerTrustStore;
  transports: NonNullable<Libp2pInit["transports"]>;
  addresses?: Libp2pInit["addresses"];
}

interface HelloRecord {
  version: 1;
  type: "hello";
  displayName: string;
}

interface MessageRecord {
  version: 1;
  type: "message";
  text: string;
}

interface AcknowledgementRecord {
  version: 1;
  type: "ack";
}

export class SecureProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecureProtocolError";
  }
}

export class UntrustedPeerError extends SecureProtocolError {
  constructor(peerId: string) {
    super(`Peer ${peerId} is not trusted`);
    this.name = "UntrustedPeerError";
  }
}

export class PeerNameMismatchError extends SecureProtocolError {
  constructor(peerId: string) {
    super(`Peer ${peerId} did not present its paired display name`);
    this.name = "PeerNameMismatchError";
  }
}

export class SecureMeshProtocol {
  private readonly listeners = new Set<SecureMessageListener>();
  private closed = false;

  private constructor(
    private readonly node: Libp2p,
    private readonly localDisplayName: string,
    private readonly trustStore: PeerTrustStore,
  ) {}

  static async create(options: SecureProtocolOptions): Promise<SecureMeshProtocol> {
    const localDisplayName = normalizeDisplayName(options.displayName);
    const isTrusted = async (peerId: PeerId): Promise<boolean> =>
      (await options.trustStore.get(peerId.toString())) !== null;

    const nodeOptions: Libp2pInit = {
      privateKey: options.identity.privateKey,
      transports: options.transports,
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      connectionGater: {
        denyDialPeer: async (peerId) => !(await isTrusted(peerId)),
        denyInboundEncryptedConnection: async (peerId) =>
          !(await isTrusted(peerId)),
        denyOutboundEncryptedConnection: async (peerId) =>
          !(await isTrusted(peerId)),
      },
      ...(options.addresses === undefined
        ? {}
        : { addresses: options.addresses }),
    };

    const node = await createLibp2p(nodeOptions);
    const protocol = new SecureMeshProtocol(
      node,
      localDisplayName,
      options.trustStore,
    );

    try {
      await node.handle(
        SAHA_PRIVATE_MESSAGE_PROTOCOL,
        (stream, connection) => protocol.handleIncomingStream(stream, connection),
        {
          maxInboundStreams: 1,
          maxOutboundStreams: 1,
        },
      );
    } catch (error) {
      await node.stop();
      throw error;
    }

    return protocol;
  }

  get peerId(): string {
    return this.node.peerId.toString();
  }

  getMultiaddrs(): ReturnType<Libp2p["getMultiaddrs"]> {
    return this.node.getMultiaddrs();
  }

  onMessage(listener: SecureMessageListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async connect(
    peerId: string,
    address: Parameters<Libp2p["dial"]>[0],
  ): Promise<void> {
    this.assertOpen();
    const contact = await this.requireTrustedPeer(peerId);
    const connection = await this.node.dial(address);
    const expectedPeer = peerIdFromString(contact.peerId);

    if (!connection.remotePeer.equals(expectedPeer)) {
      await connection.close();
      throw new SecureProtocolError(
        `Connected identity did not match trusted peer ${contact.peerId}`,
      );
    }
  }

  async sendMessage(peerId: string, text: string): Promise<void> {
    this.assertOpen();
    const contact = await this.requireTrustedPeer(peerId);
    assertValidMessage(text);

    const stream = await this.node.dialProtocol(
      peerIdFromString(contact.peerId),
      SAHA_PRIVATE_MESSAGE_PROTOCOL,
    );
    const reader = new RecordReader(stream);

    try {
      await writeRecord(stream, this.helloRecord());
      const remoteHello = parseHelloRecord(await reader.read());
      if (remoteHello.displayName !== contact.displayName) {
        throw new PeerNameMismatchError(contact.peerId);
      }

      await writeRecord(stream, {
        version: PROTOCOL_VERSION,
        type: "message",
        text,
      } satisfies MessageRecord);

      parseAcknowledgementRecord(await reader.read());
      await stream.close();
    } catch (error) {
      stream.abort(toError(error));
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.listeners.clear();
    await this.node.unhandle(SAHA_PRIVATE_MESSAGE_PROTOCOL);
    await this.node.stop();
  }

  private async handleIncomingStream(
    stream: Stream,
    connection: Connection,
  ): Promise<void> {
    const peerId = connection.remotePeer.toString();

    try {
      const contact = await this.requireTrustedPeer(peerId);
      const reader = new RecordReader(stream);
      const remoteHello = parseHelloRecord(await reader.read());

      if (remoteHello.displayName !== contact.displayName) {
        throw new PeerNameMismatchError(contact.peerId);
      }

      await writeRecord(stream, this.helloRecord());
      const message = parseMessageRecord(await reader.read());
      const delivered: SecureMessage = {
        peerId: contact.peerId,
        displayName: contact.displayName,
        text: message.text,
      };

      for (const listener of this.listeners) {
        listener(delivered);
      }

      await writeRecord(stream, {
        version: PROTOCOL_VERSION,
        type: "ack",
      } satisfies AcknowledgementRecord);
      await stream.close();
    } catch (error) {
      stream.abort(toError(error));
      throw error;
    }
  }

  private async requireTrustedPeer(peerId: string): Promise<TrustedPeer> {
    const normalizedPeerId = normalizePeerId(peerId);
    const contact = await this.trustStore.get(normalizedPeerId);
    if (contact === null || contact.displayName.trim().length === 0) {
      throw new UntrustedPeerError(normalizedPeerId);
    }
    return contact;
  }

  private helloRecord(): HelloRecord {
    return {
      version: PROTOCOL_VERSION,
      type: "hello",
      displayName: this.localDisplayName,
    };
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new SecureProtocolError("Secure protocol node is closed");
    }
  }
}

class RecordReader {
  private buffer = new Uint8Array(0);
  private readonly iterator: AsyncIterator<Uint8Array | { subarray(): Uint8Array }>;

  constructor(stream: Stream) {
    this.iterator = stream[Symbol.asyncIterator]();
  }

  async read(): Promise<Uint8Array> {
    await this.fill(4);
    const header = new DataView(
      this.buffer.buffer,
      this.buffer.byteOffset,
      this.buffer.byteLength,
    );
    const recordLength = header.getUint32(0, false);

    if (recordLength === 0 || recordLength > MAX_RECORD_BYTES) {
      throw new SecureProtocolError("Protocol record has an invalid length");
    }

    await this.fill(recordLength + 4);
    const record = this.buffer.slice(4, recordLength + 4);
    this.buffer = this.buffer.slice(recordLength + 4);
    return record;
  }

  private async fill(requiredLength: number): Promise<void> {
    while (this.buffer.byteLength < requiredLength) {
      const next = await this.iterator.next();
      if (next.done) {
        throw new SecureProtocolError(
          "Peer closed the stream before completing a protocol record",
        );
      }

      const chunk =
        next.value instanceof Uint8Array
          ? next.value
          : next.value.subarray();
      if (this.buffer.byteLength + chunk.byteLength > MAX_BUFFERED_BYTES) {
        throw new SecureProtocolError("Protocol stream exceeded its buffer limit");
      }

      const combined = new Uint8Array(
        this.buffer.byteLength + chunk.byteLength,
      );
      combined.set(this.buffer);
      combined.set(chunk, this.buffer.byteLength);
      this.buffer = combined;
    }
  }
}

async function writeRecord(stream: Stream, record: object): Promise<void> {
  const body = new TextEncoder().encode(JSON.stringify(record));
  if (body.byteLength === 0 || body.byteLength > MAX_RECORD_BYTES) {
    throw new SecureProtocolError("Protocol record exceeds the allowed size");
  }

  const frame = new Uint8Array(body.byteLength + 4);
  new DataView(frame.buffer).setUint32(0, body.byteLength, false);
  frame.set(body, 4);

  if (!stream.send(frame)) {
    await stream.onDrain();
  }
}

function parseHelloRecord(bytes: Uint8Array): HelloRecord {
  const record = parseJsonRecord(bytes);
  if (
    !hasExactKeys(record, ["displayName", "type", "version"]) ||
    record.type !== "hello" ||
    record.version !== PROTOCOL_VERSION
  ) {
    throw new SecureProtocolError("Expected a supported peer-name handshake");
  }

  return {
    version: PROTOCOL_VERSION,
    type: "hello",
    displayName: normalizeDisplayName(record.displayName),
  };
}

function parseMessageRecord(bytes: Uint8Array): MessageRecord {
  const record = parseJsonRecord(bytes);
  if (
    !hasExactKeys(record, ["text", "type", "version"]) ||
    record.type !== "message" ||
    record.version !== PROTOCOL_VERSION ||
    typeof record.text !== "string"
  ) {
    throw new SecureProtocolError("Expected a supported message record");
  }

  assertValidMessage(record.text);
  return {
    version: PROTOCOL_VERSION,
    type: "message",
    text: record.text,
  };
}

function parseAcknowledgementRecord(
  bytes: Uint8Array,
): AcknowledgementRecord {
  const record = parseJsonRecord(bytes);
  if (
    !hasExactKeys(record, ["type", "version"]) ||
    record.type !== "ack" ||
    record.version !== PROTOCOL_VERSION
  ) {
    throw new SecureProtocolError("Expected a supported message acknowledgement");
  }

  return {
    version: PROTOCOL_VERSION,
    type: "ack",
  };
}

function parseJsonRecord(bytes: Uint8Array): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new SecureProtocolError("Protocol record is not valid JSON");
  }

  if (!isRecord(parsed)) {
    throw new SecureProtocolError("Protocol record must be an object");
  }

  return parsed;
}

function hasExactKeys(
  value: Record<string, unknown>,
  expectedKeys: string[],
): boolean {
  const actualKeys = Object.keys(value).sort();
  const sortedExpected = [...expectedKeys].sort();
  return (
    actualKeys.length === sortedExpected.length &&
    actualKeys.every((key, index) => key === sortedExpected[index])
  );
}

function assertValidMessage(text: string): void {
  if (
    typeof text !== "string" ||
    new TextEncoder().encode(text).byteLength > MAX_MESSAGE_BYTES
  ) {
    throw new RangeError(
      `Message must not exceed ${MAX_MESSAGE_BYTES} UTF-8 bytes`,
    );
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
