import 'dart:convert';

import '../../Utills/push_notification_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';

import '../../Utills/common_utilities.dart';
import '../../api_calling/api_constant.dart';
import '../../api_calling/api_request.dart';
import '../contact_support_form_screen.dart';
import '../default_partner_avatar.dart';
import '../StringExtensions.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key, this.client});
  final http.Client? client;

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  static const _background = Color(0xFFF0F7D2);
  static const _purple = Color(0xFFA536F5);
  bool _loading = true,
      _uploading = false,
      _teamMember = false,
      _verified = false;
  String _name = '', _displayName = '', _email = '', _phone = '';
  String _venuePhone = '', _avatar = '', _role = '';
  String? _error, _venueError;

  Future<http.Response> _get(String url, String token) =>
      (widget.client?.get ?? http.get)(Uri.parse(url), headers: {
        'accept': '*/*',
        'Authorization': 'Bearer $token',
      }).timeout(const Duration(seconds: 20));

  List<Map<String, dynamic>> _venuesFromData(dynamic data) {
    final dynamic source = data is List
        ? data
        : data is Map
            ? data['items'] ?? data['venues'] ?? data['data']
            : null;
    if (source is! List) return [];
    return source
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  String _idOf(Map venue) => (venue['id'] ?? venue['_id'] ?? '').toString();

  @override
  void initState() {
    super.initState();
    _loadProfile();
  }

  Future<void> _loadProfile() async {
    setState(() {
      _loading = true;
      _error = null;
      _venueError = null;
    });
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      _teamMember =
          await SharedPreference.readStr('user_type') == 'team_member';
      if (token.isEmpty) throw Exception('Please log in again.');
      final response = await _get(AUTH_PROFILE_URL, token);
      if (response.statusCode == 401 || response.statusCode == 403) {
        String msg = 'Account is suspended by ACTIV Admin.';
        try {
          final body = jsonDecode(response.body);
          if (body is Map &&
              body['message'] != null &&
              body['message'].toString().trim().isNotEmpty) {
            msg = body['message'].toString();
          }
        } catch (_) {}
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(msg)),
          );
        }
        throw Exception(msg);
      }
      if (response.statusCode != 200 && response.statusCode != 201) {
        throw Exception('Could not load your details.');
      }
      if (await SharedPreference.readStr('jwt_token') != token) return;
      final data = jsonDecode(response.body)['data'];
      final profile = _teamMember ? data['member'] : (data['partner'] ?? data);
      final pid = (profile['id'] ?? '').toString();
      if (pid.isNotEmpty) {
        PushNotificationService.subscribePartnerTopic(pid);
      }
      final names = [profile['firstName'], profile['lastName']]
          .where((value) => value != null && value.toString().trim().isNotEmpty)
          .join(' ');
      _name = names.isNotEmpty
          ? names
          : (profile['fullName'] ?? profile['name'] ?? '').toString();
      _displayName = (profile['businessName'] ??
              profile['venueName'] ??
              profile['companyName'] ??
              '')
          .toString();
      _email = (profile['email'] ?? '').toString();
      _phone = (profile['phone'] ??
              profile['mobile'] ??
              profile['mobileNumber'] ??
              '')
          .toString();
      _avatar =
          (profile['avatarUrl'] ?? profile['profileImage'] ?? '').toString();
      if (_avatar.startsWith('/')) {
        _avatar = Uri.parse(BASE_URL).resolve(_avatar).toString();
      }
      final role = [profile['role'], profile['designation']]
          .map((value) => (value ?? '').toString().trim())
          .firstWhere((value) => value.isNotEmpty, orElse: () => 'Team Member');
      _role = role.split(RegExp(r'[_\s]+')).map((word) => word.capitalize()).join(' ');
      _verified = !_teamMember &&
          (profile['isVerified'] == true || profile['isActive'] == true);
      if (!_teamMember) {
        try {
          final selectedId = await SharedPreference.readStr('venue_id');
          final venuesResponse = await _get(MY_APPROVED_VENUES_URL, token);
          if (venuesResponse.statusCode != 200) {
            throw Exception('Venue unavailable');
          }
          final venues =
              _venuesFromData(jsonDecode(venuesResponse.body)['data']);
          final matching =
              venues.where((venue) => _idOf(venue) == selectedId?.toString());
          final venue = matching.isNotEmpty
              ? matching.first
              : (venues.isNotEmpty ? venues.first : null);
          _venuePhone = (venue?['venuePhone'] ?? '').toString();
          if (_displayName.isEmpty && venue != null) {
            _displayName =
                (venue['name'] ?? venue['venueName'] ?? '').toString();
          }
        } catch (_) {
          _venueError = 'Unable to load venue number';
        }
      }
    } catch (_) {
      _error = 'Unable to load your details. Please try again.';
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _changePhoto() async {
    try {
      final photo = await ImagePicker().pickImage(
          source: ImageSource.gallery,
          maxWidth: 1200,
          maxHeight: 1200,
          imageQuality: 85);
      if (photo == null || !mounted) return;
      setState(() => _uploading = true);
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final request =
          http.MultipartRequest('PATCH', Uri.parse('$BASE_URL/partners/avatar'))
            ..headers['Authorization'] = 'Bearer $token'
            ..files.add(http.MultipartFile.fromBytes(
                'avatar', await photo.readAsBytes(),
                filename: photo.name));
      final client = widget.client ?? http.Client();
      late http.Response response;
      try {
        response = await http.Response.fromStream(
            await client.send(request).timeout(const Duration(seconds: 30)));
      } finally {
        if (widget.client == null) client.close();
      }
      if (response.statusCode != 200 && response.statusCode != 201) {
        throw Exception('Upload failed');
      }
      await _loadProfile();
    } catch (_) {
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, 'Unable to update photo. Please try again.');
      }
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _removePhoto() async {
    if (_uploading) return;
    setState(() => _uploading = true);
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final path = _teamMember ? '/team/profile/avatar' : '/partners/avatar';
      final client = widget.client ?? http.Client();
      try {
        final response = await client.delete(Uri.parse('$BASE_URL$path'),
            headers: {'Authorization': 'Bearer $token', 'accept': '*/*'});
        if (response.statusCode != 200 && response.statusCode != 201) {
          throw Exception('Remove failed');
        }
      } finally {
        if (widget.client == null) client.close();
      }
      await _loadProfile();
    } catch (_) {
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, 'Unable to remove photo. Please try again.');
      }
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _showPhotoOptions() async {
    if (_uploading) return;
    final hasPhoto = _avatar.isNotEmpty;
    final action = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (sheetContext) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(
            leading: const Icon(Icons.photo_library_outlined),
            title:
                Text(hasPhoto ? 'Change Profile Photo' : 'Add Profile Photo'),
            onTap: () => Navigator.pop(sheetContext, 'change'),
          ),
          if (hasPhoto)
            ListTile(
              leading: const Icon(Icons.delete_outline, color: Colors.red),
              title: const Text('Remove Profile Photo',
                  style: TextStyle(color: Colors.red)),
              onTap: () => Navigator.pop(sheetContext, 'remove'),
            ),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (!mounted) return;
    if (action == 'change') await _changePhoto();
    if (action == 'remove') await _removePhoto();
  }

  TextStyle _text(double size,
          {bool bold = false, Color color = const Color(0xFF202020)}) =>
      TextStyle(
          fontFamily: 'Satoshi',
          fontSize: size,
          fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
          color: color);

  @override
  Widget build(BuildContext context) => AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.dark.copyWith(
            statusBarColor: Colors.transparent,
            systemNavigationBarColor: _background),
        child: Scaffold(
          backgroundColor: _background,
          body: SafeArea(
              child: Center(
                  child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Column(children: [
              Expanded(child: _body()),
              Padding(
                  padding: const EdgeInsets.fromLTRB(20, 18, 20, 20),
                  child: SizedBox(
                    width: double.infinity,
                    height: 56,
                    child: ElevatedButton(
                      onPressed: () => Navigator.push(
                          context,
                          MaterialPageRoute<void>(
                              builder: (_) =>
                                  const ContactSupportFormScreen())),
                      style: ElevatedButton.styleFrom(
                          backgroundColor: Colors.black,
                          disabledBackgroundColor: Colors.black,
                          foregroundColor: const Color(0xFFD8F34A),
                          elevation: 0,
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12))),
                      child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text('Contact Support',
                              style: _text(20,
                                  bold: true, color: const Color(0xFFD8F34A)))),
                    ),
                  )),
            ]),
          ))),
        ),
      );

  Widget _body() {
    if (_loading) {
      return const Center(child: CircularProgressIndicator(color: Colors.black));
    }
    if (_error != null) {
      return Center(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
        Text(_error!, textAlign: TextAlign.center, style: _text(15)),
        TextButton(onPressed: _loadProfile, child: const Text('Retry')),
        TextButton(
            onPressed: () => Navigator.maybePop(context),
            child: const Text('Back')),
      ]));
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final compact = constraints.maxHeight < 760;
        final tight = constraints.maxHeight < 690;
        final mini = constraints.maxHeight < 640;
        return SingleChildScrollView(
          physics: const BouncingScrollPhysics(),
          padding:
              EdgeInsets.fromLTRB(20, mini ? 12 : (compact ? 20 : 30), 20, 22),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _header(compact: compact, tight: tight, mini: mini),
            SizedBox(height: mini ? 18 : (compact ? 26 : 34)),
            Text('Your Information',
                style: _text(mini ? 18 : (compact ? 19 : 20), bold: true)),
            SizedBox(height: mini ? 12 : (compact ? 14 : 18)),
            _field('Full Name', _name, 'assets/iconamoon_profile.svg',
                compact: compact, mini: false),
            _field('Email Address', _email, 'assets/mail_outline_rounded.svg',
                compact: compact, mini: false),
            _field('Primary Phone Number', _phoneLabel(_phone),
                'assets/phone_outlined.svg',
                compact: compact,
                mini: false),
            if (_teamMember)
              _field('Role', _role, 'assets/iconamoon_profile.svg',
                  compact: compact, mini: false)
            else
              _field(
                  'Venue Primary Number',
                  _venueError ?? _phoneLabel(_venuePhone),
                  'assets/fax_outlined.svg',
                  compact: compact,
                  mini: false),
            _supportNotice(compact: compact, mini: mini),
          ]),
        );
      },
    );
  }

  String _phoneLabel(String value) {
    final raw = value.trim();
    if (raw.isEmpty) return raw;
    final digits = raw.replaceAll(RegExp(r'\D'), '');
    if (raw.startsWith('+')) return raw;
    if (digits.length == 10) return '+91 $digits';
    if (digits.length == 12 && digits.startsWith('91')) {
      return '+91 ${digits.substring(2)}';
    }
    return raw;
  }

  Widget _header(
          {required bool compact, required bool tight, required bool mini}) =>
      Column(children: [
        Row(children: [
          Material(
              color: Colors.white,
              shape: const CircleBorder(),
              elevation: 4,
              shadowColor: Colors.black12,
              child: IconButton(
                  tooltip: 'Back',
                  onPressed: () => Navigator.maybePop(context),
                  style: IconButton.styleFrom(
                      minimumSize: const Size.square(40),
                      maximumSize: const Size.square(40),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                  icon: const Icon(Icons.arrow_back, size: 25),
                  constraints:
                      const BoxConstraints.tightFor(width: 40, height: 40),
                  padding: EdgeInsets.zero)),
          const SizedBox(width: 16),
          Expanded(
              child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                      _teamMember ? 'Team Member Details' : 'Partner Details',
                      style: _text(24, bold: true)))),
        ]),
        SizedBox(height: mini ? 10 : (compact ? 20 : 32)),
        if (!_teamMember) ...[
          Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4.5),
              decoration: BoxDecoration(
                  color: Colors.white, borderRadius: BorderRadius.circular(24)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                if (_verified)
                  SvgPicture.asset(
                    'assets/verified.svg',
                    width: 14,
                    height: 14,
                    fit: BoxFit.contain,
                  )
                else
                  const Icon(
                    Icons.hourglass_top_rounded,
                    size: 14,
                    color: Color(0xFFFFA000),
                  ),
                const SizedBox(width: 6),
                Text(
                  _verified ? 'Verified Partner' : 'Pending Verification',
                  style: _text(13, bold: true),
                ),
              ])),
          SizedBox(height: mini ? 6 : (compact ? 10 : 16)),
        ],
        SizedBox(
            width: mini ? 78 : (tight ? 98 : (compact ? 108 : 124)),
            height: mini ? 78 : (tight ? 98 : (compact ? 108 : 124)),
            child: Stack(children: [
              ClipOval(
                  child: SizedBox(
                      width: mini ? 78 : (tight ? 98 : (compact ? 108 : 124)),
                      height: mini ? 78 : (tight ? 98 : (compact ? 108 : 124)),
                      child: ColoredBox(
                          color: const Color(0xFFD0D0D0),
                          child: _avatar.isNotEmpty
                              ? Image.network(_avatar,
                                  fit: BoxFit.cover,
                                  errorBuilder: (_, __, ___) =>
                                      _defaultAvatar())
                              : _defaultAvatar()))),
              if (!_teamMember)
                Positioned(
                    right: 0,
                    bottom: 3,
                    child: Material(
                        color: Colors.white,
                        shape: const CircleBorder(
                            side: BorderSide(color: _purple, width: .7)),
                        child: IconButton(
                            tooltip: 'Edit profile photo',
                            onPressed: _uploading ? null : _showPhotoOptions,
                            style: IconButton.styleFrom(
                                minimumSize: const Size.square(24),
                                maximumSize: const Size.square(24),
                                tapTargetSize:
                                    MaterialTapTargetSize.shrinkWrap),
                            constraints: const BoxConstraints.tightFor(
                                width: 24, height: 24),
                            padding: EdgeInsets.zero,
                            icon: _uploading
                                ? const SizedBox(
                                    width: 14,
                                    height: 14,
                                    child: CircularProgressIndicator(
                                        strokeWidth: 2))
                                : const Icon(Icons.camera_alt,
                                    color: _purple, size: 18)))),
            ])),
        if (_displayName.isNotEmpty) ...[
          SizedBox(height: mini ? 8 : (compact ? 12 : 16)),
          Text(_displayName,
              style: _text(mini ? 18 : (compact ? 19 : 20), bold: true),
              textAlign: TextAlign.center),
        ],
        SizedBox(height: mini ? 4 : (compact ? 6 : 8)),
        Text(_email,
            style: _text(mini ? 14 : (compact ? 15 : 16)),
            textAlign: TextAlign.center),
      ]);

  Widget _defaultAvatar() => const DefaultPartnerAvatar();

  Widget _field(String label, String value, String iconAsset,
          {required bool compact, required bool mini}) =>
      Container(
        margin: EdgeInsets.only(bottom: mini ? 7 : (compact ? 10 : 14)),
        padding: EdgeInsets.symmetric(
            horizontal: compact ? 14 : 16,
            vertical: mini ? 7 : (compact ? 10 : 14)),
        constraints: BoxConstraints(minHeight: mini ? 61 : (compact ? 74 : 86)),
        decoration: BoxDecoration(
            color: Colors.white, borderRadius: BorderRadius.circular(14)),
        child: Row(children: [
          Container(
              width: mini ? 48 : (compact ? 56 : 60),
              height: mini ? 48 : (compact ? 56 : 60),
              decoration: BoxDecoration(
                  color: const Color(0xFFD9D9D9),
                  borderRadius: BorderRadius.circular(14)),
              alignment: Alignment.center,
              child: SizedBox(
                width: mini ? 24 : (compact ? 28 : 32),
                height: mini ? 24 : (compact ? 28 : 32),
                child: SvgPicture.asset(
                  iconAsset,
                  fit: BoxFit.contain,
                ),
              )),
          SizedBox(width: mini ? 12 : (compact ? 14 : 16)),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text(label,
                    style: _text(mini ? 13 : (compact ? 14 : 15),
                        color: const Color(0xFF484848))),
                SizedBox(height: mini ? 2 : (compact ? 3 : 5)),
                Text(value.isNotEmpty ? value : 'Not provided',
                    style: _text(mini ? 14 : (compact ? 15 : 16), bold: true),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis),
              ])),
          const SizedBox(width: 8),
          SvgPicture.asset(
            'assets/lock_outline_rounded.svg',
            width: 25,
            height: 25,
            semanticsLabel: 'Read only',
          ),
        ]),
      );

  Widget _supportNotice({required bool compact, required bool mini}) =>
      Container(
        margin: EdgeInsets.only(top: mini ? 3 : (compact ? 8 : 12)),
        padding: EdgeInsets.symmetric(
          horizontal: mini ? 12 : (compact ? 16 : 18),
          vertical: mini ? 8 : (compact ? 14 : 18),
        ),
        decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: const Color(0xFFA857C8))),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
          Padding(
            padding: EdgeInsets.only(top: mini ? 2 : 5),
            child: SvgPicture.asset(
              'assets/contact_support_h.svg',
              width: mini ? 28 : 36,
              height: mini ? 28 : 36,
            ),
          ),
          SizedBox(width: mini ? 10 : (compact ? 14 : 16)),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text('Need to update your details?',
                    style: _text(mini ? 15 : (compact ? 18 : 20),
                        bold: true, color: const Color(0xFFAC69C6))),
                SizedBox(height: mini ? 3 : (compact ? 6 : 10)),
                Text(
                    'Profile details are locked after verification for security purposes. Contact support and our team will help you.',
                    style: _text(mini ? 11 : (compact ? 13 : 14),
                            color: const Color(0xFFAC69C6))
                        .copyWith(height: mini ? 1.25 : 1.35)),
              ])),
        ]),
      );

}
