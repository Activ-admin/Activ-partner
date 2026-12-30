ALTER TABLE "payment_webhook_events"
  ADD COLUMN "claim_token" UUID;

CREATE TABLE "gateway_settlement_reconciliation_checkpoints" (
  "provider_namespace" TEXT PRIMARY KEY,
  "reconcile_date" DATE NOT NULL,
  "skip" INTEGER NOT NULL DEFAULT 0,
  "lease_token" UUID,
  "lease_expires_at" TIMESTAMP(3),
  "last_success_at" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
