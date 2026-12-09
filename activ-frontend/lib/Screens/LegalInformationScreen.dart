import 'dart:async';
import 'dart:io';
import 'dart:convert';
import 'LegalDocumentPreview.dart';
import 'package:dio/dio.dart' as dio_pkg;
import 'package:activ_app/Screens/StringExtensions.dart';
import 'package:activ_app/Style/app_colors.dart';
import 'package:activ_app/Style/constants_messages.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:dotted_border/dotted_border.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/material.dart';
import '../Utills/manual_entry_only.dart';
import 'Home/bank_account_input.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:http/http.dart' as http;
import '../Style/app_size.dart';
import '../Utills/common_utilities.dart';
import '../Utills/gstin_validation.dart';
import '../api_calling/api_constant.dart';
import '../api_calling/api_request.dart';
import 'AadhaarNumberFormatter.dart';
import 'CommonCode.dart';
import 'ReviewVenueDetailsScreen.dart';
import 'package:file_picker/file_picker.dart';
import 'onboarding_widgets.dart';


class LegalInformationScreen extends StatefulWidget {
  const LegalInformationScreen({
    super.key,
    this.imagePicker,
    this.filePicker,
    this.client,
    this.returnToBusinessVerification = false,
    this.initialDocumentType,
  });
  final ImagePicker? imagePicker;
  final FilePicker? filePicker;
  final dio_pkg.Dio? client;
  final bool returnToBusinessVerification;
  final String? initialDocumentType;

  @override
  State<LegalInformationScreen> createState() => _State();
}

class _State extends State<LegalInformationScreen> {
  static const String _pendingCameraDocumentTypeKey =
      'pending_legal_camera_document_type';

  TextEditingController fullNameController = TextEditingController();
  TextEditingController aadhaarNumberController = TextEditingController();
  TextEditingController panCardNumberController = TextEditingController();
  TextEditingController gstINController = TextEditingController();
  bool isButtonEnabled = false;
  bool _saving = false;
  final _gstinFieldKey = GlobalKey<FormFieldState<String>>();
  bool isChecked = false;
  String phoneCode = "", userMobileNumber = "";
  String? panCardFileExtension = "";
  String? aadhaarCardFileExtension = "";
  String? gstInCardFileExtension = "";
  String? img_url = "";
  File? _thumbnailImage;
  File? _image;
  late final _picker = widget.imagePicker ?? ImagePicker();
  File? fileImage;
  File? originalFileImage;

  String? _filePanCardName;
  String? _filePanCardSize;

  String? _fileAadhaarCardName;
  String? _fileAadhaarCardSize;

  String? _fileGSTINCardName;
  String? _fileGSTINCardSize;

  // Bytes for web-compatible multipart upload
  Uint8List? _panCardBytes;
  Uint8List? _aadhaarCardBytes;
  Uint8List? _gstinCardBytes;
  String? _existingPanUrl;
  String? _existingAadhaarUrl;
  String? _existingGstinUrl;
  bool _panChanged = false;
  bool _aadhaarChanged = false;
  bool _gstinChanged = false;

  final panRegex = RegExp(r'^[A-Z]{5}[0-9]{4}[A-Z]{1}$');

  int currentStep = onboardingLegalStep;
  final int totalSteps = totalSetup;

  void nextStep() {
    if (currentStep < totalSteps) {
      setState(() {
        currentStep++;
      });
    }
  }

  void prevStep() {
    if (currentStep > 1) {
      setState(() {
        currentStep--;
      });
    }
  }

