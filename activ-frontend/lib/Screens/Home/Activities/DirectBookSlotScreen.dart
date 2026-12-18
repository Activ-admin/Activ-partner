import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import '../../../Utills/performance_logger.dart';
import '../../../Utills/slot_expiry.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';

import '../../../Beans/activity_model.dart';
import 'WalkInBookingSuccessScreen.dart';
import '../../../api_calling/api_constant.dart';
import '../../../api_calling/api_request.dart';

const _background = Color(0xFFF0F6D2);
const _purple = Color(0xFFA536F5);
const _border = Color(0xFFDCE2E5);
const _lime = Color(0xFFD8F34A);

PageRoute<T> _slideRoute<T>({required WidgetBuilder builder}) =>
    PageRouteBuilder<T>(
      pageBuilder: (context, _, __) => builder(context),
      transitionDuration: const Duration(milliseconds: 220),
      reverseTransitionDuration: const Duration(milliseconds: 200),
      transitionsBuilder: (_, animation, __, child) => SlideTransition(
        position: Tween<Offset>(
          begin: const Offset(1, 0),
          end: Offset.zero,
        ).animate(CurvedAnimation(parent: animation, curve: Curves.easeOut)),
        child: child,
      ),
    );

class DirectBookSlotScreen extends StatefulWidget {
  const DirectBookSlotScreen({
    super.key,
    required this.activity,
    required this.activityData,
    required this.venueId,
    required this.venueName,
    this.client,
    this.now,
  });

  final ActivityModel activity;
  final Map<String, dynamic> activityData;
  final String venueId;
  final String venueName;
  final http.Client? client;
  final DateTime Function()? now;

  @override
  State<DirectBookSlotScreen> createState() => _DirectBookSlotScreenState();
}

