import 'dart:convert';

import 'package:activ_app/Screens/Home/Activities/AddActivities/AddVenueTimingScreen.dart';
import 'package:activ_app/Utills/slot_price_validation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  for (final value in ['', 'PDF or CSV', '0', '-1', '1.5', '2147483648']) {
    test('rejects invalid capacity $value',
        () => expect(validateSlotCapacity(value), isNotNull));
  }
  for (final value in [
    '',
    'PDF or CSV',
    '0',
    '-1',
    'NaN',
    'Infinity',
    '1e999'
  ]) {
    test('rejects invalid base price $value',
        () => expect(validateSlotPrice(value), isNotNull));
  }
  for (final value in ['PDF or CSV', '-1', 'NaN', 'Infinity', '501']) {
    test('rejects invalid discount $value',
        () => expect(validateDiscountedSlotPrice(value, '500'), isNotNull));
  }
  test('accepts valid numeric values and optional discount', () {
    expect(validateSlotCapacity('20'), isNull);
    expect(validateSlotPrice('500'), isNull);
    expect(validateSlotPrice('123.45'), isNull);
    for (final discount in [null, '', '0', '350', '500']) {
      expect(validateDiscountedSlotPrice(discount, '500'), isNull);
    }
  });

  String? toast;
  var requests = 0;
  setUp(() {
    SharedPreferences.setMockInitialValues({'jwt_token': 'session'});
    requests = 0;
    toast = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
            const MethodChannel('PonnamKarthik/fluttertoast'), (call) async {
      toast = call.arguments['msg'] as String?;
      return true;
    });
  });
  tearDown(() => TestDefaultBinaryMessengerBinding
      .instance.defaultBinaryMessenger
      .setMockMethodCallHandler(
          const MethodChannel('PonnamKarthik/fluttertoast'), null));

  Map<String, String> slot([Map<String, String> changes = const {}]) => {
        'open': '09:00 AM',
        'close': '07:00 PM',
        'capacity': '20',
        'price': '500',
        ...changes,
      };
  Future<void> open(
      WidgetTester tester, List<Map<String, String>> slots) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(550, 2500);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.pumpWidget(MaterialApp(
        home: AddVenueTimingScreen(
      activityId: 'validation',
      initialTiming: {'Monday': slots},
      client: MockClient((request) async {
        requests++;
        return http.Response(
            jsonEncode({
              'data': request.url.path.endsWith('/questions')
                  ? []
                  : {
                      'id': 'validation',
                      'name': 'Activity',
                      'imageUrls': [],
                      'amenities': []
                    }
            }),
            200);
      }),
    )));
    await tester.pumpAndSettle();
  }

  for (final fixture in [
    ({'price': 'PDF or CSV'}, 'Mon: Enter a valid slot price greater than 0.'),
    ({'discountedPrice': 'PDF or CSV'}, 'Mon: Enter a valid discounted price of 0 or more.'),
    ({'price': 'NaN'}, 'Mon: Enter a valid slot price greater than 0.'),
    ({'discountedPrice': 'NaN'}, 'Mon: Enter a valid discounted price of 0 or more.'),
    ({'discountedPrice': 'Infinity'}, 'Mon: Enter a valid discounted price of 0 or more.'),
    ({'capacity': '0'}, 'Mon: Enter a valid whole number of members greater than 0.'),
    ({'capacity': '1.5'}, 'Mon: Enter a valid whole number of members greater than 0.'),
    ({'price': '0'}, 'Mon: Enter a valid slot price greater than 0.'),
    ({'discountedPrice': '-1'}, 'Mon: Enter a valid discounted price of 0 or more.'),
    ({'discountedPrice': '501'}, 'Mon: Discounted price cannot exceed the slot price.'),
  ]) {
    testWidgets('restored invalid values ${fixture.$1} cannot proceed',
        (tester) async {
      await open(tester, [slot(fixture.$1)]);
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      expect(requests, 0);
      expect(find.text(fixture.$2), findsOneWidget);
      expect(find.byType(AddVenueTimingScreen), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
      'price and discount reject pasted document text and show numeric errors',
      (tester) async {
    await open(tester, [slot()]);
    for (final key in ['price', 'discountedPrice', 'capacity']) {
      final field = find.byKey(ValueKey('slot-Mon-$key-0'));
      await tester.enterText(field, 'PDF or CSV');
      await tester.pumpAndSettle();
      final input = tester.widget<TextField>(
          find.descendant(of: field, matching: find.byType(TextField)));
      expect(input.controller!.text, isEmpty);
    }
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(requests, 0);
    expect(find.text('Enter a valid whole number of members greater than 0.'),
        findsOneWidget);
    expect(
        find.text('Enter a valid slot price greater than 0.'), findsOneWidget);
  });

  for (final fixture in [
    ({'open': 'bad time'}, 'Please select valid Open and Close times for Mon'),
    ({'open': '99:99 AM'}, 'Please select valid Open and Close times for Mon'),
    ({'close': '09:00 AM'}, 'In Mon, Opening time must be earlier than closing time.'),
    ({'open': '08:00 PM'}, 'In Mon, Opening time must be earlier than closing time.'),
  ]) {
    testWidgets('invalid time range ${fixture.$1} cannot proceed', (tester) async {
      await open(tester, [slot(fixture.$1)]);
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();
      expect(requests, 0);
      expect(find.text(fixture.$2), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('overlapping or repeated ranges cannot proceed', (tester) async {
    await open(tester, [
      slot(),
      slot({'open': '10:00 AM', 'close': '08:00 PM'})
    ]);
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(requests, 0);
    expect(find.text('Time ranges for Mon must not overlap or repeat.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('new adjacent slot has independent pricing and capacity fields',
      (tester) async {
    await open(tester, [
      slot({'open': '07:00 AM', 'close': '09:00 AM'}),
    ]);
    final addSlot = find.text('Add time slot');
    await tester.ensureVisible(addSlot);
    await tester.tap(addSlot);
    await tester.pumpAndSettle();
    final secondSlot = {'capacity': '5', 'price': '750', 'discountedPrice': '600'};
    for (final entry in secondSlot.entries) {
      final field = find.byKey(ValueKey('slot-Mon-${entry.key}-1'));
      await tester.ensureVisible(field);
      await tester.enterText(field, entry.value);
      await tester.pumpAndSettle();
    }
    final dynamic state = tester.state(find.byType(AddVenueTimingScreen));
    final timing = state.buildVenueTiming();
    expect(timing['Monday'][0], containsPair('price', '500'));
    expect(timing['Monday'][0], containsPair('discountedPrice', '500'));
    expect(timing['Monday'][1], containsPair('price', '750'));
    expect(timing['Monday'][1], containsPair('discountedPrice', '600'));
    expect(timing['Monday'][1], containsPair('capacity', '5'));
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(requests, greaterThan(0));
    expect(toast, isNull);
    expect(tester.takeException(), isNull);
  });
}
