ALTER TABLE "financial_policy_revisions"
  ADD COLUMN "partner_id" UUID;

ALTER TABLE "financial_policy_revisions"
  DROP CONSTRAINT "financial_policy_scope_target",
  ADD CONSTRAINT "financial_policy_scope_target" CHECK (
    ("scope" = 'GLOBAL' AND "country_code" IS NULL AND "state_code" IS NULL AND "city_code" IS NULL AND "partner_id" IS NULL AND "venue_id" IS NULL) OR
    ("scope" = 'CITY' AND "country_code" IS NOT NULL AND "state_code" IS NOT NULL AND "city_code" IS NOT NULL AND "partner_id" IS NULL AND "venue_id" IS NULL) OR
    ("scope" = 'PARTNER' AND "country_code" IS NULL AND "state_code" IS NULL AND "city_code" IS NULL AND "partner_id" IS NOT NULL AND "venue_id" IS NULL) OR
    ("scope" = 'VENUE' AND "country_code" IS NULL AND "state_code" IS NULL AND "city_code" IS NULL AND "partner_id" IS NULL AND "venue_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "financial_policy_partner_fk" FOREIGN KEY ("partner_id")
    REFERENCES "partners"("id") ON DELETE RESTRICT;

DROP INDEX "financial_policy_target_version_key";
CREATE UNIQUE INDEX "financial_policy_target_version_key"
  ON "financial_policy_revisions" (
    "policy_type", "scope", COALESCE("country_code", ''), COALESCE("state_code", ''),
    COALESCE("city_code", ''), COALESCE("partner_id"::text, ''),
    COALESCE("venue_id"::text, ''), "version"
  );

CREATE INDEX "financial_policy_partner_idx"
  ON "financial_policy_revisions" ("partner_id", "policy_type", "effective_from");

ALTER TABLE "financial_policy_revisions"
  ADD CONSTRAINT "financial_policy_partner_no_overlap"
  EXCLUDE USING gist (
    "policy_type" WITH =,
    "partner_id" WITH =,
    tsrange("effective_from", COALESCE("effective_to", 'infinity'::timestamp), '[)') WITH &&
  ) WHERE ("scope" = 'PARTNER' AND "cancelled_at" IS NULL);
