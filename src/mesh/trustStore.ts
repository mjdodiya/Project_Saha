import {
  normalizeDisplayName,
  normalizePairingInvitation,
  normalizePeerId,
  parsePairingInvitation,
  type PairingInvitation,
} from "./pairing";
import type { SecureKeyValueStore } from "./secureKeyValueStore";

const TRUSTED_PEER_KEY_PREFIX = "saha.mesh.trusted-peer.v1.";

export interface TrustedPeer {
  peerId: string;
  displayName: string;
}

export interface PeerTrustStore {
  get(peerId: string): Promise<TrustedPeer | null>;
  trust(invitation: PairingInvitation | string): Promise<void>;
  revoke(peerId: string): Promise<void>;
}

interface StoredTrustedPeer {
  version: 1;
  peerId: string;
  displayName: string;
}

export class SecurePeerTrustStore implements PeerTrustStore {
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly storage: SecureKeyValueStore) {}

  async get(peerId: string): Promise<TrustedPeer | null> {
    const normalizedPeerId = normalizePeerId(peerId);
    const stored = await this.storage.getItemAsync(
      this.storageKey(normalizedPeerId),
    );
    if (stored === null) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stored);
    } catch {
      throw new Error(`Trusted-peer record for ${normalizedPeerId} is corrupt`);
    }

    if (!isRecord(parsed)) {
      throw new Error(`Trusted-peer record for ${normalizedPeerId} is corrupt`);
    }

    if (
      parsed.version !== 1 ||
      parsed.peerId !== normalizedPeerId ||
      typeof parsed.displayName !== "string"
    ) {
      throw new Error(`Trusted-peer record for ${normalizedPeerId} is corrupt`);
    }

    return {
      peerId: normalizedPeerId,
      displayName: normalizeDisplayName(parsed.displayName),
    };
  }

  trust(invitation: PairingInvitation | string): Promise<void> {
    return this.enqueue(async () => {
      const normalizedInvitation =
        typeof invitation === "string"
          ? parsePairingInvitation(invitation)
          : normalizePairingInvitation(invitation);
      const existing = await this.get(normalizedInvitation.peerId);

      if (existing !== null) {
        if (existing.displayName !== normalizedInvitation.displayName) {
          throw new Error(
            "Changing a trusted peer name requires revoking and pairing again",
          );
        }
        return;
      }

      const record: StoredTrustedPeer = {
        version: 1,
        peerId: normalizedInvitation.peerId,
        displayName: normalizedInvitation.displayName,
      };
      await this.storage.setItemAsync(
        this.storageKey(normalizedInvitation.peerId),
        JSON.stringify(record),
      );
    });
  }

  revoke(peerId: string): Promise<void> {
    return this.enqueue(async () => {
      const normalizedPeerId = normalizePeerId(peerId);
      await this.storage.deleteItemAsync(this.storageKey(normalizedPeerId));
    });
  }

  private storageKey(peerId: string): string {
    return `${TRUSTED_PEER_KEY_PREFIX}${peerId}`;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(operation);
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
