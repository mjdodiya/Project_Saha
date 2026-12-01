import { useCallback, useEffect, useState } from "react";

import { BleScanner } from "@/ble/BleScanner";
import type {
  BleScannerStatus,
  BluetoothState,
  DiscoveredDevice,
} from "@/ble/types";

export function useBleScanner() {
  const [bluetoothState, setBluetoothState] =
    useState<BluetoothState>("Unknown" as BluetoothState);
  const [status, setStatus] = useState<BleScannerStatus>("idle");
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [totalDeviceCount, setTotalDeviceCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");

  const [scanner] = useState(() => {
    return new BleScanner({
      onBluetoothStateChange: setBluetoothState,
      onStatusChange: setStatus,
      onDevicesChange: (result) => {
        setDevices(result.devices);
        setTotalDeviceCount(result.totalDeviceCount);
      },
      onError: setErrorMessage,
    });
  });

  useEffect(() => {
    scanner?.listenForState();

    return () => {
      scanner?.cleanup();
    };
  }, [scanner]);

  const startScan = useCallback(() => {
    void scanner.startScan();
  }, [scanner]);

  const stopScan = useCallback(() => {
    void scanner.stopScan();
  }, [scanner]);

  return {
    bluetoothState,
    status,
    devices,
    totalDeviceCount,
    errorMessage,
    isScanning: status === "scanning",
    startScan,
    stopScan,
  };
}
