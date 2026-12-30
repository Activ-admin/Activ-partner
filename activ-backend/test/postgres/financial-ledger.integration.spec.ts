import { Client } from "pg";
import { randomUUID } from "crypto";

describe("financial ledger PostgreSQL invariants", () => {
  let db: Client;
  let partnerId: string;
  let venueId: string;
  let bankId: string;

  beforeAll(async () => {
    const url = new URL(process.env.ACTIV_PG_TEST_URL || "");
    if (
      url.hostname !== "127.0.0.1" ||
      url.pathname !== `/${process.env.ACTIV_PG_EXPECTED_DATABASE ?? "activ_integration_test"}` ||
      url.username !== "activ_integration" ||
      !process.env.ACTIV_PG_TEST_MARKER
    ) {
      throw new Error("Isolated test database required");
    }
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    expect(
      (await db.query("SELECT marker FROM activ_integration_guard")).rows[0]
        .marker,
    ).toBe(process.env.ACTIV_PG_TEST_MARKER);
    partnerId = randomUUID();
    venueId = randomUUID();
    bankId = randomUUID();
    await db.query(
      `INSERT INTO partners (id, legal_name, status, updated_at)
      VALUES ($1, 'Ledger Test Partner', 'ACTIVE', now())`,
      [partnerId],
    );
    await db.query(
      `INSERT INTO partner_business_profiles
      (id, partner_id, business_name, kyc_status, updated_at)
      VALUES ($1, $2, 'Ledger Test Partner', 'APPROVED', now())`,
      [randomUUID(), partnerId],
    );
    await db.query(
      `INSERT INTO venues
      (id, partner_id, name, city_code, latitude, longitude, status, policy_version)
      VALUES ($1, $2, 'Ledger Venue', 'test-city', 1, 1, 'PUBLISHED', 'test')`,
      [venueId, partnerId],
    );
    await db.query(
      `INSERT INTO partner_bank_accounts
      (id, partner_id, account_holder_name, bank_name, account_number, account_number_last4, ifsc_code,
       status, is_primary, reviewed_at, updated_at)
      VALUES ($1, $2, 'Test Holder', 'Test Bank', '0000000001', '0001', 'TEST0000001',
       'APPROVED', true, now(), now())`,
      [bankId, partnerId],
    );
  });
  afterAll(async () => {
    await db?.end();
  });

  async function insertJournal(source: string) {
    const id = randomUUID();
    await db.query(
      `INSERT INTO financial_journal_entries
      (id, source_event_key, event_type, venue_id, partner_id, currency, occurred_at,
       discount_funding, tax_treatment, payout_eligible)
      VALUES ($1, $2, 'TEST', $3, $4, 'INR', now(), 'NONE', 'NOT_APPLICABLE', false)`,
      [id, source, venueId, partnerId],
    );
    return id;
  }

  it("accepts balanced integer-paise entries and rejects unbalanced entries", async () => {
    const balanced = await insertJournal(`balanced:${randomUUID()}`);
    await db.query("BEGIN");
    await db.query(
      `INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency) VALUES
      ($1, $2, 'CUSTOMER_COLLECTION', 12550, 'INR'),
      ($3, $2, 'PARTNER_GROSS', -12550, 'INR')`,
      [randomUUID(), balanced, randomUUID()],
    );
    await expect(db.query("COMMIT")).resolves.toBeTruthy();

    const unbalanced = await insertJournal(`unbalanced:${randomUUID()}`);
    await db.query("BEGIN");
    await db.query(
      `INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency)
      VALUES ($1, $2, 'CUSTOMER_COLLECTION', 1, 'INR')`,
      [randomUUID(), unbalanced],
    );
    await expect(db.query("COMMIT")).rejects.toMatchObject({ code: "P0001" });
  });

  it("makes source events idempotent and the journal immutable", async () => {
    const source = `immutable:${randomUUID()}`;
    const id = await insertJournal(source);
    await expect(insertJournal(source)).rejects.toMatchObject({
      code: "23505",
    });
    await expect(
      db.query(
        "UPDATE financial_journal_entries SET event_type = $1 WHERE id = $2",
        ["MUTATED", id],
      ),
    ).rejects.toMatchObject({ code: "P0001" });
    await expect(
      db.query("DELETE FROM financial_journal_entries WHERE id = $1", [id]),
    ).rejects.toMatchObject({ code: "P0001" });
  });

  it("claims recurring jobs once across concurrent workers and recovers stale leases", async () => {
    await db.query(`UPDATE financial_worker_jobs SET status = 'READY', next_run_at = now(),
      lease_expires_at = NULL, claim_token = NULL, claimed_by = NULL
      WHERE job_key = 'financial-ledger-posting'`);
    const second = new Client({
      connectionString: process.env.ACTIV_PG_TEST_URL,
    });
    await second.connect();
    const firstToken = randomUUID();
    const secondToken = randomUUID();
    const claim = `WITH candidate AS (
      SELECT job_key FROM financial_worker_jobs WHERE job_key = 'financial-ledger-posting'
        AND next_run_at <= now() AND (status IN ('READY','FAILED') OR lease_expires_at < now())
      FOR UPDATE SKIP LOCKED LIMIT 1)
      UPDATE financial_worker_jobs j SET status = 'PROCESSING',
        lease_expires_at = now() + interval '5 minutes', claim_token = $1, claimed_by = $2
      FROM candidate c WHERE j.job_key = c.job_key RETURNING j.job_key`;
    await db.query("BEGIN");
    const firstClaim = await db.query(claim, [firstToken, "worker-one"]);
    const secondClaimPromise = second.query(claim, [secondToken, "worker-two"]);
    await db.query("COMMIT");
    expect(firstClaim.rowCount).toBe(1);
    expect((await secondClaimPromise).rowCount).toBe(0);
    await db.query(`UPDATE financial_worker_jobs SET lease_expires_at = now() - interval '1 second'
      WHERE job_key = 'financial-ledger-posting'`);
    expect(
      (await second.query(claim, [secondToken, "worker-two"])).rowCount,
    ).toBe(1);
    const staleFinalize = await db.query(
      `UPDATE financial_worker_jobs
      SET status = 'READY', claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL
      WHERE job_key = 'financial-ledger-posting' AND claim_token = $1`,
      [firstToken],
    );
    expect(staleFinalize.rowCount).toBe(0);
    const ownerFinalize = await db.query(
      `UPDATE financial_worker_jobs
      SET status = 'READY', claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL
      WHERE job_key = 'financial-ledger-posting' AND claim_token = $1`,
      [secondToken],
    );
    expect(ownerFinalize.rowCount).toBe(1);
    await second.end();
  });

  it("prevents a stale financial-event worker from finalizing a reclaimed event", async () => {
    const eventId = randomUUID();
    const oldToken = randomUUID();
    const newToken = randomUUID();
    await db.query(
      `INSERT INTO financial_events
      (id, source_event_key, event_type, occurred_at, status, claim_token, lease_expires_at)
      VALUES ($1, $2, 'TEST', now(), 'PROCESSING', $3, now() - interval '1 second')`,
      [eventId, `lease:${eventId}`, oldToken],
    );
    await db.query(
      `UPDATE financial_events SET claim_token = $1,
      lease_expires_at = now() + interval '2 minutes', attempt_count = attempt_count + 1
      WHERE id = $2 AND lease_expires_at < now()`,
      [newToken, eventId],
    );
    expect(
      (
        await db.query(
          `UPDATE financial_events SET status = 'PROCESSED',
      claim_token = NULL, lease_expires_at = NULL WHERE id = $1 AND claim_token = $2`,
          [eventId, oldToken],
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await db.query(
          `UPDATE financial_events SET status = 'PROCESSED',
      claim_token = NULL, lease_expires_at = NULL WHERE id = $1 AND claim_token = $2`,
          [eventId, newToken],
        )
      ).rowCount,
    ).toBe(1);
  });

  it("centralizes active partner, business KYC, canonical bank and version eligibility", async () => {
    expect((await db.query(
      "SELECT partner_bank_payout_eligible($1, $2, 1) eligible",
      [partnerId, bankId],
    )).rows[0].eligible).toBe(true);
    await db.query("UPDATE partner_business_profiles SET kyc_status = 'PENDING' WHERE partner_id = $1", [partnerId]);
    expect((await db.query(
      "SELECT partner_bank_payout_eligible($1, $2, 1) eligible",
      [partnerId, bankId],
    )).rows[0].eligible).toBe(false);
    await db.query("UPDATE partner_business_profiles SET kyc_status = 'APPROVED' WHERE partner_id = $1", [partnerId]);
  });

  it("versions beneficiary changes and prevents duplicate allocations", async () => {
    const before = await db.query(
      "SELECT version FROM partner_bank_accounts WHERE id = $1",
      [bankId],
    );
    await db.query(
      `UPDATE partner_bank_accounts SET account_number = '0000000002',
        account_number_last4 = '0002', updated_at = now()
      WHERE id = $1`,
      [bankId],
    );
    const after = await db.query(
      `SELECT version, beneficiary_approved_at
      FROM partner_bank_accounts WHERE id = $1`,
      [bankId],
    );
    expect(after.rows[0].version).toBe(before.rows[0].version + 1);
    expect(after.rows[0].beneficiary_approved_at).toBeNull();

    await db.query(
      `UPDATE partner_bank_accounts SET account_number = NULL,
        account_number_ciphertext = 'v1:integration-only', updated_at = now()
      WHERE id = $1`,
      [bankId],
    );
    expect((await db.query(
      "SELECT version FROM partner_bank_accounts WHERE id = $1",
      [bankId],
    )).rows[0].version).toBe(after.rows[0].version);

    const entry = await insertJournal(`allocation:${randomUUID()}`);
    await db.query(
      `INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency) VALUES
      ($1, $2, 'PARTNER_ENTITLEMENT', -500, 'INR'),
      ($3, $2, 'PARTNER_GROSS', 500, 'INR')`,
      [randomUUID(), entry, randomUUID()],
    );
    const batch = randomUUID();
    await db.query(
      `INSERT INTO settlement_batches
      (id, idempotency_key, partner_id, bank_account_id, bank_account_version,
       currency, cycle_date, provider, status, amount_paise, eligibility_at)
      VALUES ($1, $2, $3, $4, $5, 'INR', current_date, 'DISABLED', 'HELD', 500, now())`,
      [
        batch,
        `batch:${randomUUID()}`,
        partnerId,
        bankId,
        after.rows[0].version,
      ],
    );
    const allocationId = randomUUID();
    await db.query(
      `INSERT INTO settlement_allocations
      (id, batch_id, journal_entry_id, venue_id, amount_paise)
      VALUES ($1, $2, $3, $4, 500)`,
      [allocationId, batch, entry, venueId],
    );
    await expect(
      db.query(
        `INSERT INTO settlement_allocations
      (id, batch_id, journal_entry_id, venue_id, amount_paise)
      VALUES ($1, $2, $3, $4, 500)`,
        [randomUUID(), batch, entry, venueId],
      ),
    ).rejects.toMatchObject({ code: "23505" });

    await db.query(
      "UPDATE settlement_allocations SET recovered_at = now(), recovery_reason = 'PROVIDER_REJECTED' WHERE id = $1",
      [allocationId],
    );
    await expect(db.query(
      `INSERT INTO settlement_allocations
      (id, batch_id, journal_entry_id, venue_id, amount_paise)
      VALUES ($1, $2, $3, $4, 500)`,
      [randomUUID(), batch, entry, venueId],
    )).resolves.toBeTruthy();
  });

  it("isolates RazorpayX beneficiary identifiers by test/live mode", async () => {
    const testBank = randomUUID();
    const liveBank = randomUUID();
    const fundAccountId = `fa_isolated_${randomUUID()}`;
    await db.query(
      `INSERT INTO partner_bank_accounts
      (id, partner_id, account_holder_name, bank_name, account_number, account_number_last4, ifsc_code,
       status, is_primary, updated_at, razorpayx_mode, razorpayx_fund_account_id)
      VALUES ($1, $3, 'Test Holder', 'Test Bank', '1000000001', '0001', 'TEST0000001',
        'APPROVED', false, now(), 'TEST', $4),
       ($2, $3, 'Live Holder', 'Test Bank', '1000000002', '0002', 'TEST0000001',
        'APPROVED', false, now(), 'LIVE', $4)`,
      [testBank, liveBank, partnerId, fundAccountId],
    );
    await expect(
      db.query(
        `INSERT INTO partner_bank_accounts
        (id, partner_id, account_holder_name, bank_name, account_number, account_number_last4, ifsc_code,
         status, is_primary, updated_at, razorpayx_mode, razorpayx_fund_account_id)
        VALUES ($1, $2, 'Duplicate', 'Test Bank', '1000000003', '0003', 'TEST0000001',
          'APPROVED', false, now(), 'TEST', $3)`,
        [randomUUID(), partnerId, fundAccountId],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });
});
