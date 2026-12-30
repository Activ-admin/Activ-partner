import { Client } from 'pg';
import { randomUUID } from 'crypto';

describe('financial policy PostgreSQL constraints', () => {
  let db: Client;
  beforeAll(async () => {
    const url = new URL(process.env.ACTIV_PG_TEST_URL || '');
    if (url.hostname !== '127.0.0.1' || url.pathname !== `/${process.env.ACTIV_PG_EXPECTED_DATABASE ?? "activ_integration_test"}` ||
        url.username !== 'activ_integration' || !process.env.ACTIV_PG_TEST_MARKER) {
      throw new Error('Isolated test database required');
    }
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    expect((await db.query('SELECT marker FROM activ_integration_guard')).rows[0].marker)
      .toBe(process.env.ACTIV_PG_TEST_MARKER);
  });
  afterAll(async () => { await db?.end(); });

  async function activityFixture() {
    const partnerId = randomUUID();
    const venueId = randomUUID();
    const activityA = randomUUID();
    const activityB = randomUUID();
    const suffix = randomUUID().slice(0, 8);
    await db.query(`INSERT INTO partners (id, legal_name, status, updated_at)
      VALUES ($1, 'Activity policy partner', 'ACTIVE', now())`, [partnerId]);
    for (const [id, name] of [[activityA, `Football-${suffix}`], [activityB, `Badminton-${suffix}`]]) {
      await db.query(`INSERT INTO activities (id, sport_code, name, status)
        VALUES ($1, $2, $3, 'PUBLISHED')`, [id, String(name).toUpperCase(), name]);
    }
    await db.query(`INSERT INTO venues
      (id, partner_id, name, city_code, latitude, longitude, policy_version)
      VALUES ($1, $2, 'Activity policy venue', 'test-city', 1, 1, 'test')`, [venueId, partnerId]);
    await db.query(`INSERT INTO venue_activities (venue_id, activity_id, status)
      VALUES ($1, $2, 'APPROVED'), ($1, $3, 'APPROVED')`, [venueId, activityA, activityB]);
    return { partnerId, venueId, activityA, activityB };
  }

  async function insertActivityPolicy(input: {
    venueId: string; activityId: string; version: number; from: string;
    to?: string; rate?: number; policyType?: string; cancelled?: boolean;
  }) {
    return db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, venue_id, activity_id, rate_bps, version,
       effective_from, effective_to, cancelled_at, reason)
      VALUES ($1, $2::"FinancialPolicyType", 'ACTIVITY', $3, $4, $5, $6,
        $7, $8, $9, 'activity integration')`, [
      randomUUID(), input.policyType ?? 'PARTNER_COMMISSION', input.venueId,
      input.activityId, input.rate ?? 200, input.version, new Date(input.from),
      input.to ? new Date(input.to) : null, input.cancelled ? new Date() : null,
    ]);
  }

  it('installs the corrective PostgreSQL catalog protections', async () => {
    const constraints = await db.query(`SELECT conname, contype, pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conrelid = 'financial_policy_revisions'::regclass
        AND conname IN ('financial_policy_scope_target', 'financial_policy_activity_no_overlap',
          'financial_policy_venue_activity_fkey')
      ORDER BY conname`);
    expect(constraints.rows).toHaveLength(3);
    expect(constraints.rows.find(row => row.conname === 'financial_policy_scope_target').definition)
      .toContain("'ACTIVITY'::\"FinancialPolicyScope\"");
    expect(constraints.rows.find(row => row.conname === 'financial_policy_activity_no_overlap').contype).toBe('x');
    expect(constraints.rows.find(row => row.conname === 'financial_policy_venue_activity_fkey').contype).toBe('f');
    const indexes = await db.query(`SELECT indexdef FROM pg_indexes
      WHERE tablename = 'financial_policy_revisions'
        AND indexname = 'financial_policy_target_version_key'`);
    expect(indexes.rows[0].indexdef).toContain('activity_id');
  });

  it('accepts valid activity policies, including explicit zero, and isolates versions', async () => {
    const fixture = await activityFixture();
    await insertActivityPolicy({ ...fixture, activityId: fixture.activityA, version: 1, from: '2040-01-01', rate: 0 });
    await insertActivityPolicy({ ...fixture, activityId: fixture.activityB, version: 1, from: '2040-01-01', rate: 500 });
    const rows = await db.query(`SELECT venue_id, activity_id, rate_bps, version
      FROM financial_policy_revisions WHERE scope = 'ACTIVITY' AND venue_id = $1
      ORDER BY activity_id`, [fixture.venueId]);
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.map(row => Number(row.rate_bps)).sort()).toEqual([0, 500]);
  });

  it('rejects malformed activity targets and customer platform fee activity policies', async () => {
    const fixture = await activityFixture();
    const base = { id: randomUUID(), rate_bps: 200, version: 1, effective_from: new Date('2041-01-01'), reason: 'invalid' };
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, venue_id, rate_bps, version, effective_from, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'ACTIVITY', $2, $3, $4, $5, $6)`,
      [base.id, fixture.venueId, base.rate_bps, base.version, base.effective_from, base.reason])).rejects.toMatchObject({ code: '23514' });
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, activity_id, rate_bps, version, effective_from, reason)
      VALUES ($1, 'PARTNER_COMMISSION', 'ACTIVITY', $2, $3, $4, $5, $6)`,
      [randomUUID(), fixture.activityA, base.rate_bps, 2, base.effective_from, base.reason])).rejects.toMatchObject({ code: '23514' });
    await expect(db.query(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, venue_id, activity_id, rate_bps, version, effective_from, reason)
      VALUES ($1, 'CUSTOMER_PLATFORM_FEE', 'ACTIVITY', $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), fixture.venueId, fixture.activityA, base.rate_bps, 3, base.effective_from, base.reason])).rejects.toMatchObject({ code: '23514' });
  });

  it('enforces activity version uniqueness, overlap exclusion and adjacent windows', async () => {
    const fixture = await activityFixture();
    await insertActivityPolicy({ ...fixture, activityId: fixture.activityA, version: 1, from: '2042-01-01', to: '2042-02-01' });
    await expect(insertActivityPolicy({ ...fixture, activityId: fixture.activityA, version: 1, from: '2042-02-01', to: '2042-03-01' })).rejects.toMatchObject({ code: '23505' });
    await insertActivityPolicy({ ...fixture, activityId: fixture.activityA, version: 2, from: '2042-02-01', to: '2042-03-01' });
    await expect(insertActivityPolicy({ ...fixture, activityId: fixture.activityA, version: 3, from: '2042-02-15', to: '2042-04-01' })).rejects.toMatchObject({ code: '23P01' });
    await insertActivityPolicy({ ...fixture, activityId: fixture.activityB, version: 1, from: '2042-02-15', to: '2042-04-01' });
  });

  it('permits cancelled overlap but preserves the referenced venue/activity mapping', async () => {
    const fixture = await activityFixture();
    await insertActivityPolicy({ ...fixture, activityId: fixture.activityA, version: 1, from: '2043-01-01', rate: 200, cancelled: true });
    await insertActivityPolicy({ ...fixture, activityId: fixture.activityA, version: 2, from: '2043-01-15', rate: 300 });
    await expect(db.query('DELETE FROM venue_activities WHERE venue_id = $1 AND activity_id = $2', [fixture.venueId, fixture.activityA])).rejects.toMatchObject({ code: '23503' });
  });

  it('rejects cross-venue activity identity at the database boundary', async () => {
    const first = await activityFixture();
    const second = await activityFixture();
    await expect(insertActivityPolicy({ venueId: second.venueId, activityId: first.activityA, version: 1, from: '2044-01-01' })).rejects.toMatchObject({ code: '23503' });
  });

  it('serializes conflicting publications through the exclusion constraint', async () => {
    const fixture = await activityFixture();
    const first = new Client({ connectionString: (await db.query('SELECT current_database()')).rows[0] ? new URL(process.env.ACTIV_PG_TEST_URL!).toString() : '' });
    const second = new Client({ connectionString: new URL(process.env.ACTIV_PG_TEST_URL!).toString() });
    await first.connect(); await second.connect();
    try {
      await first.query('BEGIN'); await second.query('BEGIN');
      const values = [fixture.venueId, fixture.activityA, new Date('2045-01-01'), new Date('2045-03-01')];
      await first.query(`INSERT INTO financial_policy_revisions
        (id, policy_type, scope, venue_id, activity_id, rate_bps, version, effective_from, effective_to, reason)
        VALUES ($1, 'PARTNER_COMMISSION', 'ACTIVITY', $2, $3, 200, 1, $4, $5, 'concurrent')`, [randomUUID(), ...values]);
      await second.query(`SET lock_timeout = '500ms'`);
      await expect(second.query(`INSERT INTO financial_policy_revisions
        (id, policy_type, scope, venue_id, activity_id, rate_bps, version, effective_from, effective_to, reason)
        VALUES ($1, 'PARTNER_COMMISSION', 'ACTIVITY', $2, $3, 300, 2, $4, $5, 'concurrent')`, [randomUUID(), ...values])).rejects.toMatchObject({ code: '55P03' });
      await first.query('ROLLBACK'); await second.query('ROLLBACK');
    } finally { await first.end(); await second.end(); }
  });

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
