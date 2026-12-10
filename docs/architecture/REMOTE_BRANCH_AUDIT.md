# Remote branch audit

**Audit date:** 2026-12-10  
**Reference baseline:** `origin/main` at `1ec6a89`

## Result

No remote branch is safe to merge wholesale into the SDK 56 baseline. The
remote BLE branches contain valuable implementation evidence, but they combine
native transport work with divergent UI, SDK 57 upgrades, and unrelated files.
Adopt individual, reviewed changes in focused branches only.

| Remote branch | Relation to `main` | SDK | Reusable evidence | Merge decision |
| --- | --- | --- | --- | --- |
| `origin/feature/ble-peripheral` | 25 ahead / 2 behind | 57 / RN 0.86.3 | Android GATT server, SAHA service, RX writes, TX notifications, central connection events | Do not merge; extract/review native peripheral API in BLE transport branch |
| `origin/feature/ble-session-routing` | 26 ahead / 2 behind | 57 / RN 0.86.3 | JSON envelope, connection/session fixes | Do not merge; envelope is not a replacement for authenticated secure framing |
| `origin/feature/ble-notifications` | 26 ahead / 2 behind | 57 / RN 0.86.3 | Central manager, foreground/background notification experiments | Do not merge; evaluate lifecycle/background code separately after transport reliability |
| `origin/feature/ble-stability-and-storage` | 28 ahead / 2 behind | 57 / RN 0.86.3 | MMKV outbox, seen-message storage, pipeline tests | Do not merge; contains competing UI and committed JVM crash/replay logs; storage design must be reconsidered against SQLite requirement |
| `origin/feature/location-sharing` | 1 ahead / 0 behind | 56 / RN 0.85.3 | Minimal validated location payload contract | Retain as focused reference; no transport/location execution yet |
| `origin/feature/multi-hop-routing` | 0 ahead / 0 behind | 56 / RN 0.85.3 | None beyond main | No action; equivalent to main |
| `origin/feature/protocol-core` | 4 ahead / 0 behind | 56 / RN 0.85.3 | Secure identity, pairing, routing core, SDK 56 baseline | Active protocol branch; continue through focused commits |
| `origin/ui` | 4 ahead / 0 behind | 57 / RN 0.86.3 | Supplied logo/splash checkpoint plus protocol-core ancestry | Do not use as integration baseline until SDK is reconciled and UI changes are isolated |

## Detailed BLE transport finding

The remote peripheral implementation exposes a GATT RX characteristic for
central-to-peripheral writes and a TX notification characteristic for
peripheral-to-central messages. It tracks connected centrals, but its exposed
JavaScript operation is `sendNotification(payload)`, which sends the same
payload to every connected central. This is a broadcast primitive, not a
peer-addressed `MeshLink`.

The active secure protocol requires an independently addressable duplex link,
bounded frame size, lifecycle events, and a reliable way to bind the connected
BLE peer to an authenticated identity. Those capabilities must be designed and
tested before raw BLE chat is replaced.

## Reuse policy

1. Do not merge remote branch histories.
2. Keep the project-wide baseline on Expo SDK 56.
3. Copy or reimplement only the smallest reviewed native/TypeScript transport
   components required by a documented interface.
4. Exclude all design screens, dependency upgrades, package-lock files, crash
   logs, replay logs, and broad background-service changes from transport work.
5. Add unit and physical-device tests before activating any extracted code.
