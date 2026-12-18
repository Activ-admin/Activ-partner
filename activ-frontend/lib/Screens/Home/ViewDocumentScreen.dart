import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../../Utills/manual_entry_only.dart';
import 'bank_account_input.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:pdfx/pdfx.dart';

import '../../Utills/common_utilities.dart';
import '../../Utills/gstin_validation.dart';
import '../../api_calling/api_constant.dart';
import '../../api_calling/api_request.dart';
import '../contact_support_form_screen.dart';

class ViewDocumentScreen extends StatefulWidget {
  const ViewDocumentScreen({super.key, this.client});
  final http.Client? client;

  @override
  State<ViewDocumentScreen> createState() => _ViewDocumentScreenState();
}

class _ViewDocumentScreenState extends State<ViewDocumentScreen> {
  static const _background = Color(0xFFF0F7D2);
  static const _purple = Color(0xFFA536E5);
  static const _mutedPurple = Color(0xFFAC69C6);
  static const _pendingCameraDocumentTypeKey =
      'pending_business_verification_camera_document_type';
  final _formKey = GlobalKey<FormState>();
  final _gstFormKey = GlobalKey();
  final _identityUploadKey = GlobalKey();
  final _gstNumber = TextEditingController();
  final _gstName = TextEditingController();
  final _panNumber = TextEditingController();
  final _aadhaarName = TextEditingController();
  final _aadhaarNumber = TextEditingController();
  final ImagePicker _imagePicker = ImagePicker();
  Map<String, dynamic> _partner = {};
  Map<String, dynamic>? _gstRequest;
  PlatformFile? _certificate;
  PlatformFile? _identityDocument;
  String? _expandedIdentityType;
  String? _documentVenueId;
  bool _loading = true, _submitting = false;
  bool _identityUploading = false;
  bool _gstExpanded = false;
  String? _error, _gstError;

  bool get _verified => _partner['isVerified'] == true;
  bool get _identityVerified =>
      _verified &&
      _partner['aadhaarPendingReview'] != true &&
      _partner['panPendingReview'] != true;
  bool get _gstDocumentUnderReview => _partner['gstPendingReview'] == true;
  bool get _gstVerified =>
      _partner['gstVerifiedAt'] != null ||
      _partner['gstIsVerified'] == true ||
      _gstRequest?['status']?.toString().toLowerCase() == 'approved';
  bool get _gstDocumentMissing =>
      !_gstVerified &&
      (_partner['gstinDocUrl'] ?? '').toString().trim().isEmpty &&
      (_gstRequest?['status']?.toString().toLowerCase() == 'rejected' ||
          (_gstRequest?['gstDocUrl'] ?? '').toString().trim().isEmpty);
  bool get _gstPending =>
      _gstRequest?['status']?.toString().toLowerCase() == 'pending';

  @override
  void initState() {
    super.initState();
    _loadDocuments();
    _recoverPendingIdentityCamera();
  }

  @override
  void dispose() {
    _gstNumber.dispose();
    _gstName.dispose();
    _panNumber.dispose();
    _aadhaarName.dispose();
    _aadhaarNumber.dispose();
    super.dispose();
  }

  Future<http.Response> _get(String url, String token) =>
      (widget.client?.get ?? http.get)(Uri.parse(url), headers: {
        'accept': '*/*',
        'Authorization': 'Bearer $token',
      }).timeout(const Duration(seconds: 20));

