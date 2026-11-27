import { describe, expect, test } from "@jest/globals";

import { SecureDeviceIdentityStore } from "./identity";
import { createPairingInvitation, parsePairingInvitation } from "./pairing";
import type { SecureKeyValueStore } from "./secureKeyValueStore";
import { SecurePeerTrustStore } from "./trustStore";

class MemorySecureKeyValueStore implements SecureKeyValueStore {
  readonly values = new Map<string, string>();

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

describe("secure mesh identity and pairing", () => {
  test("persists one Ed25519 identity and restores its peer ID", async () => {
    const storage = new MemorySecureKeyValueStore();
    const firstIdentity = await new SecureDeviceIdentityStore(
      storage,
    ).loadOrCreate();
    const restoredIdentity = await new SecureDeviceIdentityStore(
      storage,
    ).loadOrCreate();

    expect(firstIdentity.peerId.toString()).toBe(
      restoredIdentity.peerId.toString(),
    );
    expect(firstIdentity.peerId.type).toBe("Ed25519");
    expect(storage.values.size).toBe(1);
    expect([...storage.values.values()][0]).not.toBe(
      firstIdentity.peerId.toString(),
    );
  });

  test("does not replace a malformed stored identity with a new one", async () => {
    const storage = new MemorySecureKeyValueStore();
    storage.values.set("saha.mesh.identity.ed25519.v1", "not-a-key");

    await expect(
      new SecureDeviceIdentityStore(storage).loadOrCreate(),
    ).rejects.toThrow("Stored mesh identity is malformed");
    expect(storage.values.get("saha.mesh.identity.ed25519.v1")).toBe(
      "not-a-key",
    );
  });

  test("pairing invitations require valid IDs and non-empty names", async () => {
    const identity = await new SecureDeviceIdentityStore(
      new MemorySecureKeyValueStore(),
    ).loadOrCreate();

    expect(() => createPairingInvitation(identity, "  ")).toThrow(
      "Display name must contain",
    );

    const invitation = parsePairingInvitation(
      createPairingInvitation(identity, "  Device One  "),
    );
    expect(invitation.displayName).toBe("Device One");
    expect(invitation.peerId).toBe(identity.peerId.toString());
  });

  test("stores named peers by cryptographic ID and requires re-pairing to rename", async () => {
    const storage = new MemorySecureKeyValueStore();
    const identity = await new SecureDeviceIdentityStore(
      new MemorySecureKeyValueStore(),
    ).loadOrCreate();
    const trustStore = new SecurePeerTrustStore(storage);
    const invitation = createPairingInvitation(identity, "Known device");

    await trustStore.trust(invitation);
    expect(await trustStore.get(identity.peerId.toString())).toEqual({
      peerId: identity.peerId.toString(),
      displayName: "Known device",
    });

    await expect(
      trustStore.trust(createPairingInvitation(identity, "Renamed device")),
    ).rejects.toThrow("requires revoking and pairing again");

    await trustStore.revoke(identity.peerId.toString());
    expect(await trustStore.get(identity.peerId.toString())).toBeNull();
  });

  test("fails closed when a trusted-peer record is corrupt", async () => {
    const storage = new MemorySecureKeyValueStore();
    const identity = await new SecureDeviceIdentityStore(
      new MemorySecureKeyValueStore(),
    ).loadOrCreate();
    storage.values.set(
      `saha.mesh.trusted-peer.v1.${identity.peerId.toString()}`,
      "{",
    );

    await expect(
      new SecurePeerTrustStore(storage).get(identity.peerId.toString()),
    ).rejects.toThrow("is corrupt");
  });
});
