# Current state assessment

**Assessment date:** 2026-12-10  
**Assessed baseline:** `feature/protocol-core` at `ec7cc32`  
**Scope:** tracked repository state and available remote feature branches. Generated local Android output is not treated as tracked source.

## Maturity

SAHA is a proof-of-concept Android-first Expo application with real BLE discovery,
central GATT connection, peripheral bridge abstractions, a UI prototype, and a
separately tested secure/mesh protocol core. It is not yet a reliable offline
mesh communication product because the active chat path has not been connected
to the secure protocol, the peripheral native module is not tracked in the
baseline, and durable store-carry-forward is absent.

## Existing architecture

| Layer | Current implementation | Status |
| --- | --- | --- |
| Application | Expo Router screens for home, scanner, and chat | Partial; current UI is not the approved final design |
| BLE transport | `react-native-ble-plx` scanner/central client, common service/RX/TX UUIDs, Base64 text framing | Partial; no fragmentation/reassembly or transport contract |
| Peripheral | TypeScript wrapper around `NativeModules.SahaBlePeripheral` | Incomplete in the tracked protocol baseline; native implementation exists only in remote branch history/local generated output |
| Identity/security | Ed25519 identity, SecureStore adapter, pairing invitations, trust records, libp2p Noise/Yamux secure protocol | Implemented and unit-tested, but not on live chat path |
| Routing | Packet codec, deduplication, TTL, controlled flood-routing core | Implemented and unit-tested, but no BLE adapter or persistence |
| Persistence | Expo SecureStore for identity/trust | Partial; no tracked SQLite queue, message store, or expiry store |

## Completed functionality

- Android BLE permissions, device scanning, SAHA service identification, and
  central-role connection test (`ping` write / `pong` notification).
- A peripheral bridge API for status, advertising lifecycle, incoming writes,
  central connection events, and outgoing notifications.
- UTF-8-safe Base64 helpers and BLE encoding tests.
- Secure device identity, out-of-band pairing invitation parsing, trusted-peer
  records, Noise-encrypted libp2p private messages, and peer-name verification.
- Pure TypeScript mesh packet/routing logic: bounded headers, TTL handling,
  duplicate suppression, direct delivery, controlled flooding, and ACK creation.
- 29 current unit tests pass on the SDK 56 protocol-core baseline.

## Incomplete functionality

- No peer-addressed, framed BLE `MeshLink` adapter joins central/peripheral GATT
  transport to `SecureMeshProtocol` or `RoutingEngine`.
- Active chat still writes Base64 plain text directly to RX and broadcasts raw
  text via TX notifications; it is not end-to-end encrypted.
- No GATT payload fragmentation, reassembly, negotiated MTU policy, delivery
  queue, retry policy, reconnection synchronization, or message expiry.
- No tracked SQLite persistence for peers, queues, deduplication, communities,
  or locations.
- No device revocation, session-key rotation, replay-resistant persistent state,
  moderation, rate limits, or community authorization.
- Location sharing is only a minimal payload foundation on a separate branch;
  it has no consent flow, fused-location integration, encryption, or expiry.
- No two-device BLE integration test has passed in the tracked baseline.

## Technical debt and performance concerns

- Existing peripheral `sendNotification(payload)` broadcasts to all connected
  centrals and cannot target a single peer. It cannot safely represent a
  `MeshLink` without native API work.
- The native peripheral implementation and Android build integration are not
  tracked in `feature/protocol-core`; reproducible native builds require those
  sources to be intentionally integrated.
- Scanning has a fixed 10-second timeout. There is no adaptive scan scheduling,
  batching, connection scheduling, or low-battery policy.
- The scanner screen currently fails lint due to synchronous state reset inside
  an effect; this is pre-existing and must be fixed in a focused maintenance
  change.
- Expo SDK 56 has an upstream Hermes V1 memory-regression advisory. SDK 56 is
  currently required; record and monitor this risk rather than silently moving
  individual branches to SDK 57.

## Security gaps

- The live BLE chat transport is plaintext at the application layer.
- Advertised node identifiers/names are not cryptographically bound to the
  identity characteristic or a trusted peer record.
- No persistent replay cache or authenticated framing is used by current BLE
  messages.
- Pairing is implemented as an out-of-band invitation primitive but has no UI,
  peer verification UX, revocation flow, or BLE exchange adapter.
- SecureStore protects local identity material where available, but it is not a
  durable message database and may reject large values; only small key material
  belongs there.

## Remote branch findings

Remote branches contain useful prior art but must not be merged wholesale:

- `origin/feature/ble-peripheral`: Android GATT server, RX writes, TX
  notifications, connected-central tracking.
- `origin/feature/ble-notifications`: central manager, background/notification
  experiments, and related native code.
- `origin/feature/ble-session-routing`: JSON envelopes and session fixes.
- `origin/feature/ble-stability-and-storage`: outbox/seen stores using MMKV.

These branches also include divergent UI and broad historical changes. Reuse
individual transport concepts only after interface and security review.

See [REMOTE_BRANCH_AUDIT.md](REMOTE_BRANCH_AUDIT.md) for the branch-by-branch
compatibility matrix and explicit reuse policy.

## Recommended implementation sequence

1. Document and commit the target system/transport/security architecture.
2. Track and test the native peripheral source in a dedicated BLE transport
   branch; add a peer-addressed send API and MTU/frame events.
3. Implement a bounded BLE frame codec plus fragmentation/reassembly tests.
4. Implement a `MeshLink` adapter and integration tests that prove encrypted
   trusted-peer messaging over BLE.
5. Add SQLite-backed queues, persistent deduplication, expiry, retry, and
   store-carry-forward before enabling multi-hop delivery.
6. Integrate pairing and security state into the application UI.
7. Add location sharing only after consent, encryption, expiration, and
   retention controls are designed.