  @override
  void initState() {
    super.initState();
    getData();
    _recoverPendingCameraDocument();
    _loadSavedLegalInfo();
    final initialDocumentType = widget.initialDocumentType;
    if (initialDocumentType != null && initialDocumentType.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _pickDocument(initialDocumentType);
      });
    }
  }

  Future<void> _loadSavedLegalInfo() async {
    final venueId = checkString(await SharedPreference.readStr('venue_id'));
    final token = checkString(await SharedPreference.readStr('jwt_token'));
    if (venueId.isEmpty || token.isEmpty) return;
    try {
      final response = await http.get(
        Uri.parse('$BASE_URL/venues/$venueId/legal'),
        headers: {'Authorization': 'Bearer $token'},
      );
      if (response.statusCode != 200) return;
      final decoded = jsonDecode(response.body);
      final data = decoded is Map ? decoded['data'] : null;
      if (data is! Map || !mounted) return;

      fullNameController.text = data['aadhaarName']?.toString() ?? '';
      aadhaarNumberController.text = data['aadhaarNumber']?.toString() ?? '';
      panCardNumberController.text = data['panNumber']?.toString() ?? '';
      gstINController.text = data['gstNumber']?.toString() ?? '';
      _existingPanUrl = data['panCardUrl']?.toString();
      _existingAadhaarUrl = data['aadhaarCardUrl']?.toString();
      _existingGstinUrl = data['gstinDocUrl']?.toString();

      await Future.wait([
        _restoreRemoteDocument(_existingPanUrl, 'panCard'),
        _restoreRemoteDocument(_existingAadhaarUrl, 'aadhaarCard'),
        _restoreRemoteDocument(_existingGstinUrl, 'gstINCard'),
      ]);
      if (mounted) setState(() {});
    } catch (error) {
      CommonUtilities.showLog('Saved legal info restore failed: $error');
    }
  }

  Future<void> _restoreRemoteDocument(String? url, String documentType) async {
    if (url == null || url.isEmpty) return;
    final backend = Uri.parse(BASE_URL);
    final uri = backend.resolve(url.trim());
    if (uri.scheme != 'http' && uri.scheme != 'https') return;
    final token = await SharedPreference.readStr('jwt_token') ?? '';
    final response = await http.get(uri, headers: {
      if (uri.origin == backend.origin && token.isNotEmpty)
        'Authorization': 'Bearer $token',
    }).timeout(const Duration(seconds: 20));
    if (response.statusCode != 200 || response.bodyBytes.isEmpty || !mounted) return;
    final bytes = Uint8List.fromList(response.bodyBytes);
    final contentType = response.headers['content-type']?.toLowerCase() ?? '';
    final extension = LegalDocumentPreview.isPdf(bytes) || contentType.contains('pdf') ? 'pdf' : 'jpg';
    final fileName = '${documentType}_saved.$extension';
    setState(() {
      if (documentType == 'panCard') {
        _panCardBytes = bytes;
        panCardFileExtension = extension;
        _filePanCardName = fileName;
        _filePanCardSize = _getFileSize(bytes.length, 2);
      } else if (documentType == 'aadhaarCard') {
        _aadhaarCardBytes = bytes;
        aadhaarCardFileExtension = extension;
        _fileAadhaarCardName = fileName;
        _fileAadhaarCardSize = _getFileSize(bytes.length, 2);
      } else {
        _gstinCardBytes = bytes;
        gstInCardFileExtension = extension;
        _fileGSTINCardName = fileName;
        _fileGSTINCardSize = _getFileSize(bytes.length, 2);
      }
    });
  }

  Widget _pdfPreview(Uint8List bytes, String title) => Container(
    margin: const EdgeInsets.only(top: 8),
    decoration: BoxDecoration(
      color: Colors.white,
      border: Border.all(color: AppColors.gray),
      borderRadius: BorderRadius.circular(8),
    ),
    clipBehavior: Clip.antiAlias,
    child: Column(children: [
      SizedBox(height: 300, child: LegalDocumentPreview(bytes: bytes)),
      TextButton.icon(
        onPressed: () => LegalDocumentPreview.open(context, bytes, title),
        icon: const Icon(Icons.fullscreen),
        label: const Text('View document'),
      ),
    ]),
  );

  Future<void> getData() async {
    phoneCode = checkString(await SharedPreference.readStr("phoneCode"));
    userMobileNumber = checkString(await SharedPreference.readStr("userMobileNumber"));

  }

  @override
  void dispose() {
    fullNameController.dispose();
    aadhaarNumberController.dispose();
    panCardNumberController.dispose();
    gstINController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {

    double progress = currentStep / totalSteps;

    return Container(
      child: Stack(
        children: [
          /*To Set Top Header Color*/
          Align(
            alignment: Alignment.topCenter,
            child: Container(
              height: 100,
              color: AppColors.yellowTop,
            ),
          ),
          /*To Set Bottom Header Color*/
          Align(
            alignment: Alignment.bottomCenter,
            child: Container(
              height: 100,
              color: AppColors.white,
            ),
          ),
          SafeArea(
            top: true,
            bottom: true,
            left: false,
            right: false,
            child: Scaffold(
              body: Container(
                decoration: context.getYellowGradient,
                child: LayoutBuilder(
                  builder: (context, constraints) {
                    double width = constraints.maxWidth;

                    bool isMobile = width < 600;
                    bool isTablet = width >= 600 && width < 1100;

                    double containerWidth =
                    isMobile ? width * 1 : (isTablet ? 500 : 600);

                    return Container(
                      //width: containerWidth,
                      child: Container(
                        margin: const EdgeInsets.fromLTRB(0, 0, 0, 0),
                        child: Column(
                          mainAxisSize: MainAxisSize.max,
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            const OnboardingHeader(),
                            Container(
                              margin: const EdgeInsets.symmetric(horizontal: 15),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  getStepBar(progress),
                                  getText(),
                                  getSubText(),
                                ],
                              ),
                            ),

                            Expanded(
                              child: Container(
                                margin: const EdgeInsets.fromLTRB(15, 0, 15, 0),
                                child: ListView(
                                  shrinkWrap: true,
                                  children: [
                                    getFullNameLabel(),
                                    getFullNameField(context),

                                    getAadhaarNumberLabel(),
                                    getAadhaarNumberField(context),

                                    // Aadhaar Card View and View Layout
                                    getAadhaarCardBrowseLayout(context),

                                    //Aadhaar Card Label
                                    getViewAadhaarCardLabel(context),

                                    // View Aadhaar Card Click
                                    getViewAadhaarCardPDF(context),
                                    if (_aadhaarCardBytes != null && LegalDocumentPreview.isPdf(_aadhaarCardBytes!))
                                      _pdfPreview(_aadhaarCardBytes!, 'Aadhaar Card'),

                                    _aadhaarCardBytes != null ?   Visibility(
                                      visible: (aadhaarCardFileExtension == "jpg" || aadhaarCardFileExtension == "png" || aadhaarCardFileExtension == "jpeg") ? true : false,
                                      child: Container(
                                        margin: const EdgeInsets.only(top: 5),
                                        child: AspectRatio(
                                          aspectRatio: 16/9,
                                          child: ClipRRect(
                                            borderRadius: BorderRadius.circular(8), // 👈 corner radius
                                            child: Image.memory(
                                              _aadhaarCardBytes!,
                                              fit: BoxFit.contain,
                                              width: double.infinity,
                                              height: 100,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ):Container(),

                                    getPanCardNumberLabel(),
                                    getPanCardNumberField(context),


                                    // Pan Card View and View Layout
                                    getPanCardBrowseLayout(context),

                                    //Pan Card Label
                                    getViewPanCardLabel(context),

                                    // View Pan Card Click
                                    getViewPanCardPDF(context),
                                    if (_panCardBytes != null && LegalDocumentPreview.isPdf(_panCardBytes!))
                                      _pdfPreview(_panCardBytes!, 'PAN Card'),

                                    _panCardBytes != null ?   Visibility(
                                      visible: (panCardFileExtension == "jpg" || panCardFileExtension == "png" || panCardFileExtension == "jpeg") ? true : false,
                                      child: Container(
                                        margin: const EdgeInsets.only(top: 5),
                                        child: AspectRatio(
                                          aspectRatio: 16/9,
                                          child: ClipRRect(
                                            borderRadius: BorderRadius.circular(8), // 👈 corner radius
                                            child: Image.memory(
                                              _panCardBytes!,
                                              fit: BoxFit.contain,
                                              width: double.infinity,
                                              height: 100,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ):Container(),

                                    getGSTRegisterLabel(),
                                    getAadhaarProviderEarlierText(),

                                    getGSTINLabel(),
                                    getGSTINField(context),

                                    getViewGSTINCardLabel(context),

                                    // GSTIN Card View and View Layout
                                    Visibility(
                                      visible: _gstinCardBytes == null ? true : false,
                                      child: Container(
                                        margin: const EdgeInsets.fromLTRB(0, 5, 0, 15),
                                        child: DottedBorder(
                                          color: AppColors.purple,
                                          strokeWidth: 1.5,
                                          dashPattern: [6, 4],
                                          borderType: BorderType.RRect,
                                          radius: const Radius.circular(12),
                                          child: Container(
                                            width: double.infinity,
                                            padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 16),
                                            decoration: BoxDecoration(
                                              color: Colors.white,
                                              borderRadius: BorderRadius.circular(12),
                                            ),
                                            child: Column(
                                              mainAxisSize: MainAxisSize.min,
                                              children: [
                                                // Upload Icon

                                                SizedBox(
                                                  width: 74,
                                                  height: 58,
                                                  child: Image.asset('assets/ic_pan.png'),
                                                ),

                                                Container(
                                                  margin: const EdgeInsets.fromLTRB(0, 12, 0, 0),
                                                  child: const Text(
                                                    "Upload your GSTIN Details",
                                                    style: TextStyle(
                                                        fontSize: AppSize.size_16,
                                                        fontFamily: 'Satoshi',
                                                        color: AppColors.darkBlack,
                                                        height: 1
                                                    ),
                                                  ),
                                                ),

                                                // Sub Text
                                                Container(
                                                  margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
                                                  child: const Text(
                                                    "pdf formats up to 5MB",
                                                    style: TextStyle(
                                                        fontSize: AppSize.size_14,
                                                        fontFamily: 'Satoshi',
                                                        color: AppColors.black1,
                                                        height: 1
                                                    ),
                                                  ),
                                                ),


                                                // Browser Button to Pick Images
                                                InkWell(
                                                  onTap: ()
                                                  {
                                                    //_getImageFrom(source: ImageSource.gallery, context: context);
                                                    _pickDocument("gstINCard");
                                                  },
                                                  child: Container(
                                                      height: 45,
                                                      margin: const EdgeInsets.fromLTRB(65, 15, 65, 5),
                                                      decoration: BoxDecoration(
                                                        borderRadius: const BorderRadius.only(
                                                          topLeft: Radius.circular(12),
                                                          topRight: Radius.circular(12),
                                                          bottomLeft: Radius.circular(12),
                                                          bottomRight: Radius.circular(12),
                                                        ),
                                                        border: Border.all(color: AppColors.purple, width: 1),
                                                        color: AppColors.white,
                                                      ),
                                                      child: Container(
                                                          alignment: Alignment.center,
                                                          child: const Text(
                                                            "Browse",
                                                            style: TextStyle(
                                                                fontSize: AppSize.size_16,
                                                                fontFamily: 'Satoshi',
                                                                color: AppColors.purple,
                                                                height: 1
                                                            ),
                                                          )
                                                      )
                                                  ),
                                                ),

                                                Container(
                                                  alignment: Alignment.center,
                                                  margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
                                                  child: const Text(
                                                    "Supported formats: PDF, JPG, JPEG, PNG (Max 5 MB).\nPlease upload a clear image or PDF of your document.",
                                                    textAlign: TextAlign.center,
                                                    style: TextStyle(
                                                        fontSize: AppSize.size_14,
                                                        fontFamily: 'Satoshi',
                                                        color: AppColors.black1,
                                                        height: 1.4
                                                    ),
                                                  ),
                                                ),

                                              ],
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),

                                    Visibility(
                                      visible: _gstinCardBytes!=null ? true : false,
                                      child: InkWell(
                                        onTap: _gstinCardBytes == null ? null : () =>
                                            LegalDocumentPreview.open(context, _gstinCardBytes!, 'GST Certificate'),
                                        child: Container(
                                          margin: const EdgeInsets.fromLTRB(0, 8, 0, 15),
                                          decoration: BoxDecoration(
                                              color: AppColors.gray3,
                                              borderRadius: const BorderRadius.only(
                                                topLeft: Radius.circular(8),
                                                topRight: Radius.circular(8),
                                                bottomLeft: Radius.circular(8),
                                                bottomRight: Radius.circular(8),
                                              ),
                                              border: Border.all(color: AppColors.gray, width: 1)
                                          ),
                                          child: Container(
                                            padding: const EdgeInsets.fromLTRB(10, 10, 8, 8),
                                            child: Row(
                                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                              children: [
                                                Expanded(
                                                  child: Column(
                                                    crossAxisAlignment: CrossAxisAlignment.start,
                                                    children: [
                                                      Text(_fileGSTINCardName ?? "",
                                                          style: TextStyle(
                                                              fontSize: 14,
                                                              fontFamily: 'Satoshi',
                                                              color: AppColors.darkBlack)
                                                      ),
                                                      Text(_fileGSTINCardSize ?? "",
                                                          style: TextStyle(
                                                              fontSize: 12,
                                                              fontFamily: 'Satoshi',
                                                              color: AppColors.hintColor)
                                                      ),
                                                    ],
                                                  ),
                                                ),

                                                InkWell(
                                                  onTap: ()
                                                  {
                                                    setState(() {
                                                      _gstinCardBytes = null;
                                                      _fileGSTINCardName = null;
                                                      _fileGSTINCardSize = null;
                                                      gstInCardFileExtension = "";
                                                      _existingGstinUrl = null;
                                                      _gstinChanged = true;
                                                    });
                                                  },
                                                  child: Container(
                                                    padding: const EdgeInsets.fromLTRB(5, 8, 0, 8),
                                                    width: 35,
                                                    height: 35,
                                                    child: Image.asset('assets/ic_delete.png'),
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),

                                    if (_gstinCardBytes != null && LegalDocumentPreview.isPdf(_gstinCardBytes!))
                                      _pdfPreview(_gstinCardBytes!, 'GST Certificate'),
                                    _gstinCardBytes != null ?   Visibility(
                                      visible: (gstInCardFileExtension == "jpg" || gstInCardFileExtension == "png" || gstInCardFileExtension == "jpeg") ? true : false,
                                      child: Container(
                                        margin: const EdgeInsets.only(top: 5),
                                        child: AspectRatio(
                                          aspectRatio: 16/9,
                                          child: ClipRRect(
                                            borderRadius: BorderRadius.circular(8), // 👈 corner radius
                                            child: Image.memory(
                                              _gstinCardBytes!,
                                              fit: BoxFit.contain,
                                              width: double.infinity,
                                              height: 100,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ):Container(),

                                  ],
                                ),
                              ),
                            ),

                            Container(
                              margin: const EdgeInsets.only(top: 10),
                              child: Column(
                                children: [
                                  bottomBarShadow(),

                                  Row(
                                    children: [


                                      Expanded(
                                          flex: 3,
                                          child: InkWell(
                                              onTap: ()
                                              {
                                                Navigator.pop(context);
                                              },
                                              child: getBackButton(context, "Back", "legalInformation"))
                                      ),


                                      Expanded(
                                        flex: 7,
                                        child: InkWell(
                                            onTap: ()
                                            async {
                                              if(!_saving && validation(context))
                                              {
                                                await _saveLegalInfoToApi();
                                              }
                                            },
                                            child: getButtonBlack(context, _saving ? 'Saving...' : 'Next', "legalInformation")
                                        ),
                                      )
                                    ],

                                  )
                                ],
                              ),
                            )

                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
          )
        ],
      ),
    );
  }

  //------------------------------------------------------Start Upload Document-----------------------------------------------------

  /*Future<void> ensureAnonymousLogin() async {
    if (FirebaseAuth.instance.currentUser == null) {
      await FirebaseAuth.instance.signInAnonymously();
    }

    print("✅ Firebase UID: ${FirebaseAuth.instance.currentUser!.uid}");
  }*/

  Future<String?> uploadPdfToFirebase({
    required String filePath,
    required String folderName,
  }) async {
    try {

      print("Upload File Path : $filePath");

      final uid = FirebaseAuth.instance.currentUser!.uid;
      File file = File(filePath);

      final extension = filePath.split('.').last.toLowerCase();

      final fileName =
          "${folderName}_${DateTime.now().millisecondsSinceEpoch}.$extension";

      Reference ref = FirebaseStorage.instance
          .ref()
          .child("legal_documents")
          .child(uid)
          .child(fileName);

      /*UploadTask uploadTask = ref.putFile(file);
      TaskSnapshot snapshot = await uploadTask;*/

      UploadTask uploadTask;

      //  Content-Type handling
      if (extension == "pdf") {
        uploadTask = ref.putFile(
          file,
          SettableMetadata(contentType: "application/pdf"),
        );
      } else {
        uploadTask = ref.putFile(
          file,
          SettableMetadata(contentType: "image/$extension"),
        );
      }

      final snapshot = await uploadTask;
      String downloadUrl = await snapshot.ref.getDownloadURL();
      CommonUtilities.showLog("✅ File uploaded: $downloadUrl");

      return downloadUrl;
    } catch (e) {
      CommonUtilities.showLog("❌ PDF upload failed: $e");
      return null;
    }
  }

  /*Future<void> saveLegalDocumentToFirestore1({
    required String aadhaarFullName,
    required String aadhaarNumber,
    required String panNumber,
    required String gstinNumber,
    required String panPdfPath,
    required String aadhaarPdfPath,
    required String gstinPdfPath,
    required String mobileNumber,
  }) async {

    //await AuthService().ensureAnonymousLogin();
    final uid = FirebaseAuth.instance.currentUser!.uid;

    //  Upload PDFs
    String? panPdfUrl =
    await uploadPdfToFirebase(panPdfPath, "pan_card");

    String? aadhaarPdfUrl =
    await uploadPdfToFirebase(aadhaarPdfPath, "aadhaar");

    String? gstinPdfUrl =
    await uploadPdfToFirebase(gstinPdfPath, "gstin");

    //  Build legal_document object
    Map<String, dynamic> legalDocument = {
      "aadhaar_full_name": aadhaarFullName,
      "aadhaar_number": aadhaarNumber,
      "pan_card_number": panNumber,
      "gstin_number": gstinNumber,
      "pan_card_pdf_file": panPdfUrl,
      "aadhaar_pdf_file": aadhaarPdfUrl,
      "gstin_pdf_file": gstinPdfUrl,
    };

    //  Save in Firestore (same UID)
    await FirebaseFirestore.instance
        .collection("activ_user")
        .doc(uid)
        .set({
      "uid": uid,
      "mobile_number": mobileNumber,
      "legal_document": legalDocument,
    }, SetOptions(merge: true));

    CommonUtilities.showLog("✅ Legal document saved successfully");
  }
*/
  Future<void> saveLegalDocumentToFirestore({
    required String aadhaarFullName,
    required String aadhaarNumber,
    required String panNumber,
    required String gstinNumber,
    required String panImagePath,
    required String aadhaarImagePath,
    required String gstinImagePath,
    required String panPdfPath,
    required String aadhaarPdfPath,
    required String gstinPdfPath,
    required String phoneKey, // 📞 phone number key
  }) async {
    try {
      // 1️⃣ Resolve REAL UID from phone
      final phoneDoc = await FirebaseFirestore.instance
          .collection("users_by_phone")
          .doc(phoneKey)
          .get();

      if (!phoneDoc.exists) {
        throw Exception("❌ Phone mapping not found for $phoneKey");
      }

      final String realUid = phoneDoc["uid"];

      // 2️⃣ Upload PDFs Or Images
      /*String? panPdfUrl = await uploadPdfToFirebase(panPdfPath, "pan_card");
      String? aadhaarPdfUrl = await uploadPdfToFirebase(aadhaarPdfPath, "aadhaar");
      String? gstinPdfUrl = await uploadPdfToFirebase(gstinPdfPath, "gstin");*/

      // PAN
      String? panUrl = await uploadPdfToFirebase(
        filePath: panPdfPath.isNotEmpty ? panPdfPath : panImagePath,
        folderName: "pan_card",
      );

      // Aadhaar
      String? aadhaarUrl = await uploadPdfToFirebase(
        filePath: aadhaarPdfPath.isNotEmpty ? aadhaarPdfPath : aadhaarImagePath,
        folderName: "aadhaar",
      );

      // GSTIN
      String? gstinUrl = await uploadPdfToFirebase(
        filePath: gstinPdfPath.isNotEmpty ? gstinPdfPath : gstinImagePath,
        folderName: "gstin",
      );

      // 3️⃣ Build legal_document object
      Map<String, dynamic> legalDocument = {
        "aadhaar_full_name": aadhaarFullName,
        "aadhaar_number": aadhaarNumber,
        "pan_card_number": panNumber,
        "gstin_number": gstinNumber,
        "pan_card_pdf_file": panUrl,
        "pan_card_file_extension": panCardFileExtension,
        "aadhaar_pdf_file": aadhaarUrl,
        "aadhaar_pdf_file_extension": aadhaarCardFileExtension,
        "gstin_pdf_file": gstinUrl,
        "gstin_pdf_file_extension": gstInCardFileExtension,
      };

      // 4️⃣ Save in Firestore under actual UID
      await FirebaseFirestore.instance
          .collection("activ_user")
          .doc(realUid)
          .set({
        "uid": realUid,
        "mobile_number": phoneKey,
        "legal_document": legalDocument,
      }, SetOptions(merge: true));

      CommonUtilities.showLog(
          "✅ Legal document saved successfully for phone: $phoneKey");
    } catch (e) {
      CommonUtilities.showLog("❌ Error saving legal document: $e");
    }
  }


  //------------------------------------------------------End Upload Document-----------------------------------------------------

  Widget getStepBar(double progress)
  {
    return Container(
        margin: const EdgeInsets.fromLTRB(0, 0, 0, 0),
        child: getStepBarCount(progress, currentStep, totalSteps),
    );
  }


  Widget getText()
  {
    return Container(
      margin: const EdgeInsets.only(top: 25),
      alignment: Alignment.centerLeft,
      child: const Text(
        "Provide legal information",
        style: TextStyle(
            fontSize: AppSize.size_25,
            fontFamily: 'Satoshi',
            fontWeight: FontWeight.w700,
            color: AppColors.darkBlack,
            height: 1.2
        ),
        textAlign: TextAlign.left,
      ),
    );
  }

  Widget getSubText()
  {
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 10, 0, 10),
      child: const Text(
        "We will use these details to verify venue's legitimacy",
        style: TextStyle(
            fontSize: AppSize.size_16,
            fontFamily: 'Satoshi',
            color: AppColors.black1,
            height: 1.4
        ),
        textAlign: TextAlign.left,
      ),
    );
  }

  Widget getFullNameLabel() {
    return Row(
      children: [
        Container(
          margin: const EdgeInsets.fromLTRB(0, 15, 0, 0),
          child: const Text(
            "Full Name As Per Aadhaar",
            style: TextStyle(
                fontSize: AppSize.size_14,
                fontFamily: 'Satoshi',
                fontWeight: FontWeight.w700,
                color: AppColors.black1,
                height: 1
            ),
            textAlign: TextAlign.left,
          ),
        ),

        Container(
          margin: const EdgeInsets.fromLTRB(0, 15, 0, 0),
          child: const Text(
            "*",
            style: TextStyle(
                fontSize: AppSize.size_14,
                fontFamily: 'Satoshi',
                color: AppColors.red,
                height: 1
            ),
            textAlign: TextAlign.left,
          ),
        )
      ],
    );
  }

  Widget getFullNameField(BuildContext context) {
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
      decoration: BoxDecoration(
          color: AppColors.white,
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(8),
            topRight: Radius.circular(8),
            bottomLeft: Radius.circular(8),
            bottomRight: Radius.circular(8),
          ),
          border: Border.all(color: AppColors.gray, width: 1)
      ),
      child: Padding(
        padding: const EdgeInsets.only(left: 10, right: 10),
        child: Container(
          child: TextFormField(
            controller: fullNameController,
            textInputAction: TextInputAction.next,
            textCapitalization: TextCapitalization.sentences,
            keyboardType: TextInputType.text,
            cursorColor: AppColors.cursorBlack,
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp("[a-zA-Z ]")),
              LengthLimitingTextInputFormatter(40),
            ],
            style: TextStyle(
              fontSize:  AppSize.size_14,
              fontFamily: 'Satoshi',
              color: AppColors.darkBlack,
            ),
            decoration: InputDecoration(
              hintText: 'Enter Full Name', // Set the hint label text
              hintStyle: TextStyle(
                fontSize:  AppSize.size_14,
                fontFamily: 'Satoshi',
                color: AppColors.hintColor, // Text color of the hint label
              ),
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
            ),
          ),
        ),
      ),
    );
  }

  Widget getAadhaarNumberLabel() {
    return Row(
      children: [
        Container(
          margin: const EdgeInsets.fromLTRB(0, 20, 0, 0),
          child: const Text(
            "Aadhaar Number",
            style: TextStyle(
                fontSize: AppSize.size_14,
                fontFamily: 'Satoshi',
                fontWeight: FontWeight.w700,
                color: AppColors.black1,
                height: 1
            ),
            textAlign: TextAlign.left,
          ),
        ),

        Container(
          margin: const EdgeInsets.fromLTRB(0, 20, 0, 0),
          child: const Text(
            "*",
            style: TextStyle(
                fontSize: AppSize.size_14,
                fontFamily: 'Satoshi',
                color: AppColors.red,
                height: 1
            ),
            textAlign: TextAlign.left,
          ),
        )
      ],
    );
  }

  Widget getAadhaarNumberField(BuildContext context)  {
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
      decoration: BoxDecoration(
          color: AppColors.white,
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(8),
            topRight: Radius.circular(8),
            bottomLeft: Radius.circular(8),
            bottomRight: Radius.circular(8),
          ),
          border: Border.all(color: AppColors.gray, width: 1)),
      child: Padding(
        padding: const EdgeInsets.only(left: 10, right: 10),
        child: ManualEntryOnly(
          child: TextFormField(
            controller: aadhaarNumberController,
            enableInteractiveSelection: false,
            contextMenuBuilder: null,
            autocorrect: false,
            enableSuggestions: false,
            autofillHints: const <String>[],
            textInputAction: TextInputAction.next,
            textCapitalization: TextCapitalization.sentences,
            keyboardType: TextInputType.number,
            cursorColor: AppColors.cursorBlack,
            inputFormatters: [
              BankAccountInputFormatter(allowed: RegExp(r'^[0-9-]*$'), maxLength: 14),
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(14), // 12 digits + 2 hyphens
              AadhaarNumberFormatter(),
            ],
            style: TextStyle(
              fontSize:  AppSize.size_14,
              fontFamily: 'Satoshi',
              color: AppColors.darkBlack,
            ),
            decoration: InputDecoration(
              hintText: 'Enter Aadhaar Number', // Set the hint label text
              hintStyle: TextStyle(
                fontSize:  AppSize.size_14,
                fontFamily: 'Satoshi',
                color: AppColors.hintColor, // Text color of the hint label
              ),
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
            ),
          ),
        ),
      ),
    );
  }

  Widget getPanCardNumberLabel() {
    return Row(
      children: [
        Container(
          margin: const EdgeInsets.fromLTRB(0, 20, 0, 0),
          child: const Text(
            "PAN Number",
            style: TextStyle(
                fontSize: AppSize.size_14,
                fontFamily: 'Satoshi',
                fontWeight: FontWeight.w700,
                color: AppColors.black1,
                height: 1
            ),
            textAlign: TextAlign.left,
          ),
        ),

        Container(
          margin: const EdgeInsets.fromLTRB(0, 20, 0, 0),
          child: const Text(
            "*",
            style: TextStyle(
                fontSize: AppSize.size_14,
                fontFamily: 'Satoshi',
                color: AppColors.red,
                height: 1
            ),
            textAlign: TextAlign.left,
          ),
        )
      ],
    );
  }

  Widget getPanCardNumberField(BuildContext context) {
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
      decoration: BoxDecoration(
          color: AppColors.white,
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(8),
            topRight: Radius.circular(8),
            bottomLeft: Radius.circular(8),
            bottomRight: Radius.circular(8),
          ),
          border: Border.all(color: AppColors.gray, width: 1)),
      child: Padding(
        padding: const EdgeInsets.only(left: 10, right: 10),
        child: ManualEntryOnly(
          child: TextFormField(
            controller: panCardNumberController,
            enableInteractiveSelection: false,
            contextMenuBuilder: null,
            autocorrect: false,
            enableSuggestions: false,
            autofillHints: const <String>[],
            textInputAction: TextInputAction.done,
            textCapitalization: TextCapitalization.characters,
            keyboardType: TextInputType.text,
            cursorColor: AppColors.cursorBlack,
            inputFormatters: [
              BankAccountInputFormatter(allowed: RegExp(r'^[A-Z0-9]*$'), maxLength: 10, uppercase: true),
              FilteringTextInputFormatter.allow(RegExp(r'[A-Z0-9]')),
              LengthLimitingTextInputFormatter(10),
            ],
            style: TextStyle(
              fontSize:  AppSize.size_14,
              fontFamily: 'Satoshi',
              color: AppColors.darkBlack,
            ),
            decoration: InputDecoration(
              hintText: 'Enter PAN Number',
              hintStyle: TextStyle(
                fontSize:  AppSize.size_14,
                fontFamily: 'Satoshi',
                color: AppColors.hintColor, // Text color of the hint label
              ),
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
            ),
            validator: (value) {
              if (value == null || value.isEmpty) {
                return 'Please enter PAN Number';
              } else if (!panRegex.hasMatch(value)) {
                return 'Invalid PAN format';
              }
              return null;
            },
          ),
        ),
      ),
    );
  }

  Widget getPanCardBrowseLayout(BuildContext context)
  {
    return Visibility(
      visible: _panCardBytes == null ? true : false,
      child: Container(
        margin: const EdgeInsets.fromLTRB(0, 25, 0, 0),
        child: DottedBorder(
          color: AppColors.purple,
          strokeWidth: 1.5,
          dashPattern: [6, 4],
          borderType: BorderType.RRect,
          radius: const Radius.circular(12),
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 16),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // Upload Icon

                SizedBox(
                  width: 74,
                  height: 58,
                  child: Image.asset('assets/ic_pan.png'),
                ),

                Container(
                  margin: const EdgeInsets.fromLTRB(0, 12, 0, 0),
                  child: RichText(
                    text: const TextSpan(
                      children: [
                        TextSpan(
                          text: "Upload your PAN Card",
                          style: TextStyle(fontSize: AppSize.size_16, fontFamily: 'Satoshi', color: AppColors.darkBlack, height: 1),
                        ),
                        TextSpan(
                          text: "*",
                          style: TextStyle(fontSize: AppSize.size_16, fontFamily: 'Satoshi', color: AppColors.red, height: 1),
                        ),
                      ],
                    ),
                  ),
                ),

                // Sub Text
                Container(
                  margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
                  child: const Text(
                    "pdf formats up to 5MB",
                    style: TextStyle(
                        fontSize: AppSize.size_14,
                        fontFamily: 'Satoshi',
                        color: AppColors.black1,
                        height: 1
                    ),
                  ),
                ),


                // Browser Button to Pick Images
                InkWell(
                  onTap: ()
                  {
                    //_getImageFrom(source: ImageSource.gallery, context: context);
                    _pickDocument("panCard");
                  },
                  child: Container(
                      height: 45,
                      margin: const EdgeInsets.fromLTRB(65, 15, 65, 5),
                      decoration: BoxDecoration(
                        borderRadius: const BorderRadius.only(
                          topLeft: Radius.circular(12),
                          topRight: Radius.circular(12),
                          bottomLeft: Radius.circular(12),
                          bottomRight: Radius.circular(12),
                        ),
                        border: Border.all(color: AppColors.purple, width: 1),
                        color: AppColors.white,
                      ),
                      child: Container(
                          alignment: Alignment.center,
                          child: const Text(
                            "Browse",
                            style: TextStyle(
                                fontSize: AppSize.size_16,
                                fontFamily: 'Satoshi',
                                color: AppColors.purple,
                                height: 1
                            ),
                          )
                      )
                  ),
                ),

                Container(
                  alignment: Alignment.center,
                  margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
                  child: const Text(
                    "Supported formats: PDF, JPG, JPEG, PNG (Max 5 MB).\nPlease upload a clear image or PDF of your document.",
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        fontSize: AppSize.size_14,
                        fontFamily: 'Satoshi',
                        color: AppColors.black1,
                        height: 1.4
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

  Widget getViewPanCardLabel(BuildContext context)
  {
    return Visibility(
      visible: _panCardBytes!=null ? true : false,
      child: Container(
        margin: EdgeInsets.fromLTRB(0, 20, 0, 0),
        child: const Text(
          "View PAN Card",
          style: TextStyle(
              fontSize: AppSize.size_14,
              fontFamily: 'Satoshi',
              fontWeight: FontWeight.w700,
              color: AppColors.black1,
              height: 1
          ),
          textAlign: TextAlign.left,
        ),
      ),
    );
  }

  Widget getViewPanCardPDF(BuildContext context)
  {
    return Visibility(
      visible: _panCardBytes!=null ? true : false,
      child: InkWell(
        onTap: _panCardBytes == null ? null : () =>
            LegalDocumentPreview.open(context, _panCardBytes!, 'PAN Card'),
        child: Container(
          margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
          decoration: BoxDecoration(
              color: AppColors.gray3,
              borderRadius: const BorderRadius.only(
                topLeft: Radius.circular(8),
                topRight: Radius.circular(8),
                bottomLeft: Radius.circular(8),
                bottomRight: Radius.circular(8),
              ),
              border: Border.all(color: AppColors.gray, width: 1)
          ),
          child: Container(
            padding: const EdgeInsets.fromLTRB(10, 10, 8, 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(_filePanCardName ?? "",
                          style: TextStyle(
                              fontSize: 14,
                              fontFamily: 'Satoshi',
                              color: AppColors.darkBlack)
                      ),
                      Text(_filePanCardSize ?? "",
                          style: TextStyle(
                              fontSize: 12,
                              fontFamily: 'Satoshi',
                              color: AppColors.hintColor)
                      ),
                    ],
                  ),
                ),

                InkWell(
                  onTap: ()
                  {
                    setState(() {
                      _panCardBytes = null;
                      _filePanCardName = null;
                      _filePanCardSize = null;
                      panCardFileExtension = "";
                      _existingPanUrl = null;
                      _panChanged = true;
                    });
                  },
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(5, 8, 0, 8),
                    width: 35,
                    height: 35,
                    child: Image.asset('assets/ic_delete.png'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget getAadhaarCardBrowseLayout(BuildContext context)
  {
    return Visibility(
      visible: _aadhaarCardBytes == null ? true : false,
      child: Container(
        margin: EdgeInsets.fromLTRB(0, 25, 0, 0),
        child: DottedBorder(
          color: AppColors.purple,
          strokeWidth: 1.5,
          dashPattern: [6, 4],
          borderType: BorderType.RRect,
          radius: const Radius.circular(12),
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 16),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // Upload Icon

                SizedBox(
                  width: 74,
                  height: 58,
                  child: Image.asset('assets/ic_pan.png'),
                ),

                Container(
                  margin: EdgeInsets.fromLTRB(0, 12, 0, 0),
                  child: RichText(
                    text: const TextSpan(
                      children: [
                        TextSpan(
                          text: "Upload your Aadhaar Card",
                          style: TextStyle(fontSize: AppSize.size_16, fontFamily: 'Satoshi', color: AppColors.darkBlack, height: 1),
                        ),
                        TextSpan(
                          text: "*",
                          style: TextStyle(fontSize: AppSize.size_16, fontFamily: 'Satoshi', color: AppColors.red, height: 1),
                        ),
                      ],
                    ),
                  ),
                ),

                // Sub Text
                Container(
                  margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
                  child: const Text(
                    "pdf formats up to 5MB",
                    style: TextStyle(
                        fontSize: AppSize.size_14,
                        fontFamily: 'Satoshi',
                        color: AppColors.black1,
                        height: 1
                    ),
                  ),
                ),


                // Browser Button to Pick Images
                InkWell(
                  onTap: ()
                  {
                    //_getImageFrom(source: ImageSource.gallery, context: context);
                    _pickDocument("aadhaarCard");
                  },
                  child: Container(
                      height: 45,
                      margin: const EdgeInsets.fromLTRB(65, 15, 65, 5),
                      decoration: BoxDecoration(
                        borderRadius: const BorderRadius.only(
                          topLeft: Radius.circular(12),
                          topRight: Radius.circular(12),
                          bottomLeft: Radius.circular(12),
                          bottomRight: Radius.circular(12),
                        ),
                        border: Border.all(color: AppColors.purple, width: 1),
                        color: AppColors.white,
                      ),
                      child: Container(
                          alignment: Alignment.center,
                          child: const Text(
                            "Browse",
                            style: TextStyle(
                                fontSize: AppSize.size_16,
                                fontFamily: 'Satoshi',
                                color: AppColors.purple,
                                height: 1
                            ),
                          )
                      )
                  ),
                ),

                Container(
                  alignment: Alignment.center,
                  margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
                  child: const Text(
                    "Supported formats: PDF, JPG, JPEG, PNG (Max 5 MB).\nPlease upload a clear image or PDF of your document.",
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        fontSize: AppSize.size_14,
                        fontFamily: 'Satoshi',
                        color: AppColors.black1,
                        height: 1.4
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

  Widget getViewAadhaarCardLabel(BuildContext context)
  {
    return Visibility(
      visible: _aadhaarCardBytes!=null ? true : false,
      child: Container(
        margin: EdgeInsets.fromLTRB(0, 20, 0, 0),
        child: const Text(
          "View Aadhaar Card",
          style: TextStyle(
              fontSize: AppSize.size_14,
              fontFamily: 'Satoshi',
              fontWeight: FontWeight.w700,
              color: AppColors.black1,
              height: 1
          ),
          textAlign: TextAlign.left,
        ),
      ),
    );
  }

  Widget getViewAadhaarCardPDF(BuildContext context)
  {
    return Visibility(
      visible: _aadhaarCardBytes!=null ? true : false,
      child: InkWell(
        onTap: _aadhaarCardBytes == null ? null : () =>
            LegalDocumentPreview.open(context, _aadhaarCardBytes!, 'Aadhaar Card'),
        child: Container(
          margin: const EdgeInsets.fromLTRB(0, 8, 0, 0),
          decoration: BoxDecoration(
              color: AppColors.gray3,
              borderRadius: const BorderRadius.only(
                topLeft: Radius.circular(8),
                topRight: Radius.circular(8),
                bottomLeft: Radius.circular(8),
                bottomRight: Radius.circular(8),
              ),
              border: Border.all(color: AppColors.gray, width: 1)
          ),
          child: Container(
            padding: const EdgeInsets.fromLTRB(10, 10, 8, 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(_fileAadhaarCardName ?? "",
                          style: TextStyle(
                              fontSize: 14,
                              fontFamily: 'Satoshi',
                              color: AppColors.darkBlack)
                      ),
                      Text(_fileAadhaarCardSize ?? "",
                          style: TextStyle(
                              fontSize: 12,
                              fontFamily: 'Satoshi',
                              color: AppColors.hintColor)
                      ),
                    ],
                  ),
                ),

                InkWell(
                  onTap: ()
                  {
                    setState(() {
                      _aadhaarCardBytes = null;
                      _fileAadhaarCardName = null;
                      _fileAadhaarCardSize = null;
                      aadhaarCardFileExtension = "";
                      _existingAadhaarUrl = null;
                      _aadhaarChanged = true;
                    });
                  },
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(5, 8, 0, 8),
                    width: 35,
                    height: 35,
                    child: Image.asset('assets/ic_delete.png'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget getGSTRegisterLabel()
  {
    return Container(
      margin: EdgeInsets.fromLTRB(0, 20, 0, 0),
      child: const Text(
        "Are you GST registered? (Optional)",
        style: TextStyle(
            fontSize: AppSize.size_16,
            fontFamily: 'Satoshi',
            fontWeight: FontWeight.w700,
            color: AppColors.black1,
            height: 1
        ),
        textAlign: TextAlign.left,
      ),
    );
  }


  Widget getAadhaarProviderEarlierText()
  {
    return Container(
      margin: EdgeInsets.fromLTRB(0, 10, 0, 0),
      child: const Text(
        "This should be linked to the Aadhaar provided earlier",
        style: TextStyle(
            fontSize: AppSize.size_14,
            fontFamily: 'Satoshi',
            color: AppColors.black1,
            height: 1.4
        ),
        textAlign: TextAlign.left,
      ),
    );
  }


  Widget getGSTINLabel() {
    return Container(
      margin: EdgeInsets.fromLTRB(0, 12, 0, 0),
      child: const Text(
        "GSTIN",
        style: TextStyle(
            fontSize: AppSize.size_14,
            fontFamily: 'Satoshi',
            color: AppColors.black1,
            height: 1
        ),
        textAlign: TextAlign.left,
      ),
    );
  }

  Widget getGSTINField(BuildContext context) {
    return Container(
      margin: EdgeInsets.fromLTRB(0, 8, 0, 15),
      decoration: BoxDecoration(
          color: AppColors.white,
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(8),
            topRight: Radius.circular(8),
            bottomLeft: Radius.circular(8),
            bottomRight: Radius.circular(8),
          ),
          border: Border.all(color: AppColors.gray, width: 1)),
      child: Padding(
        padding: const EdgeInsets.only(left: 10, right: 10),
        child: ManualEntryOnly(
          child: TextFormField(
            controller: gstINController,
            enableInteractiveSelection: false,
            contextMenuBuilder: null,
            autocorrect: false,
            enableSuggestions: false,
            autofillHints: const <String>[],
            key: _gstinFieldKey,
            autovalidateMode: AutovalidateMode.onUserInteraction,
            validator: (value) => (value ?? '').trim().isEmpty || isValidGstin(value!)
                ? null : 'Enter a valid 15-character GSTIN.',
            textInputAction: TextInputAction.done,
            textCapitalization: TextCapitalization.characters,
            keyboardType: TextInputType.text,
            cursorColor: AppColors.cursorBlack,
            inputFormatters: [
              BankAccountInputFormatter(allowed: RegExp(r'^[A-Z0-9]*$'), maxLength: 15, uppercase: true),
              LengthLimitingTextInputFormatter(15),
            ],
            style: TextStyle(
              fontSize:  AppSize.size_14,
              fontFamily: 'Satoshi',
              color: AppColors.darkBlack,
            ),
            decoration: InputDecoration(
              hintText: 'Enter GSTIN Number', // Set the hint label text
              hintStyle: TextStyle(
                fontSize:  AppSize.size_14,
                fontFamily: 'Satoshi',
                color: AppColors.hintColor, // Text color of the hint label
              ),
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
            ),
          ),
        ),
      ),
    );
  }

  Widget getViewGSTINCardLabel(BuildContext context)
  {
    return Visibility(
      visible: _gstinCardBytes!=null ? true : false,
      child: Container(
        margin: EdgeInsets.fromLTRB(0, 0, 0, 0),
        child: const Text(
          "View GSTIN Card",
          style: TextStyle(
              fontSize: AppSize.size_14,
              fontFamily: 'Satoshi',
              color: AppColors.black1,
              height: 1
          ),
          textAlign: TextAlign.left,
        ),
      ),
    );
  }

  bool validation(BuildContext context) {

    final panRegex = RegExp(r'^[A-Z]{5}[0-9]{4}[A-Z]{1}$');

    if (fullNameController.text.trim().isEmpty) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationFullNameEnter);
      return false;
    }
    else if (!RegExp(r'^[a-zA-Z][a-zA-Z ]{0,38}[a-zA-Z]$').hasMatch(fullNameController.text.trim())) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationFullNameInvalid);
      return false;
    }
    else if (aadhaarNumberController.text.trim().isEmpty) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationAadhaarNumberEnter);
      return false;
    }
    else if (_aadhaarCardBytes == null) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationAadhaarCardPDF);
      return false;
    }
    else if (panCardNumberController.text.trim().isEmpty) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationPanCardNumberEnter);
      return false;
    }
    else if (!panRegex.hasMatch(panCardNumberController.text.trim())) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationPanCardNumberEnterInvalid);
      return false;
    }
    else if (_panCardBytes == null) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationPanCardPDF);
      return false;
    }
    else if (gstINController.text.trim().isNotEmpty && !isValidGstin(gstINController.text)) {
      _gstinFieldKey.currentState?.validate();
      CommonUtilities.createSnackBar(context, 'Enter a valid 15-character GSTIN.');
      return false;
    }
    else if (gstINController.text.toString().trim().isEmpty && _gstinCardBytes != null) {
      CommonUtilities.createSnackBar(context, 'Enter the GSTIN for the uploaded document.');
      return false;
    }
    else if (gstINController.text.toString().trim().isNotEmpty && _gstinCardBytes == null) {
      CommonUtilities.createSnackBar(context, ConstantsMessages.validationGSTINCardPDF);
      return false;
    }
    return true;
  }


  // ─── Save Legal Info to REST API ─────────────────────────────────────────

  Future<void> _saveLegalInfoToApi() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final venueId = checkString(await SharedPreference.readStr("venue_id"));
      final jwtToken = checkString(await SharedPreference.readStr("jwt_token"));

      if (venueId.isEmpty) {
        if (!mounted) return;
        CommonUtilities.createSnackBar(context, 'Venue not found. Please restart setup.');
        return;
      }

      if (!mounted) return;
      final formData = dio_pkg.FormData();
      // Text fields (per API spec)
      formData.fields.add(MapEntry('aadhaarName', fullNameController.text.trim()));
      formData.fields.add(MapEntry('aadhaarNumber', aadhaarNumberController.text.trim().replaceAll('-', '')));
      formData.fields.add(MapEntry('panNumber', panCardNumberController.text.trim()));
      if (gstINController.text.trim().isNotEmpty) {
        formData.fields.add(MapEntry('gstNumber', gstINController.text.trim().toUpperCase()));
      }
      if (_panChanged && _panCardBytes == null && _existingPanUrl == null) {
        formData.fields.add(const MapEntry('clearPanCard', 'true'));
      }
      if (_aadhaarChanged && _aadhaarCardBytes == null && _existingAadhaarUrl == null) {
        formData.fields.add(const MapEntry('clearAadhaarCard', 'true'));
      }
      if (_gstinChanged && _gstinCardBytes == null && _existingGstinUrl == null) {
        formData.fields.add(const MapEntry('clearGstinDoc', 'true'));
      }
      // File fields (per API spec: panCard, aadhaarCard, gstinDoc)
      if (_panChanged && _panCardBytes != null) {
        formData.files.add(MapEntry('panCard', dio_pkg.MultipartFile.fromBytes(
          _panCardBytes!,
          filename: _filePanCardName ?? 'panCard.${panCardFileExtension ?? 'pdf'}',
        )));
      }
      if (_aadhaarChanged && _aadhaarCardBytes != null) {
        formData.files.add(MapEntry('aadhaarCard', dio_pkg.MultipartFile.fromBytes(
          _aadhaarCardBytes!,
          filename: _fileAadhaarCardName ?? 'aadhaarCard.${aadhaarCardFileExtension ?? 'pdf'}',
        )));
      }
      if (_gstinChanged && _gstinCardBytes != null) {
        formData.files.add(MapEntry('gstinDoc', dio_pkg.MultipartFile.fromBytes(
          _gstinCardBytes!,
          filename: _fileGSTINCardName ?? 'gstinDoc.${gstInCardFileExtension ?? 'pdf'}',
        )));
      }

      CommonUtilities.showLog('Sending fields: ${formData.fields.map((e) => e.key).toList()}');
      CommonUtilities.showLog('Sending files: ${formData.files.map((e) => e.key).toList()}');

      final dio = widget.client ?? dio_pkg.Dio();
      final response = await dio.patch(
        '$BASE_URL/venues/$venueId/legal',
        data: formData,
        options: dio_pkg.Options(
          headers: {'Authorization': 'Bearer $jwtToken'},
          sendTimeout: const Duration(seconds: 30),
          receiveTimeout: const Duration(seconds: 30),
          validateStatus: (_) => true,
        ),
      );
      if (!mounted) return;
      if (response.statusCode == null || response.statusCode! < 200 || response.statusCode! >= 300) {
        final message = response.data is Map ? response.data['message'] : null;
        CommonUtilities.createSnackBar(context, message is List
            ? message.join(', ') : message is String ? message : 'Unable to save legal information. Please try again.');
        return;
      }

      if (widget.returnToBusinessVerification) {
        Navigator.of(context).pop(true);
      } else {
        CommonUtilities.NavigateWithPush(context, ReviewVenueDetailsScreen());
      }
    } catch (e) {
      CommonUtilities.showLog('❌ Legal info error: $e');
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, 'Network error. Please check your connection.');
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _pickDocument(String documentType) async {
    final source = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: const Color(0xFFF7F2FA),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
      builder: (sheetContext) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Icons.camera_alt, size: 28), title: const Text('Camera'),
            onTap: () => Navigator.pop(sheetContext, 'camera')),
          ListTile(leading: const Icon(Icons.photo_library, size: 28), title: const Text('Gallery'),
            onTap: () => Navigator.pop(sheetContext, 'gallery')),
          ListTile(leading: const Icon(Icons.insert_drive_file, size: 28), title: const Text('Choose File (PDF)'),
            onTap: () => Navigator.pop(sheetContext, 'file')),
        ]),
      ),
    );
    if (!mounted || source == null) return;
    try {
      if (source != 'file') {
        if (source == 'camera') {
          await SharedPreference.addStringToSF(
              _pendingCameraDocumentTypeKey, documentType);
        }
        final image = await _picker.pickImage(source: source == 'camera' ? ImageSource.camera : ImageSource.gallery);
        if (source == 'camera') {
          await SharedPreference.remove(_pendingCameraDocumentTypeKey);
        }
        if (image == null || !mounted) return;
        if (await image.length() > 5 * 1024 * 1024) {
          if (mounted) CommonUtilities.createSnackBar(context, 'Each document must be 5 MB or smaller.');
          return;
        }
        final bytes = await image.readAsBytes();
        final extension = image.name.split('.').last.toLowerCase();
        _setDocument(documentType, PlatformFile(name: image.name, size: bytes.length,
            bytes: bytes, path: kIsWeb ? null : image.path), extension: extension);
        return;
      }
      final result = await (widget.filePicker ?? FilePicker.platform).pickFiles(
      type: FileType.custom,
      allowedExtensions: ['pdf'],
      withData: true, // required on Flutter Web to populate PlatformFile.bytes
    );
      if (result != null && mounted) _setDocument(documentType, result.files.single);
    } catch (_) {
      if (source == 'camera') {
        await SharedPreference.remove(_pendingCameraDocumentTypeKey);
      }
      if (mounted) CommonUtilities.createSnackBar(context, 'Unable to open the selected document source. Please check permissions and try again.');
    }
  }

  Future<void> _recoverPendingCameraDocument() async {
    final documentType =
        checkString(await SharedPreference.readStr(_pendingCameraDocumentTypeKey));
    if (documentType.isEmpty) return;

    try {
      final lostData = await _picker.retrieveLostData();
      await SharedPreference.remove(_pendingCameraDocumentTypeKey);
      if (!mounted || lostData.isEmpty || lostData.file == null) return;

      final image = lostData.file!;
      if (await image.length() > 5 * 1024 * 1024) {
        if (mounted) {
          CommonUtilities.createSnackBar(
              context, 'Each document must be 5 MB or smaller.');
        }
        return;
      }
      final bytes = await image.readAsBytes();
      final extension = image.name.split('.').last.toLowerCase();
      _setDocument(
        documentType,
        PlatformFile(
          name: image.name,
          size: bytes.length,
          bytes: bytes,
          path: kIsWeb ? null : image.path,
        ),
        extension: extension,
      );
    } catch (e) {
      await SharedPreference.remove(_pendingCameraDocumentTypeKey);
      CommonUtilities.showLog('Legal document camera recovery error: $e');
      if (mounted) {
        CommonUtilities.createSnackBar(
            context, 'Unable to restore the captured document. Please try again.');
      }
    }
  }

  void _setDocument(String documentType, PlatformFile platformFile, {String? extension}) {
      if (!mounted) return;

      final ext = extension ?? platformFile.extension?.toLowerCase() ?? '';
      if (!['pdf', 'jpg', 'jpeg', 'png'].contains(ext)) {
        if (!mounted) return;
        CommonUtilities.createSnackBar(context, 'Please upload a file in PDF, JPG, or PNG format.');
        return;
      }

      // Use bytes directly (web) or read from file path (mobile/desktop)
      Uint8List? fileBytes = platformFile.bytes;
      File? file = !kIsWeb && platformFile.path != null ? File(platformFile.path!) : null;
      // Only use dart:io File on non-web where bytes may be null
      if (fileBytes == null && file != null) {
        fileBytes = file.readAsBytesSync();
      }
      final int fileLength = fileBytes?.length ?? 0;
      if (fileLength == 0 || fileLength > 5 * 1024 * 1024) {
        CommonUtilities.createSnackBar(context, 'Each document must be a non-empty file of 5 MB or smaller.');
        return;
      }

      setState(() {
        if(documentType == "panCard")
        {
          _panChanged = true;
          panCardFileExtension = ext;
          _panCardBytes = fileBytes;
          _filePanCardName = platformFile.name;
          _filePanCardSize = _getFileSize(fileLength, 2);
        }
        else if(documentType == "aadhaarCard")
        {
          _aadhaarChanged = true;
          aadhaarCardFileExtension = ext;
          _aadhaarCardBytes = fileBytes;
          _fileAadhaarCardName = platformFile.name;
          _fileAadhaarCardSize = _getFileSize(fileLength, 2);
        }
        else if(documentType == "gstINCard")
        {
          _gstinChanged = true;
          gstInCardFileExtension = ext;
          _gstinCardBytes = fileBytes;
          _fileGSTINCardName = platformFile.name;
          _fileGSTINCardSize = _getFileSize(fileLength, 2);
        }
      });
  }

  /// File Size readable format.
  String _getFileSize(int bytes, int decimals) {
    if (bytes <= 0) return "0 B";
    const suffixes = ["B", "KB", "MB", "GB"];
    var i = (bytes.bitLength / 10).floor();
    var size = (bytes / (1 << (10 * i)));
    return '${size.toStringAsFixed(decimals)} ${suffixes[i]}';
  }

}
