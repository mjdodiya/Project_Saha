# Mesh routing discovery

## Repository and setup

- The available workspace is `D:\Project_Saha` (not `D:\Saha`).
- Initial worktree status was clean on `feature/multi-hop-routing`.
- `feature/location-sharing-core` is absent from both local and `origin` refs. Per user direction, the current branch is being retained; no branch switch or merge was performed.
- The repository has `src/`, but no `android/` directory. The Android peripheral implementation referenced by the TypeScript wrapper is not present in this checkout.
- The package manifest has no Jest dependency or Jest script, so the stated 33-test baseline is not available in this checkout as currently configured.

## Existing protocol

There is no application packet protocol connected to the chat path. `src/ble/BleConnection.ts` provides `encodeBase64` and `decodeBase64`; chat content is currently transported as encoded text without a message ID, sequence, destination, TTL, or protocol type. The same file's `runSahaConnectionTest` writes the literal text `ping` and waits for a notification such as `pong`; this is a connection test, not a chat protocol.

BLE service and characteristic UUIDs are defined in `src/ble/config.ts`: service, identity, RX, and TX. Identity is read as Base64 text. No packet validation or framing is done in the JavaScript chat path.

## Chat data flow

- The chat screen (`src/app/chat.tsx`) calls `sendMessage` from `useBleChat`.
- In central mode, `useBleChat` trims the text, Base64-encodes it, and calls `Device.writeCharacteristicWithResponseForService` on the RX characteristic. A successful write adds the message to local chat state.
- Incoming central-mode data is read from TX notifications, Base64-decoded, and added to chat state.
- In peripheral mode, `useBleChat` listens to `sahaBlePeripheral.onDataReceived`; incoming events contain `deviceId` and a string `payload`. Outgoing peripheral-mode sends call `sahaBlePeripheral.sendNotification(text)`.
- The wrapper in `src/ble/SahaBlePeripheral.ts` delegates to `NativeModules.SahaBlePeripheral`; its native implementation is missing here. Therefore the exact notification fan-out, payload handling, and native-side connection behavior cannot be confirmed from this checkout.

## Seen-message store and outbox

No seen-message store, message deduplication API, or outbox API is present in `src/`. There is no existing persistence or retry queue to reuse.

## Link and peer representation

- Central-mode connection state is held as one `react-native-ble-plx` `Device` in `connectedDeviceRef`; its BLE `device.id` is the available connection identifier and `targetDeviceId` selects that device.
- Peripheral RX events identify the sending central using `event.deviceId`. The wrapper also exposes central-connected events with a `deviceId` and `connected` flag.
- The JavaScript peripheral API exposes neither a list of active per-peer connections nor a send-to-one-peer operation. Its `sendNotification(payload)` accepts no peer ID, so it cannot directly provide an independently addressable `MeshLink`.
- `getNodeId()` / identity provide a separate application identity, but the native implementation and uniqueness guarantees are not included here.

## BLE write payload size

No MTU negotiation, MTU query, chunking, or application payload limit is implemented in the visible JavaScript source. Central sends pass Base64 text to the BLE PLX write call; peripheral sends pass text to the native module. The negotiated ATT/GATT write capacity and any native fragmentation behavior are unknown because the Android module is absent. Do not treat a conventional BLE default as a confirmed application limit.

## Interfaces for mesh work

The requested pure-TypeScript boundary can be defined as:

```ts
interface MeshLink {
  id: string;
  peerId: string;
  mtu: number;
  send(frame: Uint8Array): Promise<void>;
  onFrame(cb: (frame: Uint8Array) => void): () => void;
  close(): Promise<void>;
}

interface MeshTransport {
  onLinkUp(cb: (link: MeshLink) => void): () => void;
  onLinkDown(cb: (linkId: string) => void): () => void;
  links(): MeshLink[];
}
```

The fake transport can implement this boundary in pure TypeScript. The current central BLE APIs can potentially back a single central-mode link, but the existing peripheral wrapper cannot implement per-peer `MeshLink.send`, `onFrame`, and link lifecycle semantics on its own. Step 1 must not claim a behavior-preserving, multi-link BLE adapter until the missing native module/API is available or its interface is clarified. A TypeScript-only adapter around the currently visible peripheral API would otherwise conceal that limitation.

The application chat path still has no authenticated protocol, seen-store, outbox, or secure transport adapter integrated.

## Implemented routing core

The current `src/mesh/` implementation now provides:

- A 13-byte mesh packet codec in `packet.ts`.
- A transport-independent `MeshLink` / `MeshTransport` interface.
- A flood-routing engine in `routing.ts`.
- TTL decrementing for relayed packets.
- In-memory deduplication through `InMemorySeenStore`.
- Direct delivery to matching peers and flooding for unknown destinations.
- ACK packet generation back to the original source.
- Jest coverage for codec and routing behavior.

The routing core is not yet connected to `react-native-ble-plx` or the native Android peripheral module. That integration remains blocked by the missing native peer-addressed send API described above.

## Secure protocol core

The `features/protocol-core` branch adds a transport-independent security layer:

- Each installation gets a local Ed25519 libp2p identity. Its private key is serialized into Expo SecureStore, and the public-key-derived Peer ID is the cryptographic identity.
- Pairing invitations contain a Peer ID and a required display name. Pairing must be initiated by an explicit, out-of-band invitation exchange; a BLE advertisement or name alone never establishes trust.
- Trusted peer records are stored locally in OS-protected storage. A peer name is bound to the approved Peer ID and cannot silently change.
- Connections use libp2p Noise XX with Yamux. No plaintext connection encrypter or fallback is configured. The connection gater rejects peers not in the local trust store after Noise authenticates their Peer ID.
- The private-message protocol performs a two-way, encrypted name check before sending a message. It rejects blank names, mismatches, malformed records, and messages over 4096 UTF-8 bytes.
- `SecureMeshProtocol` accepts injected libp2p transport factories. The in-memory transport is for tests only; this layer does not implement or claim to implement the missing Android BLE peripheral.

Metro maps libp2p's thin-waist address helper to its browser-safe implementation on Android because the package's React Native mapping imports Node's unavailable `node:os` module.

Expo SecureStore encrypts values using Android Keystore-backed storage and the iOS Keychain. The identity key is configured as available only while unlocked and device-only on iOS. Android uninstall removes the key; iOS Keychain data may persist across reinstalls with the same bundle ID, but the app must not rely on that behavior. Loss of the private key creates a new identity.

This is a protocol core, not yet the app's active chat path. The current chat hook and legacy 16-bit mesh routing packets have not been migrated to Noise; do not describe the app as end-to-end encrypted until those paths are replaced and the Android BLE transport is integrated and independently reviewed. Noise protects message contents and authenticates trusted peers, but it does not prevent radio-level denial of service or hide all traffic metadata.

## Remote-branch prior art (not merged)

The remote branches were inspected without switching to or merging them:

- `origin/feature/ble-session-routing` and `origin/feature/location-sharing` contain `src/ble/SahaProtocol.ts` with JSON `ping`, `pong`, `message`, and `ack` envelopes. The location-sharing branch also contains a separate `locationTransport.ts`; its location-specific handling is not present in the current worktree.
- `origin/feature/ble-stability-and-storage` and `origin/feature/location-sharing` contain seen-message and outbox storage modules. These APIs are also absent from the current worktree.
- The remote `SahaProtocol` is application-level JSON; mesh framing should be an outer envelope with opaque payload bytes so these existing payloads are not replaced. Those branches use a different Expo dependency baseline and Bun tests, so their files are reference only, not a directly compatible merge target for this checkout.
