# ACTIV Partner — Post-ZIP Stabilization Report

Date: 2026-12-18  
Repository: `/Users/lalitjangid/Projects/ACTIV/activ-partner-client`  
ZIP application base: `37df96e`  
No commit, push, deploy, migration, production-data write, or User-repository change was performed.

## Executive summary

The post-ZIP merge had several confirmed silent regressions. The most important was in Flutter booking management: API-provided commission, partner entitlement, and commission-rate fields had been replaced by a hard-coded `15%` calculation. That is restored.

Other confirmed fixes restore activity retry behavior, legacy activity filtering, the venue-wide-pause sibling conversion, the audited bank-account update guard, activity-review pagination compatibility, notification fixture dependencies, and Admin partner KYC/bank editor behavior.

The current Backend and Admin production checks are green. Flutter analysis has no analyzer errors, but the complete Flutter widget suite still has 47 failures. The repository is therefore not release-ready until the remaining Flutter failures are resolved or their expectations are formally reclassified after product review.

## Confirmed regressions fixed

| Severity | Location | Finding and surgical fix |
|---|---|---|
| Critical | `activ-frontend/lib/Screens/Home/ManageBookingsScreen.dart:104-143` | `partnerCommissionAmount`, `partnerEntitlement`, and `partnerCommissionRatePercent` were replaced by `total * .15`. Restored nullable API snapshot fields and financial detail display. |
| High | `activ-backend/src/modules/partners/partners.service.ts:429` | Admin partner update no longer rejected direct `bankAccounts` mutation. Restored the audited bank-account workflow guard. |
| High | `activ-backend/src/modules/venues/venues.service.ts:4562-4620` | Converting a venue-wide pause left sibling services active, allowing them to be republished when the venue resumed. Siblings are now explicitly marked inactive and their available future slots are paused. |
| High | `activ-frontend/lib/Screens/Home/Activities/ActivityManagementScreen.dart:102` | Venue `bookingAccept: false` was not treated as inactive in the partner activity screen. Restored the inactive notice while preserving partner slot configuration before admin go-live. |
| Medium | `activ-frontend/lib/Screens/Home/Activities/DirectBookSlotScreen.dart` | Retry action was absent after availability failure. Restored the Retry action. |
| Medium | `activ-frontend/lib/Screens/Home/ManageBookingsScreen.dart:469` | Services with an omitted status were excluded from booking aggregation. Restored compatibility with legacy API responses while still excluding inactive services. |
| Medium | `activ-frontend/lib/Screens/Home/ViewDocumentScreen.dart:65-73,185-191` | Selected-venue GST approval/document state could be lost or remain non-replaceable. Restored selected-venue scoping and enabled replacement when GST is approved but its document is absent. |
| Medium | `Activ-partner-admin/src/pages/venues/VenueDetail.tsx:423-433` | Availability disappeared when the API returned categories without a service projection. Restored the safe fallback while still excluding archived services. |
| Medium | `Activ-partner-admin/src/pages/partners/PartnerEditor.tsx:226,348-356,402-410,560` | KYC status and bank workflow affordances were silently removed. Restored verification status, save guards, and Bank Approvals guidance. |
| Medium | `activ-backend/src/modules/venues/venues.service.ts:66-83,5549-5630` | Restored the booking-configuration category contract helper and `$queryRaw`-optional activity-review pagination path. The production venue filter remains included. |

## Tests and fixture corrections

The following were test-harness contract issues, not production fallbacks: missing `notificationsService` mocks, missing `partner_users.findUnique`, pending-partner fixtures without `reviewed_at`, and an activity-review assertion that omitted the production-required deleted-venue filter. These fixtures/assertions were corrected after inspecting the implementation.

The activity visibility test now models updates by sibling ID, matching the production transaction semantics.

## Verification results

### Backend

- `npx prisma validate`: passed.
- `npm run prisma:generate`: passed.
- `npm run build`: passed.
- Full Jest: **113 suites passed; 955 passed, 40 skipped, 995 total**.
- Financial/booking safety suites passed, including commission, payment verification, normalized payment workflow, holds, slot capacity, allocation/reschedule, crypto, and Razorpay adapter tests.
- Disposable PostgreSQL 17.12 harness: **7 suites passed; 33 tests passed**. Synthetic schema rehearsal, additive migration application, and repeated deployment verification passed. The temporary cluster was stopped after the run.

### Admin

- `npm run build`: passed.
- Node utility tests: **85/85 passed**.
- Vitest application suite excluding `.cjs` utility files: **63/63 passed**.
- The package test command incorrectly sends `.cjs` utility files to Vitest; those files are not Vitest suites and are already covered by the separate Node run.

### Flutter

- `flutter pub get`: passed.
- `flutter analyze`: no analyzer errors; 475 existing warnings/info diagnostics remain.
- Full Flutter tests: 464 passed, 8 skipped, 47 failed.
- Focused booking retry, manager booking filters, and activity inactive-status regressions pass after the fixes.

Remaining failures are concentrated in activity edit/slot-validation flows, team-management UI states, GST/document presentation expectations, onboarding flows, and several older interaction tests. They must be resolved before release; no failure was hidden or disabled.

## Database and financial protection

- Current migrations: 44.
- Backup migrations: 44.
- SHA-256 migration checksum mismatches: **0**.
- Existing Prisma schema was preserved; no migration SQL was edited.
- No migration command or production database write was executed.
- Existing financial writers, payment holds, booking snapshots, idempotency, payout/bank verification, and integer-paise code were retained and covered by the passing Backend regression suites.

## Functionality verified intact

Inspected and verified in the current implementation:

- Admin venue go-live gating and partner-side slot requirement (`venues.service.ts:1366`).
- Activity approval sets approved activities active and synchronizes legacy visibility.
- Consumer catalogue requires published venue plus `booking_accept: true`.
- GST approval writes both verification request and partner business-profile document URL (`partners.service.ts:831-886`).
- Aadhaar and PAN remain required as paired onboarding documents; GST remains optional for onboarding.
- Email delivery retry implementation and approval-email tests: 34 targeted tests passed.
- Booking capacity, holds, payment capture, commission, payout, bank encryption, and settlement safety suites passed.

## Remaining release blockers

1. Resolve the 47 Flutter test failures, beginning with `business_verification_test.dart`, activity slot/edit flows, and team management.
2. Decide whether the hidden Booking Configuration action must retain a callable Flutter configuration path. The visible quick-action row remains hidden as requested, but the ZIP base removed much of the prior configuration UI; this requires product confirmation before restoring any UI.
3. Run Android release and iOS validation if signing/build toolchains are available.

## Final state

The worktree remains uncommitted and unpushed. The ZIP source and backup remain untouched. Migration checksums are unchanged. Backend and Admin are ready for a further controlled review; Flutter is not yet release-ready because of the remaining test failures.
