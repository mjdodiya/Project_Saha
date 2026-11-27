import { peerIdFromString } from "@libp2p/peer-id";

import type { DeviceIdentity } from "./identity";

const PAIRING_PROTOCOL = "saha-peer-pairing";
const PAIRING_VERSION = 1;
const MAX_PAIRING_CODE_LENGTH = 1024;
const MAX_DISPLAY_NAME_LENGTH = 32;

export interface PairingInvitation {
  protocol: typeof PAIRING_PROTOCOL;
  version: typeof PAIRING_VERSION;
  peerId: string;
  displayName: string;
}

export function normalizeDisplayName(value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError("Display name must be a string");
  }

  const displayName = value.normalize("NFC").trim();
  const characterCount = Array.from(displayName).length;
  if (
    characterCount === 0 ||
    characterCount > MAX_DISPLAY_NAME_LENGTH ||
    /[\u0000-\u001f\u007f-\u009f]/.test(displayName)
  ) {
    throw new RangeError(
      `Display name must contain 1 to ${MAX_DISPLAY_NAME_LENGTH} printable characters`,
    );
  }

  return displayName;
}

export function normalizePeerId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("Peer ID must be a non-empty string");
  }

  let peerId: ReturnType<typeof peerIdFromString>;
  try {
    peerId = peerIdFromString(value);
  } catch {
    throw new TypeError("Peer ID is invalid");
  }

  if (peerId.type !== "Ed25519") {
    throw new TypeError("Only Ed25519 peer identities are supported");
  }

  return peerId.toString();
}

export function createPairingInvitation(
  identity: DeviceIdentity,
  displayName: string,
): string {
  const invitation: PairingInvitation = {
    protocol: PAIRING_PROTOCOL,
    version: PAIRING_VERSION,
    peerId: normalizePeerId(identity.peerId.toString()),
    displayName: normalizeDisplayName(displayName),
  };

  return JSON.stringify(invitation);
}

export function parsePairingInvitation(value: string): PairingInvitation {
  if (value.length === 0 || value.length > MAX_PAIRING_CODE_LENGTH) {
    throw new RangeError("Pairing code has an invalid length");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new TypeError("Pairing code is not valid JSON");
  }

  return normalizePairingInvitation(parsed);
}

export function normalizePairingInvitation(
  value: unknown,
): PairingInvitation {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Pairing code must contain an object");
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  if (
    keys !== "displayName,peerId,protocol,version" ||
    record.protocol !== PAIRING_PROTOCOL ||
    record.version !== PAIRING_VERSION
  ) {
    throw new TypeError("Pairing code has an unsupported shape or version");
  }

  return {
    protocol: PAIRING_PROTOCOL,
    version: PAIRING_VERSION,
    peerId: normalizePeerId(record.peerId),
    displayName: normalizeDisplayName(record.displayName),
  };
}
