import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';

import '../../api_calling/api_constant.dart';
import '../../api_calling/api_request.dart';
import '../../Utills/india_time.dart';

const _background = Color(0xFFF7FBE3);
const _purple = Color(0xFFA536E5);
const _lime = Color(0xFFD8F34A);
TextStyle _text(double size,
        {bool bold = false, Color color = const Color(0xFF202020)}) =>
    TextStyle(
        fontFamily: 'Satoshi',
        fontSize: size,
        fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
        color: color);

String _payoutStatusLabel(dynamic value) {
  switch (value?.toString().toLowerCase()) {
    case 'success':
    case 'completed':
      return 'Success';
    case 'failed':
    case 'reversed':
      return 'Failed';
    default:
      return 'Pending';
  }
}

DateTimeRange _defaultRange() {
  final today = DateUtils.dateOnly(nowInIndia());
  return DateTimeRange(
      start: today.subtract(const Duration(days: 30)), end: today);
}

Future<DateTimeRange?> _pickRange(BuildContext context, DateTimeRange range) =>
    showDateRangePicker(
      context: context,
      firstDate: DateTime(2020),
      lastDate: nowInIndia(),
      initialDateRange: range,
      helpText: 'Select range',
      confirmText: 'Save',
      builder: (context, child) => Theme(
          data: Theme.of(context).copyWith(
            colorScheme: ColorScheme.fromSeed(seedColor: _purple)
                .copyWith(primary: _purple, secondary: const Color(0xFF08C9BB)),
            datePickerTheme: const DatePickerThemeData(
                rangePickerBackgroundColor: Color(0xFFFFF7FF),
                rangePickerHeaderBackgroundColor: Color(0xFFFFF7FF),
                rangePickerHeaderForegroundColor: Colors.black,
                rangeSelectionBackgroundColor: Color(0xFF08C9BB)),
          ),
          child: child!),
    );

Widget _dateField(DateTimeRange range, VoidCallback? onTap) => Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(8),
          side: const BorderSide(color: Color(0xFFD5DADA))),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: onTap,
        child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
            child: Row(children: [
              Expanded(
                  child: Text(
                      '${DateFormat('d MMM yyyy').format(range.start)} - ${DateFormat('d MMM yyyy').format(range.end)}',
                      style: _text(16))),
              const SizedBox(width: 8),
              const Icon(Icons.calendar_today_outlined, size: 24),
            ])),
      ),
    );

Widget _shell(BuildContext context, String title, Widget body,
        {Widget? action, Widget? bottom}) =>
    AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark.copyWith(
          statusBarColor: Colors.transparent,
          systemNavigationBarColor: _background),
      child: Scaffold(
          backgroundColor: _background,
          bottomNavigationBar: bottom == null
              ? null
              : SafeArea(
                  top: false,
                  child: Align(
                      heightFactor: 1,
                      child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 520),
                          child: Padding(
                              padding:
                                  const EdgeInsets.fromLTRB(20, 12, 20, 20),
                              child: bottom)))),
          body: SafeArea(
              child: Center(
                  child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Column(children: [
              Padding(
                  padding: const EdgeInsets.fromLTRB(20, 24, 20, 20),
                  child: Row(children: [
                    Material(
                        color: Colors.white,
                        shape: const CircleBorder(),
                        elevation: 4,
                        shadowColor: Colors.black12,
                        child: IconButton(
                            tooltip: 'Back',
                            onPressed: () => Navigator.maybePop(context),
                            icon: const Icon(Icons.arrow_back, size: 26))),
                    const SizedBox(width: 16),
                    Expanded(
                        child: FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.centerLeft,
                            child: Text(title, style: _text(24, bold: true)))),
                    if (action != null) action,
                  ])),
              Expanded(child: body),
            ]),
          )))),
    );

Map<String, String> _filters(DateTimeRange range, String status) => {
      'startDate': indiaDateKey(range.start),
      'endDate': indiaDateKey(range.end),
      'status': status,
    };

void _check(http.Response response) {
  if (response.statusCode == 401) {
    throw StateError('Your session has expired. Please sign in again.');
  }
  if (response.statusCode != 200) {
    if (response.statusCode == 400) {
      try {
        final message = jsonDecode(response.body)['message'];
        throw StateError(
            message is List ? message.join('\n') : message.toString());
      } on FormatException {
        /* Fall back to the service error for non-JSON responses. */
      }
    }
    throw StateError(
        'The payout service is temporarily unavailable. Please try again.');
  }
}

typedef SavePayoutReport = Future<bool> Function(
    String filename, Uint8List bytes);

class PayoutHistoryScreen extends StatefulWidget {
  const PayoutHistoryScreen(
      {super.key, this.client, this.initialRange, this.saveReport});
  final http.Client? client;
  final DateTimeRange? initialRange;
  final SavePayoutReport? saveReport;
  @override
  State<PayoutHistoryScreen> createState() => _PayoutHistoryScreenState();
}

class _PayoutHistoryScreenState extends State<PayoutHistoryScreen> {
  late DateTimeRange _range;
  String _status = 'all';
  bool _loading = true, _loadingMore = false;
  String? _error;
  List<Map<String, dynamic>> _records = [];
  List<Map<String, dynamic>> _upcoming = [];
  double _upcomingTotal = 0;
  int _page = 1, _totalPages = 1, _request = 0;
  @override
  void initState() {
    super.initState();
    _range = widget.initialRange ?? _defaultRange();
    _load();
  }

