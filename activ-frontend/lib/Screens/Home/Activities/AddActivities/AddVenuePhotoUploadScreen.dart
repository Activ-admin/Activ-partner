import 'package:http/http.dart' as http;
import 'dart:io';
import 'dart:convert';
import 'package:activ_app/Screens/StringExtensions.dart';
import 'package:activ_app/Utills/common_utilities.dart';
import 'package:dotted_border/dotted_border.dart';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:image_cropper/image_cropper.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../Style/app_colors.dart';
import '../../../../Style/app_size.dart';
import '../../../../Utills/venue_photo_duplicates.dart';
import '../../../../api_calling/api_request.dart';
import '../../../../api_calling/api_constant.dart';
import '../../../CommonCode.dart';
import 'AddVenuePhotoListViewScreen.dart';
import '../../../onboarding_widgets.dart';
import '../../../../api_calling/activity_photo_upload.dart';
import '../../../../Utills/activity_image_draft_store.dart';
import '../../../../Utills/activity_draft_identity.dart';
import '../../../../Utills/activity_flow_checkpoint.dart';
import '../../../../api_calling/activity_setup_api.dart';

class AddVenuePhotoUploadScreen extends StatefulWidget {
  const AddVenuePhotoUploadScreen({super.key, this.activityId, this.client});
  final String? activityId;
  final http.Client? client;

  @override
  State<AddVenuePhotoUploadScreen> createState() => _State();
}

class _State extends State<AddVenuePhotoUploadScreen> {
  final List<XFile> _selectedImages = [];
  final ImagePicker _picker = ImagePicker();
  String _imageDraftKey = '';
  Future<String>? _createdActivityFuture;

  @override
  void initState() {
    super.initState();
    _restoreImageDraft();
    _loadActivityName();
  }

  Future<void> _restoreImageDraft() async {
    final venue = checkString(await SharedPreference.readStr('venue_id'));
    final category =
        checkString(await SharedPreference.readStr('operate_value'));
    Map<String, dynamic> categoryMap = {};
    try {
      categoryMap = Map<String, dynamic>.from(jsonDecode(category));
    } catch (_) {}
    final categoryId = categoryMap['id']?.toString() ?? '';
    _imageDraftKey =
        await SharedPreference.readStr('activity_current_draft_id') ?? '';
    if (_imageDraftKey.isEmpty) {
      _imageDraftKey = categoryId.isEmpty
          ? '$venue:$category'
          : await ActivityDraftIdentity.forActivity(
              venueId: venue, categoryId: categoryId);
    }
    if (_imageDraftKey.isNotEmpty && !ActivityFlowCheckpoint.restoring) {
      await ActivityFlowCheckpoint.save(
        activityId: _imageDraftKey,
        step: 'photoUpload',
        data: {
          'venueId': venue,
          'categoryId': categoryId,
          'activityName': categoryMap['title']?.toString() ?? '',
        },
      );
    }
    final saved = await ActivityImageDraftStore.read(_imageDraftKey);
    if (saved.isNotEmpty && mounted) {
      setState(() => _selectedImages.addAll(saved));
    }
  }

  Future<void> _persistImageDraft() async {
    if (_imageDraftKey.isNotEmpty) {
      await ActivityImageDraftStore.save(_imageDraftKey, _selectedImages);
    }
  }

  bool _isRemoteImage(XFile image) {
    final uri = Uri.tryParse(image.path);
    return uri != null && (uri.scheme == 'http' || uri.scheme == 'https');
  }

  Future<void> _removeImage(int index) async {
    final image = _selectedImages[index];
    final activityId = widget.activityId;
    if (activityId != null && _isRemoteImage(image)) {
      final api = ActivitySetupApi(client: widget.client);
      try {
        await api.removePhoto(activityId, image.path);
      } catch (error) {
        if (mounted) CommonUtilities.createSnackBar(context, error.toString());
        return;
      } finally {
        api.dispose();
      }
    }
    if (!mounted) return;
    setState(() => _selectedImages.removeAt(index));
    await _persistImageDraft();
  }

  void _backFromUploadStep() => Navigator.pop(context);

