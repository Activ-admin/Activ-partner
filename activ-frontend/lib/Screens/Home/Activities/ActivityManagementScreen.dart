import 'dart:convert';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';

import '../../../Beans/activity_model.dart';
import '../../../Style/activity_logos.dart';
import '../../../api_calling/api_constant.dart';
import '../../../api_calling/api_request.dart';
import '../../../api_calling/activity_photo_upload.dart';
import '../ManageSlotsScreen.dart';
import 'DirectBookSlotScreen.dart';
import '../../CategoryQuestionsScreen.dart';

const _background = Color(0xFFF0F6D2);
const _purple = Color(0xFFA536F5);
const _border = Color(0xFFDCE2E5);
const _inReviewColor = Color(0xFFDC9300);

String? _terminalBookingLabel(String status) =>
    switch (status.trim().toLowerCase().replaceAll(RegExp(r'[_-]+'), ' ')) {
      'completed' => 'Completed',
      'cancelled' || 'canceled' => 'Cancelled',
      'no show' || 'noshow' => 'No Show',
      _ => null,
    };

class ActivityManagementScreen extends StatefulWidget {
  const ActivityManagementScreen(
      {super.key,
      required this.activity,
      this.initialStatus = 'Active',
      this.venueId = '',
      this.imagePicker,
      this.client});

  final ActivityModel activity;
  final String initialStatus;
  final String venueId;
  final http.Client? client;
  final ImagePicker? imagePicker;

  @override
  State<ActivityManagementScreen> createState() => _ActivityManagementState();
}

class _ActivityManagementState extends State<ActivityManagementScreen> {
  late final http.Client _client;
  Map<String, dynamic> _data = {};
  bool _loading = true, _saving = false, _changed = false;
  String? _error;
  String _reason = 'Maintenance / Repair';
  final _otherReason = TextEditingController();
  final _currency = NumberFormat.currency(
      locale: 'en_IN', symbol: '\u20b9', decimalDigits: 2);
  static const _reasons = [
    ('Maintenance / Repair', 'Maintenance / Repair', Icons.construction),
    (
      'Staff Unavailable',
      'Staff not available to manage bookings',
      Icons.person_outline
    ),
    (
      'Private event/tournament',
      'Venue booked for private event/tournament',
      Icons.emoji_events_outlined
    ),
    ('Weather issue', 'Bad weather conditions', Icons.thunderstorm_outlined),
    (
      'Renovation work',
      'Venue under renovation or improvement',
      Icons.work_outline
    ),
    (
      'Safety concern',
      'Safety or security related issue',
      Icons.verified_user_outlined
    ),
    ('Other', 'Other reason (please specify)', Icons.more_horiz),
  ];

  String get _name => _data['name']?.toString() ?? widget.activity.title;
  String get _description =>
      _data['description']?.toString() ?? widget.activity.description;
  String get _activityReference => (_data['activityReference'] ??
          _data['publicReference'] ??
          widget.activity.activityReference)
      .toString();
  String get _status {
    if (_data.isEmpty) return widget.initialStatus;
    final venueStatus = (_data['venueStatus'] ??
            _data['venueReviewStatus'] ??
            _data['venue']?['reviewStatus'] ??
            _data['venue']?['status'] ??
            '')
        .toString()
        .toLowerCase();
    final venueSuspended = venueStatus == 'suspended' ||
        venueStatus == 'inactive' ||
        _data['venue']?['isActive'] == false ||
        _data['venue']?['is_active'] == false ||
        _data['bookingAccept'] == false ||
        _data['booking_accept'] == false ||
        _data['venue']?['bookingAccept'] == false ||
        _data['venue']?['booking_accept'] == false;
    return switch (_data['status']) {
      'approved' =>
        (_data['isActive'] == false || venueSuspended) ? 'Inactive' : 'Active',
      'draft' => 'Draft',
      'pending' || 'submitted' => 'In Review',
      _ => 'Inactive',
    };
  }

