import 'package:activ_app/Screens/LoginScreen.dart';
import 'onboarding_widgets.dart';
import 'package:activ_app/Screens/StringExtensions.dart';
import 'package:activ_app/Style/app_colors.dart';
import 'package:flutter/material.dart';
import '../Style/app_size.dart';
import '../Utills/common_utilities.dart';
import 'CommonCode.dart';

class GetStartedScreen extends StatefulWidget {
  const GetStartedScreen({super.key});

  @override
  State<GetStartedScreen> createState() => _GetStartedScreenState();
}

class _GetStartedScreenState extends State<GetStartedScreen> {
  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: context.getYellowGradient,
      child: SafeArea(
        child: Scaffold(
          backgroundColor: Colors.transparent,
          body: Column(
            children: [
              const OnboardingHeader(),
              Expanded(
                child: LayoutBuilder(
                  builder: (context, constraints) => SingleChildScrollView(
                    padding: const EdgeInsets.symmetric(horizontal: 15),
                    child: ConstrainedBox(
                      constraints:
                          BoxConstraints(minHeight: constraints.maxHeight),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const SizedBox(height: 8),
                          const Text(
                            "📌 Let’s get your venue ACTIVated!",
                            style: TextStyle(
                                fontSize: AppSize.size_18,
                                fontFamily: 'Satoshi',
                                color: AppColors.darkBlack,
                                height: 1.2),
                          ),
                          const Padding(
                            padding: EdgeInsets.symmetric(vertical: 15),
                            child: Text(
                              "Hundreds of fitness & wellness spaces going online with us. "
                              "Set up in minutes and get discovered.",
                              style: TextStyle(
                                  fontSize: AppSize.size_16,
                                  fontFamily: 'Satoshi',
                                  color: AppColors.darkBlack,
                                  height: 1.2),
                            ),
                          ),
                          buildFeature('assets/ic_ownership.png',
                              "Add your ownership details and how members can reach you"),
                          getDividerLine(),
                          buildFeature('assets/ic_photo.png',
                              "Showcase your venue with photos, amenities and highlights"),
                          getDividerLine(),
                          buildFeature('assets/ic_hour.png',
                              "Set your operating hours and available booking slots"),
                          getDividerLine(),
                          buildFeature('assets/ic_uploading.png',
                              "Quickly verify your identity by uploading proofs"),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 10),
              bottomBarShadow(),
              InkWell(
                onTap: () =>
                    CommonUtilities.NavigateWithPush(context, LoginScreen()),
                child: getButtonBlack(context, "Get Started", "getStarted"),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget getDividerLine() {
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 10, 0, 10),
      color: AppColors.gray,
      height: 1,
    );
  }

  // Feature Row
  Widget buildFeature(String icon, String text) {
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 10, 0, 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        mainAxisAlignment: MainAxisAlignment.start,
        children: [
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                  fontSize: AppSize.size_16,
                  fontFamily: 'Satoshi',
                  color: AppColors.darkBlack,
                  height: 1.4),
            ),
          ),
          Container(
            alignment: Alignment.topRight,
            width: 60,
            height: 60,
            child: Image.asset(icon),
          )
        ],
      ),
    );
  }
}
