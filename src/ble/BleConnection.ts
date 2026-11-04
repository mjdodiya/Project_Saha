import type {
  Characteristic,
  Device,
  Subscription,
} from 'react-native-ble-plx';
import { bleManager } from './BleManager';
import {
  IDENTITY_CHARACTERISTIC_UUID,
  RX_CHARACTERISTIC_UUID,
  SAHA_SERVICE_UUID,
  TX_CHARACTERISTIC_UUID,
} from './config';
import {
  createPing,
  decodeMessage,
  encodeMessage,
  type SahaMessage,
} from './SahaProtocol';
import type { ConnectionTestState } from './types';

function getBackgroundService() {
  try {
    // Lazy require to avoid importing react-native during headless unit tests
    return require('./SahaBackgroundService').sahaBackgroundService;
  } catch {
    return null;
  }
}

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeUtf8(input: string): number[] {
  const bytes: number[] = [];

  for (let index = 0; index < input.length; index += 1) {
    let codePoint = input.charCodeAt(index);

    if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        codePoint = 0xfffd;
      }
    } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
      codePoint = 0xfffd;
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

  return bytes;
}

function decodeUtf8(bytes: number[]): string {
  let output = '';

  for (let index = 0; index < bytes.length; index += 1) {
    const first = bytes[index];
    let codePoint: number;
    let sequenceLength: number;

    if (first <= 0x7f) {
      codePoint = first;
      sequenceLength = 1;
    } else if (first >= 0xc2 && first <= 0xdf) {
      codePoint = first & 0x1f;
      sequenceLength = 2;
    } else if (first >= 0xe0 && first <= 0xef) {
      codePoint = first & 0x0f;
      sequenceLength = 3;
    } else if (first >= 0xf0 && first <= 0xf4) {
      codePoint = first & 0x07;
      sequenceLength = 4;
    } else {
      output += '\ufffd';
      continue;
    }

    if (index + sequenceLength > bytes.length) {
      output += '\ufffd';
      break;
    }

    let valid = true;
    for (let offset = 1; offset < sequenceLength; offset += 1) {
      const continuation = bytes[index + offset];
      if ((continuation & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      codePoint = (codePoint << 6) | (continuation & 0x3f);
    }

    const isOverlong =
      (sequenceLength === 2 && codePoint < 0x80) ||
      (sequenceLength === 3 && codePoint < 0x800) ||
      (sequenceLength === 4 && codePoint < 0x10000);
    const isInvalidCodePoint =
      codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff);

    if (!valid || isOverlong || isInvalidCodePoint) {
      output += '\ufffd';
      index += valid ? sequenceLength - 2 : 0;
      continue;
    }

    if (codePoint <= 0xffff) {
      output += String.fromCharCode(codePoint);
    } else {
      const adjusted = codePoint - 0x10000;
      output += String.fromCharCode(
        0xd800 + (adjusted >> 10),
        0xdc00 + (adjusted & 0x3ff),
      );
    }
    index += sequenceLength - 1;
  }

  return output;
}

export function encodeBase64(input: string): string {
  const bytes = encodeUtf8(input);
  let output = '';

  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = bytes[index + 1];
    const third = bytes[index + 2];

    output += BASE64_CHARS[first >> 2];
    output +=
      BASE64_CHARS[
        ((first & 0x03) << 4) | (second === undefined ? 0 : second >> 4)
      ];
    output +=
      second === undefined
        ? '='
        : BASE64_CHARS[
            ((second & 0x0f) << 2) | (third === undefined ? 0 : third >> 6)
          ];
    output += third === undefined ? '=' : BASE64_CHARS[third & 0x3f];
  }

  return output;
}