  bool get _active => _status == 'Active';
  bool get _inReview => _status == 'In Review';
  bool get _quickActionsLocked => _inReview || _status == 'Inactive';
  bool get _deleteLocked => _data['status'] != 'approved';
  bool get _canControl =>
      !_loading &&
      _error == null &&
      ['Active', 'Inactive'].contains(_status) &&
      _data['status'] == 'approved';
  List<Map<String, dynamic>> _items(String key) => (_data[key] as List? ?? [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
  List<String> get _images => _data.containsKey('imageUrls')
      ? (_data['imageUrls'] as List? ?? []).map((e) => e.toString()).toList()
      : widget.activity.images
          .whereType<Map>()
          .map((e) => e['url'].toString())
          .toList();
  String _imageUrl(String url) => Uri.parse(BASE_URL).resolve(url).toString();
  String get _endpoint =>
      '$BASE_URL/venues/activities/${widget.activity.activityId}/management';

  @override
  void initState() {
    super.initState();
    _client = widget.client ?? http.Client();
    _load();
  }

  @override
  void dispose() {
    if (widget.client == null) _client.close();
    _otherReason.dispose();
    super.dispose();
  }

  Future<Map<String, String>> _headers() async {
    final token = await SharedPreference.readStr('jwt_token');
    if (token == null || token.isEmpty) {
      throw Exception('Please sign in again.');
    }
    return {
      'Authorization': 'Bearer $token',
      'Content-Type': 'application/json'
    };
  }

  dynamic _response(http.Response response) {
    final body = jsonDecode(response.body);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = body['message'];
      throw Exception(message is List
          ? message.join(', ')
          : message ?? 'Unable to save. Please try again.');
    }
    return body['data'];
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final response = await _client
          .get(Uri.parse(_endpoint), headers: await _headers())
          .timeout(const Duration(seconds: 25));
      final data = Map<String, dynamic>.from(_response(response) as Map);
      if (mounted) setState(() => _data = data);
    } catch (e) {
      if (mounted) {
        setState(() => _error = _friendlyError(e));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<bool> _save(Map<String, dynamic> payload,
      {bool delete = false}) async {
    if (_saving) return false;
    setState(() => _saving = true);
    try {
      final headers = await _headers();
      final response = await (delete
              ? _client.delete(Uri.parse(_endpoint), headers: headers)
              : _client.patch(Uri.parse(_endpoint),
                  headers: headers, body: jsonEncode(payload)))
          .timeout(const Duration(seconds: 25));
      _response(response);
      _changed = true;
      if (!delete && mounted) await _load();
      return true;
    } catch (e) {
      if (mounted) _message(_friendlyError(e));
      return false;
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  String _friendlyError(dynamic e) {
    final str = e.toString().toLowerCase();
    if (str.contains("socket") ||
        str.contains("host lookup") ||
        str.contains("connection refused") ||
        str.contains("failed host lookup") ||
        str.contains("errno = 7") ||
        str.contains("no address associated")) {
      return "Unable to reach the server. Please check your internet connection and try again.";
    }
    if (str.contains("timeout") || str.contains("timed out")) {
      return "The connection timed out. Please check your internet connection and try again.";
    }
    return e.toString().replaceFirst("Exception: ", "");
  }

  void _message(String message) => ScaffoldMessenger.of(context)
      .showSnackBar(SnackBar(content: Text(message)));

  Future<void> _pause() async {
    final reason = _reason == "Other" ? _otherReason.text.trim() : _reason;
    if (reason.isEmpty) {
      _message("Please enter a reason.");
      return;
    }
    if (await _save({"isActive": false, "reason": reason}) && mounted) {
      _message("Bookings paused. Existing bookings are preserved.");
    }
  }

  Future<void> _resumeBooking() async {
    final venueStatus =
        (_data['venueStatus'] ?? _data['venueReviewStatus'] ?? '')
            .toString()
            .toLowerCase();
    if (venueStatus == 'suspended' || venueStatus == 'inactive') {
      _message('Venue is suspended. Please contact ACTIV Admin.');
      return;
    }
    if (!await _save({"isActive": true}) || !mounted) return;
    if (_error != null) {
      _message(
          'Could not confirm the updated booking status. Please refresh and try again.');
      return;
    }
    if (_active) {
      _message('Activity resumed.');
      return;
    }
    _message('Bookings could not be resumed. Please refresh and try again.');
  }

  Future<void> _bookingConfiguration() async {
    final existing = Map<String, dynamic>.from(
        _data['bookingConfig'] as Map? ?? const <String, dynamic>{});
    var chargeModel = existing['chargeModel']?.toString() ?? 'FLAT';
    var bookingMode =
        existing['bookingMode']?.toString() ?? 'EXCLUSIVE_RESOURCE';
    var pricingBasis = existing['pricingBasis']?.toString() ?? 'SLOT';
    var inventoryType = existing['inventoryType']?.toString() ?? 'RESOURCE';
    var enabled = existing['enabled'] == true;
    TextEditingController field(String key, [String fallback = '1']) =>
        TextEditingController(text: existing[key]?.toString() ?? fallback);
    final resourceType = field('resourceType', 'court');
    final singular = field('resourceLabelSingular', 'court');
    final plural = field('resourceLabelPlural', 'courts');
    final resourceCount = field('resourceCount');
    final minParticipants = field('minParticipants');
    final maxParticipants = field('maxParticipants', '30');
    final maxPerResource = field('maxParticipantsPerResource', '30');
    final minResources = field('minResourceQuantity');
    final maxResources = field('maxResourceQuantity');
    final baseSlot = field('baseSlotMinutes', '60');
    final durationStep = field('durationIncrementMinutes', '60');
    final billingInterval = field('billingIntervalMinutes', '60');
    final minDuration = field('minDuration', '60');
    final maxDuration = field('maxDuration', '60');
    final controllers = [
      resourceType,
      singular,
      plural,
      resourceCount,
      minParticipants,
      maxParticipants,
      maxPerResource,
      minResources,
      maxResources,
      baseSlot,
      durationStep,
      billingInterval,
      minDuration,
      maxDuration
    ];
    final payload = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(builder: (context, setLocal) {
        Widget select(String label, String value, List<String> values,
                ValueChanged<String> changed) =>
            DropdownButtonFormField<String>(
              initialValue: value,
              decoration: InputDecoration(labelText: label),
              items: values
                  .map((item) => DropdownMenuItem(
                      value: item, child: Text(item.replaceAll('_', ' '))))
                  .toList(),
              onChanged: (value) {
                if (value != null) setLocal(() => changed(value));
              },
            );
        Widget number(String label, TextEditingController controller) =>
            TextField(
                controller: controller,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(labelText: label));
        return AlertDialog(
          title: const Text('Booking configuration'),
          content: SizedBox(
              width: 520,
              child: SingleChildScrollView(
                  child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Enable dynamic booking'),
                      value: enabled,
                      onChanged: (value) => setLocal(() => enabled = value)),
                  select(
                      'Charge model',
                      chargeModel,
                      const ['FLAT', 'PER_PERSON', 'PER_UNIT'],
                      (v) => chargeModel = v),
                  select(
                      'Booking mode',
                      bookingMode,
                      const ['EXCLUSIVE_RESOURCE', 'SHARED_CAPACITY'],
                      (v) => bookingMode = v),
                  select(
                      'Pricing basis',
                      pricingBasis,
                      const [
                        'SLOT',
                        'HOUR',
                        'ENTRY',
                        'SESSION',
                        'ROUND',
                        'RIDE',
                        'GAME',
                        'PACKAGE'
                      ],
                      (v) => pricingBasis = v),
                  select(
                      'Inventory type',
                      inventoryType,
                      const ['RESOURCE', 'PARTICIPANT'],
                      (v) => inventoryType = v),
                  TextField(
                      controller: resourceType,
                      decoration:
                          const InputDecoration(labelText: 'Resource type')),
                  TextField(
                      controller: singular,
                      decoration:
                          const InputDecoration(labelText: 'Singular label')),
                  TextField(
                      controller: plural,
                      decoration:
                          const InputDecoration(labelText: 'Plural label')),
                  number('Resource count', resourceCount),
                  number('Minimum participants', minParticipants),
                  number('Maximum participants', maxParticipants),
                  number('Participants per resource', maxPerResource),
                  number('Minimum resources', minResources),
                  number('Maximum resources', maxResources),
                  number('Base slot minutes', baseSlot),
                  number('Minimum duration', minDuration),
                  number('Maximum duration', maxDuration),
                  number('Duration increment minutes', durationStep),
                  number('Billing interval minutes', billingInterval),
                ],
              ))),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: () {
                  int parse(TextEditingController value) =>
                      int.tryParse(value.text.trim()) ?? 0;
                  Navigator.pop(dialogContext, {
                    'bookingConfigEnabled': enabled,
                    'chargeModel': chargeModel,
                    'bookingMode': bookingMode,
                    'pricingBasis': pricingBasis,
                    'inventoryType': inventoryType,
                    'resourceType': resourceType.text.trim(),
                    'resourceLabelSingular': singular.text.trim(),
                    'resourceLabelPlural': plural.text.trim(),
                    'resourceCount': parse(resourceCount),
                    'minParticipants': parse(minParticipants),
                    'maxParticipants': parse(maxParticipants),
                    'maxParticipantsPerResource': parse(maxPerResource),
                    'minResourceQuantity': parse(minResources),
                    'maxResourceQuantity': parse(maxResources),
                    'baseSlotMinutes': parse(baseSlot),
                    'minDuration': parse(minDuration),
                    'maxDuration': parse(maxDuration),
                    'durationIncrementMinutes': parse(durationStep),
                    'billingIntervalMinutes': parse(billingInterval),
                  });
                },
                child: const Text('Save')),
          ],
        );
      }),
    );
    for (final controller in controllers) {
      controller.dispose();
    }
    if (payload == null || _saving) return;
    setState(() => _saving = true);
    try {
      final response = await _client
          .patch(
            Uri.parse(
                '$BASE_URL/venues/services/${widget.activity.activityId}'),
            headers: await _headers(),
            body: jsonEncode(payload),
          )
          .timeout(const Duration(seconds: 25));
      _response(response);
      _changed = true;
      await _load();
      if (mounted) _message('Booking configuration saved.');
    } catch (error) {
      if (mounted) _message(_friendlyError(error));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _delete() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => Dialog(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 428),
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(28, 42, 28, 28),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Container(
                width: 88,
                height: 88,
                decoration: const BoxDecoration(
                    color: Color(0xFFFCEBEC), shape: BoxShape.circle),
                child: const Icon(Icons.delete_outline,
                    color: Color(0xFFFF3333), size: 42),
              ),
              const SizedBox(height: 18),
              _text('Delete Activity',
                  size: 22, bold: true, color: const Color(0xFFFF3333)),
              const SizedBox(height: 18),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 280),
                child: const Text(
                  'Are you sure you want to delete your activity? This action cannot be undone.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                      fontFamily: 'Satoshi',
                      fontSize: 14,
                      height: 1.45,
                      color: Color(0xFF777777)),
                ),
              ),
              const SizedBox(height: 30),
              Row(children: [
                Expanded(
                    flex: 2,
                    child: TextButton(
                      onPressed: () => Navigator.pop(dialogContext, false),
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 56),
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 14),
                        backgroundColor: const Color(0xFFFDF6DE),
                        foregroundColor: Colors.black,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                            side: const BorderSide(color: Colors.black)),
                      ),
                      child: _text('Cancel', size: 16, bold: true),
                    )),
                const SizedBox(width: 12),
                Expanded(
                    flex: 5,
                    child: TextButton(
                      onPressed: () => Navigator.pop(dialogContext, true),
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 56),
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 14),
                        backgroundColor: Colors.black,
                        foregroundColor: const Color(0xFFDAFF50),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12)),
                      ),
                      child: _text('Delete Activity',
                          size: 16, bold: true, color: const Color(0xFFDAFF50)),
                    )),
              ]),
            ]),
          ),
        ),
      ),
    );
    if (confirmed == true && await _save({}, delete: true) && mounted) {
      Navigator.pop(context, true);
    }
  }

  Future<void> _slots() async {
    final scoped = _ActivityClient(
        _client,
        _data['venueId']?.toString() ?? widget.venueId,
        _data['categoryId']?.toString() ??
            widget.activity.operateValue['id']?.toString() ??
            '');
    await Navigator.push(
        context,
        MaterialPageRoute<void>(
            builder: (_) => ManageSlotsScreen(client: scoped)));
    if (mounted) {
      _changed = true;
      await _load();
    }
  }

  Future<void> _information() async {
    await Navigator.push<bool>(
        context,
        MaterialPageRoute(
            builder: (_) => CategoryQuestionsScreen(
                  venueId: _data['venueId']?.toString() ?? widget.venueId,
                  activityId: widget.activity.activityId,
                  currentCategory: {
                    'id': _data['categoryId']?.toString() ??
                        widget.activity.operateValue['id']?.toString() ??
                        '',
                    'title': _data['categoryName']?.toString() ??
                        widget.activity.operateValue['title']?.toString() ??
                        _name,
                  },
                  initialManagementData: Map<String, dynamic>.from(_data),
                  client: _client,
                  onSaveActivity: (answers) => _save({'answers': answers}),
                )));
  }

  Future<void> _upload() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final currentCount = _images.length;
      if (currentCount >= 12) {
        _message(
            'You can upload a maximum of 12 images. Remove an image before adding more.');
        return;
      }
      final photos =
          await (widget.imagePicker ?? ImagePicker()).pickMultiImage();
      if (photos.isEmpty || !mounted) return;
      if (photos.length > 10) {
        _message('Select up to 10 images at a time.');
        return;
      }
      if (currentCount + photos.length > 12) {
        _message(
            'You can upload ${12 - currentCount} more image${12 - currentCount == 1 ? '' : 's'}.');
        return;
      }
      final headers = await _headers();
      await ActivityPhotoUploader(client: _client, baseUrl: BASE_URL)
          .uploadImages(
        token: (headers['Authorization'] ?? '').replaceFirst('Bearer ', ''),
        serviceId: widget.activity.activityId,
        images: photos,
        replaceImages: false,
        existingImageUrls: _images.map(_imageUrl).toList(),
      );
      _changed = true;
      if (mounted) await _load();
    } catch (e) {
      if (mounted) _message(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _removeImage(String url) async {
    final confirm = await showDialog<bool>(
        context: context,
        builder: (context) =>
            AlertDialog(title: const Text('Remove image?'), actions: [
              TextButton(
                  onPressed: () => Navigator.pop(context, false),
                  child: const Text('Cancel')),
              TextButton(
                  onPressed: () => Navigator.pop(context, true),
                  child: const Text('Remove')),
            ]));
    if (confirm != true || !mounted) return;
    setState(() => _saving = true);
    try {
      _response(await _client
          .delete(
              Uri.parse(
                  '$BASE_URL/venues/activities/${widget.activity.activityId}/images'),
              headers: await _headers(),
              body: jsonEncode({'imageUrl': url}))
          .timeout(const Duration(seconds: 15)));
      _changed = true;
      if (mounted) await _load();
    } catch (e) {
      if (mounted) _message(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _imageManager() => Navigator.push(
      context,
      MaterialPageRoute<void>(
          builder: (_) => _ImagesPage(
              activityName: _name,
              load: () => _images,
              upload: _upload,
              remove: _removeImage,
              cover: () => _data['coverImageUrl']?.toString(),
              saveCover: (url) async {
                _response(await _client
                    .patch(
                      Uri.parse(
                          '$BASE_URL/venues/services/${widget.activity.activityId}/cover'),
                      headers: await _headers(),
                      body: jsonEncode({'imageUrl': url}),
                    )
                    .timeout(const Duration(seconds: 15)));
                _changed = true;
                await _load();
              },
              imageUrl: _imageUrl)));

  Future<void> _bookSlots() async {
    await Navigator.push(
        context,
        MaterialPageRoute<void>(
            builder: (_) => DirectBookSlotScreen(
                  activity: widget.activity,
                  activityData: _data,
                  venueId: _data['venueId']?.toString() ?? widget.venueId,
                  venueName: _data['venueName']?.toString() ??
                      _data['venue']?['name']?.toString() ??
                      _data['venueDetails']?['name']?.toString() ??
                      'Venue',
                  client: _client,
                )));
    if (mounted) await _load();
  }

  void _allBookings() => Navigator.push(
      context,
      MaterialPageRoute<void>(
          builder: (_) => _BookingsPage(
              bookings: _items('bookings'),
              activityName: _name,
              currency: _currency,
              onBookingAction: (booking, action, dialogContext) =>
                  _patchBooking(booking, action, dialogContext))));

  void _reviews() => Navigator.push(
      context,
      MaterialPageRoute<void>(
          builder: (_) =>
              _ReviewsPage(activityName: _name, reviews: _items('reviews'))));

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: !_saving,
        child: Scaffold(
            backgroundColor: _background,
            body: SafeArea(
                child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 600),
                child: RefreshIndicator(
                    onRefresh: _load,
                    child: SingleChildScrollView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(18, 32, 18, 40),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(children: [
                              Material(
                                  color: Colors.white,
                                  shape: const CircleBorder(),
                                  elevation: 2,
                                  child: IconButton(
                                      tooltip: 'Back',
                                      constraints:
                                          const BoxConstraints.tightFor(
                                              width: 36, height: 36),
                                      padding: EdgeInsets.zero,
                                      onPressed: _saving
                                          ? null
                                          : () =>
                                              Navigator.pop(context, _changed),
                                      icon: const Icon(Icons.arrow_back,
                                          size: 20))),
                              const SizedBox(width: 20),
                              Expanded(
                                  child: _text('Activity Management',
                                      bold: true, size: 22)),
                            ]),
                            const SizedBox(height: 24),
                            _identity(),
                            const SizedBox(height: 16),
                            Row(children: [
                              Expanded(
                                  child: _stat('Total Booking',
                                      _data['bookingCount']?.toString() ?? '0',
                                      svgAsset: 'assets/total_booking.svg')),
                              const SizedBox(width: 8),
                              Expanded(
                                  child: _stat(
                                      'Total Earning',
                                      _data['earnings'] == null
                                          ? _currency.format(0)
                                          : _currency.format(num.tryParse(
                                                  _data['earnings']
                                                      .toString()) ??
                                              0),
                                      svgAsset: 'assets/total_earning.svg')),
                              const SizedBox(width: 8),
                              Expanded(
                                  child: _stat('Occupancy',
                                      '${_data['occupancy']?.toString() ?? '0'}%',
                                      icon: Icons.sync_alt_outlined)),
                            ]),
                            if (_loading)
                              const Padding(
                                  padding: EdgeInsets.all(12),
                                  child: LinearProgressIndicator()),
                            if (_error != null)
                              Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 12),
                                  child: Column(children: [
                                    _text(_error!, color: Colors.red),
                                    TextButton.icon(
                                        onPressed: _load,
                                        icon: const Icon(Icons.refresh),
                                        label: const Text('Retry'))
                                  ])),
                            const SizedBox(height: 16),
                            _panel(
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                  _text('Quick Actions', bold: true),
                                  const SizedBox(height: 14),
                                  if (_inReview) ...[
                                    Container(
                                      width: double.infinity,
                                      padding: const EdgeInsets.all(12),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFFFF1F1),
                                        border: Border.all(
                                            color: const Color(0xFFFF5757)),
                                        borderRadius: BorderRadius.circular(10),
                                      ),
                                      child: const Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Icon(Icons.info_outline,
                                              color: Color(0xFFFF5757),
                                              size: 20),
                                          SizedBox(width: 8),
                                          Expanded(
                                            child: Text(
                                              'Actions are unavailable until this activity is approved. Please contact the ACTIV admin for assistance.',
                                              style: TextStyle(
                                                fontFamily: 'Satoshi',
                                                fontSize: 13,
                                                height: 1.4,
                                                color: Color(0xFFFF3B3B),
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(height: 12),
                                  ],
                                  _action(
                                      'Manage Slot & Pricing',
                                      'Update Slots, Availability & Pricing',
                                      Icons.calendar_today_outlined,
                                      _slots),
                                  _action(
                                      'Booking Configuration',
                                      'Capacity, duration, units and charge model',
                                      Icons.tune,
                                      _bookingConfiguration),
                                  _action(
                                      'Book Slots',
                                      'Reserve slots for direct walk-ins',
                                      Icons.lock_outline,
                                      _bookSlots),
                                  _action(
                                      'Manage Images',
                                      'Upload & update activity images',
                                      Icons.image_outlined,
                                      _imageManager),
                                  _action(
                                      'Activity Information',
                                      'Update activity details & Amenities',
                                      Icons.info_outline,
                                      _information),
                                  _action(
                                      'Review & Ratings',
                                      'View customer reviews & Ratings',
                                      Icons.reviews_outlined,
                                      _reviews),
                                ])),
                            const SizedBox(height: 12),
                            if (!_loading &&
                                _error == null &&
                                _items('bookings').isNotEmpty) ...[
                              Row(children: [
                                Expanded(
                                    child: _text('Recent Bookings',
                                        bold: true, size: 17)),
                                TextButton(
                                    onPressed: _allBookings,
                                    child: const Text('View all \u2192',
                                        style: TextStyle(
                                            color: _purple,
                                            fontFamily: 'Satoshi')))
                              ]),
                              ..._items('bookings').take(5).map(_booking),
                              const SizedBox(height: 6),
                            ],
                            _statusPanel(),
                            const SizedBox(height: 16),
                            _deletePanel(),
                          ]),
                    )),
              ),
            ))),
      );

  Widget _activityLogo() => Image.asset(
      activityLogoAsset(_name,
          category: widget.activity.operateValue['categoryName']?.toString()),
      fit: BoxFit.contain);

  Widget _identity() {
    final cover = _data['coverImageUrl']?.toString();
    final photo = cover ?? _images.firstOrNull;
    return _panel(
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ClipRRect(
          borderRadius: BorderRadius.circular(20),
          child: SizedBox(
              width: 88,
              height: 88,
              child: photo == null
                  ? _activityLogo()
                  : Image.network(_imageUrl(photo),
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => _activityLogo()))),
      const SizedBox(width: 14),
      Expanded(
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: _text(_name, bold: true, size: 17)),
          _badge(
              _active
                  ? 'ACTIV'
                  : _status == 'Inactive'
                      ? 'InACTIV'
                      : _status,
              _active
                  ? Colors.green
                  : _inReview
                      ? _inReviewColor
                      : Colors.red,
              filled: true)
        ]),
        const SizedBox(height: 5),
        _text(_description, color: Colors.grey, size: 13),
        const SizedBox(height: 14),
        Text.rich(
            TextSpan(
                text: 'ACTIV ID: ',
                style: const TextStyle(fontWeight: FontWeight.w700),
                children: [
                  TextSpan(
                      text: _activityReference.isNotEmpty
                          ? _activityReference
                          : 'Unavailable',
                      style: const TextStyle(
                          color: Colors.grey, fontWeight: FontWeight.w400))
                ]),
            style: const TextStyle(fontFamily: 'Satoshi', fontSize: 12)),
      ])),
    ]));
  }

  Widget _stat(String title, String value,
          {IconData? icon, String? svgAsset}) =>
      Container(
          height: 82,
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
          decoration: BoxDecoration(
              color: Colors.white,
              border: Border.all(color: _border),
              borderRadius: BorderRadius.circular(12)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Text(
                        title,
                        maxLines: 1,
                        style: const TextStyle(
                          fontFamily: 'Satoshi',
                          fontWeight: FontWeight.w700,
                          fontSize: 12,
                          color: Color(0xFF303030),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  if (svgAsset != null)
                    SvgPicture.asset(
                      svgAsset,
                      width: 18,
                      height: 18,
                      fit: BoxFit.contain,
                    )
                  else if (icon != null)
                    Container(
                      width: 18,
                      height: 18,
                      decoration: BoxDecoration(
                        color: const Color(0xFFEFFBF1),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      alignment: Alignment.center,
                      child:
                          Icon(icon, size: 12, color: const Color(0xFF2EB944)),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Expanded(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    value,
                    maxLines: 1,
                    style: const TextStyle(
                      fontFamily: 'Satoshi',
                      fontWeight: FontWeight.w700,
                      fontSize: 20,
                      color: Color(0xFF303030),
                    ),
                  ),
                ),
              ),
            ],
          ));

  Widget _action(
      String title, String subtitle, IconData icon, VoidCallback onTap) {
    final action = Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Material(
            color: Colors.white,
            shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
                side: const BorderSide(color: _border)),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
                onTap:
                    _saving || _loading || _error != null || _quickActionsLocked
                        ? null
                        : onTap,
                child: Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(children: [
                      Container(
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                              color: const Color(0xFFEED5FF),
                              borderRadius: BorderRadius.circular(9)),
                          child: Icon(icon, color: _purple, size: 23)),
                      const SizedBox(width: 12),
                      Expanded(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                            _text(title, bold: true, size: 13),
                            const SizedBox(height: 3),
                            _text(subtitle,
                                size: 12, color: const Color(0xFF686868)),
                          ])),
                      const Icon(Icons.chevron_right, size: 20),
                    ])))));
    return _quickActionsLocked ? Opacity(opacity: .45, child: action) : action;
  }

  Widget _booking(Map<String, dynamic> booking) {
    final status = booking['status']?.toString() ?? 'Upcoming';
    final color = switch (status) {
      'Ongoing' => Colors.green,
      'Canceled' => const Color(0xFF7D9291),
      'No Show' => Colors.redAccent,
      'Completed' => _purple,
      _ => Colors.orange
    };
    final date =
        DateTime.tryParse(booking['startsAt']?.toString() ?? '')?.toLocal();
    final bookingDate = booking['bookingDate']?.toString();
    final bookingTime = booking['bookingTime']?.toString();
    return Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Material(
            color: Colors.transparent,
            child: InkWell(
                borderRadius: BorderRadius.circular(22),
                onTap: () => _bookingDetails(booking),
                child: _panel(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      Row(children: [
                        Expanded(
                            child: _text(
                                booking['customerName']?.toString() ??
                                    'Customer',
                                bold: true)),
                        _badge(
                            status == 'Canceled' ? 'Cancelled' : status, color)
                      ]),
                      const SizedBox(height: 8),
                      _text(
                          '${booking['activity'] ?? _name}  |  ${bookingDate != null && bookingTime != null ? '$bookingDate  |  $bookingTime' : date == null ? '0' : DateFormat('dd MMM yyyy  |  hh:mm a').format(date)}',
                          color: Colors.grey,
                          size: 12),
                      const SizedBox(height: 12),
                      _text(
                          '${_currency.format(num.tryParse(booking['amount']?.toString() ?? '') ?? 0)}${booking['participants'] == null ? '' : '  |  ${booking['participants']} persons'}',
                          bold: true,
                          size: 16),
                    ])))));
  }

  void _bookingDetails(Map<String, dynamic> booking) {
    final status = booking['status']?.toString() ?? 'Upcoming';
    final date =
        DateTime.tryParse(booking['startsAt']?.toString() ?? '')?.toLocal();
    final displayDate = booking['bookingDate']?.toString() ??
        (date == null ? '0' : DateFormat('dd MMM yyyy').format(date));
    final displayTime = booking['bookingTime']?.toString() ??
        (date == null ? '0' : DateFormat('hh:mm a').format(date));
    showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
              insetPadding: const EdgeInsets.symmetric(horizontal: 22),
              backgroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(20)),
              titlePadding: const EdgeInsets.fromLTRB(24, 22, 12, 8),
              contentPadding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
              title: Row(children: [
                const Expanded(
                    child: Text('Booking details',
                        style: TextStyle(fontFamily: 'Satoshi', fontSize: 20))),
                IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close))
              ]),
              content: SingleChildScrollView(
                child: SizedBox(
                    width: double.maxFinite,
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      _detailSection('Customer information', [
                        (
                          'Full Name',
                          booking['customerName']?.toString() ?? 'Customer'
                        ),
                        (
                          'Phone Number',
                          booking['phone']?.toString() ?? 'Not available'
                        ),
                      ]),
                      const Divider(height: 30),
                      _detailSection('Booking information', [
                        (
                          'Booking ID',
                          (booking['bookingReference'] ??
                                  booking['booking_reference'] ??
                                  booking['public_code'] ??
                                  booking['reference'] ??
                                  'Not available')
                              .toString()
                        ),
                        ('Activity', booking['activity']?.toString() ?? _name),
                        ('Date', displayDate),
                        ('Time', displayTime),
                        (
                          'Participants',
                          '${booking['participants']?.toString() ?? '0'} people'
                        ),
                        (
                          'Booked On',
                          _formatBookingDate(
                              booking['bookedOn'] ?? booking['createdAt'])
                        ),
                      ]),
                      const Divider(height: 30),
                      _detailSection('Payment information', [
                        ('Payment Mode', _paymentLabel(booking['paymentMode'])),
                        (
                          'Total Amount',
                          _currency.format(num.tryParse(
                                  booking['amount']?.toString() ?? '') ??
                              0)
                        ),
                      ]),
                      const Divider(height: 30),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: _text('Manage Booking', bold: true, size: 16),
                      ),
                      const SizedBox(height: 14),
                      _bookingManagementActions(booking, status, context),
                    ])),
              ),
            ));
  }

  Widget _bookingManagementActions(
      Map<String, dynamic> booking, String status, BuildContext dialogContext) {
    final terminal = _terminalBookingLabel(status);
    if (terminal != null) {
      return Align(
        alignment: Alignment.centerLeft,
        child: _badge(
            terminal,
            terminal == 'Completed'
                ? _purple
                : terminal == 'No Show'
                    ? Colors.redAccent
                    : const Color(0xFF7D9291)),
      );
    }
    final startsAt = DateTime.tryParse(
            (booking['startsAt'] ?? booking['startTime'] ?? '').toString())
        ?.toLocal();
    final canCheckIn = startsAt == null ||
        !DateTime.now()
            .isBefore(startsAt.subtract(const Duration(minutes: 15)));
    final canManage =
        (status == 'Upcoming' || status == 'Pending Payment') && canCheckIn;
    return Row(children: [
      Expanded(
        child: OutlinedButton(
          onPressed: canManage && !_saving
              ? () => _patchBooking(booking, 'no-show', dialogContext)
              : null,
          style: OutlinedButton.styleFrom(
            foregroundColor: const Color(0xFFFF6262),
            disabledForegroundColor: const Color(0xFFBDBDBD),
            side: BorderSide(
                color: canManage && !_saving
                    ? const Color(0xFFFF6262)
                    : const Color(0xFFE0E0E0)),
            shape:
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            padding: const EdgeInsets.symmetric(vertical: 13),
          ),
          child: const Text('Mark No-show'),
        ),
      ),
      const SizedBox(width: 12),
      Expanded(
        child: ElevatedButton(
          onPressed: canManage && !_saving
              ? () => _patchBooking(booking, 'check-in', dialogContext)
              : null,
          style: ElevatedButton.styleFrom(
            backgroundColor: _purple,
            foregroundColor: Colors.white,
            elevation: 0,
            shape:
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            padding: const EdgeInsets.symmetric(vertical: 13),
          ),
          child: const Text('Check-in'),
        ),
      ),
    ]);
  }

  Future<void> _patchBooking(Map<String, dynamic> booking, String action,
      BuildContext dialogContext) async {
    if (_saving) return;
    final bookingId = booking['id']?.toString();
    if (bookingId == null || bookingId.isEmpty) return;
    setState(() => _saving = true);
    try {
      final response = await _client
          .patch(
            Uri.parse('$BASE_URL/bookings/$bookingId/$action'),
            headers: await _headers(),
          )
          .timeout(const Duration(seconds: 15));
      final body = jsonDecode(response.body);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception(body['message'] ?? 'Unable to update booking.');
      }
      if (mounted) Navigator.of(dialogContext).pop();
      await _load();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(error.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  String _formatBookingDate(dynamic value) {
    final parsed = DateTime.tryParse(value?.toString() ?? '')?.toLocal();
    return parsed == null
        ? 'Not available'
        : DateFormat('dd MMM yyyy').format(parsed);
  }

  String _paymentLabel(dynamic value) {
    final provider = value?.toString().trim() ?? '';
    if (provider.isEmpty) return 'Not available';
    if (provider.toLowerCase() == 'razorpay' ||
        provider.toLowerCase() == 'online') {
      return 'UPI';
    }
    return provider.toUpperCase();
  }

  Widget _detailSection(String title, List<(String, String)> items) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _text(title, bold: true, size: 16),
          const SizedBox(height: 18),
          for (var i = 0; i < items.length; i += 2)
            Padding(
                padding: EdgeInsets.only(bottom: i + 2 < items.length ? 18 : 0),
                child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(child: _detailItem(items[i].$1, items[i].$2)),
                      const SizedBox(width: 28),
                      Expanded(
                          child: i + 1 < items.length
                              ? _detailItem(items[i + 1].$1, items[i + 1].$2)
                              : const SizedBox.shrink()),
                    ])),
        ],
      );

  Widget _detailItem(String label, String value) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _text(label, color: Colors.grey, size: 13),
        const SizedBox(height: 5),
        label == 'Booking ID'
            ? Text(value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    fontFamily: 'Satoshi',
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF303030)))
            : _text(value, bold: true, size: 15),
      ]);

  Widget _statusPanel() => _panel(
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: _text('Activity Status', bold: true)),
          _badge(
              _active
                  ? 'ACTIV'
                  : _status == 'Inactive'
                      ? 'InACTIV'
                      : _status,
              _active
                  ? const Color(0xFF16A34A)
                  : _inReview
                      ? _inReviewColor
                      : const Color(0xFFE53935),
              filled: _inReview)
        ]),
        const SizedBox(height: 10),
        _active && _data['bookingAccept'] != false
            ? const Text.rich(
                TextSpan(
                  style: TextStyle(
                      fontFamily: 'Satoshi',
                      fontSize: 12,
                      fontWeight: FontWeight.w400,
                      color: Color(0xFF303030)),
                  children: [
                    TextSpan(text: 'This activity is '),
                    TextSpan(
                        text: 'ACTIV',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                    TextSpan(text: ' and accepting bookings.'),
                  ],
                ),
              )
            : _active
                ? const Text(
                    'This activity is active, but the venue is disabled by ACTIV Admin and cannot accept bookings until an admin activates the venue.',
                    style: TextStyle(
                        fontFamily: 'Satoshi',
                        fontSize: 12,
                        color: Color(0xFF303030)),
                  )
                : _status == 'Inactive'
                    ? const Text.rich(
                        TextSpan(
                          style: TextStyle(
                              fontFamily: 'Satoshi',
                              fontSize: 12,
                              fontWeight: FontWeight.w400,
                              color: Color(0xFF303030)),
                          children: [
                            TextSpan(text: 'This activity is '),
                            TextSpan(
                                text: 'InACTIV',
                                style: TextStyle(fontWeight: FontWeight.w700)),
                            TextSpan(text: ' and not accepting new bookings.'),
                          ],
                        ),
                      )
                    : _text(
                        'This activity is $_status and is not accepting bookings.',
                        size: 12),
        const SizedBox(height: 16),
        if (_active) ...[
          const Text.rich(
            TextSpan(
              style: TextStyle(
                  fontFamily: 'Satoshi',
                  fontSize: 12,
                  fontWeight: FontWeight.w400,
                  color: Color(0xFF303030)),
              children: [
                TextSpan(text: 'Go '),
                TextSpan(
                    text: 'InACTIV',
                    style: TextStyle(fontWeight: FontWeight.w700)),
                TextSpan(text: ' and temporarily stop accepting bookings.'),
              ],
            ),
          ),
          const SizedBox(height: 12),
          OutlinedButton(
              onPressed: _canControl && !_saving ? _showPauseReasonSheet : null,
              style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.redAccent,
                  side: const BorderSide(color: Colors.redAccent),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(6))),
              child: SizedBox(
                  height: 40,
                  child: Row(children: [
                    const Expanded(
                        child: Text('Activity Control',
                            style: TextStyle(fontFamily: 'Satoshi'))),
                    const Icon(Icons.keyboard_arrow_down)
                  ]))),
        ] else if (_canControl)
          _button(_saving ? 'Resuming...' : 'Resume Booking',
              _saving ? null : _resumeBooking),
        if (_canControl && !_active) ...[
          const SizedBox(height: 26),
          _text('What happens next?', bold: true),
          const SizedBox(height: 20),
          _effect(Icons.calendar_today_outlined,
              'Upcoming bookings will be blocked during in-activ period'),
          _effect(Icons.visibility_off_outlined,
              'Venue will be hidden from search & discovery'),
          _effect(
              Icons.notifications_none, 'ACTIV team may reach out if required'),
        ],
      ]));

  Future<void> _showPauseReasonSheet() async {
    await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.white,
        shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
        builder: (sheetContext) => StatefulBuilder(
            builder: (sheetContext, setSheetState) => SafeArea(
                  top: false,
                  child: Padding(
                    padding: EdgeInsets.fromLTRB(28, 12, 28,
                        22 + MediaQuery.viewInsetsOf(sheetContext).bottom),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Container(
                          width: 54,
                          height: 5,
                          decoration: BoxDecoration(
                              color: const Color(0xFFDADADA),
                              borderRadius: BorderRadius.circular(99))),
                      const SizedBox(height: 24),
                      Align(
                          alignment: Alignment.centerLeft,
                          child: _text('Select Pause Reason',
                              bold: true, size: 18)),
                      const SizedBox(height: 16),
                      Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                              color: Colors.white,
                              border: Border.all(color: _border),
                              borderRadius: BorderRadius.circular(10)),
                          child: Column(children: [
                            ..._reasons.map((reason) => Semantics(
                                selected: _reason == reason.$1,
                                button: true,
                                child: InkWell(
                                  borderRadius: BorderRadius.circular(8),
                                  onTap: _saving
                                      ? null
                                      : () {
                                          setSheetState(
                                              () => _reason = reason.$1);
                                          setState(() {});
                                        },
                                  child: Container(
                                      padding: const EdgeInsets.all(7),
                                      decoration: BoxDecoration(
                                          color: _reason == reason.$1
                                              ? const Color(0xFFF3E6FF)
                                              : Colors.white,
                                          borderRadius:
                                              BorderRadius.circular(8)),
                                      child: Row(children: [
                                        Container(
                                            width: 40,
                                            height: 40,
                                            decoration: BoxDecoration(
                                                color: _purple,
                                                borderRadius:
                                                    BorderRadius.circular(9)),
                                            child: Icon(reason.$3,
                                                color: Colors.white, size: 27)),
                                        const SizedBox(width: 12),
                                        Expanded(
                                            child: Column(
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                              _text(reason.$1,
                                                  bold: true, size: 14),
                                              const SizedBox(height: 2),
                                              _text(reason.$2,
                                                  size: 10,
                                                  color: Colors.grey.shade700),
                                            ])),
                                      ])),
                                ))),
                            if (_reason == 'Other') ...[
                              const SizedBox(height: 8),
                              TextField(
                                  controller: _otherReason,
                                  maxLength: 500,
                                  decoration: InputDecoration(
                                      hintText: 'Enter reason',
                                      counterText: '',
                                      filled: true,
                                      fillColor: Colors.white,
                                      contentPadding:
                                          const EdgeInsets.symmetric(
                                              horizontal: 12, vertical: 12),
                                      border: OutlineInputBorder(
                                          borderRadius:
                                              BorderRadius.circular(8),
                                          borderSide: const BorderSide(
                                              color: _border)))),
                            ],
                          ])),
                      const SizedBox(height: 22),
                      Row(children: [
                        Expanded(
                            child: OutlinedButton(
                                onPressed: _saving
                                    ? null
                                    : () => Navigator.pop(sheetContext),
                                style: OutlinedButton.styleFrom(
                                    backgroundColor: const Color(0xFFFFF8DC),
                                    foregroundColor: Colors.black,
                                    minimumSize: const Size(0, 56),
                                    side: const BorderSide(color: Colors.black),
                                    shape: RoundedRectangleBorder(
                                        borderRadius:
                                            BorderRadius.circular(10))),
                                child: const Text('Cancel',
                                    style: TextStyle(fontFamily: 'Satoshi')))),
                        const SizedBox(width: 20),
                        Expanded(
                            flex: 2,
                            child: _button(
                                _saving ? 'Pausing...' : 'Pause Booking',
                                _saving
                                    ? null
                                    : () {
                                        Navigator.pop(sheetContext);
                                        _pause();
                                      }))
                      ]),
                    ]),
                  ),
                )));
  }

  Widget _effect(IconData icon, String text) => Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Row(children: [
        Container(
            width: 30,
            height: 30,
            decoration: BoxDecoration(
                color: const Color(0xFFF1F8E8),
                borderRadius: BorderRadius.circular(6)),
            child: Icon(icon, size: 22)),
        const SizedBox(width: 14),
        Expanded(child: _text(text, size: 12))
      ]));

  Widget _deletePanel() {
    final panel = Material(
        color: const Color(0xFFFFF6F6),
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(8),
            side: const BorderSide(color: Colors.redAccent)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
            onTap: _saving || _loading || _error != null || _deleteLocked
                ? null
                : _delete,
            child: Padding(
                padding: const EdgeInsets.all(16),
                child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(Icons.delete_outline,
                          color: Colors.redAccent, size: 28),
                      const SizedBox(width: 16),
                      Expanded(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                            _text('Delete Activity',
                                color: Colors.redAccent, size: 18, bold: true),
                            const SizedBox(height: 12),
                            _text('This will stop new bookings immediately.',
                                size: 13, color: Colors.grey.shade700),
                            const SizedBox(height: 6),
                            _text('Existing bookings will be honored.',
                                size: 13, color: Colors.grey.shade700),
                          ])),
                      const Icon(Icons.chevron_right, color: Colors.redAccent),
                    ]))));
    return _deleteLocked ? Opacity(opacity: .45, child: panel) : panel;
  }
}

