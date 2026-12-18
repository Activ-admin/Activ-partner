// ignore_for_file: unused_import
import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../Utills/common_utilities.dart';
import '../api_calling/api_constant.dart';
import '../api_calling/api_request.dart';
import 'ContactSupportScreen.dart';
import 'GetStartedScreen.dart';
import 'Home/HomeScreen.dart' show HomeScreen;
import 'VenueApprovedCongratsScreen.dart';
import 'Home/ManagerHomeScreen.dart';
import 'LegalInformationScreen.dart';
import 'TellUsAboutScreen.dart';
import 'VenueScreen.dart';
import 'LoginScreen.dart';
import 'session_navigation.dart';
import '../Utills/browser_session.dart';
import '../Utills/venue_onboarding_draft.dart';
import '../Utills/venue_session_ownership.dart';

/*
class AuthWrapper extends StatelessWidget {
  const AuthWrapper({super.key});

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<User?>(
      stream: FirebaseAuth.instance.authStateChanges(),
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator());
        }

        final user = snapshot.data;

        //if (user == null || user.isAnonymous) {
        if (user == null) {
          return GetStartedScreen();
        }

        // User exists (anonymous or logged-in) → Home
        return HomeScreen();
      },
    );
  }
}
*/

/*
class AuthWrapper extends StatelessWidget {
  const AuthWrapper({super.key});

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<User?>(
      stream: FirebaseAuth.instance.authStateChanges(),
      builder: (context, authSnapshot) {

        if (authSnapshot.connectionState == ConnectionState.waiting) {
          return const Scaffold(
            body: Center(child: CircularProgressIndicator()),
          );
        }

        final user = authSnapshot.data;

        // ❌ Not logged in
        if (user == null) {
          return GetStartedScreen();
        }

        // ✅ Logged in → now check Firestore
        return FutureBuilder<DocumentSnapshot>(
          future: FirebaseFirestore.instance
              .collection("activ_user")
              .doc(user.uid)
              .get(),
          builder: (context, userSnapshot) {

            if (userSnapshot.connectionState == ConnectionState.waiting) {
              return const Scaffold(
                body: Center(child: CircularProgressIndicator()),
              );
            }

            if (!userSnapshot.hasData || !userSnapshot.data!.exists) {
              // No Firestore data → treat as new
              return GetStartedScreen();
            }

            final basicDetails =
            userSnapshot.data!["basic_details"] as Map<String, dynamic>?;

            final bool isProfileCompleted =
                basicDetails?["is_profile_completed"] == true;

            if (isProfileCompleted) {
              return HomeScreen();
            } else {
              return GetStartedScreen(); // or Profile screen
            }
          },
        );
      },
    );
  }
}
*/

/*
class AuthWrapper — old Firestore/phone-based check (replaced by JWT check below)
class _AuthWrapperState — reads userMobileNumber from SharedPrefs,
  queries Firestore users_by_phone → activ_user for is_profile_completed.
  No longer used because login is now email+password with JWT token.
*/

class AuthWrapper extends StatefulWidget {
  const AuthWrapper({super.key, this.client, this.onResolved});
  final http.Client? client;
  final VoidCallback? onResolved;

  @override
  State<AuthWrapper> createState() => _AuthWrapperState();
}

class _AuthWrapperState extends State<AuthWrapper> {
  static const String _pendingLegalCameraDocumentTypeKey =
      'pending_legal_camera_document_type';

  bool isLoading = true;
  bool _didResolve = false;
  Widget _destination = const GetStartedScreen();

  @override
  void initState() {
    super.initState();
    _initAuthCheck();
  }