  Future<void> _loadDocuments() async {
    setState(() {
      _loading = true;
      _error = null;
      _gstError = null;
      _documentVenueId = null;
    });
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final response = await _get(AUTH_PROFILE_URL, token);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception('Unable to load documents');
      }
      final data = jsonDecode(response.body)['data'];
      _partner = Map<String, dynamic>.from(data['partner'] ?? data);
      final storedVenueId = (await SharedPreference.readStr('venue_id'))?.trim();
      final documents = _partner['legalDocuments'];
      final records =
          documents is List ? documents.whereType<Map>().toList() : <Map>[];
      final selectedVenueId = storedVenueId?.isNotEmpty == true
          ? storedVenueId
          : records.length == 1
              ? records.single['venueId']?.toString().trim()
              : null;
      _documentVenueId = selectedVenueId;
      var hasSelectedVenueDocuments =
          documents is List && selectedVenueId?.isNotEmpty == true;
      if (documents is List) {
        final matching = records.where(
            (record) => record['venueId']?.toString() == selectedVenueId);
        final available = records.where((record) => [
              'aadhaarCardUrl',
              'panCardUrl',
              'gstinDocUrl'
            ].any((key) => (record[key] ?? '').toString().trim().isNotEmpty));
        final selected = matching.isNotEmpty
            ? matching.first
            : (selectedVenueId == null || selectedVenueId.isEmpty) &&
                    available.isNotEmpty
                ? available.first
                : null;
        if (selected != null) {
          hasSelectedVenueDocuments = true;
          final merged = Map<String, dynamic>.from(selected);
          // A venue-scoped record is authoritative; absent URLs mean deleted,
          // so don't resurrect them from partner-wide or GST-request fields.
          for (final key in [
            'aadhaarCardUrl',
            'panCardUrl',
            'gstinDocUrl',
          ]) {
            merged.putIfAbsent(key, () => null);
          }
          for (final entry in const {
            'aadhaarCardUrl': 'aadhaarVerifiedAt',
            'panCardUrl': 'panVerifiedAt',
            'gstinDocUrl': 'gstVerifiedAt',
          }.entries) {
            if ((merged[entry.key] ?? '').toString().trim().isEmpty) {
              merged[entry.value] = null;
            }
          }
          if ((merged['gstinDocUrl'] ?? '').toString().trim().isNotEmpty &&
              merged['gstVerifiedAt'] == null &&
              _partner['gstVerifiedAt'] != null) {
            merged['gstVerifiedAt'] = _partner['gstVerifiedAt'];
          }
          if (merged['gstIsVerified'] != true &&
              _partner['gstIsVerified'] == true) {
            merged['gstIsVerified'] = true;
          }
          _partner.addAll(merged);
        } else if (hasSelectedVenueDocuments) {
          for (final entry in const {
            'aadhaarCardUrl': 'aadhaarVerifiedAt',
            'panCardUrl': 'panVerifiedAt',
            'gstinDocUrl': 'gstVerifiedAt',
          }.entries) {
            _partner[entry.key] = null;
            _partner[entry.value] = null;
          }
        }
      }
      try {
        final gst = await _get('$BASE_URL/partners/gst-verification/my', token);
        if (gst.statusCode != 200) throw Exception('GST status unavailable');
        final request = jsonDecode(gst.body)['data'];
        _gstRequest =
            request is Map ? Map<String, dynamic>.from(request) : null;
        if (!mounted) return;
        if (_gstRequest?['status']?.toString().toLowerCase() == 'approved') {
          _partner['gstIsVerified'] = true;
          if (!hasSelectedVenueDocuments &&
              (_partner['gstinDocUrl'] ?? '').toString().trim().isEmpty &&
              (_gstRequest?['gstDocUrl'] ?? '').toString().trim().isNotEmpty) {
            _partner['gstinDocUrl'] = _gstRequest!['gstDocUrl'];
          }
          if (!_gstDocumentMissing &&
              _partner['gstVerifiedAt'] == null &&
              _gstRequest?['reviewedAt'] != null) {
            _partner['gstVerifiedAt'] = _gstRequest!['reviewedAt'];
          }
        }
        _panNumber.text = (_partner['panNumber'] ?? '').toString();
        _aadhaarName.text = (_partner['aadhaarName'] ?? '').toString();
        _aadhaarNumber.text = (_partner['aadhaarNumber'] ?? '').toString();
        _gstNumber.text =
            (_gstRequest?['gstNumber'] ?? _partner['gstNumber'] ?? '')
                .toString();
        _gstName.text =
            (_gstRequest?['gstName'] ?? _partner['gstName'] ?? '').toString();
      } catch (_) {
        _gstError =
            'Unable to load GST status. Please retry before submitting.';
      }
    } catch (_) {
      _error = 'Unable to load your documents. Please try again.';
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _browse() async {
    try {
      final result = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['pdf', 'png', 'jpg', 'jpeg'],
        withData: true,
      );
      if (result == null || !mounted) return;
      final file = result.files.single;
      if (file.size > 5 * 1024 * 1024 || file.bytes == null) {
        CommonUtilities.createSnackBar(
            context, 'Choose a PDF, PNG or JPG file up to 5 MB.');
        return;
      }
      setState(() => _certificate = file);
    } catch (_) {
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, 'Unable to open the file picker.');
      }
    }
  }

  Future<void> _submitGst() async {
    if (!_formKey.currentState!.validate()) return;
    if (_certificate == null) {
      CommonUtilities.createSnackBar(
          context, 'Please upload your GST certificate.');
      return;
    }
    setState(() => _submitting = true);
    final client = widget.client ?? http.Client();
    try {
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final replacingApprovedDocument = _gstVerified && _gstDocumentMissing;
      final venueId = replacingApprovedDocument
          ? _documentVenueId
          : null;
      if (replacingApprovedDocument &&
          (venueId == null || venueId.trim().isEmpty)) {
        throw Exception('Select a venue before uploading its GST certificate.');
      }
      final request = http.MultipartRequest(
        replacingApprovedDocument ? 'PATCH' : 'POST',
        Uri.parse(replacingApprovedDocument
            ? '$BASE_URL/venues/$venueId/legal'
            : '$BASE_URL/partners/gst-verification'),
      )
        ..headers['Authorization'] = 'Bearer $token'
        ..fields['gstNumber'] = _gstNumber.text.trim().toUpperCase();
      if (replacingApprovedDocument) {
        request.files.add(http.MultipartFile.fromBytes(
          'gstinDoc',
          _certificate!.bytes!,
          filename: _certificate!.name,
          contentType: MediaType.parse(
            _certificate!.name.toLowerCase().endsWith('.pdf')
                ? 'application/pdf'
                : _certificate!.name.toLowerCase().endsWith('.png')
                    ? 'image/png'
                    : 'image/jpeg',
          ),
        ));
      } else {
        request.fields['gstName'] = _gstName.text.trim();
        request.files.add(http.MultipartFile.fromBytes(
          'gstDoc',
          _certificate!.bytes!,
          filename: _certificate!.name,
          contentType: MediaType.parse(
            _certificate!.name.toLowerCase().endsWith('.pdf')
                ? 'application/pdf'
                : _certificate!.name.toLowerCase().endsWith('.png')
                    ? 'image/png'
                    : 'image/jpeg',
          ),
        ));
      }
      final response = await http.Response.fromStream(
          await client.send(request).timeout(const Duration(seconds: 30)));
      if (response.statusCode < 200 || response.statusCode >= 300) {
        final message = jsonDecode(response.body)['message'];
        throw Exception(message is List
            ? message.join('\n')
            : message ?? 'Submission failed.');
      }
      if (!mounted) return;
      CommonUtilities.createSnackBar(
          context,
          replacingApprovedDocument
              ? 'GST certificate uploaded successfully.'
              : 'GST certificate submitted for verification.');
      _gstNumber.clear();
      _gstName.clear();
      await _loadDocuments();
    } catch (error) {
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, error.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (widget.client == null) client.close();
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _viewDocument(
      String url, String urlKey, String dateKey) async {
    try {
      final uri = _documentUri(url);
      if (!['http', 'https'].contains(uri.scheme)) {
        throw Exception('Cannot open document');
      }
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      final response = await http.get(uri, headers: {
        'Accept': 'application/pdf,image/*',
        if (token.isNotEmpty) 'Authorization': 'Bearer $token',
      }).timeout(const Duration(seconds: 30));
      if (response.statusCode == 404 || response.statusCode == 410) {
        if (mounted) {
          setState(() {
            _partner[urlKey] = null;
            _partner[dateKey] = null;
            if (urlKey == 'gstinDocUrl' && _gstRequest != null) {
              _gstRequest!['gstDocUrl'] = null;
            }
          });
        }
        return;
      }
      if (response.statusCode < 200 ||
          response.statusCode >= 300 ||
          response.bodyBytes.isEmpty) {
        throw Exception('Document download failed');
      }
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        barrierDismissible: true,
        barrierColor: Colors.black54,
        builder: (_) => Dialog(
          insetPadding:
              const EdgeInsets.symmetric(horizontal: 22, vertical: 70),
          backgroundColor: const Color(0xFFF0F7D2),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
          clipBehavior: Clip.antiAlias,
          child: _InAppDocumentViewer(
            bytes: Uint8List.fromList(response.bodyBytes),
            title:
                uri.pathSegments.isEmpty ? 'Document' : uri.pathSegments.last,
          ),
        ),
      );
    } catch (_) {
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, 'Unable to open this document.');
      }
    }
  }

  Uri _documentUri(String url) {
    return Uri.parse(BASE_URL).resolve(url.trim());
  }

  TextStyle _text(double size,
          {bool bold = false, Color color = const Color(0xFF202020)}) =>
      TextStyle(
          fontFamily: 'Satoshi',
          fontSize: size,
          fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
          color: color);

  BoxDecoration _panel({bool outlined = false}) => BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(outlined ? 8 : 12),
      border: outlined ? Border.all(color: _purple) : null);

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
              Padding(
                  padding: const EdgeInsets.fromLTRB(20, 24, 20, 20),
                  child: _header()),
              Expanded(
                  child: _loading
                      ? const Center(
                          child: CircularProgressIndicator(color: Colors.black))
                      : _error != null
                          ? Center(
                              child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                  Text(_error!,
                                      style: _text(15),
                                      textAlign: TextAlign.center),
                                  TextButton(
                                      onPressed: _loadDocuments,
                                      child: const Text('Retry')),
                                ]))
                          : ListView(
                              padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
                              children: [
                                  _businessBanner(),
                                  const SizedBox(height: 24),
                                  Text(
                                      _identityVerified
                                          ? 'Verified Documents'
                                          : 'Identity Documents',
                                      style: _text(18, bold: true)),
                                  const SizedBox(height: 6),
                                  Text(
                                      _identityVerified
                                          ? 'Your identity documents are verified and locked for security.'
                                          : 'Your identity documents will be locked once verified.',
                                      style: _text(14)),
                                  const SizedBox(height: 18),
                                  _documentCard('Aadhaar Card',
                                      'aadhaarCardUrl', 'aadhaarVerifiedAt'),
                                  if (_expandedIdentityType == 'aadhaarCard')
                                    _identityUploadSection(),
                                  _documentCard('PAN Card', 'panCardUrl',
                                      'panVerifiedAt'),
                                  if (_expandedIdentityType == 'panCard')
                                    _identityUploadSection(),
                                  const SizedBox(height: 8),
                                  Text('GST Details',
                                      style: _text(18, bold: true)),
                                  const SizedBox(height: 6),
                                  Text(
                                      _gstDocumentUnderReview
                                          ? 'Your GST certificate is awaiting verification.'
                                          : _gstVerified && !_gstDocumentMissing
                                              ? 'Your GST details are verified and locked for security.'
                                              : 'Add your GST details for invoicing and tax compliance.',
                                      style: _text(14)),
                                  const SizedBox(height: 18),
                                  if ((_partner['gstinDocUrl'] ?? '')
                                              .toString()
                                              .trim()
                                              .isNotEmpty ||
                                          _gstVerified)
                                    _documentCard('GST Certificate',
                                        'gstinDocUrl', 'gstVerifiedAt'),
                                  if (!_gstDocumentUnderReview &&
                                      (_gstExpanded ||
                                          !_gstVerified ||
                                          _gstDocumentMissing))
                                    (_gstExpanded || _gstDocumentMissing)
                                        ? _gstForm()
                                        : _gstPending
                                            ? _gstPendingSummary()
                                            : const SizedBox.shrink(),
                                  const SizedBox(height: 20),
                                  _supportNotice(),
                                ])),
            ]),
          ))),
        ),
      );

  Widget _header() => Row(children: [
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
                child: Text('Business & Verification',
                    style: _text(24, bold: true)))),
      ]);

  Widget _businessBanner() => Container(
        decoration: _panel(outlined: true),
        padding: const EdgeInsets.all(16),
        child: Row(children: [
          const Icon(Icons.verified_user_outlined, color: _purple, size: 34),
          const SizedBox(width: 16),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text(_verified ? 'Verified Business' : 'Verification Pending',
                    style: _text(16, bold: true, color: _mutedPurple)),
                const SizedBox(height: 6),
                Text(
                    _identityVerified
                        ? 'Your identity documents have been verified by ACTIV.'
                        : 'Your identity documents are awaiting verification by ACTIV.',
                    style: _text(12, color: _mutedPurple)),
              ])),
        ]),
      );

  Widget _documentCard(String label, String urlKey, String dateKey) {
    final url = (_partner[urlKey] ?? '').toString();
    final reviewKey = dateKey.replaceFirst('VerifiedAt', 'PendingReview');
    final verified = url.isNotEmpty &&
        _partner[reviewKey] != true &&
        (_partner[dateKey] != null ||
            (dateKey == 'gstVerifiedAt' ? _gstVerified : _verified));
    // The API exposes verification timestamps; do not invent upload dates.
    final uploaded = DateTime.tryParse(
        (_partner['${urlKey.replaceFirst('Url', '')}UploadedAt'] ?? '')
            .toString());
    final verifiedAt = DateTime.tryParse((_partner[dateKey] ?? '').toString());
    final updated =
        DateTime.tryParse((_partner['documentsUpdatedAt'] ?? '').toString());
    final date = uploaded ?? verifiedAt ?? updated;
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: _panel(),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(label, style: _text(18, bold: true))),
          if (verified)
            Container(
                padding: const EdgeInsets.all(9),
                decoration: const BoxDecoration(
                    color: Color(0xFFF3F3F3), shape: BoxShape.circle),
                child: const Icon(Icons.lock_outline_rounded, size: 20)),
        ]),
        const SizedBox(height: 12),
        Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(
                color: const Color(0xFFF5F5F5),
                borderRadius: BorderRadius.circular(20)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(verified ? Icons.verified_user : Icons.hourglass_top,
                  size: 16,
                  color: verified
                      ? const Color(0xFF19BC45)
                      : Colors.amber.shade800),
              const SizedBox(width: 6),
              Text(
                  verified
                      ? 'Verified'
                      : url.isEmpty
                          ? 'Not uploaded'
                          : 'Pending',
                  style: _text(12)),
            ])),
        const SizedBox(height: 28),
        LayoutBuilder(builder: (context, constraints) {
          final details =
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
                uploaded != null
                    ? 'Uploaded On'
                    : verifiedAt != null
                        ? 'Verified On'
                        : updated != null
                            ? 'Updated On'
                            : 'Uploaded On',
                style: _text(13)),
            const SizedBox(height: 8),
            Text(
                date == null
                    ? 'Not available'
                    : DateFormat('d MMM yyyy').format(date.toLocal()),
                style: _text(14)),
          ]);
          final button = OutlinedButton(
              onPressed: url.isEmpty
                  ? () => urlKey == 'gstinDocUrl'
                      ? _expandGstForm()
                      : _uploadDocument(urlKey)
                  : () => _viewDocument(url, urlKey, dateKey),
              style: OutlinedButton.styleFrom(
                  foregroundColor: _purple,
                  side: const BorderSide(color: _purple),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12))),
              child: Text(url.isEmpty ? 'Upload Document' : 'View Document',
                  style: _text(16, bold: true, color: _purple)));
          return constraints.maxWidth < 280
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [details, const SizedBox(height: 10), button])
              : Row(children: [
                  Expanded(child: details),
                  const SizedBox(width: 8),
                  button
                ]);
        }),
        if (verified) ...[
          const SizedBox(height: 14),
          const Divider(color: Color(0xFFE0E0E0)),
          const SizedBox(height: 8),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Icon(Icons.lock_outline_rounded,
                size: 30, color: Color(0xFF484848)),
            const SizedBox(width: 12),
            Expanded(
                child: Text(
                    'This document is locked after verification. Contact ACTIV support to request changes.',
                    style: _text(12, color: const Color(0xFF484848)))),
          ]),
        ],
      ]),
    );
  }

  Future<void> _uploadDocument(String urlKey) async {
    if (urlKey == 'gstinDocUrl') {
      _expandGstForm();
      return;
    }
    final documentType = switch (urlKey) {
      'aadhaarCardUrl' => 'aadhaarCard',
      'panCardUrl' => 'panCard',
      _ => null,
    };
    if (documentType == null) return;
    setState(() {
      _gstExpanded = false;
      _expandedIdentityType = documentType;
      _identityDocument = null;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final sectionContext = _identityUploadKey.currentContext;
      if (sectionContext != null) {
        Scrollable.ensureVisible(
          sectionContext,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
          alignment: 0.05,
        );
      }
    });
  }

  String get _identityDocumentLabel =>
      _expandedIdentityType == 'panCard' ? 'PAN Card' : 'Aadhaar Card';

  Widget _identityUploadSection() => Container(
        key: _identityUploadKey,
        margin: const EdgeInsets.only(bottom: 14),
        decoration: _panel(outlined: true),
        padding: const EdgeInsets.all(18),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Upload your $_identityDocumentLabel',
              style: _text(18, bold: true)),
          const SizedBox(height: 6),
          Text('PDF, PNG or JPG up to 5 MB',
              style: _text(14, color: const Color(0xFF484848))),
          if (_expandedIdentityType == 'aadhaarCard') ...[
            const SizedBox(height: 18),
            Text('Aadhaar Name', style: _text(14, bold: true)),
            const SizedBox(height: 8),
            TextField(
              controller: _aadhaarName,
              textCapitalization: TextCapitalization.words,
              decoration: _input('Enter Name as on Aadhaar'),
            ),
            const SizedBox(height: 14),
            Text('Aadhaar Number', style: _text(14, bold: true)),
            const SizedBox(height: 8),
            TextField(
              controller: _aadhaarNumber,
              keyboardType: TextInputType.number,
              inputFormatters: [
                FilteringTextInputFormatter.digitsOnly,
                LengthLimitingTextInputFormatter(12),
              ],
              decoration: _input('Enter 12-digit Aadhaar Number'),
            ),
          ],
          if (_expandedIdentityType == 'panCard') ...[
            const SizedBox(height: 18),
            Text('PAN Number', style: _text(14, bold: true)),
            const SizedBox(height: 8),
            TextField(
              controller: _panNumber,
              textCapitalization: TextCapitalization.characters,
              autocorrect: false,
              enableSuggestions: false,
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[A-Za-z0-9]')),
                LengthLimitingTextInputFormatter(10),
                TextInputFormatter.withFunction(
                  (oldValue, newValue) =>
                      newValue.copyWith(text: newValue.text.toUpperCase()),
                ),
              ],
              decoration: _input('Enter PAN Number'),
            ),
          ],
          const SizedBox(height: 16),
          if (_identityDocument != null) ...[
            _identityDocumentPreview(),
            const SizedBox(height: 12),
          ],
          SizedBox(
            width: double.infinity,
            child: OutlinedButton(
              onPressed: _identityUploading ? null : _pickIdentityDocument,
              style: OutlinedButton.styleFrom(
                foregroundColor: _purple,
                side: const BorderSide(color: _purple),
                minimumSize: const Size(0, 50),
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12)),
              ),
              child: Text(_identityDocument == null
                  ? 'Upload Document'
                  : 'Change Document'),
            ),
          ),
          if (_identityDocument != null) ...[
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed:
                    _identityUploading ? null : _submitIdentityDocument,
                style: ElevatedButton.styleFrom(
                  backgroundColor: Colors.black,
                  disabledBackgroundColor: Colors.black,
                  foregroundColor: const Color(0xFFD8F34A),
                  minimumSize: const Size(0, 54),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12)),
                ),
                child: _identityUploading
                    ? const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: Color(0xFFD8F34A)))
                    : const Text('Upload Document'),
              ),
            ),
          ],
        ]),
      );

  Widget _identityDocumentPreview() {
    final file = _identityDocument!;
    final bytes = file.bytes!;
    final isPdf = file.extension?.toLowerCase() == 'pdf' ||
        file.name.toLowerCase().endsWith('.pdf');
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: const Color(0xFFDDE0D5)),
        borderRadius: BorderRadius.circular(12),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(children: [
        if (isPdf)
          SizedBox(
            height: 220,
            child: _InAppDocumentViewer(bytes: bytes, title: file.name),
          )
        else
          Image.memory(bytes,
              height: 220,
              width: double.infinity,
              fit: BoxFit.contain,
              errorBuilder: (_, __, ___) => const SizedBox(
                  height: 120,
                  child: Center(child: Icon(Icons.broken_image_outlined)))),
        Padding(
          padding: const EdgeInsets.all(10),
          child: Row(children: [
            const Icon(Icons.description_outlined, color: _purple),
            const SizedBox(width: 8),
            Expanded(child: Text(file.name, maxLines: 1, overflow: TextOverflow.ellipsis)),
          ]),
        ),
      ]),
    );
  }

  Future<void> _pickIdentityDocument() async {
    final documentType = _expandedIdentityType;
    if (documentType == null || _identityUploading) return;
    final source = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: const Color(0xFFF7F2FA),
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
      builder: (sheetContext) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(
              leading: const Icon(Icons.camera_alt, size: 28),
              title: const Text('Camera'),
              onTap: () => Navigator.pop(sheetContext, 'camera')),
          ListTile(
              leading: const Icon(Icons.photo_library, size: 28),
              title: const Text('Gallery'),
              onTap: () => Navigator.pop(sheetContext, 'gallery')),
          ListTile(
              leading: const Icon(Icons.insert_drive_file, size: 28),
              title: const Text('Choose File (PDF)'),
              onTap: () => Navigator.pop(sheetContext, 'file')),
        ]),
      ),
    );
    if (source == null || !mounted) return;
    try {
      if (source == 'file') {
        final result = await FilePicker.platform.pickFiles(
          type: FileType.custom,
          allowedExtensions: const ['pdf', 'png', 'jpg', 'jpeg'],
          withData: true,
        );
        if (result == null || !mounted) return;
        _setIdentityDocument(result.files.single);
        return;
      }

      if (source == 'camera') {
        await SharedPreference.addStringToSF(
            _pendingCameraDocumentTypeKey, documentType);
      }
      final image = await _imagePicker.pickImage(
          source: source == 'camera' ? ImageSource.camera : ImageSource.gallery);
      if (source == 'camera') {
        await SharedPreference.remove(_pendingCameraDocumentTypeKey);
      }
      if (image == null || !mounted) return;
      final bytes = await image.readAsBytes();
      _setIdentityDocument(PlatformFile(
        name: image.name,
        size: bytes.length,
        bytes: bytes,
      ));
    } catch (_) {
      await SharedPreference.remove(_pendingCameraDocumentTypeKey);
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, 'Unable to open the selected document source.');
      }
    }
  }

  void _setIdentityDocument(PlatformFile file) {
    final extension = file.extension?.toLowerCase() ??
        file.name.split('.').last.toLowerCase();
    final bytes = file.bytes;
    if (!['pdf', 'png', 'jpg', 'jpeg'].contains(extension) ||
        bytes == null ||
        bytes.isEmpty ||
        bytes.length > 5 * 1024 * 1024) {
      CommonUtilities.createSnackBar(
          context, 'Choose a PDF, PNG or JPG file up to 5 MB.');
      return;
    }
    setState(() => _identityDocument = PlatformFile(
          name: file.name,
          size: bytes.length,
          bytes: bytes,
        ));
  }

  Future<void> _recoverPendingIdentityCamera() async {
    final documentType =
        await SharedPreference.readStr(_pendingCameraDocumentTypeKey);
    if (documentType == null || documentType.isEmpty) return;
    try {
      final lostData = await _imagePicker.retrieveLostData();
      await SharedPreference.remove(_pendingCameraDocumentTypeKey);
      if (!mounted || lostData.isEmpty || lostData.file == null) return;
      final image = lostData.file!;
      final bytes = await image.readAsBytes();
      if (bytes.length > 5 * 1024 * 1024) {
        CommonUtilities.createSnackBar(
            context, 'Choose a document up to 5 MB.');
        return;
      }
      setState(() => _expandedIdentityType = documentType);
      _setIdentityDocument(PlatformFile(
        name: image.name,
        size: bytes.length,
        bytes: bytes,
      ));
    } catch (_) {
      await SharedPreference.remove(_pendingCameraDocumentTypeKey);
    }
  }

  Future<void> _submitIdentityDocument() async {
    final documentType = _expandedIdentityType;
    final file = _identityDocument;
    if (documentType == null || file == null || file.bytes == null) return;
    final documentLabel = documentType == 'panCard' ? 'PAN Card' : 'Aadhaar Card';
    final panNumber = _panNumber.text.trim().toUpperCase();
    if (documentType == 'panCard' &&
        !RegExp(r'^[A-Z]{5}[0-9]{4}[A-Z]$').hasMatch(panNumber)) {
      CommonUtilities.createSnackBar(context, 'Enter a valid PAN number.');
      return;
    }
    setState(() => _identityUploading = true);
    final client = widget.client ?? http.Client();
    try {
      final venueId = _documentVenueId;
      final token = await SharedPreference.readStr('jwt_token') ?? '';
      if (token.isEmpty) {
        throw Exception('Please sign in again to upload your document.');
      }
      if (venueId == null || venueId.trim().isEmpty) {
        throw Exception('Select a venue before uploading its $documentLabel.');
      }
      final request = http.MultipartRequest(
        'PATCH',
        Uri.parse('$BASE_URL/venues/$venueId/legal'),
      )..headers['Authorization'] = 'Bearer $token';
      if (documentType == 'panCard') {
        request.fields['panNumber'] = panNumber;
      } else if (documentType == 'aadhaarCard') {
        if (_aadhaarName.text.trim().isNotEmpty) {
          request.fields['aadhaarName'] = _aadhaarName.text.trim();
        }
        if (_aadhaarNumber.text.trim().isNotEmpty) {
          request.fields['aadhaarNumber'] = _aadhaarNumber.text.trim();
        }
      }
      request.files.add(http.MultipartFile.fromBytes(
        documentType,
        file.bytes!,
        filename: file.name,
        contentType: MediaType.parse(
          file.name.toLowerCase().endsWith('.pdf')
              ? 'application/pdf'
              : file.name.toLowerCase().endsWith('.png')
                  ? 'image/png'
                  : 'image/jpeg',
        ),
      ));
      final response = await http.Response.fromStream(
          await client.send(request).timeout(const Duration(seconds: 30)));
      if (response.statusCode < 200 || response.statusCode >= 300) {
        var message = 'Unable to upload this document.';
        try {
          final body = jsonDecode(response.body);
          message = body['message'] is List
              ? (body['message'] as List).join('\n')
              : body['message']?.toString() ?? message;
        } catch (_) {}
        throw Exception(message);
      }
      if (!mounted) return;
      setState(() {
        _identityDocument = null;
        _expandedIdentityType = null;
      });
      CommonUtilities.createSnackBar(
          context, '$documentLabel uploaded successfully.');
      await _loadDocuments();
    } catch (error) {
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, error.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (widget.client == null) client.close();
      if (mounted) setState(() => _identityUploading = false);
    }
  }

  void _expandGstForm() {
    setState(() {
      _expandedIdentityType = null;
      _identityDocument = null;
      _gstExpanded = true;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final formContext = _gstFormKey.currentContext;
      if (formContext != null) {
        Scrollable.ensureVisible(
          formContext,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
          alignment: 0.05,
        );
      }
    });
  }

  Widget _gstUploadPrompt() => Container(
        decoration: _panel(outlined: true),
        padding: const EdgeInsets.all(18),
        child: Row(children: [
          const Icon(Icons.post_add_outlined, color: _purple, size: 58),
          const SizedBox(width: 14),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text('Add GSTIN', style: _text(18, bold: true)),
                const SizedBox(height: 5),
                Text(
                    'Add GST details to enable business invoicing and tax compliance',
                    style: _text(13)),
                const SizedBox(height: 12),
                OutlinedButton(
                    onPressed: _submitting ? null : _expandGstForm,
                    style: OutlinedButton.styleFrom(
                        foregroundColor: _purple,
                        side: const BorderSide(color: _purple),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12))),
                    child: Text('Upload Document',
                        style: _text(14, bold: true, color: _purple))),
              ])),
        ]),
      );

  Widget _gstPendingSummary() => Container(
        decoration: _panel(outlined: true),
        padding: const EdgeInsets.all(18),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Icon(Icons.post_add_outlined, color: _purple, size: 48),
          const SizedBox(width: 14),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text('GST Verification Pending',
                    style: _text(17, bold: true)),
                const SizedBox(height: 6),
                Text('Your GST certificate is under review.',
                    style: _text(14, color: const Color(0xFF484848))),
                TextButton(
                    onPressed: _expandGstForm,
                    style: TextButton.styleFrom(
                        padding: EdgeInsets.zero,
                        minimumSize: Size.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                    child: Text('View GST Details',
                        style: _text(13, bold: true, color: _purple))),
              ])),
        ]),
      );

  Widget _gstForm() => Container(
        key: _gstFormKey,
        decoration: _panel(outlined: true),
        padding: const EdgeInsets.all(18),
        child: Form(
            key: _formKey,
            autovalidateMode: AutovalidateMode.disabled,
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const Icon(Icons.post_add_outlined, color: _purple, size: 76),
                const SizedBox(width: 14),
                Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      Text(
                          (!_gstDocumentMissing && _gstPending)
                              ? 'GST Verification Pending'
                              : 'Add GSTIN',
                          style: _text(18, bold: true)),
                      const SizedBox(height: 6),
                      Text(
                          'Add GST details to enable business invoicing and tax compliance',
                          style: _text(14)),
                    ])),
              ]),
              const SizedBox(height: 22),
              if (_gstError != null) ...[
                Text(_gstError!, style: _text(14, color: Colors.red.shade700)),
                TextButton(
                    onPressed: _loadDocuments, child: const Text('Retry')),
              ],
              if (_gstRequest?['status'] == 'rejected') ...[
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFF5F5),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: const Color(0xFFFFB4B4)),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(Icons.error_outline,
                          color: Color(0xFFD32F2F), size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'GST verification was rejected.${(_gstRequest?['adminNotes'] ?? '').toString().trim().isNotEmpty ? ' Reason: ${_gstRequest!['adminNotes']}' : ''}',
                          style: _text(13,
                              bold: true, color: const Color(0xFFB71C1C)),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
              ],
              Text('GSTIN Number', style: _text(14)),
              const SizedBox(height: 8),
              ManualEntryOnly(
                child: TextFormField(
                    controller: _gstNumber,
                    inputFormatters: [
                      BankAccountInputFormatter(
                          allowed: RegExp(r'^[A-Z0-9]*$'),
                          maxLength: 15,
                          uppercase: true),
                    ],
                    enableInteractiveSelection: false,
                    contextMenuBuilder: null,
                    autocorrect: false,
                    enableSuggestions: false,
                    autofillHints: const <String>[],
                    readOnly: (!_gstDocumentMissing && _gstPending) || _submitting,
                    textCapitalization: TextCapitalization.characters,
                    style: _text(14),
                    decoration: _input('e.g. 27AAPFU0939F1ZV'),
                    validator: (value) => isValidGstin(value ?? '')
                        ? null
                        : 'Enter a valid GSTIN number.'),
              ),
              const SizedBox(height: 22),
              Text('Business Name (As per GST)', style: _text(14)),
              const SizedBox(height: 8),
              TextFormField(
                  controller: _gstName,
                  readOnly: (!_gstDocumentMissing && _gstPending) || _submitting,
                  inputFormatters: [LengthLimitingTextInputFormatter(120)],
                  style: _text(14),
                  decoration: _input('Enter business name'),
                  validator: (value) {
                    final name = value?.trim() ?? '';
                    if (name.isEmpty) return 'Enter the business name.';
                    if (name.length < 2) {
                      return 'Enter a valid business name.';
                    }
                    return null;
                  }),
              const SizedBox(height: 24),
              if (!_gstPending || _gstDocumentMissing)
                Center(
                    child: SizedBox(
                        width: 200,
                        child: OutlinedButton(
                            onPressed: _submitting ? null : _browse,
                            style: OutlinedButton.styleFrom(
                                foregroundColor: _purple,
                                side: const BorderSide(color: _purple),
                                shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(12))),
                            child: Text('Browse',
                                style:
                                    _text(16, bold: true, color: _purple))))),
              if (_certificate != null)
                Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(_certificate!.name,
                        style: _text(14), textAlign: TextAlign.center)),
              if (_gstPending &&
                  !_gstDocumentMissing &&
                  (_gstRequest?['gstDocUrl'] ?? '').toString().isNotEmpty)
                Center(
                    child: TextButton(
                        onPressed: () => _viewDocument(
                              _gstRequest!['gstDocUrl'].toString(),
                              'gstinDocUrl',
                              'gstVerifiedAt',
                            ),
                        child: const Text('View Certificate'))),
              const SizedBox(height: 18),
              Center(
                  child: Text(
                      (!_gstDocumentMissing && _gstPending)
                          ? 'Your GST certificate is under review'
                          : 'Upload your GST Certificate',
                      style: _text(16, bold: true),
                      textAlign: TextAlign.center)),
              const SizedBox(height: 6),
              Center(
                  child: Text(
                      'Please upload clear wide-angle photos in PDF, PNG or JPG formats up-to 5 MB',
                      style: _text(14, color: const Color(0xFF484848)),
                      textAlign: TextAlign.center)),
              const SizedBox(height: 22),
              SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                      onPressed: (!_gstDocumentMissing && _gstPending) ||
                              _submitting ||
                              _gstError != null
                          ? null
                          : _submitGst,
                      style: ElevatedButton.styleFrom(
                          backgroundColor: Colors.black,
                          foregroundColor: const Color(0xFFD8F34A),
                          disabledBackgroundColor: Colors.black,
                          disabledForegroundColor: Colors.white70,
                          minimumSize: const Size(0, 58),
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12))),
                      child: _submitting
                          ? const SizedBox(
                              width: 22,
                              height: 22,
                              child: CircularProgressIndicator(
                                  strokeWidth: 2, color: Color(0xFFD8F34A)))
                          : Text(
                              (!_gstDocumentMissing && _gstPending)
                                  ? 'Verification Pending'
                                  : 'Submit for Verification',
                              textAlign: TextAlign.center,
                              style: _text(18,
                                  bold: true,
                                  color: (!_gstDocumentMissing && _gstPending)
                                      ? Colors.white70
                                      : const Color(0xFFD8F34A))))),
              const SizedBox(height: 14),
              Row(children: [
                const Icon(Icons.info_outline, color: Color(0xFF646464)),
                const SizedBox(width: 10),
                Expanded(
                    child: Text('Verification may take up to 24-48 hours.',
                        style: _text(14, color: const Color(0xFF484848)))),
              ]),
            ])),
      );

  InputDecoration _input(String hint) => InputDecoration(
      hintText: hint,
      hintStyle: _text(14, color: Colors.grey),
      contentPadding: const EdgeInsets.all(14),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
      enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: const BorderSide(color: Color(0xFFD5DADA))),
      focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(8),
          borderSide: const BorderSide(color: _purple)));

  Widget _supportNotice() => Container(
        decoration: _panel(outlined: true),
        padding: const EdgeInsets.all(18),
        child: Row(children: [
          const Icon(Icons.headset_mic_outlined, color: _purple, size: 36),
          const SizedBox(width: 16),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text('Need to make changes?',
                    style: _text(20, bold: true, color: _mutedPurple)),
                const SizedBox(height: 10),
                Text(
                    'Document changes are not allowed once verified. Contact ACTIV Support for any updates.',
                    style:
                        _text(14, color: _mutedPurple).copyWith(height: 1.45)),
                const SizedBox(height: 14),
                SizedBox(
                    width: double.infinity,
                    height: 42,
                    child: ElevatedButton(
                      onPressed: () => Navigator.push(
                          context,
                          MaterialPageRoute<void>(
                              builder: (_) =>
                                  const ContactSupportFormScreen())),
                      style: ElevatedButton.styleFrom(
                          backgroundColor: _purple,
                          foregroundColor: Colors.white,
                          elevation: 0,
                          padding: EdgeInsets.zero,
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(9))),
                      child: Text('Contact Support',
                          style: _text(13, bold: true, color: Colors.white)),
                    )),
              ])),
        ]),
      );
}