Widget _text(String text,
        {double size = 14,
        bool bold = false,
        Color color = const Color(0xFF303030)}) =>
    Text(text,
        style: TextStyle(
            fontFamily: 'Satoshi',
            fontSize: size,
            fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
            color: color));
Widget _panel({required Widget child}) => Container(
    width: double.infinity,
    padding: const EdgeInsets.all(18),
    decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: _border)),
    child: child);
Widget _badge(String text, Color color, {bool filled = false}) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
    decoration: BoxDecoration(
        color: filled ? color : color.withValues(alpha: .16),
        borderRadius: BorderRadius.circular(20)),
    child: _text(text,
        size: 11, color: filled ? Colors.white : color, bold: true));
Widget _button(String label, VoidCallback? onPressed) => SizedBox(
    height: 48,
    width: double.infinity,
    child: ElevatedButton(
        onPressed: onPressed,
        style: ElevatedButton.styleFrom(
            backgroundColor: Colors.black,
            foregroundColor: const Color(0xFFD8F34A),
            shape:
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(8))),
        child: Text(label,
            style: const TextStyle(fontFamily: 'Satoshi', fontSize: 15))));

// Keep the existing slot and pricing editors while selecting this activity's data.
class _ActivityClient extends http.BaseClient {
  _ActivityClient(this.client, this.venueId, this.categoryId);
  final http.Client client;
  final String venueId, categoryId;
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final response = await client.send(request);
    if (request.method != 'GET' ||
        request.url.toString() != MY_APPROVED_VENUES_URL ||
        response.statusCode != 200) {
      return response;
    }
    final body = jsonDecode(await response.stream.bytesToString())
        as Map<String, dynamic>;
    body['data'] = [
      for (final venue in (body['data'] as List).whereType<Map>())
        if (venue['id']?.toString() == venueId)
          {
            ...venue,
            'services': [
              for (final service
                  in (venue['services'] as List? ?? []).whereType<Map>())
                if (service['categoryId']?.toString() == categoryId) service
            ],
            'availability': {
              if ((venue['availability'] as Map?)?.containsKey(categoryId) ==
                  true)
                categoryId: venue['availability'][categoryId]
            },
          }
    ];
    return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode(body))), 200,
        headers: response.headers);
  }
}