  Future<void> _initAuthCheck() async {
    try {
      final token = await SharedPreference.readStr("jwt_token");
      final hasToken = token != null && token.isNotEmpty;

      final stack = isBrowserSession
          ? SessionNavigation.savedStack()
          : <Map<String, dynamic>>[];

      if (!hasToken) {
        if (stack.isNotEmpty &&
            stack.every(SessionNavigation.isPublic) &&
            _restoreStack(stack)) {
          return;
        }
        _finish(const GetStartedScreen());
        return;
      }

      // Check user type saved at login
      final userType = await SharedPreference.readStr("user_type") ?? "";
      final pendingLegalCameraDocument =
          await SharedPreference.readStr(_pendingLegalCameraDocumentTypeKey);
      final cachedProfileComplete =
          await SharedPreference.readStr("is_profile_complete");
      final cachedIsActive = await SharedPreference.readStr("is_active");

      // Team members can only manage bookings; keep them out of partner screens.
      if (userType == "team_member") {
        if (!isBrowserSession) {
          _finish(ManagerHomeScreen(client: widget.client));
        }
        final response = await (widget.client?.get ?? http.get)(
          Uri.parse(AUTH_PROFILE_URL),
          headers: {'accept': '*/*', 'Authorization': 'Bearer $token'},
        );
        CommonUtilities.showLog(
            "AuthWrapper team-member status: ${response.statusCode}");
        if (response.statusCode == 200 || response.statusCode == 201) {
          _finish(ManagerHomeScreen(client: widget.client));
        } else {
          await SharedPreference.clearSF();
          _finish(const LoginScreen());
        }
        return;
      }

      // A returning partner can render the last server-validated destination
      // while startup revalidates the token and approval state in background.
      if (!isBrowserSession) {
        if (cachedProfileComplete == "true" && cachedIsActive == "true") {
          _finish(HomeScreen(client: widget.client));
        } else if (cachedProfileComplete == "false") {
          _finish(const TellUsAboutScreen());
        } else if (pendingLegalCameraDocument != null &&
            pendingLegalCameraDocument.isNotEmpty) {
          _finish(const LegalInformationScreen());
        }
      }

      // These independent checks run together to avoid two network round trips.
      final unseenVenueFuture =
          checkUnseenApprovedVenue(token, client: widget.client);
      final response = await (widget.client?.get ?? http.get)(
        Uri.parse(AUTH_PROFILE_URL),
        headers: {'accept': '*/*', 'Authorization': 'Bearer $token'},
      );

      CommonUtilities.showLog(
          "AuthWrapper auth-profile status: ${response.statusCode}");
      CommonUtilities.showLog(
          "AuthWrapper auth-profile completed with status ${response.statusCode}");

      if (response.statusCode != 200 && response.statusCode != 201) {
        await SharedPreference.clearSF();
        _finish(const LoginScreen());
        return;
      }

      final body = jsonDecode(response.body);
      final profileData = body['data'];
      final bool isTeamMemberProfile = profileData is Map &&
          (profileData['userType'] == 'team_member' ||
              profileData['member'] is Map);
      if (isTeamMemberProfile) {
        await SharedPreference.addStringToSF('user_type', 'team_member');
        await SharedPreference.addStringToSF('permissions',
            jsonEncode(profileData['member']?['permissions'] ?? {}));
        await SharedPreference.addStringToSF('is_active', 'true');
        _finish(ManagerHomeScreen(client: widget.client));
        return;
      }
      // Check immediately if partner has an approved venue waiting for the welcome screen!
      // Must be shown immediately when approved, without waiting for profile completion.
      final unseenVenue = await unseenVenueFuture;
      if (unseenVenue != null) {
        final venueId = unseenVenue['id']?.toString() ?? '';
        final venueRef = unseenVenue['publicReference']?.toString() ??
            unseenVenue['venueReference']?.toString() ??
            (venueId.length >= 6
                ? venueId.replaceAll('-', '').substring(0, 6).toUpperCase()
                : venueId);
        await SharedPreference.addStringToSF("is_active", "true");
        await SharedPreference.addStringToSF("user_type", "partner");
        _finish(VenueApprovedCongratsScreen(
          venueId: venueId,
          venueReference: venueRef,
          venueName: unseenVenue['name']?.toString(),
          client: widget.client,
        ));
        return;
      }

      if (!await validateSavedVenueOwnership(client: widget.client)) {
        _finish(profileData?['isProfileComplete'] == true
            ? VenueScreen(client: widget.client)
            : const TellUsAboutScreen());
        return;
      }
      if (pendingLegalCameraDocument != null &&
          pendingLegalCameraDocument.isNotEmpty) {
        _finish(const LegalInformationScreen());
        return;
      }
      final bool apiIsProfileComplete =
          body['data']?['isProfileComplete'] == true;
      final bool apiIsActive = body['data']?['partner']?['isActive'] == true;

      // Update local values with fresh API data
      await SharedPreference.addStringToSF(
          "is_profile_complete", apiIsProfileComplete ? "true" : "false");
      await SharedPreference.addStringToSF(
          "is_active", apiIsActive ? "true" : "false");

      final needsReviewRefresh = apiIsProfileComplete &&
          !apiIsActive &&
          stack.any((entry) => entry['page'] == 'submitted');
      if (!needsReviewRefresh && stack.isNotEmpty && _restoreStack(stack)) {
        return;
      }

      if (!apiIsProfileComplete) {
        _finish(TellUsAboutScreen());
        return;
      }

      if (apiIsActive) {
        _finish(HomeScreen(client: widget.client));
        return;
      }

      // Profile complete, not yet active — check venue status
      await _checkVenueStatus(token);
    } catch (e) {
      CommonUtilities.showLog("AuthWrapper init error: $e");
      _finish(const LoginScreen());
    }
  }

