import 'dart:convert';

import 'package:activ_app/Screens/CommonCode.dart';
import 'package:activ_app/Screens/StringExtensions.dart';
import 'package:activ_app/Style/constants_messages.dart';
import 'package:activ_app/Utills/common_utilities.dart';
import 'package:activ_app/Utills/timing_copy_confirmation.dart';
import 'package:flutter/material.dart';
import 'package:activ_app/Utills/app_time_picker.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';

import '../Style/app_colors.dart';
import '../Style/app_size.dart';
import '../api_calling/api_constant.dart';
import '../api_calling/api_request.dart';
import '../Utills/slot_timing_draft.dart';
import 'ActivityReviewScreen.dart';
import 'VenuePhotoUploadScreen.dart';
import 'onboarding_widgets.dart';

class DayTiming {
  List<Map<String, String>> timeSlots;
  DayTiming({required this.timeSlots});
}

class VenueTimingScreen extends StatefulWidget {

  final String activityId;
  final String categoryId;
  final String categoryTitle;
  final int categoryIndex;
  final int totalCategories;
  final List<Map<String, dynamic>> remainingCategories;
  // Each entry: { 'id': categoryId, 'title': categoryTitle, 'timing': {...} }
  final List<Map<String, dynamic>> accumulatedTimings;

  const VenueTimingScreen({
    super.key,
    required this.activityId,
    this.categoryId = "",
    this.categoryTitle = "",
    this.categoryIndex = 1,
    this.totalCategories = 1,
    this.remainingCategories = const [],
    this.accumulatedTimings = const [],
  });

  @override
  State<VenueTimingScreen> createState() => _VenueTimingScreenState();

 /* @override
  _VenueTimingScreenState createState() => _VenueTimingScreenState();*/
}

class _VenueTimingScreenState extends State<VenueTimingScreen> {
  List<String> days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  // Map short day to full day
  final Map<String, String> dayMap = {
    "Mon": "Monday",
    "Tue": "Tuesday",
    "Wed": "Wednesday",
    "Thu": "Thursday",
    "Fri": "Friday",
    "Sat": "Saturday",
    "Sun": "Sunday",
  };

  // Use For Create Json for Send Database
  final Map<String, String> apiDayKey = {
    "Mon": "Monday",
    "Tue": "Tuesday",
    "Wed": "Wednesday",
    "Thu": "Thursday",
    "Fri": "Friday",
    "Sat": "Saturday",
    "Sun": "Sunday",
  };


  List<String> selectedDays = [];
  Map<String, DayTiming> timings = {};

  int currentStep = onboardingQuestionsStep;
  final int _slotDurationMinutes = 60;
  final TextEditingController _slotCapacityController =
      TextEditingController(text: '1');
  final int totalSteps = totalSetup;

  String get _sessionKey => 'timing_draft_${widget.activityId}_${widget.categoryId}';
  bool _draftReady = false;

  @override
  void initState() {
    super.initState();
    _restoreTimings();
    _slotCapacityController.addListener(_saveSessionTimings);
  }

  Future<void> _restoreTimings() async {
    final data = await SlotTimingDraft.read(_sessionKey);
    if (!mounted) return;
    if (data != null) {
      selectedDays = List<String>.from(data['days'] as List? ?? []);
      timings = {
        for (final entry in (data['timings'] as Map? ?? {}).entries)
          entry.key.toString(): DayTiming(timeSlots: (entry.value as List)
              .map((slot) => Map<String, String>.from(slot as Map)).toList()),
      };
      _slotCapacityController.text = data['capacity']?.toString() ?? '1';
    }
    _draftReady = true;
    setState(() {});
  }

  void _saveSessionTimings() {
    if (!_draftReady) return;
    SlotTimingDraft.save(_sessionKey, {
      'days': selectedDays, 'capacity': _slotCapacityController.text,
      'timings': {for (final entry in timings.entries) entry.key: entry.value.timeSlots},
    });
  }

  @override
  void setState(VoidCallback fn) {
    super.setState(fn);
    _saveSessionTimings();
  }

  @override
  void dispose() {
    _saveSessionTimings();
    _slotCapacityController.dispose();
    super.dispose();
  }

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

  /// Time Picker
  Future<String?> _pickTime(BuildContext context, String? initial) async {
    final savedTime = DateFormat('hh:mm a').tryParseStrict(initial ?? '');
    TimeOfDay? picked = await showAppTimePicker(
      context: context,
      initialTime: savedTime == null ? TimeOfDay.now() : TimeOfDay.fromDateTime(savedTime),
    );

    if (picked != null) {
      final now = DateTime.now();
      final dt = DateTime(now.year, now.month, now.day, picked.hour, picked.minute);
      return DateFormat("hh:mm a").format(dt);
    }
    return initial;
  }