class _BookingsPage extends StatefulWidget {
  const _BookingsPage({
    required this.bookings,
    required this.activityName,
    required this.currency,
    required this.onBookingAction,
  });

  final List<Map<String, dynamic>> bookings;
  final String activityName;
  final NumberFormat currency;
  final Future<void> Function(Map<String, dynamic> booking, String action,
      BuildContext dialogContext) onBookingAction;

  @override
  State<_BookingsPage> createState() => _BookingsPageState();
}

class _BookingsPageState extends State<_BookingsPage> {
  final _search = TextEditingController();
  String _tab = 'All';

  String _bookingDisplayReference(Map<String, dynamic> booking) {
    final value = booking['bookingReference'] ??
        booking['booking_reference'] ??
        booking['public_code'] ??
        booking['reference'];
    if (value != null && value.toString().trim().isNotEmpty) {
      return value.toString();
    }
    return 'Not available';
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  List<Map<String, dynamic>> get _filtered {
    final now = DateTime.now();
    final query = _search.text.trim().toLowerCase();
    return widget.bookings.where((booking) {
      final startsAt =
          DateTime.tryParse(booking['startsAt']?.toString() ?? '')?.toLocal();
      final status = booking['status']?.toString() ?? 'Upcoming';
      final isPast = startsAt != null && startsAt.isBefore(now) ||
          ['Completed', 'Canceled', 'No Show'].contains(status);
      final tabMatch = switch (_tab) {
        'Upcoming' => !isPast,
        'Past' => isPast,
        _ => true,
      };
      if (!tabMatch) return false;
      if (query.isEmpty) return true;
      final haystack = [
        booking['bookingReference'],
        booking['booking_reference'],
        booking['id'],
        booking['customerName'],
        booking['activity'],
        status,
      ].map((item) => item?.toString().toLowerCase() ?? '').join(' ');
      return haystack.contains(query);
    }).toList();
  }

  int get _completedCount => widget.bookings
      .where((booking) => booking['status']?.toString() == 'Completed')
      .length;

  num get _revenue => widget.bookings.fold<num>(
      0,
      (sum, booking) =>
          sum + (num.tryParse(booking['amount']?.toString() ?? '') ?? 0));

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: _background,
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: ListView(
                padding: const EdgeInsets.fromLTRB(28, 28, 28, 32),
                children: [
                  Row(children: [
                    Material(
                        color: Colors.white,
                        shape: const CircleBorder(),
                        elevation: 2,
                        child: IconButton(
                            onPressed: () => Navigator.pop(context),
                            icon: const Icon(Icons.arrow_back, size: 22))),
                    const SizedBox(width: 18),
                    Expanded(
                        child: _text('Manage bookings', bold: true, size: 22)),
                  ]),
                  const SizedBox(height: 30),
                  Row(children: [
                    Expanded(
                        child: _summaryCard(
                            'Total Bookings',
                            widget.bookings.length.toString(),
                            Icons.calendar_today_outlined)),
                    const SizedBox(width: 18),
                    Expanded(
                        child: _summaryCard(
                            'Total Revenue',
                            widget.currency.format(_revenue),
                            Icons.currency_rupee,
                            iconColor: _purple)),
                  ]),
                  const SizedBox(height: 18),
                  FractionallySizedBox(
                      widthFactor: .5,
                      alignment: Alignment.centerLeft,
                      child: _summaryCard(
                          'Completed',
                          _completedCount.toString(),
                          Icons.check_circle_outline,
                          iconColor: Colors.green)),
                  const SizedBox(height: 24),
                  _tabs(),
                  const SizedBox(height: 18),
                  _searchField(),
                  const SizedBox(height: 56),
                  if (_filtered.isEmpty)
                    Center(
                        child: _text('No bookings found.',
                            color: Colors.grey.shade600, size: 14))
                  else
                    ..._filtered
                        .map((booking) => _bookingCard(context, booking)),
                ],
              ),
            ),
          ),
        ),
      );

  Widget _summaryCard(String title, String value, IconData icon,
          {Color iconColor = const Color(0xFF202124)}) =>
      Container(
          height: 124,
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
              color: Colors.white,
              border: Border.all(color: _border),
              borderRadius: BorderRadius.circular(16)),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: _text(title, size: 14)),
              Icon(icon, color: iconColor, size: 22),
            ]),
            const Spacer(),
            _text(value, bold: true, size: 24),
          ]));

  Widget _tabs() => Container(
      height: 64,
      padding: const EdgeInsets.all(5),
      decoration: BoxDecoration(
          color: Colors.white,
          border: Border.all(color: _border),
          borderRadius: BorderRadius.circular(12)),
      child: Row(
          children: ['All', 'Upcoming', 'Past']
              .map((tab) => Expanded(
                      child: InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: () => setState(() => _tab = tab),
                    child: Container(
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                            color: _tab == tab ? _purple : Colors.transparent,
                            borderRadius: BorderRadius.circular(8)),
                        child: _text(tab,
                            bold: _tab == tab,
                            color: _tab == tab ? Colors.white : Colors.black,
                            size: 15)),
                  )))
              .toList()));

  Widget _searchField() => TextField(
      controller: _search,
      onChanged: (_) => setState(() {}),
      style: const TextStyle(fontFamily: 'Satoshi', fontSize: 14),
      decoration: InputDecoration(
          hintText: 'Search by name, booking id...',
          hintStyle: const TextStyle(fontFamily: 'Satoshi', color: Colors.grey),
          prefixIcon: const Icon(Icons.search, color: Colors.grey),
          filled: true,
          fillColor: Colors.white,
          contentPadding: const EdgeInsets.symmetric(vertical: 16),
          enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(color: _border)),
          focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(color: _purple))));

  Widget _bookingCard(BuildContext context, Map<String, dynamic> booking) {
    final status = booking['status']?.toString() ?? 'Upcoming';
    final date =
        DateTime.tryParse(booking['startsAt']?.toString() ?? '')?.toLocal();
    final bookingDate = booking['bookingDate']?.toString();
    final bookingTime = booking['bookingTime']?.toString();
    final color = switch (status) {
      'Ongoing' => const Color(0xFF2EB944),
      'Canceled' => const Color(0xFF7D9291),
      'No Show' => Colors.redAccent,
      'Completed' => _purple,
      _ => Colors.orange,
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _showDetails(context, booking),
          child: Padding(
            padding: const EdgeInsets.all(18),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                    child: _text(
                        booking['customerName']?.toString() ?? 'Customer',
                        bold: true,
                        size: 16)),
                _badge(status == 'Canceled' ? 'Cancelled' : status, color),
              ]),
              const SizedBox(height: 10),
              _text(
                  '${widget.activityName}  |  ${bookingDate != null && bookingTime != null ? '$bookingDate  |  $bookingTime' : date == null ? '0' : DateFormat('dd MMM yyyy  |  hh:mm a').format(date)}',
                  color: Colors.grey,
                  size: 13,
                  bold: true),
              const SizedBox(height: 14),
              _text(
                  '${widget.currency.format(num.tryParse(booking['amount']?.toString() ?? '') ?? 0)}  |  ${booking['participants']?.toString() ?? '0'} persons',
                  bold: true,
                  size: 18),
            ]),
          ),
        ),
      ),
    );
  }

  void _showDetails(BuildContext context, Map<String, dynamic> booking) {
    final date =
        DateTime.tryParse(booking['startsAt']?.toString() ?? '')?.toLocal();
    showDialog<void>(
        context: context,
        builder: (dialogContext) => AlertDialog(
              insetPadding: const EdgeInsets.symmetric(horizontal: 22),
              backgroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(20)),
              title: Row(children: [
                const Expanded(
                    child: Text('Booking details',
                        style: TextStyle(fontFamily: 'Satoshi', fontSize: 20))),
                IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close))
              ]),
              content: SizedBox(
                  width: double.maxFinite,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    _bookingDetailSection('Customer information', [
                      (
                        'Full Name',
                        booking['customerName']?.toString() ?? 'Customer'
                      ),
                      (
                        'Phone Number',
                        booking['phone']?.toString() ?? 'Not available'
                      ),
                    ]),
                    const Divider(height: 30),
                    _bookingDetailSection('Booking information', [
                      ('Booking ID', _bookingDisplayReference(booking)),
                      ('Activity', widget.activityName),
                      (
                        'Date',
                        booking['bookingDate']?.toString() ??
                            (date == null
                                ? '0'
                                : DateFormat('dd MMM yyyy').format(date))
                      ),
                      (
                        'Time',
                        booking['bookingTime']?.toString() ??
                            (date == null
                                ? '0'
                                : DateFormat('hh:mm a').format(date))
                      ),
                      (
                        'Participants',
                        '${booking['participants']?.toString() ?? '0'} people'
                      ),
                      (
                        'Booked On',
                        _formatBookingDate(
                            booking['bookedOn'] ?? booking['createdAt'])
                      ),
                    ]),
                    const Divider(height: 30),
                    _bookingDetailSection('Payment information', [
                      (
                        'Payment Mode',
                        booking['paymentMode']?.toString() ?? 'Not available'
                      ),
                      (
                        'Total Amount',
                        widget.currency.format(
                            num.tryParse(booking['amount']?.toString() ?? '') ??
                                0)
                      ),
                    ]),
                    const Divider(height: 30),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: _text('Manage Booking', bold: true, size: 16),
                    ),
                    const SizedBox(height: 14),
                    (() {
                      final status =
                          booking['status']?.toString() ?? 'Upcoming';
                      final terminal = _terminalBookingLabel(status);
                      if (terminal != null) {
                        return Align(
                          alignment: Alignment.centerLeft,
                          child: _badge(
                              terminal,
                              terminal == 'Completed'
                                  ? _purple
                                  : terminal == 'No Show'
                                      ? Colors.redAccent
                                      : const Color(0xFF7D9291)),
                        );
                      }
                      final startsAt = DateTime.tryParse((booking['startsAt'] ??
                                  booking['startTime'] ??
                                  '')
                              .toString())
                          ?.toLocal();
                      final canCheckIn = startsAt == null ||
                          !DateTime.now().isBefore(
                              startsAt.subtract(const Duration(minutes: 15)));
                      final canManage = (status == 'Upcoming' ||
                              status == 'Pending Payment') &&
                          canCheckIn;
                      return Row(children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: canManage
                                ? () => widget.onBookingAction(
                                    booking, 'no-show', dialogContext)
                                : null,
                            style: OutlinedButton.styleFrom(
                              padding: EdgeInsets.zero,
                              foregroundColor: const Color(0xFFFF6262),
                              disabledForegroundColor: const Color(0xFFBDBDBD),
                              side: BorderSide(
                                  color: canManage
                                      ? const Color(0xFFFF6262)
                                      : const Color(0xFFE0E0E0)),
                              shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(10)),
                            ),
                            child: const Text('Mark No-show',
                                textAlign: TextAlign.center),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: ElevatedButton(
                            onPressed: canManage
                                ? () => widget.onBookingAction(
                                    booking, 'check-in', dialogContext)
                                : null,
                            style: ElevatedButton.styleFrom(
                              backgroundColor: _purple,
                              foregroundColor: Colors.white,
                              elevation: 0,
                              shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(10)),
                            ),
                            child: const Text('Check-in'),
                          ),
                        ),
                      ]);
                    })(),
                  ])),
            ));
  }

  String _formatBookingDate(dynamic value) {
    final parsed = DateTime.tryParse(value?.toString() ?? '')?.toLocal();
    return parsed == null
        ? 'Not available'
        : DateFormat('dd MMM yyyy').format(parsed);
  }

  Widget _bookingDetailSection(String title, List<(String, String)> items) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _text(title, bold: true, size: 16),
        const SizedBox(height: 18),
        for (var i = 0; i < items.length; i += 2)
          Padding(
              padding: EdgeInsets.only(bottom: i + 2 < items.length ? 18 : 0),
              child:
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(child: _bookingDetailItem(items[i].$1, items[i].$2)),
                const SizedBox(width: 28),
                Expanded(
                    child: i + 1 < items.length
                        ? _bookingDetailItem(items[i + 1].$1, items[i + 1].$2)
                        : const SizedBox.shrink()),
              ])),
      ]);

  Widget _bookingDetailItem(String label, String value) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _text(label, size: 13, color: Colors.grey),
        const SizedBox(height: 5),
        label == 'Booking ID'
            ? Text(value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    fontFamily: 'Satoshi',
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF303030)))
            : _text(value, bold: true, size: 15),
      ]);
}

