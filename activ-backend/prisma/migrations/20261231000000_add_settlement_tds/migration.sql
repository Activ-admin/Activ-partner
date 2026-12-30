ALTER TABLE "settlement_batches"
  ADD COLUMN "gross_entitlement_paise" BIGINT,
  ADD COLUMN "tds_rate_bps" INTEGER,
  ADD COLUMN "tds_paise" BIGINT,
  ADD COLUMN "net_payout_paise" BIGINT;

-- Existing completed, failed, reversed and finalized batches are historical
-- records. They intentionally remain NULL and retain their recorded amount.
