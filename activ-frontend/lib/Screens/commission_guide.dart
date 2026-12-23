import 'package:flutter/material.dart';

const commissionNote =
    'Rates can vary by activity. Your approval email will list each activity’s rate. GST applies separately to the commission.';

void showCommissionGuide(BuildContext context) {
  const bold = TextStyle(fontWeight: FontWeight.w700);
  Widget line(String label, String amount, {bool total = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(children: [
          Expanded(child: Text(label, style: total ? bold : null)),
          const SizedBox(width: 8),
          Text(amount, style: bold),
        ]),
      );

  showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      backgroundColor: Colors.white,
      title: const Text('Commission Structure',
          style: TextStyle(fontSize: 19, fontWeight: FontWeight.bold)),
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
                'Each activity has one commission rate. If no activity rate is set, the venue rate applies, followed by the platform default.'),
            const SizedBox(height: 16),
            const Text('Example: a cricket slot at 10%', style: bold),
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                  color: const Color(0xfff5f8e8),
                  borderRadius: BorderRadius.circular(12)),
              child: Column(children: [
                line('Slot price', '₹1,000'),
                line('ACTIV commission (10%)', '−₹100'),
                line('GST (18% of ₹100)', '−₹18'),
                const Divider(),
                line('You receive', '₹882', total: true),
              ]),
            ),
            const SizedBox(height: 10),
            const Text(
                'This example assumes no discounts, refunds or tax withholding. Your final payout may differ.'),
            const SizedBox(height: 16),
            const Text('What affects your payout?', style: bold),
            const SizedBox(height: 6),
            const Text(
                'GST is calculated on ACTIV’s commission. At 0% commission, both deductions are zero. The customer’s service fee is separate.'),
            const SizedBox(height: 10),
            const Text(
                'The rate is locked when the booking is confirmed. Later rate changes apply only to new bookings.'),
          ],
        ),
      ),
      actions: [
        TextButton(
            onPressed: () => Navigator.pop(context), child: const Text('Close'))
      ],
    ),
  );
}