class _ReviewsPage extends StatelessWidget {
  const _ReviewsPage({required this.activityName, required this.reviews});

  final String activityName;
  final List<Map<String, dynamic>> reviews;

  double get rating {
    if (reviews.isEmpty) return 0;
    final total = reviews.fold<num>(
        0,
        (sum, review) =>
            sum + (num.tryParse(review['rating']?.toString() ?? '') ?? 0));
    return total / reviews.length;
  }

  Map<int, int> get _ratingCounts => {
        for (var star = 1; star <= 5; star++)
          star: reviews
              .where((review) =>
                  (num.tryParse(review['rating']?.toString() ?? '') ?? 0) ==
                  star)
              .length,
      };

  String _reviewValue(Map<String, dynamic> review, String key,
          [String fallback = '']) =>
      review[key]?.toString().trim().isNotEmpty == true
          ? review[key].toString()
          : fallback;

  String _reviewAge(Map<String, dynamic> review) {
    final created = DateTime.tryParse(_reviewValue(review, 'createdAt'));
    if (created == null) return _reviewValue(review, 'createdAgo');
    final days = DateTime.now().difference(created.toLocal()).inDays;
    if (days == 0) return 'Just now';
    return '$days ${days == 1 ? 'Day' : 'Days'} Ago';
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: _background,
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: ListView(
                padding: const EdgeInsets.fromLTRB(24, 48, 24, 32),
                children: [
                  Row(children: [
                    Material(
                        color: Colors.white,
                        shape: const CircleBorder(),
                        elevation: 1,
                        child: IconButton(
                            tooltip: 'Back',
                            onPressed: () => Navigator.pop(context),
                            icon: const Icon(Icons.arrow_back, size: 20))),
                    const SizedBox(width: 12),
                    Expanded(
                        child:
                            _text('Reviews & Ratings', bold: true, size: 24)),
                  ]),
                  const SizedBox(height: 24),
                  _text(activityName, bold: true, size: 16),
                  const SizedBox(height: 14),
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    SizedBox(
                        width: 134,
                        height: 120,
                        child: _reviewPanel(
                            child: Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                              _text(rating.toStringAsFixed(1),
                                  bold: true, size: 36),
                              Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: List.generate(
                                      5,
                                      (i) => Icon(
                                          i < rating.round()
                                              ? Icons.star
                                              : Icons.star_border,
                                          color: const Color(0xFFD8F34A),
                                          size: 18))),
                              const SizedBox(height: 6),
                              _text('(${reviews.length} Review)', size: 12),
                            ]))),
                    const SizedBox(width: 14),
                    Expanded(child: _ratingBars()),
                  ]),
                  const SizedBox(height: 16),
                  if (reviews.isEmpty)
                    Center(child: _text('No reviews yet', color: Colors.grey))
                  else
                    ...reviews.map(_reviewCard),
                ],
              ),
            ),
          ),
        ),
      );

  Widget _ratingBars() => Column(
        children: [
          for (var star = 5; star >= 1; star--)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(children: [
                SizedBox(
                    width: 16, child: _text('$star', bold: true, size: 14)),
                const Icon(Icons.star, size: 14, color: Color(0xFF202124)),
                const SizedBox(width: 4),
                Expanded(
                    child: ClipRRect(
                        borderRadius: BorderRadius.circular(3),
                        child: LinearProgressIndicator(
                            minHeight: 5,
                            value: reviews.isEmpty
                                ? 0
                                : _ratingCounts[star]! / reviews.length,
                            backgroundColor: Colors.white,
                            color: const Color(0xFFD8F34A)))),
                const SizedBox(width: 4),
                SizedBox(
                    width: 30,
                    child: _text(
                        '${reviews.isEmpty ? 0 : ((_ratingCounts[star]! / reviews.length) * 100).round()}%',
                        size: 10)),
              ]),
            )
        ],
      );

  Widget _reviewCard(Map<String, dynamic> review) => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: _reviewPanel(
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const CircleAvatar(
                radius: 12,
                backgroundColor: Color(0xFFD9D9D9),
                child: Icon(Icons.person, color: Colors.white, size: 16)),
            const SizedBox(width: 8),
            Expanded(
                child: _text(_reviewValue(review, 'name', 'Customer'),
                    bold: true, size: 13)),
            _text(_reviewAge(review), size: 9, color: Colors.black87),
          ]),
          const SizedBox(height: 5),
          Row(
              children: List.generate(
                  5,
                  (i) => Icon(
                      i <
                              (num.tryParse(
                                      review['rating']?.toString() ?? '') ??
                                  0)
                          ? Icons.star
                          : Icons.star_border,
                      color: const Color(0xFFD8F34A),
                      size: 14))),
          const SizedBox(height: 5),
          _text(_reviewValue(review, 'body', _reviewValue(review, 'comment')),
              size: 12),
        ])),
      );

  Widget _reviewPanel({required Widget child}) => Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: _border)),
      child: child);
}