  void toggleDay(String day, bool isSelected) {
    if (isSelected) {
      if (!selectedDays.contains(day)) {
        selectedDays.add(day);
       /* timings.putIfAbsent(
          day,
              () => DayTiming(timeSlots: [
            {"open": "09:00 AM", "close": "07:00 PM"}
          ]),
        );*/

        timings.putIfAbsent(
          day,
              () => DayTiming(timeSlots: []),
        );
      }
    } else {
      selectedDays.remove(day);
      timings.remove(day);
    }

    // Always correct order sort
    selectedDays.sort((a, b) => days.indexOf(a).compareTo(days.indexOf(b)));

    setState(() {});
  }

  /// Validation Function
  void _updateSlotTime(String day, int index, String field, String picked) {
    if (!mounted) return;
    final candidate = {...timings[day]!.timeSlots[index], field: picked};
    if (candidate['open']!.isNotEmpty && candidate['close']!.isNotEmpty) {
      final open = DateFormat('hh:mm a').parse(candidate['open']!);
      final close = DateFormat('hh:mm a').parse(candidate['close']!);
      for (var i = 0; i < timings[day]!.timeSlots.length; i++) {
        if (i == index) continue;
        final other = timings[day]!.timeSlots[i];
        if (other['open']!.isEmpty || other['close']!.isEmpty) continue;
        if (open.isBefore(DateFormat('hh:mm a').parse(other['close']!)) &&
            close.isAfter(DateFormat('hh:mm a').parse(other['open']!))) {
          _showError('Time ranges for $day must not overlap or repeat.');
          return;
        }
      }
    }
    setState(() => timings[day]!.timeSlots[index][field] = picked);
  }

  bool _validateTimings() {
    final capacity = int.tryParse(_slotCapacityController.text.trim());
    if (capacity == null || capacity <= 0) {
      _showError("Please enter users per slot");
      return false;
    }

    for (var day in selectedDays) {
      var slots = timings[day]!.timeSlots;
      final ranges = <List<DateTime>>[];
      if (slots.isEmpty) {
        _showError("Please add a time range for $day");
        return false;
      }
      for (var slot in slots) {
        String? open = slot["open"];
        String? close = slot["close"];

        if (open == null || close == null || open.isEmpty || close.isEmpty) {
          _showError("Please select Open and Close time for $day");
          return false;
        }

        DateTime openTime = DateFormat("hh:mm a").parse(open);
        DateTime closeTime = DateFormat("hh:mm a").parse(close);

        if (openTime.isAfter(closeTime) || openTime.isAtSameMomentAs(closeTime)) {
          _showError("In $day, Opening time must be earlier than closing time.");
          return false;
        }
        if (ranges.any((range) => openTime.isBefore(range[1]) && closeTime.isAfter(range[0]))) {
          _showError("Time ranges for $day must not overlap or repeat.");
          return false;
        }
        if (closeTime.difference(openTime).inMinutes < _slotDurationMinutes) {
          _showError("The time range for $day must fit at least one $_slotDurationMinutes-minute slot.");
          return false;
        }
        ranges.add([openTime, closeTime]);
      }
    }
    return true;
  }

  void _showError(String msg) {
    /*ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), backgroundColor: Colors.red),
    );*/

    CommonUtilities.createSnackBar(context, msg);
  }

