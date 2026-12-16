
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart'
    show kIsWeb, defaultTargetPlatform, TargetPlatform;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:no_context_navigation/no_context_navigation.dart';
import 'package:overlay_support/overlay_support.dart';

import 'Screens/splash_screen.dart';
import 'Screens/session_navigation.dart';
import 'Screens/team_session_guard.dart';
import 'Style/app_colors.dart';
import 'Utills/push_notification_service.dart';
import 'api_calling/api_constant.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Initialize backend API URL from .env or --dart-define.
  await initializeApiBaseUrl();

  // Firebase is used on Android and iOS.
  // Preserve the previous Web behavior without Firebase initialization.
  if (!kIsWeb) {
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      // iOS Firebase project: activ-48bbb
      // Bundle ID: com.activ.partnerapp
      // Configuration comes from GoogleService-Info.plist.
      await Firebase.initializeApp();
    } else if (defaultTargetPlatform == TargetPlatform.android) {
      await Firebase.initializeApp();
    }
    await PushNotificationService.init();
  }

  runApp(const MyApp());
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    SystemChrome.setSystemUIOverlayStyle(
      const SystemUiOverlayStyle(
        statusBarColor: AppColors.transparent,
        statusBarIconBrightness: Brightness.dark,
        systemNavigationBarColor: AppColors.white,
        systemNavigationBarIconBrightness: Brightness.dark,
      ),
    );

    return OverlaySupport(
      child: AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.dark,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,

          scrollBehavior: const MaterialScrollBehavior()
              .copyWith(scrollbars: false),

          theme: ThemeData(
            primarySwatch: Colors.orange,
            fontFamily: 'Satoshi',
          ),

          navigatorKey: NavigationService.navigationKey,

          builder: (context, child) => TeamSessionGuard(
            navigatorKey: NavigationService.navigationKey,
            child: child ?? const SizedBox.shrink(),
          ),

          navigatorObservers: [
            SessionNavigation.instance,
          ],

          home: const SplashScreen(),
        ),
      ),
    );
  }
}