class _DirectBookSlotScreenState extends State<DirectBookSlotScreen>
    with WidgetsBindingObserver {
  Timer? _expiryTimer;
  DateTime _now() => widget.now?.call() ?? DateTime.now();
  bool _hasEnded(_BookableSlot slot) =>
      slotHasEnded(_selectedDate, slot.startTime, slot.endTime, _now());
  late DateTime _selectedDate;
  late String _selectedCourt;
  final List<_BookableSlot> _selectedSlots = [];
  final bool _saving = false;
  bool _loadingSlots = false;
  String? _slotError;
  List<_BookableSlot>? _serverSlots;
  List<String>? _serverCourts;
  int _slotLoadGeneration = 0;

  String get _activityName =>
      widget.activityData['name']?.toString() ?? widget.activity.title;

  String get _serviceId =>
      widget.activityData['id']?.toString() ??
      widget.activityData['activityId']?.toString() ??
      widget.activity.activityId;

  List<String> get _courts {
    if (_serverCourts != null && _serverCourts!.isNotEmpty) {
      return _serverCourts!;
    }
    final count = int.tryParse(widget.activity.numberOfCourt) ??
        int.tryParse(widget.activityData['numberOfCourt']?.toString() ?? '') ??
        int.tryParse(
            widget.activityData['number_of_court']?.toString() ?? '') ??
        1;
    final spec = (widget.activityData['matchFormat'] ??
            widget.activityData['turfSize'] ??
            widget.activityData['courtSize'] ??
            widget.activityData['courtType'])
        ?.toString()
        .trim();
    final suffix = spec != null && spec.isNotEmpty ? ' ($spec)' : '';
    return List.generate(count < 1 ? 1 : count,
        (index) => 'Court ${(index + 1).toString().padLeft(2, '0')}$suffix');
  }

  List<_BookableSlot> get _slots {
    if (_serverSlots != null) {
      return _serverSlots!.where((slot) => !_hasEnded(slot)).toList();
    }
    final day = DateFormat('EEEE').format(_selectedDate).toLowerCase();
    final raw = _readTimingForSelectedActivity();
    final matches = <_BookableSlot>[];

    if (raw is Map) {
      matches.addAll(_slotsFromDayMap(raw, day));
    } else if (raw is List) {
      for (final entry in raw.whereType<Map>()) {
        if (entry['day']?.toString().toLowerCase() == day) {
          matches.addAll(_slotsFromList(entry['slots']));
        }
      }
    }

    return matches.where((slot) => !_hasEnded(slot)).toList();
  }

  String get _courtLabel {
    if (_courts.contains(_selectedCourt)) return _selectedCourt;
    final name = _selectedCourt.replaceFirst(RegExp(r'\s+\([^()]*\)$'), '');
    return _courts.firstWhere(
      (court) => court == name || court.startsWith('$name ('),
      orElse: () => _selectedCourt,
    );
  }

  List<_BookableSlot> _slotsFromDayMap(Map value, String day) {
    final directDay = value.entries
        .where((entry) => entry.key.toString().toLowerCase() == day)
        .expand((entry) => _slotsFromList(entry.value))
        .toList();
    if (directDay.isNotEmpty) return directDay;

    return value.values
        .whereType<Map>()
        .expand((nested) => _slotsFromDayMap(nested, day))
        .toList();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _selectedDate = venueCalendarDate(_now());
    _selectedCourt = _courts.first;
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadSlots());
  }

  void _scheduleSlotExpiry() {
    _expiryTimer?.cancel();
    final ends = _slots
        .map((slot) =>
            slotEndInstant(_selectedDate, slot.startTime, slot.endTime))
        .whereType<DateTime>()
        .where((end) => end.isAfter(_now()))
        .toList()
      ..sort();
    if (ends.isEmpty) return;
    _expiryTimer = Timer(ends.first.difference(_now()), _refreshExpiredSlots);
  }

  void _refreshExpiredSlots() {
    if (!mounted) return;
    setState(() => _selectedSlots.removeWhere(_hasEnded));
    _scheduleSlotExpiry();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refreshExpiredSlots();
  }

  @override
  void dispose() {
    _expiryTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant DirectBookSlotScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.venueId != widget.venueId ||
        oldWidget.activity.activityId != widget.activity.activityId) {
      _serverSlots = null;
      _serverCourts = null;
      _selectedSlots.clear();
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadSlots());
    }
  }

  Future<http.Response> _getSlotsResponse(Uri uri, String token) async {
    final requestId = PerformanceLogger.id();
    final started = DateTime.now();
    PerformanceLogger.apiStart(requestId, 'GET', uri.toString(), 1);
    final get = widget.client?.get ?? http.get;
    final headers = {'Authorization': 'Bearer $token'};
    var response =
        await get(uri, headers: headers).timeout(const Duration(seconds: 15));
    // Availability reads can be retried safely after a temporary server failure.
    // Reservation POST requests are never retried here.
    if (response.statusCode >= 500) {
      PerformanceLogger.apiEnd(requestId, 'GET', uri.toString(), 1,
          DateTime.now().difference(started).inMilliseconds, 'retry',
          status: response.statusCode, bytes: response.bodyBytes.length);
      PerformanceLogger.apiStart(requestId, 'GET', uri.toString(), 2);
      response =
          await get(uri, headers: headers).timeout(const Duration(seconds: 15));
    }
    PerformanceLogger.apiEnd(
        requestId,
        'GET',
        uri.toString(),
        response.statusCode >= 500 ? 2 : 1,
        DateTime.now().difference(started).inMilliseconds,
        response.statusCode >= 200 && response.statusCode < 300
            ? 'success'
            : 'http_error',
        status: response.statusCode,
        bytes: response.bodyBytes.length);
    return response;
  }

  Future<void> _loadSlots() async {
    if (!mounted || _serviceId.isEmpty || widget.venueId.isEmpty) return;
    final generation = ++_slotLoadGeneration;
    setState(() {
      _loadingSlots = true;
      _slotError = null;
      _serverSlots = [];
      _selectedSlots.clear();
    });
    try {
      final token = await SharedPreference.readStr('jwt_token');
      if (token == null || token.isEmpty) {
        throw Exception('Please sign in again.');
      }
      final uri = Uri.parse(
              '$BASE_URL/venues/${widget.venueId}/activities/$_serviceId/slots')
          .replace(queryParameters: {
        'date': DateFormat('yyyy-MM-dd').format(_selectedDate),
        'court': _selectedCourt,
      });
      final response = await _getSlotsResponse(uri, token);
      if (response.statusCode >= 500) {
        throw Exception('Unable to load slot availability. Please retry.');
      }
      final body = jsonDecode(response.body);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception(body['message'] ?? 'Unable to load slots.');
      }
      final data = body['data'] is Map ? body['data'] as Map : const {};
      final slots = data['slots'] is List ? data['slots'] as List : const [];
      final courts = data['courts'] is List
          ? (data['courts'] as List)
              .map((court) => court.toString())
              .where((court) => court.isNotEmpty)
              .toList()
          : const <String>[];
      if (!mounted || generation != _slotLoadGeneration) return;
      setState(() {
        if (courts.isNotEmpty) _serverCourts = courts;
        _serverSlots = slots
            .whereType<Map>()
            .map((slot) =>
                _BookableSlot.fromStatus(Map<String, dynamic>.from(slot)))
            .toList();
        _selectedSlots.clear();
      });
      _scheduleSlotExpiry();
    } catch (error) {
      if (!mounted || generation != _slotLoadGeneration) return;
      setState(() {
        _serverSlots = [];
        _slotError = error.toString().replaceFirst('Exception: ', '');
        _selectedSlots.clear();
      });
    } finally {
      if (mounted && generation == _slotLoadGeneration) {
        setState(() => _loadingSlots = false);
      }
    }
  }

  Future<List<_BookableSlot>> _loadSlotsForDate(DateTime date) async {
    final token = await SharedPreference.readStr('jwt_token');
    if (token == null || token.isEmpty) {
      throw Exception('Please sign in again.');
    }
    final uri = Uri.parse(
            '$BASE_URL/venues/${widget.venueId}/activities/$_serviceId/slots')
        .replace(queryParameters: {
      'date': DateFormat('yyyy-MM-dd').format(date),
      'court': _selectedCourt,
    });
    final response = await _getSlotsResponse(uri, token);
    if (response.statusCode >= 500) {
      throw Exception('Unable to load slot availability. Please retry.');
    }
    final body = jsonDecode(response.body);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception(body['message'] ?? 'Unable to load slots.');
    }
    final data = body['data'] is Map ? body['data'] as Map : const {};
    final slots = data['slots'] is List ? data['slots'] as List : const [];
    return slots
        .whereType<Map>()
        .map(
            (slot) => _BookableSlot.fromStatus(Map<String, dynamic>.from(slot)))
        .toList();
  }

  dynamic _readTimingForSelectedActivity() {
    final categoryId = widget.activityData['categoryId']?.toString() ??
        widget.activity.operateValue['id']?.toString();
    final availability = widget.activityData['availability'];
    if (availability is Map && categoryId != null) {
      final scoped =
          availability[categoryId] ?? availability[categoryId.toString()];
      if (scoped != null) return scoped;
    }
    if (widget.activityData['venueTiming'] != null) {
      return widget.activityData['venueTiming'];
    }
    if (widget.activityData['venue_timing'] != null) {
      return widget.activityData['venue_timing'];
    }
    return widget.activity.venueTiming;
  }

  List<_BookableSlot> _slotsFromList(dynamic value) {
    if (value is! List) return const [];
    return [
      for (final slot in value.whereType<Map>())
        if (_slotFromMap(slot) != null) _slotFromMap(slot)!
    ];
  }

  _BookableSlot? _slotFromMap(Map slot) {
    final open = slot['openTime'] ?? slot['open'] ?? slot['startTime'];
    final close = slot['closeTime'] ?? slot['close'] ?? slot['endTime'];
    if (open == null || close == null) return null;
    final startTime = _toApiTime(open.toString());
    final endTime = _toApiTime(close.toString());
    return _BookableSlot(
      label:
          '${_normalTime(open.toString())} - ${_normalTime(close.toString())}',
      startTime: startTime,
      endTime: endTime,
      price: slot['discountedPrice']?.toString() ??
          slot['discounted_price']?.toString() ??
          slot['price']?.toString(),
    );
  }

  String _toApiTime(String value) {
    final trimmed = value.trim();
    if (!trimmed.contains('AM') && !trimmed.contains('PM')) {
      final parts = trimmed.split(':');
      if (parts.length < 2) return trimmed;
      return '${parts[0].padLeft(2, '0')}:${parts[1].padLeft(2, '0')}';
    }

    final parts = trimmed.split(' ');
    final clock = parts.first.split(':');
    var hour = int.tryParse(clock.first) ?? 0;
    final minute = clock.length > 1 ? int.tryParse(clock[1]) ?? 0 : 0;
    final suffix = parts.length > 1 ? parts[1].toUpperCase() : 'AM';
    if (suffix == 'PM' && hour != 12) hour += 12;
    if (suffix == 'AM' && hour == 12) hour = 0;
    return '${hour.toString().padLeft(2, '0')}:${minute.toString().padLeft(2, '0')}';
  }

  Future<Map<String, String>?> _participantDetails() {
    final name = TextEditingController();
    final phone = TextEditingController();
    final email = TextEditingController();
    final form = GlobalKey<FormState>();

    return showModalBottomSheet<Map<String, String>>(
      context: context,
      isScrollControlled: true,
      builder: (context) => Padding(
        padding: EdgeInsets.fromLTRB(
            24, 24, 24, MediaQuery.viewInsetsOf(context).bottom + 24),
        child: SafeArea(
          child: Form(
            key: form,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Participant Details',
                    style: TextStyle(
                        fontFamily: 'Satoshi',
                        fontSize: 20,
                        color: Color(0xFF202124))),
                const SizedBox(height: 18),
                TextFormField(
                  controller: name,
                  decoration: const InputDecoration(labelText: 'Full name'),
                  validator: (value) => value == null || value.trim().isEmpty
                      ? 'Enter participant name'
                      : null,
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: phone,
                  keyboardType: TextInputType.phone,
                  maxLength: 10,
                  inputFormatters: [
                    FilteringTextInputFormatter.digitsOnly,
                    LengthLimitingTextInputFormatter(10),
                  ],
                  decoration: const InputDecoration(
                    labelText: 'Phone number',
                    prefixText: '+91 ',
                    counterText: '',
                  ),
                  validator: (value) {
                    final digits = value?.replaceAll(RegExp(r'\D'), '') ?? '';
                    if (digits.isEmpty) return 'Enter phone number';
                    if (digits.length != 10) {
                      return 'Enter a valid 10 digit phone number';
                    }
                    return null;
                  },
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: email,
                  keyboardType: TextInputType.emailAddress,
                  decoration:
                      const InputDecoration(labelText: 'Email optional'),
                ),
                const SizedBox(height: 22),
                SizedBox(
                  height: 50,
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () {
                      if (!form.currentState!.validate()) return;
                      final phoneDigits =
                          phone.text.replaceAll(RegExp(r'\D'), '');
                      Navigator.pop(context, {
                        'participantName': name.text.trim(),
                        'participantPhone': '+91$phoneDigits',
                        if (email.text.trim().isNotEmpty)
                          'participantEmail': email.text.trim(),
                      });
                    },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFF1F1F1F),
                      foregroundColor: _lime,
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(10)),
                    ),
                    child: const Text('Reserve Slot',
                        style: TextStyle(fontFamily: 'Satoshi', fontSize: 16)),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ).whenComplete(() {
      name.dispose();
      phone.dispose();
      email.dispose();
    });
  }

  String _normalTime(String value) {
    final trimmed = value.trim();
    if (trimmed.contains('AM') || trimmed.contains('PM')) return trimmed;
    final parts = trimmed.split(':');
    if (parts.length < 2) return trimmed;
    final hour = int.tryParse(parts[0]) ?? 0;
    final minute = int.tryParse(parts[1]) ?? 0;
    final suffix = hour >= 12 ? 'PM' : 'AM';
    final displayHour = hour % 12 == 0 ? 12 : hour % 12;
    return '${displayHour.toString().padLeft(2, '0')}:${minute.toString().padLeft(2, '0')} $suffix';
  }

  Future<void> _pickDate() async {
    final today = venueCalendarDate(_now());
    final date = await showDatePicker(
      context: context,
      initialDate: _selectedDate.isBefore(today) ? today : _selectedDate,
      firstDate: today,
      lastDate: today.add(const Duration(days: 120)),
    );
    if (date == null || !mounted) return;
    setState(() {
      _selectedDate = date;
      _selectedSlots.clear();
    });
    await _loadSlots();
  }

  Future<void> _pickCourt() async {
    final court = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (context) => _CourtPickerSheet(
        courts: _courts,
        selectedCourt: _courtLabel,
      ),
    );
    if (court != null && mounted) {
      setState(() {
        _selectedCourt = court;
        _selectedSlots.clear();
      });
      await _loadSlots();
    }
  }

  Future<bool> _reserve() async {
    if (_selectedSlots.isEmpty) {
      _message('Please select at least one slot.');
      return false;
    }
    final chosenSlots = List<_BookableSlot>.of(_selectedSlots);
    String? idempotencyKey;

    final bookAnother = await Navigator.push<bool>(
      context,
      _slideRoute(
        builder: (_) => _WalkInParticipantScreen(
          venueName: widget.venueName,
          date: _selectedDate,
          court: _courtLabel,
          slots: _selectedSlots.map((slot) => slot.label).toList(),
          bookingConfig: Map<String, dynamic>.from(
              widget.activityData['bookingConfig'] as Map? ?? const {}),
          onReserve: (participant) async {
            if (_selectedSlots.isEmpty || chosenSlots.any(_hasEnded)) {
              throw Exception(
                  'The selected slot has ended. Please choose another slot.');
            }
            final token = await SharedPreference.readStr('jwt_token');
            if (token == null || token.isEmpty) {
              throw Exception('Please sign in again.');
            }
            idempotencyKey ??=
                '${DateTime.now().microsecondsSinceEpoch}-${chosenSlots.first.startTime}';
            final booking = <String, dynamic>{
              'court': _selectedCourt,
              'date': DateFormat('yyyy-MM-dd').format(_selectedDate),
              'slots': chosenSlots
                  .map((slot) => {
                        'startTime': slot.startTime,
                        'endTime': slot.endTime,
                      })
                  .toList(),
              'idempotencyKey': idempotencyKey,
              'paymentMethod': 'Cash',
              'paymentStatus': 'PAID',
              'participantName': participant['participantName']!,
              'participantPhone': participant['participantPhone']!,
              'participantCount':
                  int.parse(participant['participantCount'] ?? '1'),
              'resourceQuantity':
                  int.parse(participant['resourceQuantity'] ?? '1'),
              if (participant['participantEmail']?.isNotEmpty == true)
                'participantEmail': participant['participantEmail']!,
            };
            final payload = jsonEncode(booking);
            var checkSavedBooking = true;
            try {
              final response = await (widget.client?.post ?? http.post)(
                Uri.parse(
                    '$BASE_URL/venues/${widget.venueId}/activities/$_serviceId/walk-in'),
                headers: {
                  'Authorization': 'Bearer $token',
                  'Content-Type': 'application/json'
                },
                body: payload,
              ).timeout(const Duration(seconds: 30), onTimeout: () {
                throw Exception(
                    'Confirmation timed out. Retry to check this booking safely.');
              });
              if (response.statusCode == 409) {
                throw Exception(_errorMessage(response.body));
              }
              if (response.statusCode >= 400 && response.statusCode < 500) {
                checkSavedBooking = false;
              }
              if (response.statusCode >= 500) {
                throw Exception(
                    'Unable to confirm this booking. Please retry.');
              }
              if (response.statusCode < 200 || response.statusCode >= 300) {
                throw Exception(_errorMessage(response.body));
              }
              final decoded = jsonDecode(response.body);
              if (decoded is! Map ||
                  decoded['data'] is! Map ||
                  decoded['data']['id'] == null) {
                throw Exception(
                    'Booking confirmation was not received. Please retry.');
              }
              return Map<String, dynamic>.from(decoded);
            } catch (_) {
              if (checkSavedBooking) {
                final saved = await _recoverConfirmedWalkIn(booking, token);
                if (saved != null) return {'data': saved};
              }
              rethrow;
            }
          },
        ),
      ),
    );
    if (!mounted) return true;
    if (bookAnother == true) {
      _selectedSlots.clear();
      await _loadSlots();
      return true;
    } else if (bookAnother == false) {
      Navigator.pop(context, true);
      return true;
    }
    // The slot selection route was popped before participant details opened.
    // Reopen it when the partner backs out so Back follows the visible flow:
    // participant details -> slot selection -> booking form.
    final selection = await _openSlotSelection();
    if (!mounted) return true;
    if (selection == null) {
      await _loadSlots();
      return true;
    }
    setState(() {
      _selectedDate = selection.date;
      _serverSlots = selection.slots;
      _selectedSlots
        ..clear()
        ..addAll(selection.selectedSlots);
    });
    _scheduleSlotExpiry();
    if (_selectedSlots.isEmpty) return true;
    return _reserve();
  }

  Future<Map<String, dynamic>?> _recoverConfirmedWalkIn(
      Map<String, dynamic> booking, String token) async {
    try {
      final uri = Uri.parse(
              '$BASE_URL/venues/${widget.venueId}/activities/$_serviceId/walk-in')
          .replace(queryParameters: {'date': booking['date'].toString()});
      final response = await (widget.client?.get ?? http.get)(uri,
              headers: {'Authorization': 'Bearer $token'})
          .timeout(const Duration(seconds: 15));
      if (response.statusCode != 200) return null;
      final records = jsonDecode(response.body)['data'];
      if (records is! List) return null;
      final matches = records
          .whereType<Map>()
          .where((record) =>
              record['idempotencyKey'] == booking['idempotencyKey'] &&
              record['venueId'] == widget.venueId &&
              record['venueServiceId'] == _serviceId &&
              record['date'] == booking['date'] &&
              record['court'] == booking['court'] &&
              record['participantPhone'] == booking['participantPhone'] &&
              record['status'] == 'reserved' &&
              record['id'] != null)
          .toList();
      if (matches.isEmpty) return null;
      final savedSlots = <String>{
        for (final record in matches)
          if (record['slots'] is List)
            for (final slot in (record['slots'] as List).whereType<Map>())
              '${slot['startTime']}|${slot['endTime']}',
      };
      final expected = (booking['slots'] as List)
          .whereType<Map>()
          .map((slot) => '${slot['startTime']}|${slot['endTime']}')
          .toSet();
      if (expected.length != savedSlots.length ||
          !savedSlots.containsAll(expected)) {
        return null;
      }
      return Map<String, dynamic>.from(matches.first);
    } catch (_) {
      // An unsuccessful lookup must never be treated as a confirmed booking.
      return null;
    }
  }

  Future<void> _continueToSlotSelection() async {
    if (_loadingSlots || _slotError != null || _slots.isEmpty) {
      _message('No slots are available for this date.');
      return;
    }
    while (mounted) {
      final selected = await _openSlotSelection();
      if (selected == null || !mounted) {
        await _loadSlots();
        return;
      }
      setState(() {
        _selectedDate = selected.date;
        _serverSlots = selected.slots;
        _selectedSlots
          ..clear()
          ..addAll(selected.selectedSlots);
      });
      _scheduleSlotExpiry();
      if (_selectedSlots.isEmpty) return;
      if (await _reserve() || !mounted) return;
      await _loadSlots();
    }
  }

  Future<_SlotSelection?> _openSlotSelection() =>
      Navigator.push<_SlotSelection>(
        context,
        _slideRoute<_SlotSelection>(
          builder: (_) => _WalkInSlotSelectionScreen(
            date: _selectedDate,
            slots: _slots,
            selectedSlots: _selectedSlots,
            loadSlots: _loadSlotsForDate,
            now: _now,
            venueId: widget.venueId,
            serviceId: _serviceId,
            venueName: widget.venueName,
            court: _courtLabel,
            client: widget.client,
          ),
        ),
      );

  Future<Map<String, String>?> _paymentDetails() async {
    var method = 'Cash';
    var status = 'PAID';
    final notes = TextEditingController();
    final amount = TextEditingController();
    final result = await showDialog<Map<String, String>>(
      context: context,
      builder: (context) => StatefulBuilder(
          builder: (context, setDialogState) => AlertDialog(
                title: const Text('Payment details'),
                content: Column(mainAxisSize: MainAxisSize.min, children: [
                  DropdownButtonFormField<String>(
                      initialValue: method,
                      decoration:
                          const InputDecoration(labelText: 'Payment method'),
                      items: const [
                        DropdownMenuItem(value: 'Cash', child: Text('Cash')),
                        DropdownMenuItem(value: 'UPI', child: Text('UPI')),
                        DropdownMenuItem(value: 'Card', child: Text('Card')),
                        DropdownMenuItem(value: 'Other', child: Text('Other')),
                      ],
                      onChanged: (value) =>
                          setDialogState(() => method = value ?? method)),
                  DropdownButtonFormField<String>(
                      initialValue: status,
                      decoration:
                          const InputDecoration(labelText: 'Payment status'),
                      items: const [
                        DropdownMenuItem(value: 'PAID', child: Text('Paid')),
                        DropdownMenuItem(
                            value: 'PENDING', child: Text('Pending')),
                        DropdownMenuItem(
                            value: 'PARTIAL', child: Text('Partially paid')),
                      ],
                      onChanged: (value) =>
                          setDialogState(() => status = value ?? status)),
                  TextField(
                      controller: amount,
                      keyboardType: TextInputType.number,
                      inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                      decoration: const InputDecoration(
                          labelText: 'Total amount (₹, optional)')),
                  TextField(
                      controller: notes,
                      decoration:
                          const InputDecoration(labelText: 'Notes (optional)')),
                ]),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(context),
                      child: const Text('Back')),
                  ElevatedButton(
                      onPressed: () => Navigator.pop(context, {
                            'paymentMethod': method,
                            'paymentStatus': status,
                            if (amount.text.trim().isNotEmpty)
                              'amountPaise':
                                  ((int.tryParse(amount.text.trim()) ?? 0) *
                                          100)
                                      .toString(),
                            if (notes.text.trim().isNotEmpty)
                              'notes': notes.text.trim()
                          }),
                      child: const Text('Continue'))
                ],
              )),
    );
    notes.dispose();
    amount.dispose();
    return result;
  }

  String _errorMessage(String body) {
    try {
      final decoded = jsonDecode(body);
      return decoded['message']?.toString() ??
          'Unable to book this slot. Please try again.';
    } catch (_) {
      return 'Unable to book this slot. Please try again.';
    }
  }

  void _message(String message) {
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(SnackBar(
      content: Text(message),
      behavior: SnackBarBehavior.floating,
      margin: const EdgeInsets.fromLTRB(20, 0, 20, 96),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final slots = _slots;
    return Scaffold(
      backgroundColor: _background,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 600),
            child: Column(
              children: [
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(28, 30, 28, 20),
                    children: [
                      Row(children: [
                        Material(
                          color: Colors.white,
                          shape: const CircleBorder(),
                          elevation: 0,
                          child: IconButton(
                            tooltip: 'Back',
                            onPressed: _saving
                                ? null
                                : () {
                                    FocusScope.of(context).unfocus();
                                    Navigator.pop(context);
                                  },
                            icon: const Icon(Icons.arrow_back, size: 24),
                          ),
                        ),
                        const SizedBox(width: 28),
                        const Expanded(
                          child: Text('Book Slots',
                              style: TextStyle(
                                  fontFamily: 'Satoshi',
                                  fontSize: 28,
                                  fontWeight: FontWeight.w700,
                                  color: Color(0xFF202124))),
                        ),
                      ]),
                      const SizedBox(height: 64),
                      _label('Venue'),
                      _readonly(widget.venueName),
                      const SizedBox(height: 24),
                      _label('Activity'),
                      _readonly(_activityName),
                      const SizedBox(height: 24),
                      _label('Select Court', required: true),
                      _picker(
                          _courtLabel, Icons.keyboard_arrow_down, _pickCourt),
                      const SizedBox(height: 24),
                      _label('Select Date', required: true),
                      _picker(DateFormat('dd MMMM yyyy').format(_selectedDate),
                          Icons.calendar_today_outlined, _pickDate,
                          iconColor: _purple),
                      if (_loadingSlots)
                        const Padding(
                          padding: EdgeInsets.only(top: 18),
                          child: LinearProgressIndicator(),
                        ),
                      if (_slotError != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 18, bottom: 8),
                          child: Container(
                            width: double.infinity,
                            padding: const EdgeInsets.fromLTRB(14, 12, 10, 12),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFFF1F1),
                              border: Border.all(
                                  color: const Color(0xFFFF8A8A), width: 1),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.center,
                              children: [
                                const Icon(Icons.info_outline,
                                    color: Color(0xFFE64B4B), size: 21),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(_slotError!,
                                      style: const TextStyle(
                                          fontFamily: 'Satoshi',
                                          fontSize: 13,
                                          height: 1.25,
                                          color: Color(0xFFC93636))),
                                ),
                                TextButton(
                                  onPressed: _loadSlots,
                                  child: const Text('Retry'),
                                ),
                              ],
                            ),
                          ),
                        ),
                      if (!_loadingSlots && _slotError == null && slots.isEmpty)
                        const Padding(
                          padding: EdgeInsets.only(top: 18),
                          child: Text('No slots available for this date.',
                              style: TextStyle(
                                  fontFamily: 'Satoshi',
                                  fontSize: 15,
                                  color: Color(0xFF686868))),
                        ),
                    ],
                  ),
                ),
                SafeArea(
                  top: false,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(28, 10, 28, 24),
                    child: SizedBox(
                      height: 56,
                      width: double.infinity,
                      child: ElevatedButton(
                        onPressed: _saving || _loadingSlots || slots.isEmpty
                            ? null
                            : _continueToSlotSelection,
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF1F1F1F),
                          disabledBackgroundColor: Colors.grey.shade500,
                          disabledForegroundColor: const Color(0xFF6F6F6F),
                          foregroundColor: _lime,
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12)),
                        ),
                        child: Text(_saving ? 'Booking...' : 'Next',
                            style: const TextStyle(
                                fontFamily: 'Satoshi', fontSize: 18)),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _label(String text, {bool required = false}) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Text.rich(
          TextSpan(children: [
            TextSpan(text: text),
            if (required)
              const TextSpan(
                  text: '*', style: TextStyle(color: Color(0xFFFF6B6B))),
          ]),
          style: const TextStyle(
              fontFamily: 'Satoshi',
              fontSize: 18,
              fontWeight: FontWeight.w700,
              color: Color(0xFF202124)),
        ),
      );

  Widget _readonly(String value) => Container(
        height: 48,
        alignment: Alignment.centerLeft,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          color: const Color(0xFFE4E4E8),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: _border),
        ),
        child: Text(value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
                fontFamily: 'Satoshi', fontSize: 16, color: Color(0xFF202124))),
      );

  Widget _picker(String value, IconData icon, VoidCallback onTap,
          {Color iconColor = const Color(0xFF202124)}) =>
      Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(10),
          side: const BorderSide(color: _border),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: (_saving || _loadingSlots) ? null : onTap,
          child: Container(
            height: 50,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Row(children: [
              Expanded(
                child: Text(value,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontFamily: 'Satoshi',
                        fontSize: 16,
                        color: Color(0xFF202124))),
              ),
              Icon(icon, color: iconColor, size: 27),
            ]),
          ),
        ),
      );
}

