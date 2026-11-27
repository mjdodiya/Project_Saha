import {
  decodePacket,
  encodePacket,
  MESH_BROADCAST_ID,
  MESH_PACKET_MAX_PAYLOAD_LENGTH,
  MeshPacketType,
  type MeshPacket,
} from "./packet";
import type { SeenStore } from "./seenStore";
import type { MeshLink, MeshTransport } from "./transport";

export type MeshPacketListener = (packet: MeshPacket) => void;

export interface MeshRoutingOptions {
  nodeId: number;
  transport: MeshTransport;
  seenStore: SeenStore;
  defaultTtl?: number;
  msgIdStart?: number;
}

export class MeshRouting {
  readonly nodeId: number;
  readonly transport: MeshTransport;

  private readonly seenStore: SeenStore;
  private readonly defaultTtl: number;
  private nextMsgId: number;
  private nextSeq = 0;
  private readonly packetListeners = new Set<MeshPacketListener>();
  private readonly linkSubscriptions = new Map<string, () => void>();
  private readonly transportSubscriptions: Array<() => void> = [];

  constructor(options: MeshRoutingOptions) {
    if (!Number.isInteger(options.nodeId) || options.nodeId < 0 || options.nodeId > 0xffff) {
      throw new RangeError("nodeId must be an integer from 0 to 65535");
    }

    this.nodeId = options.nodeId;
    this.transport = options.transport;
    this.seenStore = options.seenStore;
    this.defaultTtl = options.defaultTtl ?? 6;
    this.nextMsgId = options.msgIdStart ?? 1;

    if (
      !Number.isInteger(this.defaultTtl) ||
      this.defaultTtl < 1 ||
      this.defaultTtl > 0xff
    ) {
      throw new RangeError("defaultTtl must be an integer from 1 to 255");
    }
    if (
      !Number.isInteger(this.nextMsgId) ||
      this.nextMsgId < 0 ||
      this.nextMsgId > 0xffffffff
    ) {
      throw new RangeError("msgIdStart must be an integer from 0 to 4294967295");
    }

    for (const link of this.transport.links()) {
      this.subscribeToLink(link);
    }
    this.transportSubscriptions.push(
      this.transport.onLinkUp((link) => this.subscribeToLink(link)),
    );
    this.transportSubscriptions.push(
      this.transport.onLinkDown((linkId) => {
        this.linkSubscriptions.get(linkId)?.();
        this.linkSubscriptions.delete(linkId);
      }),
    );
  }

  onPacket(listener: MeshPacketListener): () => void {
    this.packetListeners.add(listener);
    return () => this.packetListeners.delete(listener);
  }

  async sendMessage(
    dst: number,
    payload: Uint8Array,
    ttl = this.defaultTtl,
  ): Promise<void> {
    await this.sendPacket({
      type: MeshPacketType.MSG,
      ttl,
      msgId: this.allocateMsgId(),
      src: this.nodeId,
      dst,
      seq: this.allocateSeq(),
      payload,
    });
  }

  async acknowledge(packet: MeshPacket): Promise<void> {
    await this.sendPacket({
      type: MeshPacketType.ACK,
      ttl: this.defaultTtl,
      msgId: packet.msgId,
      src: this.nodeId,
      dst: packet.src,
      seq: packet.seq,
      payload: packet.payload.slice(0, MESH_PACKET_MAX_PAYLOAD_LENGTH),
    });
  }

  async sendPacket(packet: MeshPacket): Promise<void> {
    const frame = encodePacket(packet);
    this.markSeen(packet);

    await this.flood(frame, packet, undefined);
  }

  close(): void {
    for (const unsubscribe of this.transportSubscriptions) {
      unsubscribe();
    }
    for (const unsubscribe of this.linkSubscriptions.values()) {
      unsubscribe();
    }
    this.linkSubscriptions.clear();
    this.packetListeners.clear();
  }

  private subscribeToLink(link: MeshLink): void {
    if (this.linkSubscriptions.has(link.id)) {
      return;
    }
    const unsubscribe = link.onFrame((frame) => {
      this.receiveFromLink(link, frame);
    });
    this.linkSubscriptions.set(link.id, unsubscribe);
  }

  private receiveFromLink(incomingLink: MeshLink, frame: Uint8Array): void {
    const packet = decodePacket(frame);
    if (!packet) {
      return;
    }

    if (this.isSeen(packet)) {
      return;
    }
    this.markSeen(packet);

    if (packet.dst === this.nodeId || packet.dst === MESH_BROADCAST_ID) {
      for (const listener of this.packetListeners) {
        listener(packet);
      }
    }

    if (
      packet.dst !== this.nodeId &&
      packet.ttl > 1
    ) {
      const relayPacket = { ...packet, ttl: packet.ttl - 1 };
      void this.flood(encodePacket(relayPacket), relayPacket, incomingLink.id);
    }
  }

  private async flood(
    frame: Uint8Array,
    packet: MeshPacket,
    incomingLinkId: string | undefined,
  ): Promise<void> {
    const links = this.transport.links().filter((link) => link.id !== incomingLinkId);
    const candidates =
      packet.dst !== MESH_BROADCAST_ID
        ? links.filter((link) => link.peerId === packet.dst)
        : links;

    const directOrFlood = candidates.length > 0 ? candidates : links;
    await Promise.allSettled(directOrFlood.map((link) => link.send(frame)));
  }

  private allocateMsgId(): number {
    const result = this.nextMsgId;
    this.nextMsgId =
      this.nextMsgId === 0xffffffff ? 0 : this.nextMsgId + 1;
    return result;
  }

  private allocateSeq(): number {
    const result = this.nextSeq;
    this.nextSeq = this.nextSeq === 0xffff ? 0 : this.nextSeq + 1;
    return result;
  }

  private packetKey(packet: MeshPacket): string {
    return `${packet.type}:${packet.src}:${packet.msgId}:${packet.seq}`;
  }

  private isSeen(packet: MeshPacket): boolean {
    return this.seenStore.has(this.packetKey(packet));
  }

  private markSeen(packet: MeshPacket): void {
    this.seenStore.add(this.packetKey(packet));
  }
}
