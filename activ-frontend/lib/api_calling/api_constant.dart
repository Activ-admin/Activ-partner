import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:http/http.dart' as http;

const LOCAL = "LOCAL";
const DEVELOPMENT = "DEVELOPMENT";
const PRODUCTION = "PRODUCTION";
const ACTIVE_CODE_STATUS = PRODUCTION;

const THUMBNAIL_DEFAULT_IMG = "http://via.placeholder.com/120x120&text=image";
const NO_DATA_FOUND = "No data found please click here to refresh";
const NO_INTERNET = "No Internet";
const LOADING = "";

const totalSetup = 10;
const onboardingProfileStep = 3;
const onboardingVenueStep = 4;
const onboardingAmenitiesStep = 5;
const onboardingActivitiesStep = 6;
const onboardingPhotosStep = 7;
const onboardingQuestionsStep = 8;
const onboardingActivityReviewStep = 9;
const onboardingLegalStep = 9;
const onboardingReviewStep = 10;

String get LOCAL_API_URL => const bool.hasEnvironment('LOCAL_API_URL')
    ? const String.fromEnvironment('LOCAL_API_URL')
    : dotenv.isInitialized
        ? dotenv.env['LOCAL_API_URL'] ?? ''
        : '';
String get DEPLOYED_API_URL => const bool.hasEnvironment('API_URL')
    ? const String.fromEnvironment('API_URL')
    : dotenv.isInitialized
        ? dotenv.env['API_URL'] ?? ''
        : '';
String get GOOGLE_MAPS_API_KEY =>
    const bool.hasEnvironment('GOOGLE_MAPS_API_KEY')
        ? const String.fromEnvironment('GOOGLE_MAPS_API_KEY')
        : dotenv.isInitialized
            ? dotenv.env['GOOGLE_MAPS_API_KEY'] ?? ''
            : '';

String BASE_URL =
    (DEPLOYED_API_URL.trim().isNotEmpty ? DEPLOYED_API_URL : LOCAL_API_URL)
        .trim()
        .replaceFirst(RegExp(r'/+$'), '');

Future<void> initializeApiBaseUrl({
  http.Client? client,
  Duration localProbeTimeout = const Duration(seconds: 2),
  Uri? browserLocation,
}) async {
  if (!dotenv.isInitialized) {
    await dotenv.load(fileName: '.env');
  }
  final localUrl = LOCAL_API_URL.trim().replaceFirst(RegExp(r'/+$'), '');
  final deployedUrl = DEPLOYED_API_URL.trim().replaceFirst(RegExp(r'/+$'), '');
  if (localUrl.isEmpty && deployedUrl.isEmpty) {
    throw StateError(
      'Set API_URL or LOCAL_API_URL in .env.',
    );
  }
  if (const bool.hasEnvironment('API_URL') && deployedUrl.isNotEmpty) {
    BASE_URL = deployedUrl;
    return;
  }
  final webLocation = browserLocation ?? (kIsWeb ? Uri.base : null);
  if (webLocation != null &&
      localUrl.isNotEmpty &&
      const {'localhost', '127.0.0.1', '::1'}.contains(webLocation.host)) {
    BASE_URL = localUrl;
    debugPrint('ACTIV Partner API: $BASE_URL');
    return;
  }
  if (kDebugMode && webLocation != null && deployedUrl.isNotEmpty) {
    BASE_URL = deployedUrl;
    debugPrint('ACTIV Partner API: $BASE_URL');
    return;
  }
  if (kDebugMode && localUrl.isNotEmpty) {
    final candidate = _localUrlForCurrentPlatform(localUrl);
    if (await _localApiIsAvailable(candidate, client, localProbeTimeout)) {
      BASE_URL = candidate;
    } else if (deployedUrl.isNotEmpty) {
      BASE_URL = deployedUrl;
    } else {
      throw StateError('Local backend is unavailable and API_URL is not configured.');
    }
    debugPrint('ACTIV Partner API: $BASE_URL');
    return;
  }
  if (localUrl.isEmpty) {
    BASE_URL = deployedUrl;
    return;
  }

  if (ACTIVE_CODE_STATUS == PRODUCTION && deployedUrl.isNotEmpty) {
    BASE_URL = deployedUrl;
    return;
  }

  if (ACTIVE_CODE_STATUS == LOCAL) {
    BASE_URL = _localUrlForCurrentPlatform(localUrl);
    return;
  }

  BASE_URL = deployedUrl.isNotEmpty ? deployedUrl : localUrl;
}

