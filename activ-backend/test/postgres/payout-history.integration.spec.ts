import { PrismaPg } from '@prisma/adapter-pg';
import { randomUUID } from 'crypto';
import { PrismaClient } from '../../src/generated/prisma/client';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';
import { PayoutQueryDto } from '../../src/modules/payouts/dto/payout-query.dto';

describe('payout history PostgreSQL deduplication', () => {
  let db: PrismaClient;

  beforeAll(async () => {
    const url = new URL(process.env.ACTIV_PG_TEST_URL || '');
    if (url.hostname !== '127.0.0.1' ||
      url.pathname !== `/${process.env.ACTIV_PG_EXPECTED_DATABASE ?? "activ_integration_test"}` ||
      url.username !== 'activ_integration' ||
      !process.env.ACTIV_PG_TEST_MARKER) {
      throw new Error('Isolated database required');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    const guard = await db.$queryRaw<Array<{ marker: string }>>`
      SELECT marker FROM activ_integration_guard`;
    expect(guard[0]?.marker).toBe(process.env.ACTIV_PG_TEST_MARKER);
  });

  afterAll(async () => db?.$disconnect());

  it('returns one ₹2,100 held batch instead of five duplicate pending bookings', async () => {
    const partnerId = randomUUID();
    const venueId = randomUUID();
    const bankId = randomUUID();
    const activityId = randomUUID();
    const facilityId = randomUUID();
    const userId = randomUUID();
    const batchId = randomUUID();

    await db.$executeRaw`INSERT INTO partners (id, legal_name, status, updated_at)
      VALUES (${partnerId}::uuid, 'Payout History Partner', 'ACTIVE', now())`;
    await db.$executeRaw`INSERT INTO venues
      (id, partner_id, name, city_code, latitude, longitude, status, policy_version)
      VALUES (${venueId}::uuid, ${partnerId}::uuid, 'Payout History Venue',
        'test-city', 1, 1, 'PUBLISHED', 'test')`;
    await db.$executeRaw`INSERT INTO partner_bank_accounts
      (id, partner_id, account_holder_name, bank_name, account_number,
       account_number_last4, ifsc_code, status, is_primary, version, updated_at)
      VALUES (${bankId}::uuid, ${partnerId}::uuid, 'Test Holder', 'Test Bank',
        '0000000001', '0001', 'TEST0000001', 'APPROVED', true, 1, now())`;
    await db.$executeRaw`INSERT INTO activities (id, sport_code, name, status)
      VALUES (${activityId}::uuid, ${`payout-${activityId}`}, 'Payout Test', 'PUBLISHED')`;
    await db.$executeRaw`INSERT INTO facilities
      (id, venue_id, activity_id, name, capacity)
      VALUES (${facilityId}::uuid, ${venueId}::uuid, ${activityId}::uuid, 'Court', 10)`;
    await db.$executeRaw`INSERT INTO users (id, phone_e164, name, updated_at)
      VALUES (${userId}::uuid, ${`+91${userId.replace(/\D/g, '').slice(0, 10).padEnd(10, '1')}`},
        'Payout Test User', now())`;
    await db.$executeRaw`INSERT INTO settlement_batches
      (id, idempotency_key, partner_id, bank_account_id, bank_account_version,
       currency, cycle_date, provider, status, amount_paise, eligibility_at, hold_reason)
      VALUES (${batchId}::uuid, ${`payout-history:${batchId}`}, ${partnerId}::uuid,
        ${bankId}::uuid, 1, 'INR', current_date, 'DISABLED', 'HELD', 210000,
        now(), 'SETTLEMENT_PROVIDER_DISABLED')`;

    for (let index = 0; index < 5; index += 1) {
      const slotId = randomUUID();
      const bookingId = randomUUID();
      const journalId = randomUUID();
      const startsAt = new Date(Date.now() + index * 3_600_000);
      await db.$executeRaw`INSERT INTO slots
        (id, facility_id, starts_at, ends_at, capacity, booked_quantity, status, price_paise)
        VALUES (${slotId}::uuid, ${facilityId}::uuid, ${startsAt},
          ${new Date(startsAt.getTime() + 3_600_000)}, 10, 1, 'AVAILABLE', 42000)`;
      await db.$executeRaw`INSERT INTO bookings
        (id, booking_reference, public_code, user_id, slot_id, status, policy_version,
         subtotal_paise, discount_paise, total_paise, starts_at, updated_at)
        VALUES (${bookingId}::uuid, ${`PH-${index}-${bookingId.slice(0, 8)}`},
          ${`PH-PUBLIC-${bookingId}`}, ${userId}::uuid, ${slotId}::uuid, 'CONFIRMED',
          'v2', 42000, 0, 42000, ${startsAt}, now())`;
      await db.$executeRaw`INSERT INTO financial_journal_entries
        (id, source_event_key, event_type, booking_id, venue_id, partner_id,
         currency, occurred_at, discount_funding, tax_treatment, payout_eligible,
         policy_snapshot)
        VALUES (${journalId}::uuid, ${`payout-history:${journalId}`}, 'PAYMENT_CAPTURED',
          ${bookingId}::uuid, ${venueId}::uuid, ${partnerId}::uuid, 'INR', now(),
          'NONE', 'NOT_APPLICABLE', true, '{}'::jsonb)`;
      await db.$executeRaw`INSERT INTO settlement_allocations
        (id, batch_id, journal_entry_id, booking_id, venue_id, amount_paise)
        VALUES (${randomUUID()}::uuid, ${batchId}::uuid, ${journalId}::uuid,
          ${bookingId}::uuid, ${venueId}::uuid, 42000)`;
    }

    const result = await new PayoutsService(db as any).history(partnerId, {
      page: 1,
      limit: 20,
    } as PayoutQueryDto);
    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: batchId,
      source: 'automated',
      amount: 2100,
      settlementAmount: 2100,
      creditedAmount: 0,
      rawStatus: 'HELD',
      holdReason: 'SETTLEMENT_PROVIDER_DISABLED',
      allocatedBookingCount: 5,
    });
  });
});
