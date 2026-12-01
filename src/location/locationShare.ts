/**
 * A small, transport-independent contract for a one-time location share.
 *
 * This module deliberately does not request permissions, read device location,
 * render UI, or send data. Those concerns can be added only after the product
 * flow and the BLE transport are agreed.
 */
export type LocationShare = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  capturedAt: number;
};

const MAX_ACCURACY_METERS = 100_000;

/** Returns an immutable, serializable share or `null` when the data is unsafe. */
export function createLocationShare(
  input: LocationShare,
): Readonly<LocationShare> | null {
  const { latitude, longitude, accuracyMeters, capturedAt } = input;

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    !Number.isFinite(capturedAt) ||
    capturedAt <= 0 ||
    (accuracyMeters !== undefined &&
      (!Number.isFinite(accuracyMeters) ||
        accuracyMeters < 0 ||
        accuracyMeters > MAX_ACCURACY_METERS))
  ) {
    return null;
  }

  return Object.freeze({
    latitude,
    longitude,
    ...(accuracyMeters === undefined ? {} : { accuracyMeters }),
    capturedAt,
  });
}
