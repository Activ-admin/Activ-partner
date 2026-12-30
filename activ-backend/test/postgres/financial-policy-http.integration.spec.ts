import * as http from 'node:http';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const describePostgres = process.env.ACTIV_PG_TEST_MARKER ? describe : describe.skip;

describePostgres('financial policy authenticated HTTP authorization', () => {
  let moduleRef: any;
  let app: any;
  let prisma: PrismaService;
  let address: { port: number };
  let adminToken: string;
  let userToken: string;
  let partnerToken: string;
  let staffToken: string;
  const ids = {
    admin: randomUUID(), user: randomUUID(), partner: randomUUID(), staff: randomUUID(),
    partnerUser: randomUUID(), venue: randomUUID(), activity: randomUUID(), otherActivity: randomUUID(),
    platformFee: randomUUID(),
  };

  const request = (method: string, path: string, body?: unknown, token?: string) =>
    new Promise<{ status: number; body: any }>((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request({
        hostname: '127.0.0.1', port: address.port, path, method,
        headers: {
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          try { resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) }); }
          catch { resolve({ status: res.statusCode ?? 0, body: text }); }
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });

  const policy = (rateBps: number, reason: string, effectiveFrom = new Date(Date.now() - 1000).toISOString()) => ({
    policyType: 'PARTNER_COMMISSION', scope: 'ACTIVITY', venueId: ids.venue,
    activityId: ids.activity, rateBps, effectiveFrom, reason,
  });

  beforeAll(async () => {
    const url = new URL(process.env.ACTIV_PG_TEST_URL ?? '');
    if (url.hostname !== '127.0.0.1' || url.pathname !== `/${process.env.ACTIV_PG_EXPECTED_DATABASE ?? "activ_integration_test"}` ||
        url.username !== 'activ_integration' || !process.env.ACTIV_PG_TEST_MARKER) {
      throw new Error('Isolated test database required');
    }
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    const server = app.getHttpServer();
    await new Promise<void>((resolve, reject) => {
      server.listen(0, '127.0.0.1', () => resolve());
      server.once('error', reject);
    });
    address = server.address() as { port: number };
    prisma = moduleRef.get(PrismaService);
    await prisma.$executeRawUnsafe(`INSERT INTO users (id, phone_e164, is_admin, status, updated_at)
      VALUES ($1::uuid, $2, true, 'ACTIVE', now()), ($3::uuid, $4, false, 'ACTIVE', now()),
             ($5::uuid, $6, false, 'ACTIVE', now()), ($7::uuid, $8, false, 'ACTIVE', now())`,
      ids.admin, `+919${ids.admin.replace(/\D/g, '').slice(0, 9).padEnd(9, '1')}`,
      ids.user, `+918${ids.user.replace(/\D/g, '').slice(0, 9).padEnd(9, '2')}`,
      ids.partnerUser, `+917${ids.partnerUser.replace(/\D/g, '').slice(0, 9).padEnd(9, '3')}`,
      ids.staff, `+916${ids.staff.replace(/\D/g, '').slice(0, 9).padEnd(9, '4')}`);
    await prisma.$executeRawUnsafe(`INSERT INTO partners (id, legal_name, status, updated_at)
      VALUES ($1::uuid, 'HTTP policy partner', 'ACTIVE', now())`, ids.partner);
    await prisma.$executeRawUnsafe(`INSERT INTO partner_users (id, partner_id, user_id, role)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'PARTNER_ADMIN'),
             ($4::uuid, $2::uuid, $5::uuid, 'PARTNER_USER')`,
      ids.partnerUser, ids.partner, ids.partnerUser, ids.staff, ids.staff);
    await prisma.$executeRawUnsafe(`INSERT INTO partner_staff_profiles
      (id, partner_user_id, permissions, updated_at)
      VALUES ($1::uuid, $2::uuid, '{"isActive":true,"pricingControl":true}', now())`, ids.staff, ids.staff);
    await prisma.$executeRawUnsafe(`INSERT INTO venues
      (id, partner_id, name, city_code, latitude, longitude, status, policy_version)
      VALUES ($1::uuid, $2::uuid, 'HTTP policy venue', 'http-city', 1, 1, 'PUBLISHED', 'http')`, ids.venue, ids.partner);
    await prisma.$executeRawUnsafe(`INSERT INTO activities (id, sport_code, name, status)
      VALUES ($1::uuid, 'HTTP-A', 'HTTP Activity', 'PUBLISHED'), ($2::uuid, 'HTTP-B', 'Other Activity', 'PUBLISHED')`, ids.activity, ids.otherActivity);
    await prisma.$executeRawUnsafe(`INSERT INTO venue_activities (venue_id, activity_id, status)
      VALUES ($1::uuid, $2::uuid, 'APPROVED')`, ids.venue, ids.activity);
    await prisma.$executeRawUnsafe(`INSERT INTO financial_policy_revisions
      (id, policy_type, scope, venue_id, rate_bps, version, effective_from, reason)
      VALUES ($1::uuid, 'CUSTOMER_PLATFORM_FEE', 'VENUE', $2::uuid, 0, 1, now() - interval '1 day', 'HTTP preview baseline')`, ids.platformFee, ids.venue);
    const jwt = moduleRef.get(JwtService);
    adminToken = jwt.sign({ sub: ids.admin, role: 'admin', type: 'user' });
    userToken = jwt.sign({ sub: ids.user, role: 'user', type: 'user' });
    partnerToken = jwt.sign({ sub: ids.partner, role: 'partner', type: 'partner' });
    staffToken = jwt.sign({ sub: ids.staff, role: 'team_member', type: 'team_member' });
  });

  afterAll(async () => {
    await prisma?.$executeRawUnsafe(`DELETE FROM financial_policy_revisions WHERE venue_id = $1::uuid`, ids.venue).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM financial_policy_revisions WHERE id = $1::uuid`, ids.platformFee).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM venue_activities WHERE venue_id = $1::uuid`, ids.venue).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM venues WHERE id = $1::uuid`, ids.venue).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM activities WHERE id IN ($1::uuid, $2::uuid)`, ids.activity, ids.otherActivity).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM partner_staff_profiles WHERE id = $1::uuid`, ids.staff).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM partner_users WHERE partner_id = $1::uuid`, ids.partner).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM partners WHERE id = $1::uuid`, ids.partner).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DELETE FROM users WHERE id IN ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`, ids.admin, ids.user, ids.partnerUser, ids.staff).catch(() => undefined);
    await app?.close();
    await moduleRef?.close();
  });

  it('publishes, previews, lists history, resets and accepts explicit zero through HTTP', async () => {
    const published = await request('POST', '/api/v1/financial-policies', policy(500, 'HTTP publish'), adminToken);
    expect(published.status).toBe(201);
    const revisionId = published.body.data.id;
    expect(revisionId).toBeTruthy();
    const preview = await request('GET', `/api/v1/financial-policies/preview?venueId=${ids.venue}&activityId=${ids.activity}`, undefined, adminToken);
    expect(preview.status).toBe(200);
    expect(preview.body.data.partnerCommission).toMatchObject({ id: revisionId, rate_bps: 500 });
    const history = await request('GET', `/api/v1/financial-policies?scope=ACTIVITY&venueId=${ids.venue}&activityId=${ids.activity}`, undefined, adminToken);
    expect(history.status).toBe(200);
    expect(history.body.data.some((row: any) => row.id === revisionId)).toBe(true);
    const zero = await request('POST', '/api/v1/financial-policies', policy(0, 'HTTP explicit zero', new Date(Date.now() + 2000).toISOString()), adminToken);
    expect(zero.status).toBe(201);
    const reset = await request('DELETE', '/api/v1/financial-policies/current', {
      policyType: 'PARTNER_COMMISSION', scope: 'ACTIVITY', venueId: ids.venue, activityId: ids.activity,
      mode: 'all', reason: 'HTTP reset',
    }, adminToken);
    expect(reset.status).toBe(200);
  });

  it('rejects unauthenticated, unauthorized, cross-owned and cross-policy mutations without revisions', async () => {
    const before = await prisma.financial_policy_revisions.count({ where: { venue_id: ids.venue } });
    expect((await request('POST', '/api/v1/financial-policies', policy(500, 'unauth'))).status).toBe(401);
    expect((await request('POST', '/api/v1/financial-policies', policy(500, 'user'), userToken)).status).toBe(403);
    expect((await request('POST', '/api/v1/financial-policies', policy(500, 'partner'), partnerToken)).status).toBe(403);
    expect((await request('POST', '/api/v1/financial-policies', policy(500, 'staff'), staffToken)).status).toBe(403);
    expect((await request('POST', '/api/v1/financial-policies', {
      ...policy(500, 'fee mutation'), policyType: 'CUSTOMER_PLATFORM_FEE',
    }, adminToken)).status).toBe(409);
    expect((await request('POST', '/api/v1/financial-policies', {
      ...policy(500, 'revision manipulation'), id: randomUUID(),
    }, adminToken)).status).toBe(400);
    expect((await request('POST', '/api/v1/financial-policies', {
      ...policy(500, 'invalid mapping', new Date(Date.now() + 3000).toISOString()),
      activityId: ids.otherActivity,
    }, adminToken)).status).toBe(400);
    expect(await prisma.financial_policy_revisions.count({ where: { venue_id: ids.venue } })).toBe(before);
  });

  it('keeps legacy commission writes fail-closed', async () => {
    expect((await request('POST', '/api/v1/commissions', { city: 'HTTP', commissionPercentage: 5 }, adminToken)).status).toBe(410);
    expect((await request('PATCH', `/api/v1/commissions/${randomUUID()}`, { commissionPercentage: 5 }, adminToken)).status).toBe(410);
  });
});
