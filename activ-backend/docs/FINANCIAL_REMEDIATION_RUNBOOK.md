# Financial remediation runbook

## Ownership and safe state

The Partner Backend is the only service allowed to run `prisma migrate deploy` against the shared database. The User API and financial worker use the same environment-specific database but never run migrations.

Keep these values until an approved Test-mode payout exercise:

```text
SETTLEMENT_PROVIDER=DISABLED
PAYOUT_AUTOMATION_ENABLED=false
PAYOUT_KILL_SWITCH=true
```

Staging/Test and production/Live must use separate databases, webhook secrets, Razorpay credentials, RazorpayX credentials, and Render services. `RAZORPAYX_MODE` must match the `rzp_test_` or `rzp_live_` key prefix; startup rejects a mismatch.

## Deployment order

1. Take and verify a database backup. Confirm the intended `DATABASE_URL` and `DIRECT_URL` identify the same environment without printing credentials.
2. Generate one stable 32-byte base64 `BANK_DATA_ENCRYPTION_KEY` and inject the same value into the Partner API and financial worker. Store it in the deployment secret manager.
3. Deploy the Partner Backend migration owner and run `npm run prisma:migrate:status`, then `npm run prisma:migrate:deploy`. After `20261207180000_financial_remediation`, the forward-only partner-scope migrations are `20261208120000_add_partner_policy_scope_enum` and `20261208121000_add_partner_policy_scope`.
4. Deploy the User API and financial worker with payout automation still disabled and the kill switch still enabled.
5. In an approved maintenance window, dry-run and then execute the explicit legacy-data conversion described below. It prints counts only. Verify no rows retain plaintext before considering the at-rest control complete.
6. Deploy Partner Admin and Partner Flutter clients. Register the RazorpayX webhook at `/api/v1/payments/webhook/razorpayx`; do not replace the Payment Gateway webhook.
7. Verify health, worker heartbeat, durable job leases, webhook inbox, open financial exceptions, held batches, and payout attempts before changing any payout control.

The migration is forward-only. A code rollback is safe for the financial worker while payouts remain disabled. Do not roll the Partner API back to a version that cannot read encrypted bank rows. Database rollback requires an approved restore or a separately reviewed data conversion; never edit or mark the migration rolled back after it has processed financial data.

## Approved Test-mode exercise

Use a staging database and Test credentials only. First use `SETTLEMENT_PROVIDER=FAKE` with `PAYOUT_FAKE_PROVIDER_ENABLED=true` to exercise batching and recovery without a provider call. For a RazorpayX Test-mode exercise, confirm the Test account number, funding, webhook secret, beneficiary behavior, and provider entitlements; set `SETTLEMENT_PROVIDER=RAZORPAYX`, leave `RAZORPAYX_MODE=TEST`, and change the automation/kill-switch values only for the approved exercise window. Restore the safe values immediately afterwards and reconcile every attempt by provider reference.

Never use production data for the Test exercise. Razorpay documents bank validation as unavailable in Test Mode, so Live bank validation remains a production-readiness gate.

## Bank encryption setup and guarded backfill

Generate a key locally and place it directly in the secret manager; do not paste its output into tickets or logs:

```sh
openssl rand -base64 32
```

Use the identical `BANK_DATA_ENCRYPTION_KEY` for the Partner API and the same-environment financial worker. Rotation order is: deploy the new key as `BANK_DATA_ENCRYPTION_KEY`, retain the old key temporarily as `BANK_DATA_ENCRYPTION_KEY_PREVIOUS`, re-encrypt in an approved operation, verify reads from both backends, then remove the previous key.

The backfill defaults to read-only dry-run and never prints account numbers or connection strings:

```sh
BANK_DATA_BACKFILL_DRY_RUN=true npm run bank-data:backfill-encryption
```

Execute only after reviewing the count and taking a backup:

```sh
ALLOW_BANK_DATA_BACKFILL=true BANK_DATA_BACKFILL_DRY_RUN=false npm run bank-data:backfill-encryption
```

Each row is updated with a compare-and-set predicate. A crash leaves completed rows encrypted and a rerun processes only remaining plaintext rows.

## Existing public bank-document migration

New cancelled cheques and non-avatar KYC documents are uploaded with Cloudinary delivery type `authenticated`. Existing `/upload/` objects remain public until an approved migration:

1. Back up `partner_bank_accounts` and inventory only configured-account Cloudinary URLs containing `/image/upload/` or `/raw/upload/`.
2. For each asset, use Cloudinary Rename with `type=upload`, `to_type=authenticated`, the same public ID and `invalidate=true`. Do not delete or replace the original bytes. Cloudinary notes that CDN invalidation may take several minutes.
3. Confirm the old unsigned URL returns 401/404 and a 120-second private download succeeds.
4. In a database transaction, compare-and-set the stored old URL to the returned `/authenticated/` URL. Record the bank-account ID, operator and timestamp outside any sensitive URL or account-number log.
5. If the operation stops after Cloudinary rename but before the database update, inspect the asset by public ID as delivery type `authenticated`, verify it, then perform the same compare-and-set update. Never rerun rename blindly and never delete the asset automatically.
6. Reinventory until no sensitive `/upload/` URL remains, then test admin access and audit events.

Cloudinary documents authenticated assets and time-limited signed downloads in its media access documentation. Keep the Partner API as the only signer; never expose the API secret to Flutter or Admin.

## Refund policy safe state

Set `REFUND_ENTITLEMENT_POLICY=MANUAL_REVIEW`. This is intentionally the only accepted value until Finance approves allocation of partial/full refunds across partner entitlement, commission, platform fees and discount funders. Refunds before allocation are excluded, ready batches are held, in-flight/unknown payouts raise critical exceptions without pretending cancellation, completed payouts require recovery review, and duplicate provider events remain idempotent.

## Decisions and external blockers

- Existing coupons migrate as `UNCLASSIFIED` and remain payout-ineligible until Finance assigns PLATFORM, PARTNER, or SHARED funding. Shared funding requires an approved partner basis-point share.
- Banking holidays are not seeded. An admin must enter approved dates and reasons through the audited financial-policy API.
- Finance must approve `PAYOUT_FUNDING_RESERVE_PAISE`, daily and partner payout limits, and the RazorpayX fee/tax reserve.
- Existing Cloudinary cheque objects remain ordinary delivery URLs until the controlled migration above is completed. New documents are authenticated and admin retrieval is authorized, audited, non-cacheable and signed for 120 seconds.
- Refund journals are deliberately payout-ineligible and refund-affected batches are held. Automated entitlement/commission allocation requires an approved accounting policy; unsupported configuration fails worker startup.
- Live Razorpay settlement-reconciliation access, RazorpayX Contacts/Fund Accounts/validation/payout entitlements, webhook delivery, funding source, UTR behavior, and reversal behavior require provider-side verification.
- Partner-level overrides are implemented independently for both policy types with proposed precedence venue, partner, city, global. Business approval remains required before production activation.
