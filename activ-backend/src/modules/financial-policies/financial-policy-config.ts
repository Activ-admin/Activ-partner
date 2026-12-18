export const DEFAULT_FINANCIAL_POLICY_MAX_RATE_BPS = 10_000;

export function partnerPolicyScopeApproved(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(
    "FINANCIAL_PARTNER_POLICY_SCOPE_APPROVED must be true or false",
  );
}

export function financialPolicyMaxRateBps(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_FINANCIAL_POLICY_MAX_RATE_BPS;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new Error("FINANCIAL_POLICY_MAX_RATE_BPS must be an integer");
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 10_000) {
    throw new Error(
      "FINANCIAL_POLICY_MAX_RATE_BPS must be between 0 and 10000",
    );
  }
  return parsed;
}

export function validateFinancialPolicyConfig(config: Record<string, unknown>) {
  partnerPolicyScopeApproved(config.FINANCIAL_PARTNER_POLICY_SCOPE_APPROVED);
  financialPolicyMaxRateBps(config.FINANCIAL_POLICY_MAX_RATE_BPS);
  return config;
}
