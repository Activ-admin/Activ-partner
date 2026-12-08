import { FinancialPolicyScope, FinancialPolicyType } from '../../generated/prisma/client';
import { FinancialPoliciesController } from './financial-policies.controller';

describe('FinancialPoliciesController', () => {
  it('passes the selected partner through to revision history', async () => {
    const policies = { list: jest.fn().mockResolvedValue([]) };
    const controller = new FinancialPoliciesController(policies as any);
    await controller.list(
      FinancialPolicyType.PARTNER_COMMISSION,
      FinancialPolicyScope.PARTNER,
      undefined,
      undefined,
      undefined,
      undefined,
      '00000000-0000-4000-8000-000000000001',
    );
    expect(policies.list).toHaveBeenCalledWith(expect.objectContaining({
      partnerId: '00000000-0000-4000-8000-000000000001',
    }));
  });
});
