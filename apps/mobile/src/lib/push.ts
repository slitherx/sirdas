import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { mobileApi } from './mobile';

const CHANNEL_ID = 'messages';

/**
 * Uygulama öndeyken gelen içeriksiz bildirimi göster. İçerik yalnızca
 * "Yeni bir mesajınız var." genel metnidir; mesaj uygulama içinde çözülür.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

function easProjectId(): string | null {
  const fromEas = Constants.easConfig?.projectId;
  if (typeof fromEas === 'string' && fromEas.length > 0) return fromEas;
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined;
  const fromExtra = extra?.eas?.projectId;
  return typeof fromExtra === 'string' && fromExtra.length > 0 ? fromExtra : null;
}

/**
 * Expo push token'ı alır ve sunucuya bu cihaz için kaydeder.
 *
 * - Fiziksel cihaz ve development/release build gerekir.
 * - EAS proje kimliği (`eas init` / `extra.eas.projectId`) yoksa sessizce
 *   null döner; bu durumda push devre dışıdır ve uygulama normal çalışır.
 * - Kullanıcı bildirim iznini vermezse yine null döner.
 */
export async function registerPushToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Mesajlar',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 100, 200],
        lightColor: '#5eead4',
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }
    if (status !== 'granted') return null;

    const projectId = easProjectId();
    if (!projectId) return null;

    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await mobileApi.registerPushToken({ token, provider: 'expo' });
    return token;
  } catch {
    // Push isteğe bağlı bir yüzeydir; hata oturumu veya mesajlaşmayı engellemez.
    return null;
  }
}

export async function unregisterPushToken(): Promise<void> {
  try {
    await mobileApi.unregisterPushToken();
  } catch {
    // sunucuya ulaşılamıyorsa cihaz kaydı bir sonraki cihaz değişiminde temizlenir
  }
}

function dataOf(data: unknown): Record<string, unknown> {
  return data !== null && typeof data === 'object' && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : {};
}

/**
 * Bildirim geldiğinde veya kullanıcı bildirime dokunduğunda dinleyiciyi çağırır.
 * Uygulama bu tetikleyiciyle bekleyen zarfları senkronize eder.
 */
export function subscribePushEvents(listener: (data: Record<string, unknown>) => void): () => void {
  const received = Notifications.addNotificationReceivedListener((notification) => {
    listener(dataOf(notification.request.content.data));
  });
  const response = Notifications.addNotificationResponseReceivedListener((response) => {
    listener(dataOf(response.notification.request.content.data));
  });
  return () => {
    received.remove();
    response.remove();
  };
}
