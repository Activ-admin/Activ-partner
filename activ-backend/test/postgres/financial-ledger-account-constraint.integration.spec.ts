import { Client } from "pg";
import { randomUUID } from "crypto";

const describePostgres = process.env.ACTIV_PG_TEST_MARKER ? describe : describe.skip;

describePostgres("financial ledger account constraint", () => {
  let db: Client;
  let partnerId: string;
  let venueId: string;

  beforeAll(async () => {
    const url = new URL(process.env.ACTIV_PG_TEST_URL ?? "");
    if (url.hostname !== "127.0.0.1" || url.pathname !== `/${process.env.ACTIV_PG_EXPECTED_DATABASE ?? "activ_integration_test"}` || !process.env.ACTIV_PG_TEST_MARKER)
      throw new Error("Isolated PostgreSQL database required");
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    expect((await db.query("SELECT marker FROM activ_integration_guard")).rows[0]?.marker).toBe(process.env.ACTIV_PG_TEST_MARKER);
    partnerId = randomUUID(); venueId = randomUUID();
    await db.query("INSERT INTO partners (id, legal_name, status, updated_at) VALUES ($1, 'Account Constraint Partner', 'ACTIVE', now())", [partnerId]);
    await db.query("INSERT INTO venues (id, partner_id, name, city_code, latitude, longitude, status, policy_version) VALUES ($1, $2, 'Account Constraint Venue', 'constraint-city', 1, 1, 'PUBLISHED', 'constraint')", [venueId, partnerId]);
  });

  afterAll(async () => db?.end());

  async function journal() {
    const id = randomUUID();
    await db.query(`INSERT INTO financial_journal_entries
      (id, source_event_key, event_type, venue_id, partner_id, currency, occurred_at,
       discount_funding, tax_treatment, payout_eligible)
      VALUES ($1, $2, 'TEST', $3, $4, 'INR', now(), 'NONE', 'NOT_APPLICABLE', false)`,
      [id, `account-constraint:${id}`, venueId, partnerId]);
    return id;
  }

  it("retains the legacy allow-list and adds only PLATFORM_DISCOUNT_FUNDING", async () => {
    const row = await db.query(`SELECT pg_get_constraintdef(oid) definition
      FROM pg_constraint WHERE conrelid = 'financial_postings'::regclass
      AND conname = 'financial_postings_account_check'`);
    expect(row.rows).toHaveLength(1);
    const definition = row.rows[0].definition as string;
    for (const account of [
      "CUSTOMER_COLLECTION", "PARTNER_GROSS", "CUSTOMER_PLATFORM_FEE", "PARTNER_COMMISSION",
      "PARTNER_ENTITLEMENT", "GATEWAY_EXPENSE", "REFUND_ADJUSTMENT", "SETTLEMENT_ALLOCATION",
      "PAYOUT_EXPENSE", "COMPLETED_PAYOUT", "REVERSAL", "CHARGEBACK", "RECOVERY_ADJUSTMENT",
      "PLATFORM_DISCOUNT_FUNDING", "GST_ON_PARTNER_COMMISSION", "GST_ON_PLATFORM_FEE",
    ]) expect(definition).toContain(account);
  });

  it("accepts legacy and platform-funding postings while preserving journal balance", async () => {
    const legacy = await journal();
    await db.query(`INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency) VALUES
      ($1, $2, 'CUSTOMER_COLLECTION', 10000, 'INR'),
      ($3, $2, 'PARTNER_GROSS', -10000, 'INR')`, [randomUUID(), legacy, randomUUID()]);
    const platform = await journal();
    await db.query(`INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency) VALUES
      ($1, $2, 'CUSTOMER_COLLECTION', 10000, 'INR'),
      ($3, $2, 'PLATFORM_DISCOUNT_FUNDING', -10000, 'INR')`, [randomUUID(), platform, randomUUID()]);
    const balance = await db.query("SELECT COALESCE(sum(amount_paise), 0)::bigint balance FROM financial_postings WHERE journal_entry_id = $1", [platform]);
    expect(balance.rows[0].balance).toBe("0");
  });

  it("continues rejecting unsupported accounts and invalid zero amounts", async () => {
    const unsupported = await journal();
    await expect(db.query(`INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency)
      VALUES ($1, $2, 'GST_OUTPUT', 100, 'INR')`, [randomUUID(), unsupported])).rejects.toMatchObject({ code: "23514" });
    await db.query("ROLLBACK").catch(() => undefined);
    const zero = await journal();
    await expect(db.query(`INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency)
      VALUES ($1, $2, 'PLATFORM_DISCOUNT_FUNDING', 0, 'INR')`, [randomUUID(), zero])).rejects.toMatchObject({ code: "23514" });
    await db.query("ROLLBACK").catch(() => undefined);
  });

  it("accepts both fixed GST liability accounts in a balanced journal", async () => {
    const id = await journal();
    await db.query(`INSERT INTO financial_postings
      (id, journal_entry_id, account, amount_paise, currency) VALUES
      ($1, $2, 'GST_ON_PARTNER_COMMISSION', 3600, 'INR'),
      ($3, $2, 'GST_ON_PLATFORM_FEE', -3600, 'INR')`, [randomUUID(), id, randomUUID()]);
    const balance = await db.query("SELECT COALESCE(sum(amount_paise), 0)::bigint balance FROM financial_postings WHERE journal_entry_id = $1", [id]);
    expect(balance.rows[0].balance).toBe("0");
  });
});
