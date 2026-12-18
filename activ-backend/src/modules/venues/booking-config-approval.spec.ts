import { BadRequestException } from "@nestjs/common";
import { assertCategoryApprovesBookingConfig } from "./venues.service";

const config = {
  chargeModel: "FLAT",
  bookingMode: "EXCLUSIVE_RESOURCE",
  pricingBasis: "HOUR",
  inventoryType: "RESOURCE",
};

describe("category booking configuration approval", () => {
  it("requires explicit approval before dynamic booking activation", () => {
    expect(() => assertCategoryApprovesBookingConfig({}, config)).toThrow(
      BadRequestException,
    );
  });

  it("accepts a configuration when every model is approved", () => {
    expect(() => assertCategoryApprovesBookingConfig({
      allowedChargeModels: ["FLAT"],
      allowedBookingModes: ["EXCLUSIVE_RESOURCE"],
      allowedPricingBases: ["HOUR"],
      allowedInventoryTypes: ["RESOURCE"],
    }, config)).not.toThrow();
  });

  it("rejects an unapproved pricing basis", () => {
    expect(() => assertCategoryApprovesBookingConfig({
      allowedChargeModels: ["FLAT"],
      allowedBookingModes: ["EXCLUSIVE_RESOURCE"],
      allowedPricingBases: ["SLOT"],
      allowedInventoryTypes: ["RESOURCE"],
    }, config)).toThrow("has not approved this pricing basis");
  });
});