class _WalkInParticipantScreen extends StatefulWidget {
  const _WalkInParticipantScreen({
    required this.slots,
    this.venueName = '',
    this.court = '',
    this.date,
    this.onReserve,
    this.bookingConfig = const {},
  });

  final List<String> slots;
  final String venueName;
  final String court;
  final DateTime? date;
  final Future<dynamic> Function(Map<String, String> participant)? onReserve;
  final Map<String, dynamic> bookingConfig;

  @override
  State<_WalkInParticipantScreen> createState() =>
      _WalkInParticipantScreenState();
}

class _WalkInParticipantScreenState extends State<_WalkInParticipantScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _phone;
  late final TextEditingController _email;
  late final TextEditingController _participantCount;
  late final TextEditingController _resourceQuantity;
  bool _showValidation = false;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController();
    _phone = TextEditingController();
    _email = TextEditingController();
    _participantCount = TextEditingController(
        text: '${widget.bookingConfig['minParticipants'] ?? 1}');
    _resourceQuantity = TextEditingController(
        text: '${widget.bookingConfig['minResourceQuantity'] ?? 1}');
  }

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _email.dispose();
    _participantCount.dispose();
    _resourceQuantity.dispose();
    super.dispose();
  }

  InputDecoration _input({String? hint}) => InputDecoration(
        hintText: hint,
        hintStyle: const TextStyle(
          fontFamily: 'Satoshi',
          fontSize: 16,
          color: Color(0xFF9E9E9E),
        ),
        filled: true,
        fillColor: Colors.white,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: Color(0xFFD4D8B8)),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: Color(0xFFD4D8B8)),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: _purple, width: 1.5),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: Color(0xFFE53935)),
        ),
        focusedErrorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: Color(0xFFE53935), width: 1.5),
        ),
      );

  Widget _slotRow(IconData icon, String text) => Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Icon(icon, color: const Color(0xFF666666), size: 19),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                fontFamily: 'Satoshi',
                fontSize: 14,
                fontWeight: FontWeight.w500,
                color: Color(0xFF202124),
              ),
            ),
          ),
        ],
      );

  Future<void> _next() async {
    if (_saving) return;
    if (!_showValidation) {
      setState(() => _showValidation = true);
    }
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final digits = _phone.text.replaceAll(RegExp(r'\D'), '');
    final participant = {
      'participantName': _name.text.trim(),
      'participantPhone': '+91$digits',
      'participantEmail': _email.text.trim(),
      'participantCount': _participantCount.text.trim(),
      'resourceQuantity': _resourceQuantity.text.trim(),
    };

    if (widget.onReserve == null) {
      Navigator.pop(context, {
        ...participant,
        'paymentMethod': 'Cash',
        'paymentStatus': 'PAID',
        'amountPaise': '',
        'notes': '',
      });
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });

    try {
      await widget.onReserve!(participant);
      if (!mounted) return;
      final bookAnother = await Navigator.push<bool>(
        context,
        _slideRoute(
          builder: (_) => WalkInBookingSuccessScreen(
            venueName: widget.venueName,
            date: DateFormat('dd MMMM yyyy, EEEE')
                .format(widget.date ?? DateTime.now()),
            slots: widget.slots,
            court: widget.court,
            participantName: participant['participantName']!,
            participantPhone: participant['participantPhone']!,
            participantEmail: participant['participantEmail'],
          ),
        ),
      );
      if (!mounted) return;
      Navigator.pop(context, bookAnother);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: _background,
        body: SafeArea(
          child: Form(
            key: _formKey,
            autovalidateMode: _showValidation
                ? AutovalidateMode.always
                : AutovalidateMode.disabled,
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 20, 24, 12),
                  child: Row(
                    children: [
                      Material(
                        color: Colors.white,
                        shape: const CircleBorder(),
                        elevation: 0,
                        child: IconButton(
                          onPressed: () => Navigator.pop(context),
                          icon: const Icon(Icons.arrow_back),
                        ),
                      ),
                      const SizedBox(width: 18),
                      const Text(
                        'Reserve Walk-In Slot',
                        style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 24,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF202124),
                        ),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
                    children: [
                      const Text(
                        'Slot Details',
                        style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF202124),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 18, vertical: 16),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (widget.venueName.isNotEmpty) ...[
                              _slotRow(Icons.location_on, widget.venueName),
                              const SizedBox(height: 10),
                            ],
                            _slotRow(
                              Icons.calendar_today_outlined,
                              DateFormat('d MMMM yyyy, EEEE')
                                  .format(widget.date ?? DateTime.now()),
                            ),
                            if (widget.court.isNotEmpty) ...[
                              const SizedBox(height: 10),
                              _slotRow(Icons.grid_on_outlined, widget.court),
                            ],
                            ...widget.slots.map(
                              (slot) => Padding(
                                padding: const EdgeInsets.only(top: 10),
                                child: _slotRow(Icons.access_time, slot),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 24),
                      Text.rich(
                        const TextSpan(
                          text: 'Participant Name',
                          style: TextStyle(
                            fontFamily: 'Satoshi',
                            fontSize: 15,
                            fontWeight: FontWeight.w500,
                            color: Color(0xFF202124),
                          ),
                          children: [
                            TextSpan(
                              text: '*',
                              style: TextStyle(
                                color: Color(0xFFE53935),
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: _name,
                        onChanged: (_) {
                          if (_showValidation) {
                            _formKey.currentState?.validate();
                          }
                        },
                        style: const TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 16,
                          color: Color(0xFF202124),
                        ),
                        decoration: _input(hint: 'Enter participant name'),
                        validator: (value) =>
                            value == null || value.trim().isEmpty
                                ? 'Enter participant name'
                                : null,
                      ),
                      const SizedBox(height: 18),
                      Text.rich(
                        const TextSpan(
                          text: 'Mobile Number',
                          style: TextStyle(
                            fontFamily: 'Satoshi',
                            fontSize: 15,
                            fontWeight: FontWeight.w500,
                            color: Color(0xFF202124),
                          ),
                          children: [
                            TextSpan(
                              text: '*',
                              style: TextStyle(
                                color: Color(0xFFE53935),
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: _phone,
                        onChanged: (_) {
                          if (_showValidation) {
                            _formKey.currentState?.validate();
                          }
                        },
                        keyboardType: TextInputType.phone,
                        maxLength: 10,
                        inputFormatters: [
                          FilteringTextInputFormatter.digitsOnly,
                          LengthLimitingTextInputFormatter(10),
                        ],
                        style: const TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 16,
                          color: Color(0xFF202124),
                        ),
                        decoration: _input(hint: 'Enter mobile number')
                            .copyWith(counterText: ''),
                        validator: (value) {
                          final digits =
                              (value ?? '').replaceAll(RegExp(r'\D'), '');
                          if (digits.isEmpty) return 'Enter mobile number';
                          if (digits.length != 10) {
                            return 'Enter a valid 10 digit mobile number';
                          }
                          return null;
                        },
                      ),
                      const SizedBox(height: 18),
                      const Text(
                        'Email',
                        style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 15,
                          fontWeight: FontWeight.w500,
                          color: Color(0xFF202124),
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: _email,
                        onChanged: (_) {
                          if (_showValidation) {
                            _formKey.currentState?.validate();
                          }
                        },
                        keyboardType: TextInputType.emailAddress,
                        style: const TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 16,
                          color: Color(0xFF202124),
                        ),
                        decoration: _input(hint: 'Enter Email'),
                        validator: (value) {
                          final trimmed = value?.trim() ?? '';
                          if (trimmed.isEmpty) return null;
                          final emailRegex = RegExp(
                              r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$');
                          if (!emailRegex.hasMatch(trimmed)) {
                            return 'Enter a valid email address';
                          }
                          return null;
                        },
                      ),
                      const SizedBox(height: 18),
                      Row(children: [
                        Expanded(
                            child: TextFormField(
                          controller: _participantCount,
                          keyboardType: TextInputType.number,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly
                          ],
                          decoration: _input(hint: 'Participants')
                              .copyWith(labelText: 'Participants'),
                          validator: (value) {
                            final count = int.tryParse(value ?? '');
                            final min = int.tryParse(
                                    '${widget.bookingConfig['minParticipants'] ?? 1}') ??
                                1;
                            final max = int.tryParse(
                                    '${widget.bookingConfig['maxParticipants'] ?? 1000000}') ??
                                1000000;
                            return count == null || count < min || count > max
                                ? 'Use $min–$max'
                                : null;
                          },
                        )),
                        const SizedBox(width: 12),
                        Expanded(
                            child: TextFormField(
                          controller: _resourceQuantity,
                          keyboardType: TextInputType.number,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly
                          ],
                          decoration: _input(hint: 'Resources').copyWith(
                              labelText: widget
                                      .bookingConfig['resourceLabelPlural']
                                      ?.toString() ??
                                  'Resources'),
                          validator: (value) {
                            final count = int.tryParse(value ?? '');
                            final min = int.tryParse(
                                    '${widget.bookingConfig['minResourceQuantity'] ?? 1}') ??
                                1;
                            final max = int.tryParse(
                                    '${widget.bookingConfig['maxResourceQuantity'] ?? 1000000}') ??
                                1000000;
                            return count == null || count < min || count > max
                                ? 'Use $min–$max'
                                : null;
                          },
                        )),
                      ]),
                      if (_error != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 14),
                          child: Text(
                            _error!,
                            style: const TextStyle(
                              fontFamily: 'Satoshi',
                              color: Color(0xFFE53935),
                              fontSize: 14,
                              fontWeight: FontWeight.w500,
                            ),
                            textAlign: TextAlign.center,
                          ),
                        ),
                    ],
                  ),
                ),
                SafeArea(
                  top: false,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(24, 8, 24, 20),
                    child: Row(
                      children: [
                        SizedBox(
                          width: 110,
                          height: 52,
                          child: OutlinedButton(
                            onPressed: _saving
                                ? null
                                : () {
                                    FocusScope.of(context).unfocus();
                                    Navigator.pop(context);
                                  },
                            style: OutlinedButton.styleFrom(
                              backgroundColor: const Color(0xFFFDF6DE),
                              foregroundColor: Colors.black,
                              side: const BorderSide(
                                  color: Colors.black, width: 1.2),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(12),
                              ),
                            ),
                            child: const Text(
                              'Back',
                              style: TextStyle(
                                fontFamily: 'Satoshi',
                                fontWeight: FontWeight.w700,
                                fontSize: 16,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: SizedBox(
                            height: 52,
                            child: ElevatedButton(
                              onPressed: _saving ? null : _next,
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.black,
                                disabledBackgroundColor: Colors.black,
                                foregroundColor: const Color(0xFFDAFF50),
                                disabledForegroundColor:
                                    const Color(0xFFDAFF50),
                                elevation: 0,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: _saving
                                  ? const Row(
                                      mainAxisAlignment:
                                          MainAxisAlignment.center,
                                      children: [
                                        SizedBox(
                                          width: 18,
                                          height: 18,
                                          child: CircularProgressIndicator(
                                            strokeWidth: 2,
                                            color: Color(0xFFDAFF50),
                                          ),
                                        ),
                                        SizedBox(width: 8),
                                        Text(
                                          'Confirming...',
                                          style: TextStyle(
                                            fontFamily: 'Satoshi',
                                            fontWeight: FontWeight.w700,
                                            fontSize: 16,
                                            color: Color(0xFFDAFF50),
                                          ),
                                        ),
                                      ],
                                    )
                                  : Text(
                                      _error != null
                                          ? 'Retry confirmation'
                                          : 'Next',
                                      style: const TextStyle(
                                        fontFamily: 'Satoshi',
                                        fontWeight: FontWeight.w700,
                                        fontSize: 16,
                                      ),
                                    ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
}

class _SlotSelection {
  const _SlotSelection(this.date, this.slots, this.selectedSlots);
  final DateTime date;
  final List<_BookableSlot> slots;
  final List<_BookableSlot> selectedSlots;
}

class _WalkInSlotSelectionScreen extends StatefulWidget {
  const _WalkInSlotSelectionScreen({
    required this.date,
    required this.slots,
    required this.selectedSlots,
    required this.loadSlots,
    required this.now,
    this.venueId,
    this.serviceId,
    this.venueName,
    this.court,
    this.client,
  });

  final DateTime date;
  final List<_BookableSlot> slots;
  final List<_BookableSlot> selectedSlots;
  final Future<List<_BookableSlot>> Function(DateTime date) loadSlots;
  final DateTime Function() now;
  final String? venueId;
  final String? serviceId;
  final String? venueName;
  final String? court;
  final http.Client? client;

  @override
  State<_WalkInSlotSelectionScreen> createState() =>
      _WalkInSlotSelectionScreenState();
}

class _WalkInSlotSelectionScreenState extends State<_WalkInSlotSelectionScreen>
    with WidgetsBindingObserver {
  Timer? _expiryTimer;
  late DateTime _date = widget.date;
  late List<_BookableSlot> _slots =
      _BookableSlot.ensureFullDaySlots(widget.slots);
  late final List<_BookableSlot> _selectedSlots = [...widget.selectedSlots];
  bool _loadingDate = false;

  bool _hasEnded(_BookableSlot slot) =>
      slotHasEnded(_date, slot.startTime, slot.endTime, widget.now());

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _selectedSlots.removeWhere(_hasEnded);
    _scheduleExpiry();
  }

  void _scheduleExpiry() {
    _expiryTimer?.cancel();
    final ends = _slots
        .map((slot) => slotEndInstant(_date, slot.startTime, slot.endTime))
        .whereType<DateTime>()
        .where((end) => end.isAfter(widget.now()))
        .toList()
      ..sort();
    if (ends.isEmpty) return;
    _expiryTimer = Timer(ends.first.difference(widget.now()), _refreshExpired);
  }

  void _refreshExpired() {
    if (!mounted) return;
    setState(() => _selectedSlots.removeWhere(_hasEnded));
    _scheduleExpiry();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refreshExpired();
  }

  @override
  void dispose() {
    _expiryTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _refresh() async {
    setState(() => _loadingDate = true);
    try {
      final slots = await widget.loadSlots(_date);
      if (!mounted) return;
      setState(() {
        _slots = _BookableSlot.ensureFullDaySlots(slots);
        _selectedSlots.clear();
      });
      _scheduleExpiry();
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loadingDate = false);
    }
  }

  Future<void> _showWalkInDetails(_BookableSlot slot) async {
    final removed = await Navigator.push<bool>(
      context,
      _slideRoute(
        builder: (_) => _WalkInReservationDetailsScreen(
          venueId: widget.venueId ?? '',
          serviceId: widget.serviceId ?? '',
          venueName: widget.venueName ?? '',
          court: widget.court ?? '',
          date: _date,
          slot: slot,
          client: widget.client,
          onReleased: () {
            if (mounted) _refresh();
          },
        ),
      ),
    );
    if (removed == true && mounted && !_loadingDate) {
      await _refresh();
    }
  }

  Future<void> _changeDate(int days) async {
    final next = DateTime(_date.year, _date.month, _date.day + days);
    final todayOnly = venueCalendarDate(widget.now());
    if (next.isBefore(todayOnly) || _loadingDate) return;
    setState(() => _loadingDate = true);
    try {
      final slots = await widget.loadSlots(next);
      if (!mounted) return;
      setState(() {
        _date = next;
        _slots = _BookableSlot.ensureFullDaySlots(slots);
        _selectedSlots.clear();
      });
      _scheduleExpiry();
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(error.toString().replaceFirst('Exception: ', ''))));
    } finally {
      if (mounted) setState(() => _loadingDate = false);
    }
  }

  String _sectionFor(_BookableSlot slot) {
    final hour = int.tryParse(slot.startTime.split(':').first) ?? 0;
    if (hour >= 5 && hour < 12) return 'Morning';
    if (hour >= 12 && hour < 16) return 'Afternoon';
    if (hour >= 16 && hour < 21) return 'Evening';
    return 'Night';
  }

  Color _statusColor(_BookableSlot slot) {
    if (slot.isAvailable) return const Color(0xFF39B54A);
    if (slot.status == 'walk_in_reserved') return const Color(0xFFF57C00);
    if (slot.status == 'activ_booking') return const Color(0xFF1687FF);
    if (slot.status == 'not_operational') return const Color(0xFFFF5B5B);
    return const Color(0xFFFF5B5B);
  }

  void _toggle(_BookableSlot slot) {
    if (!slot.isAvailable || _hasEnded(slot)) return;
    setState(() {
      final index = _selectedSlots.indexWhere((item) =>
          item.startTime == slot.startTime && item.endTime == slot.endTime);
      if (index >= 0) {
        _selectedSlots.removeAt(index);
      } else {
        _selectedSlots.add(slot);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    const sections = ['Morning', 'Afternoon', 'Evening', 'Night'];
    final visibleSlots = <_BookableSlot>[];
    for (final slot in _slots.where((slot) => !_hasEnded(slot))) {
      final previous = visibleSlots.lastOrNull;
      if (previous != null &&
          previous.status == 'not_operational' &&
          slot.status == 'not_operational' &&
          slotTimeMinutes(previous.endTime)! % Duration.minutesPerDay ==
              slotTimeMinutes(slot.startTime)! % Duration.minutesPerDay) {
        final start = _BookableSlot._displayTime(previous.startTime);
        final end = _BookableSlot._displayTime(slot.endTime);
        visibleSlots[visibleSlots.length - 1] = _BookableSlot(
          label: '$start - $end',
          startTime: previous.startTime,
          endTime: slot.endTime,
          status: slot.status,
        );
      } else {
        visibleSlots.add(slot);
      }
    }
    return Scaffold(
      backgroundColor: _background,
      body: SafeArea(
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 24, 24, 8),
            child: Row(children: [
              Material(
                color: Colors.white,
                shape: const CircleBorder(),
                elevation: 0,
                child: IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.arrow_back)),
              ),
              const SizedBox(width: 18),
              const Expanded(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text('Select Slot',
                      style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 27,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF202124))),
                ),
              ),
            ]),
          ),
          const SizedBox(height: 14),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                IconButton(
                    onPressed: _loadingDate ? null : () => _changeDate(-1),
                    icon: const Icon(Icons.chevron_left, size: 28)),
                Expanded(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      DateFormat('dd MMMM yyyy, EEEE').format(_date),
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF202124)),
                    ),
                  ),
                ),
                IconButton(
                    onPressed: _loadingDate ? null : () => _changeDate(1),
                    icon: const Icon(Icons.chevron_right, size: 28)),
              ],
            ),
          ),
          const SizedBox(height: 22),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(24, 4, 24, 36),
              children: [
                if (visibleSlots.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 24),
                    child: Text(
                        'No operating slots for this date. Choose another date.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                            fontFamily: 'Satoshi', color: Color(0xFF686868))),
                  ),
                for (final section in sections)
                  if (visibleSlots
                      .any((slot) => _sectionFor(slot) == section)) ...[
                    Padding(
                      padding: const EdgeInsets.only(top: 8, bottom: 10),
                      child: Row(children: [
                        Icon(
                          section == 'Morning'
                              ? Icons.wb_sunny_outlined
                              : section == 'Afternoon'
                                  ? Icons.wb_sunny
                                  : section == 'Evening'
                                      ? Icons.wb_twilight
                                      : Icons.nightlight_round,
                          color: _purple,
                          size: 22,
                        ),
                        const SizedBox(width: 8),
                        Text(section,
                            style: const TextStyle(
                                fontFamily: 'Satoshi',
                                fontSize: 17,
                                fontWeight: FontWeight.w700)),
                      ]),
                    ),
                    ...visibleSlots
                        .where((slot) => _sectionFor(slot) == section)
                        .map((slot) => _slotCard(slot)),
                  ],
              ],
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(24, 8, 24, 20),
              child: Row(children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => Navigator.pop(context),
                    style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(54),
                        foregroundColor: const Color(0xFF202124),
                        side: const BorderSide(color: Color(0xFF202124)),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12))),
                    child: const Text('Back'),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  flex: 2,
                  child: ElevatedButton(
                    onPressed: _selectedSlots.isEmpty
                        ? null
                        : () => Navigator.pop(
                            context,
                            _SlotSelection(_date, List.of(_slots),
                                List.of(_selectedSlots))),
                    style: ElevatedButton.styleFrom(
                        minimumSize: const Size.fromHeight(54),
                        backgroundColor: const Color(0xFF1F1F1F),
                        foregroundColor: _lime,
                        disabledBackgroundColor: Colors.grey.shade500,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12))),
                    child: const Text('Next'),
                  ),
                ),
              ]),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _slotCard(_BookableSlot slot) {
    final selected = _selectedSlots.any((item) =>
        item.startTime == slot.startTime && item.endTime == slot.endTime);
    final statusColor = _statusColor(slot);
    final isWalkIn = slot.status == 'walk_in_reserved';
    return Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Material(
        color: slot.isAvailable
            ? selected
                ? const Color(0xFFF5E9FF)
                : Colors.white
            : const Color(0xFFE4E5E9),
        borderRadius: BorderRadius.circular(11),
        child: InkWell(
          onTap: slot.isAvailable
              ? () => _toggle(slot)
              : isWalkIn
                  ? () => _showWalkInDetails(slot)
                  : null,
          borderRadius: BorderRadius.circular(11),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
            decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(11),
                border: Border.all(
                    color: selected ? _purple : const Color(0xFFD6E0E3))),
            child: Row(
              children: [
                Icon(
                    selected
                        ? Icons.check_box_outlined
                        : Icons.check_box_outline_blank,
                    color: selected ? _purple : const Color(0xFFCFDDE1),
                    size: 22),
                const SizedBox(width: 10),
                Expanded(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(
                      slot.label,
                      maxLines: 1,
                      softWrap: false,
                      style: const TextStyle(
                        fontFamily: 'Satoshi',
                        fontSize: 14,
                        color: Color(0xFF555555),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerRight,
                  child: Text(
                    slot.isAvailable ? 'Available' : slot.statusLabel,
                    maxLines: 1,
                    softWrap: false,
                    style: TextStyle(
                      fontFamily: 'Satoshi',
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: statusColor,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _WalkInReservationDetailsScreen extends StatefulWidget {
  const _WalkInReservationDetailsScreen({
    required this.venueId,
    required this.serviceId,
    required this.venueName,
    required this.court,
    required this.date,
    required this.slot,
    this.client,
    this.onReleased,
  });

  final String venueId;
  final String serviceId;
  final String venueName;
  final String court;
  final DateTime date;
  final _BookableSlot slot;
  final http.Client? client;
  final VoidCallback? onReleased;

  @override
  State<_WalkInReservationDetailsScreen> createState() =>
      _WalkInReservationDetailsScreenState();
}

class _WalkInReservationDetailsScreenState
    extends State<_WalkInReservationDetailsScreen> {
  bool _loading = true;
  bool _removing = false;
  late String _venueName = widget.venueName;
  late String _court = widget.court;
  late final DateTime _date = widget.date;
  late List<String> _slots = [widget.slot.label];
  String _participantName = '';
  String _participantPhone = '';
  String? _participantEmail;
  String? _reservationId;

  @override
  void initState() {
    super.initState();
    _reservationId = widget.slot.reservationId;
    _fetchDetails();
  }

  Future<void> _fetchDetails() async {
    try {
      final token = await SharedPreference.readStr('jwt_token');
      if (token == null || token.isEmpty) {
        if (mounted) setState(() => _loading = false);
        return;
      }
      final get = widget.client?.get ?? http.get;
      final headers = {'Authorization': 'Bearer $token'};

      Map<String, dynamic>? data;
      if (_reservationId != null && _reservationId!.isNotEmpty) {
        final uri = Uri.parse(
          '$BASE_URL/venues/${widget.venueId}/activities/${widget.serviceId}/walk-in/$_reservationId',
        );
        final res = await get(uri, headers: headers)
            .timeout(const Duration(seconds: 35));
        if (res.statusCode >= 200 && res.statusCode < 300) {
          final json = jsonDecode(res.body);
          if (json['data'] is Map) {
            data = Map<String, dynamic>.from(json['data']);
          }
        }
      }
      if (data == null &&
          widget.venueId.isNotEmpty &&
          widget.serviceId.isNotEmpty) {
        final dateStr = DateFormat('yyyy-MM-dd').format(_date);
        final uri = Uri.parse(
          '$BASE_URL/venues/${widget.venueId}/activities/${widget.serviceId}/walk-in?date=$dateStr',
        );
        final res = await get(uri, headers: headers)
            .timeout(const Duration(seconds: 35));
        if (res.statusCode >= 200 && res.statusCode < 300) {
          final json = jsonDecode(res.body);
          final list = json['data'] is List ? json['data'] as List : [];
          for (final item in list) {
            if (item is Map) {
              final slots = item['slots'] is List ? item['slots'] as List : [];
              final matches = slots.any((s) =>
                  s is Map &&
                  s['startTime'] == widget.slot.startTime &&
                  s['endTime'] == widget.slot.endTime);
              if (matches) {
                data = Map<String, dynamic>.from(item);
                break;
              }
            }
          }
        }
      }

      if (data != null && mounted) {
        setState(() {
          _reservationId = data!['id']?.toString() ?? _reservationId;
          if (data['venueName'] != null &&
              data['venueName'].toString().isNotEmpty) {
            _venueName = data['venueName'].toString();
          }
          if (data['court'] != null && data['court'].toString().isNotEmpty) {
            _court = data['court'].toString();
          }
          _participantName = data['participantName']?.toString() ?? '';
          _participantPhone = data['participantPhone']?.toString() ?? '';
          _participantEmail = data['participantEmail']?.toString();
          if (data['slots'] is List && (data['slots'] as List).isNotEmpty) {
            _slots = (data['slots'] as List)
                .whereType<Map>()
                .map((s) =>
                    '${_BookableSlot._displayTime(s['startTime']?.toString() ?? '')} - ${_BookableSlot._displayTime(s['endTime']?.toString() ?? '')}')
                .toList();
          }
        });
      }
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _removeReservation() async {
    if (_removing) return;
    final confirmed = await showModalBottomSheet<bool>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 24, 20, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Image.asset(
                'assets/ic_release_warning.png',
                width: 90,
                height: 80,
                fit: BoxFit.contain,
                errorBuilder: (_, __, ___) => const Icon(
                  Icons.warning_rounded,
                  color: Color(0xFFEF4444),
                  size: 76,
                ),
              ),
              const SizedBox(height: 22),
              const Text(
                'Release Walk-In Reservation?',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: 'Satoshi',
                  fontWeight: FontWeight.w700,
                  fontSize: 22,
                  color: Color(0xFF202124),
                ),
              ),
              const SizedBox(height: 14),
              const Text(
                'This slot will become available for\nbooking on ACTIV immediately.\n\nUsers may be able to reserve the slot\nonce it is released',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: 'Satoshi',
                  fontWeight: FontWeight.w500,
                  fontSize: 15,
                  height: 1.4,
                  color: Color(0xFF202124),
                ),
              ),
              const SizedBox(height: 28),
              Row(
                children: [
                  Expanded(
                    child: SizedBox(
                      height: 52,
                      child: OutlinedButton(
                        onPressed: () => Navigator.pop(ctx, false),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFF202124),
                          backgroundColor: const Color(0xFFFBF5DE),
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                          side: const BorderSide(
                            color: Color(0xFF202124),
                            width: 1.2,
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        child: const FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            'Keep Reserved',
                            style: TextStyle(
                              fontFamily: 'Satoshi',
                              fontWeight: FontWeight.w700,
                              fontSize: 14,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: SizedBox(
                      height: 52,
                      child: ElevatedButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        style: ElevatedButton.styleFrom(
                          elevation: 0,
                          backgroundColor: const Color(0xFFFF3838),
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        child: const FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            'Remove Reservation',
                            style: TextStyle(
                              fontFamily: 'Satoshi',
                              fontWeight: FontWeight.w700,
                              fontSize: 14,
                              color: Colors.white,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );

    if (confirmed != true || !mounted) return;
    if (_reservationId == null || _reservationId!.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Reservation ID not found.')),
      );
      return;
    }

    setState(() => _removing = true);
    try {
      final token = await SharedPreference.readStr('jwt_token');
      if (token == null || token.isEmpty) {
        throw Exception('Please sign in again.');
      }
      final del = widget.client?.delete ?? http.delete;
      final uri = Uri.parse(
        '$BASE_URL/venues/${widget.venueId}/activities/${widget.serviceId}/walk-in/$_reservationId',
      );
      final res = await del(
        uri,
        headers: {'Authorization': 'Bearer $token'},
      ).timeout(const Duration(seconds: 35));
      if (res.statusCode < 200 || res.statusCode >= 300) {
        final body = jsonDecode(res.body);
        throw Exception(body['message'] ?? 'Failed to remove reservation.');
      }
      if (!mounted) return;
      widget.onReleased?.call();
      await Navigator.pushReplacement(
        context,
        _slideRoute(
          builder: (_) => _SlotReleasedScreen(
            onBackToSlots: widget.onReleased,
          ),
        ),
      );
    } on TimeoutException {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Server is taking longer than usual to respond. Please try again.',
            ),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        final message = e.toString().contains('TimeoutException')
            ? 'Server is taking longer than usual to respond. Please try again.'
            : e.toString().replaceFirst('Exception: ', '');
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(message)),
        );
      }
    } finally {
      if (mounted) setState(() => _removing = false);
    }
  }

  Widget _detailRow(IconData icon, String text) => Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Icon(icon, color: const Color(0xFF6B7280), size: 19),
          const SizedBox(width: 14),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                fontFamily: 'Satoshi',
                fontSize: 15,
                fontWeight: FontWeight.w500,
                color: Color(0xFF202124),
              ),
            ),
          ),
        ],
      );

  Widget _sectionCard(
          {required String title, required List<Widget> children}) =>
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontFamily: 'Satoshi',
              fontSize: 18,
              fontWeight: FontWeight.w700,
              color: Color(0xFF202124),
            ),
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Column(
              children: [
                for (int i = 0; i < children.length; i++) ...[
                  if (i > 0) const SizedBox(height: 14),
                  children[i],
                ],
              ],
            ),
          ),
        ],
      );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _background,
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 20, 16, 8),
              child: Row(
                children: [
                  const Expanded(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Text(
                        'Walk-In Reservation Details',
                        maxLines: 1,
                        softWrap: false,
                        style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 22,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF202124),
                        ),
                      ),
                    ),
                  ),
                  if (_loading)
                    const Padding(
                      padding: EdgeInsets.only(left: 8, right: 4),
                      child: SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: _purple,
                        ),
                      ),
                    ),
                  IconButton(
                    icon: const Icon(Icons.close,
                        color: Color(0xFF4A4A4A), size: 26),
                    padding: const EdgeInsets.all(4),
                    constraints: const BoxConstraints(),
                    splashRadius: 20,
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
            ),
            Flexible(
              child: ListView(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(24, 16, 24, 24),
                children: [
                  _sectionCard(
                    title: 'Slot Details',
                    children: [
                      _detailRow(Icons.location_on,
                          _venueName.isNotEmpty ? _venueName : 'Venue'),
                      _detailRow(Icons.calendar_today_outlined,
                          DateFormat('dd MMMM yyyy, EEEE').format(_date)),
                      if (_court.isNotEmpty)
                        _detailRow(Icons.grid_on_outlined, _court),
                      for (final label in _slots)
                        _detailRow(Icons.access_time, label),
                    ],
                  ),
                  const SizedBox(height: 24),
                  _sectionCard(
                    title: 'Participant Details',
                    children: [
                      _detailRow(
                          Icons.account_circle_outlined,
                          _participantName.isNotEmpty
                              ? _participantName
                              : 'Walk-in Customer'),
                      if (_participantPhone.isNotEmpty)
                        _detailRow(Icons.call, _participantPhone),
                      if (_participantEmail != null &&
                          _participantEmail!.isNotEmpty)
                        _detailRow(Icons.email_outlined, _participantEmail!),
                    ],
                  ),
                ],
              ),
            ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    OutlinedButton(
                      onPressed: _removing ? null : _removeReservation,
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(54),
                        backgroundColor: const Color(0xFFFFF5F5),
                        foregroundColor: const Color(0xFFFF4D4D),
                        side: const BorderSide(
                            color: Color(0xFFFF8A8A), width: 1.2),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      child: _removing
                          ? const SizedBox(
                              width: 22,
                              height: 22,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.2,
                                color: Color(0xFFFF4D4D),
                              ),
                            )
                          : const FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(Icons.delete_outline,
                                      size: 21, color: Color(0xFFFF4D4D)),
                                  SizedBox(width: 8),
                                  Text(
                                    'Remove Reservation',
                                    style: TextStyle(
                                      fontFamily: 'Satoshi',
                                      fontSize: 16,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                    ),
                    const SizedBox(height: 12),
                    OutlinedButton(
                      onPressed: () => Navigator.pop(context),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(54),
                        backgroundColor: const Color(0xFFFBF5DE),
                        foregroundColor: const Color(0xFF202124),
                        side: const BorderSide(
                            color: Color(0xFF202124), width: 1.2),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      child: const Text(
                        'Close',
                        style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SlotReleasedScreen extends StatelessWidget {
  const _SlotReleasedScreen({this.onBackToSlots});

  final VoidCallback? onBackToSlots;

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        onBackToSlots?.call();
        Navigator.pop(context, true);
      },
      child: Scaffold(
        backgroundColor: _background,
        body: SafeArea(
          child: Column(
            children: [
              const Spacer(flex: 3),
              Center(
                child: Image.asset(
                  'assets/ic_slot_released_badge.png',
                  width: 110,
                  height: 110,
                  fit: BoxFit.contain,
                  errorBuilder: (_, __, ___) => Container(
                    width: 96,
                    height: 96,
                    decoration: const BoxDecoration(
                      color: Color(0xFF1DD505),
                      shape: BoxShape.circle,
                    ),
                    child: const Icon(
                      Icons.check_rounded,
                      size: 64,
                      color: Colors.white,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 28),
              const Text(
                'Slot Released!',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: 'Satoshi',
                  fontSize: 26,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFF202124),
                ),
              ),
              const SizedBox(height: 14),
              const Text(
                'This slot is now available for\nbooking on ACTIV.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: 'Satoshi',
                  fontSize: 16,
                  height: 1.4,
                  fontWeight: FontWeight.w500,
                  color: Color(0xFF202124),
                ),
              ),
              const Spacer(flex: 4),
              SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
                  child: SizedBox(
                    width: double.infinity,
                    height: 54,
                    child: ElevatedButton(
                      onPressed: () {
                        onBackToSlots?.call();
                        Navigator.pop(context, true);
                      },
                      style: ElevatedButton.styleFrom(
                        elevation: 0,
                        backgroundColor: const Color(0xFF000000),
                        foregroundColor: const Color(0xFFD8F34A),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      child: const Text(
                        'Back to Slots',
                        style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                          color: Color(0xFFD8F34A),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _WalkInReviewScreen extends StatefulWidget {
  const _WalkInReviewScreen({
    required this.venueName,
    required this.activityName,
    required this.court,
    required this.date,
    required this.slots,
    required this.participant,
    required this.payment,
    required this.onConfirm,
  });

  final String venueName;
  final String activityName;
  final String court;
  final DateTime date;
  final List<String> slots;
  final Map<String, String> participant;
  final Map<String, String> payment;
  final Future<Map<String, dynamic>> Function() onConfirm;

  @override
  State<_WalkInReviewScreen> createState() => _WalkInReviewScreenState();
}

class _WalkInReviewScreenState extends State<_WalkInReviewScreen> {
  bool _confirming = false;
  String? _error;

  Future<void> _confirm() async {
    if (_confirming) return;
    setState(() {
      _confirming = true;
      _error = null;
    });
    try {
      final result = await widget.onConfirm();
      if (!mounted) return;
      setState(() => _confirming = false);
      Navigator.pop(context, result);
    } catch (error) {
      if (mounted) {
        setState(() {
          _confirming = false;
          _error = error.toString().replaceFirst('Exception: ', '');
        });
      }
    }
  }

  Widget _card({required Widget child}) => Container(
        width: double.infinity,
        padding: const EdgeInsets.all(22),
        decoration: BoxDecoration(
            color: Colors.white, borderRadius: BorderRadius.circular(22)),
        child: child,
      );

  Text _line(String label, String value, {bool bold = false}) => Text.rich(
        TextSpan(children: [
          TextSpan(text: '$label: '),
          TextSpan(
              text: value,
              style: TextStyle(fontWeight: bold ? FontWeight.w700 : null)),
        ]),
        style: const TextStyle(
            fontFamily: 'Satoshi', fontSize: 17, color: Color(0xFF202124)),
      );

  @override
  Widget build(BuildContext context) => PopScope(
      canPop: !_confirming,
      child: Scaffold(
        backgroundColor: _background,
        body: SafeArea(
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 24, 24, 14),
              child: Row(children: [
                Material(
                    color: Colors.white,
                    shape: const CircleBorder(),
                    elevation: 0,
                    child: IconButton(
                        onPressed:
                            _confirming ? null : () => Navigator.pop(context),
                        icon: const Icon(Icons.arrow_back))),
                const SizedBox(width: 18),
                const Text('Review Booking',
                    style: TextStyle(
                        fontFamily: 'Satoshi',
                        fontSize: 27,
                        fontWeight: FontWeight.w700)),
              ]),
            ),
            Flexible(
              child: ListView(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 26),
                children: [
                  const Text('Review Walk-In Booking',
                      style: TextStyle(
                          fontFamily: 'Satoshi',
                          fontSize: 22,
                          fontWeight: FontWeight.w700)),
                  const SizedBox(height: 14),
                  _card(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _line('Venue', widget.venueName),
                          const SizedBox(height: 8),
                          _line('Activity', widget.activityName),
                          const SizedBox(height: 8),
                          _line('Court', widget.court),
                          const SizedBox(height: 8),
                          _line(
                              'Date',
                              DateFormat('dd MMMM yyyy, EEEE')
                                  .format(widget.date)),
                          const Divider(height: 28),
                          ...widget.slots.map((slot) => Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: Text(slot,
                                  style: const TextStyle(
                                      fontFamily: 'Satoshi', fontSize: 17)))),
                          const Divider(height: 28),
                          _line('Customer',
                              widget.participant['participantName']!,
                              bold: true),
                          const SizedBox(height: 14),
                          _line(
                              'Phone', widget.participant['participantPhone']!),
                          if (widget.participant['participantEmail']
                                  ?.isNotEmpty ==
                              true) ...[
                            const SizedBox(height: 14),
                            _line('Email',
                                widget.participant['participantEmail']!),
                          ],
                          const SizedBox(height: 14),
                          _line('Payment method',
                              widget.payment['paymentMethod']!.toUpperCase()),
                          if (widget.payment['amountPaise']?.isNotEmpty ==
                              true) ...[
                            const SizedBox(height: 8),
                            _line('Amount',
                                '₹ ${(int.parse(widget.payment['amountPaise']!) / 100).toStringAsFixed(2)}'),
                          ],
                          if (widget.payment['notes']?.isNotEmpty == true) ...[
                            const SizedBox(height: 14),
                            _line('Notes', widget.payment['notes']!),
                          ],
                        ]),
                  ),
                ],
              ),
            ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 20),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  if (_error != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(_error!,
                          style: const TextStyle(color: Color(0xFFB3261E)),
                          textAlign: TextAlign.center),
                    ),
                  Row(children: [
                    Expanded(
                        child: OutlinedButton(
                            onPressed: _confirming
                                ? null
                                : () => Navigator.pop(context),
                            style: OutlinedButton.styleFrom(
                                minimumSize: const Size.fromHeight(54),
                                foregroundColor: const Color(0xFF5F6064),
                                side:
                                    const BorderSide(color: Color(0xFFD4D8B8)),
                                shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(28))),
                            child: const Text('Edit'))),
                    const SizedBox(width: 14),
                    Expanded(
                        flex: 2,
                        child: ElevatedButton(
                            onPressed: _confirming ? null : _confirm,
                            style: ElevatedButton.styleFrom(
                                minimumSize: const Size.fromHeight(54),
                                backgroundColor: const Color(0xFF1F1F1F),
                                disabledBackgroundColor: Colors.black,
                                foregroundColor: _lime,
                                disabledForegroundColor: _lime,
                                shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(28))),
                            child: _confirming
                                ? const Row(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    children: [
                                        SizedBox(
                                            width: 18,
                                            height: 18,
                                            child: CircularProgressIndicator(
                                                strokeWidth: 2, color: _lime)),
                                        SizedBox(width: 8),
                                        Flexible(
                                            child: Text('Confirming...',
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: TextStyle(
                                                    fontFamily: 'Satoshi'))),
                                      ])
                                : Text(_error == null
                                    ? 'Confirm'
                                    : 'Retry confirmation'))),
                  ]),
                ]),
              ),
            ),
          ]),
        ),
      ));
}

