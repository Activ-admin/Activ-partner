import 'dart:convert';

import 'package:activ_app/Beans/activity_model.dart';
import 'package:activ_app/Screens/Home/Activities/DirectBookSlotScreen.dart';
import 'package:activ_app/api_calling/api_constant.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:integration_test/integration_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  const scenarios = [
    {
      'name': 'Cricket Turf',
      'chargeModel': 'FLAT',
      'price': 1000,
      'maxParticipants': 20,
      'resourceCount': 1,
    },
    {
      'name': 'Badminton',
      'chargeModel': 'PER_RESOURCE',
      'price': 500,
      'maxParticipants': 4,
      'resourceCount': 2,
    },
    {
      'name': 'Gym',
      'chargeModel': 'PER_PERSON',
      'price': 300,
      'maxParticipants': 15,
      'resourceCount': 1,
    },
    {
      'name': 'Pool',
      'chargeModel': 'PER_RESOURCE',
      'price': 200,
      'maxParticipants': 8,
      'resourceCount': 2,
    },
  ];

  for (final scenario in scenarios) {
    testWidgets('Partner walk-in slot screen loads ${scenario['name']}', (
      tester,
    ) async {
      SharedPreferences.setMockInitialValues({'jwt_token': 'integration-token'});
      BASE_URL = 'https://backend.test/api/v1';

      final client = MockClient((request) async {
        if (request.url.path.endsWith('/walk-in')) {
          return http.Response(jsonEncode({'data': []}), 200);
        }
        return http.Response(
          jsonEncode({
            'data': {
              'courts': ['Court 01'],
              'slots': [
                {
                  'startTime': '09:00',
                  'endTime': '10:00',
                  'status': 'available',
                },
              ],
            },
          }),
          200,
        );
      });

      await tester.pumpWidget(
        MaterialApp(
          home: DirectBookSlotScreen(
            activity: ActivityModel.fromJson({
              'activity_id': 'activity-1',
              'operate_value': {
                'id': 'cat-1',
                'title': scenario['name'],
                'chargeModel': scenario['chargeModel'],
                'maxParticipants': scenario['maxParticipants'],
                'resourceCount': scenario['resourceCount'],
              },
            }),
            activityData: const {'id': 'service-1'},
            venueId: 'venue-1',
            venueName: 'Test Arena',
            client: client,
            now: () => DateTime.utc(2026, 10, 30, 2, 30),
          ),
        ),
      );

      await tester.pumpAndSettle();
      expect(find.textContaining(scenario['name'] as String), findsWidgets);
    });
  }
}
