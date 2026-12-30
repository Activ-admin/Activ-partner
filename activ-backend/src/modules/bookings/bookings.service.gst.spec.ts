import { BookingsService } from "./bookings.service";

describe("normalized booking GST entitlement mapping", () => {
  it("uses the frozen schema-version 3 entitlement including commission GST", () => {
    const service = new BookingsService({} as any, {} as any);
    const record = {
      id: "booking-id",
      user_id: "user-id",
      booking_reference: "ACT-GST-001",
      status: "CONFIRMED",
      total_paise: 134160n,
      subtotal_paise: 120000n,
      discount_paise: 0n,
      created_at: new Date("2026-12-30T00:00:00Z"),
      updated_at: new Date("2026-12-30T00:00:00Z"),
      participant_count: 1,
      resource_quantity: 1,
      duration_minutes: 60,
      users: { id: "user-id", name: "Customer" },
      payments: [{ status: "CAPTURED" }],
      booking_allocations: [],
      financial_snapshot: {
        schemaVersion: 3,
        financial: {
          partnerNetBasePaise: 120000,
          partnerCommission: { amountPaise: 18000, rateBps: 1500 },
          partnerEntitlementPaise: 98760,
        },
        gst: { partnerCommission: { totalPaise: 3240 } },
      },
      slots: {
        starts_at: new Date("2027-01-01T10:00:00Z"),
        ends_at: new Date("2027-01-01T11:00:00Z"),
        facilities: {
          venue_id: "venue-id",
          venues: {
            id: "venue-id",
            name: "GST Venue",
            commission_percent: 15,
            partners: { legal_name: "Partner" },
          },
          activities: { name: "Badminton" },
          partner_venue_services: [],
        },
      },
    };

    const mapped = (service as any).mapNormalizedBooking(record);

    expect(mapped.partnerCommissionAmount).toBe(180);
    expect(mapped.partnerCommissionGst).toBe(32.4);
    expect(mapped.partnerEntitlement).toBe(987.6);
  });

  it("preserves an authoritative schema-version 2 entitlement without adding GST", () => {
    const service = new BookingsService({} as any, {} as any);
    const record = {
      id: "booking-id",
      user_id: "user-id",
      booking_reference: "ACT-LEGACY-001",
      status: "CONFIRMED",
      total_paise: 132000n,
      subtotal_paise: 120000n,
      discount_paise: 0n,
      created_at: new Date("2026-12-30T00:00:00Z"),
      updated_at: new Date("2026-12-30T00:00:00Z"),
      users: { id: "user-id", name: "Customer" },
      payments: [],
      booking_allocations: [],
      financial_snapshot: {
        schemaVersion: 2,
        financial: {
          partnerNetBasePaise: 120000,
          partnerCommission: { amountPaise: 18000, rateBps: 1500 },
          partnerEntitlementPaise: 102000,
        },
      },
      slots: {
        starts_at: new Date("2027-01-01T10:00:00Z"),
        ends_at: new Date("2027-01-01T11:00:00Z"),
        facilities: {
          venue_id: "venue-id",
          venues: {
            id: "venue-id",
            name: "Legacy Venue",
            commission_percent: 15,
            partners: { legal_name: "Partner" },
          },
          activities: { name: "Badminton" },
          partner_venue_services: [],
        },
      },
    };

    expect((service as any).mapNormalizedBooking(record).partnerEntitlement).toBe(1020);
  });
});