  void goToBackScreen(BuildContext context)
  {
    Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) {

    double progress = currentStep / totalSteps;

    return PopScope(
      // Setting canPop to false means pop action can't happen directly
      canPop: false,
      // onPopInvokedWithResult handles the back button or pop gesture
      onPopInvokedWithResult: (didPop, result) async {
        if (didPop) {
          return; // If the pop is already handled, do nothing
        }
        goToBackScreen(context);
        // Return true to allow the pop action to proceed
        return;
      },
      child: Container(
        decoration: context.getYellowGradient,
        child: SafeArea(
          top: true,
          bottom: true,
          left: false,
          right: false,
          child: Scaffold(
            body: Container(
              decoration: context.getYellowGradient,
              child: Column(
                children: [
                  const OnboardingHeader(),

                  Expanded(
                    child: Container(
                      margin: const EdgeInsets.fromLTRB(0, 0, 0, 0),
                      child: ListView(
                        shrinkWrap: true,
                        children: [

                          getStepBar(progress),

                          getText(),
                          getSubText(),

                          getSkipNote(),
                          Padding(
                            padding: const EdgeInsets.fromLTRB(15, 12, 15, 10),
                            child: TextFormField(
                              controller: _slotCapacityController,
                              keyboardType: TextInputType.number,
                              inputFormatters: [
                                FilteringTextInputFormatter.digitsOnly,
                              ],
                              decoration: const InputDecoration(
                                labelText: 'Slot size',
                                hintText: 'Users per slot',
                                helperText: 'Enter how many users can book one slot',
                                border: OutlineInputBorder(),
                                filled: true,
                                fillColor: Colors.white,
                              ),
                            ),
                          ),

                          Container(
                            margin: const EdgeInsets.only(top: 10, left: 15, right: 15, bottom: 10),
                            alignment: Alignment.centerLeft,
                            child: const Text(
                              "Mark Operating Days",
                              style: TextStyle(
                                  fontSize: AppSize.size_16,
                                  fontFamily: 'Satoshi',
                                  color: AppColors.black1,
                                  height: 1.2
                              ),
                              textAlign: TextAlign.left,
                            ),
                          ),

                          // Days selection
                          Wrap(
                            spacing: 4,
                            runSpacing: 15,
                            children: days.map((day) {
                              bool isSelected = selectedDays.contains(day);
                              return GestureDetector(
                                onTap: () {
                                  toggleDay(day, !isSelected);
                                },
                                child: Container(
                                  margin: const EdgeInsets.fromLTRB(10, 0, 5, 0),
                                  width: 70,
                                  decoration: BoxDecoration(
                                    gradient: isSelected
                                        ? const LinearGradient(
                                      colors: [AppColors.borderGradient1, AppColors.borderGradient2],
                                    )
                                        : null,
                                    color: isSelected ? null : AppColors.gray,
                                    borderRadius: BorderRadius.circular(12),
                                    border: isSelected
                                        ? null
                                        : Border.all(
                                      color: AppColors.gray,
                                      width: 1,
                                    ),
                                  ),
                                  child: Container(
                                    margin: isSelected ? const EdgeInsets.all(2) : EdgeInsets.zero,
                                    padding: const EdgeInsets.symmetric(vertical: 8), //
                                    alignment: Alignment.center,
                                    decoration: BoxDecoration(
                                      color: isSelected ? AppColors.gray3 : AppColors.white,
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                    child: Text(
                                      day,
                                      style: const TextStyle(
                                        fontSize: AppSize.size_14,
                                        fontFamily: 'Satoshi',
                                        color: AppColors.darkBlack,
                                      ),
                                    ),
                                  ),
                                ),
                              );
                            }).toList(),
                          ),

                          const SizedBox(height: 16),

                          // Copy To All Text and Click Event
                          /*if (selectedDays.isNotEmpty)
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        icon: Icon(Icons.copy, color: Colors.green),
                        label: Text("Copy to all",
                          style: TextStyle(
                            fontSize: AppSize.size_14,
                            fontFamily: 'Satoshi',
                            color: AppColors.purple,
                          ),),
                        onPressed: () {
                          if (selectedDays.isNotEmpty) {
                            String firstDay = selectedDays.first;
                            DayTiming firstDayTiming = timings[firstDay]!;

                            // ✅ Deep copy of slots
                            for (var day in selectedDays) {
                              timings[day] = DayTiming(
                                timeSlots: firstDayTiming.timeSlots
                                    .map((slot) => {
                                  "open": slot["open"]!,
                                  "close": slot["close"]!,
                                })
                                    .toList(),
                              );
                            }

                            setState(() {});
                          }
                        },
                      ),
                    ),*/

                          Container(
                            margin: const EdgeInsets.fromLTRB(15, 10, 15, 0),
                            alignment: Alignment.centerLeft,
                            child: Text(
                              "Day Wise Timings",
                              style: TextStyle(
                                fontSize: AppSize.size_16,
                                fontFamily: 'Satoshi',
                                color: AppColors.black1,
                              ),
                            ),
                          ),

                           Visibility(
                             visible: selectedDays.isNotEmpty ? false : true,
                             child: Container(
                              margin: const EdgeInsets.fromLTRB(15, 5, 15, 0),
                              alignment: Alignment.centerLeft,
                              child: Text(
                                "Select the operating days above to start adding time slots",
                                style: TextStyle(
                                  fontSize: AppSize.size_14,
                                  fontFamily: 'Satoshi',
                                  color: AppColors.black1,
                                ),
                              ),
                             ),
                           ),

                          Column(
                            children: selectedDays.asMap().entries.map((entry) {
                              int index = entry.key;
                              String day = entry.value;

                              CommonUtilities.showLog("Select_Day : $day");

                              return Card(
                                color: AppColors.transparent,
                                margin: const EdgeInsets.symmetric(vertical: 0),
                                shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(0)
                                ),
                                elevation: 0,
                                child: Padding(
                                  padding: const EdgeInsets.all(0),
                                  child: Container(
                                    margin: selectedDays.length > 1 ? EdgeInsets.fromLTRB(15, 10, 15, 0) : EdgeInsets.fromLTRB(15, 10, 15, 10),
                                    child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          // Day Name
                                          Row(
                                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                            children: [
                                              // Show Day Name Text
                                              Container(
                                                child: Text("${dayMap[day]}",
                                                  style: TextStyle(
                                                    fontSize: AppSize.size_14,
                                                    fontFamily: 'Satoshi',
                                                    color: AppColors.darkBlack,
                                                  ),
                                                ),
                                              ),

                                              // Copy To All Text
                                              InkWell(
                                                onTap: hasAnyTimingSelected()
                                                    ? () => _copyTimingsToAllDays(day)
                                                    : null,
                                                child: Visibility(
                                                  visible: true,
                                                  child: Container(
                                                    padding: const EdgeInsets.fromLTRB(2, 2, 2, 4),
                                                    child: Row(
                                                      children: [
                                                        SizedBox(
                                                          width: 20,
                                                          height: 20,
                                                          child: Image.asset(
                                                            'assets/ic_copy.png',
                                                            color: hasAnyTimingSelected()
                                                                ? AppColors.purple
                                                                : AppColors.lightGray,
                                                          ),
                                                        ),
                                                        Container(
                                                          margin: const EdgeInsets.fromLTRB(5, 0, 0, 0),
                                                          child: Text(
                                                            "Copy to all",
                                                            style: TextStyle(
                                                              fontSize: AppSize.size_14,
                                                              fontFamily: 'Satoshi',
                                                              color: hasAnyTimingSelected()
                                                                  ? AppColors.purple
                                                                  : AppColors.lightGray,
                                                            ),
                                                          ),
                                                        ),
                                                      ],
                                                    ),
                                                  ),
                                                ),
                                              ),

                                            ],
                                          ),

                                          const SizedBox(height: 8),

                                          Column(
                                            children: List.generate(
                                              timings[day]!.timeSlots.length,
                                                  (index) {
                                                var slot = timings[day]!.timeSlots[index];
                                                return Row(
                                                  //crossAxisAlignment: CrossAxisAlignment.start,
                                                  children: [
                                                    // -------- Open Time ----------
                                                    Expanded(
                                                      child: Column(
                                                        crossAxisAlignment: CrossAxisAlignment.start,
                                                        children: [
                                                          RichText(
                                                            text: TextSpan(
                                                              children: [
                                                                TextSpan(
                                                                  text: "Open Time",
                                                                  style: const TextStyle(
                                                                    fontSize: AppSize.size_14,
                                                                    fontFamily: 'Satoshi',
                                                                    color: AppColors.darkBlack,
                                                                  ),
                                                                ),
                                                                TextSpan(
                                                                  text: "*",
                                                                  style: const TextStyle(
                                                                    fontSize: AppSize.size_14,
                                                                    fontFamily: 'Satoshi',
                                                                    color: AppColors.red,
                                                                  ),
                                                                ),
                                                              ],
                                                            ),
                                                          ),
                                                          const SizedBox(height: 6),
                                                          GestureDetector(
                                                            onTap: () async {
                                                              String? picked =
                                                              await _pickTime(context, slot["open"]);
                                                              if (picked != null) {
                                                                _updateSlotTime(day, index, 'open', picked);
                                                              }
                                                            },
                                                            child: Container(
                                                              margin: const EdgeInsets.only(bottom: 8),
                                                              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 12),
                                                              decoration: BoxDecoration(
                                                                color: AppColors.white,
                                                                borderRadius: BorderRadius.circular(8),
                                                                border: Border.all(
                                                                  color: AppColors.gray,
                                                                  width: 1,
                                                                ),
                                                              ),
                                                              child: Row(
                                                                mainAxisAlignment:
                                                                MainAxisAlignment.spaceBetween,
                                                                children: [
                                                                  Text(
                                                                    slot["open"]!.isEmpty ? 'Select time' : slot["open"]!,
                                                                    style: const TextStyle(
                                                                      fontSize: AppSize.size_14,
                                                                      fontFamily: 'Satoshi',
                                                                      color: AppColors.darkBlack,
                                                                    ),
                                                                  ),
                                                                  SizedBox(
                                                                    width: 16,
                                                                    height: 16,
                                                                    child: Image.asset(
                                                                      'assets/ic_drop_down.png',
                                                                    ),
                                                                  )
                                                                ],
                                                              ),
                                                            ),
                                                          ),
                                                        ],
                                                      ),
                                                    ),

                                                    const SizedBox(width: 8),

                                                    // -------- Close Time ----------
                                                    Expanded(
                                                      child: Column(
                                                        crossAxisAlignment: CrossAxisAlignment.start,
                                                        children: [
                                                          RichText(
                                                            text: TextSpan(
                                                              children: [
                                                                TextSpan(
                                                                  text: "Close Time",
                                                                  style: const TextStyle(
                                                                    fontSize: AppSize.size_14,
                                                                    fontFamily: 'Satoshi',
                                                                    color: AppColors.darkBlack,
                                                                  ),
                                                                ),
                                                                TextSpan(
                                                                  text: "*",
                                                                  style: const TextStyle(
                                                                    fontSize: AppSize.size_14,
                                                                    fontFamily: 'Satoshi',
                                                                    color: AppColors.red,
                                                                  ),
                                                                ),
                                                              ],
                                                            ),
                                                          ),

                                                          const SizedBox(height: 6),
                                                          GestureDetector(
                                                            onTap: () async {
                                                              String? picked =
                                                              await _pickTime(context, slot["close"]);
                                                              if (picked != null) {
                                                                _updateSlotTime(day, index, 'close', picked);
                                                              }
                                                            },
                                                            child: Container(
                                                              margin: const EdgeInsets.only(bottom: 8),
                                                              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 12),
                                                              decoration: BoxDecoration(
                                                                color: AppColors.white,
                                                                borderRadius: BorderRadius.circular(8),
                                                                border: Border.all(
                                                                  color: AppColors.gray,
                                                                  width: 1,
                                                                ),
                                                              ),
                                                              child: Row(
                                                                mainAxisAlignment:
                                                                MainAxisAlignment.spaceBetween,
                                                                children: [
                                                                  Text(
                                                                    slot["close"]!.isEmpty ? 'Select time' : slot["close"]!,
                                                                    style: const TextStyle(
                                                                      fontSize: AppSize.size_14,
                                                                      fontFamily: 'Satoshi',
                                                                      color: AppColors.darkBlack,
                                                                    ),
                                                                  ),
                                                                  SizedBox(
                                                                    width: 16,
                                                                    height: 16,
                                                                    child: Image.asset(
                                                                      'assets/ic_drop_down.png',
                                                                    ),
                                                                  )
                                                                ],
                                                              ),
                                                            ),
                                                          ),
                                                        ],
                                                      ),
                                                    ),

                                                    const SizedBox(width: 8),

                                                    // -------- Delete Icon ----------
                                                    InkWell(
                                                        onTap: () {

                                                          customAlertDialog(context, day, index, "Are you sure you want to delete this time slot?");

                                                        },
                                                        child: Align(
                                                          alignment: Alignment.centerRight,
                                                          child: Container(
                                                            margin: const EdgeInsets.only(top: 10),
                                                            alignment: Alignment.centerRight,
                                                            width: 24,
                                                            height: 24,
                                                            child: Image.asset('assets/ic_delete.png'),
                                                          ),
                                                        )
                                                    ),
                                                  ],
                                                );
                                              },
                                            ),
                                          ),

                                          // Add Slot Time Click Event.
                                          InkWell(
                                            onTap: ()
                                            {
                                              setState(() {
                                                timings[day]!.timeSlots.add({
                                                  "open": timings[day]!.timeSlots.isEmpty ? "09:00 AM" : "",
                                                  "close": timings[day]!.timeSlots.isEmpty ? "07:00 PM" : ""
                                                });
                                              });
                                            },
                                            child: Row(
                                              mainAxisAlignment: MainAxisAlignment.start,
                                              crossAxisAlignment: CrossAxisAlignment.center,
                                              children: [
                                                SizedBox(
                                                  width: 20,
                                                  height: 20,
                                                  child: Image.asset('assets/ic_plus.png'),
                                                ),
                                                Container(
                                                  margin: const EdgeInsets.fromLTRB(10, 2, 0, 0),
                                                  child: Text(
                                                    "Add time slot",
                                                    style: TextStyle(
                                                      fontSize: AppSize.size_14,
                                                      fontFamily: 'Satoshi',
                                                      color: AppColors.purple,
                                                    ),
                                                  ),
                                                )
                                              ],
                                            ),
                                          ),

                                          // Divider line only if NOT last item
                                          if (index != selectedDays.length - 1)
                                            getDividerLine(selectedDays.length.toString()),
                                        ]),
                                  ),
                                ),
                              );
                            }).toList(),
                          ),

                          const SizedBox(height: 20),

                        ],
                      ),
                    ),
                  ),

                  // Bottom Button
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
                                    child: getBackButton(context, "Back", "venueAvailability"))
                            ),


                            Expanded(
                              flex: 7,
                              child: InkWell(
                                  onTap: () {
                                    if (hasAnyTimingSelected()) {
                                      if (_validateTimings()) {
                                        _goNext(buildVenueTiming());
                                      }
                                    } else {
                                      CommonUtilities.createSnackBar(context, ConstantsMessages.selectDayTimeslot);
                                    }
                                  },
                                  child: hasAnyTimingSelected() ? getButtonBlack(context, "Next", "venueAvailability") :
                                  getButtonGray(context, "Next", "venueAvailability")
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
          ),
        ),
      ),
    );
  }

  //--------------------------------------------Start Venue Timing Upload----------------------------------------------------------------

  /*Future<void> ensureAnonymousLogin() async {
    if (FirebaseAuth.instance.currentUser == null) {
      await FirebaseAuth.instance.signInAnonymously();
    }
    print("✅ Firebase UID: ${FirebaseAuth.instance.currentUser!.uid}");
  }*/

  /*Future<void> saveVenueTimingToFirestore(
      Map<String, dynamic> venueTiming,
      ) async {

   // await AuthService().ensureAnonymousLogin();
    final uid = FirebaseAuth.instance.currentUser!.uid;

    await FirebaseFirestore.instance
        .collection("activ_user")
        .doc(uid)
        .set({
      "venue_timing": venueTiming, // ALAG FIELD
    }, SetOptions(merge: true));

    CommonUtilities.showLog("✅ venue_timing saved");
  }*/

  /*Future<void> saveVenueTimingToFirestore(
      String activityId,
      Map<String, dynamic> venueTiming,
      String userPhone
      ) async {

    final uid = FirebaseAuth.instance.currentUser!.uid;
    final docRef =
    FirebaseFirestore.instance.collection("activ_user").doc(uid);

    final snapshot = await docRef.get();

    if (!snapshot.exists) {
      CommonUtilities.showLog("❌ User document not found");
      return;
    }

    List activities =
    List.from(snapshot.data()?["activity_list"] ?? []);

    // 🔎 find activity by id
    final index =
    activities.indexWhere((a) => a["activity_id"] == activityId);

    if (index == -1) {
      CommonUtilities.showLog("❌ Activity not found");
      return;
    }

    // ✅ merge timing inside that activity
    activities[index]["venue_timing"] = venueTiming;
    activities[index]["updated_at"] = Timestamp.now();

    // 🔄 save back full array
    await docRef.set(
      {
        "activity_list": activities,
      },
      SetOptions(merge: true),
    );

    CommonUtilities.showLog("✅ venue_timing added inside activity");
  }
*/



  //--------------------------------------------End Venue Timing Upload----------------------------------------------------------------

  Map<String, List<Map<String, String>>> buildVenueTiming() {
    Map<String, List<Map<String, String>>> venueTiming = {};

    for (String day in days) {
      String apiKey = apiDayKey[day]!;

      if (selectedDays.contains(day) &&
          timings.containsKey(day) &&
          timings[day]!.timeSlots.isNotEmpty) {

        venueTiming[apiKey] = timings[day]!.timeSlots.map((slot) {
          return {
            "open": slot["open"] ?? "-",
            "close": slot["close"] ?? "-",
            "capacity": _slotCapacityController.text.trim(),
            "slotDurationMinutes": _slotDurationMinutes.toString(),
          };
        }).toList();

      } else {
        // ❌ day not select
        venueTiming[apiKey] = [
          {"open": "-", "close": "-"}
        ];
      }
    }

    return venueTiming;
  }



  Widget getStepBar(double progress)
  {
    return Container(
        margin: const EdgeInsets.fromLTRB(15, 0, 15, 0),
        child: getStepBarCount(progress, currentStep, totalSteps),
    );
  }

  Widget getText() {
    final bool hasCategory = widget.categoryTitle.isNotEmpty;
    return Container(
      margin: const EdgeInsets.only(top: 20, left: 15, right: 15, bottom: 0),
      alignment: Alignment.centerLeft,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Category name (e.g., "Badminton") or fallback title
          Text(
            hasCategory ? widget.categoryTitle : "Set the venue's availability",
            style: const TextStyle(
              fontSize: AppSize.size_25,
              fontFamily: 'Satoshi',
              fontWeight: FontWeight.w700,
              color: AppColors.darkBlack,
              height: 1.2,
            ),
            textAlign: TextAlign.left,
          ),
        ],
      ),
    );
  }

  Widget getSubText() {
    final bool hasCategory = widget.categoryTitle.isNotEmpty;
    return Container(
      margin: const EdgeInsets.fromLTRB(15, 10, 15, 10),
      child: Text(
        hasCategory
            ? "Tell customers, this activity's operational timings"
            : "Tell us when the members can reserve your venue",
        style: const TextStyle(
          fontSize: AppSize.size_16,
          fontFamily: 'Satoshi',
          color: AppColors.black1,
          height: 1.4,
        ),
        textAlign: TextAlign.left,
      ),
    );
  }

  Widget getSkipNote() {
    return Container(
      margin: const EdgeInsets.fromLTRB(15, 16, 15, 0),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: const Color(0xFFF3EEFF),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: const Color(0xFFD4B8FF), width: 1),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            "Note: Great job! The information you've provided so far is enough for the approval process. Setting up operational timings is optional, you can easily add or update them later once your venue goes live.",
            style: TextStyle(
              fontSize: AppSize.size_13,
              fontFamily: 'Satoshi',
              color: AppColors.black1,
              height: 1.5,
            ),
          ),
          const SizedBox(height: 8),
          InkWell(
            onTap: () => _goNext(null),
            child: const Text(
              "Skip for now →",
              style: TextStyle(
                fontSize: AppSize.size_13,
                fontFamily: 'Satoshi',
                color: Color(0xFF7C3AED),
                height: 1,
              ),
            ),
          ),
        ],
      ),
    );
  }

  // Called after each category's timing is confirmed (or skipped).
  // currentCategoryTiming = null means the user skipped this category.
  void _goNext(Map<String, dynamic>? currentCategoryTiming) {
    final newAccumulated = List<Map<String, dynamic>>.from(widget.accumulatedTimings);
    newAccumulated.removeWhere((entry) => entry['id'] == widget.categoryId);
    newAccumulated.add({
      'id': widget.categoryId,
      'title': widget.categoryTitle,
      'timing': currentCategoryTiming ?? <String, dynamic>{},
    });

    if (widget.remainingCategories.isNotEmpty) {
      // More categories — start the cycle again with next category
      final next = widget.remainingCategories.first;
      final rest = widget.remainingCategories.sublist(1);
      CommonUtilities.NavigateWithPush(context, VenuePhotoUploadScreen(
        currentCategory: next,
        remainingCategories: rest,
        categoryIndex: widget.categoryIndex + 1,
        totalCategories: widget.totalCategories,
        accumulatedTimings: newAccumulated,
      ));
    } else {
      // Last (or only) category — call API once with all combined data
      _callApiAndFinish(newAccumulated);
    }
  }

  Future<void> _callApiAndFinish(List<Map<String, dynamic>> accumulated) async {
    // Nothing filled in for any category — skip API call
    if (accumulated.every((entry) => (entry['timing'] as Map).isEmpty)) {
      _navigateToReview(accumulated);
      return;
    }

    // Build API payload keyed by categoryId: { catId: timing, ... }
    final Map<String, dynamic> apiMap = {
      for (final e in accumulated)
        if ((e['timing'] as Map).isNotEmpty)
          e['id']?.toString() ?? '': e['timing'],
    };

    try {
      final jwtToken = checkString(await SharedPreference.readStr("jwt_token"));

      CommonUtilities.showLog("FINAL VENUE TIMING => ${jsonEncode({"venue_timing": apiMap})}");

      final response = await http.patch(
        Uri.parse("$VENUE_AVAILABILITY_URL/${widget.activityId}/availability"),
        headers: {
          'accept': '*/*',
          'Content-Type': 'application/json',
          'Authorization': 'Bearer $jwtToken',
        },
        body: jsonEncode({"venue_timing": apiMap}),
      );

      if (!mounted) return;
      CommonUtilities.showLog("Venue availability status: ${response.statusCode}");
      CommonUtilities.showLog("Venue availability response: ${response.body}");

      if (response.statusCode == 200 || response.statusCode == 201) {
        CommonUtilities.showLog("✅ Venue timing upload complete");
        _navigateToReview(accumulated);
      } else {
        final body = jsonDecode(response.body);
        final msg = body['message'] ?? 'Failed to save timing. Please try again.';
        CommonUtilities.createSnackBar(context, msg);
      }
    } catch (e) {
      if (!mounted) return;
      CommonUtilities.showLog("❌ Venue timing error: $e");
      CommonUtilities.createSnackBar(context, 'Network error. Please check your connection.');
    }
  }

  // Pass per-category list to review screen for display.
  void _navigateToReview(List<Map<String, dynamic>> accumulated) {
    SharedPreference.addStringToSF('activity_review_timings', jsonEncode(accumulated));
    CommonUtilities.NavigateWithPush(context, ActivityReviewScreen(
      activityId: widget.activityId,
      categoryTimings: accumulated,
    ));
  }

  Future<void> _copyTimingsToAllDays(String sourceDay) async {
    if (selectedDays.isEmpty) return;
    final confirmed = await confirmCopyTimingsToAllDays(context);
    if (!mounted || !confirmed || selectedDays.isEmpty) return;
    final source = timings[sourceDay]!;
    if (source.timeSlots.isEmpty) return;
    setState(() {
      for (final day in selectedDays) {
        if (day == sourceDay) continue;
        timings[day] = DayTiming(
          timeSlots: source.timeSlots
              .map((slot) => Map<String, String>.from(slot))
              .toList(),
        );
      }
    });
  }

  bool hasAnyTimingSelected() {
    for (var entry in timings.entries) {
      if (entry.value.timeSlots.isNotEmpty) {
        return true; // at least one slot found
      }
    }
    return false;
  }

  Widget getDividerLine(String length)
  {
    return Container(
      margin: int.parse(length) > 1 ? const EdgeInsets.fromLTRB(0, 15, 0, 0) : const EdgeInsets.fromLTRB(0, 0, 0, 0),
      color: AppColors.gray,
      height: 1,
    );
  }

  void customAlertDialog(BuildContext context,String day, int index, String description)
  {
    showDialog(
      context: context,
      builder: (BuildContext context) {
        return Material(
          type: MaterialType.transparency,
          child: Container(
            alignment: Alignment.center,
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.only(top: 20),
              margin: const EdgeInsets.only(
                  top: 45,left: 40,right: 40
              ),
              decoration: BoxDecoration(
                shape: BoxShape.rectangle,
                color: Colors.white,
                borderRadius: BorderRadius.circular(20),

              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[

                  Text(
                      '⚠ Alert!',
                    style: TextStyle(
                        fontSize: AppSize.size_16,
                        fontFamily: 'Satoshi',
                        color: AppColors.darkBlack,
                        textBaseline: null),),

                  const SizedBox(height: 15,),

                  Container(
                    margin: const EdgeInsets.fromLTRB(8, 0, 8, 0),
                    child: Text(description,
                      style: TextStyle(
                          fontSize: AppSize.size_14,
                          fontFamily: 'Satoshi',
                          color: AppColors.darkBlack,
                          height: 1.5), textAlign: TextAlign.center,),
                  ),

                  const SizedBox(height: 15,),

                  // Divider Line
                  Container(
                      margin: const EdgeInsets.fromLTRB(0, 0, 0, 0),
                      child: Divider(
                        color: AppColors.gray1,
                        height: 1,
                      )
                  ),

                  const SizedBox(height: 0,),

                  IntrinsicHeight(
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                      children: [
                        Expanded(
                          child: InkWell(
                            onTap: ()
                            {
                              Navigator.pop(context);
                            },
                            child: Container(
                              padding: const EdgeInsets.fromLTRB(30, 13, 30, 13),
                              alignment: Alignment.center,
                              child: Text(
                                'No',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  fontSize: AppSize.size_14,
                                  fontFamily: 'Satoshi',
                                  color: AppColors.darkBlack,),
                              ),
                            ),
                          ),
                        ),

                        VerticalDivider(
                          color: AppColors.gray1,
                          thickness: .5,
                        ),

                        Expanded(
                          child: InkWell(
                            onTap: ()
                            {
                              Navigator.pop(context);

                              setState(() {
                                if (timings.containsKey(day) &&
                                    timings[day]!.timeSlots.length > index) {
                                  timings[day]!.timeSlots.removeAt(index);
                                }
                              });
                            },
                            child: Container(
                              padding: const EdgeInsets.fromLTRB(30, 13, 30, 13),
                              alignment: Alignment.center,
                              child: Text(
                                'Yes',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  fontSize: AppSize.size_14,
                                  fontFamily: 'Satoshi',
                                  color: AppColors.darkBlack,),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),


                  const SizedBox(height: 0,),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
