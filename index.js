/**
 * @format
 */

import { AppRegistry, LogBox } from 'react-native';
import notifee, { EventType } from '@notifee/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getMessaging, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import App from './App';
import { name as appName } from './app.json';
import { displayNotification, createNotificationChannel, PENDING_NOTIFICATION_PRESS_KEY } from './src/utils/notification/notifications';

// 🛡️ Suppress dev overlays for clean video recording
LogBox.ignoreAllLogs(true);

// 🔔 Handle background FCM messages (when app is in background or quit)
try {
  const messagingInstance = getMessaging();
  setBackgroundMessageHandler(messagingInstance, async (remoteMessage) => {
    console.log('🔔 FCM BACKGROUND MESSAGE RECEIVED:', remoteMessage);
    await createNotificationChannel();
    const title = remoteMessage?.notification?.title || remoteMessage?.data?.title || '🛒 New Order!';
    const body = remoteMessage?.notification?.body || remoteMessage?.data?.body || 'You have received a new order';
    await displayNotification({
      title,
      body,
      orderId: String(remoteMessage?.data?.orderId || ''),
      status: String(remoteMessage?.data?.status || 'Pending Verification'),
      screen: String(remoteMessage?.data?.screen || 'Orders'),
      messageId: remoteMessage?.messageId || '',
    });
  });
} catch (e) {
  console.log('Background FCM registration notice:', e);
}

notifee.onBackgroundEvent(async ({ type, detail }) => {
    if (type !== EventType.PRESS) return;

    const data = detail.notification?.data;
    if (!data) {
        console.log('⚠️ Notification press had no data');
        return;
    }

    try {
        await AsyncStorage.setItem(
            PENDING_NOTIFICATION_PRESS_KEY,
            JSON.stringify({ data, notificationId: detail.notification?.id || '' })
        );
    } catch (error) {
        console.log('❌ Could not persist background notification press:', error);
    }
});

AppRegistry.registerComponent(appName, () => App);
