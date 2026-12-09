-- The partner backend remains the sole migration owner for the shared database.
-- This migration is additive. In particular, captured_at is deliberately not
-- backfilled: old rows need evidence review before they can enter settlements.

ALTER TABLE "payments"
  ADD COLUMN "captured_at" TIMESTAMPTZ,
  ADD COLUMN "gateway_settled_at" TIMESTAMPTZ;

ALTER TABLE "venues"
  ADD COLUMN "financial_cutoff_minutes" SMALLINT NOT NULL DEFAULT 1260,
  ADD CONSTRAINT "venues_financial_cutoff_minutes_check"
    CHECK (financial_cutoff_minutes BETWEEN 0 AND 1439);

ALTER TABLE "partner_bank_accounts"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "beneficiary_approved_at" TIMESTAMPTZ,
  ADD CONSTRAINT "partner_bank_accounts_version_check" CHECK (version > 0);

UPDATE "partner_bank_accounts"
SET "beneficiary_approved_at" = "reviewed_at"
WHERE "status" = 'APPROVED' AND "reviewed_at" IS NOT NULL;

ALTER TABLE "partners"
  ADD COLUMN "payout_limit_paise" BIGINT,
  ADD CONSTRAINT "partners_payout_limit_paise_check"
    CHECK (payout_limit_paise IS NULL OR payout_limit_paise > 0);

CREATE OR REPLACE FUNCTION increment_bank_account_version()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.account_holder_name, NEW.bank_name, NEW.account_number, NEW.ifsc_code,
         NEW.upi_id) IS DISTINCT FROM
     ROW(OLD.account_holder_name, OLD.bank_name, OLD.account_number, OLD.ifsc_code,
         OLD.upi_id) THEN
    NEW.version := OLD.version + 1;
    NEW.beneficiary_approved_at := NULL;
  END IF;
  IF NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED' THEN
    NEW.beneficiary_approved_at := COALESCE(NEW.reviewed_at, now());
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION initialize_bank_account_approval()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'APPROVED' THEN
    NEW.beneficiary_approved_at := COALESCE(NEW.beneficiary_approved_at, NEW.reviewed_at, now());
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER partner_bank_account_approval_insert_trigger
BEFORE INSERT ON "partner_bank_accounts"
FOR EACH ROW EXECUTE FUNCTION initialize_bank_account_approval();

CREATE TRIGGER partner_bank_account_version_trigger
BEFORE UPDATE ON "partner_bank_accounts"
FOR EACH ROW EXECUTE FUNCTION increment_bank_account_version();

CREATE TABLE "financial_events" (
  "id" UUID PRIMARY KEY,
  "source_event_key" TEXT NOT NULL UNIQUE,
  "event_type" TEXT NOT NULL,
  "payment_id" UUID REFERENCES "payments"("id") ON DELETE RESTRICT,
  "refund_id" UUID REFERENCES "refunds"("id") ON DELETE RESTRICT,
  "booking_id" UUID REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "occurred_at" TIMESTAMPTZ NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED')),
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lease_expires_at" TIMESTAMPTZ,
  "claim_token" UUID,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "processed_at" TIMESTAMPTZ,
  CONSTRAINT "financial_events_processing_claim_check"
    CHECK ((status = 'PROCESSING') = (claim_token IS NOT NULL))
);
CREATE INDEX "financial_events_claim_idx"
  ON "financial_events"("status", "next_attempt_at", "lease_expires_at");

