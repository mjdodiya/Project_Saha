import { memory } from "@libp2p/memory";
import { describe, expect, test } from "@jest/globals";

import { SecureDeviceIdentityStore } from "./identity";
import { createPairingInvitation } from "./pairing";
import type { SecureKeyValueStore } from "./secureKeyValueStore";
import {
  PeerNameMismatchError,
  SecureMeshProtocol,
  UntrustedPeerError,
  type SecureMessage,
} from "./secureProtocol";
import { SecurePeerTrustStore } from "./trustStore";

class MemorySecureKeyValueStore implements SecureKeyValueStore {
  private readonly values = new Map<string, string>();

  async getItemAsync(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async setItemAsync(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async deleteItemAsync(key: string): Promise<void> {
    this.values.delete(key);
  }
}

let nextAddressId = 0;

async function createTestPeer(displayName: string) {
  const identity = await new SecureDeviceIdentityStore(
    new MemorySecureKeyValueStore(),
  ).loadOrCreate();
  const trustStore = new SecurePeerTrustStore(
    new MemorySecureKeyValueStore(),
  );
  const addressId = ++nextAddressId;
  const protocol = await SecureMeshProtocol.create({
    identity,
    displayName,
    trustStore,
    transports: [memory()],
    addresses: {
      listen: [`/memory/saha-protocol-test-${addressId}`],
    },
  });

  return { identity, protocol, trustStore };
}

describe("secure mesh protocol", () => {
  test("establishes a Noise-protected session between trusted named peers", async () => {
    const alice = await createTestPeer("Alice");
    const bob = await createTestPeer("Bob");

    try {
      await alice.trustStore.trust(
        createPairingInvitation(bob.identity, "Bob"),
      );
      await bob.trustStore.trust(
        createPairingInvitation(alice.identity, "Alice"),
      );

      const received = new Promise<SecureMessage>((resolve) => {
        bob.protocol.onMessage(resolve);
      });
      const bobAddress = bob.protocol.getMultiaddrs()[0];
      if (bobAddress === undefined) {
        throw new Error("In-memory listener did not publish an address");
      }

      await alice.protocol.connect(bob.protocol.peerId, bobAddress);
      await alice.protocol.sendMessage(bob.protocol.peerId, "private text");

      await expect(received).resolves.toEqual({
        peerId: alice.protocol.peerId,
        displayName: "Alice",
        text: "private text",
      });
    } finally {
      await Promise.all([alice.protocol.close(), bob.protocol.close()]);
    }
  }, 15000);

  test("refuses to connect or send to an unknown peer", async () => {
    const alice = await createTestPeer("Alice");
    const bob = await createTestPeer("Bob");

    try {
      const bobAddress = bob.protocol.getMultiaddrs()[0];
      if (bobAddress === undefined) {
        throw new Error("In-memory listener did not publish an address");
      }

      await expect(
        alice.protocol.connect(bob.protocol.peerId, bobAddress),
      ).rejects.toBeInstanceOf(UntrustedPeerError);
      await expect(
        alice.protocol.sendMessage(bob.protocol.peerId, "not sent"),
      ).rejects.toBeInstanceOf(UntrustedPeerError);
    } finally {
      await Promise.all([alice.protocol.close(), bob.protocol.close()]);
    }
  });

  test("does not send a message if the peer's name differs from the paired name", async () => {
    const alice = await createTestPeer("Alice");
    const bob = await createTestPeer("Bob");
    let deliveries = 0;

    try {
      await alice.trustStore.trust(
        createPairingInvitation(bob.identity, "Bob (unverified)"),
      );
      await bob.trustStore.trust(
        createPairingInvitation(alice.identity, "Alice"),
      );
      bob.protocol.onMessage(() => deliveries++);

      const bobAddress = bob.protocol.getMultiaddrs()[0];
      if (bobAddress === undefined) {
        throw new Error("In-memory listener did not publish an address");
      }

      await alice.protocol.connect(bob.protocol.peerId, bobAddress);
      await expect(
        alice.protocol.sendMessage(bob.protocol.peerId, "must not arrive"),
      ).rejects.toBeInstanceOf(PeerNameMismatchError);
      expect(deliveries).toBe(0);
    } finally {
      await Promise.all([alice.protocol.close(), bob.protocol.close()]);
    }
  }, 15000);
});
