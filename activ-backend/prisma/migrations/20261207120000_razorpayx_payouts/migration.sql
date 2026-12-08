-- RazorpayX beneficiary and payout evidence. The partner backend remains the
-- sole migration owner for the shared database.
ALTER TABLE "partner_bank_accounts"
  ADD COLUMN "razorpayx_mode" TEXT,
  ADD COLUMN "razorpayx_contact_id" TEXT,
  ADD COLUMN "razorpayx_fund_account_id" TEXT,
  ADD COLUMN "razorpayx_validation_id" TEXT,
  ADD COLUMN "razorpayx_validation_status" TEXT,
  ADD COLUMN "razorpayx_validation_result" JSONB,
  ADD COLUMN "razorpayx_validated_at" TIMESTAMPTZ;

CREATE UNIQUE INDEX "partner_bank_accounts_razorpayx_mode_fund_account_key"
  ON "partner_bank_accounts" ("razorpayx_mode", "razorpayx_fund_account_id")
  WHERE "razorpayx_fund_account_id" IS NOT NULL;

ALTER TABLE "partner_bank_accounts"
  ADD CONSTRAINT "partner_bank_accounts_razorpayx_mode_check"
    CHECK ("razorpayx_mode" IS NULL OR "razorpayx_mode" IN ('TEST', 'LIVE'));

ALTER TABLE "payout_attempts"
  ADD COLUMN "provider_status" TEXT,
  ADD COLUMN "provider_event_at" TIMESTAMPTZ,
  ADD COLUMN "provider_payload" JSONB,
  ADD COLUMN "last_reconciled_at" TIMESTAMPTZ;

CREATE INDEX "payout_attempts_provider_reference_idx"
  ON "payout_attempts" ("provider", "provider_reference");
