# Known limitations

- SDK 56 is intentionally retained despite Expo Doctor's Hermes V1 advisory;
  track memory behavior on physical devices.
- The active chat path is not encrypted and must not be described as private or
  end-to-end encrypted.
- The protocol core's in-memory libp2p transport tests are not BLE integration
  tests.
- No tracked peer-addressed native peripheral transport, fragmentation, or
  reassembly exists in the protocol-core baseline.
- No durable queue/store-carry-forward database or multi-hop physical test
  exists.
- Existing remote BLE branches are reference material only until their native
  API, security, and UI changes are individually reviewed.