CREATE TABLE "financial_journal_entries" (
  "id" UUID PRIMARY KEY,
  "source_event_key" TEXT NOT NULL UNIQUE,
  "event_type" TEXT NOT NULL,
  "booking_id" UUID REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "payment_id" UUID REFERENCES "payments"("id") ON DELETE RESTRICT,
  "refund_id" UUID REFERENCES "refunds"("id") ON DELETE RESTRICT,
  "venue_id" UUID NOT NULL REFERENCES "venues"("id") ON DELETE RESTRICT,
  "partner_id" UUID NOT NULL REFERENCES "partners"("id") ON DELETE RESTRICT,
  "currency" CHAR(3) NOT NULL,
  "occurred_at" TIMESTAMPTZ NOT NULL,
  "capture_at" TIMESTAMPTZ,
  "discount_funding" TEXT NOT NULL DEFAULT 'UNCLASSIFIED',
  "tax_treatment" TEXT NOT NULL DEFAULT 'UNCLASSIFIED',
  "payout_eligible" BOOLEAN NOT NULL DEFAULT false,
  "exception_reason" TEXT,
  "policy_snapshot" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "financial_journal_eligibility_idx"
  ON "financial_journal_entries"("payout_eligible", "capture_at", "partner_id");
CREATE INDEX "financial_journal_venue_close_idx"
  ON "financial_journal_entries"("venue_id", "occurred_at");

CREATE TABLE "financial_postings" (
  "id" UUID PRIMARY KEY,
  "journal_entry_id" UUID NOT NULL REFERENCES "financial_journal_entries"("id") ON DELETE RESTRICT,
  "account" TEXT NOT NULL CHECK (account IN (
    'CUSTOMER_COLLECTION', 'PARTNER_GROSS', 'CUSTOMER_PLATFORM_FEE',
    'PARTNER_COMMISSION', 'PARTNER_ENTITLEMENT', 'GATEWAY_EXPENSE',
    'REFUND_ADJUSTMENT', 'SETTLEMENT_ALLOCATION', 'PAYOUT_EXPENSE',
    'COMPLETED_PAYOUT', 'REVERSAL', 'CHARGEBACK', 'RECOVERY_ADJUSTMENT'
  )),
  "amount_paise" BIGINT NOT NULL CHECK (amount_paise <> 0),
  "currency" CHAR(3) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "financial_postings_entry_idx" ON "financial_postings"("journal_entry_id");
CREATE INDEX "financial_postings_account_idx" ON "financial_postings"("account", "created_at");

CREATE OR REPLACE FUNCTION reject_financial_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'financial journal is immutable';
END $$;
CREATE TRIGGER financial_journal_immutable
BEFORE UPDATE OR DELETE ON "financial_journal_entries"
FOR EACH ROW EXECUTE FUNCTION reject_financial_mutation();
CREATE TRIGGER financial_postings_immutable
BEFORE UPDATE OR DELETE ON "financial_postings"
FOR EACH ROW EXECUTE FUNCTION reject_financial_mutation();

CREATE OR REPLACE FUNCTION assert_balanced_financial_entry()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target UUID;
BEGIN
  target := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);
  IF (SELECT COALESCE(sum(amount_paise), 0) FROM financial_postings
      WHERE journal_entry_id = target) <> 0 THEN
    RAISE EXCEPTION 'unbalanced financial journal entry %', target;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER financial_postings_balanced
AFTER INSERT ON "financial_postings"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_balanced_financial_entry();

CREATE TABLE "venue_financial_closings" (
  "id" UUID PRIMARY KEY,
  "venue_id" UUID NOT NULL REFERENCES "venues"("id") ON DELETE RESTRICT,
  "accounting_date" DATE NOT NULL,
  "version" INTEGER NOT NULL CHECK (version > 0),
  "cutoff_minutes" SMALLINT NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "gross_paise" BIGINT NOT NULL,
  "net_entitlement_paise" BIGINT NOT NULL,
  "is_adjustment" BOOLEAN NOT NULL DEFAULT false,
  "closed_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("venue_id", "accounting_date", "version", "currency")
);
CREATE TABLE "venue_financial_closing_entries" (
  "closing_id" UUID NOT NULL REFERENCES "venue_financial_closings"("id") ON DELETE RESTRICT,
  "journal_entry_id" UUID NOT NULL UNIQUE REFERENCES "financial_journal_entries"("id") ON DELETE RESTRICT,
  PRIMARY KEY ("closing_id", "journal_entry_id")
);

CREATE TABLE "banking_holidays" (
  "holiday_date" DATE PRIMARY KEY,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE "settlement_batches" (
  "id" UUID PRIMARY KEY,
  "idempotency_key" TEXT NOT NULL UNIQUE,
  "partner_id" UUID NOT NULL REFERENCES "partners"("id") ON DELETE RESTRICT,
  "bank_account_id" UUID NOT NULL REFERENCES "partner_bank_accounts"("id") ON DELETE RESTRICT,
  "bank_account_version" INTEGER NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "cycle_date" DATE NOT NULL,
  "provider" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'READY' CHECK (status IN (
    'READY', 'RESERVED', 'PROCESSING', 'UNKNOWN', 'COMPLETED', 'FAILED', 'REVERSED', 'HELD'
  )),
  "amount_paise" BIGINT NOT NULL CHECK (amount_paise > 0),
  "eligibility_at" TIMESTAMPTZ NOT NULL,
  "hold_reason" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "settlement_batches_status_idx" ON "settlement_batches"("status", "eligibility_at");

CREATE TABLE "settlement_allocations" (
  "id" UUID PRIMARY KEY,
  "batch_id" UUID NOT NULL REFERENCES "settlement_batches"("id") ON DELETE RESTRICT,
  "journal_entry_id" UUID NOT NULL UNIQUE REFERENCES "financial_journal_entries"("id") ON DELETE RESTRICT,
  "booking_id" UUID REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "venue_id" UUID NOT NULL REFERENCES "venues"("id") ON DELETE RESTRICT,
  "amount_paise" BIGINT NOT NULL CHECK (amount_paise > 0),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "settlement_allocations_batch_idx" ON "settlement_allocations"("batch_id");

CREATE TABLE "payout_attempts" (
  "id" UUID PRIMARY KEY,
  "batch_id" UUID NOT NULL REFERENCES "settlement_batches"("id") ON DELETE RESTRICT,
  "attempt_number" INTEGER NOT NULL CHECK (attempt_number > 0),
  "idempotency_key" TEXT NOT NULL UNIQUE,
  "provider" TEXT NOT NULL,
  "status" TEXT NOT NULL CHECK (status IN (
    'CREATED', 'REQUESTING', 'UNKNOWN', 'CONFIRMED', 'FAILED', 'REVERSED'
  )),
  "provider_reference" TEXT,
  "bank_utr" TEXT,
  "error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("batch_id", "attempt_number")
);

CREATE TABLE "financial_worker_jobs" (
  "job_key" TEXT PRIMARY KEY,
  "status" TEXT NOT NULL DEFAULT 'READY' CHECK (status IN ('READY', 'PROCESSING', 'FAILED')),
  "interval_seconds" INTEGER NOT NULL CHECK (interval_seconds >= 10),
  "next_run_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lease_expires_at" TIMESTAMPTZ,
  "claim_token" UUID,
  "claimed_by" TEXT,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "last_started_at" TIMESTAMPTZ,
  "last_succeeded_at" TIMESTAMPTZ,
  CONSTRAINT "financial_worker_jobs_processing_claim_check"
    CHECK ((status = 'PROCESSING') = (claim_token IS NOT NULL AND claimed_by IS NOT NULL))
);

INSERT INTO "financial_worker_jobs" (job_key, interval_seconds) VALUES
 ('financial-ledger-posting', 15), ('payment-reconciliation', 30),
 ('webhook-recovery', 30), ('refund-processing', 30),
 ('refund-reconciliation', 300), ('venue-daily-close', 60),
 ('settlement-eligibility', 300), ('settlement-batch-generation', 300),
 ('payout-execution', 60), ('payout-reconciliation', 300),
 ('financial-exception-monitoring', 300);

CREATE TABLE "financial_worker_heartbeats" (
  "worker_id" TEXT PRIMARY KEY,
  "started_at" TIMESTAMPTZ NOT NULL,
  "heartbeat_at" TIMESTAMPTZ NOT NULL,
  "version" TEXT NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE "financial_exceptions" (
  "id" UUID PRIMARY KEY,
  "exception_key" TEXT NOT NULL UNIQUE,
  "category" TEXT NOT NULL,
  "severity" TEXT NOT NULL CHECK (severity IN ('WARNING', 'CRITICAL')),
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "details" JSONB NOT NULL DEFAULT '{}',
  "status" TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "resolved_at" TIMESTAMPTZ
);