  Future<void> _load({bool more = false}) async {
    final request = ++_request, page = more ? _page + 1 : 1;
    setState(() {
      _loading = !more;
      _loadingMore = more;
      _error = null;
    });
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final uri = Uri.parse('$BASE_URL/payouts/my').replace(queryParameters: {
        ..._filters(_range, _status),
        'page': '$page',
        'limit': '20'
      });
      final response = await (widget.client?.get ?? http.get)(uri,
              headers: {'Authorization': 'Bearer $token'})
          .timeout(const Duration(seconds: 20));
      _check(response);
      final data = jsonDecode(response.body)['data'];
      final records = (data['items'] as List)
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final upcomingData = data['upcoming'] is Map
          ? Map<String, dynamic>.from(data['upcoming'] as Map)
          : <String, dynamic>{};
      final upcoming = (upcomingData['items'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      if (!mounted || request != _request) return;
      setState(() {
        _records = more ? [..._records, ...records] : records;
        if (!more) {
          _upcoming = upcoming;
          _upcomingTotal =
              (upcomingData['totalAmount'] as num?)?.toDouble() ?? 0;
        }
        _page = page;
        _totalPages = (data['totalPages'] as num?)?.toInt() ?? 1;
      });
    } catch (error) {
      if (!mounted || request != _request) return;
      setState(() => _error = error is StateError
          ? error.message
          : 'Unable to load payout history. Please try again.');
    } finally {
      if (mounted && request == _request) {
        setState(() {
          _loading = false;
          _loadingMore = false;
        });
      }
    }
  }

  Future<void> _chooseDates() async {
    final range = await _pickRange(context, _range);
    if (range == null || !mounted) return;
    setState(() => _range = range);
    await _load();
  }

  String _money(dynamic value) => NumberFormat('#,##0.00', 'en_IN')
      .format((value as num?)?.toDouble() ?? 0);

  Widget _upcomingSummary() {
    if (_upcoming.isEmpty) return const SizedBox.shrink();
    return Card(
      margin: const EdgeInsets.only(top: 12, bottom: 4),
      color: const Color(0xFFFFF8E8),
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      child: ExpansionTile(
        title: Text('Estimated Upcoming Payouts', style: _text(15, bold: true)),
        subtitle: Text(
            '${_upcoming.length} eligible booking${_upcoming.length == 1 ? '' : 's'} · ₹${_money(_upcomingTotal)}',
            style: _text(13, color: const Color(0xFF8A6200))),
        children: [
          for (final item in _upcoming)
            ListTile(
              dense: true,
              title: Text(item['reference']?.toString() ?? '-',
                  style: _text(13, bold: true)),
              subtitle: Text(item['venueName']?.toString() ?? 'Venue',
                  style: _text(12)),
              trailing: Text('₹${_money(item['amount'])}',
                  style: _text(14, bold: true)),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
            child: Text(
                'Estimated entitlement only; not a finalized settlement or bank transfer.',
                style: _text(12, color: const Color(0xFF8A6200))),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => _shell(
        context,
        'Payout History',
        Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Column(children: [
              _dateField(_range, _chooseDates),
              const SizedBox(height: 18),
              LayoutBuilder(builder: (context, constraints) {
                const options = {
                  'all': 'All',
                  'success': 'Successful',
                  'pending': 'Pending',
                  'failed': 'Failed'
                };
                final controls = options.entries
                    .map((option) => OutlinedButton(
                          onPressed: () {
                            if (_status == option.key) return;
                            setState(() => _status = option.key);
                            _load();
                          },
                          style: OutlinedButton.styleFrom(
                              backgroundColor: _status == option.key
                                  ? _purple
                                  : Colors.transparent,
                              foregroundColor: _status == option.key
                                  ? Colors.white
                                  : const Color(0xFF484848),
                              padding:
                                  const EdgeInsets.symmetric(horizontal: 8),
                              minimumSize: const Size(0, 34),
                              side: BorderSide(
                                  color: _status == option.key
                                      ? _purple
                                      : const Color(0xFF484848)),
                              shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(8))),
                          child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(option.value,
                                  maxLines: 1,
                                  softWrap: false,
                                  style: _text(15,
                                      color: _status == option.key
                                          ? Colors.white
                                          : const Color(0xFF484848)))),
                        ))
                    .toList();
                return constraints.maxWidth < 290 ||
                        MediaQuery.textScalerOf(context).scale(1) > 1.2
                    ? Wrap(spacing: 10, runSpacing: 8, children: controls)
                    : Row(children: [
                        for (var i = 0; i < controls.length; i++) ...[
                          if (i > 0) const SizedBox(width: 10),
                          Expanded(child: controls[i]),
                        ]
                      ]);
              }),
              const SizedBox(height: 12),
              _upcomingSummary(),
              Expanded(
                  child: _loading
                      ? const Center(
                          child: CircularProgressIndicator(color: _purple))
                      : _error != null
                          ? Center(
                              child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                  Text(_error!,
                                      style: _text(14),
                                      textAlign: TextAlign.center),
                                  TextButton(
                                      onPressed: () => _load(),
                                      child: const Text('Retry')),
                                ]))
                          : _records.isEmpty
                              ? LayoutBuilder(
                                  builder: (context, constraints) =>
                                      RefreshIndicator(
                                          onRefresh: () => _load(),
                                          child: ListView(
                                              physics:
                                                  const AlwaysScrollableScrollPhysics(),
                                              children: [
                                                SizedBox(
                                                    height:
                                                        constraints.maxHeight,
                                                    child: Align(
                                                        alignment:
                                                            const Alignment(
                                                                0, -0.35),
                                                        child: Text(
                                                            'No finalized payout records found',
                                                            style: _text(16))))
                                              ])))
                              : RefreshIndicator(
                                  onRefresh: () => _load(),
                                  child: ListView.builder(
                                      padding:
                                          const EdgeInsets.only(bottom: 20),
                                      itemCount: _records.length +
                                          (_page < _totalPages ? 1 : 0),
                                      itemBuilder: (context, index) {
                                        if (index == _records.length) {
                                          return Center(
                                              child: TextButton(
                                                  onPressed: _loadingMore
                                                      ? null
                                                      : () => _load(more: true),
                                                  child: _loadingMore
                                                      ? const SizedBox(
                                                          width: 18,
                                                          height: 18,
                                                          child:
                                                              CircularProgressIndicator(
                                                                  strokeWidth:
                                                                      2))
                                                      : const Text(
                                                          'Load More')));
                                        }
                                        return _record(_records[index]);
                                      }))),
            ])),
        action: IconButton(
            tooltip: 'Export report',
            icon: const Icon(Icons.file_download_outlined, size: 30),
            onPressed: () => Navigator.push(
                context,
                MaterialPageRoute(
                    builder: (_) => ExportPayoutReportScreen(
                        client: widget.client,
                        initialRange: _range,
                        status: _status,
                        saveReport: widget.saveReport)))),
      );

  Widget _record(Map<String, dynamic> record) {
    final status = record['status'].toString().toLowerCase(),
        date = DateTime.tryParse((record['settlementCycle'] ??
                record['payoutDate'] ??
                record['expectedSettlementDate'] ??
                '')
            .toString());
    final statusLabel = _payoutStatusLabel(status);
    final isSimulated = record['isSimulated'] == true ||
        record['provider']?.toString().toUpperCase() == 'FAKE' ||
        record['reference']?.toString().toLowerCase().startsWith('fake:') ==
            true;
    final bookingsCount =
        (record['allocatedBookingCount'] as num?)?.toInt() ?? 0;
    final venues = record['venueBreakdown'] is List
        ? (record['venueBreakdown'] as List).length
        : (record['includedVenueCount'] as num?)?.toInt() ?? 0;
    final cycleDate =
        DateTime.tryParse((record['settlementCycle'] ?? '').toString());
    final statusColor = status == 'success'
        ? const Color(0xFF12D000)
        : status == 'failed'
            ? const Color(0xFFFF5757)
            : const Color(0xFFE39700);
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => record['source'] == 'booking'
              ? PayoutTransactionDetailsScreen(
                  bookingId: record['id'].toString(),
                  client: widget.client,
                )
              : PayoutSettlementDetailsScreen(
                  record: record, client: widget.client))),
      child: Container(
        margin: const EdgeInsets.only(bottom: 16),
        padding: const EdgeInsets.fromLTRB(20, 12, 16, 12),
        decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: const Color(0xFFD5DADA))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
                child: Text(
                    date == null
                        ? (cycleDate == null
                            ? '-'
                            : formatIndiaDate(cycleDate, 'd MMM yyyy'))
                        : formatIndiaDate(date, 'd MMM yyyy'),
                    style: _text(18, bold: true))),
            if (isSimulated)
              Container(
                margin: const EdgeInsets.only(right: 6),
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: const Color(0xFFEDE7F6),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text('Simulated',
                    style: _text(11, bold: true, color: _purple)),
              ),
            const Icon(Icons.chevron_right, size: 28),
          ]),
          if (record['source'] == 'automated' &&
              (bookingsCount > 0 || venues > 0)) ...[
            const SizedBox(height: 4),
            Text(
              [
                if (bookingsCount > 0)
                  '$bookingsCount ${bookingsCount == 1 ? 'booking' : 'bookings'}',
                if (venues > 0) '$venues ${venues == 1 ? 'venue' : 'venues'}',
                if (cycleDate != null)
                  'Cycle ${formatIndiaDate(cycleDate, 'd MMM yyyy')}',
              ].join(' · '),
              style: _text(12, color: const Color(0xFF666666)),
            ),
          ],
          const SizedBox(height: 12),
          Row(children: [
            Text('₹ ', style: _text(16)),
            Text(
                NumberFormat('#,##0.00', 'en_IN')
                    .format((record['amount'] as num?)?.toDouble() ?? 0),
                style: _text(20, bold: true)),
            const Spacer(),
            Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
                decoration: BoxDecoration(
                    color: statusColor,
                    borderRadius: BorderRadius.circular(22)),
                child: Text(statusLabel,
                    style: _text(14, color: Colors.white, bold: true))),
          ]),
        ]),
      ),
    );
  }
}

