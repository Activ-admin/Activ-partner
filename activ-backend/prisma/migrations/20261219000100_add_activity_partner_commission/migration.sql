-- Phase 4: activity-scoped partner commission.
-- Additive only: existing revisions, IDs, rates and snapshots are unchanged.
ALTER TYPE "FinancialPolicyScope" ADD VALUE IF NOT EXISTS 'ACTIVITY' AFTER 'VENUE';

ALTER TABLE "financial_policy_revisions"
  ADD COLUMN "activity_id" UUID;

CREATE INDEX "financial_policy_revisions_venue_id_activity_id_policy_type_effective_from_idx"
  ON "financial_policy_revisions" ("venue_id", "activity_id", "policy_type", "effective_from");

ALTER TABLE "financial_policy_revisions"
  ADD CONSTRAINT "financial_policy_revisions_activity_id_fkey"
  FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "financial_policy_revisions"
  ADD CONSTRAINT "financial_policy_revisions_activity_scope_target_check"
  CHECK (("scope" = 'ACTIVITY' AND "venue_id" IS NOT NULL AND "activity_id" IS NOT NULL AND "partner_id" IS NULL AND "country_code" IS NULL AND "state_code" IS NULL AND "city_code" IS NULL) OR ("scope" <> 'ACTIVITY' AND "activity_id" IS NULL));