  // File Size Validation (5 MB se jyada na ho)
  Future<bool> _isValidFileSize(String path) async {
    final file = File(path);
    final sizeInBytes = await file.length();
    final sizeInMB = (sizeInBytes / (1024 * 1024)).toStringAsFixed(2);

    const maxSizeInBytes = 5 * 1024 * 1024; // 5 MB
    //   CommonUtilities.createSnackBar(context, "Image Size : " +sizeInMB.toString());
    return sizeInBytes <= maxSizeInBytes;
  }

  Future<bool> _isValidImage(XFile image) async =>
      (await image.readAsBytes()).length <= 5 * 1024 * 1024;

  Future<XFile?> _cropImage(String path) async {
    final cropped = await ImageCropper().cropImage(
      sourcePath: path,
      compressQuality: 40,
      uiSettings: [
        AndroidUiSettings(
          toolbarTitle: "Crop Image",
          toolbarColor: Colors.black,
          toolbarWidgetColor: Colors.white,
          statusBarColor: Colors.black,
          initAspectRatio: CropAspectRatioPreset.original,
          showCropGrid: true,
          lockAspectRatio: true,
        ),
        IOSUiSettings(
          title: "Crop Image",
          aspectRatioLockEnabled: true,
        ),
      ],
    );

    if (cropped != null) {
      final isValid = await _isValidFileSize(cropped.path);
      if (!isValid) {
        CommonUtilities.createSnackBar(
            context, "Each image must be less than 5 MB.");
        return null;
      }
      return XFile(cropped.path);
    }
    return null;
  }

  bool _isButtonEnabled = false; // by default false
  bool _isStartingUpload = false;
  String activityName = "Activity";

  Future<String> _startImageUpload(List<XFile> images) async {
    final token = checkString(await SharedPreference.readStr('jwt_token'));
    final venueId = checkString(await SharedPreference.readStr('venue_id'));
    final raw = checkString(await SharedPreference.readStr('operate_value'));
    Map<String, dynamic> category;
    try {
      category = Map<String, dynamic>.from(jsonDecode(raw));
    } catch (_) {
      throw const ActivityUploadException('Please select an activity again.');
    }
    final client = widget.client ?? http.Client();
    try {
      return await ActivityPhotoUploader(client: client, baseUrl: BASE_URL)
          .createActivity(
        token: token,
        venueId: venueId,
        category: category,
      );
    } finally {
      if (widget.client == null) client.close();
    }
  }

  Future<void> _uploadCreatedActivity(
      Future<String> activityIdFuture, List<XFile> images) async {
    final token = checkString(await SharedPreference.readStr('jwt_token'));
    final activityId = await activityIdFuture;
    await ActivityImageDraftStore.migrate(_imageDraftKey, activityId);
    await ActivityFlowCheckpoint.migrate(_imageDraftKey, activityId);
    final raw = checkString(await SharedPreference.readStr('operate_value'));
    Map<String, dynamic> category = {};
    try {
      category = Map<String, dynamic>.from(jsonDecode(raw));
    } catch (_) {}
    final venueId = checkString(await SharedPreference.readStr('venue_id'));
    final categoryId = category['id']?.toString() ?? '';
    if (venueId.isNotEmpty && categoryId.isNotEmpty) {
      await ActivityDraftIdentity.link(
        venueId: venueId,
        categoryId: categoryId,
        activityId: activityId,
      );
    }
    await SharedPreference.addStringToSF(
        'activity_current_draft_id', activityId);
    final checkpoint = await ActivityFlowCheckpoint.read(activityId);
    await ActivityFlowCheckpoint.save(
      activityId: activityId,
      step: 'photoReview',
      data: checkpoint?.data ?? const {},
    );
    final client = widget.client ?? http.Client();
    try {
      await ActivityPhotoUploader(client: client, baseUrl: BASE_URL)
          .uploadImages(
        token: token,
        serviceId: activityId,
        images: List.of(images),
      );
    } finally {
      if (widget.client == null) client.close();
    }
  }

  Future<void> _loadActivityName() async {
    final raw = checkString(await SharedPreference.readStr("operate_value"));
    if (raw.isEmpty) return;
    try {
      final value = jsonDecode(raw);
      if (mounted) setState(() => activityName = checkString(value["title"]));
    } catch (_) {}
  }

// Update function to check button status
  void _updateButtonStatus() {
    setState(() {
      _isButtonEnabled =
          _selectedImages.length >= 4 && _selectedImages.length <= 12;
    });
  }