class _BookableSlot {
  const _BookableSlot({
    required this.label,
    required this.startTime,
    required this.endTime,
    this.price,
    this.status = 'available',
    this.reservationId,
  });

  final String label;
  final String startTime;
  final String endTime;
  final String? price;
  final String status;
  final String? reservationId;

  bool get isAvailable => status == 'available';

  String get statusLabel => switch (status) {
        'walk_in_reserved' => 'Walk-In Reserved',
        'activ_booking' => 'ACTIV Booking',
        'not_operational' => 'Not Operational',
        _ => 'Unavailable',
      };

  factory _BookableSlot.fromStatus(Map<String, dynamic> json) {
    final start = json['startTime']?.toString() ?? '';
    final end = json['endTime']?.toString() ?? '';
    var status = json['status']?.toString() ?? 'available';
    if (status == 'blocked') status = 'not_operational';
    return _BookableSlot(
      label: '${_displayTime(start)} - ${_displayTime(end)}',
      startTime: start,
      endTime: end,
      status: status,
      reservationId: json['reservationId']?.toString(),
    );
  }

  static String _displayTime(String value) {
    final trimmed = value.trim();
    if (trimmed.contains('AM') || trimmed.contains('PM')) return trimmed;
    final parts = trimmed.split(':');
    if (parts.length < 2) return trimmed;
    final hour = int.tryParse(parts[0]) ?? 0;
    final minute = int.tryParse(parts[1]) ?? 0;
    final suffix = hour >= 12 ? 'PM' : 'AM';
    final displayHour = hour % 12 == 0 ? 12 : hour % 12;
    return '${displayHour.toString().padLeft(2, '0')}:${minute.toString().padLeft(2, '0')} $suffix';
  }

