-- Forward-only GST extension. Preserve every Phase 4 account and add only the
-- two immutable GST liability classifications emitted by the worker.
ALTER TABLE "financial_postings"
  DROP CONSTRAINT "financial_postings_account_check";

ALTER TABLE "financial_postings"
  ADD CONSTRAINT "financial_postings_account_check" CHECK (account IN (
    'CUSTOMER_COLLECTION', 'PARTNER_GROSS', 'CUSTOMER_PLATFORM_FEE',
    'PARTNER_COMMISSION', 'PARTNER_ENTITLEMENT', 'GATEWAY_EXPENSE',
    'REFUND_ADJUSTMENT', 'SETTLEMENT_ALLOCATION', 'PAYOUT_EXPENSE',
    'COMPLETED_PAYOUT', 'REVERSAL', 'CHARGEBACK', 'RECOVERY_ADJUSTMENT',
    'PLATFORM_DISCOUNT_FUNDING', 'GST_ON_PARTNER_COMMISSION',
    'GST_ON_PLATFORM_FEE'
  ));
