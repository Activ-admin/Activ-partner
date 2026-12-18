# ACTIV Partner ZIP Integration Report

Date: 2026-12-18

## Result

The supplied ZIP was extracted and used as the application base inside the existing Partner repository. The repository was not reset, committed, pushed, deployed, or connected to the production database.

The final tree is **not ready for deployment** because the supplied ZIP contained unresolved conflict markers and its included Backend/Admin/Flutter test suites do not pass after replacement. The source test conflict was resolved from the pre-replacement backup; production Admin and Backend builds do pass.

## Source and backup

* ZIP: `/Users/lalitjangid/Projects/ACTIV/Activ-partner.zip`
* Extracted source: `/private/tmp/activ-partner-zip-Lvwbkg/Activ-partner`
* ZIP source HEAD: `37df96ec9f2c3eeda105e9701ef357d6bfc1ec70`
* Full pre-replacement backup: `/Users/lalitjangid/Projects/ACTIV/activ-partner-client-backup-before-zip-20261218`
* Git backup branch: `backup/pre-zip-integration-20261218`
* Current branch/HEAD: `main` / `fca23ad01a613c4503f2d18a6a7c83da6261ca73`
* `origin/main` remains at the same HEAD.

The backup includes the complete pre-replacement repository, `.git`, ignored environment files, credentials/signing files, committed history, and the pre-existing uncommitted worktree. Existing stashes were not changed.

## ZIP structure verification

The nested `Activ-partner/` root was detected successfully. All required components were present:

* `Activ-partner-admin`
* `activ-backend`
* `activ-frontend`

The ZIP also contained its own `.git`; that nested Git directory was not copied over the existing repository Git directory.

## Replacement summary

The three component directories were synchronized from the ZIP with deletion enabled, excluding Git metadata, dependency caches, build output, environment files, signing files, and Prisma migrations/schema until protected overlays were restored.

The pre-ZIP tree had three component files absent from the extracted source and they were removed:

* `activ-frontend/integration_test/partner_activity_booking_test.dart`
* `activ-frontend/ios/Runner.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved`
* `activ-frontend/ios/Runner.xcworkspace/xcshareddata/swiftpm/Package.resolved`

The component trees otherwise contain the ZIP application source plus the explicitly retained financial/database compatibility files listed below. Build/dependency output is excluded from source counts.

## Retained T+2 and financial functionality

The following current financial implementation was selectively retained rather than overlaying the whole old repository:

* Prisma schema and all current financial, coupon, dynamic-booking and booking-allocation structures.
* All 44 current migration SQL files.
* Commission calculation and commission service changes.
* Financial policy service, configuration and tests.
* Bank-account service and tests, including encrypted account handling.
* Normalized booking payment/hold/expiry safety writers and tests.
* Admin transaction service/tests and financial transaction UI updates.
* Payout service/tests, payout-history integration test and Flutter payout screen.
* Flutter bank-account screen and dependency manifests.
* `FINANCIAL_POLICY_DEPLOYMENT.md` and `render.yaml`.

The application base for non-financial functionality is the extracted ZIP. Current dynamic booking runtime code was not wholesale overlaid; only the booking/payment safety writers and database structures required for financial compatibility were retained. This avoids retaining the entire older application merely because it contains financial code.

## Database protection

The ZIP contained 42 migration SQL files. The pre-existing repository contained 44. The final repository contains all 44 pre-existing migration files.

SHA-256 comparison of every pre-replacement migration against the final migration returned **0 mismatches**. No migration command was run. No Prisma migrate, reset, seed, production-data write, or Supabase operation was executed.

The pre-existing `.env`, signing and platform credential files were restored from the backup. SHA-256/content comparison returned **0 mismatches** for the protected files checked.

## Dependency and build results

* Backend `npm ci --ignore-scripts`: passed.
* Admin `npm ci --ignore-scripts`: passed.
* Flutter `flutter pub get`: passed after allowing Flutter to update its SDK cache.
* Backend Prisma generation: passed.
* Backend production build: passed.
* Admin production build: passed.

Admin build emitted only the existing Vite large-chunk warning.

## Test results and blockers

### Admin

`npm test` failed in 2 venue schedule tests with 11 failing assertions. The tests expect accessible schedule regions named `Basketball availability`; the ZIP-base `VenueDetail` output exposes no such schedule region. The failure is in the supplied ZIP/base integration state and was not hidden or bypassed.

### Backend

`npm test -- --runInBand` failed. Important blockers include:

* The ZIP supplied `approval-email-retry.spec.ts` with unresolved markers at lines 52-59 and 136-169. Those markers were resolved by combining the two pre-existing test branches; no production code was changed for this resolution:

  `<<<<<<< Updated upstream`, `=======`, `>>>>>>> Stashed changes`

* `booking-config-approval.spec.ts` imports `assertCategoryApprovesBookingConfig`, which is absent from the ZIP-base `venues.service.ts`.
* Several fixtures do not provide `notificationsService`, while the ZIP-base `VenuesService` calls it during legal, availability, admin update and deletion flows.
* Several admin-detail tests attempt to bind `127.0.0.1`, which is blocked by the execution sandbox.
* Activity approval fixtures do not provide `$queryRaw`, although the ZIP-base service uses it for ordered pagination.
* A team authentication fixture lacks `partner_users.findUnique`.

After resolving the source test conflict, the focused `approval-email-retry.spec.ts` suite passes: 34 tests passed.

The remaining test and contract failures are hard release blockers and must be resolved before any commit or deployment.

### Flutter

`flutter analyze` and `flutter test` were run. The test run completed with **50+ failures** across activity management, team management, direct booking, business verification/GST, and related UI flows. Examples include missing “Booking management” controls, missing “Retry” UI, missing GST states, and absent expected customer/filter content.

The failures show that the supplied ZIP application source and its checked-in Flutter tests are not a passing release pair. No test was disabled or edited to manufacture a pass.

## Remaining differences from ZIP

The remaining differences are intentional compatibility overlays:

1. 44 pre-existing migration SQL files and the current Prisma schema.
2. Current T+2/financial services, payment safety writers, tests, screens and deployment configuration listed above.
3. Existing environment/signing/credential files.
4. The pre-existing `SEMANTIC_MERGE_AUDIT.md` report.
5. Generated dependency/build output created by verification commands.

The current Git worktree is intentionally uncommitted for review. No changes were pushed.

## Required blockers before manual deployment

1. Review and retain the resolved `activ-backend/src/modules/venues/approval-email-retry.spec.ts` test merge.
2. Decide whether the ZIP or current test contract is authoritative for Admin venue schedule accessibility and Flutter activity/team/GST UI.
3. Reconcile the ZIP-base Backend service contracts with its fixtures (`notificationsService`, `$queryRaw`, team delegates and booking configuration exports).
4. Re-run all Backend, Admin and Flutter tests after reconciliation.
5. Run isolated PostgreSQL integration and T+2 regression tests against a non-production database.
6. Perform API compatibility checks against the existing User Backend financial worker.
7. Review the final diff and only then manually commit/push/deploy.

## Final safety status

* No commit created.
* No push performed.
* No deployment performed.
* No database migration executed.
* No production data modified.
* User Backend, User Admin and User Flutter repositories were not modified.
* Full rollback is available from the filesystem backup and Git backup branch.
