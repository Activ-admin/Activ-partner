-- Phase 4.2: make activity-scoped partner commission database-safe.
-- Forward-only correction. Previously applied migrations remain untouched.

ALTER TABLE "financial_policy_revisions"
  DROP CONSTRAINT "financial_policy_revisions_activity_scope_target_check",
  DROP CONSTRAINT "financial_policy_scope_target";

ALTER TABLE "financial_policy_revisions"
  ADD CONSTRAINT "financial_policy_scope_target" CHECK (
    ("scope" = 'GLOBAL'
      AND "country_code" IS NULL AND "state_code" IS NULL
      AND "city_code" IS NULL AND "partner_id" IS NULL
      AND "venue_id" IS NULL AND "activity_id" IS NULL)
    OR
    ("scope" = 'CITY'
      AND "country_code" IS NOT NULL AND "state_code" IS NOT NULL
      AND "city_code" IS NOT NULL AND "partner_id" IS NULL
      AND "venue_id" IS NULL AND "activity_id" IS NULL)
    OR
    ("scope" = 'PARTNER'
      AND "country_code" IS NULL AND "state_code" IS NULL
      AND "city_code" IS NULL AND "partner_id" IS NOT NULL
      AND "venue_id" IS NULL AND "activity_id" IS NULL)
    OR
    ("scope" = 'VENUE'
      AND "country_code" IS NULL AND "state_code" IS NULL
      AND "city_code" IS NULL AND "partner_id" IS NULL
      AND "venue_id" IS NOT NULL AND "activity_id" IS NULL)
    OR
    ("scope" = 'ACTIVITY'
      AND "policy_type" = 'PARTNER_COMMISSION'
      AND "country_code" IS NULL AND "state_code" IS NULL
      AND "city_code" IS NULL AND "partner_id" IS NULL
      AND "venue_id" IS NOT NULL AND "activity_id" IS NOT NULL)
  );

DROP INDEX "financial_policy_target_version_key";

CREATE UNIQUE INDEX "financial_policy_target_version_key"
  ON "financial_policy_revisions" (
    "policy_type", "scope",
    COALESCE("country_code", ''),
    COALESCE("state_code", ''),
    COALESCE("city_code", ''),
    COALESCE("partner_id"::text, ''),
    COALESCE("venue_id"::text, ''),
    COALESCE("activity_id"::text, ''),
    "version"
  );

ALTER TABLE "financial_policy_revisions"
  ADD CONSTRAINT "financial_policy_activity_no_overlap"
  EXCLUDE USING gist (
    "policy_type" WITH =,
    "venue_id" WITH =,
    "activity_id" WITH =,
    tsrange(
      "effective_from",
      COALESCE("effective_to", 'infinity'::timestamp),
      '[)'
    ) WITH &&
  ) WHERE ("scope" = 'ACTIVITY' AND "cancelled_at" IS NULL);

-- The activity UUID must also be registered for the selected venue. Approval
-- status is intentionally checked by the application because this mapping is
-- a mutable workflow record; the FK preserves the historical identity and
-- prevents destructive removal of a referenced venue/activity mapping.
ALTER TABLE "financial_policy_revisions"
  ADD CONSTRAINT "financial_policy_venue_activity_fkey"
  FOREIGN KEY ("venue_id", "activity_id")
  REFERENCES "venue_activities"("venue_id", "activity_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
