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
      estimatedTdsPaise: Math.round(entitlementPaise * 0.001),
      });
    },
  );

  it('labels a legacy current-rate calculation as unverified', () => {
    expect(computeBookingCommission(1000, 5)).toMatchObject({
      partnerEntitlement: 941,
      financialAmountsVerified: false,
    });
  });

  it('uses schema-version 3 GST and entitlement fields at the snapshot root', () => {
    expect(computeBookingCommission(1341.6, 15, {
      schemaVersion: 3,
      financial: {
        partnerNetBasePaise: 120000,
        partnerCommission: { amountPaise: 18000, rateBps: 1500 },
        partnerEntitlementPaise: 98760,
      },
      gst: { partnerCommission: { totalPaise: 3240 } },
    })).toMatchObject({
      commissionPercent: 15,
      grossPlatformFee: 180,
      gstOnCommission: 32.4,
      partnerEntitlement: 987.6,
      financialAmountsVerified: true,
    });
  });

  it('returns non-persistent estimated TDS from the frozen entitlement', () => {
    expect(computeBookingCommission(1341.6, 15, {
      schemaVersion: 3,
      financial: {
        partnerNetBasePaise: 120000,
        partnerCommission: { amountPaise: 18000, rateBps: 1500 },
        partnerEntitlementPaise: 98760,
      },
      gst: { partnerCommission: { totalPaise: 3240 } },
    })).toMatchObject({
      estimatedTdsRateBps: 10,
      estimatedTdsPaise: 99,
      estimatedNetPayoutPaise: 98661,
    });
  });

  it('does not default missing schema-version 3 GST to zero', () => {
    expect(computeBookingCommission(1341.6, 15, {
      schemaVersion: 3,
      financial: {
        partnerNetBasePaise: 120000,
        partnerCommission: { amountPaise: 18000, rateBps: 1500 },
        partnerEntitlementPaise: 98760,
      },
    })).toMatchObject({
      gstOnCommission: null,
      partnerEntitlement: 987.6,
      financialAmountsVerified: false,
    });
  });

  it('does not invent a commission rate when historical evidence is missing', () => {
    expect(computeBookingCommission(1000, null)).toMatchObject({
      commissionPercent: null,
      grossPlatformFee: null,
      partnerEntitlement: null,
      financialAmountsVerified: false,
      financialAmountsAvailable: false,
    });
  });

  it('preserves an explicit zero commission rate', () => {
    expect(computeBookingCommission(1000, 0)).toMatchObject({
      commissionPercent: 0,
      grossPlatformFee: 0,
      partnerEntitlement: 1000,
      financialAmountsVerified: false,
    });
  });
});
