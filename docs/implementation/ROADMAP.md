# SAHA implementation roadmap

## Milestone 0 — Baseline and architecture

- [x] Audit tracked code and remote branch prior art.
- [x] Restore `feature/protocol-core` to Expo SDK 56.
- [x] Document current state and risks.
- [ ] Review this assessment before major transport changes.

## Milestone 1 — Reliable BLE transport

**Branch:** `feature/ble-transport-hardening`

- Track/reconcile the Android peripheral implementation.
- Define a versioned binary frame envelope and explicit maximum payload.
- Add MTU-aware fragmentation/reassembly and bounded buffers.
- Add peer-addressed central/peripheral send semantics and connection events.
- Test discovery, connection interruption, reconnect, framing, and two-device
  GATT exchange.

**Acceptance:** a physical two-device test exchanges validated frames without
silent truncation or cross-peer broadcast.

## Milestone 2 — Secure link integration

**Branch:** `feature/secure-ble-link`

- Adapt trusted, peer-addressed BLE links to the protocol-core transport
  boundary.
- Carry authenticated/encrypted protocol records over the frame layer.
- Replace raw chat sends only after pairing and trusted-peer checks succeed.
- Reject malformed, oversized, replayed, and untrusted frames.

**Acceptance:** two paired devices exchange an encrypted private message over
BLE; an unpaired device is rejected; tests demonstrate both cases.

## Milestone 3 — Durable routing

**Branches:** `feature/routing-engine`, `feature/store-forward`

- Add SQLite stores for queues, seen IDs, expiry, and peer metadata.
- Connect the existing controlled-flood routing core to BLE links.
- Add bounded retry, TTL, acknowledgement, expiry, and store-carry-forward.
- Measure delivery ratio, latency, storage use, and battery impact.

## Milestone 4 — Application capabilities

- Community discovery/moderation and authorization.
- Pairing, privacy, and revocation UX.
- Encrypted, consent-based, latest-value location sharing.
- Adaptive scanning, batching, and low-battery policies.

## Guardrails

- Keep `main` stable; use focused branches and Conventional Commits.
- Keep all branches on Expo SDK 56 until an explicit project-wide upgrade
  decision is documented.
- Do not claim E2E encryption or mesh delivery until physical-device tests
  prove the active path.
