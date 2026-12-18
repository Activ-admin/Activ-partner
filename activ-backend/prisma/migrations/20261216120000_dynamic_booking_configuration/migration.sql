-- Additive dynamic-booking configuration. Existing services remain on the
-- legacy single-slot contract until booking_config_enabled is explicitly set.
CREATE TYPE "ChargeModel" AS ENUM ('FLAT', 'PER_PERSON', 'PER_UNIT');
CREATE TYPE "BookingMode" AS ENUM ('EXCLUSIVE_RESOURCE', 'SHARED_CAPACITY');
CREATE TYPE "PricingBasis" AS ENUM ('SLOT', 'HOUR', 'ENTRY', 'SESSION', 'ROUND', 'RIDE', 'GAME', 'PACKAGE');
CREATE TYPE "InventoryType" AS ENUM ('RESOURCE', 'PARTICIPANT');

ALTER TABLE "partner_service_categories"
  ADD COLUMN "booking_config_defaults" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "booking_config_restrictions" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "partner_venue_services"
  ADD COLUMN "booking_config_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "booking_config_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "charge_model" "ChargeModel",
  ADD COLUMN "booking_mode" "BookingMode",
  ADD COLUMN "pricing_basis" "PricingBasis",
  ADD COLUMN "inventory_type" "InventoryType",
  ADD COLUMN "resource_type" TEXT,
  ADD COLUMN "resource_label_singular" TEXT,
  ADD COLUMN "resource_label_plural" TEXT,
  ADD COLUMN "resource_count" INTEGER,
  ADD COLUMN "min_participants" INTEGER,
  ADD COLUMN "max_participants" INTEGER,
  ADD COLUMN "max_participants_per_resource" INTEGER,
  ADD COLUMN "min_resource_quantity" INTEGER,
  ADD COLUMN "max_resource_quantity" INTEGER,
  ADD COLUMN "base_slot_minutes" INTEGER,
  ADD COLUMN "duration_increment_minutes" INTEGER,
  ADD COLUMN "billing_interval_minutes" INTEGER;

ALTER TABLE "booking_attempts"
  ADD COLUMN "participant_count" INTEGER,
  ADD COLUMN "resource_quantity" INTEGER,
  ADD COLUMN "occurrence_quantity" INTEGER,
  ADD COLUMN "duration_minutes" INTEGER,
  ADD COLUMN "booking_config_version" INTEGER,
  ADD COLUMN "charge_model_snapshot" "ChargeModel",
  ADD COLUMN "pricing_basis_snapshot" "PricingBasis";

ALTER TABLE "bookings"
  ADD COLUMN "participant_count" INTEGER,
  ADD COLUMN "resource_quantity" INTEGER,
  ADD COLUMN "occurrence_quantity" INTEGER,
  ADD COLUMN "duration_minutes" INTEGER,
  ADD COLUMN "booking_config_version" INTEGER,
  ADD COLUMN "charge_model_snapshot" "ChargeModel",
  ADD COLUMN "pricing_basis_snapshot" "PricingBasis";

ALTER TABLE "partner_walk_in_reservations"
  ADD COLUMN "resource_quantity" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "partner_walk_in_reservations_resource_quantity_check" CHECK ("resource_quantity" > 0);

CREATE TABLE "booking_attempt_allocations" (
  "id" UUID NOT NULL,
  "attempt_id" UUID NOT NULL,
  "slot_id" UUID NOT NULL,
  "inventory_quantity" INTEGER NOT NULL,
  "unit_price_paise" BIGINT NOT NULL,
  "sort_order" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "booking_attempt_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_attempt_allocations_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "booking_attempts"("id") ON DELETE CASCADE,
  CONSTRAINT "booking_attempt_allocations_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "slots"("id") ON DELETE RESTRICT,
  CONSTRAINT "booking_attempt_allocations_inventory_quantity_check" CHECK ("inventory_quantity" > 0),
  CONSTRAINT "booking_attempt_allocations_unit_price_check" CHECK ("unit_price_paise" >= 0),
  CONSTRAINT "booking_attempt_allocations_attempt_slot_key" UNIQUE ("attempt_id", "slot_id")
);
CREATE INDEX "booking_attempt_allocations_slot_id_idx" ON "booking_attempt_allocations"("slot_id");

