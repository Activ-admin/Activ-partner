ALTER TABLE "settlement_batches"
  ADD COLUMN "finalization_cutoff_at" TIMESTAMP(3),
  ADD COLUMN "finalized_at" TIMESTAMP(3),
  ADD COLUMN "closing_evidence" JSONB;

CREATE INDEX "settlement_batches_finalization_idx"
  ON "settlement_batches" ("finalized_at", "finalization_cutoff_at");
