import { useCallback, useEffect, useState } from "react";
import { sahaBackgroundService, requestNotificationPermission } from "@/ble/SahaBackgroundService";
import {
  sahaBlePeripheral,
  requestPeripheralPermissions,
} from "@/ble/SahaBlePeripheral";
import type { PeripheralInfo, PeripheralStatus } from "@/ble/types";

export function useBlePeripheral() {
  const [info, setInfo] = useState<PeripheralInfo>({
    status: "Stopped",
    nodeId: "...",
    advertisingName: "SAHA-...",
    errorMessage: null,
  });

  const [lastPayload, setLastPayload] = useState<{
    deviceId: string;
    payload: string;
    timestamp: number;
  } | null>(null);

  const updatePeripheralInfo = useCallback(async () => {
    try {
      const nodeId = await sahaBlePeripheral.getNodeId();
      const current = await sahaBlePeripheral.getStatus();
      setInfo({ ...current, nodeId });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to read peripheral status";
      setInfo((prev) => ({ ...prev, errorMessage: message }));
    }
  }, []);

  const startPeripheral = useCallback(async (): Promise<PeripheralInfo> => {
    if (!sahaBlePeripheral.isAvailable()) {
      const unavailable: PeripheralInfo = {
        status: "Unavailable",
        nodeId: "N/A",
        advertisingName: "SAHA-N/A",
        errorMessage: "Native BLE peripheral module is unavailable",
      };
      setInfo(unavailable);
      return unavailable;
    }

    // 1. Request Bluetooth runtime permissions first
    const hasBtPerms = await requestPeripheralPermissions();
    if (!hasBtPerms) {
      let nodeId = "UNKNOWN";
      try {
        nodeId = await sahaBlePeripheral.getNodeId();
      } catch {
        // ignore
      }
      const deniedInfo: PeripheralInfo = {
        status: "Advertising Failed",
        nodeId,
        advertisingName: `SAHA-${nodeId}`,
        errorMessage: "Bluetooth advertising permission denied",
      };
      setInfo(deniedInfo);
      return deniedInfo;
    }

    // 2. Request POST_NOTIFICATIONS on Android 13+ (denial must not block BLE)
    await requestNotificationPermission();

    // 3. Start native foreground service (now guaranteed to have Bluetooth permissions)
    const serviceStarted = await sahaBackgroundService.startBackgroundService();
    if (!serviceStarted) {
      setInfo((prev) => ({
        ...prev,
        errorMessage: "Background service failed to start",
      }));
    }

    // 4. Start Peripheral GATT server and advertising
    const result = await sahaBlePeripheral.startPeripheral();
    setInfo(result);
    return result;
  }, []);

  const stopPeripheral = useCallback(async () => {
    const result = await sahaBlePeripheral.stopPeripheral();
    setInfo(result);
    return result;
  }, []);

  useEffect(() => {
    let isMounted = true;

    async function init() {
      if (!sahaBlePeripheral.isAvailable()) {
        if (isMounted) {
          setInfo({
            status: "Unavailable",
            nodeId: "N/A",
            advertisingName: "SAHA-N/A",
            errorMessage: "Native BLE peripheral module is unavailable (run on physical Android with native dev build)",
          });
        }
        return;
      }

      let nodeId = "UNKNOWN";
      try {
        nodeId = await sahaBlePeripheral.getNodeId();
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to read node ID";
        if (isMounted) {
          setInfo((prev) => ({ ...prev, errorMessage: message }));
        }
      }
      if (isMounted) {
        setInfo((prev) => ({
          ...prev,
          nodeId,
          advertisingName: `SAHA-${nodeId}`,
        }));
      }

      // Check current native status before starting to prevent "Stopped" flash
      const currentStatus = await sahaBlePeripheral.getStatus();
      if (isMounted) {
        setInfo(currentStatus);
      }

      // Only auto-start if not already running
      const peripheralActiveOrStarting = [
        "Advertising",
        "Connected",
        "Initializing",
        "Service Registration Pending",
        "Advertising Pending",
      ].includes(currentStatus.status);
      if (!peripheralActiveOrStarting) {
        const result = await startPeripheral();
        if (isMounted) {
          setInfo(result);
        }
      } else {
        // Peripheral is already active/starting; ensure Bluetooth permissions before starting foreground service
        const hasBtPerms = await requestPeripheralPermissions();
        if (!hasBtPerms) {
          if (isMounted) {
            setInfo((prev) => ({
              ...prev,
              errorMessage: "Bluetooth permissions denied; background service disabled",
            }));
          }
        } else {
          await requestNotificationPermission();
          const started = await sahaBackgroundService.startBackgroundService();
          if (!started && isMounted) {
            setInfo((prev) => ({
              ...prev,
              errorMessage: prev.errorMessage ?? "Failed to start background BLE service",
            }));
          }
        }
      }
    }

    void init();

    const stateSub = sahaBlePeripheral.onStateChange((newInfo) => {
      if (isMounted) {
        setInfo(newInfo);
      }
    });

    const dataSub = sahaBlePeripheral.onDataReceived((data) => {
      if (isMounted) {
        setLastPayload({
          deviceId: data.deviceId,
          payload: data.payload,
          timestamp: Date.now(),
        });
      }
    });

    return () => {
      isMounted = false;
      stateSub.remove();
      dataSub.remove();
    };
  }, []);

  return {
    status: info.status,
    nodeId: info.nodeId,
    advertisingName: info.advertisingName,
    errorMessage: info.errorMessage,
    info,
    lastPayload,
    startPeripheral,
    stopPeripheral,
    refreshStatus: updatePeripheralInfo,
    isAvailable: sahaBlePeripheral.isAvailable(),
  };
}