  static List<_BookableSlot> ensureFullDaySlots(List<_BookableSlot> source) {
    if (source.isEmpty) return const [];
    const hoursOrder = [
      5, 6, 7, 8, 9, 10, 11, // Morning: 5 AM - 12 PM
      12, 13, 14, 15, // Afternoon: 12 PM - 4 PM
      16, 17, 18, 19, 20, // Evening: 4 PM - 9 PM
      21, 22, 23, 0, 1, 2, 3, 4, // Night: 9 PM - 5 AM
    ];

    int? parseStartHour(String timeStr) {
      final trimmed = timeStr.trim();
      final match = RegExp(r'^(\d{1,2}):(\d{2})').firstMatch(trimmed);
      if (match == null) return null;
      var hour = int.parse(match[1]!);
      final upper = trimmed.toUpperCase();
      if (upper.contains('PM') && hour != 12) hour += 12;
      if (upper.contains('AM') && hour == 12) hour = 0;
      return hour;
    }

    final result = <_BookableSlot>[];
    final consumed = <_BookableSlot>{};
    final activeHours = source
        .map((slot) => parseStartHour(slot.startTime))
        .whereType<int>()
        .toSet();
    final firstHourIndex = hoursOrder.indexWhere(activeHours.contains);
    final lastHourIndex = hoursOrder.lastIndexWhere(activeHours.contains);
    if (firstHourIndex == -1) return source;

    for (final hour in hoursOrder.sublist(firstHourIndex, lastHourIndex + 1)) {
      final matches = source
          .where((s) =>
              !consumed.contains(s) && parseStartHour(s.startTime) == hour)
          .toList();
      if (matches.isNotEmpty) {
        result.addAll(matches);
        consumed.addAll(matches);
      } else {
        final startStr = '${hour.toString().padLeft(2, '0')}:00';
        final nextHour = (hour + 1) % 24;
        final endStr = '${nextHour.toString().padLeft(2, '0')}:00';
        result.add(_BookableSlot(
          label: '${_displayTime(startStr)} - ${_displayTime(endStr)}',
          startTime: startStr,
          endTime: endStr,
          status: 'not_operational',
        ));
      }
    }

    for (final s in source) {
      if (!consumed.contains(s)) {
        result.add(s);
      }
    }

    return result;
  }
}

