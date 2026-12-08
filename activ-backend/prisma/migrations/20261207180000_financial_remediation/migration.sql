-- Forward-only remediation for settlement evidence, immutable beneficiaries,
-- recoverable allocations, explicit coupon funding and audited holidays.

ALTER TABLE "partner_bank_accounts"
  ADD COLUMN "account_number_ciphertext" TEXT,
  ADD COLUMN "account_number_last4" CHAR(4);
UPDATE "partner_bank_accounts"
SET account_number_last4 = right(account_number, 4)
WHERE account_number IS NOT NULL;
ALTER TABLE "partner_bank_accounts"
  ALTER COLUMN "account_number" DROP NOT NULL,
  ADD CONSTRAINT "partner_bank_accounts_number_storage_check" CHECK (
    (account_number IS NOT NULL OR account_number_ciphertext IS NOT NULL)
    AND account_number_last4 ~ '^[0-9]{4}$'
    AND (account_number IS NULL OR right(account_number, 4) = account_number_last4)
  );

ALTER TABLE "payments"
  ADD COLUMN "gateway_settlement_id" TEXT,
  ADD COLUMN "gateway_settlement_utr" TEXT,
  ADD COLUMN "gateway_settlement_evidence" JSONB;
CREATE INDEX "payments_gateway_settlement_id_idx"
  ON "payments" ("gateway_settlement_id") WHERE "gateway_settlement_id" IS NOT NULL;

ALTER TABLE "coupons"
  ADD COLUMN "discount_funding" TEXT NOT NULL DEFAULT 'UNCLASSIFIED',
  ADD COLUMN "partner_funding_bps" SMALLINT,
  ADD CONSTRAINT "coupons_discount_funding_check"
    CHECK (discount_funding IN ('UNCLASSIFIED', 'PLATFORM', 'PARTNER', 'SHARED')),
  ADD CONSTRAINT "coupons_partner_funding_bps_check"
    CHECK (
      (discount_funding = 'SHARED' AND partner_funding_bps BETWEEN 1 AND 9999) OR
      (discount_funding <> 'SHARED' AND partner_funding_bps IS NULL)
    );

CREATE TABLE "razorpayx_beneficiaries" (
  "id" UUID PRIMARY KEY,
  "bank_account_id" UUID NOT NULL REFERENCES "partner_bank_accounts"("id") ON DELETE RESTRICT,
  "bank_account_version" INTEGER NOT NULL CHECK (bank_account_version > 0),
  "mode" TEXT NOT NULL CHECK (mode IN ('TEST', 'LIVE')),
  "contact_id" TEXT,
  "fund_account_id" TEXT,
  "validation_id" TEXT,
  "validation_status" TEXT,
  "validation_result" JSONB,
  "validated_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("bank_account_id", "bank_account_version", "mode"),
  UNIQUE ("mode", "fund_account_id")
);

INSERT INTO "razorpayx_beneficiaries"
  (id, bank_account_id, bank_account_version, mode, contact_id, fund_account_id,
   validation_id, validation_status, validation_result, validated_at)
SELECT gen_random_uuid(), id, version, razorpayx_mode, razorpayx_contact_id,
  razorpayx_fund_account_id, razorpayx_validation_id,
  razorpayx_validation_status, razorpayx_validation_result, razorpayx_validated_at
FROM "partner_bank_accounts"
WHERE razorpayx_mode IS NOT NULL
ON CONFLICT (bank_account_id, bank_account_version, mode) DO NOTHING;

ALTER TABLE "settlement_allocations"
  ADD COLUMN "recovered_at" TIMESTAMPTZ,
  ADD COLUMN "recovery_reason" TEXT,
  ADD COLUMN "recovered_by_attempt_id" UUID REFERENCES "payout_attempts"("id") ON DELETE RESTRICT;
ALTER TABLE "settlement_allocations"
  DROP CONSTRAINT "settlement_allocations_journal_entry_id_key";
CREATE UNIQUE INDEX "settlement_allocations_active_journal_key"
  ON "settlement_allocations" ("journal_entry_id") WHERE "recovered_at" IS NULL;

-- Existing data may predate the one-primary-account rule. Retain the current
-- primary when present; otherwise choose the most recently reviewed approval.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY partner_id
    ORDER BY is_primary DESC, reviewed_at DESC NULLS LAST, created_at DESC, id DESC
  ) AS position
  FROM partner_bank_accounts
  WHERE status = 'APPROVED'
)
UPDATE partner_bank_accounts bank
SET is_primary = (ranked.position = 1), updated_at = now()
FROM ranked WHERE bank.id = ranked.id
  AND bank.is_primary IS DISTINCT FROM (ranked.position = 1);

ALTER TABLE "banking_holidays"
  ADD COLUMN "reason" TEXT NOT NULL DEFAULT 'Imported banking holiday',
  ADD COLUMN "created_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  ADD COLUMN "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION increment_bank_account_version()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.account_holder_name, NEW.bank_name, NEW.ifsc_code, NEW.upi_id,
         NEW.account_number_last4) IS DISTINCT FROM
     ROW(OLD.account_holder_name, OLD.bank_name, OLD.ifsc_code, OLD.upi_id,
         OLD.account_number_last4)
     OR (
       ROW(NEW.account_number, NEW.account_number_ciphertext) IS DISTINCT FROM
       ROW(OLD.account_number, OLD.account_number_ciphertext)
       AND NOT (
         OLD.account_number IS NOT NULL
         AND OLD.account_number_ciphertext IS NULL
         AND NEW.account_number IS NULL
         AND NEW.account_number_ciphertext IS NOT NULL
         AND right(OLD.account_number, 4) = NEW.account_number_last4
       )
     ) THEN
    NEW.version := OLD.version + 1;
    NEW.beneficiary_approved_at := NULL;
    NEW.razorpayx_mode := NULL;
    NEW.razorpayx_contact_id := NULL;
    NEW.razorpayx_fund_account_id := NULL;
    NEW.razorpayx_validation_id := NULL;
    NEW.razorpayx_validation_status := NULL;
    NEW.razorpayx_validation_result := NULL;
    NEW.razorpayx_validated_at := NULL;
    IF OLD.status = 'APPROVED' THEN
      NEW.status := 'UNDER_REVIEW';
      NEW.is_primary := false;
      NEW.reviewed_by := NULL;
      NEW.reviewed_at := NULL;
    END IF;
  END IF;
  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    NEW.beneficiary_approved_at := COALESCE(NEW.reviewed_at, now());
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION partner_bank_payout_eligible(
  selected_partner UUID, selected_bank UUID, selected_version INTEGER
) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM partners p
    JOIN partner_business_profiles profile ON profile.partner_id = p.id
    JOIN partner_bank_accounts bank ON bank.partner_id = p.id
    WHERE p.id = selected_partner AND p.status = 'ACTIVE'
      AND profile.kyc_status = 'APPROVED'
      AND bank.id = selected_bank AND bank.version = selected_version
      AND bank.status = 'APPROVED' AND bank.is_primary = true
      AND bank.beneficiary_approved_at IS NOT NULL
  )
$$;

UPDATE "financial_worker_jobs" SET interval_seconds = 300
WHERE job_key = 'payment-reconciliation';
