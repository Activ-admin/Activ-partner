import { computeBookingCommission } from './booking-commission';

describe('computeBookingCommission snapshot authority', () => {
  it.each([
    ['platform-funded', 10_000, 500, 9_500],
    ['partner-funded', 9_000, 450, 8_550],
    ['shared-funded', 9_600, 480, 9_120],
  ] as const)(
    'uses the frozen partner base for %s discounts',
    (_label, partnerNetBasePaise, commissionPaise, entitlementPaise) => {
      expect(computeBookingCommission(999, 99, {
        financial: {
          slotAmountPaise: 10_000,
          partnerNetBasePaise,
          partnerCommission: { amountPaise: commissionPaise, rateBps: 500 },
          customerPlatformFee: { amountPaise: 9_999, rateBps: 9_999 },
        },
      })).toMatchObject({
        grossPlatformFee: commissionPaise / 100,
        partnerEntitlement: entitlementPaise / 100,
        gstOnCommission: 0,
        financialAmountsVerified: true,
      });
    },
  );

  it('labels a legacy current-rate calculation as unverified', () => {
    expect(computeBookingCommission(1000, 5)).toMatchObject({
      partnerEntitlement: 941,
      financialAmountsVerified: false,
    });
  });
});
