# Protocol core on Expo SDK 56

## Baseline

`feature/protocol-core` targets Expo SDK 56 and React Native 0.85.3. The
dependency set is aligned through `bun expo install --fix`; do not selectively
upgrade Expo or React Native packages on this branch.

## Secure protocol status

The branch contains a tested, transport-independent secure messaging core:

- Ed25519 device identity stored through Expo SecureStore;
- explicit out-of-band pairing and trusted-peer storage;
- libp2p Noise encryption with Yamux stream multiplexing; and
- authenticated private messages with a handshake and acknowledgement.

The current app chat path is **not** using this protocol yet. It still sends
Base64-encoded text through the existing BLE RX/TX characteristics.

## BLE-link integration boundary

The remote BLE branches were reviewed before this work. They provide useful
GATT building blocks—central writes to RX, peripheral TX notifications,
connection events, and message envelopes—but no peer-addressed duplex link
required by `SecureMeshProtocol`.

In particular, the native peripheral bridge exposes `sendNotification(payload)`
as a broadcast to all connected centrals. It cannot select one central and does
not provide per-peer frame lifecycle/MTU semantics. The secure link layer must
therefore add a framed, peer-addressed adapter before it replaces the live chat
path. Do not merge remote UI or MMKV storage implementations merely to obtain
this transport behavior.

## Verification and known SDK 56 limitation

- TypeScript and the protocol/BLE tests must pass before each integration
  checkpoint.
- Expo Doctor may report the documented Hermes V1 memory-regression advisory
  for SDK 56. Expo’s upstream fix is SDK 57; it remains an accepted known risk
  while SDK 56 is the required project baseline.
