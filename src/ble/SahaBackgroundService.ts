import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import type { ChatMessage } from './types';

const { SahaBlePeripheral } = NativeModules;

const serviceEmitter = SahaBlePeripheral
  ? new NativeEventEmitter(SahaBlePeripheral)
  : null;

/**
 * Request POST_NOTIFICATIONS runtime permission on Android 13+ (API 33).
 * Returns true if the permission is granted (or not needed on older APIs).
 * Only shows the system dialog once; subsequent calls check without prompting.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;

  // POST_NOTIFICATIONS was added in Android 13 (API 33)
  if (Platform.Version < 33) return true;

  try {
    const alreadyGranted = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    if (alreadyGranted) return true;

    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    const granted = result === PermissionsAndroid.RESULTS.GRANTED;
    console.log(
      `[SAHA-BG-SERVICE] POST_NOTIFICATIONS permission ${granted ? 'granted' : 'denied (notifications will be suppressed)'}`,
    );
    return granted;
  } catch (e) {
    console.log('[SAHA-BG-SERVICE] POST_NOTIFICATIONS permission request error:', e);
    return false;
  }
}

export type CentralConnectionState = {
  state: 'disconnected' | 'connecting' | 'discovering' | 'connected' | 'error';
  deviceId?: string | null;
  error?: string | null;
  peerIdentity?: string | null;
};

export const sahaBackgroundService = {
  isAvailable(): boolean {
    return Platform.OS === 'android' && Boolean(SahaBlePeripheral);
  },

  async startBackgroundService(): Promise<boolean> {
    if (!this.isAvailable()) return false;
    try {
      return await SahaBlePeripheral.startBackgroundService();
    } catch (e: any) {
      const code = e?.code ?? '';
      if (code === 'PERMISSIONS_NOT_GRANTED') {
        console.log(
          '[SAHA-BG-SERVICE] startBackgroundService rejected: Bluetooth permissions not granted. ' +
          'The foreground service cannot start without BLUETOOTH_CONNECT or BLUETOOTH_ADVERTISE.',
        );
      } else {
        console.log('[SAHA-BG-SERVICE] startBackgroundService error:', e);
      }
      return false;
    }
  },

  async stopBackgroundService(): Promise<boolean> {
    if (!this.isAvailable()) return false;
    try {
      return await SahaBlePeripheral.stopBackgroundService();
    } catch (e) {
      console.log('[SAHA-BG-SERVICE] stopBackgroundService error:', e);
      return false;
    }
  },

  async connectCentral(deviceAddress: string): Promise<CentralConnectionState> {
    if (!this.isAvailable()) {
      return { state: 'error', error: 'Native module unavailable' };
    }
    return await SahaBlePeripheral.connectCentral(deviceAddress);
  },

  async disconnectCentral(): Promise<CentralConnectionState> {
    if (!this.isAvailable()) {
      return { state: 'disconnected' };
    }
    return await SahaBlePeripheral.disconnectCentral();
  },

  async sendCentralMessage(payload: string): Promise<boolean> {
    if (!this.isAvailable()) return false;
    try {
      return await SahaBlePeripheral.sendCentralMessage(payload);
    } catch (e) {
      console.log('[SAHA-BG-SERVICE] sendCentralMessage error:', e);
      return false;
    }
  },

  async getCentralStatus(): Promise<CentralConnectionState> {
    if (!this.isAvailable()) {
      return { state: 'disconnected' };
    }
    return await SahaBlePeripheral.getCentralStatus();
  },

  setAppForegroundState(isForeground: boolean, activeConversationId?: string | null): void {
    if (!this.isAvailable()) return;
    try {
      SahaBlePeripheral.setAppForegroundState(isForeground, activeConversationId || null);
    } catch (e) {
      console.log('[SAHA-BG-SERVICE] setAppForegroundState error:', e);
    }
  },

  async getStoredMessages(conversationId: string): Promise<ChatMessage[]> {
    if (!this.isAvailable()) return [];
    try {
      return await SahaBlePeripheral.getStoredMessages(conversationId);
    } catch (e) {
      console.log('[SAHA-BG-SERVICE] getStoredMessages error:', e);
      return [];
    }
  },

  async saveMessage(message: ChatMessage & { conversationId?: string }): Promise<boolean> {
    if (!this.isAvailable()) return false;
    try {
      return await SahaBlePeripheral.saveMessage({
        id: message.id,
        conversationId: message.conversationId || message.receiverId || message.senderId,
        senderId: message.senderId,
        receiverId: message.receiverId,
        content: message.content || message.text,
        text: message.content || message.text,
        timestamp: message.timestamp,
        isSelf: message.isSelf,
        status: message.status,
      });
    } catch (e) {
      console.log('[SAHA-BG-SERVICE] saveMessage error:', e);
      return false;
    }
  },

  async getAllStoredConversations(): Promise<
    Array<{
      conversationId: string;
      lastMessageId: string;
      senderId: string;
      preview: string;
      timestamp: number;
      status: string;
    }>
  > {
    if (!this.isAvailable()) return [];
    try {
      const raw = await SahaBlePeripheral.getAllStoredConversations();
      return JSON.parse(raw);
    } catch (e) {
      console.log('[SAHA-BG-SERVICE] getAllStoredConversations error:', e);
      return [];
    }
  },

  async clearStoredMessages(conversationId: string): Promise<number> {
    if (!this.isAvailable()) return 0;
    try {
      return await SahaBlePeripheral.clearStoredMessages(conversationId);
    } catch (e) {
      console.log('[SAHA-BG-SERVICE] clearStoredMessages error:', e);
      return 0;
    }
  },

  onCentralStateChange(listener: (event: CentralConnectionState) => void) {
    if (!serviceEmitter) return { remove: () => {} };
    return serviceEmitter.addListener('onCentralStateChange', listener);
  },

  onCentralDataReceived(listener: (event: { deviceId: string; payload: string }) => void) {
    if (!serviceEmitter) return { remove: () => {} };
    return serviceEmitter.addListener('onCentralDataReceived', listener);
  },

  onMessageReceived(
    listener: (event: ChatMessage & { source?: 'central' | 'peripheral'; conversationId?: string }) => void,
  ) {
    if (!serviceEmitter) return { remove: () => {} };
    return serviceEmitter.addListener('onSahaMessageReceived', listener);
  },
};