class _StatementDownload extends StatefulWidget {
  const _StatementDownload({required this.path, this.client});
  final String path;
  final http.Client? client;

  @override
  State<_StatementDownload> createState() => _StatementDownloadState();
}

class _StatementDownloadState extends State<_StatementDownload> {
  bool _downloading = false;

  Future<void> _downloadStatement() async {
    if (_downloading) return;
    setState(() => _downloading = true);
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final response = await (widget.client?.get ?? http.get)(
        Uri.parse('$BASE_URL/${widget.path}'),
        headers: {'Authorization': 'Bearer $token'},
      ).timeout(const Duration(seconds: 45));
      _check(response);
      final data = Map<String, dynamic>.from(jsonDecode(response.body)['data']);
      final filename = data['filename'] as String? ?? 'ACTIV_Transaction.pdf';
      final bytes = base64Decode(data['base64'] as String);
      final saved = await FilePicker.platform.saveFile(
            dialogTitle: 'Save transaction statement',
            fileName: filename,
            type: FileType.custom,
            allowedExtensions: const ['pdf'],
            bytes: bytes,
          ) !=
          null;
      if (saved && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Transaction statement downloaded.')));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(error is StateError
                ? error.message
                : 'Unable to download the transaction statement.')));
      }
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  @override
  Widget build(BuildContext context) => IconButton(
      tooltip: 'Download statement',
      onPressed: _downloading ? null : _downloadStatement,
      icon: _downloading
          ? const SizedBox(
              width: 22,
              height: 22,
              child: CircularProgressIndicator(strokeWidth: 2))
          : const Icon(Icons.file_download_outlined, size: 30));
}

class PayoutSettlementDetailsScreen extends StatefulWidget {
  const PayoutSettlementDetailsScreen({
    super.key,
    required this.record,
    this.client,
  });
  final Map<String, dynamic> record;
  final http.Client? client;

  @override
  State<PayoutSettlementDetailsScreen> createState() =>
      _PayoutSettlementDetailsScreenState();
}

