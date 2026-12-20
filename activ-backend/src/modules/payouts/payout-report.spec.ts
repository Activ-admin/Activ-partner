import { computeBreakdown, payoutCsv } from "./payout-report";

describe("shared payout financial breakdown", () => {
  const snapshot = (rateBps: number, amountPaise: number, netPaise: number) => ({
    financial: {
      partnerNetBasePaise: netPaise,
      partnerCommission: { rateBps, amountPaise },
    },
  });

  it.each([
    [0, 0, 1000],
    [5, 50, 950],
    [10, 100, 900],
    [20, 200, 800],
  ])("uses frozen ₹1,000 snapshot at %s%% without recalculation", (rate, commission, entitlement) => {
    expect(computeBreakdown(1000, 99, snapshot(rate * 100, commission * 100, 100000))).toMatchObject({
      commissionPercent: rate,
      activCommission: commission,
      gstOnCommission: 0,
      netReceived: entitlement,
      financialAmountsVerified: true,
      financialAmountsAvailable: true,
    });
  });

  it("supports an explicit 0% legacy estimate", () => {
    expect(computeBreakdown(1000, 0)).toMatchObject({
      commissionPercent: 0,
      activCommission: 0,
      gstOnCommission: 0,
      netReceived: 1000,
      financialAmountsVerified: false,
      financialAmountsAvailable: true,
    });
  });

  it.each([null, undefined])("does not invent a commission for missing rate %s", (rate) => {
    expect(computeBreakdown(1000, rate)).toEqual({
      commissionPercent: null,
      activCommission: null,
      gstOnCommission: null,
      netReceived: null,
      financialAmountsVerified: false,
      financialAmountsAvailable: false,
    });
  });

  it("does not let a current venue rate change frozen historical amounts", () => {
    const frozen = snapshot(2000, 20000, 100000);
    expect(computeBreakdown(1000, 0, frozen).netReceived).toBe(800);
  });

  it("marks incomplete historical spreadsheet totals unavailable", () => {
    const csv = payoutCsv(
      {} as any,
      [{
        id: "payout-1",
        source: "booking",
        status: "success",
        amount: 1000,
        payoutDate: new Date("2026-12-19T00:00:00Z"),
        expectedSettlementDate: new Date("2026-12-19T00:00:00Z"),
        reference: "PAYOUT-1",
        bankName: "Bank",
        accountLast4: "1234",
      }] as any,
      [{
        id: "payout-1",
        venue: "VENUE-1",
        venue_name: "Venue",
        gst_number: null,
        booking_reference: "BOOKING-1",
        created_at: new Date("2026-12-19T00:00:00Z"),
        total_paise: 100000n,
        financial_snapshot: null,
        commission_percent: null,
        allocated: null,
        refunded: null,
        customer: "Customer",
        activity: "Activity",
        transaction_id: "TX-1",
      }],
      {},
    ).toString();

    expect(csv).toContain('"ACTIV Commission","GST on Commission","Net Before Refund"');
    expect(csv).toContain('1000.00,"Unavailable","Unavailable","Unavailable"');
    expect(csv).toContain('"Net Payable","Unavailable"');
  });
});