  Future<void> _checkVenueStatus(String token) async {
    try {
      final response = await (widget.client?.get ?? http.get)(
        Uri.parse(MY_VENUES_URL),
        headers: {
          'accept': '*/*',
          'Authorization': 'Bearer $token',
        },
      );

      CommonUtilities.showLog(
          "AuthWrapper my-venues status: ${response.statusCode}");

      if (response.statusCode == 200 || response.statusCode == 201) {
        final body = jsonDecode(response.body);
        final data = body['data'];
        final int total = (data?['total'] as num?)?.toInt() ?? 0;
        final List items =
            (data?['items'] ?? data?['venues'] ?? data?['data'] ?? []) as List;
        final String firstStatus =
            items.isNotEmpty ? (items.first['status']?.toString() ?? '') : '';
        final String firstVenueId =
            items.isNotEmpty ? (items.first['id']?.toString() ?? '') : '';
        final String firstVenueName =
            items.isNotEmpty ? (items.first['name']?.toString() ?? '') : '';

        if (total == 1 && firstStatus == 'pending') {
          if (firstVenueId.isNotEmpty) {
            await SharedPreference.addStringToSF("venue_id", firstVenueId);
          }
          if (firstVenueName.isNotEmpty) {
            await SharedPreference.addStringToSF("venue_name", firstVenueName);
          }
          _finish(const ContactSupportScreen());
        } else if (total == 1 && firstStatus == 'draft') {
          await restoreVenueOnboardingDraft(
              Map<String, dynamic>.from(items.first));
          if (!mounted) return;
          _finish(VenueScreen(
              changeReason: items.first['changesRequested'] == true
                  ? items.first['rejectionReason']?.toString()
                  : null));
        } else if (total == 0) {
          // Profile complete but no venue yet — continue onboarding
          _finish(VenueScreen());
        } else {
          _finish(const LoginScreen());
        }
      } else {
        // Token likely expired or server error — go to login
        _finish(const LoginScreen());
      }
    } catch (e) {
      CommonUtilities.showLog("AuthWrapper venue check error: $e");
      _finish(const LoginScreen());
    }
  }

  void _finish(Widget destination) {
    if (mounted) {
      if (!isLoading && _destination.runtimeType == destination.runtimeType) {
        return;
      }
      SessionNavigation.instance.setRoot(destination);
      setState(() {
        _destination = destination;
        isLoading = false;
      });
      if (!_didResolve) {
        _didResolve = true;
        widget.onResolved?.call();
      }
    }
  }

  bool _restoreStack(List<Map<String, dynamic>> stack) {
    try {
      final pages = stack.map(SessionNavigation.restore).toList();
      if (pages.isEmpty || pages.any((page) => page == null)) return false;
      _finish(pages.first!);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        for (final page in pages.skip(1)) {
          Navigator.of(context).push(PageRouteBuilder(
            pageBuilder: (_, __, ___) => page!,
            transitionDuration: Duration.zero,
            reverseTransitionDuration: Duration.zero,
          ));
        }
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (isLoading) {
      return const Scaffold(
        body: Center(child: CircularProgressIndicator()),
      );
    }

    return _destination;
  }
}
