# Legacy Financial Policy Reconciliation Plan

This document defines the controlled reconciliation required for legacy commission data. It is a plan only: it does not authorize database writes, migrations, or changes to historical booking snapshots.

## Inventory and source mapping

1. Export a read-only inventory of all legacy city commission rows and the 25 copied venue-level values currently known to exist. Record source table, source identifier, venue public reference, venue ID, partner ID, country/state/city codes, legacy rate, source timestamps, and whether the value was ever used by a paid booking.
2. Map each record to the canonical `financial_policy_revisions` fields: `policyType = PARTNER_COMMISSION`, `scopeType`, `venueId`, `partnerId`, `countryCode`, `stateCode`, `cityCode`, `rateBps`, `effectiveFrom`, and audit reason. Do not infer a venue, partner, city, or effective date when the source is incomplete.
3. Classify every row as exact match, duplicate, conflicting scope, orphaned target, malformed rate, or unavailable historical source. Unmatched values remain unavailable rather than becoming a guessed percentage.

## Approval and publication gates

- Finance and Partner Admin jointly approve the source-to-canonical mapping and every conflict resolution.
- Partner Admin is the only owner allowed to publish `PARTNER_COMMISSION` revisions. User Admin remains limited to `CUSTOMER_PLATFORM_FEE`.
- A proposed revision must have an explicit effective date and audit reason. The effective date must not rewrite a booking that already has a frozen financial snapshot.
- Publish in a disposable/staging database first, then verify venue, partner, city, precedence, zero-rate behavior, and revision history through the read APIs before any production change is considered.

## Historical protection and rollback

- Never recalculate paid, captured, settled, or ledger-posted bookings from the current policy. Historical reports must use the booking financial snapshot and may show `unavailable` when the original amount was not recorded.
- Keep the read-only legacy export, mapping file, approval evidence, and before/after revision inventory as rollback evidence.
- If a published mapping is wrong, cancel or supersede the revision with an audited correction. Do not delete policy history and do not mutate financial snapshots.
- Reconcile payout statements, partner entitlements, customer platform fees, and ledger totals after publication; any mismatch blocks rollout.

## Required verification cases

For a ₹1,000 future booking, verify independent policy scenarios at 0%, 5%, 10%, and 20%, including explicit zero, plus venue-over-partner-over-city-over-global precedence. Confirm the resolved revision ID and frozen amounts at quote, capture, ledger, payout report, and Partner App display boundaries.

## Activity-level interaction

Activity overrides are canonical `PARTNER_COMMISSION` revisions with `scope = ACTIVITY`, `venue_id`, and `activity_id`. Their precedence is activity, venue, approved partner, city, then global. Legacy city and venue records remain unchanged and continue to govern bookings until a separately approved activity or replacement revision becomes effective. No activity override may be inferred from the legacy 25 venue values or the six city records; an activity target requires an approved venue-activity relationship and an explicit audit-approved rate.
