# ADR-002: Versioned framed GATT transport

**Status:** Accepted for Phase 1  
**Date:** 2026-12-10

## Context

The existing chat path sends arbitrary Base64 text directly through GATT RX/TX.
It has no application framing, fragmentation, reassembly, bounds, or
peer-addressed peripheral sends. `SecureMeshProtocol` needs a reliable duplex
byte transport; raw text notifications do not meet that contract.

## Options considered

1. **Keep direct Base64 text.** Lowest immediate cost, but cannot safely carry
   larger encrypted records or distinguish partial/duplicate frames.
2. **Use the remote JSON envelope.** Adds message labels, but is text-heavy,
   does not define fragmentation, and is unauthenticated.
3. **Add a versioned binary transport frame.** Provides bounded fragmentation,
   reassembly, and an opaque byte boundary while preserving the current GATT
   UUIDs.

## Decision

Adopt option 3. Retain the existing RX/TX GATT contract, but carry versioned
binary frames encoded for the characteristic transport. Keep encryption,
identity, routing, acknowledgements, retry, and persistence above this layer.

## Consequences

- Existing raw chat send/receive calls will migrate only after a full frame
  adapter and physical-device tests exist.
- Native peripheral code must gain peer-addressed notification APIs before
  secure per-peer messaging is enabled.
- The frame format is versioned to permit a future compatible evolution.
