import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:activ_app/Screens/ContactSupportFormScreen.dart';
import 'package:activ_app/Screens/HelpSupportScreen.dart';
import 'package:activ_app/Screens/ActivityReviewScreen.dart';
import 'package:activ_app/Screens/LegalInformationScreen.dart';
import 'package:activ_app/Screens/VenuePhotoListViewScreen.dart';
import 'package:activ_app/Screens/CategoryQuestionsScreen.dart';
import 'package:activ_app/Screens/CommonCode.dart';
import 'package:activ_app/Screens/ForgotPasswordScreen.dart';
import 'package:activ_app/Screens/GetStartedScreen.dart';
import 'package:activ_app/Screens/LoginScreen.dart';
import 'package:activ_app/Screens/MobileNumberScreen.dart';
import 'package:activ_app/Screens/Menu/MenuScreen.dart';
import 'package:activ_app/Screens/Menu/SettingsScreen.dart';
import 'package:activ_app/Screens/Home/VenueInfoScreen.dart';
import 'package:activ_app/Screens/Home/HomeScreen.dart';
import 'package:activ_app/Screens/Home/ManagerHomeScreen.dart';
import 'package:activ_app/Screens/Home/dashboard_setup_cards.dart';
import 'package:activ_app/Screens/default_partner_avatar.dart';
import 'package:activ_app/Screens/Home/ManageSlotsScreen.dart';
import 'package:activ_app/Screens/Home/Activities/VenueActivityListScreen.dart';
import 'package:activ_app/Screens/Home/Activities/ActivityManagementScreen.dart';
import 'package:activ_app/Screens/onboarding_widgets.dart';
import 'package:activ_app/Screens/OTPVerificationScreen.dart';
import 'package:activ_app/Screens/ReviewVenueDetailsScreen.dart';
import 'package:activ_app/Screens/ReviewSignAgreement.dart';
import 'package:activ_app/Screens/TellUsAboutScreen.dart';
import 'package:activ_app/Screens/CustomerPlacesOffer.dart';
import 'package:activ_app/Screens/VenueTimingScreen.dart';
import 'package:activ_app/Screens/ListActivityTypeScreen.dart';
import 'package:activ_app/Screens/VenuePhotoUploadScreen.dart';
import 'package:activ_app/Screens/VenueScreen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:file_picker/file_picker.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _DocumentSourcePicker extends ImagePicker {
  final List<ImageSource> sources = [];
  @override
  Future<XFile?> pickImage({required ImageSource source, double? maxWidth, double? maxHeight, int? imageQuality, CameraDevice preferredCameraDevice = CameraDevice.rear, bool requestFullMetadata = true}) async {
    sources.add(source);
    return null;
  }
}

class _DocumentPdfPicker extends FilePicker {
  int calls = 0;
  @override
  Future<FilePickerResult?> pickFiles({String? dialogTitle, String? initialDirectory, FileType type = FileType.any, List<String>? allowedExtensions, Function(FilePickerStatus)? onFileLoading, bool allowCompression = false, int compressionQuality = 0, bool allowMultiple = false, bool withData = false, bool withReadStream = false, bool lockParentWindow = false, bool readSequential = false}) async {
    calls++;
    expect(type, FileType.custom);
    expect(allowedExtensions, ['pdf']);
    expect(withData, isTrue);
    return null;
  }
}

class _OversizedPhotoPicker extends ImagePicker {
  final XFile photo = XFile.fromData(Uint8List(12 * 1024 * 1024), name: 'large.jpg');

  @override
  Future<List<XFile>> pickMultiImage({double? maxWidth, double? maxHeight, int? imageQuality, int? limit, bool requestFullMetadata = true}) async {
    expect(imageQuality, isNull);
    return [photo];
  }

  @override
  Future<XFile?> pickImage({required ImageSource source, double? maxWidth, double? maxHeight, int? imageQuality, CameraDevice preferredCameraDevice = CameraDevice.rear, bool requestFullMetadata = true}) async {
    expect(imageQuality, isNull);
    return photo;
  }
}

class _Routes extends NavigatorObserver {
  final List<Route<dynamic>> pushed = [];

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    pushed.add(route);
  }
}

class _AgreementFilePicker extends FilePicker {
  Uint8List? savedBytes;
  String? savedName;

