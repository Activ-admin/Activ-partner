import 'dart:async';
import 'dart:convert';
import 'package:activ_app/Beans/activity_model.dart';
import 'package:activ_app/Screens/Home/Activities/ActivityManagementScreen.dart';
import 'package:activ_app/api_calling/api_constant.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({'jwt_token': 'session'});
    BASE_URL = 'https://backend.test/api/v1';
  });
  Future<void> open(WidgetTester tester, http.Client client) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(430, 1000);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.pumpWidget(MaterialApp(
        home: ActivityManagementScreen(
      activity: ActivityModel.fromJson({
        'activity_id': 'activity',
        'operate_value': {'title': 'Adventure Sports'}
      }),
      initialStatus: 'Inactive',
      venueId: 'venue',
      client: client,
    )));
    await tester.pumpAndSettle();
  }

  http.Response response(Map<String, dynamic> data) => http.Response(
      jsonEncode({
        'data': {'id': 'activity', 'name': 'Adventure Sports', ...data}
      }),
      200);

  for (final scenario in [
    (status: 'approved', isActive: true, bookingAccept: true, visible: false),
    (status: 'approved', isActive: false, bookingAccept: true, visible: true),
    // Venue go-live is separate from activity approval; an approved activity
    // remains configurable while the venue awaits admin go-live.
    (status: 'approved', isActive: true, bookingAccept: false, visible: false),
    (status: 'pending', isActive: false, bookingAccept: false, visible: false),
    (status: 'rejected', isActive: false, bookingAccept: false, visible: false),
  ]) {
    testWidgets(
        'inactive notice respects ${scenario.status}, activity=${scenario.isActive}, venue=${scenario.bookingAccept}',
        (tester) async {
      await open(tester, MockClient((request) async {
        expect(request.method, 'GET');
        return response({
          'status': scenario.status,
          'isActive': scenario.isActive,
          'bookingAccept': scenario.bookingAccept
        });
      }));
      final expected = scenario.visible ? findsOneWidget : findsNothing;
      expect(find.text('What happens next?'), expected);
      expect(
          find.text(
              'Upcoming bookings will be blocked during in-activ period'),
          expected);
      expect(find.text('Venue will be hidden from search & discovery'),
          expected);
      expect(find.text('ACTIV team may reach out if required'), expected);
      expect(find.text('Pause multiple activities'), findsNothing);
    });
  }

  testWidgets(
      'notice disappears only after activity resume succeeds on the backend',
      (tester) async {
    var active = false;
    var accepting = true;
    final pending = Completer<http.Response>();
    await open(tester, MockClient((request) async {
      if (request.method == 'PATCH') {
        expect(
            request.url.path, '/api/v1/venues/activities/activity/management');
        expect(jsonDecode(request.body), {'isActive': true});
        final result = await pending.future;
        active = true;
        return result;
      }
      return response(
          {'status': 'approved', 'isActive': active, 'bookingAccept': accepting});
    }));
    expect(find.text('What happens next?'), findsOneWidget);
    await tester.ensureVisible(find.text('Resume Booking'));
    await tester.tap(find.text('Resume Booking'));
    await tester.pump();
    expect(find.text('What happens next?'), findsOneWidget);
    pending.complete(http.Response('{"data":{}}', 200));
    await tester.pumpAndSettle();
    expect(find.text('What happens next?'), findsNothing);
    expect(find.text('Venue will be hidden from search & discovery'),
        findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'failed loading does not display an inactive notice from a fallback status',
      (tester) async {
    await open(
        tester,
        MockClient(
            (_) async => http.Response('{"message":"Unavailable"}', 503)));
    expect(find.text('What happens next?'), findsNothing);
  });

  testWidgets('in-review activity greys and disables actions and deletion',
      (tester) async {
    await open(tester, MockClient((_) async => response({
          'status': 'pending',
          'isActive': false,
          'bookingAccept': false,
        })));

    expect(
        find.text(
            'Actions are unavailable until this activity is approved. Please contact the ACTIV admin for assistance.'),
        findsOneWidget);

    final quickAction = find.text('Manage Slot & Pricing');
    expect(
        tester
            .widget<InkWell>(find
                .ancestor(of: quickAction, matching: find.byType(InkWell))
                .first)
            .onTap,
        isNull);
    expect(
        tester
            .widget<Opacity>(find
                .ancestor(of: quickAction, matching: find.byType(Opacity))
                .first)
            .opacity,
        .45);
    expect(find.text('Recent Bookings'), findsNothing);
    expect(find.text('View all \u2192'), findsNothing);
    expect(find.text('No bookings yet'), findsNothing);
    expect(
        find.byWidgetPredicate((widget) =>
            widget is Container &&
            widget.decoration is BoxDecoration &&
            (widget.decoration as BoxDecoration).color ==
                const Color(0xFFDC9300)),
        findsNWidgets(2));

    await tester.scrollUntilVisible(find.text('Delete Activity'), 250,
        scrollable: find.byType(Scrollable).first);
    final deleteAction = find.text('Delete Activity');
    expect(
        tester
            .widget<InkWell>(find
                .ancestor(of: deleteAction, matching: find.byType(InkWell))
                .first)
            .onTap,
        isNull);
    expect(
        tester
            .widget<Opacity>(find
                .ancestor(of: deleteAction, matching: find.byType(Opacity))
                .first)
            .opacity,
        .45);
  });

  testWidgets('recent bookings appears after the first booking from any source',
      (tester) async {
    await open(tester, MockClient((_) async => response({
          'status': 'pending',
          'isActive': false,
          'bookingAccept': false,
          'bookings': [
            {
              'id': 'walk-in',
              'source': 'WALK_IN',
              'customerName': 'Walk-in Customer',
              'status': 'Upcoming',
              'startsAt': '2030-01-01T10:00:00.000Z',
              'endsAt': '2030-01-01T11:00:00.000Z',
              'amount': 500,
            }
          ],
        })));

    expect(find.text('Recent Bookings'), findsOneWidget);
    expect(find.text('View all \u2192'), findsOneWidget);
    expect(find.text('Walk-in Customer'), findsOneWidget);
  });

  testWidgets('partner-paused activity locks quick actions but keeps delete',
      (tester) async {
    await open(tester, MockClient((_) async => response({
          'status': 'approved',
          'isActive': false,
          'bookingAccept': true,
        })));

    expect(
        find.text(
            'Actions are unavailable until this activity is approved. Please contact the ACTIV admin for assistance.'),
        findsNothing);

    final quickAction = find.text('Manage Slot & Pricing');
    expect(
        tester
            .widget<InkWell>(find
                .ancestor(of: quickAction, matching: find.byType(InkWell))
                .first)
            .onTap,
        isNull);
    expect(
        tester
            .widget<Opacity>(find
                .ancestor(of: quickAction, matching: find.byType(Opacity))
                .first)
            .opacity,
        .45);

    await tester.scrollUntilVisible(find.text('Delete Activity'), 250,
        scrollable: find.byType(Scrollable).first);
    expect(
        tester
            .widget<InkWell>(find
                .ancestor(
                    of: find.text('Delete Activity'),
                    matching: find.byType(InkWell))
                .first)
            .onTap,
        isNotNull);
  });

  testWidgets('unapproved activity cannot use delete', (tester) async {
    await open(tester, MockClient((_) async => response({
          'status': 'rejected',
          'isActive': false,
          'bookingAccept': false,
        })));

    await tester.scrollUntilVisible(find.text('Delete Activity'), 250,
        scrollable: find.byType(Scrollable).first);
    expect(
        tester
            .widget<InkWell>(find
                .ancestor(
                    of: find.text('Delete Activity'),
                    matching: find.byType(InkWell))
                .first)
            .onTap,
        isNull);
  });

  testWidgets('single activity pause waits for server and refreshes status',
      (tester) async {
    var active = true;
    final pending = Completer<http.Response>();
    var writes = 0;
    await open(tester, MockClient((request) async {
      if (request.method == 'PATCH') {
        writes++;
        expect(
            request.url.path, '/api/v1/venues/activities/activity/management');
        expect(jsonDecode(request.body),
            {'isActive': false, 'reason': 'Maintenance / Repair'});
        final result = await pending.future;
        active = false;
        return result;
      }
      return response(
          {'status': 'approved', 'isActive': active, 'bookingAccept': true});
    }));
    await tester.ensureVisible(find.text('Activity Control'));
    await tester.tap(find.text('Activity Control'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Pause Booking'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(active, isTrue);
    expect(writes, 1);
    pending.complete(http.Response('{"data":{}}', 200));
    await tester.pumpAndSettle();
    expect(find.text('Resume Booking'), findsOneWidget);
    expect(find.text('Bookings paused. Existing bookings are preserved.'),
        findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
