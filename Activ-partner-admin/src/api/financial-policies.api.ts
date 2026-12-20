import api from './axios';

export type PolicyType = 'PARTNER_COMMISSION';
export type PolicyScope = 'GLOBAL' | 'CITY' | 'PARTNER' | 'VENUE' | 'ACTIVITY';

export type FinancialPolicyInput = {
  policyType: PolicyType;
  scope: PolicyScope;
  countryCode?: string;
  stateCode?: string;
  cityCode?: string;
  venueId?: string;
  partnerId?: string;
  activityId?: string;
  rateBps: number;
  effectiveFrom?: string;
  reason?: string;
};

export type BankingHolidayInput = { date: string; name: string; reason: string };

export const financialPoliciesApi = {
  list: (params?: Partial<Omit<FinancialPolicyInput, 'rateBps' | 'effectiveFrom' | 'reason'>>) =>
    api.get('/financial-policies', { params }),
  preview: (venueId: string, activityId?: string) => api.get('/financial-policies/preview', { params: { venueId, ...(activityId ? { activityId } : {}) } }),
  options: (venueId?: string) => api.get('/financial-policies/options', { params: venueId ? { venueId } : undefined }),
  create: (data: FinancialPolicyInput) => api.post('/financial-policies', data),
  reset: (data: Omit<FinancialPolicyInput, 'rateBps' | 'effectiveFrom'> & { mode: 'current' | 'all'; reason: string }) =>
    api.delete('/financial-policies/current', { data }),
  holidays: () => api.get('/financial-policies/banking-holidays'),
  addHoliday: (data: BankingHolidayInput) => api.post('/financial-policies/banking-holidays', data),
  removeHoliday: (date: string, reason: string) =>
    api.delete(`/financial-policies/banking-holidays/${date}`, { data: { reason } }),
};