class _InAppDocumentViewer extends StatefulWidget {
  const _InAppDocumentViewer({required this.bytes, required this.title});

  final Uint8List bytes;
  final String title;

  @override
  State<_InAppDocumentViewer> createState() => _InAppDocumentViewerState();
}

class _InAppDocumentViewerState extends State<_InAppDocumentViewer> {
  PdfControllerPinch? _pdfController;
  bool? _isPdf;

  @override
  void initState() {
    super.initState();
    _detectDocument();
  }

  Future<void> _detectDocument() async {
    final isPdf = widget.bytes.length >= 5 &&
        String.fromCharCodes(widget.bytes.sublist(0, 5)) == '%PDF-';
    if (!isPdf) {
      if (mounted) setState(() => _isPdf = false);
      return;
    }
    final controller = PdfControllerPinch(
      document: PdfDocument.openData(widget.bytes),
    );
    if (!mounted) {
      controller.dispose();
      return;
    }
    setState(() {
      _pdfController = controller;
      _isPdf = true;
    });
  }

  @override
  void dispose() {
    _pdfController?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFF0F7D2),
      appBar: AppBar(
        title: Text(
          widget.title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
        toolbarHeight: 56,
        backgroundColor: const Color(0xFF4CAF50),
        foregroundColor: Colors.white,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.close),
          onPressed: () => Navigator.of(context).pop(),
        ),
      ),
      body: _isPdf == null
          ? const Center(child: CircularProgressIndicator())
          : _isPdf == true
              ? Padding(
                  padding: const EdgeInsets.all(10),
                  child: PdfViewPinch(controller: _pdfController!),
                )
              : Padding(
                  padding: const EdgeInsets.all(14),
                  child: Center(
                    child: InteractiveViewer(
                      minScale: 1,
                      maxScale: 4,
                      child: SizedBox.expand(
                        child: Image.memory(
                          widget.bytes,
                          fit: BoxFit.contain,
                        ),
                      ),
                    ),
                  ),
                ),
    );
  }
}