  Future<void> _pickImages() async {
    if (_selectedImages.length >= 12) {
      CommonUtilities.createSnackBar(
          context, "You can upload maximum 12 images.");
      return;
    }

    final List<XFile> images = await _picker.pickMultiImage();

    if (images.isNotEmpty) {
      var duplicateFound = false;
      for (var img in images) {
        final isValid = await _isValidImage(img);

        if (!isValid) {
          CommonUtilities.createSnackBar(
            context,
            "Each image must be less than 5 MB.",
          );
          continue;
        }

        if (await containsVenuePhoto(await img.readAsBytes(),
            selectedPhotos: _selectedImages)) {
          duplicateFound = true;
          continue;
        }
        if (!mounted) return;
        if (_selectedImages.length >= 12) {
          CommonUtilities.createSnackBar(context, 'Maximum 12 images allowed.');
          continue;
        }

        setState(() {
          _selectedImages.add(img);
        });
        await _persistImageDraft();
      }
      _updateButtonStatus();
      if (duplicateFound && mounted) {
        await showDuplicateVenuePhotoDialog(context);
      }
    }

    _updateButtonStatus(); // ✅ update button state
  }

  Future<void> _pickFromCamera() async {
    if (_selectedImages.length >= 12) {
      CommonUtilities.createSnackBar(context, "Maximum 12 images allowed.");
      return;
    }

    final XFile? image =
        await _picker.pickImage(source: ImageSource.camera, imageQuality: 40);
    if (image != null) {
      final isValid = await _isValidImage(image);

      if (!isValid) {
        CommonUtilities.createSnackBar(
          context,
          "Each image must be less than 5 MB.",
        );
        return;
      }

      if (await containsVenuePhoto(await image.readAsBytes(),
          selectedPhotos: _selectedImages)) {
        if (mounted) await showDuplicateVenuePhotoDialog(context);
        return;
      }
      if (!mounted) return;
      setState(() {
        _selectedImages.add(image);
      });
      await _persistImageDraft();
    }

    _updateButtonStatus(); // ✅ update button state
  }

// Show Bottom Popup
  void _showPickOptions() {
    showModalBottomSheet(
      context: context,
      builder: (context) => SafeArea(
        child: Wrap(
          children: [
            ListTile(
              leading: const Icon(Icons.camera_alt),
              title: const Text("Camera"),
              onTap: () {
                Navigator.pop(context);
                _pickFromCamera();
              },
            ),
            ListTile(
              leading: const Icon(Icons.photo_library),
              title: const Text("Gallery"),
              onTap: () {
                Navigator.pop(context);
                _pickImages();
              },
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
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
              backgroundColor: const Color(0xFFEFF5D6),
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
                            Expanded(
                              child: Container(
                                margin: const EdgeInsets.fromLTRB(15, 0, 15, 0),
                                child: ListView(
                                  shrinkWrap: true,
                                  children: [
                                    getStepBarCount(2 / 6, 2, 6),

                                    getText(),

                                    getSubText(),

                                    // Upload Box
                                    Container(
                                        margin: const EdgeInsets.fromLTRB(
                                            0, 25, 0, 0),
                                        child: DottedBorder(
                                          color: AppColors.purple,
                                          strokeWidth: 1.5,
                                          dashPattern: [6, 4],
                                          borderType: BorderType.RRect,
                                          radius: const Radius.circular(12),
                                          child: Container(
                                            width: double.infinity,
                                            padding: const EdgeInsets.symmetric(
                                                vertical: 20, horizontal: 16),
                                            decoration: BoxDecoration(
                                              color: Colors.white,
                                              borderRadius:
                                                  BorderRadius.circular(12),
                                            ),
                                            child: Column(
                                              mainAxisAlignment:
                                                  MainAxisAlignment.center,
                                              children: [
                                                SizedBox(
                                                  width: 74,
                                                  height: 58,
                                                  child: Image.asset(
                                                      'assets/ic_pan.png'),
                                                ),
                                                Container(
                                                  margin:
                                                      const EdgeInsets.fromLTRB(
                                                          0, 12, 0, 0),
                                                  child: const Text(
                                                    "Drag and drop",
                                                    style: TextStyle(
                                                        fontSize:
                                                            AppSize.size_16,
                                                        fontFamily: 'Satoshi',
                                                        fontWeight:
                                                            FontWeight.w700,
                                                        color:
                                                            AppColors.darkBlack,
                                                        height: 1),
                                                  ),
                                                ),
                                                // Sub Text
                                                Container(
                                                  margin:
                                                      const EdgeInsets.fromLTRB(
                                                          0, 8, 0, 0),
                                                  child: const Text(
                                                    "or browse for photos",
                                                    style: TextStyle(
                                                        fontSize:
                                                            AppSize.size_14,
                                                        fontFamily: 'Satoshi',
                                                        color: AppColors.black1,
                                                        height: 1),
                                                  ),
                                                ),
                                                // Browser Button to Pick Images
                                                InkWell(
                                                  onTap: () {
                                                    _showPickOptions();
                                                    //_pickImages();
                                                  },
                                                  child: Container(
                                                      height: 45,
                                                      margin: const EdgeInsets
                                                          .fromLTRB(
                                                          65, 15, 65, 5),
                                                      decoration: BoxDecoration(
                                                        borderRadius:
                                                            const BorderRadius
                                                                .only(
                                                          topLeft:
                                                              Radius.circular(
                                                                  12),
                                                          topRight:
                                                              Radius.circular(
                                                                  12),
                                                          bottomLeft:
                                                              Radius.circular(
                                                                  12),
                                                          bottomRight:
                                                              Radius.circular(
                                                                  12),
                                                        ),
                                                        border: Border.all(
                                                            color: AppColors
                                                                .purple,
                                                            width: 1),
                                                        color: AppColors.white,
                                                      ),
                                                      child: Container(
                                                          alignment:
                                                              Alignment.center,
                                                          child: const Text(
                                                            "Browse",
                                                            style: TextStyle(
                                                                fontSize: AppSize
                                                                    .size_16,
                                                                fontFamily:
                                                                    'Satoshi',
                                                                color: AppColors
                                                                    .purple,
                                                                height: 1),
                                                          ))),
                                                ),

                                                Container(
                                                  alignment: Alignment.center,
                                                  margin:
                                                      const EdgeInsets.fromLTRB(
                                                          0, 8, 0, 0),
                                                  child: const Text(
                                                    "Please upload a minimum of 4 clear wide-angle photos in PNG or JPG formats up-to 5 MB",
                                                    textAlign: TextAlign.center,
                                                    style: TextStyle(
                                                        fontSize:
                                                            AppSize.size_14,
                                                        fontFamily: 'Satoshi',
                                                        color: AppColors.black1,
                                                        height: 1.4),
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                        )),

                                    Container(
                                      margin: const EdgeInsets.fromLTRB(
                                          0, 20, 0, 15),
                                      height: 120,
                                      child: ListView.builder(
                                        scrollDirection: Axis.horizontal,
                                        itemCount: _selectedImages.length,
                                        itemBuilder: (context, index) {
                                          return Container(
                                            margin: const EdgeInsets.only(
                                                right:
                                                    8), // spacing between images
                                            width:
                                                120, // ✅ fixed width for each image
                                            child: Stack(
                                              children: [
                                                ClipRRect(
                                                  borderRadius:
                                                      BorderRadius.circular(10),
                                                  child: kIsWeb ||
                                                          _isRemoteImage(
                                                              _selectedImages[
                                                                  index])
                                                      ? Image.network(
                                                          _selectedImages[index]
                                                              .path,
                                                          fit: BoxFit.cover,
                                                          width: 120,
                                                          height: 120,
                                                          errorBuilder: (_, __,
                                                                  ___) =>
                                                              const Icon(Icons
                                                                  .broken_image_outlined),
                                                        )
                                                      : Image.file(
                                                          File(_selectedImages[
                                                                  index]
                                                              .path),
                                                          fit: BoxFit.cover,
                                                          width: 120,
                                                          height: 120,
                                                        ),
                                                ),
                                                Positioned(
                                                  top: 5,
                                                  right: 5,
                                                  child: InkWell(
                                                    onTap: () =>
                                                        _removeImage(index),
                                                    child: Container(
                                                      decoration:
                                                          const BoxDecoration(
                                                        color: Colors.black54,
                                                        shape: BoxShape.circle,
                                                      ),
                                                      padding:
                                                          const EdgeInsets.all(
                                                              4),
                                                      child: const Icon(
                                                          Icons.close,
                                                          size: 18,
                                                          color: Colors.white),
                                                    ),
                                                  ),
                                                ),
                                              ],
                                            ),
                                          );
                                        },
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                            // Top Progress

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
                                              onTap: _backFromUploadStep,
                                              child: getBackButton(context,
                                                  "Back", "venuePhoto"))),
                                      Expanded(
                                        flex: 7,
                                        child: InkWell(
                                          onTap: () {
                                            if (_isStartingUpload) return;
                                            if (_selectedImages.length >= 4 &&
                                                _selectedImages.length <= 12) {
                                              if (widget.activityId != null) {
                                                Navigator.push(
                                                  context,
                                                  MaterialPageRoute<void>(
                                                    builder: (_) =>
                                                        AddVenuePhotoListViewScreen(
                                                      activityId:
                                                          widget.activityId,
                                                      images: List<XFile>.of(
                                                          _selectedImages),
                                                      client: widget.client,
                                                    ),
                                                  ),
                                                );
                                                return;
                                              }
                                              _isStartingUpload = true;
                                              final selectedImages =
                                                  List<XFile>.of(
                                                      _selectedImages);
                                              final activityIdFuture =
                                                  _startImageUpload(
                                                      selectedImages);
                                              _createdActivityFuture =
                                                  activityIdFuture;
                                              final uploadFuture =
                                                  _uploadCreatedActivity(
                                                      activityIdFuture,
                                                      selectedImages);
                                              // ✅ Valid case: navigate
                                              Navigator.push(
                                                context,
                                                MaterialPageRoute(
                                                  builder: (context) =>
                                                      AddVenuePhotoListViewScreen(
                                                    client: widget.client,
                                                    activityIdFuture:
                                                        activityIdFuture,
                                                    uploadFuture: uploadFuture,
                                                    images: selectedImages,
                                                    onPhotosChanged: (images) {
                                                      if (!mounted) return;
                                                      setState(() {
                                                        _selectedImages
                                                          ..clear()
                                                          ..addAll(images);
                                                      });
                                                    },
                                                  ),
                                                ),
                                              ).then((value) {
                                                if (mounted) {
                                                  _isStartingUpload = false;
                                                }
                                                refresh();
                                              });
                                            } else {
                                              // ❌ Invalid case: show message
                                              CommonUtilities.createSnackBar(
                                                context,
                                                "Please upload a minimum of 4 and a maximum of 12 images.",
                                              );
                                            }
                                          },
                                          child: (_selectedImages.length >= 4 &&
                                                  _selectedImages.length <= 12)
                                              ? getButtonBlack(context, "Next",
                                                  "venuePhoto") // ✅ Active button
                                              : getButtonGray(context, "Next",
                                                  "venuePhoto"), // ❌ Disabled button
                                        ),
                                      )
                                    ],
                                  )
                                ],
                              ),
                            ),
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

  Widget getText() {
    return Container(
      margin: const EdgeInsets.only(top: 25),
      alignment: Alignment.centerLeft,
      child: Text(
        activityName,
        style: const TextStyle(
            fontSize: AppSize.size_25,
            fontFamily: 'Satoshi',
            fontWeight: FontWeight.w700,
            color: AppColors.darkBlack,
            height: 1.2),
        textAlign: TextAlign.left,
      ),
    );
  }

  Widget getSubText() {
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 10, 0, 10),
      child: const Text(
        "Upload this activity's images",
        style: TextStyle(
            fontSize: AppSize.size_16,
            fontFamily: 'Satoshi',
            color: AppColors.black1,
            height: 1.4),
        textAlign: TextAlign.left,
      ),
    );
  }

  void refresh() {
    if (CommonUtilities.callVenueImagesClear == "yes") {
      CommonUtilities.callVenueImagesClear = "";
      _selectedImages.clear();
      setState(() {});
    } else {}
  }
}
