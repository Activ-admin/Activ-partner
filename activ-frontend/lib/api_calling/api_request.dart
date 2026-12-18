import 'dart:async';
import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import '../Style/app_size.dart';
import '../Utills/browser_session.dart';


//Response call back
class Response {
  final bool status;
  final String? message;
  final int status_code;
  String? response_data;
  Response(this.status, this.message, this.status_code, this.response_data);


  Response.fromJson(Map<String, dynamic> json)
      : status = json['status'],
        message = json['message'],
        status_code = json['status_code'],
        response_data = json['response_data'];

  Map<String, dynamic> toJson() =>
      {
        'status': status,
        'message': message,
        'status_code': status_code,
        'response_data': response_data,
      };
}

//Basic parser
class ParserBasic {
  String? status;
  String? message;
  var data;
  ParserBasic({required this.status, required this.message, this.data});
  ParserBasic.fromJson(Map<String, dynamic> json) {
    status = json['status'];
    message = json['message'];
    //data = json['data'] != null ? json['data'] : null;
    //data = json;
  }
  Map<String, dynamic> toJson() {
    final Map<String, dynamic> data = <String, dynamic>{};
    data['status'] = status;
    data['message'] = message;
    //data = this.data;
    return data;
  }
}

//Main API calling Class
class ApiRequest {
  int connectTimeout = 10;
  int writeTimeout = 10;
  int readTimeout = 30;

}

class SharedPreference
{
  static const _accountKey = 'session_account_identity';

  static Future<void> resetForNewPartner() async {
    final phoneCode = await readStr('phoneCode');
    final phone = await readStr('userMobileNumber');
    await clearSF();
    if (phoneCode != null) await addStringToSF('phoneCode', phoneCode);
    if (phone != null) await addStringToSF('userMobileNumber', phone);
  }

  // Used only to isolate local drafts. The server still verifies every token.
  static String? _accountIdentity(String? token) {
    try {
      final parts = token?.split('.');
      if (parts == null || parts.length != 3) return null;
      final payload = jsonDecode(utf8.decode(base64Url.decode(
          base64Url.normalize(parts[1]))));
      if (payload is! Map || payload['sub'] is! String ||
          (payload['sub'] as String).isEmpty) {
        return null;
      }
      return '${payload['type'] ?? payload['role']}:${payload['sub']}';
    } catch (_) {
      return null;
    }
  }

  // Here you create your sharepref instance to be used for further uses
  static Future<SharedPreferences> storage(){
    return SharedPreferences.getInstance();
  }

  static Future<void> addStringToSF(String key, String value) async
  {
    if (key == 'jwt_token') {
      final nextAccount = _accountIdentity(value);
      final previousAccount = await readStr(_accountKey) ??
          _accountIdentity(await readStr('jwt_token'));
      if (nextAccount != null) {
        if (previousAccount != null && previousAccount != nextAccount) {
          // Venue IDs, onboarding answers and navigation belong to one account.
          await clearSF();
        }
        await addStringToSF(_accountKey, nextAccount);
      }
    }
    if (isBrowserSession) {
      writeBrowserSession(key, value);
      return;
    }
    // prefs = await SharedPreferences.getInstance();
    SharedPreferences prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, value);
  }

  static Future<String?> getStringValuesSF(String key) async
  {
    if (isBrowserSession) {
      final value = readBrowserSession(key);
      AppSize.user_id = value ?? '';
      return value;
    }
    SharedPreferences prefs = await SharedPreferences.getInstance();
    //Return String
    String? stringValue = prefs.getString(key);

    AppSize.user_id = stringValue!;
    return stringValue;
    //return Future.delayed(Duration(seconds: 2), () => stringValue);
  }

  static Future<void> clearSF() async
  {
    if (isBrowserSession) {
      clearBrowserSession();
      return;
    }
    SharedPreferences prefs = await SharedPreferences.getInstance();
    await prefs.clear();
  }

  static Future<void> remove(String key) async
  {
    if (key == 'jwt_token') {
      // Login clears the old token before the new account is authenticated.
      final account = _accountIdentity(await readStr(key));
      if (account != null) await addStringToSF(_accountKey, account);
    }
    if (isBrowserSession) {
      removeBrowserSession(key);
      return;
    }
    SharedPreferences prefs = await SharedPreferences.getInstance();
    await prefs.remove(key);
  }

  static Future<String?> readStr(keys) async {
    if (isBrowserSession) return readBrowserSession(keys.toString());
    try {
      final prefs = await SharedPreferences.getInstance();
      final key = keys;
      final value = prefs.getString(key);
      return value;
    } catch (e) {
     // print(e);
      return null;
    }
  }

}

