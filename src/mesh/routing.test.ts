import { describe, expect, test } from "@jest/globals";

import {
  decodePacket,
  encodePacket,
  MESH_BROADCAST_ID,
  MeshPacketType,
} from "./packet";
import { MeshRouting } from "./routing";
import { InMemorySeenStore } from "./seenStore";
import type { MeshLink, MeshTransport } from "./transport";

class FakeLink implements MeshLink {
  readonly sent: Uint8Array[] = [];
  private frameListener: ((frame: Uint8Array) => void) | null = null;

  constructor(
    readonly id: string,
    readonly peerId: number,
    readonly mtu = 255,
  ) {}

  async send(frame: Uint8Array): Promise<void> {
    this.sent.push(frame.slice());
  }

  onFrame(callback: (frame: Uint8Array) => void): () => void {
    this.frameListener = callback;
    return () => {
      if (this.frameListener === callback) {
        this.frameListener = null;
      }
    };
  }

  receive(frame: Uint8Array): void {
    this.frameListener?.(frame.slice());
  }

  async close(): Promise<void> {}
}

class FakeTransport implements MeshTransport {
  private readonly linksList: FakeLink[] = [];
  private readonly upListeners = new Set<(link: MeshLink) => void>();
  private readonly downListeners = new Set<(linkId: string) => void>();

  addLink(link: FakeLink): void {
    this.linksList.push(link);
    for (const listener of this.upListeners) {
      listener(link);
    }
  }

  removeLink(linkId: string): void {
    const index = this.linksList.findIndex((link) => link.id === linkId);
    if (index >= 0) {
      this.linksList.splice(index, 1);
    }
    for (const listener of this.downListeners) {
      listener(linkId);
    }
  }

  links(): readonly MeshLink[] {
    return this.linksList;
  }

  onLinkUp(callback: (link: MeshLink) => void): () => void {
    this.upListeners.add(callback);
    return () => this.upListeners.delete(callback);
  }

  onLinkDown(callback: (linkId: string) => void): () => void {
    this.downListeners.add(callback);
    return () => this.downListeners.delete(callback);
  }
}

describe("mesh routing", () => {
  test("sends a direct packet to the matching neighbor", async () => {
    const transport = new FakeTransport();
    const peer = new FakeLink("peer-b", 0xb);
    transport.addLink(peer);
    const routing = new MeshRouting({
      nodeId: 0xa,
      transport,
      seenStore: new InMemorySeenStore(),
    });

    await routing.sendMessage(0xb, new Uint8Array([1, 2, 3]));

    expect(peer.sent).toHaveLength(1);
    expect(decodePacket(peer.sent[0])).toMatchObject({
      type: MeshPacketType.MSG,
      src: 0xa,
      dst: 0xb,
      payload: new Uint8Array([1, 2, 3]),
    });
  });

  test("sends an acknowledgement directly back to the source", async () => {
    const transport = new FakeTransport();
    const peer = new FakeLink("peer-a", 0xa);
    transport.addLink(peer);
    const routing = new MeshRouting({
      nodeId: 0xc,
      transport,
      seenStore: new InMemorySeenStore(),
    });

    await routing.acknowledge({
      type: MeshPacketType.MSG,
      ttl: 4,
      msgId: 42,
      src: 0xa,
      dst: 0xc,
      seq: 9,
      payload: new Uint8Array([5]),
    });

    expect(peer.sent).toHaveLength(1);
    expect(decodePacket(peer.sent[0])).toMatchObject({
      type: MeshPacketType.ACK,
      src: 0xc,
      dst: 0xa,
      msgId: 42,
      seq: 9,
    });
  });

  test("floods unknown destinations across every neighbor", async () => {
    const transport = new FakeTransport();
    const peerB = new FakeLink("peer-b", 0xb);
    const peerC = new FakeLink("peer-c", 0xc);
    transport.addLink(peerB);
    transport.addLink(peerC);
    const routing = new MeshRouting({
      nodeId: 0xa,
      transport,
      seenStore: new InMemorySeenStore(),
    });

    await routing.sendMessage(0xff, new Uint8Array([7]));

    expect(peerB.sent).toHaveLength(1);
    expect(peerC.sent).toHaveLength(1);
  });

  test("delivers packets addressed to the local node", () => {
    const transport = new FakeTransport();
    const incoming = new FakeLink("incoming", 0xb);
    const outgoing = new FakeLink("outgoing", 0xd);
    transport.addLink(incoming);
    transport.addLink(outgoing);
    const routing = new MeshRouting({
      nodeId: 0xc,
      transport,
      seenStore: new InMemorySeenStore(),
    });
    const received: ReturnType<typeof decodePacket>[] = [];
    routing.onPacket((packet) => received.push(packet));

    incoming.receive(
      encodePacket({
        type: MeshPacketType.MSG,
        ttl: 3,
        msgId: 42,
        src: 0xa,
        dst: 0xc,
        seq: 9,
        payload: new Uint8Array([5]),
      }),
    );

    expect(received).toHaveLength(1);
    expect(outgoing.sent).toHaveLength(0);
  });

  test("deduplicates packets instead of relaying or delivering twice", () => {
    const transport = new FakeTransport();
    const incoming = new FakeLink("incoming", 0xb);
    const outgoing = new FakeLink("outgoing", 0xd);
    transport.addLink(incoming);
    transport.addLink(outgoing);
    const routing = new MeshRouting({
      nodeId: 0xc,
      transport,
      seenStore: new InMemorySeenStore(),
    });
    let deliveries = 0;
    routing.onPacket(() => deliveries++);

    const frame = encodePacket({
      type: MeshPacketType.MSG,
      ttl: 3,
      msgId: 42,
      src: 0xa,
      dst: MESH_BROADCAST_ID,
      seq: 9,
      payload: new Uint8Array([5]),
    });
    incoming.receive(frame);
    incoming.receive(frame);

    expect(deliveries).toBe(1);
    expect(outgoing.sent).toHaveLength(1);
    expect(decodePacket(outgoing.sent[0])?.ttl).toBe(2);
  });

  test("does not relay packets whose TTL reaches zero", () => {
    const transport = new FakeTransport();
    const incoming = new FakeLink("incoming", 0xb);
    const outgoing = new FakeLink("outgoing", 0xd);
    transport.addLink(incoming);
    transport.addLink(outgoing);
    const routing = new MeshRouting({
      nodeId: 0xc,
      transport,
      seenStore: new InMemorySeenStore(),
    });

    incoming.receive(
      encodePacket({
        type: MeshPacketType.MSG,
        ttl: 1,
        msgId: 42,
        src: 0xa,
        dst: MESH_BROADCAST_ID,
        seq: 9,
        payload: new Uint8Array([5]),
      }),
    );

    expect(outgoing.sent).toHaveLength(0);
  });
});
