# Location sharing foundation

This branch is intentionally a small, `main`-based foundation. It does not
change the application's screens, navigation, styling, BLE implementation, or
location permissions.

## What exists

`src/location/locationShare.ts` provides a transport-independent, immutable
payload for a single captured location:

- latitude and longitude are range-checked;
- capture time is required;
- accuracy is optional and bounded; and
- malformed values are rejected by returning `null`.

The module has no side effects: it neither reads the device location nor sends
or persists it. It therefore cannot share a location without a future,
explicit user action and an approved transport integration.

## Deliberately deferred

- UI, navigation, and any design changes (these remain owned by `main`);
- runtime permission requests and `expo-location` access;
- BLE message framing, delivery/acknowledgements, retries, or storage;
- continuous/background sharing, tracking, maps, or recipient selection.

## Next incremental stage

After a consent flow is defined, add a narrowly-scoped adapter that obtains one
foreground location fix, creates this payload, and hands it to the existing
transport. Keep permission handling, transport delivery, and UI in separate
reviewable changes.