class _PayoutSettlementDetailsScreenState
    extends State<PayoutSettlementDetailsScreen> {
  Map<String, dynamic> get record => widget.record;

  Widget _creditedBankCard() {
    final verified = record['bankVerified'] == true;
    final isPrimary = record['isPrimary'] == true;
    final last4 = (record['accountLast4'] ?? '').toString().trim();
    final maskedAccount = last4.isEmpty ? '-' : 'XXXX XXXX $last4';
    final holder = (record['accountHolderName'] ?? '').toString().trim();
    final bankName = (record['bankName'] ?? '').toString().trim();
    final ifsc = (record['ifscCode'] ?? '').toString().trim();
    return _card(
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.account_balance_outlined,
              color: Color(0xFF8A8A8A), size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: FittedBox(
              alignment: Alignment.centerLeft,
              fit: BoxFit.scaleDown,
              child: Text(
                'Credited Bank Account Details',
                maxLines: 1,
                style: _text(14, bold: true),
              ),
            ),
          ),
          const SizedBox(width: 8),
          if (isPrimary) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              decoration: BoxDecoration(
                color: _purple.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(20),
              ),
              child:
                  Text('Primary', style: _text(10, bold: true, color: _purple)),
            ),
            const SizedBox(width: 6),
          ],
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color:
                  verified ? const Color(0xFF12D000) : const Color(0xFFE39700),
              borderRadius: BorderRadius.circular(20),
            ),
            child: Text(
              verified ? 'Verified' : 'Pending',
              style: _text(10, bold: true, color: Colors.white),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        if (holder.isNotEmpty) ...[
          Text(holder, style: _text(13)),
          const SizedBox(height: 6),
        ],
        Text(bankName.isEmpty ? '-' : bankName, style: _text(13)),
        const SizedBox(height: 6),
        Text('A/C No. $maskedAccount', style: _text(13)),
        const SizedBox(height: 6),
        Text('IFSC: ${ifsc.isEmpty ? '-' : ifsc}', style: _text(13)),
      ]),
    );
  }

  String _money(dynamic value) => NumberFormat('#,##0.00', 'en_IN')
      .format((value as num?)?.toDouble() ?? 0);

  String _paiseMoney(dynamic paise, dynamic fallback) {
    final value = paise is num ? paise.toDouble() : double.tryParse('$paise');
    return _money(value == null ? fallback : value / 100);
  }

  String _date(dynamic value) {
    final parsed = DateTime.tryParse(value?.toString() ?? '');
    return parsed == null
        ? '-'
        : formatIndiaDateTime(parsed, 'd MMM yyyy, hh:mm a');
  }

  String _holdReason(String reason) => switch (reason.toUpperCase()) {
        'SETTLEMENT_PROVIDER_DISABLED' =>
          'Settlement calculated. Bank transfer is not currently enabled.',
        'REFUND_AFTER_ALLOCATION' =>
          'This settlement is under review because a customer refund was recorded.',
        'PARTNER_PAYOUT_LIMIT' =>
          'This settlement requires review against the approved payout limit.',
        'BELOW_MINIMUM_PAYOUT' =>
          'This settlement is below the minimum bank-transfer amount.',
        'DAILY_PAYOUT_LIMIT' =>
          'This settlement is awaiting the next available transfer window.',
        _ => 'This settlement is on hold for review.',
      };

  Widget _card(Widget child,
          {Color color = Colors.white, EdgeInsets? padding}) =>
      Container(
        width: double.infinity,
        margin: const EdgeInsets.only(bottom: 12),
        padding:
            padding ?? const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
        decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: const Color(0xFFD5DADA))),
        child: child,
      );

  Widget _line(String label, dynamic value,
          {Color? valueColor, bool bold = false}) =>
      Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Text(label, style: _text(15, bold: bold))),
            const SizedBox(width: 12),
            Expanded(
                child: Text(value?.toString() ?? '-',
                    textAlign: TextAlign.right,
                    style: _text(15,
                        bold: bold,
                        color: valueColor ?? const Color(0xFF202020))))
          ]));

  Widget _chip(String label, Color color,
          {double fontSize = 11.5, double horizontalPadding = 12}) =>
      Container(
          padding:
              EdgeInsets.symmetric(horizontal: horizontalPadding, vertical: 5),
          decoration: BoxDecoration(
              color: color, borderRadius: BorderRadius.circular(20)),
          child: Text(
            label,
            maxLines: 1,
            softWrap: false,
            style: _text(fontSize, bold: true, color: Colors.white),
          ));

  Widget _venueChip() {
    final gst = record['isGstRegistered'];
    final Widget chip;
    if (gst == true) {
      chip = _chip('GST Registered Venue', _purple,
          fontSize: 11, horizontalPadding: 11);
    } else if (gst == false) {
      chip = _chip('Non-GST Registered Venue', const Color(0xFFFF5757),
          fontSize: 11, horizontalPadding: 11);
    } else {
      chip = _chip('Venue classification unavailable', const Color(0xFF8A8A8A),
          fontSize: 11, horizontalPadding: 11);
    }
    return FittedBox(
        fit: BoxFit.scaleDown, alignment: Alignment.centerRight, child: chip);
  }

  Widget _allocationBreakdown() {
    final venues =
        (record['venueBreakdown'] as List?)?.whereType<Map>().toList() ??
            const [];
    final allocations =
        (record['bookingAllocations'] as List?)?.whereType<Map>().toList() ??
            const [];
    if (venues.isEmpty && allocations.isEmpty) return const SizedBox.shrink();
    return _card(
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Included settlement allocations', style: _text(16, bold: true)),
      const SizedBox(height: 8),
      for (final venue in venues)
        _line(
            '${venue['venueName'] ?? 'Venue'} (${venue['bookingCount'] ?? 0} bookings)',
            '₹${_paiseMoney(venue['amountPaise'], venue['amount'])}'),
      if (allocations.isNotEmpty) ...[
        const Divider(),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text(
            'View all ${allocations.length} included ${allocations.length == 1 ? 'booking' : 'bookings'}',
            style: _text(14, bold: true),
          ),
          children: [
            for (final allocation in allocations)
              InkWell(
                onTap: allocation['bookingId'] == null
                    ? null
                    : () => Navigator.of(context).push(MaterialPageRoute(
                        builder: (_) => PayoutTransactionDetailsScreen(
                              bookingId: allocation['bookingId'].toString(),
                              client: widget.client,
                            ))),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            (allocation['bookingReference'] ??
                                    allocation['bookingId'] ??
                                    '-')
                                .toString(),
                            style: _text(13, bold: true),
                          ),
                          if (allocation['venueName'] != null)
                            Text(
                              allocation['venueName'].toString(),
                              style: _text(11, color: const Color(0xFF666666)),
                            ),
                        ],
                      ),
                    ),
                    Text(
                      '₹${_paiseMoney(allocation['amountPaise'], allocation['amount'])}',
                      style: _text(13, bold: true),
                    ),
                    if (allocation['bookingId'] != null)
                      const Icon(Icons.chevron_right,
                          size: 18, color: Color(0xFF8A8A8A)),
                  ]),
                ),
              ),
          ],
        ),
      ],
    ]));
  }

  String _formatPercent(num percent) {
    final value = percent.toDouble();
    if ((value - value.roundToDouble()).abs() < 0.005) {
      return value.round().toString();
    }
    return value.toStringAsFixed(2).replaceFirst(RegExp(r'\.?0+$'), '');
  }

  Widget _breakdownLine(
    String label,
    dynamic value, {
    Color? valueColor,
    bool bold = false,
  }) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              softWrap: false,
              overflow: TextOverflow.ellipsis,
              style: _text(14, bold: bold),
            ),
          ),
          const SizedBox(width: 10),
          Text(
            value?.toString() ?? '-',
            maxLines: 1,
            softWrap: false,
            textAlign: TextAlign.right,
            style: _text(14,
                bold: bold, color: valueColor ?? const Color(0xFF202020)),
          ),
        ]),
      );

  Widget _gstBreakdownRow(
    BuildContext context, {
    required bool gstRegistered,
    required String value,
  }) {
    const heading = 'GST on Commission (18%):';
    final message = gstRegistered
        ? '$heading GST is charged on the ACTIV Platform '
            'Service Fee (Commission). GST-registered venues may claim this '
            'amount as Input Tax Credit (ITC), subject to applicable GST laws.'
        : '$heading GST is charged on the ACTIV Platform '
            'Service Fee (Commission). Since this venue is not registered '
            'under GST, this amount is not eligible for Input Tax Credit (ITC).';
    final richMessage = TextSpan(children: [
      const TextSpan(
          text: heading, style: TextStyle(fontWeight: FontWeight.w700)),
      TextSpan(text: message.substring(heading.length)),
    ]);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
        Expanded(
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Flexible(
              child: Text(
                'GST on Commission (18%)',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: _text(14),
              ),
            ),
            const SizedBox(width: 6),
            InkWell(
              borderRadius: BorderRadius.circular(20),
              onTap: () => showDialog<void>(
                context: context,
                barrierColor: Colors.black54,
                builder: (dialogContext) => Dialog(
                  backgroundColor: Colors.transparent,
                  insetPadding: const EdgeInsets.symmetric(horizontal: 28),
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(24, 28, 24, 18),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF1ECF6),
                      borderRadius: BorderRadius.circular(30),
                    ),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          gstRegistered
                              ? 'GST Registered Venue'
                              : 'Non-GST Registered Venue',
                          style: _text(20, bold: true),
                        ),
                      ),
                      const SizedBox(height: 18),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Text.rich(
                          richMessage,
                          style: _text(15).copyWith(height: 1.45),
                        ),
                      ),
                      const SizedBox(height: 18),
                      Align(
                        alignment: Alignment.centerRight,
                        child: TextButton(
                          onPressed: () => Navigator.pop(dialogContext),
                          style: TextButton.styleFrom(
                            foregroundColor: const Color(0xFF6D4CB3),
                            backgroundColor: const Color(0xFFE7DDF2),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 18, vertical: 9),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(24),
                            ),
                            textStyle: _text(15),
                          ),
                          child: const Text('Close'),
                        ),
                      ),
                    ]),
                  ),
                ),
              ),
              child: const Icon(Icons.info_outline, color: _purple, size: 18),
            ),
          ]),
        ),
        const SizedBox(width: 12),
        Text(value, style: _text(14, color: _purple)),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final status = record['status']?.toString().toLowerCase() ?? 'pending';
    final completed = status == 'success';
    final statusColor = status == 'success'
        ? const Color(0xFF12D000)
        : status == 'failed'
            ? const Color(0xFFFF5757)
            : const Color(0xFFE39700);
    final amount = (record['amount'] as num?)?.toDouble() ?? 0;
    final commission = (record['commission'] as num?)?.toDouble() ?? 0;
    final discounts = (record['discounts'] as num?)?.toDouble() ?? 0;
    final adjustments = (record['adjustments'] as num?)?.toDouble() ?? 0;
    final credited = (record['creditedAmount'] as num?)?.toDouble() ?? 0;
    final tdsNum = record['tdsAmount'] is num
        ? (record['tdsAmount'] as num).toDouble()
        : null;
    final tdsRateBps = (record['tdsRateBps'] as num?)?.toDouble() ?? 10;
    final partnerEntitlement =
        (record['grossEntitlement'] as num?)?.toDouble() ?? amount;
    final grossAmount = (record['grossBookingAmount'] as num?)?.toDouble() ??
        (amount + commission);
    final num? rawCommissionPercent = record['commissionPercent'] is num
        ? record['commissionPercent'] as num
        : (grossAmount > 0 && commission > 0)
            ? (commission / grossAmount) * 100
            : null;
    final commissionLabel = rawCommissionPercent != null
        ? ' (${_formatPercent(rawCommissionPercent)}%)'
        : '';
    final rawGst = record['commissionGst'] ?? record['gstOnCommission'];
    final hasGstAmount = rawGst is num;
    final gstValueText = hasGstAmount ? '-  ₹${_money(rawGst)}' : '-';
    final isSimulated = record['isSimulated'] == true ||
        record['provider']?.toString().toUpperCase() == 'FAKE' ||
        record['reference']?.toString().toLowerCase().startsWith('fake:') ==
            true;
    final cycleParsed =
        DateTime.tryParse((record['settlementCycle'] ?? '').toString());
    final cycleLabel = cycleParsed != null
        ? formatIndiaDate(cycleParsed, 'd MMM yyyy')
        : (record['settlementCycle']?.toString() ?? '-');
    return _shell(
        context,
        'Settlement Details',
        ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          _card(
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  _chip(_payoutStatusLabel(status), statusColor,
                      fontSize: 12, horizontalPadding: 16),
                  const SizedBox(width: 8),
                  if (isSimulated)
                    _chip('Simulated (FAKE)', _purple,
                        fontSize: 11, horizontalPadding: 11)
                  else
                    Flexible(child: _venueChip()),
                ],
              ),
              const SizedBox(height: 12),
              Text(completed ? 'Final amount received' : 'Expected Payout',
                  style: _text(12)),
              const SizedBox(height: 2),
              Text('₹${_money(completed ? credited : amount)}',
                  style: _text(24, bold: true)),
              const SizedBox(height: 10),
              Text(completed ? 'Payout Date' : 'Expected settlement',
                  style: _text(12, bold: true)),
              const SizedBox(height: 2),
              Text(
                  _date(
                      record['payoutDate'] ?? record['expectedSettlementDate']),
                  style: _text(12)),
            ]),
            color: Colors.transparent,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          ),
          _card(Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Full-day payout breakdown', style: _text(16, bold: true)),
            const SizedBox(height: 8),
            _breakdownLine(
                'Total eligible booking amount', '+  ₹${_money(grossAmount)}',
                valueColor: const Color(0xFF12C900)),
            if (discounts != 0)
              _breakdownLine(
                  'Discounts & subsidies', '-  ₹${_money(discounts)}',
                  valueColor: const Color(0xFFFF5757)),
            _breakdownLine(
                'ACTIV Commission$commissionLabel', '-  ₹${_money(commission)}',
                valueColor: const Color(0xFFFF5757)),
            _gstBreakdownRow(
              context,
              gstRegistered: record['isGstRegistered'] == true,
              value: gstValueText,
            ),
            if (adjustments != 0)
              _breakdownLine('Adjustments', '₹${_money(adjustments)}',
                  valueColor: _purple),
            const Divider(color: Color(0xFF8BC48B)),
            _breakdownLine(
                'Partner entitlement', '₹${_money(partnerEntitlement)}',
                bold: true),
            if (tdsNum != null) ...[
              _breakdownLine('TDS (${_formatPercent(tdsRateBps / 100)}%)',
                  '-  ₹${_money(tdsNum)}',
                  valueColor: const Color(0xFFFF5757)),
              const Divider(color: Color(0xFF8BC48B)),
            ] else if (record['source'] == 'automated') ...[
              _breakdownLine('TDS deduction', 'Not recorded for this historical settlement'),
              const Divider(color: Color(0xFF8BC48B)),
            ],
            _breakdownLine(completed ? 'Net Received' : 'Net Payable',
                completed ? '₹${_money(credited)}' : '₹${_money(amount)}',
                bold: true),
          ])),
          _card(Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Settlement information', style: _text(18, bold: true)),
            const SizedBox(height: 8),
            _line('Status', _payoutStatusLabel(status)),
            _line('Settlement cycle (T+2)', cycleLabel),
            if (record['transferMode'] != null)
              _line('Transfer mode', record['transferMode']),
            if (record['finalizationCutoffAt'] != null)
              _line('Settlement cutoff', _date(record['finalizationCutoffAt'])),
            _line(
                'Expected settlement', _date(record['expectedSettlementDate'])),
            _line('Completed at',
                _date(record['payoutCompletionDate'] ?? record['payoutDate'])),
            _line('Reversed at', _date(record['reversalDate'])),
            _line('Allocated bookings', record['allocatedBookingCount'] ?? 0),
            _line('Provider reference',
                record['providerReference'] ?? record['reference'] ?? '-'),
            _line('UTR', record['utr'] ?? '-'),
            _line('Bank',
                '${record['bankName'] ?? '-'} •••• ${record['accountLast4'] ?? '-'}'),
            if (record['holdReason'] != null)
              _line('Why it is on hold',
                  _holdReason(record['holdReason'].toString())),
            if (record['failureReason'] != null)
              _line('Failure / reversal', record['failureReason']),
          ])),
          _allocationBreakdown(),
          _creditedBankCard(),
        ]),
        action: _StatementDownload(
          path: "payouts/${record['id']}/statement",
          client: widget.client,
        ));
  }
}

