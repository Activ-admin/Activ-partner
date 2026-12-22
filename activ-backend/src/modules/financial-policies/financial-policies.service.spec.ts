import { FinancialPolicyScope, FinancialPolicyType } from '../../generated/prisma/client';
import { FinancialPoliciesService } from './financial-policies.service';
import { FinancialPolicyResetMode } from './financial-policy.dto';
import { financialPolicyMaxRateBps, partnerPolicyScopeApproved } from './financial-policy-config';

describe('FinancialPoliciesService', () => {
  it('serializes a target update, closes the prior revision, and appends history', async () => {
    const prior = {
      id: 'prior-id',
      policy_type: FinancialPolicyType.PARTNER_COMMISSION,
      scope: FinancialPolicyScope.GLOBAL,
      city_code: null,
      venue_id: null,
      rate_bps: 200,
      version: 1,
      effective_from: new Date('2026-01-01T00:00:00Z'),
      effective_to: null,
    };
    const tx: any = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      financial_policy_revisions: {
        findFirst: jest.fn().mockResolvedValue(prior),
        update: jest.fn().mockResolvedValue({ ...prior, effective_to: new Date('2026-12-03T00:00:00Z') }),
        create: jest.fn(({ data }) => Promise.resolve({ ...data, created_at: new Date() })),
      },
      audit_events: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma: any = { $transaction: (work: any) => work(tx) };
    const result = await new FinancialPoliciesService(prisma).create({
      policyType: FinancialPolicyType.PARTNER_COMMISSION,
      scope: FinancialPolicyScope.GLOBAL,
      rateBps: 0,
      effectiveFrom: '2026-12-03T00:00:00Z',
      reason: 'Approved waiver',
    }, 'admin-id');

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.financial_policy_revisions.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'prior-id' },
    }));
    expect(result).toMatchObject({ rate_bps: 0, version: 2, created_by: 'admin-id' });
    expect(tx.audit_events.create).toHaveBeenCalledTimes(1);
  });

  it('accepts only an isolated partner target', () => {
    const service = new FinancialPoliciesService({} as any) as any;
    expect(service.target({ scope: FinancialPolicyScope.PARTNER, partnerId: '00000000-0000-4000-8000-000000000001' }))
      .toMatchObject({ partner_id: '00000000-0000-4000-8000-000000000001', venue_id: null });
    expect(() => service.target({
      scope: FinancialPolicyScope.PARTNER,
      partnerId: '00000000-0000-4000-8000-000000000001', cityCode: 'jaipur',
    })).toThrow(/only partnerId/);
  });

  it('fails closed for partner policy activation until explicitly approved', async () => {
    const disabled = new FinancialPoliciesService({} as any, {
      get: jest.fn((_key, fallback) => fallback),
    } as any);
    await expect(disabled.create({
      policyType: FinancialPolicyType.PARTNER_COMMISSION,
      scope: FinancialPolicyScope.PARTNER,
      partnerId: '00000000-0000-4000-8000-000000000001',
      rateBps: 500,
      reason: 'Proposed partner override',
    }, 'admin')).rejects.toThrow('disabled until business precedence approval');
  });

  it('rejects customer platform fee mutations in Partner Admin', async () => {
    const service = new FinancialPoliciesService({} as any);
    await expect(service.create({
      policyType: FinancialPolicyType.CUSTOMER_PLATFORM_FEE,
      scope: FinancialPolicyScope.VENUE,
      venueId: '00000000-0000-4000-8000-000000000001',
      rateBps: 200,
      reason: 'Should be owned by User Admin',
    }, 'admin')).rejects.toThrow('Partner Admin can only');
    await expect(service.reset({
      policyType: FinancialPolicyType.CUSTOMER_PLATFORM_FEE,
      scope: FinancialPolicyScope.VENUE,
      venueId: '00000000-0000-4000-8000-000000000001',
      mode: FinancialPolicyResetMode.CURRENT,
      reason: 'Should be owned by User Admin',
    }, 'admin')).rejects.toThrow('Partner Admin can only');
  });

  it('validates activity targets and accepts explicit zero activity commission', async () => {
    const tx: any = {
      $executeRaw: jest.fn(),
      financial_policy_revisions: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(({ data }) => Promise.resolve({ ...data, id: 'activity-revision' })),
      },
      audit_events: { create: jest.fn() },
    };
    const prisma: any = {
      venues: { findUnique: jest.fn().mockResolvedValue({ id: 'venue', partner_id: 'partner' }) },
      venue_activities: { findFirst: jest.fn(({ where }) => Promise.resolve(where.activity_id === 'activity' ? { activity_id: 'activity' } : null)) },
      $transaction: (work: any) => work(tx),
    };
    const service = new FinancialPoliciesService(prisma, { get: jest.fn((key: string) => key === 'FINANCIAL_PARTNER_POLICY_SCOPE_APPROVED' ? 'true' : undefined) } as any);
    const revision = await service.create({
      policyType: FinancialPolicyType.PARTNER_COMMISSION,
      scope: FinancialPolicyScope.ACTIVITY,
      venueId: 'venue', activityId: 'activity', rateBps: 0, reason: 'Approved activity waiver',
    }, 'admin');
    expect(revision).toMatchObject({ scope: FinancialPolicyScope.ACTIVITY, venue_id: 'venue', activity_id: 'activity', rate_bps: 0 });
    await expect(service.create({
      policyType: FinancialPolicyType.PARTNER_COMMISSION,
      scope: FinancialPolicyScope.ACTIVITY,
      venueId: 'venue', activityId: 'other', rateBps: 200, reason: 'Wrong activity',
    }, 'admin')).rejects.toThrow('does not belong to the selected venue');
  });

  it('rejects malformed approval and maximum-rate configuration', () => {
    expect(() => partnerPolicyScopeApproved('TRUE')).toThrow(/must be true or false/);
    expect(() => financialPolicyMaxRateBps('10.5')).toThrow(/must be an integer/);
    expect(() => financialPolicyMaxRateBps('-1')).toThrow(/must be an integer/);
    expect(() => financialPolicyMaxRateBps('10001')).toThrow(/between 0 and 10000/);
    expect(financialPolicyMaxRateBps(undefined)).toBe(10_000);
  });

  it('uses the complete normalized target identity for advisory locks', () => {
    const service = new FinancialPoliciesService({} as any) as any;
    expect(service.lockKey(
      FinancialPolicyType.PARTNER_COMMISSION,
      FinancialPolicyScope.CITY,
      service.target({
        scope: FinancialPolicyScope.CITY,
        countryCode: ' IN ', stateCode: ' Madhya  Pradesh ', cityCode: ' Indore ',
      }),
    )).toBe('PARTNER_COMMISSION:CITY:in:madhya pradesh:indore::');
    expect(service.lockKey(
      FinancialPolicyType.PARTNER_COMMISSION,
      FinancialPolicyScope.CITY,
      service.target({
        scope: FinancialPolicyScope.CITY,
        countryCode: 'IN', stateCode: 'Rajasthan', cityCode: 'Indore',
      }),
    )).not.toBe('PARTNER_COMMISSION:CITY:in:madhya pradesh:indore::');
  });

  it('rejects duplicate banking holiday dates and preserves the existing audit record', async () => {
    const existing = { holidayDate: new Date('2026-12-25T00:00:00Z'), name: 'Existing' };
    const tx: any = {
      bankingHoliday: {
        findUnique: jest.fn().mockResolvedValue(existing),
        create: jest.fn(),
      },
      audit_events: { create: jest.fn() },
    };
    const service = new FinancialPoliciesService({ $transaction: (work: any) => work(tx) } as any);
    await expect(service.saveBankingHoliday({
      date: '2026-12-25', name: 'Duplicate', reason: 'Approved calendar',
    }, 'admin')).rejects.toThrow('already exists');
    expect(tx.bankingHoliday.create).not.toHaveBeenCalled();
    expect(tx.audit_events.create).not.toHaveBeenCalled();
  });

  it('uses the venue city code instead of the partner display city', () => {
    const service = new FinancialPoliciesService({} as never) as any;
    expect(service.venueLocation({
      city_code: 'venue-city-code',
      partner_venue_profiles: { city: 'Partner Display City', state: 'Venue State' },
    })).toEqual({
      country_code: 'in',
      state_code: 'venue state',
      city_code: 'venue-city-code',
    });
  });

  it.each([
    ['false', FinancialPolicyScope.CITY],
    ['true', FinancialPolicyScope.PARTNER],
  ] as const)(
    'keeps preview precedence aligned when partner approval is %s',
    async (approval, expectedScope) => {
      const global = {
        id: 'global', policy_type: FinancialPolicyType.PARTNER_COMMISSION,
        scope: FinancialPolicyScope.GLOBAL, rate_bps: 100, version: 1,
      };
      const prisma: any = {
        venues: { findUnique: jest.fn().mockResolvedValue({
          id: 'venue', partner_id: 'partner', city_code: 'indore', name: 'Venue',
          partner_venue_profiles: { city: 'Indore', state: 'Madhya Pradesh' },
        }) },
        financial_policy_revisions: { findFirst: jest.fn(({ where }) => {
          if (where.scope === FinancialPolicyScope.PARTNER) {
            return { ...global, id: 'partner-policy', scope: FinancialPolicyScope.PARTNER };
          }
          if (where.scope === FinancialPolicyScope.CITY) {
            return { ...global, id: 'city-policy', scope: FinancialPolicyScope.CITY };
          }
          if (where.scope === FinancialPolicyScope.GLOBAL) return global;
          return null;
        }) },
      };
      const service = new FinancialPoliciesService(prisma, {
        get: jest.fn((key: string) => key === 'FINANCIAL_PARTNER_POLICY_SCOPE_APPROVED'
          ? approval : undefined),
      } as any);
      const preview = await service.preview('venue');
      expect(preview.partnerCommission.scope).toBe(expectedScope);
      expect(preview.customerPlatformFee.scope).toBe(expectedScope);
    },
  );
});

it('snapshots zero and fractional commissions by approved activity', async () => {
  const tx = {
    venue_activities: { findMany: jest.fn().mockResolvedValue(['Tennis', 'Yoga'].map(name => ({ activity_id: name, activities: { name } }))) },
    financial_policy_revisions: { findFirst: jest.fn(({ where }) => ({ rate_bps: where.activity_id === 'Yoga' ? 725 : 0 })) },
  };
  const rates = await new FinancialPoliciesService({} as any).approvalCommissions(tx as any, {
    id: 'v', partner_id: 'p', city_code: 'Indore', partner_venue_profiles: null,
  }, new Date());
  expect(rates).toEqual([{ name: 'Tennis', rateBps: 0 }, { name: 'Yoga', rateBps: 725 }]);
});
