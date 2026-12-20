-- Forward-only correction for the existing platform-funded coupon ledger path.
-- Preserve the complete legacy account allow-list and add only the account
-- already emitted by the financial worker for PLATFORM coupon funding.
ALTER TABLE "financial_postings"
  DROP CONSTRAINT "financial_postings_account_check";

ALTER TABLE "financial_postings"
  ADD CONSTRAINT "financial_postings_account_check" CHECK (account IN (
    'CUSTOMER_COLLECTION', 'PARTNER_GROSS', 'CUSTOMER_PLATFORM_FEE',
    'PARTNER_COMMISSION', 'PARTNER_ENTITLEMENT', 'GATEWAY_EXPENSE',
    'REFUND_ADJUSTMENT', 'SETTLEMENT_ALLOCATION', 'PAYOUT_EXPENSE',
    'COMPLETED_PAYOUT', 'REVERSAL', 'CHARGEBACK', 'RECOVERY_ADJUSTMENT',
    'PLATFORM_DISCOUNT_FUNDING'
  ));
