import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:activ_app/Screens/Home/PayoutHistoryScreen.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _StatementPicker extends FilePicker {
  Uint8List? saved;
  String? name;
  @override
  Future<String?> saveFile(
      {String? dialogTitle,
      String? fileName,
      String? initialDirectory,
      FileType type = FileType.any,
      List<String>? allowedExtensions,
      Uint8List? bytes,
      bool lockParentWindow = false}) async {
    saved = bytes;
    name = fileName;
    return fileName;
  }
}

void main() {
  setUpAll(() async {
    for (final entry in {
      'Satoshi': 'fonts/Satoshi-Medium.otf',
      'MaterialIcons': 'fonts/MaterialIcons-Regular.otf'
    }.entries) {
      await (FontLoader(entry.key)..addFont(rootBundle.load(entry.value)))
          .load();
    }
  });
  setUp(() => SharedPreferences.setMockInitialValues({'jwt_token': 'token'}));
  final range =
      DateTimeRange(start: DateTime(2026, 9, 10), end: DateTime(2026, 10, 10));
  final record = {
    'reference': 'ACTIV-PAYOUT-1',
    'amount': 125.5,
    'status': 'success',
    'payoutDate': '2026-10-10T09:00:00Z',
    'bankName': 'Test Bank',
    'accountLast4': '7890'
  };
  http.Response history(List<Map<String, dynamic>> items, {int pages = 1}) =>
      http.Response(
          jsonEncode({
            'data': {'items': items, 'totalPages': pages}
          }),
          200);

  Future<void> show(WidgetTester tester, Widget screen,
      {Size size = const Size(360, 800)}) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(home: screen));
    await tester.pumpAndSettle();
  }

  Future<void> capture(WidgetTester tester, GlobalKey key, String name) async {
    final boundary =
        key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 2);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      final dir = Directory('build/payout-history-screenshots')
        ..createSync(recursive: true);
      File('${dir.path}/$name.png')
          .writeAsBytesSync(bytes!.buffer.asUint8List());
      image.dispose();
    });
  }

  testWidgets('reference empty layout and authenticated status filtering',
      (tester) async {
    final requests = <http.Request>[];
    final client = MockClient((request) async {
      requests.add(request);
      expect(request.headers['Authorization'], 'Bearer token');
      expect(request.url.queryParameters['startDate'], '2026-09-10');
      expect(request.url.queryParameters['endDate'], '2026-10-10');
      return history([]);
    });
    final key = GlobalKey();
    await show(
        tester,
        RepaintBoundary(
            key: key,
            child: PayoutHistoryScreen(client: client, initialRange: range)));
    expect(find.text('No payout records found'), findsOneWidget);
    void expectEmptyStateCentered() => expect(
        tester.getCenter(find.text('No payout records found')).dy,
        closeTo(400, 30));
    expectEmptyStateCentered();
    await capture(tester, key, 'empty');
    for (final entry in {
      'Successful': 'success',
      'Pending': 'pending',
      'Failed': 'failed',
      'All': 'all'
    }.entries) {
      await tester.tap(find.text(entry.key));
      await tester.pumpAndSettle();
      expect(requests.last.url.queryParameters['status'], entry.value);
      expectEmptyStateCentered();
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('database records show masked accounts and load the next page',
      (tester) async {
    final client = MockClient((request) async => history([
          {
            ...record,
            'reference': 'ACTIV-PAYOUT-${request.url.queryParameters['page']}'
          }
        ], pages: 2));
    await show(
        tester, PayoutHistoryScreen(client: client, initialRange: range));
    expect(find.text('ACTIV-PAYOUT-1'), findsNothing);
    expect(find.text('10 Oct 2026'), findsOneWidget);
    expect(find.text('125.50'), findsOneWidget);
    await tester.tap(find.text('Load More'));
    await tester.pumpAndSettle();
    expect(find.text('ACTIV-PAYOUT-2'), findsNothing);
    expect(find.text('10 Oct 2026'), findsNWidgets(2));
    expect(find.text('Load More'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('payout cards use normalized Success, Pending and Failed labels',
      (tester) async {
    await show(
        tester,
        PayoutHistoryScreen(
            client: MockClient((_) async => history([
                  {
                    ...record,
                    'status': 'success',
                    'rawStatus': 'COMPLETED',
                    'payoutDate': '2026-10-10T09:00:00Z',
                  },
                  {
                    ...record,
                    'status': 'pending',
                    'rawStatus': 'HELD',
                    'payoutDate': '2026-10-09T09:00:00Z',
                  },
                  {
                    ...record,
                    'status': 'failed',
                    'rawStatus': 'REVERSED',
                    'payoutDate': '2026-10-08T09:00:00Z',
                  },
                ])),
            initialRange: range));
    expect(find.text('Success'), findsOneWidget);
    expect(find.text('Pending'), findsNWidgets(2));
    expect(find.text('Failed'), findsNWidgets(2));
    expect(find.text('Processing'), findsNothing);
    expect(find.text('On Hold'), findsNothing);
    expect(find.text('Completed'), findsNothing);
    expect(find.text('Reversed'), findsNothing);
  });

  testWidgets('aggregate payout opens full transaction details page',
      (tester) async {
    Uri? download;
    final picker = _StatementPicker();
    FilePicker.platform = picker;
    final pdf = utf8.encode('%PDF-1.7 statement');
    await show(
        tester,
        PayoutHistoryScreen(
            client: MockClient((request) async {
              if (request.url.path.endsWith('/statement')) {
                download = request.url;
                return http.Response(jsonEncode({
                  'data': {'filename': 'selected.pdf', 'base64': base64Encode(pdf)}
                }), 200);
              }
              return history([
                  {
                    ...record,
                    'id': 'batch-123',
                    'source': 'automated',
                    'status': 'pending',
                    'rawStatus': 'HELD',
                    'amount': 2560,
                    'commission': 640,
                    'adjustments': 0,
                    'allocatedBookingCount': 3,
                    'isGstRegistered': true,
                    'expectedSettlementDate': '2026-12-18T21:00:00Z',
                    'bankName': 'HDFC Bank',
                    'accountLast4': '1111',
                  }
                ]);
            }),
            initialRange: range));
    await tester.tap(find.text('10 Oct 2026'));
    await tester.pumpAndSettle();
    expect(find.text('Transaction Details'), findsOneWidget);
    expect(find.text('Payout & Settlement Details'), findsOneWidget);
    expect(find.text('GST Registered Venue'), findsOneWidget);
    expect(find.text('Payout details'), findsNothing);
    expect(find.text('₹2,560.00'), findsOneWidget);
    expect(find.textContaining('640.00'), findsOneWidget);
    expect(find.text('Allocated bookings'), findsOneWidget);
    await tester.tap(find.byTooltip('Download statement'));
    await tester.pumpAndSettle();
    expect(download?.path, endsWith('/payouts/batch-123/statement'));
    expect(picker.name, 'selected.pdf');
    expect(picker.saved, pdf);
  });

  testWidgets('range Save reloads and cancellation preserves filters',
      (tester) async {
    var requests = 0;
    await show(
        tester,
        PayoutHistoryScreen(
            initialRange: range,
            client: MockClient((_) async {
              requests++;
              return history([]);
            })));
    await tester.tap(find.byIcon(Icons.calendar_today_outlined));
    await tester.pumpAndSettle();
    expect(find.text('Select range'), findsOneWidget);
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(requests, 2);
    await tester.tap(find.byIcon(Icons.calendar_today_outlined));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Close'));
    await tester.pumpAndSettle();
    expect(requests, 2);
  });

  testWidgets('CSV download keeps selected range and status',
      (tester) async {
    final exports = <String>[];
    final saved = <String>[];
    final client = MockClient((request) async {
      if (!request.url.path.endsWith('/download')) return history([]);
      expect(request.url.queryParameters['status'], 'pending');
      expect(request.url.queryParameters['startDate'], '2026-09-10');
      expect(request.headers['Authorization'], 'Bearer token');
      expect(request.url.path, endsWith('/payouts/download'));
      expect(request.url.queryParameters['format'], 'csv');
      expect(request.url.queryParameters.containsKey('format'), isTrue);
      exports.add('csv');
      return http.Response(
          jsonEncode({
            'data': {
              'filename': 'payouts.csv',
              'base64': base64Encode(utf8.encode('report-csv'))
            }
          }),
          200);
    });
    await show(
        tester,
        PayoutHistoryScreen(
            client: client,
            initialRange: range,
            saveReport: (name, bytes) async {
              saved.add(name);
              expect(utf8.decode(bytes), 'report-${exports.last}');
              return true;
            }));
    await tester.tap(find.text('Pending'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Export report'));
    await tester.pumpAndSettle();
    expect(find.text('Export Report'), findsOneWidget);
    expect(find.text('PDF'), findsNothing);
    expect(find.text('CSV'), findsOneWidget);
    await tester.tap(find.text('Download Report'));
    await tester.pumpAndSettle();
    expect(exports, ['csv']);
    expect(saved, ['payouts.csv']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('server failure shows Retry and never claims an empty database',
      (tester) async {
    var fail = true;
    await show(
        tester,
        PayoutHistoryScreen(
            initialRange: range,
            client: MockClient((_) async =>
                fail ? http.Response('{}', 500) : history([record]))));
    expect(find.text('Retry'), findsOneWidget);
    expect(find.text('No payout records found'), findsNothing);
    fail = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('10 Oct 2026'), findsOneWidget);
    expect(find.text('125.50'), findsOneWidget);
    expect(find.text('ACTIV-PAYOUT-1'), findsNothing);
  });

  testWidgets('history and export fit narrow mobile and desktop viewports',
      (tester) async {
    final client = MockClient((_) async => history([]));
    for (final size in [const Size(320, 720), const Size(900, 900)]) {
      for (final export in [false, true]) {
        await tester.pumpWidget(const SizedBox());
        await tester.pumpAndSettle();
        final key = GlobalKey();
        await show(
            tester,
            RepaintBoundary(
                key: key,
                child: export
                    ? ExportPayoutReportScreen(
                        client: client, initialRange: range)
                    : PayoutHistoryScreen(client: client, initialRange: range)),
            size: size);
        expect(tester.takeException(), isNull);
        await capture(tester, key,
            '${export ? 'export' : 'history'}-${size.width.toInt()}');
      }
    }
  });
}
