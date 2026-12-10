# BLE transport architecture

## Goal

Provide a reliable, bounded transport beneath routing and secure messaging. This
layer carries opaque bytes; it does not decide trust, encrypt messages, or route
packets.

## Design

SAHA uses a versioned application frame over the existing GATT service:

- Central to peripheral: write fragments to RX.
- Peripheral to central: notify fragments through TX.
- Every frame includes version, message ID, fragment index/count, and payload
  length.
- A reassembler accepts fragments in any order, rejects malformed/conflicting
  data, bounds pending messages and buffered bytes, and expires incomplete
  assemblies.

The frame payload is opaque to BLE. Future secure protocol records and routing
packets are encoded before framing and decoded only after reassembly.

## Implementation checkpoint

The first code checkpoint provides the platform-neutral frame codec and bounded
reassembler in `src/ble/BleFrame.ts`. It is not connected to the active chat
hook yet. Connecting it before the native peer-addressed API exists would turn
private-message behavior into an unsafe broadcast.

The codec is tested with 180-byte-or-smaller fragment payloads. The final
runtime limit must come from a future native MTU/ATT capacity report, not an
assumption about a device's default BLE MTU.

## Reliability boundary

GATT write success means only that the local BLE stack accepted a fragment. It
does not mean the remote app processed a complete message. End-to-end ACK,
retry, expiry, and store-carry-forward belong above this transport and will be
added in later milestones.

## Peer addressing

Central mode is naturally peer-addressed because it writes to one connected
`Device`. The current peripheral bridge exposes only broadcast notification.
Before secure messaging can run in peripheral mode, native Android must expose
an explicit `sendNotificationToCentral(deviceId, payload)` operation and report
peer lifecycle/MTU information. The transport layer must not pretend a
broadcast is a private peer link.

## Safety limits

Initial constants are deliberately conservative and covered by unit tests:

- 12-byte fixed header;
- 180-byte maximum encoded fragment payload;
- 64 fragments per message;
- 8 KiB maximum assembled message;
- 16 simultaneous assemblies per peer; and
- 30-second incomplete-assembly expiry.

The actual fragment payload will later be capped to the negotiated ATT/GATT
capacity minus the frame header. Native transport reports the usable capacity;
the JavaScript frame codec remains platform-neutral.

## Physical-device acceptance criteria

1. Two Android devices discover and connect.
2. A payload larger than one GATT frame reassembles byte-identically.
3. Out-of-order and duplicate fragments reassemble once.
4. Malformed, expired, and over-limit assemblies are rejected without a crash.
5. Disconnecting mid-message clears the affected peer assembly.
