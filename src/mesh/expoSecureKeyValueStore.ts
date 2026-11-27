import * as SecureStore from "expo-secure-store";

import type { SecureKeyValueStore } from "./secureKeyValueStore";

const STORAGE_OPTIONS = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function createExpoSecureKeyValueStore(): Promise<SecureKeyValueStore> {
  if (!(await SecureStore.isAvailableAsync())) {
    throw new Error("OS-protected secure storage is unavailable on this platform");
  }

  return {
    getItemAsync: (key) => SecureStore.getItemAsync(key),
    setItemAsync: (key, value) =>
      SecureStore.setItemAsync(key, value, STORAGE_OPTIONS),
    deleteItemAsync: (key) =>
      SecureStore.deleteItemAsync(key, STORAGE_OPTIONS),
  };
}
