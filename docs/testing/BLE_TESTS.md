# BLE transport test plan

## Automated tests

- Frame encode/decode and invalid-header rejection.
- Fragmentation boundaries and byte-exact reassembly.
- Duplicate and out-of-order fragments.
- Conflicting fragments, buffer/message-limit rejection, and expiry.
- Per-peer isolation and disconnect cleanup.

## Executed evidence

`src/ble/BleFrame.test.ts` covers frame validation, out-of-order reassembly,
duplicate suppression, peer isolation, disconnect cleanup, expiry, assembly
limits, and conflicting-fragment rejection. These tests validate the pure frame
layer only; no physical-device claim is implied.

## Physical-device tests

Execute with two Android development builds after native peer addressing is
available. Record device models, Android versions, negotiated MTU, payload
sizes, reconnect behavior, and failures in the implementation progress log.

Do not mark BLE transport reliable based only on unit tests.
