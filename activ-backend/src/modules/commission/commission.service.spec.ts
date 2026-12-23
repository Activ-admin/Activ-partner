import { ServiceUnavailableException } from "@nestjs/common";
import { CommissionService } from "./commission.service";
import { CommissionController } from "./commission.controller";

describe("legacy commission read compatibility", () => {
  const now = new Date();
  const canonical = {
    id: "policy-1",
    policy_type: "PARTNER_COMMISSION",
    scope: "CITY",
    country_code: "in",
    state_code: "maharashtra",
    city_code: "mumbai",
    rate_bps: 0,
    effective_from: now,
    effective_to: null,
  };
  const global = { ...canonical, id: "global-1", scope: "GLOBAL", rate_bps: 200 };
  let policies: any;
  let service: CommissionService;

  beforeEach(() => {
    policies = { findFirst: jest.fn() };
    service = new CommissionService({ financial_policy_revisions: policies } as any);
  });

  it("returns only the active global percentage before city entry", async () => {
    policies.findFirst.mockResolvedValueOnce({ ...global, rate_bps: 1500 });
    const controller = new CommissionController(service);
    const { data } = await controller.getGlobalEstimate();
    expect(data).toEqual({ commissionPercentage: 15 });
    expect(policies.findFirst.mock.calls[0][0].where).toMatchObject({
      policy_type: "PARTNER_COMMISSION",
      scope: "GLOBAL",
    });
  });

  it("reads a canonical city policy and preserves explicit 0%", async () => {
    policies.findFirst.mockResolvedValueOnce(canonical);
    await expect(service.getCommissionByCity(" MUMBAI ", " Maharashtra "))
      .resolves.toMatchObject({ commissionPercentage: 0, isDefault: false });
    expect(policies.findFirst.mock.calls[0][0].where).toMatchObject({
      policy_type: "PARTNER_COMMISSION",
      scope: "CITY",
      country_code: "in",
      state_code: "maharashtra",
      city_code: "mumbai",
    });
  });

  it("falls back to the canonical global policy", async () => {
    policies.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(global);
    await expect(service.getCommissionByCity("Pune", "Maharashtra"))
      .resolves.toMatchObject({ commissionPercentage: 2, isDefault: true });
  });

  it("does not invent a 5% rate when canonical policy data is absent", async () => {
    policies.findFirst.mockResolvedValue(null);
    await expect(service.getCommissionByCity("Pune", "Maharashtra"))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