class _CourtPickerSheet extends StatelessWidget {
  const _CourtPickerSheet({
    required this.courts,
    required this.selectedCourt,
  });

  final List<String> courts;
  final String selectedCourt;

  @override
  Widget build(BuildContext context) => SafeArea(
        top: false,
        child: Container(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * .58,
          ),
          padding: const EdgeInsets.fromLTRB(28, 10, 28, 28),
          decoration: const BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 56,
                  height: 5,
                  decoration: BoxDecoration(
                    color: const Color(0xFFD9D9D9),
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
              ),
              const SizedBox(height: 28),
              const Text('Select Court',
                  style: TextStyle(
                      fontFamily: 'Satoshi',
                      fontSize: 20,
                      color: Color(0xFF202124))),
              const SizedBox(height: 18),
              Flexible(
                child: ListView.separated(
                  shrinkWrap: true,
                  itemCount: courts.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 12),
                  itemBuilder: (context, index) {
                    final court = courts[index];
                    final selected = court == selectedCourt;
                    return Material(
                      color: selected ? const Color(0xFFF6E7FF) : Colors.white,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                        side: BorderSide(
                          color: selected ? _purple : _border,
                          width: selected ? 1.2 : 1,
                        ),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        onTap: () => Navigator.pop(context, court),
                        child: SizedBox(
                          height: 58,
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 22),
                            child: Row(children: [
                              Expanded(
                                child: Text(court,
                                    style: TextStyle(
                                        fontFamily: 'Satoshi',
                                        fontSize: 16,
                                        color: selected
                                            ? _purple
                                            : const Color(0xFF202124))),
                              ),
                              if (selected)
                                const Icon(Icons.check,
                                    color: _purple, size: 24),
                            ]),
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      );
}
