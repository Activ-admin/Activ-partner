import 'dart:ui' show Color;

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

const AndroidNotificationChannel _highChannel = AndroidNotificationChannel(
  'activ_partner_high',
  'ACTIV Partner Notifications',
  description: 'Important booking, payment, and approval alerts.',
  importance: Importance.max,
);

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  // System tray notification is displayed automatically by FCM when notification payload is present.
}

class PushNotificationService {
  static final FlutterLocalNotificationsPlugin _local =
      FlutterLocalNotificationsPlugin();
  static bool _initialized = false;
  static bool _tokenRefreshListenerAdded = false;
  static String? _partnerId;

  static Future<void> init() async {
    if (_initialized || kIsWeb) return;
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);

    final permission = await FirebaseMessaging.instance.requestPermission(
      alert: true,
      badge: true,
      sound: true,
    );
    if (permission.authorizationStatus == AuthorizationStatus.denied) {
      debugPrint('ACTIV Partner notifications are disabled in system settings.');
    }

    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const darwinInit = DarwinInitializationSettings();
    await _local.initialize(
      const InitializationSettings(
        android: androidInit,
        iOS: darwinInit,
      ),
    );

    await _local
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>()
        ?.createNotificationChannel(_highChannel);

    await FirebaseMessaging.instance
        .setForegroundNotificationPresentationOptions(
      alert: true,
      badge: true,
      sound: true,
    );

    FirebaseMessaging.onMessage.listen((RemoteMessage message) {
      final notification = message.notification;
      if (notification == null) return;
      debugPrint('FCM foreground notification received.');
      showLocalNotification(
        notification.title ?? 'ACTIV Partner',
        notification.body ?? '',
        id: notification.hashCode,
      );
    });
    _initialized = true;
  }

  static Future<void> showLocalNotification(
    String title,
    String body, {
    int? id,
  }) async {
    if (kIsWeb) return;
    await _local.show(
      id ?? DateTime.now().millisecondsSinceEpoch.remainder(1 << 31),
      title,
      body,
      NotificationDetails(
        android: AndroidNotificationDetails(
          _highChannel.id,
          _highChannel.name,
          channelDescription: _highChannel.description,
          importance: Importance.max,
          priority: Priority.high,
          icon: '@mipmap/ic_launcher',
          color: const Color(0xFF1F271B),
        ),
        iOS: const DarwinNotificationDetails(
          presentAlert: true,
          presentBadge: true,
          presentSound: true,
        ),
      ),
    );
  }

  static Future<void> subscribePartnerTopic(String partnerId) async {
    final id = partnerId.trim();
    if (id.isEmpty) return;
    _partnerId = id;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token == null || token.isEmpty) {
        debugPrint(
          'FCM registration token is not available for partner topic subscription.',
        );
        return;
      }
      await FirebaseMessaging.instance.subscribeToTopic('partner_$id');
      debugPrint('ACTIV Partner subscribed to its FCM topic.');
      if (!_tokenRefreshListenerAdded) {
        _tokenRefreshListenerAdded = true;
        FirebaseMessaging.instance.onTokenRefresh.listen((_) {
          final currentPartnerId = _partnerId;
          if (currentPartnerId != null) {
            subscribePartnerTopic(currentPartnerId);
          }
        });
      }
    } catch (error) {
      debugPrint('FCM partner topic subscription failed: $error');
    }
  }
}