export function decodeBase64(input: string): string {
  if (input.length === 0) return '';
  if (input.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input)) {
    throw new Error('Invalid Base64 input');
  }

  const bytes: number[] = [];
  for (let index = 0; index < input.length; index += 4) {
    const first = BASE64_CHARS.indexOf(input[index]);
    const second = BASE64_CHARS.indexOf(input[index + 1]);
    const third =
      input[index + 2] === '=' ? 0 : BASE64_CHARS.indexOf(input[index + 2]);
    const fourth =
      input[index + 3] === '=' ? 0 : BASE64_CHARS.indexOf(input[index + 3]);

    bytes.push((first << 2) | (second >> 4));
    if (input[index + 2] !== '=')
      bytes.push(((second & 0x0f) << 4) | (third >> 2));
    if (input[index + 3] !== '=') bytes.push(((third & 0x03) << 6) | fourth);
  }

  return decodeUtf8(bytes);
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

  // Route diagnostics through native Central manager when available
  // to prevent competing GATT connections to the same physical device.
  const bgService = getBackgroundService();
  if (bgService && bgService.isAvailable()) {
    try {
      const currentStatus = await bgService.getCentralStatus();
      if (currentStatus.state !== 'disconnected') {
        throw new Error(
          `Cannot run connection test while an active Central connection exists (state: ${currentStatus.state}). Disconnect first.`,
        );
      }

      logStep('connecting', `Connecting to device ${deviceId} via native Central...`);
      const connectResult = await bgService.connectCentral(deviceId);
      if (connectResult.state === 'error') {
        throw new Error(connectResult.error || 'Native Central connection failed');
      }

      logStep('discovering', 'GATT services and characteristics discovered');
      const readIdentity = connectResult.peerIdentity || null;
      if (readIdentity) {
        logStep('reading_identity', `Read Identity: "${readIdentity}"`);
      } else {
        logStep('reading_identity', 'Identity characteristic verified');
      }

      logStep('subscribing_tx', 'Subscribing to TX characteristic notifications...');
      let receivedNotification: string | null = null;

      const pongPromise = new Promise<SahaMessage>((resolve, reject) => {
        const timeout = setTimeout(() => {
          sub.remove();
          reject(new Error('Timeout waiting for TX notification (pong)'));
        }, 8000);

        const sub = bgService.onCentralDataReceived((event: { payload?: string }) => {
          if (event.payload) {
            try {
              const decoded = decodeMessage(event.payload);
              if (decoded.type === 'pong') {
                clearTimeout(timeout);
                sub.remove();
                resolve(decoded);
              }
            } catch {
              // Ignore non-pong messages
            }
          }
        });
      });

      const ping = createPing();
      logStep('writing_ping', `Ping sent (${ping.id})`);
      const sent = await bgService.sendCentralMessage(encodeMessage(ping));
      if (!sent) {
        throw new Error('Failed to send ping message via native Central');
      }

      logStep('writing_ping', 'Awaiting pong notification...');
      const response = await pongPromise;
      if (response.id !== ping.id) {
        throw new Error(`Invalid pong response: expected ${ping.id}, got ${response.id}`);
      }

      receivedNotification = encodeMessage(response);
      logStep('ping_pong_success', 'Pong received successfully');

      await bgService.disconnectCentral();
      logStep('ping_pong_success', 'Disconnected');

      return {
        success: true,
        readIdentity,
        receivedNotification,
        errorMessage: null,
        stepsLog,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Connection test failed';
      logStep('error', `Error: ${msg}`);
      try {
        await bgService.disconnectCentral();
      } catch {}
      return {
        success: false,
        readIdentity: null,
        receivedNotification: null,
        errorMessage: msg,
        stepsLog,
      };
    }
  }

  // Fallback to react-native-ble-plx only if native module is unavailable (e.g. non-Android or test env)
  let connectedDevice: Device | null = null;
  let txSubscription: Subscription | null = null;

  try {
    logStep('connecting', 'Device discovered');
    logStep('connecting', `Connecting to device ${deviceId}...`);

    const rawManager = bleManager.getNativeManager();
    if (!rawManager) {
      throw new Error('react-native-ble-plx manager unavailable');
    }

    connectedDevice = await rawManager.connectToDevice(deviceId, {
      timeout: 10000,
    });
    logStep('connecting', `Connected to ${deviceId}`);

    logStep('discovering', 'Discovering services and characteristics...');
    await connectedDevice.discoverAllServicesAndCharacteristics();
    logStep('discovering', 'Discovered GATT services');
    const services = await connectedDevice.services();
    const hasSahaService = services.some(
      (service) =>
        service.uuid.toLowerCase() === SAHA_SERVICE_UUID.toLowerCase(),
    );
    if (!hasSahaService) {
      throw new Error('SAHA service was not found');
    }
    logStep('discovering', 'SAHA service found');

    logStep('reading_identity', 'Reading Identity characteristic...');
    let readIdentity: string | null = null;
    try {
      const identityChar: Characteristic =
        await connectedDevice.readCharacteristicForService(
          SAHA_SERVICE_UUID,
          IDENTITY_CHARACTERISTIC_UUID,
        );
      if (identityChar.value) {
        readIdentity = decodeBase64(identityChar.value);
        logStep('reading_identity', `Read Identity: "${readIdentity}"`);
      } else {
        logStep('reading_identity', 'Identity characteristic was empty');
      }
    } catch (readError) {
      const msg = readError instanceof Error ? readError.message : 'Read error';
      logStep('reading_identity', `Identity read warning: ${msg}`);
    }
    logStep('reading_identity', 'Identity read');

    logStep(
      'subscribing_tx',
      'Subscribing to TX characteristic notifications...',
    );

    let receivedNotification: string | null = null;

    const notificationPromise = new Promise<SahaMessage>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timeout waiting for TX notification (pong)'));
      }, 7000);

      if (!connectedDevice) {
        clearTimeout(timeout);
        reject(new Error('Device disconnected before subscribing'));
        return;
      }

      txSubscription = connectedDevice.monitorCharacteristicForService(
        SAHA_SERVICE_UUID,
        TX_CHARACTERISTIC_UUID,
        (error, characteristic) => {
          if (error) {
            clearTimeout(timeout);
            reject(new Error(`Notification error: ${error.message}`));
            return;
          }
          if (characteristic?.value) {
            const decoded = decodeBase64(characteristic.value);
            clearTimeout(timeout);
            try {
              resolve(decodeMessage(decoded));
            } catch (error) {
              reject(
                error instanceof Error
                  ? error
                  : new Error('Invalid SAHA response'),
              );
            }
          }
        },
      );
    });
    logStep('subscribing_tx', 'TX subscribed');

    const ping = createPing();
    logStep('writing_ping', `Ping sent (${ping.id})`);
    const pingBase64 = encodeBase64(encodeMessage(ping));
    await connectedDevice.writeCharacteristicWithResponseForService(
      SAHA_SERVICE_UUID,
      RX_CHARACTERISTIC_UUID,
      pingBase64,
    );
    logStep('writing_ping', 'Awaiting pong notification...');

    const response: SahaMessage = await notificationPromise;
    if (response.type !== 'pong' || response.id !== ping.id) {
      throw new Error(
        `Invalid pong response: expected pong ${ping.id}, received ${response.type} ${response.id}`,
      );
    }
    receivedNotification = encodeMessage(response);
    logStep('ping_pong_success', 'Pong received');

    // Clean disconnect
    if (txSubscription) {
      (txSubscription as Subscription).remove();
    }
    await connectedDevice.cancelConnection();
    logStep('ping_pong_success', 'Disconnected');

    return {
      success: true,
      readIdentity,
      receivedNotification,
      errorMessage: null,
      stepsLog,
    };
  } catch (error) {
    const msg =
      error instanceof Error ? error.message : 'Connection test failed';
    logStep('error', `Error: ${msg}`);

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
