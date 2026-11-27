import {
  generateKeyPair as generateLibp2pKeyPair,
  privateKeyFromProtobuf,
  privateKeyToProtobuf,
} from "@libp2p/crypto/keys";
import { peerIdFromPrivateKey } from "@libp2p/peer-id";

import type { SecureKeyValueStore } from "./secureKeyValueStore";

const IDENTITY_STORAGE_KEY = "saha.mesh.identity.ed25519.v1";

async function generateDeviceKey() {
  return generateLibp2pKeyPair("Ed25519");
}

export type DevicePrivateKey = Awaited<ReturnType<typeof generateDeviceKey>>;

export interface DeviceIdentity {
  privateKey: DevicePrivateKey;
  peerId: ReturnType<typeof peerIdFromPrivateKey>;
}

export class SecureDeviceIdentityStore {
  private pendingLoad: Promise<DeviceIdentity> | undefined;

  constructor(private readonly storage: SecureKeyValueStore) {}

  loadOrCreate(): Promise<DeviceIdentity> {
    if (this.pendingLoad === undefined) {
      const load = this.loadOrCreateUncached();
      this.pendingLoad = load.catch((error: unknown) => {
        this.pendingLoad = undefined;
        throw error;
      });
    }

    return this.pendingLoad;
  }

  private async loadOrCreateUncached(): Promise<DeviceIdentity> {
    const storedKey = await this.storage.getItemAsync(IDENTITY_STORAGE_KEY);
    if (storedKey !== null) {
      const privateKey = privateKeyFromProtobuf(hexToBytes(storedKey));
      if (privateKey.type !== "Ed25519") {
        throw new Error("Stored mesh identity is not an Ed25519 key");
      }

      return {
        privateKey,
        peerId: peerIdFromPrivateKey(privateKey),
      };
    }

    const privateKey = await generateDeviceKey();
    const serializedKey = bytesToHex(privateKeyToProtobuf(privateKey));
    await this.storage.setItemAsync(IDENTITY_STORAGE_KEY, serializedKey);

    return {
      privateKey,
      peerId: peerIdFromPrivateKey(privateKey),
    };
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let result = "";
  for (const byte of bytes) {
    result += byte.toString(16).padStart(2, "0");
  }
  return result;
}

function hexToBytes(value: string): Uint8Array {
  if (
    value.length === 0 ||
    value.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(value)
  ) {
    throw new Error("Stored mesh identity is malformed");
  }

  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
