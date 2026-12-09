import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:activ_app/Screens/ForgotPasswordScreen.dart';
import 'package:activ_app/Screens/LoginScreen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  setUpAll(() async {
    for (final entry in {
      'Satoshi': 'fonts/Satoshi-Medium.otf',
      'MaterialIcons': 'fonts/MaterialIcons-Regular.otf',
    }.entries) {
      await (FontLoader(entry.key)..addFont(rootBundle.load(entry.value)))
          .load();
    }
  });

  for (final size in [const Size(360, 740), const Size(430, 932)]) {
    testWidgets(
        'unregistered email stays on form with inline validation at ${size.width}px',
        (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = size;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      const message =
          'This email is not registered for an active ACTIV Partner account.';
      var requests = 0;
      final client = MockClient((request) async {
        requests++;
        expect(request.url.path.endsWith('/forgot-password'), isTrue);
        expect(jsonDecode(request.body), {'email': 'unknown@yopmail.com.com'});
        return http.Response(jsonEncode({'message': message}), 400);
      });
      await tester.pumpWidget(MaterialApp(
          home: ForgotPasswordScreen(
              emailId: 'unknown@yopmail.com.com', client: client)));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('forgot-send')));
      await tester.pumpAndSettle();
      expect(requests, 1);
      expect(find.text('Forgot Password'), findsOneWidget);
      expect(find.text('Verify code'), findsNothing);
      expect(find.text(message), findsOneWidget);
      expect(find.byType(SnackBar), findsNothing);
      await tester.enterText(
          find.byKey(const Key('forgot-email')), 'partner@example.com');
      await tester.pump();
      expect(find.text(message), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('a recent reset request lets the partner enter the earlier code',
      (tester) async {
    var sendRequests = 0;
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/forgot-password')) {
        sendRequests++;
        return http.Response(
            '{"message":"Please wait before requesting another reset code."}',
            400);
      }
      expect(request.url.path, endsWith('/verify-reset-code'));
      expect(jsonDecode(request.body), {
        'email': 'partner@example.com',
        'code': '1234',
      });
      return http.Response('{}', 200);
    });
    await tester.pumpWidget(MaterialApp(
        home: ForgotPasswordScreen(
            emailId: 'partner@example.com', client: client)));
    await tester.tap(find.byKey(const Key('forgot-send')));
    await tester.pumpAndSettle();

    expect(find.text('Verify code'), findsOneWidget);
    expect(sendRequests, 1);

    await tester.pump(const Duration(seconds: 61));
    await tester.enterText(find.byKey(const Key('reset-code')), '1234');
    await tester.tap(find.text("Didn't receive code? Resend"));
    await tester.pumpAndSettle();
    expect(sendRequests, 2);
    expect(find.text('A code was requested recently. Check your email for it.'),
        findsOneWidget);
    expect(find.textContaining('Resend ('), findsOneWidget);

    await tester.tap(find.byKey(const Key('reset-submit')));
    await tester.pumpAndSettle();
    expect(find.text('Reset password'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  for (final size in [const Size(430, 932), const Size(360, 740)]) {
    testWidgets('password recovery works at ${size.width}px', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = size;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final requests = <http.Request>[];
      final client = MockClient((request) async {
        requests.add(request);
        final body = jsonDecode(request.body);
        if (request.url.path.endsWith('verify-reset-code') &&
            body['code'] != '1234') {
          return http.Response(
              jsonEncode({'message': 'Invalid or expired reset code.'}), 400);
        }
        return http.Response('{"message":"Success"}', 200);
      });
      final boundary = GlobalKey();
      await tester.pumpWidget(MaterialApp(
        theme: ThemeData(useMaterial3: true, fontFamily: 'Satoshi'),
        builder: (_, child) => RepaintBoundary(key: boundary, child: child),
        home: ForgotPasswordScreen(
            emailId: 'partner@example.com', client: client),
      ));
      await tester.pumpAndSettle();
      await tester.runAsync(() async {
        final context = tester.element(find.byType(ForgotPasswordScreen));
        for (final asset in [
          'assets/logo.png',
          'assets/password_reset_success.png',
          'assets/password_reset_confetti.png'
        ]) {
          await precacheImage(AssetImage(asset), context);
        }
      });
      await tester.pumpAndSettle();

      Future<void> capture(String name) async {
        ScaffoldMessenger.of(tester.element(find.byType(Scaffold).last))
            .removeCurrentSnackBar();
        await tester.pumpAndSettle();
        await tester.runAsync(() async {
          final context = tester.element(find.byType(Scaffold).last);
          for (final asset in [
            'assets/logo.png',
            'assets/password_reset_success.png',
            'assets/password_reset_confetti.png'
          ]) {
            await precacheImage(AssetImage(asset), context);
          }
          await Future<void>.delayed(const Duration(milliseconds: 50));
        });
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await tester.runAsync(() async {
          final render = boundary.currentContext!.findRenderObject()
              as RenderRepaintBoundary;
          final image = await render.toImage();
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          final folder = Directory('build/password-reset-previews')
            ..createSync(recursive: true);
          File('${folder.path}/$name-${size.width.toInt()}.png')
              .writeAsBytesSync(bytes!.buffer.asUint8List());
          image.dispose();
        });
      }

      await capture('email');
      await tester.tap(find.byKey(const Key('forgot-send')));
      await tester.pumpAndSettle();
      expect(find.text('Verify code'), findsOneWidget);
      await capture('verify');
      final codeField = find.byKey(const Key('reset-code'));
      final code = tester.widget<TextFormField>(codeField).controller!;
      final submit = find.byKey(const Key('reset-submit'));
      final lengthError = find.text('Enter exactly 4 digits.');
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(lengthError, findsOneWidget);

      await tester.enterText(codeField, '1a23');
      expect(code.text, '123');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();
      expect(lengthError, findsOneWidget);
      expect(requests.where((r) => r.url.path.endsWith('/verify-reset-code')),
          isEmpty);

      await tester.enterText(codeField, '01a2-345');
      await tester.pumpAndSettle();
      expect(code.text, '0123');
      expect(lengthError, findsNothing);
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(find.text('Invalid or expired reset code.'), findsOneWidget);
      expect(find.text('Verify code'), findsOneWidget);

      await tester.pump(const Duration(seconds: 61));
      await tester.pumpAndSettle();
      await tester.tap(find.text("Didn't receive code? Resend"));
      await tester.pumpAndSettle();
      expect(requests.where((r) => r.url.path.endsWith('forgot-password')),
          hasLength(2));
      await tester.enterText(codeField, '1234');
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(find.text('Reset password'), findsOneWidget);
      await capture('password');
      await tester.enterText(
          find.byKey(const Key('reset-password')), 'new-password');
      await tester.enterText(
          find.byKey(const Key('reset-confirm')), 'different');
      await tester.tap(find.byKey(const Key('reset-submit')));
      await tester.pumpAndSettle();
      expect(find.text('Passwords do not match.'), findsOneWidget);
      expect(requests.where((r) => r.url.path.endsWith('/reset-password')),
          isEmpty);
      await tester.enterText(
          find.byKey(const Key('reset-confirm')), 'new-password');
      await tester.tap(find.byKey(const Key('reset-submit')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Your password has been reset successfully!'),
          findsOneWidget);
      await capture('success');
      expect(jsonDecode(requests.last.body), {
        'email': 'partner@example.com',
        'code': '1234',
        'newPassword': 'new-password',
      });
      await tester.tap(find.text('Login'));
      await tester.pumpAndSettle();
      expect(find.byType(LoginScreen), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });
  }
}