class PayoutTransactionDetailsScreen extends StatefulWidget {
  const PayoutTransactionDetailsScreen(
      {super.key, required this.bookingId, this.client});
  final String bookingId;
  final http.Client? client;

  @override
  State<PayoutTransactionDetailsScreen> createState() =>
      _PayoutTransactionDetailsScreenState();
}

class _PayoutTransactionDetailsScreenState
    extends State<PayoutTransactionDetailsScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final response = await (widget.client?.get ?? http.get)(
        Uri.parse('$BASE_URL/bookings/${widget.bookingId}/payout-statement'),
        headers: {'Authorization': 'Bearer $token'},
      ).timeout(const Duration(seconds: 20));
      _check(response);
      final data = jsonDecode(response.body)['data'];
      if (mounted) setState(() => _data = Map<String, dynamic>.from(data));
    } catch (error) {
      if (mounted) {
        setState(() => _error = error is StateError
            ? error.message
            : 'Unable to load transaction details. Please try again.');
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _money(dynamic value) => NumberFormat('#,##0.00', 'en_IN')
      .format((value as num?)?.toDouble() ?? 0);

  String _date(dynamic value) {
    final date = DateTime.tryParse(value?.toString() ?? '');
    return date == null
        ? '-'
        : formatIndiaDateTime(date, 'd MMM yyyy, hh:mm a');
  }

  Widget _card(Widget child) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: const Color(0xFFD5DADA))),
        child: child,
      );

  Widget _line(String label, dynamic value,
          {bool bold = false, Color? valueColor}) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              flex: 6,
              child: FittedBox(
                  alignment: Alignment.centerLeft,
                  fit: BoxFit.scaleDown,
                  child:
                      Text(label, maxLines: 1, style: _text(14, bold: bold)))),
          const SizedBox(width: 8),
          Expanded(
              flex: 4,
              child: FittedBox(
                  alignment: Alignment.centerRight,
                  fit: BoxFit.scaleDown,
                  child: Text(value?.toString() ?? '-',
                      maxLines: 1,
                      textAlign: TextAlign.right,
                      style: _text(14,
                          bold: bold,
                          color: valueColor ?? const Color(0xFF202020)))))
        ]),
      );

  Widget _gstLine({required bool gstRegistered, required dynamic value}) {
    const heading = 'GST on Commission (18%):';
    final message = gstRegistered
        ? '$heading GST is charged on the ACTIV Platform '
            'Service Fee (Commission). GST-registered venues may claim this '
            'amount as Input Tax Credit (ITC), subject to applicable GST laws.'
        : '$heading GST is charged on the ACTIV Platform '
            'Service Fee (Commission). Since this venue is not registered '
            'under GST, this amount is not eligible for Input Tax Credit (ITC).';
    final richMessage = TextSpan(children: [
      const TextSpan(
          text: heading, style: TextStyle(fontWeight: FontWeight.w700)),
      TextSpan(text: message.substring(heading.length)),
    ]);
    return Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              flex: 7,
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Text('GST on Commission (18%)', style: _text(10)),
                const SizedBox(width: 4),
                Tooltip(
                    richMessage: richMessage,
                    child: InkWell(
                        borderRadius: BorderRadius.circular(20),
                        onTap: () => _showGstInfo(gstRegistered, richMessage),
                        child: const Icon(Icons.info_outline,
                            color: _purple, size: 14)))
              ])),
          const SizedBox(width: 8),
          Expanded(
              flex: 3,
              child: FittedBox(
                  alignment: Alignment.centerRight,
                  fit: BoxFit.scaleDown,
                  child: Text(value?.toString() ?? '-',
                      maxLines: 1,
                      textAlign: TextAlign.right,
                      style: _text(10, color: const Color(0xFF9C35E8)))))
        ]));
  }

  Future<void> _showGstInfo(bool gstRegistered, InlineSpan message) async {
    await showDialog<void>(
        context: context,
        barrierColor: Colors.black54,
        builder: (dialogContext) => Dialog(
            backgroundColor: Colors.transparent,
            insetPadding: const EdgeInsets.symmetric(horizontal: 28),
            child: Container(
                padding: const EdgeInsets.fromLTRB(24, 28, 24, 18),
                decoration: BoxDecoration(
                    color: const Color(0xFFF1ECF6),
                    borderRadius: BorderRadius.circular(30)),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                          gstRegistered
                              ? 'GST Registered Venue'
                              : 'Non-GST Registered Venue',
                          style: _text(22, bold: true))),
                  const SizedBox(height: 24),
                  Align(
                      alignment: Alignment.centerLeft,
                      child: Text.rich(message,
                          style: _text(16).copyWith(height: 1.45))),
                  const SizedBox(height: 22),
                  Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                          onPressed: () => Navigator.pop(dialogContext),
                          style: TextButton.styleFrom(
                              foregroundColor: const Color(0xFF6D4CB3),
                              backgroundColor: const Color(0xFFE7DDF2),
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 18, vertical: 9),
                              shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(24)),
                              textStyle: _text(16)),
                          child: const Text('Close')))
                ]))));
  }

  Widget _bankDetailsCard(Map<String, dynamic> bank) => _card(
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const Icon(Icons.account_balance_outlined,
                color: Color(0xFF8A8A8A), size: 18),
            const SizedBox(width: 8),
            Expanded(
                child: FittedBox(
                    alignment: Alignment.centerLeft,
                    fit: BoxFit.scaleDown,
                    child: Text('Credited Bank Account Details',
                        maxLines: 1, style: _text(12, bold: true)))),
            const SizedBox(width: 12),
            Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                    color: bank['verified'] == true
                        ? Colors.green
                        : const Color(0xFFFFB52E),
                    borderRadius: BorderRadius.circular(22)),
                child: Text(bank['verified'] == true ? 'Verified' : 'Pending',
                    style: _text(8, bold: true, color: Colors.white))),
          ]),
          const SizedBox(height: 12),
          Text(bank['accountHolderName']?.toString() ?? '-', style: _text(10)),
          const SizedBox(height: 10),
          Text(bank['bankName']?.toString() ?? '-', style: _text(10)),
          const SizedBox(height: 10),
          Text('A/C No. ${bank['accountNumber'] ?? '-'}', style: _text(10)),
          const SizedBox(height: 10),
          Text('IFSC: ${bank['ifscCode'] ?? '-'}', style: _text(10)),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return _shell(
      context,
      'Transaction Details',
      _loading
          ? const Center(child: CircularProgressIndicator(color: _purple))
          : _error != null
              ? Center(child: Text(_error!, style: _text(15)))
              : data == null
                  ? const SizedBox.shrink()
                  : ListView(
                      padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
                      children: [
                        _card(Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                  mainAxisAlignment:
                                      MainAxisAlignment.spaceBetween,
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    _statusChip(data['status']),
                                    Flexible(
                                        child: _statusChip(
                                            data['isGstRegistered'] == true
                                                ? 'GST Registered Venue'
                                                : 'Non-GST Registered Venue',
                                            color:
                                                data['isGstRegistered'] == true
                                                    ? _purple
                                                    : const Color(0xFFFF5757)))
                                  ]),
                              const SizedBox(height: 12),
                              Text(
                                _payoutStatusLabel(data['status']) == 'Success'
                                    ? 'Amount Received'
                                    : 'Expected Payout',
                                style: _text(10),
                              ),
                              const SizedBox(height: 3),
                              Text(
                                '₹${_money(_payoutStatusLabel(data['status']) == 'Success' ? data['amountReceived'] : (data['netReceived'] ?? data['amountReceived']))}',
                                style: _text(18, bold: true),
                              ),
                              const SizedBox(height: 12),
                              _line('Expected settlement',
                                  _date(data['expectedSettlementDate'])),
                              _line('Completed at',
                                  _date(data['payoutCompletionDate'])),
                              if (data['reversalDate'] != null)
                                _line(
                                    'Reversed at', _date(data['reversalDate'])),
                              if (data['utr'] != null)
                                _line('UTR', data['utr']),
                            ])),
                        _card(Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Payout Breakdown',
                                  style: _text(12, bold: true)),
                              const SizedBox(height: 5),
                              _line('Base Booking Amount',
                                  '+  ₹${_money(data['grossBookingAmount'])}',
                                  valueColor: const Color(0xFF12C900)),
                              _line(
                                  data['commissionPercent'] != null
                                      ? 'ACTIV Commission (${data['commissionPercent']}%)'
                                      : 'ACTIV Commission',
                                  '-  ₹${_money(data['activCommission'])}',
                                  valueColor: const Color(0xFFFF5757)),
                              _gstLine(
                                  gstRegistered:
                                      data['isGstRegistered'] == true,
                                  value:
                                      '-  ₹${_money(data['gstOnCommission'])}'),
                              const Divider(color: Color(0xFF8BC48B)),
                              _line(
                                  _payoutStatusLabel(data['status']) ==
                                          'Success'
                                      ? 'Net Received'
                                      : 'Net Payable',
                                  '₹${_money(data['netReceived'])}',
                                  bold: true)
                            ])),
                        _card(Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Transaction & Slot Details',
                                  style: _text(12, bold: true)),
                              const SizedBox(height: 5),
                              _line('Activity Name', data['activityName']),
                              _line('Date', data['slotDate']),
                              _line('Slot Time', data['slotTime']),
                              _line('Slot Base Price',
                                  '₹ ${_money(data['slotBasePrice'])}'),
                              _line('Booking ID', data['bookingId']),
                              _line('Transaction ID', data['transactionId'])
                            ])),
                        if (data['bank'] is Map)
                          _bankDetailsCard(
                              Map<String, dynamic>.from(data['bank'] as Map)),
                      ],
                    ),
      action: _StatementDownload(
        path: 'bookings/${widget.bookingId}/payout-statement/download',
        client: widget.client,
      ),
    );
  }

  Widget _statusChip(dynamic value, {Color? color}) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
          color: color ??
              (_payoutStatusLabel(value) == 'Success'
                  ? const Color(0xFF12D000)
                  : _payoutStatusLabel(value) == 'Failed'
                      ? const Color(0xFFFF5757)
                      : const Color(0xFFE39700)),
          borderRadius: BorderRadius.circular(22)),
      child: Text(color == null ? _payoutStatusLabel(value) : value.toString(),
          maxLines: 1,
          softWrap: false,
          overflow: TextOverflow.ellipsis,
          style: _text(10, bold: true, color: Colors.white)));
}