CREATE TABLE "booking_allocations" (
  "id" UUID NOT NULL,
  "booking_id" UUID NOT NULL,
  "slot_id" UUID NOT NULL,
  "inventory_quantity" INTEGER NOT NULL,
  "unit_price_paise" BIGINT NOT NULL,
  "sort_order" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "booking_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_allocations_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE,
  CONSTRAINT "booking_allocations_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "slots"("id") ON DELETE RESTRICT,
  CONSTRAINT "booking_allocations_inventory_quantity_check" CHECK ("inventory_quantity" > 0),
  CONSTRAINT "booking_allocations_unit_price_check" CHECK ("unit_price_paise" >= 0),
  CONSTRAINT "booking_allocations_booking_slot_key" UNIQUE ("booking_id", "slot_id")
);
CREATE INDEX "booking_allocations_slot_id_idx" ON "booking_allocations"("slot_id");

-- Preserve historical identity and prices without recalculating money.
INSERT INTO "booking_attempt_allocations" ("id", "attempt_id", "slot_id", "inventory_quantity", "unit_price_paise", "sort_order")
SELECT gen_random_uuid(), a."id", a."slot_id", a."quantity", s."price_paise", 0
FROM "booking_attempts" a JOIN "slots" s ON s."id" = a."slot_id";

INSERT INTO "booking_allocations" ("id", "booking_id", "slot_id", "inventory_quantity", "unit_price_paise", "sort_order")
SELECT gen_random_uuid(), b."id", b."slot_id", GREATEST(COALESCE(a."quantity", 1), 1), s."price_paise", 0
FROM "bookings" b
JOIN "slots" s ON s."id" = b."slot_id"
LEFT JOIN "booking_attempts" a ON a."id" = b."attempt_id";

ALTER TABLE "partner_venue_services" ADD CONSTRAINT "partner_venue_services_booking_config_version_check" CHECK ("booking_config_version" > 0);
ALTER TABLE "partner_venue_services" ADD CONSTRAINT "partner_venue_services_enabled_booking_config_check" CHECK (
  NOT "booking_config_enabled" OR (
    "charge_model" IS NOT NULL AND "booking_mode" IS NOT NULL AND
    "pricing_basis" IS NOT NULL AND "inventory_type" IS NOT NULL AND
    NULLIF(BTRIM("resource_type"), '') IS NOT NULL AND
    NULLIF(BTRIM("resource_label_singular"), '') IS NOT NULL AND
    NULLIF(BTRIM("resource_label_plural"), '') IS NOT NULL AND
    "resource_count" > 0 AND "min_participants" > 0 AND
    "max_participants" >= "min_participants" AND
    "max_participants_per_resource" > 0 AND
    "min_participants" <= "max_participants_per_resource" * "min_resource_quantity" AND
    "min_resource_quantity" > 0 AND
    "max_resource_quantity" >= "min_resource_quantity" AND
    "base_slot_minutes" > 0 AND "duration_increment_minutes" > 0 AND
    "billing_interval_minutes" > 0 AND
    ("booking_mode" <> 'SHARED_CAPACITY' OR "inventory_type" = 'PARTICIPANT')
  )
);
ALTER TABLE "partner_service_categories" ADD CONSTRAINT "partner_service_categories_booking_json_check" CHECK (
  jsonb_typeof("booking_config_defaults") = 'object' AND
  jsonb_typeof("booking_config_restrictions") = 'object'
);
ALTER TABLE "booking_attempts" ADD CONSTRAINT "booking_attempts_dynamic_counts_check" CHECK (("participant_count" IS NULL OR "participant_count" > 0) AND ("resource_quantity" IS NULL OR "resource_quantity" > 0) AND ("occurrence_quantity" IS NULL OR "occurrence_quantity" > 0) AND ("duration_minutes" IS NULL OR "duration_minutes" > 0));
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_dynamic_counts_check" CHECK (("participant_count" IS NULL OR "participant_count" > 0) AND ("resource_quantity" IS NULL OR "resource_quantity" > 0) AND ("occurrence_quantity" IS NULL OR "occurrence_quantity" > 0) AND ("duration_minutes" IS NULL OR "duration_minutes" > 0));
