import { Client } from 'pg';
import { randomUUID } from 'crypto';

describe('financial policy PostgreSQL constraints', () => {
  let db: Client;
  beforeAll(async () => {
    const url = new URL(process.env.ACTIV_PG_TEST_URL || '');
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/activ_integration_test' ||
        url.username !== 'activ_integration' || !process.env.ACTIV_PG_TEST_MARKER) {
      throw new Error('Isolated test database required');
    }
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    expect((await db.query('SELECT marker FROM activ_integration_guard')).rows[0].marker)
      .toBe(process.env.ACTIV_PG_TEST_MARKER);
  });
  afterAll(async () => { await db?.end(); });

  it('rejects overlapping global windows but accepts adjacent windows', async () => {
    await db.query("UPDATE financial_policy_revisions SET cancelled_at = NOW(), cancel_reason = 'integration isolation' WHERE scope = 'GLOBAL'");
    const start = new Date('2030-01-01T00:00:00Z');
    const boundary = new Date('2030-02-01T00:00:00Z');
    await db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, rate_bps, version, effective_from, effective_to, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'GLOBAL', 100, 100, $2, $3, 'integration')`,
      [randomUUID(), start, boundary]);
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, rate_bps, version, effective_from, effective_to, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'GLOBAL', 200, 101, $2, $3, 'overlap')`,
      [randomUUID(), new Date('2030-01-15T00:00:00Z'), new Date('2030-03-01T00:00:00Z')]))
      .rejects.toMatchObject({ code: '23P01' });
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, rate_bps, version, effective_from, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'GLOBAL', 300, 102, $2, 'adjacent')`,
      [randomUUID(), boundary])).resolves.toBeTruthy();
  });

  it('separates same-named cities by state and rejects ambiguous city targets', async () => {
    for (const [state, version] of [['state-a', 200], ['state-b', 201]] as const) {
      await expect(db.query(`INSERT INTO financial_policy_revisions
        (id, policy_type, scope, country_code, state_code, city_code, rate_bps, version, effective_from, reason)
        VALUES ($1, 'CUSTOMER_PLATFORM_FEE', 'CITY', 'in', $2, 'springfield', 100, $3, $4, 'integration')`,
        [randomUUID(), state, version, new Date('2031-01-01T00:00:00Z')])).resolves.toBeTruthy();
    }
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, country_code, city_code, rate_bps, version, effective_from, reason)
      VALUES ($1, 'CUSTOMER_PLATFORM_FEE', 'CITY', 'in', 'springfield', 100, 202, $2, 'ambiguous')`,
      [randomUUID(), new Date('2031-01-01T00:00:00Z')])).rejects.toMatchObject({ code: '23514' });
  });

  it('supports independent partner policies and rejects overlapping windows', async () => {
    const partnerId = randomUUID();
    await db.query(`INSERT INTO partners (id, legal_name, status, updated_at)
      VALUES ($1, 'Policy integration partner', 'ACTIVE', now())`, [partnerId]);
    const start = new Date('2032-01-01T00:00:00Z');
    await db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, partner_id, rate_bps, version, effective_from, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'PARTNER', $2, 450, 1, $3, 'integration')`,
      [randomUUID(), partnerId, start]);
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, partner_id, rate_bps, version, effective_from, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'PARTNER', $2, 500, 2, $3, 'overlap')`,
      [randomUUID(), partnerId, new Date('2032-02-01T00:00:00Z')]))
      .rejects.toMatchObject({ code: '23P01' });
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, rate_bps, version, effective_from, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'PARTNER', 500, 3, $2, 'missing target')`,
      [randomUUID(), start])).rejects.toMatchObject({ code: '23514' });
  });
});