class _ImagesPage extends StatefulWidget {
  const _ImagesPage(
      {required this.activityName,
      required this.load,
      required this.upload,
      required this.remove,
      required this.cover,
      required this.saveCover,
      required this.imageUrl});
  final String activityName;
  final List<String> Function() load;
  final Future<void> Function() upload;
  final Future<void> Function(String) remove;
  final String? Function() cover;
  final Future<void> Function(String) saveCover;
  final String Function(String) imageUrl;
  @override
  State<_ImagesPage> createState() => _ImagesPageState();
}

class _ImagesPageState extends State<_ImagesPage> {
  bool _busy = false;
  late List<String> _images;
  String? _savedCover;
  String? _dragging;
  Offset? _dragPosition;
  Timer? _dragScroll;
  final _scroll = ScrollController();
  final _scrollKey = GlobalKey();

  @override
  void initState() {
    super.initState();
    _images = widget.load().toSet().toList();
    _savedCover = widget.cover() ?? _images.firstOrNull;
    if (_images.remove(_savedCover)) _images.insert(0, _savedCover!);
  }

  @override
  void dispose() {
    _dragScroll?.cancel();
    _scroll.dispose();
    super.dispose();
  }

  void _refreshImages() {
    final latest = widget.load().toSet();
    _images = [
      ..._images.where(latest.contains),
      ...latest.where((url) => !_images.contains(url)),
    ];
    _savedCover = widget.cover() ?? latest.firstOrNull;
  }