  @override
  Future<String?> saveFile({String? dialogTitle, String? fileName, String? initialDirectory, FileType type = FileType.any, List<String>? allowedExtensions, Uint8List? bytes, bool lockParentWindow = false}) async {
    savedBytes = bytes;
    savedName = fileName;
    return 'agreement.pdf';
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final boundaryKey = GlobalKey();

  setUpAll(() async {
    for (final entry in {
      'Satoshi': 'fonts/Satoshi-Medium.otf',
      'MaterialIcons': 'fonts/MaterialIcons-Regular.otf',
      'packages/font_awesome_flutter/FontAwesomeBrands': 'packages/font_awesome_flutter/lib/fonts/fa-brands-400.ttf',
    }.entries) {
      await (FontLoader(entry.key)..addFont(rootBundle.load(entry.value))).load();
    }
  });

  setUp(() {
    SharedPreferences.setMockInitialValues({
      'phoneCode': '+91',
      'userMobileNumber': '987-654-4567',
    });
  });

  Future<void> showScreen(
    WidgetTester tester,
    Widget screen, {
    Size size = const Size(430, 932),
    double textScale = 1,
    double keyboardHeight = 0,
    _Routes? routes,
  }) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = size;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(MaterialApp(
      key: UniqueKey(),
      navigatorObservers: [if (routes != null) routes],
      theme: ThemeData(useMaterial3: true),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear(textScale),
          viewInsets: EdgeInsets.only(bottom: keyboardHeight),
        ),
        child: RepaintBoundary(key: boundaryKey, child: child!),
      ),
      home: screen,
    ));
    await tester.runAsync(() async {
      await precacheImage(const AssetImage('assets/logo.png'), tester.element(find.byType(RepaintBoundary).first));
    });
    await tester.pumpAndSettle();
    final header = find.byType(OnboardingHeader);
    if (header.evaluate().isNotEmpty) {
      expect(header, findsOneWidget);
      final logo = find.descendant(of: header, matching: find.byType(Image));
      final compact = size.width < 360;
      expect(tester.getSize(logo), compact ? const Size(100, 60) : const Size(118, 68));
      expect(tester.getTopLeft(logo).dy,
          14 + tester.view.padding.top / tester.view.devicePixelRatio);
      expect(tester.getCenter(logo).dx, size.width / 2);
    }
  }

  Future<void> capture(WidgetTester tester, String name) async {
    debugDisableShadows = false;
    final boundary = boundaryKey.currentContext!.findRenderObject() as RenderRepaintBoundary;
    void repaint(RenderObject object) {
      object.markNeedsPaint();
      object.visitChildren(repaint);
    }

    repaint(boundary);
    await tester.pump();
    await tester.runAsync(() async {
      final image = await boundary.toImage();
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      final directory = Directory('build/onboarding-previews');
      await directory.create(recursive: true);
      await File('${directory.path}/$name.png').writeAsBytes(data!.buffer.asUint8List());
      image.dispose();
    });
    debugDisableShadows = true;
  }

  Future<void> fillLogin(WidgetTester tester) async {
    await tester.enterText(find.byKey(const Key('login-identifier')), 'partner@example.com');
    await tester.enterText(find.byKey(const Key('login-password')), 'secret123');
  }

  Finder digit(int index) => find.byKey(Key('otp-digit-$index'));

  Map<String, dynamic> slotVenue({bool multiple = false}) => {
        'id': 'venue-1',
        'services': [
          {'categoryId': 'badminton', 'name': 'Badminton', 'status': 'approved'},
          if (multiple) {'categoryId': 'tennis', 'name': 'Tennis', 'status': 'approved'},
        ],
        'availability': {
          'badminton': [
            {
              'day': 'monday',
              'slots': [
                {'openTime': '09:00', 'closeTime': '19:00', 'capacity': 4, 'price': 500, 'discountedPrice': 400}
              ]
            }
          ],
          if (multiple)
            'tennis': [
              {
                'day': 'tuesday',
                'slots': [
                  {'openTime': '10:00 AM', 'closeTime': '05:00 PM', 'capacity': 2, 'price': 700, 'discountedPrice': 600}
                ]
              }
            ],
        },
      };

  testWidgets('manage slots saves max users, price and discount only for selected activity', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token'});
    Map<String, dynamic>? payload;
    final client = MockClient((request) async {
      if (request.method == 'PATCH') {
        payload = jsonDecode(request.body);
        expect(request.headers['Authorization'], 'Bearer token');
        return http.Response('{}', 200);
      }
      return http.Response(
          jsonEncode({
            'data': [slotVenue(multiple: true)]
          }),
          200);
    });
    await showScreen(tester, ManageSlotsScreen(client: client));
    final capacity = find.byKey(const Key('slot-capacity-Monday-0'));
    final price = find.byKey(const Key('slot-price-Monday-0'));
    final discount = find.byKey(const Key('slot-discount-Monday-0'));
    await tester.ensureVisible(capacity);
    await tester.enterText(capacity, '8');
    await tester.ensureVisible(price);
    await tester.enterText(price, '650.50');
    await tester.ensureVisible(discount);
    await tester.enterText(discount, '550');
    await tester.tap(find.text('Save Changes'));
    await tester.pumpAndSettle();
    expect(payload!['venue_timing'].keys, ['badminton']);
    expect(payload!['venue_timing']['badminton']['Monday'][0], {
      'open': '09:00 AM',
      'close': '07:00 PM',
      'capacity': 8,
      'price': 650.50,
      'discountedPrice': 550,
    });
    expect(tester.takeException(), isNull);
  });

  testWidgets('manage slots rejects invalid prices and copies all three values', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token'});
    var writes = 0;
    final client = MockClient((request) async {
      if (request.method == 'PATCH') {
        writes++;
        return http.Response('{}', 500);
      }
      return http.Response(
          jsonEncode({
            'data': [slotVenue()]
          }),
          200);
    });
    await showScreen(tester, ManageSlotsScreen(client: client));
    await tester.tap(find.text('Tue'));
    await tester.tap(find.text('Copy to all').first);
    await tester.pumpAndSettle();
    expect(find.text('Copy schedule to all days'), findsOneWidget);
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    final discount = find.byKey(const Key('slot-discount-Monday-0'));
    await tester.ensureVisible(discount);
    await tester.enterText(discount, '600');
    await tester.tap(find.text('Save Changes'));
    await tester.pumpAndSettle();
    expect(writes, 0);
    expect(find.text('Discounted price must be between 0 and the slot price.'), findsOneWidget);
    await tester.enterText(discount, '400');
    await tester.tap(find.text('Save Changes'));
    await tester.pumpAndSettle();
    expect(writes, 1);
    final tuesday = find.byKey(const Key('slot-discount-Tuesday-0'));
    await tester.ensureVisible(tuesday);
    expect(tester.widget<TextField>(tuesday).controller!.text, '400');
    expect(tester.widget<TextField>(find.byKey(const Key('slot-price-Tuesday-0'))).controller!.text, '500');
    expect(tester.widget<TextField>(find.byKey(const Key('slot-capacity-Tuesday-0'))).controller!.text, '4');
    expect(tester.takeException(), isNull);
  });

  testWidgets('manage slots screenshot fits mobile desktop and enlarged text', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token'});
    for (final size in [const Size(360, 800), const Size(430, 956), const Size(1200, 900)]) {
      await showScreen(
          tester,
          ManageSlotsScreen(
              client: MockClient((_) async => http.Response(
                  jsonEncode({
                    'data': [slotVenue()]
                  }),
                  200))),
          size: size);
      expect(tester.takeException(), isNull);
      await capture(tester, 'manage-slots-${size.width.toInt()}');
    }
    await showScreen(
        tester,
        ManageSlotsScreen(
            client: MockClient((_) async => http.Response(
                jsonEncode({
                  'data': [slotVenue()]
                }),
                200))),
        size: const Size(320, 640),
        textScale: 1.3);
    expect(tester.takeException(), isNull);
  });

  Map<String, dynamic> setupVenue({bool priced = false}) => {
        'id': 'venue-1',
        'name': 'Partner Arena',
        'services': [
          {
            'id': 'service-1',
            'categoryId': 'badminton',
            'status': 'approved',
            'availability': [
              {
                'day': 'monday',
                'slots': [
                  {'price': priced ? 500 : 0}
                ]
              }
            ]
          },
        ],
      };

  testWidgets('dashboard setup shows missing tasks and hides saved tasks on next visit', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token', 'user_type': 'partner'});
    var priced = false, hasTeam = false;
    final client = MockClient((request) async => http.Response(
        jsonEncode({
          'data': request.url.path.endsWith('/team')
              ? (hasTeam
                  ? [
                      {'id': 'member-1'}
                    ]
                  : [])
              : [setupVenue(priced: priced)]
        }),
        200));
    await showScreen(tester, HomeScreen(client: client), size: const Size(360, 800));
    expect(find.text('Set Pricing'), findsOneWidget);
    await capture(tester, 'dashboard-pricing-360x800');
    await tester.drag(find.byKey(const Key('dashboard-setup-carousel')), const Offset(-320, 0));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('setup-team')), findsOneWidget);
    await capture(tester, 'dashboard-team-360x800');
    priced = true;
    await showScreen(tester, HomeScreen(client: client));
    expect(find.byKey(const Key('setup-pricing')), findsNothing);
    expect(find.byKey(const Key('setup-team')), findsOneWidget);
    hasTeam = true;
    await showScreen(tester, HomeScreen(client: client));
    expect(find.byKey(const Key('dashboard-setup-carousel')), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('dashboard pull-to-refresh clears the bank reminder during team errors',
      (tester) async {
    SharedPreferences.setMockInitialValues(
        {'jwt_token': 'token', 'user_type': 'partner'});
    var submitted = false;
    final client = MockClient((request) async {
      final path = request.url.path;
      if (path.endsWith('/team')) {
        if (submitted) return http.Response('{}', 503);
        return http.Response('{"data":[{"id":"member-1"}]}', 200);
      }
      final Object data = switch (path.split('/').last) {
        'my' => [
            if (submitted) {'id': 'bank-1', 'status': 'under_review'},
          ],
        'management' => {'bookingCount': submitted ? 7 : 0},
        'unread-count' => {'count': 0},
        _ => [setupVenue(priced: true)],
      };
      return http.Response(jsonEncode({'data': data}), 200);
    });
    await showScreen(tester, HomeScreen(client: client));
    expect(find.byKey(const Key('setup-bank')), findsOneWidget);

    submitted = true;
    await tester.drag(
        find.textContaining("Here's what's happening", findRichText: true),
        const Offset(0, 300));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('setup-bank')), findsNothing);
    expect(find.text('7'), findsOneWidget);
    expect(find.text('Unable to check setup. Retry'), findsOneWidget);
  });

  testWidgets('dashboard rechecks saved bank accounts on return from the menu',
      (tester) async {
    SharedPreferences.setMockInitialValues(
        {'jwt_token': 'token', 'user_type': 'partner'});
    var submitted = false;
    final client = MockClient((request) async {
      final Object data = switch (request.url.path.split('/').last) {
        'my-approved-venues' => [setupVenue(priced: true)],
        'my' => [
            if (submitted) {'id': 'bank-1', 'status': 'under_review'},
          ],
        'team' => [{'id': 'member-1'}],
        _ => <String, dynamic>{},
      };
      return http.Response(jsonEncode({'data': data}), 200);
    });
    await showScreen(tester, HomeScreen(client: client));
    expect(find.byKey(const Key('setup-bank')), findsOneWidget);

    await tester.tap(find.byType(DefaultPartnerAvatar));
    await tester.pumpAndSettle();
    expect(find.byType(MenuScreen), findsOneWidget);
    submitted = true;
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('setup-bank')), findsNothing);
  });

  testWidgets('dashboard setup buttons and dismiss controls work without overflow', (tester) async {
    var pricingTapped = 0, teamTapped = 0;
    for (final size in [const Size(320, 640), const Size(430, 956), const Size(1200, 900)]) {
      await showScreen(tester, Scaffold(body: DashboardSetupCards(pricingRequired: true, teamRequired: true, bankAccountRequired: false, onPricing: () => pricingTapped++, onTeam: () => teamTapped++, onBankAccount: () {})), size: size, textScale: 1.3);
      await tester.tap(find.text('Set Pricing'));
      await tester.tap(find.byTooltip('Dismiss pricing reminder'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('setup-pricing')), findsNothing);
      await tester.tap(find.text('Add team members').last);
      await tester.tap(find.byTooltip('Dismiss team reminder'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('dashboard-setup-carousel')), findsNothing);
      expect(tester.takeException(), isNull);
    }
    expect(pricingTapped, 3);
    expect(teamTapped, 3);
  });

  test('dashboard pricing requires positive prices for every approved activity', () {
    expect(dashboardNeedsPricing(setupVenue()), isTrue);
    expect(dashboardNeedsPricing(setupVenue(priced: true)), isFalse);
    expect(
        dashboardNeedsPricing({
          'services': [
            {'status': 'approved', 'categoryId': 'new'}
          ]
        }),
        isTrue);
    expect(
        dashboardNeedsPricing({
          'services': [
            {'status': 'draft'}
          ]
        }),
        isFalse);
  });

  testWidgets('dashboard setup rechecks pricing on return without treating cancel as completion', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token', 'user_type': 'partner'});
    var priced = false;
    final client = MockClient((request) async => http.Response(
        jsonEncode({
          'data': request.url.path.endsWith('/team') ? [] : [setupVenue(priced: priced)]
        }),
        200));
    await showScreen(tester, HomeScreen(client: client));
    await tester.tap(find.text('Set Pricing'));
    await tester.pumpAndSettle();
    expect(find.byType(ManageSlotsScreen), findsOneWidget);
    Navigator.pop(tester.element(find.byType(ManageSlotsScreen)));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('setup-pricing')), findsOneWidget);
    await tester.tap(find.text('Set Pricing'));
    await tester.pumpAndSettle();
    priced = true;
    Navigator.pop(tester.element(find.byType(ManageSlotsScreen)));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('setup-pricing')), findsNothing);
    expect(find.byKey(const Key('setup-team')), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('activity management loads all statuses and filters without refetching', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token'});
    var calls = 0;
    final client = MockClient((request) async {
      calls++;
      expect(request.url.path, endsWith('/venues/my-approved-venues'));
      expect(request.headers['Authorization'], 'Bearer token');
      return http.Response(
          jsonEncode({
            'data': [
              {
                'services': [
                  {'id': 'tennis', 'categoryId': 'tennis', 'name': 'Tennis', 'status': 'approved'},
                  {
                    'id': 'badminton',
                    'categoryId': 'badminton',
                    'name': 'Badminton',
                    'status': 'approved',
                    'availability': [
                      {
                        'day': 'monday',
                        'slots': [
                          {'openTime': '09:00', 'closeTime': '10:00'}
                        ]
                      }
                    ]
                  },
                  {'id': 'draft', 'name': 'Draft Activity', 'status': 'draft'},
                ],
              }
            ]
          }),
          200);
    });
    await showScreen(tester, VenueActivityListScreen(client: client));
    expect(calls, 1);
    expect(find.text('Badminton'), findsOneWidget);
    expect(find.text('Tennis'), findsOneWidget);
    expect(find.text('Draft Activity'), findsOneWidget);
    expect(tester.getTopLeft(find.text('Badminton')).dy, lessThan(tester.getTopLeft(find.text('Tennis')).dy));
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Draft').first);
    await tester.pumpAndSettle();
    expect(find.text('Draft Activity'), findsOneWidget);
    expect(find.text('Badminton'), findsNothing);
    await tester.tap(find.text('Active').first);
    await tester.pumpAndSettle();
    expect(find.text('Badminton'), findsOneWidget);
    expect(find.text('Draft Activity'), findsNothing);
    await tester.tap(find.text('In Review'));
    await tester.pumpAndSettle();
    expect(find.text('No in review activities'), findsOneWidget);
    expect(calls, 1);
    expect(find.text('Activity Management'), findsOneWidget);
    expect(find.text('Add New Activity'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('All'));
    for (final size in [const Size(320, 700), const Size(390, 844), const Size(900, 900)]) {
      tester.view.physicalSize = size;
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await capture(tester, 'activity-management-${size.width.toInt()}');
    }
  });

  testWidgets('activity cards open the selected management dashboard and status controls save', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token'});
    var active = true;
    var failPause = true;
    var deleted = false;
    final management = <String, dynamic>{
      'id': 'badminton',
      'venueId': 'venue',
      'categoryId': 'category',
      'name': 'Badminton',
      'description': 'Indoor shuttle play arena',
      'status': 'approved',
      'imageUrls': [],
      'amenities': ['Parking'],
      'bookingCount': 54,
      'earnings': 78450,
      'occupancy': 68,
      'bookings': [
        for (final entry in ['Upcoming', 'Ongoing', 'Canceled', 'No Show', 'Completed'].indexed) {'id': 'booking-${entry.$1}', 'customerName': 'Customer ${entry.$1 + 1}', 'activity': 'Badminton', 'startsAt': '2026-10-08T10:00:00Z', 'status': entry.$2, 'amount': 1200, 'participants': 2},
      ],
      'reviews': [],
    };
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/management')) {
        expect(request.url.path, endsWith('/activities/badminton/management'));
        if (request.method == 'PATCH') {
          final body = jsonDecode(request.body);
          if (body['name'] != null) {
            management.addAll(Map<String, dynamic>.from(body));
            return http.Response('{}', 200);
          }
          if (failPause) return http.Response('{"message":"Unable to pause"}', 500);
          active = body['isActive'] as bool;
          if (!active) expect(body['reason'], 'Maintenance / Repair');
          return http.Response('{}', 200);
        }
        if (request.method == 'DELETE') {
          deleted = true;
          return http.Response('{}', 200);
        }
        return http.Response(
            jsonEncode({
              'data': {...management, 'isActive': active}
            }),
            200);
      }
      return http.Response(
          jsonEncode({
            'data': [
              {
                'id': 'venue',
                'services': deleted
                    ? []
                    : [
                        {'id': 'badminton', 'categoryId': 'category', 'name': 'Badminton', 'status': 'approved'},
                      ]
              }
            ]
          }),
          200);
    });
    await showScreen(tester, VenueActivityListScreen(client: client));
    await tester.tap(find.text('Badminton'));
    await tester.pumpAndSettle();
    expect(find.byType(ActivityManagementScreen), findsOneWidget);
    expect(find.text('Manage Slot & Pricing'), findsOneWidget);
    expect(find.text('Indoor shuttle play arena'), findsOneWidget);
    tester.view.physicalSize = const Size(390, 844);
    await tester.pumpAndSettle();
    await capture(tester, 'activity-dashboard-phone');
    for (final size in [const Size(320, 2600), const Size(390, 2600), const Size(900, 2600)]) {
      tester.view.physicalSize = size;
      await tester.pumpAndSettle();
      await tester.tap(find.text('Activity Control'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await capture(tester, 'activity-dashboard-${size.width.toInt()}');
      await tester.tap(find.text('Activity Control'));
      await tester.pumpAndSettle();
    }
    await tester.tap(find.text('Manage Slot & Pricing'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Manage Slots'));
    await tester.pumpAndSettle();
    expect(find.byType(ManageSlotsScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Manage Images'));
    await tester.pumpAndSettle();
    expect(find.text('No images yet'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Review & Ratings'));
    await tester.pumpAndSettle();
    expect(find.text('No reviews yet'), findsOneWidget);
    await tester.tap(find.byTooltip('Close'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Activity Information'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField).first, 'Updated Badminton');
    await tester.tap(find.text('Save Changes'));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.text('Updated Badminton'), findsOneWidget);
    await tester.tap(find.text('Activity Control'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Pause Booking'));
    await tester.pumpAndSettle();
    expect(active, isTrue);
    expect(find.text('Unable to pause'), findsOneWidget);
    failPause = false;
    await tester.tap(find.text('Pause Booking'));
    await tester.pumpAndSettle();
    expect(active, isFalse);
    expect(find.text('Resume Booking'), findsOneWidget);
    await tester.tap(find.text('Resume Booking'));
    await tester.pumpAndSettle();
    expect(active, isTrue);
    await tester.tap(find.text('Delete Activity'));
    await tester.pumpAndSettle();
    expect(deleted, isFalse);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(deleted, isFalse);
    await tester.tap(find.text('Delete Activity'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, 'Delete Activity'));
    await tester.pumpAndSettle();
    expect(deleted, isTrue);
    expect(find.byType(VenueActivityListScreen), findsOneWidget);
    expect(find.text('No Activities found'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('activity list clears loading on empty results and retry', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token'});
    var calls = 0;
    final client = MockClient((_) async => ++calls == 1 ? http.Response('{}', 500) : http.Response('{"data":[]}', 200));
    await showScreen(tester, VenueActivityListScreen(client: client));
    expect(find.text('Retry'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('No Activities found'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(calls, 2);
    expect(tester.takeException(), isNull);
  });

  testWidgets('activity list missing session does not leave an infinite spinner', (tester) async {
    await showScreen(tester, VenueActivityListScreen(client: MockClient((_) async {
      fail('No request should be sent without a token');
    })));
    expect(find.text('Please sign in again to view activities.'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
  });

  http.Response agreementResponse() => http.Response(
      jsonEncode({
        'data': {
          'content': '<p><strong>Effective: 16 Aug 2026</strong></p>'
              '<div>Published partnership agreement</div>'
              '${List.filled(12, '<p>Agreement clause for venue partners.</p>').join()}'
        },
      }),
      200);

  testWidgets('agreement layout scrolls to signature and gates submission', (tester) async {
    SharedPreferences.setMockInitialValues({'venue_id': 'venue-1', 'jwt_token': 'token'});
    final requests = <http.Request>[];
    final client = MockClient((request) async {
      requests.add(request);
      if (request.url.path.endsWith('/my-venues')) {
        return http.Response('{"data":{"items":[{"id":"venue-1"}],"totalPages":1}}', 200);
      }
      if (request.method == 'GET') return agreementResponse();
      if (request.method == 'PATCH') return http.Response('{}', 200);
      return http.Response('{"message":"Please complete venue details"}', 400);
    });
    await showScreen(tester, ReviewSignAgreement(client: client), size: const Size(360, 800));
    expect(find.text('Review & Sign Partnership Agreement'), findsOneWidget);
    expect(find.text('10/10'), findsOneWidget);
    expect(find.byTooltip('Download partnership agreement'), findsOneWidget);
    expect(tester.widget<OnboardingButton>(find.widgetWithText(OnboardingButton, 'Finish')).onPressed, isNull);
    expect(tester.takeException(), isNull);
    await capture(tester, 'agreement-360x800');
    await tester.ensureVisible(find.byType(Checkbox));
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    expect(tester.widget<OnboardingButton>(find.widgetWithText(OnboardingButton, 'Finish')).onPressed, isNull);
    final signature = find.byKey(const Key('agreement-signature'));
    await tester.ensureVisible(signature);
    await tester.enterText(signature, '  Virat Kohli  ');
    await tester.pumpAndSettle();
    expect(find.text('Electronic Signature'), findsOneWidget);
    expect(find.text('Type your full name as per govt records'), findsOneWidget);
    expect(tester.widget<Text>(find.byKey(const Key('signature-preview'))).data, 'Virat Kohli');
    expect(tester.widget<Text>(find.byKey(const Key('signature-date'))).data, startsWith('Signed on  '));
    expect(tester.widget<OnboardingButton>(find.widgetWithText(OnboardingButton, 'Finish')).onPressed, isNotNull);
    await tester.drag(find.byKey(const Key('agreement-page-scroll')), const Offset(0, -500));
    await tester.ensureVisible(find.textContaining('Note: By signing'));
    await tester.pumpAndSettle();
    await capture(tester, 'agreement-signature-360x800');
    await tester.tap(find.text('Finish'));
    await tester.pumpAndSettle();
    expect(requests.map((r) => r.method), ['GET', 'GET', 'PATCH', 'POST']);
    expect(jsonDecode(requests[2].body), {'electronicSignature': 'Virat Kohli', 'termsAccepted': true});
    expect(requests[2].headers['Authorization'], 'Bearer token');
    expect(find.text('Please complete venue details'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('agreement unavailable can retry and cannot be accepted', (tester) async {
    var attempts = 0;
    final client = MockClient((_) async => ++attempts == 1 ? http.Response('{"message":"Agreement unavailable"}', 404) : agreementResponse());
    await showScreen(tester, ReviewSignAgreement(client: client));
    expect(find.text('Agreement unavailable'), findsOneWidget);
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).onChanged, isNull);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).onChanged, isNotNull);
    expect(find.text('Agreement unavailable'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('agreement responsive layout has no overflow', (tester) async {
    for (final size in [const Size(320, 640), const Size(430, 956), const Size(1200, 900)]) {
      await showScreen(tester, ReviewSignAgreement(client: MockClient((_) async => agreementResponse())), size: size);
      expect(tester.takeException(), isNull);
      await capture(tester, 'agreement-${size.width.toInt()}x${size.height.toInt()}');
      expect(find.text('Your Sign'), findsOneWidget);
      await tester.drag(find.byKey(const Key('agreement-page-scroll')), const Offset(0, -1000));
      await tester.ensureVisible(find.textContaining('Note: By signing'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await capture(tester, 'signature-${size.width.toInt()}x${size.height.toInt()}');
    }
  });

  testWidgets('agreement download decodes the published PDF', (tester) async {
    SharedPreferences.setMockInitialValues({'venue_id': 'venue-1', 'jwt_token': 'token'});
    FilePicker? original;
    try {
      original = FilePicker.platform;
    } catch (_) {/* No plugins in widget tests. */}
    final picker = _AgreementFilePicker();
    FilePicker.platform = picker;
    addTearDown(() {
      if (original != null) FilePicker.platform = original;
    });
    final bytes = Uint8List.fromList(utf8.encode('%PDF-1.4 test document'));
    final client = MockClient((request) async => request.url.path.endsWith('/download')
        ? http.Response(
            jsonEncode({
              'data': {'filename': 'partnership.pdf', 'base64': base64Encode(bytes)}
            }),
            200)
        : agreementResponse());
    await showScreen(tester, ReviewSignAgreement(client: client));
    await tester.tap(find.byTooltip('Download partnership agreement'));
    await tester.pumpAndSettle();
    expect(picker.savedName, 'partnership.pdf');
    expect(picker.savedBytes, bytes);
    expect(tester.takeException(), isNull);
  });

  final liveVenue = {
    'id': 'venue-1',
    'name': 'Sports Arena Complex',
    'description': 'Premium multi-sports facility with professional coaching.',
    'venue_address': 'Vijay Nagar, Indore, Madhya Pradesh',
    'locationUrl': 'https://maps.app.goo.gl/B9zJmCugWfHug5a36',
    'flatBuilding': '202, 2nd floor',
    'venuePhone': '+919876543210',
    'city': 'Indore',
    'state': 'Madhya Pradesh',
    'zipCode': '452010',
  };
  final pendingUpdate = {
    'id': 'request-1',
    'venueId': 'venue-1',
    'status': 'pending',
    'createdAt': '2026-10-06T10:30:00Z',
    'requestedChanges': {'name': 'Updated Sports Arena', 'description': 'Updated professional coaching facilities'},
  };

  void seedVenueInfo({bool teamMember = false}) => SharedPreferences.setMockInitialValues({
        'jwt_token': 'token',
        'venue_id': 'venue-1',
        'user_type': teamMember ? 'team_member' : 'partner',
      });

  http.Client updateClient({List<Map<String, dynamic>> requests = const [], Future<http.Response> Function(http.Request)? submit}) => MockClient((request) async {
        if (request.method == 'POST') {
          return submit?.call(request) ?? http.Response('{}', 500);
        }
        return http.Response(
            jsonEncode({
              'data': request.url.path.contains('update-requests/my') ? requests : [liveVenue]
            }),
            200);
      });

  Finder venueField(String key) => find.byKey(Key('venue-update-$key'));

  for (final source in ['Gallery', 'Camera']) {
    testWidgets('oversized photo rejected immediately from $source', (tester) async {
      await showScreen(
          tester,
          VenuePhotoUploadScreen(
            currentCategory: const {'id': 'badminton', 'title': 'Badminton'},
            imagePicker: _OversizedPhotoPicker(),
          ));
      await tester.tap(find.text('Browse'));
      await tester.pumpAndSettle();
      await tester.tap(find.text(source));
      await tester.pumpAndSettle();
      expect(find.textContaining('Each photo must be 5 MB or smaller.'), findsOneWidget);
      expect(find.text('Please scroll to view all selected images.'), findsNothing);
      expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Next')).onPressed, isNull);
      await tester.pump(const Duration(seconds: 5));
      expect(find.textContaining('Each photo must be 5 MB or smaller.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  for (final size in [const Size(430, 932), const Size(360, 740), const Size(1280, 900)]) {
    testWidgets('venue photo upload matches reference at ${size.width}px', (tester) async {
      await showScreen(
          tester,
          const VenuePhotoUploadScreen(
            currentCategory: {'id': 'badminton', 'title': 'Badminton'},
            categoryIndex: 1,
            totalCategories: 3,
          ),
          size: size);
      await tester.runAsync(() async {
        await precacheImage(const AssetImage('assets/ic_pan.png'), tester.element(find.byType(VenuePhotoUploadScreen)));
      });
      await tester.pumpAndSettle();
      expect(find.text('Add some photos of your venue'), findsOneWidget);
      expect(find.text('These images will be shown on the Activ venue listing page'), findsOneWidget);
      expect(find.text('4/7'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      final next = find.widgetWithText(TextButton, 'Next');
      expect(tester.widget<TextButton>(next).onPressed, isNull);
      expect(tester.takeException(), isNull);
      await capture(tester, 'activity-photo-upload-${size.width.toInt()}');
      await tester.ensureVisible(find.text('Browse'));
      await tester.tap(find.text('Browse'));
      await tester.pumpAndSettle();
      expect(find.text('Camera'), findsOneWidget);
      expect(find.text('Gallery'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('legal document Browse offers camera gallery and PDF sources', (tester) async {
    final images = _DocumentSourcePicker();
    final files = _DocumentPdfPicker();
    await showScreen(tester, LegalInformationScreen(imagePicker: images, filePicker: files));
    for (final source in ['Camera', 'Gallery', 'Choose File (PDF)']) {
      await tester.ensureVisible(find.text('Browse').first);
      await tester.tap(find.text('Browse').first);
      await tester.pumpAndSettle();
      expect(find.text('Camera'), findsOneWidget);
      expect(find.text('Gallery'), findsOneWidget);
      expect(find.text('Choose File (PDF)'), findsOneWidget);
      await tester.tap(find.text(source));
      await tester.pumpAndSettle();
    }
    expect(images.sources, [ImageSource.camera, ImageSource.gallery]);
    expect(files.calls, 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('successful account deletion clears onboarding data and returns to registration', (tester) async {
    VenuePhotoListViewScreen.cachedImagesByCategory['old-category'] = [Uint8List(1)];
    SharedPreferences.setMockInitialValues({'jwt_token': 'token', 'owner_full_name': 'Old owner', 'venue_details': '{"venue_name":"Old venue"}'});
    final client = MockClient((request) async {
      expect(request.method, 'DELETE');
      expect(request.url.path, endsWith('/partners/account'));
      return http.Response('{"message":"Account deleted successfully"}', 200);
    });
    addTearDown(client.close);
    await showScreen(tester, SettingsScreen(client: client));
    await tester.tap(find.text('Delete Account'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Delete Account'));
    await tester.pumpAndSettle();
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getKeys(), isEmpty);
    expect(VenuePhotoListViewScreen.cachedImagesByCategory, isEmpty);
    expect(find.byType(GetStartedScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('onboarding timing keeps step eight, saves slot size and rejects repeated ranges', (tester) async {
    String? toast;
    const channel = MethodChannel('PonnamKarthik/fluttertoast');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      toast = call.arguments['msg'] as String?;
      return true;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null));
    await showScreen(tester, const VenueTimingScreen(activityId: 'venue', categoryId: 'basketball', categoryTitle: 'Basketball'));
    expect(find.text('8/10'), findsOneWidget);
    expect(find.textContaining('Configuring Activity'), findsNothing);
    expect(find.text('Slot size'), findsOneWidget);
    await tester.tap(find.byType(DropdownButtonFormField<int>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('30 minutes').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Mon'));
    await tester.tap(find.text('Mon'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Add time slot'));
    await tester.tap(find.text('Add time slot'));
    await tester.pumpAndSettle();
    final dynamic state = tester.state(find.byType(VenueTimingScreen));
    expect(state.buildVenueTiming()['Monday'][0]['slotDurationMinutes'], '30');
    await tester.ensureVisible(find.text('Add time slot'));
    await tester.tap(find.text('Add time slot'));
    await tester.pumpAndSettle();
    expect(state.timings['Mon'].timeSlots[1], {'open': '', 'close': ''});
    state.timings['Mon'].timeSlots[1] = {'open': '09:00 AM', 'close': '07:00 PM'};
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(toast, 'Time ranges for Mon must not overlap or repeat.');
    expect(find.byType(VenueTimingScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('24 amenities load and new selections persist when reopened', (tester) async {
    final titles = ['Free Parking', 'First Aid Kit', 'WiFi', 'Air Conditioned', 'Locker Room', 'Lounge Room', 'Personal Training', 'Fencing', 'Proper Lighting', 'Shower Room', 'Sound System', 'Childcare', 'Surveillance cameras', 'Rental Equipments', 'Monitored Parking', 'Drinking Water', 'Changing Rooms', 'Restrooms', 'Seating Area', 'Charging Stations', 'Caf\u00e9', 'Wheelchair Support', 'Fire Safety', 'Waiting Area'];
    SharedPreferences.setMockInitialValues({
      'place_offer': jsonEncode({
        'place_offer': [
          {'id': '22', 'title': 'Wheelchair Support'}
        ]
      }),
    });
    final client = MockClient((request) async {
      expect(request.url.path, endsWith('/amenities/active'));
      return http.Response(
          jsonEncode({
            'data': [
              for (var i = 0; i < titles.length; i++) {'id': '${i + 1}', 'title': titles[i], 'type': 'parking', 'active': true},
            ]
          }),
          200);
    });
    addTearDown(client.close);
    await showScreen(tester, CustomerPlacesOffer(client: client));
    expect(tester.widget<GridView>(find.byType(GridView)).childrenDelegate.estimatedChildCount, 24);
    await tester.scrollUntilVisible(find.text('Fire Safety'), 250, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Fire Safety'));
    await tester.pumpAndSettle();
    final prefs = await SharedPreferences.getInstance();
    final selected = jsonDecode(prefs.getString('place_offer')!)['place_offer'] as List;
    expect(selected.map((item) => item['title']), containsAll(['Wheelchair Support', 'Fire Safety']));
    await showScreen(tester, CustomerPlacesOffer(client: client));
    await tester.scrollUntilVisible(find.text('Fire Safety'), 250, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Fire Safety'));
    await tester.pumpAndSettle();
    final restored = jsonDecode(prefs.getString('place_offer')!)['place_offer'] as List;
    expect(restored.map((item) => item['title']), ['Wheelchair Support']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('onboarding profile preserves saved fields when reopened', (tester) async {
    SharedPreferences.setMockInitialValues({
      'phoneCode': '+91',
      'userMobileNumber': '98-0123-4567',
      'owner_full_name': 'Virat Kohli',
      'owner_email': 'virat.kohli@gmail.com',
      'same_as_owner_number_checked': 'true',
    });
    for (var visit = 0; visit < 2; visit++) {
      await showScreen(tester, const TellUsAboutScreen());
      expect(find.text('Virat'), findsOneWidget);
      expect(find.text('Kohli'), findsOneWidget);
      expect(find.text('virat.kohli@gmail.com'), findsOneWidget);
      expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
      expect(tester.takeException(), isNull);
    }
  });

  for (final size in [const Size(430, 1056), const Size(360, 740), const Size(1280, 900)]) {
    testWidgets('activity selection reference and alphabetical order at ${size.width}px', (tester) async {
      final client = MockClient((request) async => http.Response(
          jsonEncode({
            'data': ['Tennis', 'Squash', 'Padel', 'Basketball', 'Badminton']
                .map((name) => {
                      'id': name.toLowerCase(),
                      'name': name,
                      'description': 'Indoor or outdoor court space',
                      'isActive': true,
                    })
                .toList(),
          }),
          200));
      await showScreen(tester, ListActivityTypeScreen(client: client), size: size);
      await tester.runAsync(() async {
        await precacheImage(const AssetImage('assets/ic_cock.png'), tester.element(find.byType(ListActivityTypeScreen)));
      });
      await tester.pumpAndSettle();
      expect(find.text('What type of venue do you operate?'), findsOneWidget);
      expect(find.text('Choose all the available activities at your venue'), findsOneWidget);
      expect(tester.getTopLeft(find.text('Badminton')).dx, lessThan(tester.getTopLeft(find.text('Basketball')).dx));
      expect(tester.getTopLeft(find.text('Badminton')).dy, lessThan(tester.getTopLeft(find.text('Padel')).dy));
      expect(tester.takeException(), isNull);
      await capture(tester, 'select-activities-${size.width.toInt()}');

      await tester.tap(find.text('Badminton'));
      await tester.pumpAndSettle();
      final preferences = await SharedPreferences.getInstance();
      expect(jsonDecode(preferences.getString('operate_value')!).single['id'], 'badminton');
      await tester.enterText(find.byType(TextField), 'ba');
      await tester.pumpAndSettle();
      expect(find.text('Padel'), findsNothing);
      expect(find.text('Badminton'), findsOneWidget);
      expect(find.text('Basketball'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'missing activity');
      await tester.pumpAndSettle();
      expect(find.text('No activities found'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.enterText(find.byType(TextField), '');
      await tester.tap(find.text('Outdoor Sports'));
      await tester.pumpAndSettle();
      expect(find.text('Basketball'), findsOneWidget);
      expect(find.text('Badminton'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('activity grid spacing and touch feedback stay inside the scrolling area', (tester) async {
    final client = MockClient((_) async => http.Response(jsonEncode({'data':
      ['Badminton', 'Basketball', 'Hockey', 'Tennis', 'Swimming', 'Yoga', 'Squash', 'Archery']
          .map((name) => {'id': name.toLowerCase(), 'name': name, 'description': '$name bookings', 'isActive': true})
          .toList(),
    }), 200));
    await showScreen(tester, ListActivityTypeScreen(client: client), size: const Size(360, 800));
    final divider = find.byKey(const Key('activity-filter-divider'));
    final grid = find.byType(GridView);
    expect(tester.getTopLeft(grid).dy, tester.getBottomLeft(divider).dy);
    expect(tester.getTopLeft(find.byKey(const ValueKey('activity-archery'))).dy,
        tester.getBottomLeft(divider).dy + 12);
    expect(tester.getBottomLeft(grid).dy,
        tester.getTopLeft(find.byKey(const Key('activity-footer'))).dy - 10);
    final headerBottom = tester.getTopLeft(divider).dy.floor();
    Future<Uint8List> headerPixels() async {
      final boundary = boundaryKey.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final image = await boundary.toImage(pixelRatio: 1);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
      final pixels = Uint8List.fromList(bytes!.buffer.asUint8List(0, image.width * headerBottom * 4));
      image.dispose();
      return pixels;
    }
    final before = await tester.runAsync(headerPixels);
    final gesture = await tester.startGesture(tester.getCenter(find.byKey(const ValueKey('activity-badminton'))));
    await tester.pump(const Duration(milliseconds: 50));
    await gesture.moveBy(const Offset(0, -170));
    await tester.pump(const Duration(milliseconds: 16));
    await gesture.moveBy(const Offset(0, -60));
    await tester.pump(const Duration(milliseconds: 16));
    final scrollable = tester.state<ScrollableState>(
        find.descendant(of: grid, matching: find.byType(Scrollable)).first);
    expect(scrollable.position.pixels, greaterThan(0));
    final during = await tester.runAsync(headerPixels);
    expect(during, orderedEquals(before!));
    await capture(tester, 'select-activities-touch-scroll-360');
    await gesture.up();
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(grid).dy, tester.getBottomLeft(divider).dy);
    scrollable.position.jumpTo(scrollable.position.maxScrollExtent);
    await tester.pumpAndSettle();
    expect(tester.getBottomLeft(find.byKey(const ValueKey('activity-yoga'))).dy,
        tester.getBottomLeft(grid).dy - 12);
    final filters = find.byWidgetPredicate((widget) =>
        widget is ListView && widget.scrollDirection == Axis.horizontal);
    await tester.drag(filters, const Offset(-500, 0));
    await tester.pumpAndSettle();
    final lastFilter = find.ancestor(
        of: find.text('Water Sports'), matching: find.byType(GestureDetector)).first;
    expect(tester.getTopRight(lastFilter).dx, 330);
    expect(tester.takeException(), isNull);
  });

  for (final size in [
    const Size(430, 1056),
    const Size(360, 740),
    const Size(1280, 900),
  ]) {
    testWidgets('partner profile restored reference layout at ${size.width}px', (tester) async {
      SharedPreferences.setMockInitialValues({
        'phoneCode': '+91',
        'userMobileNumber': '98-0123-4567',
        'owner_full_name': 'Virat Kohli',
        'owner_email': 'virat.kohli@gmail.com',
        'same_as_owner_number_checked': 'true',
      });
      await showScreen(tester, const TellUsAboutScreen(reviewMode: true), size: size);
      expect(find.text('Full Name'), findsNothing);
      expect(find.text('First Name'), findsWidgets);
      expect(find.text('Last Name'), findsWidgets);
      expect(find.text('Virat'), findsOneWidget);
      expect(find.text('Kohli'), findsOneWidget);
      expect(find.text('Partner Phone Number'), findsOneWidget);
      expect(find.text('3/10'), findsOneWidget);
      final emailField = find.byWidgetPredicate((widget) => widget is TextField && widget.decoration?.hintText == 'Enter Email Address');
      expect(tester.getTopLeft(find.text('Partner Phone Number')).dy - tester.getBottomLeft(emailField).dy, lessThanOrEqualTo(32));
      expect(find.text('Venue’s primary phone number'), findsOneWidget);
      expect(find.text('Same as partner number'), findsOneWidget);
      expect(find.text('Back'), findsOneWidget);
      expect(find.byType(TextFormField), findsNWidgets(4));
      expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
      expect(tester.takeException(), isNull);
      await capture(tester, 'partner-profile-${size.width.toInt()}');
      await tester.ensureVisible(find.byType(Checkbox));
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      expect(find.byType(TextFormField), findsNWidgets(5));
      expect(find.text('Venue Phone Number'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('profile Back opens login from root and previous routes', (tester) async {
    for (final hasPrevious in [false, true]) {
      await showScreen(tester, hasPrevious
          ? const Scaffold(body: Text('Previous screen'))
          : const TellUsAboutScreen());
      if (hasPrevious) {
        tester.state<NavigatorState>(find.byType(Navigator).first).push(
          MaterialPageRoute(builder: (_) => const TellUsAboutScreen()),
        );
        await tester.pumpAndSettle();
      }
      await tester.tap(find.text('Back'));
      await tester.pumpAndSettle();
      expect(find.byType(LoginScreen), findsOneWidget);
      expect(find.byType(TellUsAboutScreen), findsNothing);
      expect(tester.state<NavigatorState>(find.byType(Navigator).first).canPop(), isFalse);
    }
  });

  testWidgets('profile system Back opens login', (tester) async {
    await showScreen(tester, const TellUsAboutScreen());
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.byType(TellUsAboutScreen), findsNothing);
  });

  testWidgets('profile review Back returns to the review route', (tester) async {
    await showScreen(tester, const Scaffold(body: Text('Review screen')));
    tester.state<NavigatorState>(find.byType(Navigator).first).push(
      MaterialPageRoute(builder: (_) => const TellUsAboutScreen(reviewMode: true)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.text('Review screen'), findsOneWidget);
    expect(find.byType(LoginScreen), findsNothing);
  });

  testWidgets('venue update matches editable reference and starts from saved values', (tester) async {
    seedVenueInfo();
    await showScreen(tester, VenueInfoScreen(client: updateClient()), size: const Size(430, 1276));
    expect(find.text('Update Venue Details'), findsOneWidget);
    expect(find.byType(TextFormField), findsNWidgets(8));
    expect(tester.widget<TextFormField>(venueField('name')).controller?.text, 'Sports Arena Complex');
    expect(tester.widget<TextFormField>(venueField('venuePhone')).controller?.text, '+919876543210');
    expect(tester.widget<TextFormField>(find.byKey(const Key('venue-update-address'))).controller?.text, 'Vijay Nagar, Indore, Madhya Pradesh');
    expect(tester.widget<TextField>(find.descendant(of: venueField('description'), matching: find.byType(TextField))).maxLength, 200);
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isTrue);
    expect(find.byIcon(Icons.lock_outline), findsNothing);
    expect(tester.takeException(), isNull);
    await capture(tester, 'venue-update-editable-430x1276');
  });

  testWidgets('venue update recovers a blank address from saved location details', (tester) async {
    seedVenueInfo();
    final venue = {...liveVenue, 'venue_address': '', 'address': null,
      'flatBuilding': 'Gandhi Nagar'};
    await showScreen(tester, VenueInfoScreen(client: MockClient((request) async =>
      http.Response(jsonEncode({'data': request.url.path.contains('update-requests/my')
        ? [] : [venue]}), 200))));
    final field = tester.widget<TextFormField>(find.byKey(const Key('venue-update-address')));
    expect(field.controller?.text, 'Gandhi Nagar, Indore, Madhya Pradesh, 452010');
    expect(tester.widget<TextField>(find.descendant(
      of: find.byKey(const Key('venue-update-address')),
      matching: find.byType(TextField))).maxLines, 3);
    expect(tester.takeException(), isNull);
  });

  testWidgets('venue update accepts paginated approved venue responses', (tester) async {
    seedVenueInfo();
    await showScreen(
        tester,
        VenueInfoScreen(
            client: MockClient((request) async => http.Response(
                jsonEncode({
                  'data': request.url.path.contains('update-requests/my')
                      ? []
                      : {
                          'total': 1,
                          'items': [
                            {...liveVenue, '_id': liveVenue['id']}
                          ],
                        }
                }),
                200))));
    expect(find.text('No venue data found.'), findsNothing);
    expect(tester.widget<TextFormField>(venueField('name')).controller?.text, 'Sports Arena Complex');
    expect(tester.takeException(), isNull);
  });

  testWidgets('venue submission locks fields, prevents duplicate requests and restores pending state', (tester) async {
    seedVenueInfo();
    var posts = 0;
    final response = Completer<http.Response>();
    final client = updateClient(submit: (request) {
      posts++;
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      expect(body['name'], 'Updated Sports Arena');
      expect(body['venuePhone'], '+919876543210');
      expect(request.url.path.endsWith('/venue-1/update-request'), isTrue);
      return response.future;
    });
    await showScreen(tester, VenueInfoScreen(client: client));
    await tester.enterText(venueField('name'), 'Updated Sports Arena');
    await tester.tap(find.text('Submit for Review'));
    await tester.pump();
    await tester.tap(find.byType(OnboardingButton));
    await tester.pump();
    expect(posts, 1);
    response.complete(http.Response(jsonEncode({'data': pendingUpdate}), 201));
    await tester.pumpAndSettle();
    expect(find.text('Status: Under Review'), findsOneWidget);
    expect(find.text('Under Review'), findsOneWidget);
    expect(find.byIcon(Icons.lock_outline), findsNWidgets(8));
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isFalse);
    expect(liveVenue['name'], 'Sports Arena Complex');
    await showScreen(tester, VenueInfoScreen(client: updateClient(requests: [pendingUpdate])), size: const Size(430, 1562));
    expect(tester.widget<TextFormField>(venueField('name')).controller?.text, 'Updated Sports Arena');
    expect(tester.widget<TextFormField>(venueField('description')).controller?.text, 'Updated professional coaching facilities');
    expect(find.text('Submitted on'), findsOneWidget);
    expect(find.text('Review ETA'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await capture(tester, 'venue-update-pending-430x1562');
  });

  testWidgets('venue updates validate hidden fields and keep drafts after server failures', (tester) async {
    seedVenueInfo();
    var posts = 0;
    await showScreen(tester, VenueInfoScreen(client: updateClient(submit: (_) async {
      posts++;
      return http.Response('{"message":"Internal server error"}', 500);
    })));
    await tester.enterText(venueField('name'), 'Changed Arena');
    await tester.ensureVisible(venueField('locationUrl'));
    await tester.enterText(venueField('locationUrl'), 'not a map link');
    await tester.tap(find.text('Submit for Review'));
    await tester.pumpAndSettle();
    expect(find.text('Enter a valid Google Maps link.'), findsOneWidget);
    expect(posts, 0);
    await tester.enterText(venueField('locationUrl'), liveVenue['locationUrl']!);
    await tester.ensureVisible(venueField('venuePhone'));
    await tester.enterText(venueField('venuePhone'), 'Vijay Nagar');
    await tester.tap(find.text('Submit for Review'));
    await tester.pumpAndSettle();
    expect(posts, 0);
    expect(find.text('Enter a valid phone number.'), findsOneWidget);
    await tester.enterText(venueField('venuePhone'), '+919876543210');
    await tester.tap(find.text('Submit for Review'));
    await tester.pumpAndSettle();
    expect(posts, 1);
    expect(find.text('Could not submit changes. Please try again.'), findsOneWidget);
    expect(tester.widget<TextFormField>(venueField('name')).controller?.text, 'Changed Arena');
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isTrue);
  });

  testWidgets('rejected updates can be corrected and team members remain read only', (tester) async {
    seedVenueInfo();
    await showScreen(
        tester,
        VenueInfoScreen(
            client: updateClient(requests: [
          {...pendingUpdate, 'status': 'rejected', 'adminNotes': 'Please correct the location'},
        ])));
    expect(find.text('Please correct the location'), findsOneWidget);
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isTrue);
    seedVenueInfo(teamMember: true);
    var statusCalls = 0;
    await showScreen(tester, VenueInfoScreen(client: MockClient((request) async {
      if (request.url.path.contains('update-requests')) statusCalls++;
      return http.Response(
          jsonEncode({
            'data': [liveVenue]
          }),
          200);
    })));
    expect(statusCalls, 0);
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isFalse);
    expect(find.text('View Only'), findsOneWidget);
  });

  testWidgets('unchanged venues do not submit and approved requests unlock live details', (tester) async {
    seedVenueInfo();
    var posts = 0;
    await showScreen(
        tester,
        VenueInfoScreen(
            client: updateClient(
                requests: [
              {...pendingUpdate, 'status': 'approved'}
            ],
                submit: (_) async {
                  posts++;
                  return http.Response('{}', 500);
                })));
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isTrue);
    expect(tester.widget<TextFormField>(venueField('name')).controller?.text, liveVenue['name']);
    await tester.tap(find.text('Submit for Review'));
    await tester.pumpAndSettle();
    expect(posts, 0);
    expect(find.text('Make a change before submitting for review.'), findsOneWidget);
  });

  testWidgets('conflicting submissions restore the persisted pending request', (tester) async {
    seedVenueInfo();
    var submitted = false;
    await showScreen(tester, VenueInfoScreen(client: MockClient((request) async {
      if (request.method == 'POST') {
        submitted = true;
        return http.Response('{"message":"Already pending"}', 409);
      }
      return http.Response(
          jsonEncode({
            'data': request.url.path.contains('update-requests/my') ? (submitted ? [pendingUpdate] : []) : [liveVenue]
          }),
          200);
    })));
    await tester.enterText(venueField('name'), 'Another draft');
    await tester.tap(find.text('Submit for Review'));
    await tester.pumpAndSettle();
    expect(find.text('Status: Under Review'), findsOneWidget);
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isFalse);
    expect(tester.widget<TextFormField>(venueField('name')).controller?.text, 'Updated Sports Arena');
  });

  testWidgets('failed review status lookup requires retry before editing', (tester) async {
    seedVenueInfo();
    var failStatus = true;
    await showScreen(tester, VenueInfoScreen(client: MockClient((request) async {
      if (request.url.path.contains('update-requests/my')) {
        return failStatus ? http.Response('{}', 500) : http.Response('{"data":[]}', 200);
      }
      return http.Response(
          jsonEncode({
            'data': [liveVenue]
          }),
          200);
    })));
    expect(find.text('Could not load the review status. Please try again.'), findsOneWidget);
    expect(find.byType(TextFormField), findsNothing);
    failStatus = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextFormField>(venueField('name')).enabled, isTrue);
  });

  testWidgets('pending review details stay side by side on standard phones', (tester) async {
    seedVenueInfo();
    for (final width in [360.0, 384.0, 430.0]) {
      await showScreen(tester, VenueInfoScreen(client: updateClient(requests: [pendingUpdate])), size: Size(width, 1562));
      await tester.ensureVisible(find.text('Review ETA'));
      await tester.pumpAndSettle();
      final submitted = tester.getTopLeft(find.text('Submitted on'));
      final eta = tester.getTopLeft(find.text('Review ETA'));
      expect(eta.dy, closeTo(submitted.dy, 0.1));
      expect(eta.dx, greaterThan(submitted.dx));
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('venue update layouts fit smaller phones, keyboard and enlarged text', (tester) async {
    seedVenueInfo();
    for (final size in [const Size(320, 640), const Size(430, 932), const Size(800, 932)]) {
      await showScreen(tester, VenueInfoScreen(client: updateClient(requests: [pendingUpdate])), size: size, textScale: 1.5, keyboardHeight: size.width == 320 ? 200 : 0);
      await tester.ensureVisible(find.text('Review ETA'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await capture(tester, 'venue-update-pending-${size.width.toInt()}-large-text');
    }
  });

  testWidgets('partner menu uses personal photo or person icon, never application logo', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token', 'user_type': 'partner'});
    for (final photo in ['', 'https://example.com/partner-photo.png']) {
      await showScreen(
          tester,
          MenuScreen(
              client: MockClient((_) async => http.Response(
                  jsonEncode({
                    'data': {
                      'partner': {'firstName': 'Virat', 'lastName': 'Kohli', 'businessName': 'Company', 'email': 'partner@example.com', 'avatarUrl': photo, 'logoUrl': 'https://example.com/company-logo.png'}
                    },
                  }),
                  200))));
      expect(find.text('Virat Kohli'), findsOneWidget);
      expect(find.text('Company'), findsNothing);
      expect(find.byWidgetPredicate((widget) => widget is Image && widget.image is AssetImage && (widget.image as AssetImage).assetName == 'assets/logo.png'), findsNothing);
      if (photo.isEmpty) {
        expect(find.byIcon(Icons.person_outline_rounded), findsNWidgets(2));
      } else {
        expect(find.byWidgetPredicate((widget) => widget is Image && widget.image is NetworkImage && (widget.image as NetworkImage).url == photo), findsOneWidget);
      }
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('profile list matches the reference header, rows and footer', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token', 'user_type': 'partner'});
    final client = MockClient((request) async => http.Response(
        jsonEncode({
          'data': request.url.path.contains('/legal/')
              ? {'content': '<p>Published policy content</p>'}
              : {
                  'partner': {'firstName': 'Hsjs', 'email': 'Priyanshpawar1207@gmail.com'}
                },
        }),
        200));
    for (final size in [const Size(360, 800), const Size(320, 700), const Size(800, 932)]) {
      await showScreen(tester, MenuScreen(client: client), size: size);
      expect(find.text('Hey, Partner!'), findsOneWidget);
      expect(find.text('Hsjs'), findsOneWidget);
      expect(find.byTooltip('Edit profile photo'), findsOneWidget);
      expect(find.text('Edit Profile'), findsNothing);
      expect(tester.takeException(), isNull);
      await capture(tester, 'profile-list-top-${size.width.toInt()}');
      await tester.drag(find.byType(ListView), const Offset(0, -1500));
      await tester.pumpAndSettle();
      expect(find.text('Logout'), findsOneWidget);
      expect(find.text('Version 1.0.1'), findsOneWidget);
      expect(find.text('"Terms and Conditions"'), findsOneWidget);
      expect(find.text('"Refund Policy"'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await capture(tester, 'profile-list-bottom-${size.width.toInt()}');
      await tester.tap(find.text('"Refund Policy"'));
      await tester.pumpAndSettle();
      expect(find.text('Published policy content'), findsOneWidget);
      await tester.tap(find.text('Close'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Logout'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect((await SharedPreferences.getInstance()).getString('jwt_token'), 'token');
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('venue information opens from partner menu and shows approved data', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token', 'user_type': 'partner'});
    final client = MockClient((request) async {
      if (request.url.path.contains('my-approved-venues')) {
        expect(request.headers['Authorization'], 'Bearer token');
        return http.Response(
            jsonEncode({
              'data': [
                {
                  'id': 'venue',
                  'name': 'Sports Arena',
                  'status': 'approved',
                  'bookingAccept': true,
                  'amenities': ['WiFi'],
                  'categories': [
                    {'id': 'badminton', 'name': 'Badminton'}
                  ]
                },
              ]
            }),
            200);
      }
      if (request.url.path.contains('update-requests/my')) return http.Response('{"data":[]}', 200);
      return http.Response(
          jsonEncode({
            'data': {
              'partner': {'firstName': 'Partner'}
            }
          }),
          200);
    });
    await showScreen(tester, MenuScreen(client: client));
    await tester.tap(find.text('Venue Information'));
    await tester.pumpAndSettle();
    expect(find.byType(VenueInfoScreen), findsOneWidget);
    expect(find.text('Sports Arena'), findsOneWidget);
    expect(find.text('No venue data found.'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('venue information handles server errors with retry and true empty state', (tester) async {
    SharedPreferences.setMockInitialValues({'jwt_token': 'token'});
    var calls = 0;
    await showScreen(tester, VenueInfoScreen(client: MockClient((_) async {
      calls++;
      return calls == 1 ? http.Response('{"message":"Internal server error"}', 500) : http.Response('{"data":[]}', 200);
    })));
    expect(find.text('Could not load venue details. Please try again.'), findsOneWidget);
    expect(find.text('No venue data found.'), findsNothing);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('No venue data found.'), findsOneWidget);
    expect(find.text('Retry'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  void seedVenueReview({String? commission}) {
    SharedPreferences.setMockInitialValues({
      'is_profile_complete': 'true',
      'owner_full_name': 'Virat Kohli',
      'owner_email': 'virat.kohli@gmail.com',
      'owner_mobile_number': '98-0123-4567',
      'userMobileNumber': '98-0123-4567',
      'phoneCode': '+91',
      'same_as_owner_number_checked': 'false',
      'same_as_owner_number': '98-7654-3210',
      'jwt_token': 'test-token',
      'venue_id': 'venue-1',
      if (commission != null) 'venue_commission': commission,
      'venue_details': jsonEncode({
        'venue_name': 'Sports Arena Complex',
        'venue_description': 'Premium multi-sports facility with state-of-the-art equipment and professional coaching.',
        'venue_address': '202, 2nd floor, Vijay Nagar',
        'venue_city': 'Indore',
        'venue_state': 'Madhya Pradesh',
        'venue_pin_code': '900000',
        'venue_latitude': '22.75',
        'venue_longitude': '75.89',
      }),
      'place_offer': jsonEncode({
        'place_offer': [
          for (final title in ['Free Parking', 'WiFi', 'Locker Room', 'Personal Training', 'Proper Lighting', 'Sound System', 'Shower Room']) {'id': title, 'title': title},
        ]
      }),
      'operate_value': jsonEncode([
        {'id': 'badminton', 'title': 'Badminton', 'description': 'Indoor shuttle play arena'},
        {'id': 'tennis', 'title': 'Tennis', 'description': 'Outdoor or indoor court space'},
        {'id': 'cricket', 'title': 'Box Cricket', 'description': 'Enclosed mini cricket arena'},
      ]),
    });
  }

  Widget testVenueReview(http.Client client) => ReviewVenueDetailsScreen(client: client, mapBuilder: (position) => ColoredBox(color: const Color(0xFFE7EEF0), child: Center(child: Text('Venue location: ${position.latitude}, ${position.longitude}'))));

  testWidgets('venue review always shows partner and distinct venue contact details', (tester) async {
    seedVenueReview();
    await showScreen(
        tester,
        testVenueReview(MockClient((_) async => http.Response(
            jsonEncode({
              'data': {'commissionPercentage': 12}
            }),
            200))),
        size: const Size(430, 2342));
    await tester.runAsync(() async {
      for (final asset in ['assets/ic_cock.png', 'assets/ic_other.png']) {
        await precacheImage(AssetImage(asset), tester.element(find.byType(ReviewVenueDetailsScreen)));
      }
    });
    await tester.pumpAndSettle();
    expect(find.text('Venue Partner Details'), findsOneWidget);
    expect(find.text('Virat Kohli'), findsOneWidget);
    expect(find.text('virat.kohli@gmail.com'), findsOneWidget);
    expect(find.text('+91 98-0123-4567'), findsOneWidget);
    expect(find.text('+91 98-7654-3210'), findsOneWidget);
    expect(find.text('Sports Arena Complex'), findsOneWidget);
    expect(find.text('12%'), findsOneWidget);
    expect(find.text('Your earnings'), findsNothing);
    expect(find.text('Net amount'), findsNothing);
    expect(find.text('88'), findsNothing);
    expect(find.text('Free Parking'), findsOneWidget);
    expect(find.text('Badminton'), findsOneWidget);
    expect(find.text('Tennis'), findsOneWidget);
    expect(find.text('Box Cricket'), findsOneWidget);
    expect(find.text('10/10'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await capture(tester, 'venue-review-430x2342');
    await tester.tap(find.text('Learn more about how commissions work'));
    await tester.pumpAndSettle();
    expect(find.text('Commission Structure'), findsOneWidget);
    await tester.tap(find.text('Close'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(find.byType(ReviewSignAgreement), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('partner edit is prefilled and returned changes are saved to venue', (tester) async {
    seedVenueReview();
    final savedPrefs = await SharedPreferences.getInstance();
    final savedVenue = jsonDecode(savedPrefs.getString('venue_details')!) as Map<String, dynamic>;
    savedVenue['venue_search_address'] = 'Vijay Nagar, Indore, Madhya Pradesh';
    savedVenue['venue_address'] = '202, 2nd floor';
    savedVenue['venue_area'] = 'Gandhi Nagar';
    await savedPrefs.setString('venue_details', jsonEncode(savedVenue));
    Map<String, dynamic>? update;
    final client = MockClient((request) async {
      if (request.method == 'PATCH') {
        update = jsonDecode(request.body) as Map<String, dynamic>;
        return http.Response('{}', 200);
      }
      return http.Response(
          jsonEncode({
            'data': {'commissionPercentage': 12}
          }),
          200);
    });
    await showScreen(tester, testVenueReview(client));
    await tester.tap(find.text('Edit').first);
    await tester.pumpAndSettle();
    expect(find.byType(TellUsAboutScreen), findsOneWidget);
    final values = tester.widgetList<TextField>(find.byType(TextField)).map((field) => field.controller?.text).toList();
    expect(values, contains('Virat'));
    expect(values, contains('Kohli'));
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('owner_full_name', 'Updated Partner');
    tester.state<NavigatorState>(find.byType(Navigator)).pop(true);
    await tester.pumpAndSettle();
    expect(find.text('Updated Partner'), findsOneWidget);
    expect(update?['venuePhone'], '9876543210');
    expect(update?['name'], 'Sports Arena Complex');
    expect(update?['address'], 'Vijay Nagar, Indore, Madhya Pradesh');
    expect(update?['flatBuilding'], '202, 2nd floor, Gandhi Nagar');
    expect(tester.takeException(), isNull);
  });

  testWidgets('commission request failure does not invent a rate and supports retry', (tester) async {
    seedVenueReview();
    var calls = 0;
    final client = MockClient((_) async {
      calls++;
      return calls == 1
          ? http.Response('{}', 500)
          : http.Response(
              jsonEncode({
                'data': {'commissionPercentage': 12}
              }),
              200);
    });
    await showScreen(tester, testVenueReview(client), size: const Size(430, 2342));
    expect(find.text('10%'), findsNothing);
    expect(find.text('Unable to refresh the rate.'), findsOneWidget);
    await tester.tap(find.text('Unable to refresh the rate.'));
    await tester.pumpAndSettle();
    expect(find.text('12%'), findsOneWidget);
    expect(find.text('88'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('venue review fits small and wide layouts with large text', (tester) async {
    seedVenueReview(commission: '12');
    for (final size in [const Size(320, 640), const Size(430, 932), const Size(800, 932)]) {
      await showScreen(tester, testVenueReview(MockClient((_) async => http.Response('{}', 500))), size: size, textScale: 1.5);
      await tester.scrollUntilVisible(find.text('Box Cricket'), 300, scrollable: find.byType(Scrollable).first);
      expect(tester.takeException(), isNull);
      await capture(tester, 'venue-review-${size.width.toInt()}-large-text');
    }
  });

  testWidgets('activity edit starts from activity selection before questions', (tester) async {
    seedVenueReview();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
        'activity_questions_display',
        jsonEncode([
          {'categoryId': 'badminton', 'categoryTitle': 'Badminton', 'questionId': 'description', 'questionText': 'Activity Description', 'answer': 'Existing badminton description'},
          {
            'categoryId': 'badminton',
            'categoryTitle': 'Badminton',
            'questionId': 'environment',
            'questionText': 'Playing Environment',
            'answer': ['Indoor']
          },
          {'categoryId': 'tennis', 'categoryTitle': 'Tennis', 'questionId': 'tennis-description', 'questionText': 'Activity Description', 'answer': 'Existing tennis description'},
        ]));
    final client = MockClient((request) async {
      if (request.method == 'POST' || request.method == 'PATCH') {
        return http.Response('{}', 200);
      }
      if (request.url.path.contains('commission')) {
        return http.Response(
            jsonEncode({
              'data': {'commissionPercentage': 12}
            }),
            200);
      }
      if (request.url.path.contains('/categories/active')) {
        return http.Response(
            jsonEncode({
              'data': [
                {'id': 'badminton', 'name': 'Badminton', 'description': 'Indoor shuttle play arena', 'isActive': true},
                {'id': 'tennis', 'name': 'Tennis', 'description': 'Outdoor or indoor court space', 'isActive': true},
                {'id': 'cricket', 'name': 'Box Cricket', 'description': 'Enclosed mini cricket arena', 'isActive': true},
              ]
            }),
            200);
      }
      return http.Response(
          jsonEncode({
            'data': [
              {'id': 'description', 'questionText': 'Activity Description', 'questionType': 'textarea', 'isRequired': true, 'isActive': true},
              {
                'id': 'environment',
                'questionText': 'Playing Environment',
                'questionType': 'checkbox',
                'options': ['Indoor', 'Outdoor'],
                'isActive': true
              },
            ]
          }),
          200);
    });
    await showScreen(tester, testVenueReview(client), size: const Size(430, 2342));
    final row = find.ancestor(of: find.text('Badminton'), matching: find.byType(Row)).first;
    await tester.tap(find.descendant(of: row, matching: find.byType(TextButton)));
    await tester.pumpAndSettle();
    expect(find.byType(ListActivityTypeScreen), findsOneWidget);
    await capture(tester, 'activity-edit-selection');
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(CategoryQuestionsScreen), findsOneWidget);
    expect(tester.widget<TextField>(find.byType(TextField).first).controller?.text, 'Existing badminton description');
    expect(tester.widgetList<Checkbox>(find.byType(Checkbox)).first.value, isTrue);
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.byType(ListActivityTypeScreen), findsOneWidget);
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(CategoryQuestionsScreen), findsOneWidget);
    await tester.enterText(find.byType(TextField).first, 'Updated badminton description');
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(CategoryQuestionsScreen), findsNothing);
    expect(find.byType(ListActivityTypeScreen), findsNothing);
    expect(find.byType(ReviewVenueDetailsScreen), findsOneWidget);
    final answers = jsonDecode(prefs.getString('activity_questions_display')!) as List;
    expect(answers.any((answer) => answer['answer'] == 'Updated badminton description'), isTrue);
  });

  testWidgets('Get Started logo matches login across viewport widths', (tester) async {
    for (final width in [320.0, 430.0, 800.0]) {
      await showScreen(tester, const GetStartedScreen(), size: Size(width, 932));
      final logo = find.byWidgetPredicate((widget) => widget is Image && widget.image is AssetImage && (widget.image as AssetImage).assetName == 'assets/logo.png');
      expect(tester.getSize(logo), width < 360 ? const Size(100, 60) : const Size(118, 68));
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('step five reviews each activity with saved photos and timings', (tester) async {
    SharedPreferences.setMockInitialValues({
      'activity_questions_display': jsonEncode([
        {'categoryTitle': 'Badminton', 'questionText': 'Total Courts', 'answer': '6'},
        {'categoryTitle': 'Badminton', 'questionText': 'Flooring Type', 'answer': 'Synthetic'},
        {'categoryTitle': 'Badminton', 'questionText': 'Maximum Capacity', 'answer': '24'},
        {'categoryTitle': 'Badminton', 'questionText': 'Activity Description', 'answer': 'A premium facility with professional coaching.'},
        {'categoryTitle': 'Squash', 'questionText': 'Total Courts', 'answer': '2'},
      ]),
    });
    final photo = (await rootBundle.load('assets/ic_pool.png')).buffer.asUint8List();
    VenuePhotoListViewScreen.cachedImagesByCategory['badminton'] = List.filled(5, photo);
    addTearDown(VenuePhotoListViewScreen.cachedImagesByCategory.clear);
    final screen = ActivityReviewScreen(activityId: 'venue', categoryTimings: [
      {
        'id': 'badminton',
        'title': 'Badminton',
        'timing': {
          'Monday': [
            {'open': '09:00 AM', 'close': '07:00 PM', 'capacity': '4'}
          ],
          'Tuesday': [
            {'open': '06:00 AM', 'close': '12:00 PM', 'capacity': '4'},
            {'open': '04:00 PM', 'close': '10:00 PM', 'capacity': '4'},
          ],
          'Saturday': [
            {'open': '-', 'close': '-'}
          ],
        }
      },
      {'id': 'squash', 'title': 'Squash', 'timing': <String, dynamic>{}},
    ]);
    await showScreen(tester, screen, size: const Size(430, 2490));
    await tester.runAsync(() async {
      await precacheImage(MemoryImage(photo), tester.element(find.byType(ActivityReviewScreen)));
    });
    await tester.pumpAndSettle();
    expect(find.text('9/10'), findsOneWidget);
    expect(find.text('Configuring Activity'), findsOneWidget);
    expect(find.text('Cover Photo'), findsOneWidget);
    expect(find.text('Configuring Activity 1 of 2 \u2014 Step 4/4'), findsNothing);
    expect(find.text('Badminton'), findsOneWidget);
    expect(find.text('Photos'), findsOneWidget);
    expect(find.text('Number of Courts'), findsOneWidget);
    expect(find.text('Synthetic'), findsOneWidget);
    expect(find.text('24'), findsOneWidget);
    expect(find.text('Operational Details'), findsNothing);
    expect(find.text('Tuesday'), findsOneWidget);
    expect(find.text('06:00 AM'), findsOneWidget);
    expect(find.text('04:00 PM'), findsOneWidget);
    expect(find.text('4'), findsNWidgets(3));
    expect(find.text('Edit'), findsNWidgets(3));
    expect(tester.takeException(), isNull);
    await capture(tester, 'activity-review-430x2490');
    await tester.tap(find.text('Configure Next Activity'));
    await tester.pumpAndSettle();
    expect(find.text('Squash'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    expect(find.text('No photos uploaded.'), findsOneWidget);
    expect(find.text('Synthetic'), findsNothing);
    expect(find.text('Operational timings have not been added yet.'), findsNothing);
    expect(find.text('Next'), findsOneWidget);
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.text('Badminton'), findsOneWidget);
    await tester.tap(find.text('Configure Next Activity'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(LegalInformationScreen), findsOneWidget);
  });

  testWidgets('activity review fits small and wide layouts with enlarged text', (tester) async {
    SharedPreferences.setMockInitialValues({
      'activity_questions_display': jsonEncode([
        {'categoryTitle': 'Badminton', 'questionText': 'Total Courts', 'answer': '6'},
      ]),
    });
    const screen = ActivityReviewScreen(activityId: 'venue', categoryTimings: [
      {
        'id': 'a',
        'title': 'Badminton',
        'timing': {
          'Monday': [
            {'open': '09:00 AM', 'close': '07:00 PM'}
          ],
        }
      },
      {'id': 'b', 'title': 'Squash', 'timing': <String, dynamic>{}},
    ]);
    for (final size in [const Size(320, 640), const Size(430, 932), const Size(800, 932)]) {
      await showScreen(tester, screen, size: size, textScale: 1.5);
      expect(find.text('Activity Specific Details'), findsOneWidget);
      expect(find.text('Operational Details'), findsNothing);
      expect(tester.takeException(), isNull);
      await capture(tester, 'activity-review-${size.width.toInt()}-large-text');
    }
  });

  testWidgets('invalid review draft still shows skipped activity', (tester) async {
    SharedPreferences.setMockInitialValues({'activity_questions_display': '{broken'});
    await showScreen(
        tester,
        const ActivityReviewScreen(activityId: 'venue', categoryTimings: [
          {'id': 'a', 'title': 'Badminton', 'timing': <String, dynamic>{}},
        ]));
    expect(find.text('Badminton'), findsOneWidget);
    expect(find.text('No details available.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('activity details Edit opens its form directly and restores answers', (tester) async {
    SharedPreferences.setMockInitialValues({
      'venue_id': 'venue-1',
      'jwt_token': 'test-token',
      'operate_value': jsonEncode([{'id': 'volleyball', 'title': 'Volleyball'}]),
      'activity_questions_display': jsonEncode([{
        'categoryId': 'volleyball', 'categoryTitle': 'Volleyball',
        'questionId': 'description', 'questionText': 'Activity Description',
        'answer': 'Existing volleyball description',
      }, {
        'categoryId': 'badminton', 'categoryTitle': 'Badminton',
        'questionId': 'badminton-description', 'questionText': 'Activity Description',
        'answer': 'Keep badminton description',
      }]),
    });
    final requests = <http.Request>[];
    final client = MockClient((request) async {
      requests.add(request);
      if (request.url.path.endsWith('/categories/active')) {
        return http.Response(jsonEncode({'data': [
          {'id': 'volleyball', 'name': 'Volleyball', 'isActive': true},
          {'id': 'basketball', 'name': 'Basketball', 'isActive': true},
        ]}), 200);
      }
      if (request.url.path.contains('/questions/')) {
        expect(request.url.path, endsWith('/volleyball'));
        return http.Response(jsonEncode({'data': [{
          'id': 'description', 'questionText': 'Activity Description',
          'questionType': 'textarea', 'categoryId': 'volleyball', 'isActive': true,
        }]}), 200);
      }
      if (request.method == 'PATCH') {
        expect(jsonDecode(request.body), {'categoryIds': ['volleyball']});
      }
      return http.Response('{}', 200);
    });
    await showScreen(tester, ActivityReviewScreen(
      activityId: 'venue-1', client: client,
      initialActivityIndex: 1,
      categoryTimings: const [
        {'id': 'badminton', 'title': 'Badminton', 'timing': <String, dynamic>{}},
        {'id': 'volleyball', 'title': 'Volleyball', 'timing': <String, dynamic>{}},
      ],
    ));
    final header = find.ancestor(of: find.text('Activity Specific Details'), matching: find.byType(Row)).first;
    final edit = find.descendant(of: header, matching: find.byType(TextButton));
    await tester.ensureVisible(edit);
    await tester.tap(edit);
    await tester.pumpAndSettle();
    expect(find.byType(ListActivityTypeScreen), findsNothing);
    expect(find.byType(CategoryQuestionsScreen), findsOneWidget);
    await capture(tester, 'activity-edit-configuration');
    expect(tester.widget<TextField>(find.byType(TextField).first).controller!.text, 'Existing volleyball description');
    await tester.enterText(find.byType(TextField).first, 'Updated volleyball description');
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(ActivityReviewScreen), findsOneWidget);
    expect(find.text('Updated volleyball description'), findsOneWidget);
    expect(requests.any((request) => request.url.path.endsWith('/categories/active')), isFalse);
    expect(requests.any((request) => request.method == 'PATCH'), isFalse);
    final prefs = await SharedPreferences.getInstance();
    final savedAnswers = jsonDecode(prefs.getString('activity_questions_display')!) as List;
    expect(savedAnswers.any((answer) => answer['answer'] == 'Keep badminton description'), isTrue);
    await tester.ensureVisible(edit);
    await tester.tap(edit);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, 'Unsaved change');
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.byType(ActivityReviewScreen), findsOneWidget);
    expect(find.text('Updated volleyball description'), findsOneWidget);
    expect(find.text('Unsaved change'), findsNothing);
    await capture(tester, 'activity-edit-review');
    expect(tester.takeException(), isNull);
  });

  testWidgets('review edit links return to the selected activity screens', (tester) async {
    VenuePhotoListViewScreen.returnToReviewBuilder = null;
    addTearDown(() => VenuePhotoListViewScreen.returnToReviewBuilder = null);
    const steps = ['upload1', 'photos1', 'questions1', 'timings1', 'upload2', 'photos2', 'questions2', 'timings2'];
    const review = ActivityReviewScreen(activityId: 'venue', categoryTimings: [
      {'id': 'a', 'title': 'Badminton', 'timing': <String, dynamic>{}},
      {'id': 'b', 'title': 'Squash', 'timing': <String, dynamic>{}},
    ]);
    for (final section in ['Photos']) {
      await showScreen(tester, const Scaffold(body: Text('upload1')));
      final navigator = tester.state<NavigatorState>(find.byType(Navigator));
      for (final step in steps.skip(1)) {
        navigator.push(MaterialPageRoute<void>(builder: (_) => Scaffold(body: Text(step))));
        await tester.pumpAndSettle();
      }
      navigator.push(MaterialPageRoute<void>(builder: (_) => review));
      await tester.pumpAndSettle();
      final header = find.ancestor(of: find.text(section), matching: find.byType(Row)).first;
      final edit = find.descendant(of: header, matching: find.byType(TextButton));
      await tester.ensureVisible(edit);
      await tester.tap(edit);
      await tester.pumpAndSettle();
      final expected = section == 'Photos'
          ? 'photos1'
          : section == 'Activity Specific Details'
              ? 'questions1'
              : 'timings1';
      if (section == 'Photos') {
        expect(find.byType(VenuePhotoUploadScreen), findsOneWidget);
        expect(tester.widget<VenuePhotoUploadScreen>(find.byType(VenuePhotoUploadScreen)).currentCategory['id'], 'a');
      } else {
        expect(find.text(expected), findsOneWidget);
      }
      if (section == 'Photos') {
        final reviewBuilder = VenuePhotoListViewScreen.returnToReviewBuilder;
        expect(reviewBuilder, isNotNull);
        final returnedReview = reviewBuilder!(tester.element(find.byType(VenuePhotoUploadScreen)));
        expect(returnedReview, isA<ActivityReviewScreen>());
        expect((returnedReview as ActivityReviewScreen).initialActivityIndex, 0);
        VenuePhotoListViewScreen.returnToReviewBuilder = null;
      }
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('reference layouts render with empty fields and formatted phone', (tester) async {
    await showScreen(tester, const LoginScreen());
    expect(find.byType(TextFormField), findsNWidgets(2));
    expect(tester.widget<TextFormField>(find.byKey(const Key('login-password'))).initialValue, isEmpty);
    expect(tester.widget<TextField>(find.byType(TextField).last).obscureText, isTrue);
    await capture(tester, 'login-430x932');
    await showScreen(tester, const OTPVerificationScreen());
    expect(find.text('We sent a code to +91-98-7654-4567'), findsOneWidget);
    expect(find.text('Edit Number'), findsOneWidget);
    expect(find.text('2/10'), findsOneWidget);
    expect(find.text('Resend OTP in 60s'), findsOneWidget);
    for (var i = 0; i < 4; i++) {
      expect(tester.getSize(digit(i)), const Size(50, 50));
      expect(tester.widget<TextField>(digit(i)).controller!.text, isEmpty);
    }
    expect(tester.getTopLeft(find.byKey(const Key('otp-submit'))).dy, closeTo(856, 1));
    await capture(tester, 'otp-430x932');
  });

  testWidgets('onboarding logo matches login and stays fixed while forms scroll', (tester) async {
    tester.view.padding = const FakeViewPadding(top: 24, bottom: 16);
    tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 16);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    for (final size in [const Size(320, 740), const Size(360, 740), const Size(430, 932)]) {
      await showScreen(tester, const LoginScreen(), size: size);
      final logo = find.descendant(
          of: find.byType(OnboardingHeader), matching: find.byType(Image));
      final loginRect = tester.getRect(logo);
      for (final screen in <Widget>[
        const MobileNumberScreen(),
        const OTPVerificationScreen(),
        const GetStartedScreen(),
        const TellUsAboutScreen(),
        const VenueScreen(),
        VenuePhotoUploadScreen(currentCategory: const {'id': 'badminton', 'title': 'Badminton'}),
        const VenueTimingScreen(activityId: 'venue'),
        const LegalInformationScreen(),
        ReviewSignAgreement(client: MockClient((_) async => agreementResponse())),
      ]) {
        await showScreen(tester, screen, size: size);
        expect(tester.getRect(logo), loginRect);
        await tester.drag(find.byType(Scrollable).first, const Offset(0, -250));
        await tester.pumpAndSettle();
        expect(tester.getRect(logo), loginRect);
        expect(tester.takeException(), isNull);
      }
    }
  });

  testWidgets('mobile screen matches reference and only enables valid numbers', (tester) async {
    await showScreen(tester, const MobileNumberScreen());
    expect(find.text('IND (+91)'), findsOneWidget);
    expect(find.text('Already have an account? '), findsOneWidget);
    expect(find.text('Back'), findsNothing);
    final button = find.descendant(of: find.byKey(const Key('mobile-submit')), matching: find.byType(TextButton));
    expect(tester.widget<TextButton>(button).onPressed, isNull);
    expect(tester.getTopLeft(find.byKey(const Key('mobile-submit'))).dy, closeTo(856, 1));
    await capture(tester, 'mobile-430x932');
    await tester.enterText(find.byKey(const Key('mobile-number')), 'abc123');
    await tester.pump();
    expect(tester.widget<TextButton>(button).onPressed, isNull);
    await tester.enterText(find.byKey(const Key('mobile-number')), '9876544567');
    await tester.pump();
    expect(tester.widget<TextButton>(button).onPressed, isNotNull);
  });

  testWidgets('mobile OTP request preserves payload, number and destination', (tester) async {
    await showScreen(tester, MobileNumberScreen(client: MockClient((request) async {
      expect(jsonDecode(request.body), {'phone': '9876544567'});
      return http.Response('{}', 200);
    })));
    await tester.enterText(find.byKey(const Key('mobile-number')), '9876544567');
    await tester.pump();
    await tester.tap(find.byKey(const Key('mobile-submit')));
    await tester.pumpAndSettle();
    expect(find.byType(OTPVerificationScreen), findsOneWidget);
    expect(tester.widget<OTPVerificationScreen>(find.byType(OTPVerificationScreen)).mobileNumber, '9876544567');
    expect(find.text('We sent a code to +91-98-7654-4567'), findsOneWidget);
    expect((await SharedPreferences.getInstance()).getString('userMobileNumber'), '9876544567');
  });

  testWidgets('notification preferences scroll without moving save button', (tester) async {
    for (final scale in [1.0, 1.5]) {
      final client = MockClient((request) async => http.Response('{"data":{}}', 200));
      await showScreen(tester, NotificationPreferencesScreen(client: client), size: const Size(320, 568), textScale: scale);
      expect(tester.takeException(), isNull);
      final save = find.text('Save Preferences');
      final savePosition = tester.getTopLeft(save);
      await tester.scrollUntilVisible(find.text('Promotional Messages'), 200, scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(tester.getTopLeft(save), savePosition);
      expect(find.text('Promotional Messages').hitTestable(), findsOneWidget);
      final promoSwitch = find.byType(Switch).last;
      await tester.ensureVisible(promoSwitch);
      await tester.pumpAndSettle();
      await tester.tap(promoSwitch);
      await tester.pumpAndSettle();
      expect(tester.widget<Switch>(promoSwitch).value, isTrue);
    }
  });

  testWidgets('email footer keeps Send Email centered on one line on narrow screens', (tester) async {
    for (final width in [320.0, 360.0, 412.0]) {
      await showScreen(tester, const EmailUsScreen(), size: Size(width, 800));
      final label = find.text('Send Email');
      final button = find.ancestor(of: label, matching: find.byType(ElevatedButton));
      final paragraph = tester.renderObject<RenderParagraph>(label);
      expect(paragraph.getBoxesForSelection(const TextSelection(baseOffset: 0, extentOffset: 10)), hasLength(1));
      expect(tester.getCenter(label).dx, closeTo(tester.getCenter(button).dx, 1));
      expect(tester.getCenter(label).dy, closeTo(tester.getCenter(button).dy, 1));
      expect(tester.getSize(button).height, 58);
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('callback form scrolls to time picker with fixed submit button', (tester) async {
    for (final keyboardHeight in [0.0, 220.0]) {
      await showScreen(tester, const RequestCallbackScreen(), size: const Size(320, 568), textScale: 1.5, keyboardHeight: keyboardHeight);
      expect(tester.takeException(), isNull);
      final submit = find.text('Request Call Back');
      final position = tester.getTopLeft(submit);
      final timeField = find.byWidgetPredicate((widget) => widget is TextField && widget.decoration?.hintText == 'Select time');
      await tester.scrollUntilVisible(timeField, 150, scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(tester.getTopLeft(submit), position);
      expect(timeField.hitTestable(), findsOneWidget);
      await tester.tap(timeField);
      await tester.pumpAndSettle();
      expect(find.text('Select Time'), findsOneWidget);
      expect(find.byType(ListWheelScrollView), findsNWidgets(3));
      await tester.tap(find.byTooltip('Close'));
      await tester.pumpAndSettle();
    }
  });

  testWidgets('mobile top Back opens login from root and unrelated route', (tester) async {
    for (final hasPrevious in [false, true]) {
      await showScreen(tester, hasPrevious ? const Scaffold(body: Text('Previous screen')) : const MobileNumberScreen());
      if (hasPrevious) {
        tester.state<NavigatorState>(find.byType(Navigator).first).push(MaterialPageRoute(builder: (_) => const MobileNumberScreen()));
        await tester.pumpAndSettle();
      }
      expect(find.byTooltip('Back to login'), findsOneWidget);
      await tester.tap(find.byKey(const Key('mobile-back-login')));
      await tester.pumpAndSettle();
      expect(find.byType(LoginScreen), findsOneWidget);
      expect(find.byType(MobileNumberScreen), findsNothing);
      expect(tester.state<NavigatorState>(find.byType(Navigator).first).canPop(), isFalse);
    }
  });

  testWidgets('mobile request prevents repeats and keeps screen on failure', (tester) async {
    var calls = 0;
    final response = Completer<http.Response>();
    await showScreen(tester, MobileNumberScreen(client: MockClient((_) {
      calls++;
      return response.future;
    })));
    await tester.enterText(find.byKey(const Key('mobile-number')), '9876544567');
    await tester.pump();
    await tester.tap(find.byKey(const Key('mobile-submit')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('mobile-submit')));
    expect(calls, 1);
    response.complete(http.Response('{"message":"Please try again"}', 400));
    await tester.pumpAndSettle();
    expect(find.byType(MobileNumberScreen), findsOneWidget);
    expect(find.text('Please try again'), findsOneWidget);
    await showScreen(tester, MobileNumberScreen(client: MockClient((_) async => throw const SocketException('offline'))));
    await tester.enterText(find.byKey(const Key('mobile-number')), '9876544567');
    await tester.pump();
    await tester.tap(find.byKey(const Key('mobile-submit')));
    await tester.pumpAndSettle();
    expect(find.byType(MobileNumberScreen), findsOneWidget);
    expect(find.text('Network error. Please check your connection.'), findsOneWidget);
  });

  testWidgets('mobile login link returns to existing login and support opens form', (tester) async {
    await showScreen(tester, const LoginScreen());
    await tester.tap(find.text('Login using OTP'));
    await tester.pumpAndSettle();
    expect(find.byType(MobileNumberScreen), findsOneWidget);
    await tester.tap(find.text('Login'));
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);
    final routes = _Routes();
    await showScreen(tester, const MobileNumberScreen(), routes: routes);
    await tester.tap(find.byKey(const Key('mobile-support')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Chat with support'));
    final route = routes.pushed.last as PageRouteBuilder;
    expect(route.pageBuilder(tester.element(find.byType(MobileNumberScreen)), const AlwaysStoppedAnimation(1), const AlwaysStoppedAnimation(1)), isA<ContactSupportFormScreen>());
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('support panel toggles, preserves phone and closes outside', (tester) async {
    await showScreen(tester, const MobileNumberScreen());
    await tester.enterText(find.byKey(const Key('mobile-number')), '9801234567');
    await tester.pump();
    await tester.tap(find.byKey(const Key('mobile-support')));
    await tester.pumpAndSettle();
    expect(find.text('Help & Support'), findsOneWidget);
    expect(find.text('Chat with support'), findsOneWidget);
    expect(find.text('Call support'), findsOneWidget);
    expect(find.text('FAQs'), findsOneWidget);
    expect(find.byIcon(Icons.close), findsOneWidget);
    await capture(tester, 'mobile-support-open-430x932');
    await tester.tap(find.byKey(const Key('mobile-support')));
    await tester.pumpAndSettle();
    expect(find.text('Help & Support'), findsNothing);
    expect(tester.widget<TextFormField>(find.byKey(const Key('mobile-number'))).controller!.text, '98-0123-4567');
    await tester.tap(find.byKey(const Key('mobile-support')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Enter your mobile number'));
    await tester.pumpAndSettle();
    expect(find.text('Help & Support'), findsNothing);
    await showScreen(tester, const LoginScreen());
    await tester.tap(find.byKey(const Key('login-support')));
    await tester.pumpAndSettle();
    expect(find.text('Help & Support'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('Help & Support'), findsNothing);
    expect(find.byType(LoginScreen), findsOneWidget);
  });

  testWidgets('FAQ panel fetches public questions and supports retry', (tester) async {
    var calls = 0;
    await showScreen(tester, MobileNumberScreen(client: MockClient((request) async {
      expect(request.url.path, endsWith('/faqs/public'));
      calls++;
      if (calls == 1) return http.Response('{}', 500);
      return http.Response(
          jsonEncode({
            'data': [
              {'question': 'How can I register?', 'answer': 'Enter your mobile number.'},
            ]
          }),
          200);
    })));
    await tester.tap(find.byKey(const Key('mobile-support')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('FAQs'));
    await tester.pumpAndSettle();
    expect(find.text('Retry loading FAQs'), findsOneWidget);
    await tester.tap(find.text('Retry loading FAQs'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('How can I register?'));
    await tester.pumpAndSettle();
    expect(find.text('Enter your mobile number.'), findsOneWidget);
    expect(calls, 2);
  });

  testWidgets('Basketball reference fields save text, numbers, dropdowns and environment', (tester) async {
    Map<String, dynamic>? submitted;
    final client = MockClient((request) async {
      if (request.method == 'POST') {
        submitted = jsonDecode(request.body) as Map<String, dynamic>;
        return http.Response('{}', 200);
      }
      return http.Response(
          jsonEncode({
            'data': [
              {'id': 'placeholder', 'questionText': 'ABCDE', 'questionType': 'select', 'options': ['a', 'b'], 'isRequired': true, 'order': 0},
              {'id': 'description', 'questionText': 'Activity Description', 'questionType': 'textarea', 'isRequired': true, 'order': 1},
              {'id': 'arenas', 'questionText': 'Total Arenas', 'questionType': 'number', 'order': 2},
              {'id': 'courts', 'questionText': 'Total Courts', 'questionType': 'number', 'order': 3},
              {
                'id': 'surface',
                'questionText': 'Pitch Surface',
                'questionType': 'select',
                'options': ['Wooden', 'Synthetic'],
                'order': 4
              },
              {
                'id': 'type',
                'questionText': 'Court Type',
                'questionType': 'select',
                'options': ['Full Court', 'Half Court'],
                'order': 5
              },
              {
                'id': 'environment',
                'questionText': 'Playing Environment',
                'questionType': 'multiselect',
                'options': ['Indoor', 'Outdoor', 'Air Conditioned', 'Covered', 'Floodlights', 'Spectator Seating'],
                'order': 6
              },
            ]
          }),
          200);
    });
    await showScreen(
        tester,
        CategoryQuestionsScreen(
          venueId: 'venue-id',
          currentCategory: const {'id': 'basketball', 'title': 'Basketball'},
          client: client,
        ));
    final scrollable = find.byType(Scrollable).first;
    Finder textField(String hint) => find.byWidgetPredicate((widget) => widget is TextField && widget.decoration?.hintText == hint);
    expect(find.text('Activity Description'), findsOneWidget);
    await tester.enterText(textField('Describe this activity...'), 'A full-size basketball facility.');
    await tester.scrollUntilVisible(textField('Enter total arenas'), 150, scrollable: scrollable);
    await tester.enterText(textField('Enter total arenas'), '2');
    await tester.scrollUntilVisible(textField('Enter total courts'), 150, scrollable: scrollable);
    await tester.enterText(textField('Enter total courts'), '4');
    for (final pair in [
      ['surface', 'Wooden'],
      ['type', 'Full Court']
    ]) {
      final dropdown = find.byKey(ValueKey('question-basketball-${pair[0]}'));
      await tester.scrollUntilVisible(dropdown, 150, scrollable: scrollable);
      await tester.pumpAndSettle();
      await tester.tap(dropdown);
      await tester.pumpAndSettle();
      await tester.tap(find.text(pair[1]).last);
      await tester.pumpAndSettle();
    }
    await tester.scrollUntilVisible(find.text('Indoor'), 150, scrollable: scrollable);
    await tester.tap(find.text('Indoor'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Floodlights'), 150, scrollable: scrollable);
    await tester.tap(find.text('Floodlights'));
    await tester.pumpAndSettle();
    expect(find.text('Playing Environment'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await capture(tester, 'basketball-question-fields');
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    final answers = {for (final answer in submitted!['answers']) answer['questionId']: answer['answer']};
    expect(find.text('ABCDE'), findsNothing);
    expect(answers.containsKey('placeholder'), isFalse);
    expect(answers['description'], 'A full-size basketball facility.');
    expect(answers['arenas'], '2');
    expect(answers['courts'], '4');
    expect(answers['surface'], 'Wooden');
    expect(answers['type'], 'Full Court');
    expect(answers['environment'], ['Indoor', 'Floodlights']);
  });

  testWidgets('Cricket turf pitch type opens and saves with fallback options', (tester) async {
    Map<String, dynamic>? submitted;
    final client = MockClient((request) async {
      if (request.method == 'POST') {
        submitted = jsonDecode(request.body) as Map<String, dynamic>;
        return http.Response('{}', 200);
      }
      return http.Response(
          jsonEncode({
            'data': [
              {'id': 'description', 'questionText': 'Activity Description', 'questionType': 'textarea', 'isRequired': true, 'order': 1},
              {'id': 'turfs', 'questionText': 'Total Turfs', 'questionType': 'number', 'order': 2},
              {'id': 'pitch-type', 'questionText': 'Pitch Type', 'questionType': 'dropdown', 'options': [], 'order': 3},
              {'id': 'environment', 'questionText': 'Playing Environment', 'questionType': 'multi_select', 'options': 'Indoor, Outdoor, Covered', 'order': 4},
            ]
          }),
          200);
    });

    await showScreen(
        tester,
        CategoryQuestionsScreen(
          venueId: 'venue-id',
          currentCategory: const {'id': 'cricket', 'title': 'Cricket Turf'},
          client: client,
        ));
    final scrollable = find.byType(Scrollable).first;
    Finder textField(String hint) => find.byWidgetPredicate((widget) => widget is TextField && widget.decoration?.hintText == hint);

    await tester.enterText(textField('Describe this activity...'), 'This is cricket turf');
    await tester.scrollUntilVisible(textField('Enter total turfs'), 150, scrollable: scrollable);
    await tester.enterText(textField('Enter total turfs'), '6');
    final dropdown = find.byKey(const ValueKey('question-cricket-pitch-type'));
    await tester.scrollUntilVisible(dropdown, 150, scrollable: scrollable);
    await tester.pumpAndSettle();
    await tester.tap(dropdown);
    await tester.pumpAndSettle();
    expect(find.text('Turf'), findsWidgets);
    await tester.tap(find.text('Turf').last);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Outdoor'), 150, scrollable: scrollable);
    await tester.tap(find.text('Outdoor'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();

    final answers = {for (final answer in submitted!['answers']) answer['questionId']: answer['answer']};
    expect(answers['description'], 'This is cricket turf');
    expect(answers['turfs'], '6');
    expect(answers['pitch-type'], 'Turf');
    expect(answers['environment'], ['Outdoor']);
  });

  testWidgets('activity questions use the shared reference layout and hide equipment and sub-step', (tester) async {
    Map<String, dynamic>? submitted;
    final routes = _Routes();
    final client = MockClient((request) async {
      if (request.method == 'GET') {
        return http.Response(
            jsonEncode({
              'data': [
                {'id': 'description', 'questionText': 'Activity Description', 'questionType': 'textarea', 'isRequired': true},
                {'id': 'surface', 'questionText': 'Court Surface', 'questionType': 'select', 'isRequired': true, 'options': []},
                {
                  'id': 'court-type',
                  'questionText': 'Court Type',
                  'questionType': 'select',
                  'isRequired': false,
                  'options': ['Standard', 'Premium']
                },
                {
                  'id': 'equipment',
                  'questionText': 'Equipment Available',
                  'questionType': 'multiselect',
                  'isRequired': false,
                  'options': ['Balls', 'Rackets']
                },
              ]
            }),
            200);
      }
      submitted = jsonDecode(request.body) as Map<String, dynamic>;
      return http.Response('{}', 200);
    });
    await showScreen(
        tester,
        CategoryQuestionsScreen(
          venueId: 'venue-id',
          currentCategory: const {'id': 'squash', 'title': 'Squash'},
          categoryIndex: 2,
          totalCategories: 3,
          client: client,
        ),
        routes: routes);
    expect(find.text('Court Surface'), findsNothing);
    expect(find.byType(DropdownButton<String>), findsOneWidget);
    expect(find.text('8/10'), findsOneWidget);
    expect(find.text('Squash (Court booking)'), findsOneWidget);
    expect(find.text('Equipment Available'), findsNothing);
    expect(find.text('Configuring Activity 2 of 3 \u2014 Step 3/4'), findsNothing);
    await capture(tester, 'activity-questions-step3-430x932');
    await tester.enterText(find.byType(TextFormField), 'A spacious squash court.');
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(submitted, isNotNull);
    final answers = submitted!['answers'] as List<dynamic>;
    expect(answers.any((item) => item['questionId'] == 'surface'), isFalse);
    expect(answers.any((item) => item['questionId'] == 'equipment'), isFalse);
    expect(answers.any((item) => item['questionId'] == 'description'), isTrue);
  });

  testWidgets('activity sub-step labels include single and multiple activities', (tester) async {
    for (var step = 1; step <= 4; step++) {
      await showScreen(tester, Scaffold(body: getActivityStepLabel(1, 1, step)));
      expect(find.text('Configuring Activity 1 of 1 \u2014 Step $step/4'), findsOneWidget);
    }
  });

  testWidgets('small, wide, keyboard and enlarged-text layouts do not overflow', (tester) async {
    for (final size in [
      const Size(237, 512),
      const Size(320, 568),
      const Size(800, 1000),
    ]) {
      for (final screen in [
        const LoginScreen(),
        const OTPVerificationScreen(),
        const MobileNumberScreen(),
      ]) {
        await showScreen(tester, screen, size: size);
        expect(tester.takeException(), isNull);
        await capture(
            tester,
            '${screen is LoginScreen ? 'login' : screen is MobileNumberScreen ? 'mobile' : 'otp'}-${size.width.toInt()}x${size.height.toInt()}');
      }
    }
    for (final screen in [const LoginScreen(), const OTPVerificationScreen(), const MobileNumberScreen()]) {
      await showScreen(tester, screen, size: const Size(320, 568), textScale: 1.5, keyboardHeight: 240);
      expect(tester.takeException(), isNull);
      await tester.ensureVisible(screen is LoginScreen
          ? find.byKey(const Key('login-password'))
          : screen is MobileNumberScreen
              ? find.byKey(const Key('mobile-number'))
              : digit(3));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await capture(
          tester,
          '${screen is LoginScreen ? 'login' : screen is MobileNumberScreen ? 'mobile' : 'otp'}-keyboard-large-text');
    }
  });

  testWidgets('OTP accepts digits, advances, pastes and deletes backwards', (tester) async {
    await showScreen(tester, OTPVerificationScreen(client: MockClient((_) async =>
      http.Response('{"message":"Invalid code"}', 400))));
    await tester.enterText(digit(0), 'a1');
    await tester.pump();
    expect(tester.widget<TextField>(digit(0)).controller!.text, '1');
    expect(tester.widget<TextField>(digit(1)).focusNode!.hasFocus, isTrue);
    await tester.sendKeyEvent(LogicalKeyboardKey.backspace);
    await tester.pump();
    expect(tester.widget<TextField>(digit(0)).controller!.text, isEmpty);
    expect(tester.widget<TextField>(digit(0)).focusNode!.hasFocus, isTrue);
    await tester.enterText(digit(2), '0512');
    await tester.pumpAndSettle();
    expect(List.generate(4, (i) => tester.widget<TextField>(digit(i)).controller!.text), ['0', '5', '1', '2']);
    await tester.enterText(digit(3), '');
    await tester.pump();
    expect(tester.widget<TextField>(digit(2)).focusNode!.hasFocus, isTrue);
  });

  testWidgets('OTP resend countdown sends current phone and resets code', (tester) async {
    var calls = 0;
    await showScreen(tester, OTPVerificationScreen(client: MockClient((request) async {
      if (request.url.path.endsWith('/verify-otp')) {
        return http.Response('{"message":"Invalid code"}', 400);
      }
      calls++;
      expect(request.url.path, endsWith('/resend-otp'));
      expect(jsonDecode(request.body), {'phone': '9876544567'});
      return http.Response('{}', 200);
    })));
    expect(find.byKey(const Key('otp-resend')), findsNothing);
    await tester.enterText(digit(0), '1234');
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 59));
    expect(find.byKey(const Key('otp-resend')), findsNothing);
    await tester.pump(const Duration(seconds: 1));
    await tester.tap(find.byKey(const Key('otp-resend')));  
    await tester.pumpAndSettle();
    expect(calls, 1);
    expect(find.text('Resend OTP in 60s'), findsOneWidget);
    for (var i = 0; i < 4; i++) {
      expect(tester.widget<TextField>(digit(i)).controller!.text, isEmpty);
    }
  });

  testWidgets('staff OTP login opens the team dashboard with assigned permissions', (tester) async {
    String? intent;
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/verify-otp')) {
        intent = request.url.queryParameters['intent'];
        return http.Response(jsonEncode({'data': {
          'jwt_token': 'staff-token', 'userType': 'team_member',
          'member': {'id': 'staff-1', 'role': 'manager'},
          'permissions': {'bookingManagement': true, 'pricingControl': false},
        }}), 200);
      }
      return http.Response(jsonEncode({'data': []}), 200);
    });
    await showScreen(tester, OTPVerificationScreen(client: client));
    await tester.enterText(digit(0), '1234');
    await tester.tap(find.byKey(const Key('otp-submit')));
    await tester.pumpAndSettle();
    expect(find.byType(ManagerHomeScreen), findsOneWidget);
    expect(intent, 'login');
    expect(find.byType(HomeScreen), findsNothing);
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('jwt_token'), 'staff-token');
    expect(preferences.getString('user_type'), 'team_member');
    expect(jsonDecode(preferences.getString('permissions')!), {'bookingManagement': true, 'pricingControl': false});
    expect(tester.takeException(), isNull);
  });

  testWidgets('venue commission uses city and state and shows the admin 5 percent rate', (tester) async {
    SharedPreferences.setMockInitialValues({
      'venue_details': jsonEncode({'venue_city': 'Mumbai', 'venue_state': 'Maharashtra'}),
    });
    final requests = <http.Request>[];
    await showScreen(tester, VenueScreen(client: MockClient((request) async {
      requests.add(request);
      return http.Response(jsonEncode({'data': {'commissionPercentage': 5}}), 200);
    })));
    expect(requests.single.url.path, endsWith('/commissions/city/Mumbai'));
    expect(requests.single.url.queryParameters['state'], 'Maharashtra');
    await tester.scrollUntilVisible(find.text("Activ's Commission Structure"), 300, scrollable: find.descendant(of: find.byType(ListView).first, matching: find.byType(Scrollable)).first);
    expect(find.text('5%'), findsOneWidget);
    expect(find.text('10%'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('venue commission failures show retry instead of a static rate', (tester) async {
    SharedPreferences.setMockInitialValues({
      'venue_details': jsonEncode({'venue_city': 'Mumbai', 'venue_state': 'Maharashtra'}),
    });
    var calls = 0;
    await showScreen(tester, VenueScreen(client: MockClient((request) async {
      calls++;
      return calls == 1 ? http.Response('{}', 503)
          : http.Response(jsonEncode({'data': {'commissionPercentage': 5}}), 200);
    })));
    await tester.scrollUntilVisible(find.text('Unable to load the commission rate.'), 300, scrollable: find.descendant(of: find.byType(ListView).first, matching: find.byType(Scrollable)).first);
    expect(find.text('10%'), findsNothing);
    expect(find.text('Unable to load the commission rate.'), findsOneWidget);
    await tester.ensureVisible(find.text('Unable to load the commission rate.'));
    await tester.tap(find.text('Unable to load the commission rate.'));
    await tester.pumpAndSettle();
    expect(find.text('5%'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('venue commission ignores responses for an old state', (tester) async {
    SharedPreferences.setMockInitialValues({
      'venue_details': jsonEncode({'venue_city': 'Mumbai', 'venue_state': 'Maharashtra'}),
    });
    final stale = Completer<http.Response>();
    final requests = <http.Request>[];
    await tester.pumpWidget(MaterialApp(home: VenueScreen(client: MockClient((request) {
      requests.add(request);
      return requests.length == 1 ? stale.future
          : Future.value(http.Response(jsonEncode({'data': {'commissionPercentage': 5.25}}), 200));
    }))));
    await tester.pump();
    await tester.pump();
    final stateField = find.byWidgetPredicate((widget) => widget is TextField && widget.decoration?.hintText == 'Select State');
    await tester.scrollUntilVisible(stateField, 300, scrollable: find.descendant(of: find.byType(ListView).first, matching: find.byType(Scrollable)).first);
    tester.widget<TextField>(stateField).controller!.text = 'Gujarat';
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pump();
    expect(requests.last.url.queryParameters['state'], 'Gujarat');
    await tester.scrollUntilVisible(find.text("Activ's Commission Structure"), 100, scrollable: find.descendant(of: find.byType(ListView).first, matching: find.byType(Scrollable)).first);
    expect(find.text('5.25%'), findsOneWidget);
    stale.complete(http.Response(jsonEncode({'data': {'commissionPercentage': 10}}), 200));
    await tester.pumpAndSettle();
    expect(find.text('5.25%'), findsOneWidget);
    expect(find.text('10%'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('venue Back from root opens profile and saves partial draft', (tester) async {
    await showScreen(tester, const VenueScreen());
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.first, 'My venue');
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.byType(TellUsAboutScreen), findsOneWidget);
    expect(find.byType(VenueScreen), findsNothing);
    final prefs = await SharedPreferences.getInstance();
    expect(jsonDecode(prefs.getString('venue_details')!)['venue_name'], 'My venue');
  });

  testWidgets('venue system Back from root opens profile', (tester) async {
    await showScreen(tester, const VenueScreen());
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(TellUsAboutScreen), findsOneWidget);
  });

  testWidgets('venue Back returns to existing previous route', (tester) async {
    await showScreen(tester, const TellUsAboutScreen());
    final navigator = tester.state<NavigatorState>(find.byType(Navigator).first);
    navigator.push(MaterialPageRoute(builder: (_) => const VenueScreen()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.byType(TellUsAboutScreen), findsOneWidget);
    expect(navigator.canPop(), isFalse);
  });

  testWidgets('OTP Edit Number returns to number entry', (tester) async {
    await showScreen(tester, const OTPVerificationScreen());
    await tester.tap(find.byKey(const Key('otp-edit-number')));
    await tester.pumpAndSettle();
    expect(find.byType(MobileNumberScreen), findsOneWidget);
    expect(find.byType(OTPVerificationScreen), findsNothing);
  });

  testWidgets('incomplete OTP does not call verification API', (tester) async {
    var calls = 0;
    await showScreen(tester, OTPVerificationScreen(client: MockClient((_) async {
      calls++;
      return http.Response('{}', 400);
    })));
    await tester.enterText(digit(0), '123');
    await tester.pumpAndSettle();
    expect(calls, 0);
    await tester.tap(find.byKey(const Key('otp-submit')));
    await tester.pump();
    expect(calls, 0);
    expect(find.byType(SnackBar), findsOneWidget);
  });

  testWidgets('OTP errors preserve screen and requests cannot repeat', (tester) async {
    var calls = 0;
    http.Request? submittedRequest;
    final response = Completer<http.Response>();
    await showScreen(tester, OTPVerificationScreen(client: MockClient((request) {
      calls++;
      submittedRequest = request;
      return response.future;
    })));
    await tester.enterText(digit(0), '1234');
    await tester.tap(find.byKey(const Key('otp-submit')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('otp-submit')));
    expect(calls, 1);
    expect(jsonDecode(submittedRequest!.body), {'phone': '9876544567', 'otp': '1234'});
    response.complete(http.Response('{"message":"Invalid code"}', 400));
    await tester.pumpAndSettle();
    expect(find.text('Invalid code'), findsOneWidget);
    expect(find.byType(OTPVerificationScreen), findsOneWidget);
    expect(find.text('Verify'), findsOneWidget);
  });

  testWidgets('network errors do not pop login or verification', (tester) async {
    final client = MockClient((_) async => throw const SocketException('offline'));
    await showScreen(tester, LoginScreen(client: client));
    await fillLogin(tester);
    await tester.tap(find.byKey(const Key('login-submit')));
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.text('Network error. Please check your connection.'), findsOneWidget);
    await showScreen(tester, OTPVerificationScreen(client: client));
    await tester.enterText(digit(0), '1234');
    await tester.tap(find.byKey(const Key('otp-submit')));
    await tester.pumpAndSettle();
    expect(find.byType(OTPVerificationScreen), findsOneWidget);
    expect(find.text('Network error. Please check your connection.'), findsOneWidget);
  });

  for (final pasted in [false, true]) {
    testWidgets('complete ${pasted ? "pasted" : "typed"} OTP verifies once from the button', (tester) async {
      var calls = 0;
      http.Request? submittedRequest;
      await showScreen(
          tester,
          OTPVerificationScreen(
              client: MockClient((request) async {
                calls++;
                submittedRequest = request;
                return http.Response(
                  jsonEncode({
                    'data': {
                      'accessToken': 'test-token',
                      'isProfileComplete': false,
                      'partner': {'isActive': false},
                    }
                  }),
                  200);
              })));
      if (pasted) {
        await tester.enterText(digit(0), '1234');
      } else {
        for (var index = 0; index < 4; index++) {
          expect(calls, 0);
          await tester.enterText(digit(index), '${index + 1}');
        }
      }
      await tester.pump();
      expect(calls, 0);
      await tester.tap(find.byKey(const Key('otp-submit')));
      await tester.pumpAndSettle();
      expect(calls, 1);
      expect(jsonDecode(submittedRequest!.body), {'phone': '9876544567', 'otp': '1234'});
      expect(find.byType(TellUsAboutScreen), findsOneWidget);
      expect(find.text('3/10'), findsOneWidget);
      expect(tester.widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator)).value, closeTo(3 / 10, 0.0001));
      expect((await SharedPreferences.getInstance()).getString('jwt_token'), 'test-token');
  });
  }

  for (final creatingAccount in [true, false]) {
    testWidgets(creatingAccount
        ? 'Create Account restarts at personal details after OTP for a saved profile'
        : 'Login using OTP restores personal details for an ordinary draft', (tester) async {
      SharedPreferences.setMockInitialValues({
        'owner_full_name': 'Virat Kohli',
        'owner_email': 'virat@example.com',
        'is_profile_complete': 'true',
        'venue_details': jsonEncode({'venue_name': 'Spartna Club'}),
      });
      final requests = <http.Request>[];
      final client = MockClient((request) async {
        requests.add(request);
        if (request.url.path.endsWith('/request-otp')) {
          return http.Response('{}', 200);
        }
        if (request.url.path.endsWith('/verify-otp')) {
          return http.Response(jsonEncode({'data': {
            'accessToken': 'test-token',
            'isProfileComplete': true,
            'partner': {'isActive': false},
          }}), 200);
        }
        return http.Response(jsonEncode({'data': {
          'total': 1, 'items': [{'id': 'venue-1', 'name': 'Spartna Club', 'status': 'draft'}],
        }}), 200);
      });
      await showScreen(tester, LoginScreen(client: client));
      final link = find.text(creatingAccount ? 'Create Account' : 'Login using OTP');
      await tester.ensureVisible(link);
      await tester.tap(link);
      await tester.pumpAndSettle();
      expect(tester.widget<MobileNumberScreen>(find.byType(MobileNumberScreen)).isCreatingAccount, creatingAccount);
      await tester.enterText(find.byKey(const Key('mobile-number')), '9876544567');
      await tester.pump();
      await tester.tap(find.byKey(const Key('mobile-submit')));
      await tester.pumpAndSettle();
      expect(tester.widget<OTPVerificationScreen>(find.byType(OTPVerificationScreen)).isCreatingAccount, creatingAccount);
      await tester.enterText(digit(0), '1234');
      await tester.tap(find.byKey(const Key('otp-submit')));
      await tester.pumpAndSettle();
      expect(find.byType(TellUsAboutScreen), findsOneWidget);
      expect(find.byType(VenueScreen), findsNothing);
      expect(find.text('3/10'), findsOneWidget);
      expect(find.text('Virat'), findsOneWidget);
      expect(requests.where((request) => request.method == 'GET'), hasLength(1));
      expect((await SharedPreferences.getInstance()).getString('venue_details'), contains('Spartna Club'));
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('OTP resumes requested corrections with the admin reason and saved venue', (tester) async {
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/verify-otp')) {
        return http.Response(jsonEncode({'data': {
          'accessToken': 'test-token', 'isProfileComplete': true,
          'partner': {'isActive': false},
        }}), 200);
      }
      return http.Response(jsonEncode({'data': {'total': 1, 'items': [{
        'id': 'existing-venue', 'name': 'Existing Arena', 'status': 'draft',
        'changesRequested': true, 'rejectionReason': 'Upload clearer venue photos',
      }]}}), 200);
    });
    await showScreen(tester, OTPVerificationScreen(client: client));
    await tester.enterText(digit(0), '1234');
    await tester.tap(find.byKey(const Key('otp-submit')));
    await tester.pumpAndSettle();
    expect(find.byType(VenueScreen), findsOneWidget);
    expect(tester.widget<VenueScreen>(find.byType(VenueScreen)).changeReason, 'Upload clearer venue photos');
    expect(find.textContaining('Changes requested by admin:'), findsOneWidget);
    expect((await SharedPreferences.getInstance()).getString('venue_id'), 'existing-venue');
    expect(find.text('Existing Arena'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Create Account intent survives Edit Number from a root OTP screen', (tester) async {
    await showScreen(tester, const OTPVerificationScreen(isCreatingAccount: true));
    await tester.tap(find.byKey(const Key('otp-edit-number')));
    await tester.pumpAndSettle();
    expect(tester.widget<MobileNumberScreen>(find.byType(MobileNumberScreen)).isCreatingAccount, isTrue);
  });

  testWidgets('login validates and sends existing payload once', (tester) async {
    var calls = 0;
    final response = Completer<http.Response>();
    await showScreen(tester, LoginScreen(client: MockClient((request) {
      calls++;
      expect(jsonDecode(request.body), {'email': 'partner@example.com', 'password': 'secret123'});
      return response.future;
    })));
    await tester.tap(find.byKey(const Key('login-submit')));
    await tester.pump();
    expect(calls, 0);
    await fillLogin(tester);
    await tester.tap(find.byKey(const Key('login-submit')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('login-submit')));
    expect(calls, 1);
    response.complete(http.Response('{"message":"Wrong password"}', 401));
    await tester.pumpAndSettle();
    expect(find.text('Wrong password'), findsOneWidget);
    expect(find.byType(LoginScreen), findsOneWidget);
  });

  testWidgets('login navigation links keep their destinations', (tester) async {
    for (final entry in {
      'Login using OTP': MobileNumberScreen,
      'Create Account': MobileNumberScreen,
      'Forgot Password?': ForgotPasswordScreen,
    }.entries) {
      final routes = _Routes();
      await showScreen(tester, const LoginScreen(), routes: routes);
      await tester.tap(find.text(entry.key));
      final route = routes.pushed.last as PageRouteBuilder;
      final destination = route.pageBuilder(tester.element(find.byType(LoginScreen)), const AlwaysStoppedAnimation(1), const AlwaysStoppedAnimation(1));
      expect(destination.runtimeType, entry.value);
      await tester.pumpWidget(const SizedBox());
    }
    final routes = _Routes();
    await showScreen(tester, const LoginScreen(), routes: routes);
    await tester.tap(find.byKey(const Key('login-support')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Chat with support'));
    final route = routes.pushed.last as PageRouteBuilder;
    expect(route.pageBuilder(tester.element(find.byType(LoginScreen)), const AlwaysStoppedAnimation(1), const AlwaysStoppedAnimation(1)), isA<ContactSupportFormScreen>());
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('legal links fetch and open their matching dialogs', (tester) async {
    await showScreen(
        tester,
        LoginScreen(
            client: MockClient((_) async => http.Response(
                jsonEncode({
                  'data': [
                    {'type': 'terms_and_conditions', 'title': 'Terms & Conditions', 'content': 'Test terms content'},
                    {'type': 'privacy_policy', 'title': 'Privacy Policy', 'content': 'Test privacy content'},
                  ]
                }),
                200))));
    final footer = tester.widget<Text>(find.byWidgetPredicate((widget) => widget is Text && widget.textSpan != null && widget.textSpan!.toPlainText().startsWith('By clicking on Login')));
    final spans = (footer.textSpan! as TextSpan).children!;
    for (final index in [1, 3]) {
      final recognizer = (spans[index] as TextSpan).recognizer;
      (recognizer as dynamic).onTap();
      await tester.pumpAndSettle();
      expect(find.text(index == 1 ? 'Test terms content' : 'Test privacy content'), findsOneWidget);
      await tester.tap(find.byIcon(Icons.close));
      await tester.pumpAndSettle();
    }
  });
}