Future<bool> _localApiIsAvailable(
    String baseUrl, http.Client? client, Duration timeout) async {
  try {
    // Public, read-only endpoint supported by existing backend releases.
    final response = await (client?.get ?? http.get)(
      Uri.parse('$baseUrl/categories/active'),
    ).timeout(timeout);
    if (response.statusCode != 200) return false;
    final body = jsonDecode(response.body);
    return body is Map && body['data'] is List;
  } catch (_) {
    // Includes refused connections, timeouts and browser CORS restrictions.
    return false;
  }
}

String _localUrlForCurrentPlatform(String localUrl) {
  if (!kIsWeb &&
      defaultTargetPlatform == TargetPlatform.android &&
      Uri.parse(localUrl).host == 'localhost') {
    return localUrl.replaceFirst('localhost', '10.0.2.2');
  }
  return localUrl;
}

String get REQUEST_OTP_URL => "$BASE_URL/auth/partner/request-otp";
String get RESEND_OTP_URL => "$BASE_URL/auth/partner/resend-otp";
String get VERIFY_OTP_URL => "$BASE_URL/auth/partner/verify-otp";
String get COMPLETE_PROFILE_URL => "$BASE_URL/auth/partner/complete-profile";
String get PARTNER_LOGIN_URL => "$BASE_URL/auth/partner/login";
String get CREATE_VENUE_URL => "$BASE_URL/venues";
String get CATEGORIES_URL => "$BASE_URL/categories/active";
String get UPLOAD_SERVICE_IMAGES_URL => "$BASE_URL/venues";
String get VENUE_AVAILABILITY_URL => "$BASE_URL/venues";
String get QUESTIONS_BY_CATEGORY_URL => "$BASE_URL/questions/category";
String get VENUE_ANSWERS_URL => "$BASE_URL/venues";
String get GLOBAL_COMMISSION_URL => "$BASE_URL/commissions/global";
String get COMMISSION_BY_CITY_URL => "$BASE_URL/commissions/city";
String get MY_VENUES_URL => "$BASE_URL/venues/my-venues";
String get MY_APPROVED_VENUES_URL => "$BASE_URL/venues/my-approved-venues";
String MARK_WELCOME_SEEN_URL(String venueId) =>
    "$BASE_URL/venues/$venueId/mark-welcome-seen";
String get PAUSE_BOOKINGS_URL => "$BASE_URL/venues";
String get MANAGE_SLOTS_URL => "$BASE_URL/venues/slots";
String get AUTH_PROFILE_URL => "$BASE_URL/auth/partner/auth-profile";
String get CHANGE_PARTNER_PASSWORD_URL =>
    "$BASE_URL/auth/partner/change-password";
String get NOTIFICATION_PREFERENCES_URL => "$BASE_URL/notification-preferences";
String get NOTIFICATIONS_URL => "$BASE_URL/notifications";
String get DELETE_PARTNER_ACCOUNT_URL => "$BASE_URL/partners/account";
String get SUPPORT_EMAIL_URL => "$BASE_URL/support/email";
String get SUPPORT_CALLBACK_URL => "$BASE_URL/support/callback";
String get FAQ_PUBLIC_URL => "$BASE_URL/faqs/public";
String get AMENITIES_URL => "$BASE_URL/amenities/active";
String get PINCODE_LOOKUP_URL => "$BASE_URL/location/pincode";
String get LEGAL_URL => "$BASE_URL/legal";
String get TEAM_URL => "$BASE_URL/team";