  void _moveImage(String url, String target) {
    if (_busy || url == target) return;
    final from = _images.indexOf(url);
    final to = _images.indexOf(target);
    if (from < 0 || to < 0) return;
    setState(() {
      _images.removeAt(from);
      _images.insert(to, url);
    });
  }

  void _startDrag(String url) {
    setState(() => _dragging = url);
    _dragScroll?.cancel();
    _dragScroll = Timer.periodic(const Duration(milliseconds: 40), (_) {
      final box = _scrollKey.currentContext?.findRenderObject();
      if (!mounted ||
          !_scroll.hasClients ||
          box is! RenderBox ||
          _dragPosition == null) {
        return;
      }
      final y = box.globalToLocal(_dragPosition!).dy;
      final delta = y < 72
          ? -20.0
          : y > box.size.height - 72
              ? 20.0
              : 0.0;
      if (delta == 0) return;
      final next = (_scroll.offset + delta)
          .clamp(0.0, _scroll.position.maxScrollExtent)
          .toDouble();
      if (next != _scroll.offset) _scroll.jumpTo(next);
    });
  }

  void _endDrag() {
    _dragScroll?.cancel();
    _dragPosition = null;
    if (mounted) setState(() => _dragging = null);
  }

  Future<void> _save() async {
    if (_busy || _dragging != null) return;
    setState(() => _busy = true);
    try {
      final cover = _images.firstOrNull;
      if (cover != null && cover != _savedCover) await widget.saveCover(cover);
      if (mounted) Navigator.pop(context);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            behavior: SnackBarBehavior.floating,
            margin: EdgeInsets.fromLTRB(16, 0, 16, 100),
            content:
                Text('Unable to save the cover photo. Please try again.')));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy || _dragging != null) return;
    setState(() => _busy = true);
    try {
      await action();
      if (mounted) _refreshImages();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      backgroundColor: _background,
      body: Column(children: [
        if (_busy) const LinearProgressIndicator(),
        Expanded(
            child: SafeArea(
                bottom: false,
                child: ListView(
                  key: _scrollKey,
                  controller: _scroll,
                  padding: const EdgeInsets.fromLTRB(28, 32, 28, 24),
                  children: [
                    SizedBox(
                      height: 52,
                      child: Stack(alignment: Alignment.center, children: [
                        Align(
                            alignment: Alignment.centerLeft,
                            child: Material(
                                color: Colors.white,
                                shape: const CircleBorder(),
                                elevation: 2,
                                child: IconButton(
                                    tooltip: 'Back',
                                    onPressed: _busy
                                        ? null
                                        : () => Navigator.pop(context),
                                    icon: const Icon(Icons.arrow_back,
                                        size: 24)))),
                        IgnorePointer(
                          child: Center(
                            child: Padding(
                              padding:
                                  const EdgeInsets.symmetric(horizontal: 52),
                              child: FittedBox(
                                  fit: BoxFit.scaleDown,
                                  child: _text('Update Images',
                                      bold: true, size: 28)),
                            ),
                          ),
                        ),
                      ]),
                    ),
                    const SizedBox(height: 36),
                    Row(children: [
                      Expanded(
                          child:
                              _text(widget.activityName, bold: true, size: 30)),
                      Material(
                          color: Colors.white,
                          shape: const CircleBorder(),
                          elevation: 4,
                          child: IconButton(
                              tooltip: 'Upload images',
                              onPressed:
                                  _busy ? null : () => _run(widget.upload),
                              icon: const Icon(Icons.add,
                                  color: _purple, size: 30))),
                    ]),
                    const SizedBox(height: 8),
                    _text("Upload this activity's images", size: 17),
                    const SizedBox(height: 8),
                    _text(
                        '${_images.length} / 12 Images Uploaded'
                        '${_images.length > 12 ? ' - remove ${_images.length - 12}' : ''}',
                        size: 15,
                        color:
                            _images.length > 12 ? Colors.redAccent : _purple),
                    const SizedBox(height: 12),
                    _text(
                        'Long press and drag a photo to the first position to set it as cover.',
                        size: 13,
                        color: Colors.black54),
                    const SizedBox(height: 20),
                    if (_images.isEmpty)
                      Padding(
                          padding: const EdgeInsets.only(top: 80),
                          child: Center(
                              child:
                                  _text('No images yet', color: Colors.grey)))
                    else
                      GridView.builder(
                          shrinkWrap: true,
                          physics: const NeverScrollableScrollPhysics(),
                          gridDelegate:
                              const SliverGridDelegateWithFixedCrossAxisCount(
                                  crossAxisCount: 2,
                                  mainAxisSpacing: 18,
                                  crossAxisSpacing: 18,
                                  childAspectRatio: .78),
                          itemCount: _images.length,
                          itemBuilder: (_, i) {
                            final url = _images[i];
                            return DragTarget<String>(
                              key: ValueKey('activity-image-$url'),
                              onWillAcceptWithDetails: (details) =>
                                  !_busy && details.data != url,
                              onAcceptWithDetails: (details) =>
                                  _moveImage(details.data, url),
                              builder: (_, candidates, __) => LayoutBuilder(
                                builder: (_, bounds) {
                                  final tile = _imageSlot(url, isCover: i == 0);
                                  return LongPressDraggable<String>(
                                    data: url,
                                    maxSimultaneousDrags:
                                        _busy || _dragging != null ? 0 : 1,
                                    onDragStarted: () => _startDrag(url),
                                    onDragUpdate: (details) =>
                                        _dragPosition = details.globalPosition,
                                    onDragEnd: (_) => _endDrag(),
                                    feedback: SizedBox(
                                        width: bounds.maxWidth,
                                        height: bounds.maxHeight,
                                        child: Material(
                                            color: Colors.transparent,
                                            elevation: 8,
                                            borderRadius:
                                                BorderRadius.circular(18),
                                            child: _imageSlot(url,
                                                controls: false))),
                                    childWhenDragging:
                                        Opacity(opacity: .3, child: tile),
                                    child: DecoratedBox(
                                        decoration: BoxDecoration(
                                            borderRadius:
                                                BorderRadius.circular(18),
                                            border: candidates.isEmpty
                                                ? null
                                                : Border.all(
                                                    color: _purple, width: 3)),
                                        child: Padding(
                                            padding: EdgeInsets.all(
                                                candidates.isEmpty ? 0 : 3),
                                            child: tile)),
                                  );
                                },
                              ),
                            );
                          }),
                  ],
                ))),
        SafeArea(
            top: false,
            child: Padding(
                padding: const EdgeInsets.all(20),
                child: _button('Save Changes',
                    _busy || _dragging != null ? null : _save))),
      ]));

  Widget _imageSlot(String url, {bool isCover = false, bool controls = true}) =>
      Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned.fill(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(18),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: const Color(0xFFE1E7D2)),
                ),
                child: Image.network(
                  widget.imageUrl(url),
                  fit: BoxFit.cover,
                  alignment: Alignment.center,
                  errorBuilder: (_, __, ___) => const Center(
                    child: Icon(
                      Icons.image_outlined,
                      size: 34,
                      color: Color(0xFF202124),
                    ),
                  ),
                ),
              ),
            ),
          ),
          if (isCover)
            Positioned(
                left: 8,
                bottom: 8,
                child: Container(
                  key: ValueKey('activity-cover-$url'),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                      color: Colors.black87,
                      borderRadius: BorderRadius.circular(8)),
                  child: const Text('Cover photo',
                      style: TextStyle(color: Colors.white, fontSize: 12)),
                )),
          if (controls)
            Positioned(
              top: 8,
              right: 8,
              child: Material(
                color: const Color(0xFF7450B6),
                shape: const CircleBorder(),
                elevation: 3,
                child: IconButton(
                  tooltip: 'Remove image',
                  style: IconButton.styleFrom(
                    foregroundColor: Colors.white,
                    fixedSize: const Size.square(42),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  onPressed:
                      _busy ? null : () => _run(() => widget.remove(url)),
                  icon: const Icon(Icons.delete_outline, size: 24),
                ),
              ),
            ),
        ],
      );
}
