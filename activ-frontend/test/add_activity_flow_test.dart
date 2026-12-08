import 'dart:convert';
import 'dart:async';

import 'package:activ_app/Screens/Home/Activities/AddActivities/AddActivityAmenitiesScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddListActivityTypeScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddVenuePhotoUploadScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddActivitySubmissionResultScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddActivitySubmitReviewScreen.dart';
import 'package:activ_app/Screens/Home/Activities/VenueActivityListScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddSelectedVenueFormScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddVenuePhotoListViewScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddVenueTimingScreen.dart';
import 'package:activ_app/Screens/Home/Activities/AddActivities/AddActivityConfigureScreen.dart';
import 'package:activ_app/Screens/ListActivityTypeScreen.dart';
import 'package:activ_app/api_calling/activity_setup_api.dart';
import 'package:activ_app/api_calling/api_constant.dart';
import 'package:activ_app/Utills/activity_flow_checkpoint.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUpAll(() async {
    await (FontLoader('Satoshi')
          ..addFont(rootBundle.load('fonts/Satoshi-Medium.otf')))
        .load();
  });
  setUp(() {
    SharedPreferences.setMockInitialValues({
      'jwt_token': 'session',
      'venue_id': 'venue',
      'operate_value': jsonEncode({'id': 'swimming', 'title': 'Swimming'})
    });
    BASE_URL = 'https://backend.test/api/v1';
  });
  http.Response response(Object? data, [int status = 200]) =>
      http.Response(jsonEncode({'data': data}), status);

  for (final onboarding in [false, true]) {
    testWidgets(
        'cue sports are indoor in ${onboarding ? 'onboarding' : 'Add Activity'}',
        (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(430, 1000);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final client = MockClient((request) async {
        if (request.url.path.endsWith('/categories/active')) {
          return response([
            {'id': 'pool-table', 'name': 'Pool Table', 'description': 'Pool table bookings'},
            {'id': 'swimming', 'name': 'Swimming', 'description': 'Swimming pool bookings'},
            {'id': 'snooker', 'name': 'Snooker', 'description': 'Snooker bookings'},
          ]);
        }
        if (request.url.path.endsWith('/my-approved-venues')) {
          return response([{'id': 'venue', 'name': 'Arena', 'services': []}]);
        }
        throw StateError('Unexpected request ${request.url}');
      });
      await tester.pumpWidget(MaterialApp(
        home: onboarding
            ? ListActivityTypeScreen(client: client)
            : AddListActivityTypeScreen(client: client),
      ));
      await tester.pumpAndSettle();
      final filters = find.byWidgetPredicate(
          (widget) => widget is ListView && widget.scrollDirection == Axis.horizontal);
      await tester.drag(filters, const Offset(-500, 0));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Water Sports'));
      await tester.pumpAndSettle();
      expect(find.text('Swimming'), findsOneWidget);
      expect(find.text('Pool Table'), findsNothing);
      expect(find.text('Snooker'), findsNothing);

      await tester.drag(filters, const Offset(500, 0));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Indoor Sports'));
      await tester.pumpAndSettle();
      expect(find.text('Pool Table'), findsOneWidget);
      expect(find.text('Snooker'), findsOneWidget);
      expect(find.text('Swimming'), findsNothing);
      final billiardsIcons = find.byWidgetPredicate((widget) =>
          widget is Image && widget.image is AssetImage &&
          (widget.image as AssetImage).assetName == 'assets/activities/billiards.png');
      expect(billiardsIcons, findsNWidgets(2));
    });
  }

  testWidgets('timing prices and capacity accept digits only', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(430, 1400);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.pumpWidget(const MaterialApp(
      home: AddVenueTimingScreen(activityId: 'activity', initialTiming: {
        'Monday': [
          {'open': '09:00 AM', 'close': '06:00 PM', 'capacity': '20',
            'price': '500', 'discountedPrice': '350'}
        ],
      }),
    ));
    await tester.pumpAndSettle();
    for (final key in ['capacity', 'price', 'discountedPrice']) {
      final field = find.byKey(ValueKey('slot-Mon-$key-0'));
      await tester.ensureVisible(field);
      await tester.enterText(field, 'a50.0-6,4 b');
      await tester.pump();
      expect(tester.widget<EditableText>(find.descendant(
              of: field, matching: find.byType(EditableText))).controller.text,
          '50064');
      await tester.enterText(field, '250');
      await tester.pump();
      final dynamic state = tester.state(find.byType(AddVenueTimingScreen));
      expect(state.timings['Mon'].timeSlots.first[key], '250');
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'each new-activity time slot has independent pricing and capacity',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(430, 2400);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.pumpWidget(const MaterialApp(
      home: AddVenueTimingScreen(activityId: 'activity', initialTiming: {
        'Monday': [
          {
            'open': '07:00 AM',
            'close': '10:00 AM',
            'capacity': '4',
            'price': '500',
            'discountedPrice': '350'
          },
          {
            'open': '11:00 AM',
            'close': '02:00 PM',
            'capacity': '6',
            'price': '400',
            'discountedPrice': '300'
          }
        ],
      }),
    ));
    await tester.pumpAndSettle();

    for (final index in [0, 1]) {
      for (final key in ['capacity', 'price', 'discountedPrice']) {
        expect(find.byKey(ValueKey('slot-Mon-$key-$index')), findsOneWidget);
      }
    }

    final secondPrice = find.byKey(const ValueKey('slot-Mon-price-1'));
    await tester.ensureVisible(secondPrice);
    await tester.enterText(secondPrice, '450');
    await tester.pump();

    final dynamic state = tester.state(find.byType(AddVenueTimingScreen));
    expect(state.timings['Mon'].timeSlots[0]['price'], '500');
    expect(state.timings['Mon'].timeSlots[1]['price'], '450');

    final deleteSecond = find.byKey(const ValueKey('delete-slot-Mon-1'));
    await tester.ensureVisible(deleteSecond);
    await tester.tap(deleteSecond);
    await tester.pump();
    expect(state.timings['Mon'].timeSlots, hasLength(1));
    expect(find.text('⚠ Alert!'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  for (final back in ['button', 'system', 'root']) {
    testWidgets('add another activity returns to management using $back back',
        (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(430, 1000);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final client = MockClient((request) async {
        expect(request.method, 'GET');
        if (request.url.path.endsWith('/categories/active')) {
          return response([
            {'id': 'basketball', 'name': 'Basketball'}
          ]);
        }
        if (request.url.path.endsWith('/my-approved-venues')) {
          return response([
            {'id': 'venue', 'name': 'Arena', 'services': []}
          ]);
        }
        return response({
          'id': 'activity',
          'name': 'Padell',
          'status': 'pending',
          'imageUrls': []
        });
      });
      await tester.pumpWidget(MaterialApp(
          home: back == 'root'
              ? AddListActivityTypeScreen(client: client)
              : AddActivitySubmissionResultScreen(
                  activityId: 'activity', client: client)));
      await tester.pumpAndSettle();
      if (back != 'root') {
        await tester.tap(find.text('Add Another Activity'));
        await tester.pumpAndSettle();
      }
      expect(find.byType(AddListActivityTypeScreen), findsOneWidget);
      if (back == 'system') {
        await tester.binding.handlePopRoute();
      } else {
        await tester.tap(find.text('Back'));
      }
      await tester.pumpAndSettle();
      expect(find.byType(VenueActivityListScreen), findsOneWidget);
      expect(find.byType(AddListActivityTypeScreen), findsNothing);
      expect(find.byType(AddActivitySubmissionResultScreen), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  for (final fail in [false, true]) {
    testWidgets(
        'discard draft ${fail ? 'keeps the draft on failure' : 'removes it and refreshes activities'}',
        (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(430, 1000);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('activity_draft_resume_activity', '{}');
      var deletes = 0;
      var listLoads = 0;
      final deletion = Completer<http.Response>();
      final client = MockClient((request) async {
        if (request.method == 'DELETE') {
          expect(request.url.path,
              '/api/v1/venues/activities/activity/management');
          expect(request.headers['Authorization'], 'Bearer session');
          deletes++;
          return deletion.future;
        }
        if (request.url.path.endsWith('/my-approved-venues')) {
          listLoads++;
          return response([]);
        }
        expect(request.url.path, '/api/v1/venues/activities/activity');
        return response({'id': 'activity', 'name': 'Padell', 'imageUrls': []});
      });
      await tester.pumpWidget(MaterialApp(
          home: AddActivitySubmissionResultScreen(
              activityId: 'activity',
              savedAsDraft: true,
              activityName: 'Padell',
              client: client)));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Discard Draft'));
      final point = tester.getCenter(find.text('Discard Draft'));
      await tester.tapAt(point);
      await tester.tapAt(point);
      await tester.pump();
      expect(deletes, 1);
      expect(listLoads, 0);
      expect(find.text('Discarding...'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      deletion.complete(
          fail ? response({'message': 'Unavailable'}, 503) : response(null));
      await tester.pumpAndSettle();
      if (fail) {
        expect(find.byType(AddActivitySubmissionResultScreen), findsOneWidget);
        expect(find.text('Unable to discard this draft. Please retry.'),
            findsOneWidget);
        expect(prefs.containsKey('activity_draft_resume_activity'), isTrue);
        expect(listLoads, 0);
      } else {
        expect(find.byType(VenueActivityListScreen), findsOneWidget);
        expect(find.text('Padell'), findsNothing);
        expect(prefs.containsKey('activity_draft_resume_activity'), isFalse);
        expect(listLoads, 1);
      }
      expect(tester.takeException(), isNull);
    });
  }

  for (final reopened in [false, true]) {
    testWidgets(
        '${reopened ? 'reopened' : 'just saved'} draft continues the same activity with its saved timing',
        (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(430, 1000);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      final timing = {
        'Monday': [
          {'open': '09:00 AM', 'close': '06:00 PM', 'price': '500'}
        ]
      };
      final client = MockClient((request) async {
        expect(request.method, 'GET');
        expect(request.url.path, '/api/v1/venues/activities/saved-activity');
        return response(
            {'id': 'saved-activity', 'name': 'Padell', 'imageUrls': []});
      });
      if (reopened) {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString(
            'activity_draft_resume_saved-activity', jsonEncode(timing));
      }
      await tester.pumpWidget(MaterialApp(
          home: reopened
              ? AddActivitySubmissionResultScreen(
                  activityId: 'saved-activity',
                  activityName: 'Padell',
                  savedAsDraft: true,
                  client: client)
              : AddActivitySubmitReviewScreen(
                  activityId: 'saved-activity',
                  activityName: 'Padell',
                  timing: timing,
                  client: client)));
      await tester.pumpAndSettle();
      if (!reopened) {
        await tester.tap(find.text('Save as Draft'));
        await tester.pumpAndSettle();
        expect(find.text('Activity Saved as Draft'), findsOneWidget);
      }
      await tester.ensureVisible(find.text('Continue Editing'));
      await tester.tap(find.text('Continue Editing'));
      await tester.pumpAndSettle();
      final editor = tester.widget<AddActivityConfigureScreen>(
          find.byType(AddActivityConfigureScreen));
      expect(editor.activityId, 'saved-activity');
      expect(editor.timing, timing);
      expect(find.text('Please review activity details and proceed'), findsOneWidget);
      expect(find.byType(AddActivitySubmissionResultScreen), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('continued draft restores Back navigation through steps 6 to 1',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(430, 1200);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final timing = {
      'Monday': [
        {'open': '09:00 AM', 'close': '06:00 PM', 'price': '500'}
      ]
    };
    await ActivityFlowCheckpoint.save(
      activityId: 'saved-activity',
      step: 'configure',
      data: {
        'venueId': 'venue',
        'categoryId': 'swimming',
        'activityName': 'Swimming',
        'timing': timing,
      },
    );
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/categories/active')) {
        return response([
          {'id': 'swimming', 'name': 'Swimming'}
        ]);
      }
      if (request.url.path.endsWith('/my-approved-venues')) {
        return response([
          {'id': 'venue', 'name': 'Arena', 'services': []}
        ]);
      }
      if (request.url.path.endsWith('/amenities/active')) return response([]);
      if (request.url.path.endsWith('/questions')) return response([]);
      return response({
        'id': 'saved-activity',
        'name': 'Swimming',
        'imageUrls': [
          'https://images.test/1.jpg',
          'https://images.test/2.jpg',
          'https://images.test/3.jpg',
          'https://images.test/4.jpg',
        ],
        'amenities': [],
      });
    });

    await tester.pumpWidget(MaterialApp(
      home: AddActivitySubmissionResultScreen(
        activityId: 'saved-activity',
        activityName: 'Swimming',
        savedAsDraft: true,
        client: client,
      ),
    ));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Continue Editing'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Continue Editing').hitTestable());
    await tester.pumpAndSettle();

    for (final screen in <Type>[
      AddActivityConfigureScreen,
      AddVenueTimingScreen,
      AddActivityAmenitiesScreen,
      AddSelectedVenueFormScreen,
      AddVenuePhotoListViewScreen,
      AddVenuePhotoUploadScreen,
      AddListActivityTypeScreen,
    ]) {
      expect(find.byType(screen), findsOneWidget);
      if (screen == AddVenuePhotoUploadScreen) {
        expect(
          find.byWidgetPredicate((widget) =>
              widget is Image && widget.image is NetworkImage),
          findsNWidgets(4),
        );
      }
      if (screen != AddListActivityTypeScreen) {
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
      }
    }
    expect(find.byType(VenueActivityListScreen), findsNothing);

    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.byType(AddListActivityTypeScreen), findsOneWidget);
    expect(find.byType(VenueActivityListScreen), findsNothing);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(AddListActivityTypeScreen), findsOneWidget);
    expect(find.byType(VenueActivityListScreen), findsNothing);

    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(AddVenuePhotoUploadScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'older draft opens its own editable details instead of the activity list',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(430, 1000);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/questions')) return response([]);
      expect(request.url.path, '/api/v1/venues/activities/older-activity');
      return response(
          {'id': 'older-activity', 'name': 'Padell', 'imageUrls': []});
    });
    await tester.pumpWidget(MaterialApp(
        home: AddActivitySubmissionResultScreen(
            activityId: 'older-activity',
            activityName: 'Padell',
            savedAsDraft: true,
            client: client)));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Continue Editing'));
    await tester.tap(find.text('Continue Editing'));
    await tester.pumpAndSettle();
    expect(
        tester
            .widget<AddSelectedVenueFormScreen>(
                find.byType(AddSelectedVenueFormScreen))
            .activityId,
        'older-activity');
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'details identifies the current activity and explains an empty question set',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(360, 800);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final client = MockClient((request) async {
      expect(request.method, 'GET');
      if (request.url.path.endsWith('/questions')) return response([]);
      if (request.url.path.endsWith('/amenities/active')) return response([]);
      if (request.url.path.endsWith('/venues/activities/activity'))
        return response(
            {'id': 'activity', 'name': 'Pickle Ball', 'amenities': []});
      throw StateError('Unexpected request ${request.url}');
    });
    await tester.pumpWidget(MaterialApp(
        home: AddSelectedVenueFormScreen(
            activityId: 'activity', client: client)));
    await tester.pumpAndSettle();
    expect(find.text('4/6'), findsOneWidget);
    expect(find.text('Pickle Ball'), findsOneWidget);
    expect(find.text('No extra details needed'), findsOneWidget);
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(AddActivityAmenitiesScreen), findsOneWidget);
    expect(find.text('5/6'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'failed question load shows Retry rather than claiming no questions are needed',
      (tester) async {
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/questions'))
        return http.Response('{}', 503);
      return response({'id': 'activity', 'name': 'Pickle Ball'});
    });
    await tester.pumpWidget(MaterialApp(
        home: AddSelectedVenueFormScreen(
            activityId: 'activity', client: client)));
    await tester.pumpAndSettle();
    expect(find.text('Retry'), findsOneWidget);
    expect(find.text('No extra details needed'), findsNothing);
    await tester.tap(find.text('Next'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.byType(AddActivityAmenitiesScreen), findsNothing);
  });

  testWidgets(
      'uses approved venue and backend category IDs, excluding active sports',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(430, 1100);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/categories/active'))
        return response([
          {'id': 'tennis', 'name': 'Tennis'},
          {'id': 'swimming', 'name': 'Swimming'},
        ]);
      if (request.url.path.endsWith('/my-approved-venues'))
        return response([
          {
            'id': 'venue',
            'name': 'Arena',
            'services': [
              {'categoryId': 'tennis', 'status': 'approved'},
            ]
          },
        ]);
      throw StateError('Unexpected request ${request.url}');
    });
    await tester.pumpWidget(
        MaterialApp(home: AddListActivityTypeScreen(client: client)));
    await tester.pumpAndSettle();
    expect(find.text('1/6'), findsOneWidget);
    expect(find.text('Tennis'), findsNothing);
    await tester.tap(find.text('Swimming'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.byType(AddVenuePhotoUploadScreen), findsOneWidget);
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('venue_id'), 'venue');
    expect(
        jsonDecode(preferences.getString('operate_value')!)['id'], 'swimming');
    expect(tester.takeException(), isNull);
  });

  testWidgets('saved activity selection is restored when returning to step one',
      (tester) async {
    SharedPreferences.setMockInitialValues({
      'jwt_token': 'session',
      'venue_id': 'venue',
      'operate_value': jsonEncode({'id': 'boxing', 'title': 'Boxing'}),
      'activity_current_draft_id': 'local-draft',
    });
    await ActivityFlowCheckpoint.save(
      activityId: 'local-draft',
      step: 'photoUpload',
      data: const {
        'venueId': 'venue',
        'categoryId': 'boxing',
        'activityName': 'Boxing',
      },
    );
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/categories/active')) {
        return response([
          {'id': 'boxing', 'name': 'Boxing'}
        ]);
      }
      return response([
        {'id': 'venue', 'name': 'Arena', 'services': []}
      ]);
    });

    await tester.pumpWidget(
        MaterialApp(home: AddListActivityTypeScreen(client: client)));
    await tester.pumpAndSettle();
    final dynamic selectionState =
        tester.state(find.byType(AddListActivityTypeScreen));
    expect(selectionState.isActivitySelected, isTrue);
    await tester.tap(find.text('Next'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));

    expect(find.byType(AddVenuePhotoUploadScreen), findsOneWidget);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('activity_current_draft_id'), 'local-draft');
  });

  testWidgets(
      'switching activities keeps each draft separate and restores its photos',
      (tester) async {
    SharedPreferences.setMockInitialValues({
      'jwt_token': 'session',
      'venue_id': 'venue',
      'operate_value': jsonEncode({'id': 'boxing', 'title': 'Boxing'}),
      'activity_current_draft_id': 'boxing-draft',
      'activity_images_boxing-draft': 'persisted-photo-marker',
    });
    await ActivityFlowCheckpoint.save(
      activityId: 'boxing-draft',
      step: 'photoReview',
      data: const {
        'venueId': 'venue',
        'categoryId': 'boxing',
        'activityName': 'Boxing',
      },
    );
    // Later steps must not erase the identity used to find this draft again.
    await ActivityFlowCheckpoint.save(
      activityId: 'boxing-draft',
      step: 'details',
    );
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/categories/active')) {
        return response([
          {'id': 'boxing', 'name': 'Boxing'},
          {'id': 'yoga', 'name': 'Yoga'},
        ]);
      }
      return response([
        {'id': 'venue', 'name': 'Arena', 'services': []}
      ]);
    });

    await tester.pumpWidget(
        MaterialApp(home: AddListActivityTypeScreen(client: client)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Yoga'));
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();

    final prefs = await SharedPreferences.getInstance();
    final yogaDraft = prefs.getString('activity_current_draft_id');
    expect(yogaDraft, isNotEmpty);
    expect(yogaDraft, isNot('boxing-draft'));
    expect(prefs.getString('activity_images_boxing-draft'),
        'persisted-photo-marker');

    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Boxing'));
    await tester.tap(find.text('Next'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));

    expect(prefs.getString('activity_current_draft_id'), 'boxing-draft');
    expect(prefs.getString('activity_images_boxing-draft'),
        'persisted-photo-marker');
  });

  testWidgets('Back from photo upload preserves the draft checkpoint',
      (tester) async {
    SharedPreferences.setMockInitialValues({
      'jwt_token': 'session',
      'venue_id': 'venue',
      'operate_value': jsonEncode({'id': 'boxing', 'title': 'Boxing'}),
      'activity_current_draft_id': 'local-draft',
    });
    await ActivityFlowCheckpoint.save(
      activityId: 'local-draft',
      step: 'photoUpload',
      data: const {'venueId': 'venue', 'categoryId': 'boxing'},
    );
    var deletes = 0;
    final client = MockClient((request) async {
      if (request.method == 'DELETE') deletes++;
      return response({});
    });

    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () => Navigator.push<void>(
            context,
            MaterialPageRoute<void>(
              builder: (_) => AddVenuePhotoUploadScreen(client: client),
            ),
          ),
          child: const Text('Open'),
        ),
      ),
    ));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();

    expect(find.text('Open'), findsOneWidget);
    expect(await ActivityFlowCheckpoint.read('local-draft'), isNotNull);
    expect(deletes, 0);
  });

  testWidgets('activity catalogue matches the reference card typography',
      (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(430, 1000);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/categories/active')) {
        return response([
          {
            'id': 'pilates',
            'name': 'Pilates',
            'description': 'Pilates class bookings',
          }
        ]);
      }
      if (request.url.path.endsWith('/my-approved-venues')) {
        return response([
          {'id': 'venue', 'name': 'Arena', 'services': []}
        ]);
      }
      throw StateError('Unexpected request ${request.url}');
    });

    await tester.pumpWidget(
        MaterialApp(home: AddListActivityTypeScreen(client: client)));
    await tester.pumpAndSettle();

    final filters = find.byWidgetPredicate((widget) =>
        widget is ListView && widget.scrollDirection == Axis.horizontal);
    expect(tester.getTopLeft(find.byType(GridView)).dy -
        tester.getBottomLeft(filters).dy, 8);
    final allChip = tester.widget<Container>(find
        .ancestor(of: find.text('All'), matching: find.byType(Container))
        .first);
    expect((allChip.decoration as BoxDecoration).borderRadius,
        BorderRadius.circular(8));
    expect(
        find.byWidgetPredicate((widget) =>
            widget is SizedBox && widget.width == 72 && widget.height == 72),
        findsOneWidget);
    final title = tester.widget<Text>(find.text('Pilates'));
    expect(title.style?.fontSize, 16);
    expect(title.style?.fontWeight, FontWeight.w700);
    expect(tester.widget<Text>(find.text('Pilates class bookings')).style?.fontSize,
        14);
    expect(
        find.ancestor(
            of: find.text('Pilates'),
            matching: find.byWidgetPredicate((widget) =>
                widget is Container &&
                widget.decoration is BoxDecoration &&
                (widget.decoration as BoxDecoration).borderRadius ==
                    BorderRadius.circular(24))),
        findsWidgets);
    expect(tester.takeException(), isNull);
  });

  for (final failFirstSubmit in [false, true]) {
    testWidgets(
        'photos → questions → amenities → timing → review${failFirstSubmit ? " with retry" : ""}',
        (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(430, 1100);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      var fail = failFirstSubmit;
      final writes = <String>[];
      final client = MockClient((request) async {
        expect(request.headers['Authorization'], 'Bearer session');
        final path = request.url.path.replaceFirst('/api/v1', '');
        if (request.method != 'GET') writes.add('${request.method} $path');
        if (path == '/categories/active')
          return response([
            {'id': 'swimming', 'name': 'Swimming'}
          ]);
        if (path == '/venues/venue/activities')
          return response({'id': 'activity', 'status': 'draft'}, 201);
        if (path.endsWith('/images'))
          return response({'imageUrls': List.filled(4, 'photo')}, 201);
        if (path.endsWith('/questions'))
          return response([
            {
              'id': 'courts',
              'questionText': 'Number of pools',
              'questionType': 'number',
              'isRequired': true
            },
            {
              'id': 'description',
              'questionText': 'Description',
              'questionType': 'textarea',
              'isRequired': true
            },
          ]);
        if (path.endsWith('/answers')) {
          expect(jsonDecode(request.body)['answers'], [
            {'questionId': 'courts', 'answer': 2},
            {'questionId': 'description', 'answer': 'Indoor swimming pools'},
          ]);
          return response([]);
        }
        if (path == '/amenities/active')
          return response([
            {
              'id': 'parking',
              'title': 'Parking',
              'type': 'parking',
              'active': true
            }
          ]);
        if (path == '/venues/activities/activity')
          return response({
            'id': 'activity',
            'venueId': 'venue',
            'categoryId': 'swimming',
            'status': 'draft',
            'amenities': []
          });
        if (path.endsWith('/amenities')) {
          expect(jsonDecode(request.body), {
            'amenities': ['Parking']
          });
          return response({});
        }
        if (path.endsWith('/availability')) {
          final timing = jsonDecode(request.body)['venue_timing'];
          expect((timing as Map).keys, ['swimming']);
          final monday = timing['swimming']['Monday'][0] as Map;
          expect(monday['open'], '09:00 AM');
          expect(monday['close'], '06:00 PM');
          expect(monday['capacity'], '2');
          expect(monday['price'], '500');
          return response({});
        }
        if (path.endsWith('/submit')) {
          if (fail) return http.Response('{"message":"Unavailable"}', 503);
          return response({'id': 'activity', 'status': 'pending'});
        }
        throw StateError('Unexpected request ${request.method} $path');
      });
      final bytes = (await rootBundle.load('assets/activities/swimming.png'))
          .buffer
          .asUint8List();
      await tester.pumpWidget(MaterialApp(
          home: AddVenuePhotoListViewScreen(
        activityIdFuture: Future.value('activity'),
        uploadFuture: Future<void>.value(),
        images: List.generate(
            4,
            (_) =>
                XFile.fromData(bytes, path: 'assets/activities/swimming.png')),
        client: client,
      )));
      await tester.pumpAndSettle();
      expect(find.text('3/6'), findsOneWidget);
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      expect(find.byType(AddSelectedVenueFormScreen), findsOneWidget);
      expect(find.text('4/6'), findsOneWidget);
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      expect(find.text('Please answer this question'), findsNWidgets(2));
      await tester.enterText(
          find.byKey(const ValueKey('activity-question-courts')), '2');
      await tester.enterText(
          find.byKey(const ValueKey('activity-question-description')),
          'Indoor swimming pools');
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      expect(find.byType(AddActivityAmenitiesScreen), findsOneWidget);
      expect(find.text('5/6'), findsOneWidget);
      await tester.tap(find.text('Parking'));
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      expect(find.byType(AddVenueTimingScreen), findsOneWidget);
      expect(find.text('6/6'), findsOneWidget);
      final dynamic state = tester.state(find.byType(AddVenueTimingScreen));
      state.toggleDay('Mon', true);
      state.timings['Mon'].timeSlots
        ..clear()
        ..add({
          'open': '09:00 AM',
          'close': '06:00 PM',
          'capacity': '2',
          'price': '500'
        });
      await tester.pumpAndSettle();
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      expect(find.byType(AddActivitySubmitReviewScreen), findsOneWidget);
      final submitButton = find.widgetWithText(TextButton, 'Submit for review');
      await tester.ensureVisible(submitButton);
      await tester.tap(submitButton);
      await tester.pumpAndSettle();
      if (failFirstSubmit) {
        expect(find.byType(AddActivitySubmissionResultScreen), findsNothing);
        expect(find.byType(AddActivitySubmitReviewScreen), findsOneWidget);
        expect(state.timings['Mon'].timeSlots, [
          {
            'open': '09:00 AM',
            'close': '06:00 PM',
            'capacity': '2',
            'price': '500'
          }
        ]);
        await tester.pump(const Duration(seconds: 5));
        await tester.pumpAndSettle();
        fail = false;
        await tester.tap(submitButton);
        await tester.pumpAndSettle();
      }
      expect(find.byType(AddActivitySubmissionResultScreen), findsOneWidget);
      expect(
          writes.indexOf('POST /venues/activities/activity/answers'),
          lessThan(
              writes.indexOf('PATCH /venues/activities/activity/amenities')));
      expect(writes.indexOf('PATCH /venues/venue/availability'),
          lessThan(writes.indexOf('POST /venues/activities/activity/submit')));
      expect(tester.takeException(), isNull);
    });
  }

  test(
      'retry after a lost response accepts an already queued activity without writing again',
      () async {
    var calls = 0;
    final api = ActivitySetupApi(client: MockClient((request) async {
      calls++;
      expect(request.method, 'GET');
      return response({'id': 'activity', 'status': 'pending'});
    }));
    await api.submit('activity', {});
    expect(calls, 1);
  });

  test('failed schedule save never submits the activity for review', () async {
    final calls = <String>[];
    final api = ActivitySetupApi(client: MockClient((request) async {
      calls.add(request.method);
      if (request.method == 'GET')
        return response(
            {'status': 'draft', 'venueId': 'venue', 'categoryId': 'swimming'});
      return http.Response('{}', 503);
    }));
    await expectLater(
        api.submit('activity', {
          'Monday': [
            {'open': '09:00 AM', 'close': '06:00 PM'}
          ]
        }),
        throwsA(isA<ActivitySetupException>()));
    expect(calls, ['GET', 'PATCH']);
  });
}
