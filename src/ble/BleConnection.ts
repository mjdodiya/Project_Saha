import { bleManager } from "./BleManager";
import { SAHA_BLE_CONFIG } from "./config";
import type { ConnectionTestState } from "./types";
import type { Characteristic, Device, Subscription } from "react-native-ble-plx";

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";

export function encodeBase64(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let codePoint = input.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < input.length) {
      const low = input.charCodeAt(++i);
      if (low >= 0xdc00 && low <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
      }
    }

    if (codePoint <= 0x7f) {
      bytes.push(codePoint);
    } else if (codePoint <= 0x7ff) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint <= 0xffff) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }

  let output = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const first = bytes[i];
    const second = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const third = i + 2 < bytes.length ? bytes[i + 2] : 0;
    output += BASE64_CHARS.charAt(first >> 2);
    output += BASE64_CHARS.charAt(((first & 3) << 4) | (second >> 4));
    output += i + 1 < bytes.length
      ? BASE64_CHARS.charAt(((second & 15) << 2) | (third >> 6))
      : "=";
    output += i + 2 < bytes.length
      ? BASE64_CHARS.charAt(third & 63)
      : "=";
  }
  return output;
}

export function decodeBase64(input: string): string {
  const cleaned = input.replace(/[^A-Za-z0-9+/=]/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const enc1 = BASE64_CHARS.indexOf(cleaned.charAt(i));
    const enc2 = BASE64_CHARS.indexOf(cleaned.charAt(i + 1));
    const enc3 = cleaned.charAt(i + 2) === "="
      ? 64
      : BASE64_CHARS.indexOf(cleaned.charAt(i + 2));
    const enc4 = cleaned.charAt(i + 3) === "="
      ? 64
      : BASE64_CHARS.indexOf(cleaned.charAt(i + 3));

    if (enc1 < 0 || enc2 < 0) {
      break;
    }
    bytes.push((enc1 << 2) | (enc2 >> 4));
    if (enc3 !== 64) {
      bytes.push(((enc2 & 15) << 4) | (enc3 >> 2));
    }
    if (enc4 !== 64) {
      bytes.push(((enc3 & 3) << 6) | enc4);
    }
  }

  let output = "";
  for (let i = 0; i < bytes.length;) {
    const byte1 = bytes[i++];
    if (byte1 <= 0x7f) {
      output += String.fromCharCode(byte1);
    } else if (byte1 >= 0xc2 && byte1 <= 0xdf) {
      const byte2 = bytes[i++];
      output += String.fromCharCode(((byte1 & 0x1f) << 6) | (byte2 & 0x3f));
    } else if (byte1 >= 0xe0 && byte1 <= 0xef) {
      const byte2 = bytes[i++];
      const byte3 = bytes[i++];
      output += String.fromCharCode(
        ((byte1 & 0x0f) << 12) |
        ((byte2 & 0x3f) << 6) |
        (byte3 & 0x3f),
      );
    } else if (byte1 >= 0xf0 && byte1 <= 0xf4) {
      const byte2 = bytes[i++];
      const byte3 = bytes[i++];
      const byte4 = bytes[i++];
      const codePoint =
        ((byte1 & 0x07) << 18) |
        ((byte2 & 0x3f) << 12) |
        ((byte3 & 0x3f) << 6) |
        (byte4 & 0x3f);
      const offset = codePoint - 0x10000;
      output += String.fromCharCode(
        0xd800 | (offset >> 10),
        0xdc00 | (offset & 0x3ff),
      );
    }
  }
  return output;
}

export type ConnectionTestResult = {
  success: boolean;
  readIdentity: string | null;
  receivedNotification: string | null;
  errorMessage: string | null;
  stepsLog: string[];
};

export async function runSahaConnectionTest(
  deviceId: string,
  onStateChange?: (state: ConnectionTestState, stepLog: string) => void,
): Promise<ConnectionTestResult> {
  const stepsLog: string[] = [];

  const logStep = (state: ConnectionTestState, message: string) => {
    const logLine = `[BLE-TEST] ${message}`;
    stepsLog.push(logLine);
    if (__DEV__) {
      console.log(logLine);
    }
    onStateChange?.(state, message);
  };

  let connectedDevice: Device | null = null;
  let txSubscription: Subscription | null = null;

  try {
    logStep("connecting", `Connecting to device ${deviceId}...`);

    const rawManager = bleManager.getNativeManager();
    if (!rawManager) {
      throw new Error("react-native-ble-plx manager unavailable");
    }

    connectedDevice = await rawManager.connectToDevice(deviceId, { timeout: 10000 });
    logStep("connecting", `Connected to ${deviceId}`);

    logStep("discovering", "Discovering services and characteristics...");
    await connectedDevice.discoverAllServicesAndCharacteristics();
    logStep("discovering", "Discovered GATT services");

    logStep("reading_identity", "Reading Identity characteristic...");
    let readIdentity: string | null = null;
    try {
      const identityChar: Characteristic = await connectedDevice.readCharacteristicForService(
        SAHA_BLE_CONFIG.serviceUuid,
        SAHA_BLE_CONFIG.identityUuid,
      );
      if (identityChar.value) {
        readIdentity = decodeBase64(identityChar.value);
        logStep("reading_identity", `Read Identity: "${readIdentity}"`);
      } else {
        logStep("reading_identity", "Identity characteristic was empty");
      }
    } catch (readError) {
      const msg = readError instanceof Error ? readError.message : "Read error";
      logStep("reading_identity", `Identity read warning: ${msg}`);
    }

    logStep("subscribing_tx", "Subscribing to TX characteristic notifications...");

    let receivedNotification: string | null = null;

    const notificationPromise = new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("Timeout waiting for TX notification (pong)"));
      }, 7000);

      if (!connectedDevice) {
        clearTimeout(timeout);
        reject(new Error("Device disconnected before subscribing"));
        return;
      }

      txSubscription = connectedDevice.monitorCharacteristicForService(
        SAHA_BLE_CONFIG.serviceUuid,
        SAHA_BLE_CONFIG.txUuid,
        (error, characteristic) => {
          if (error) {
            clearTimeout(timeout);
            reject(new Error(`Notification error: ${error.message}`));
            return;
          }
          if (characteristic?.value) {
            const decoded = decodeBase64(characteristic.value);
            clearTimeout(timeout);
            resolve(decoded);
          }
        },
      );
    });

    logStep("writing_ping", 'Writing "ping" to RX characteristic...');
    const pingBase64 = encodeBase64("ping");
    await connectedDevice.writeCharacteristicWithResponseForService(
      SAHA_BLE_CONFIG.serviceUuid,
      SAHA_BLE_CONFIG.rxUuid,
      pingBase64,
    );
    logStep("writing_ping", 'Wrote "ping" to RX. Awaiting "pong" notification...');

    receivedNotification = await notificationPromise;
    logStep("ping_pong_success", `Received TX notification: "${receivedNotification}"`);

    // Clean disconnect
    if (txSubscription) {
      (txSubscription as Subscription).remove();
    }
    await connectedDevice.cancelConnection();

    return {
      success: true,
      readIdentity,
      receivedNotification,
      errorMessage: null,
      stepsLog,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Connection test failed";
    logStep("error", `Error: ${msg}`);

    if (txSubscription) {
      (txSubscription as Subscription).remove();
    }
    if (connectedDevice) {
      try {
        await connectedDevice.cancelConnection();
      } catch {
        // Ignore cleanup errors
      }
    }

    return {
      success: false,
      readIdentity: null,
      receivedNotification: null,
      errorMessage: msg,
      stepsLog,
    };
  }
}
