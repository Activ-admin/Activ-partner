CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE "FinancialPolicyType" AS ENUM ('PARTNER_COMMISSION', 'CUSTOMER_PLATFORM_FEE');
CREATE TYPE "FinancialPolicyScope" AS ENUM ('GLOBAL', 'CITY', 'VENUE');

ALTER TYPE "RefundStatus" ADD VALUE IF NOT EXISTS 'PROCESSING' AFTER 'PENDING';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_REFUNDED' AFTER 'REFUND_PENDING';

ALTER TABLE "bookings"
  ADD COLUMN "financial_snapshot" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "refunds"
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "refunds_status_updated_at_idx" ON "refunds" ("status", "updated_at");

CREATE TABLE "financial_policy_revisions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "policy_type" "FinancialPolicyType" NOT NULL,
  "scope" "FinancialPolicyScope" NOT NULL,
  "country_code" TEXT,
  "state_code" TEXT,
  "city_code" TEXT,
  "venue_id" UUID,
  "rate_bps" INTEGER NOT NULL,
  "version" INTEGER NOT NULL,
  "effective_from" TIMESTAMP(3) NOT NULL,
  "effective_to" TIMESTAMP(3),
  "created_by" UUID,
  "reason" TEXT NOT NULL,
  "cancelled_at" TIMESTAMP(3),
  "cancelled_by" UUID,
  "cancel_reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financial_policy_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "financial_policy_rate_range" CHECK ("rate_bps" BETWEEN 0 AND 10000),
  CONSTRAINT "financial_policy_window" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  CONSTRAINT "financial_policy_scope_target" CHECK (
    ("scope" = 'GLOBAL' AND "country_code" IS NULL AND "state_code" IS NULL AND "city_code" IS NULL AND "venue_id" IS NULL) OR
    ("scope" = 'CITY' AND "country_code" IS NOT NULL AND "state_code" IS NOT NULL AND "city_code" IS NOT NULL AND "venue_id" IS NULL) OR
    ("scope" = 'VENUE' AND "country_code" IS NULL AND "state_code" IS NULL AND "city_code" IS NULL AND "venue_id" IS NOT NULL)
  ),
  CONSTRAINT "financial_policy_venue_fk" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "financial_policy_target_version_key"
  ON "financial_policy_revisions" (
    "policy_type", "scope", COALESCE("country_code", ''), COALESCE("state_code", ''),
    COALESCE("city_code", ''), COALESCE("venue_id"::text, ''), "version"
  );
CREATE INDEX "financial_policy_resolution_idx"
  ON "financial_policy_revisions" ("policy_type", "scope", "effective_from", "effective_to");
CREATE INDEX "financial_policy_city_idx"
  ON "financial_policy_revisions" ("country_code", "state_code", "city_code", "policy_type", "effective_from");
CREATE INDEX "financial_policy_venue_idx"
  ON "financial_policy_revisions" ("venue_id", "policy_type", "effective_from");

ALTER TABLE "financial_policy_revisions"
  ADD CONSTRAINT "financial_policy_global_no_overlap"
  EXCLUDE USING gist (
    "policy_type" WITH =,
    tsrange("effective_from", COALESCE("effective_to", 'infinity'::timestamp), '[)') WITH &&
  ) WHERE ("scope" = 'GLOBAL' AND "cancelled_at" IS NULL),
  ADD CONSTRAINT "financial_policy_city_no_overlap"
  EXCLUDE USING gist (
    "policy_type" WITH =,
    "country_code" WITH =,
    "state_code" WITH =,
    "city_code" WITH =,
    tsrange("effective_from", COALESCE("effective_to", 'infinity'::timestamp), '[)') WITH &&
  ) WHERE ("scope" = 'CITY' AND "cancelled_at" IS NULL),
  ADD CONSTRAINT "financial_policy_venue_no_overlap"
  EXCLUDE USING gist (
    "policy_type" WITH =,
    "venue_id" WITH =,
    tsrange("effective_from", COALESCE("effective_to", 'infinity'::timestamp), '[)') WITH &&
  ) WHERE ("scope" = 'VENUE' AND "cancelled_at" IS NULL);

CREATE TABLE "payment_webhook_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "payload_hash" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL,
  "processing_started_at" TIMESTAMP(3),
  "lease_expires_at" TIMESTAMP(3),
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMP(3),
  "error" TEXT,
  CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payment_webhook_events_provider_event_id_key"
  ON "payment_webhook_events" ("provider", "event_id");
CREATE INDEX "payment_webhook_events_status_received_at_idx"
  ON "payment_webhook_events" ("status", "received_at");
CREATE INDEX "payment_webhook_events_recovery_idx"
  ON "payment_webhook_events" ("status", "next_attempt_at", "lease_expires_at");

INSERT INTO "financial_policy_revisions"
  ("id", "policy_type", "scope", "rate_bps", "version", "effective_from", "reason")
VALUES
  ('10000000-0000-4000-8000-000000000001', 'PARTNER_COMMISSION', 'GLOBAL', 200, 1, '2026-12-02T00:00:00.000Z', 'Initial configurable global default'),
  ('10000000-0000-4000-8000-000000000002', 'CUSTOMER_PLATFORM_FEE', 'GLOBAL', 200, 1, '2026-12-02T00:00:00.000Z', 'Initial configurable global default');
