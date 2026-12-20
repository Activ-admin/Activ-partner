import { GoneException } from "@nestjs/common";
import { CommissionController } from "./commission.controller";

describe("legacy commission controller", () => {
  const controller = new CommissionController({} as any);

  it.each([
    ["create", () => controller.create({} as any)],
    ["updateDefault", () => controller.updateDefault({} as any)],
    ["update", () => controller.update("legacy-id", {} as any)],
    ["remove", () => controller.remove("legacy-id")],
  ])("rejects legacy %s writes", async (_name, action) => {
    await expect(action()).rejects.toBeInstanceOf(GoneException);
  });
});