class ExportPayoutReportScreen extends StatefulWidget {
  const ExportPayoutReportScreen(
      {super.key,
      this.client,
      required this.initialRange,
      this.status = 'all',
      this.saveReport});
  final http.Client? client;
  final DateTimeRange initialRange;
  final String status;
  final SavePayoutReport? saveReport;
  @override
  State<ExportPayoutReportScreen> createState() =>
      _ExportPayoutReportScreenState();
}

class _ExportPayoutReportScreenState extends State<ExportPayoutReportScreen> {
  late DateTimeRange _range;
  bool _downloading = false;
  @override
  void initState() {
    super.initState();
    _range = widget.initialRange;
  }

  Future<void> _dates() async {
    final range = await _pickRange(context, _range);
    if (range != null && mounted) setState(() => _range = range);
  }

  Future<void> _download() async {
    setState(() => _downloading = true);
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final uri = Uri.parse('$BASE_URL/payouts/download').replace(
          queryParameters: {
            ..._filters(_range, widget.status),
            'format': 'csv'
          });
      final response = await (widget.client?.get ?? http.get)(uri,
              headers: {'Authorization': 'Bearer $token'})
          .timeout(const Duration(seconds: 45));
      _check(response);
      final data = jsonDecode(response.body)['data'];
      final filename = data['filename'] as String,
          bytes = base64Decode(data['base64'] as String);
      if (!mounted) return;
      final saved = widget.saveReport != null
          ? await widget.saveReport!(filename, bytes)
          : await FilePicker.platform.saveFile(
                  dialogTitle: 'Save payout report',
                  fileName: filename,
                  type: FileType.custom,
                  allowedExtensions: const ['csv'],
                  bytes: bytes) !=
              null;
      if (saved && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Payout report downloaded.')));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(error is StateError
                ? error.message
                : 'Unable to download the report. Please try again.')));
      }
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  @override
  Widget build(BuildContext context) => _shell(
        context,
        'Export Report',
        ListView(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            children: [
              _dateField(_range, _downloading ? null : _dates),
              const SizedBox(height: 36),
              Text('CSV Report', style: _text(20, bold: true)),
              const SizedBox(height: 18),
              Container(
                  padding: const EdgeInsets.all(2),
                  decoration: BoxDecoration(
                      gradient: const LinearGradient(
                          begin: Alignment.centerLeft,
                          end: Alignment.centerRight,
                          colors: [Color(0xFF424242), Color(0xFFB9D749)]),
                      borderRadius: BorderRadius.circular(24)),
                  child: Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 20, vertical: 24),
                      decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(22)),
                      child: Row(children: [
                        const Icon(Icons.check_circle,
                            color: _purple, size: 24),
                        const SizedBox(width: 22),
                        Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                              Text('CSV', style: _text(28, bold: true)),
                              const SizedBox(height: 4),
                              Text('CSV Document',
                                  style: _text(16,
                                      color: const Color(0xFF484848))),
                            ])),
                      ]))),
            ]),
        bottom: SizedBox(
            width: double.infinity,
            child: ElevatedButton(
              onPressed: _downloading ? null : _download,
              style: ElevatedButton.styleFrom(
                  backgroundColor: Colors.black,
                  disabledBackgroundColor: Colors.black,
                  foregroundColor: _lime,
                  minimumSize: const Size(0, 58),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12))),
              child: _downloading
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(
                          color: _lime, strokeWidth: 2))
                  : Text('Download Report',
                      style: _text(20, bold: true, color: _lime)),
            )),
      );
}
