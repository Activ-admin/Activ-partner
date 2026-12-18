# ACTIV Partner — Semantic Merge Regression Audit

Audit date: 2026-12-18  
Repository: `activ-partner-client`  
Audit scope: read-only inspection of the current tree at `fca23ad`, commits `ee15922`, `b440109`, `949a177`, `b5d6fe5`, and relevant earlier feature commits. No application code, migration, database, production data, branch history, or deployment was changed by this audit.

## Executive summary

The merge itself did not drop the incoming `949a177` feature. `b5d6fe5` contains the incoming partner-logo binary, and the current mail implementation still attaches it as `cid:activ-partner-logo` and references that CID in the HTML template.

The 123-file implementation is `b440109`; it is the first-parent content of the merge. The important semantic changes are therefore in `ee15922..b440109`, not in the merge conflict machinery. The current implementation preserves the intended two-step publishing model: activity approval makes the activity approved/active, while only the admin live action sets venue `booking_accept=true`; the public user query requires both venue live and an approved active activity.

One confirmed regression was found:

* **High — financial:** `FLAT` walk-in pricing multiplies by `resourceQuantity` in `venues.service.ts:6470-6472`. `PER_PERSON` and `PER_UNIT` have explicit branches, but the `FLAT` fallback returns `base * resourceQuantity`, so a flat booking for two resources is charged twice. The surgical fix is to return `base` for `FLAT`, with tests for all three charge models and `resourceQuantity > 1`.

The occupancy rewrite is not automatically a regression. The new path uses the persisted `booked_quantity` counter plus active holds and reserved walk-ins, while the old helper reconstructed occupancy from booking rows. The payment writer increments `booked_quantity`, and the hold/payment paths lock slot rows. However, the repository does not prove that every historical/legacy booking has a reconciled counter, nor does it test mixed legacy rows, participant inventory, resource inventory, and walk-ins together. This is classified as **potential regression requiring targeted testing**, not as confirmed loss.

## Commit comparison

| Commit/range | Observed content | Semantic conclusion |
|---|---|---|
| `ee15922` | Date-ordered activity approval query and fallback ordering; common baseline | Current ordering implementation remains in `venues.service.ts:5728-5790` and admin UI sorts by submitted/updated/created date in `ActivityApprovalList.tsx:71-75`. |
| `b440109` | Exactly 123 changed files, 2,343 additions, 684 deletions; dynamic booking/configuration, approval flow, admin and Flutter changes | This is the substantive implementation under audit. |
| `949a177` | One binary change: `activ-backend/src/modules/mail/templates/assets/activ-partner-logo.png` | Incoming feature is present in the merge/current tree. |
| `b5d6fe5` | Merge of `b440109` and `949a177`; first-parent diff is the logo only | No silent loss of the incoming logo was found. |
| `b5d6fe5..fca23ad` | Ten working-tree/HEAD changes related to GST projection, commission fallback, activity status, and UI row hiding | These are post-merge changes and were inspected separately; they are not attributed to the merge. |

The direct `b440109..949a177` diff is not a valid loss test because the two commits are sibling branches from the common baseline. The merge result and each parent were compared instead.

The 123-file review covered the production groups changed by `b440109`: backend schema/configuration and modules; admin API/pages/types/tests; Flutter API/session/auth, onboarding, activity management, direct booking, documents, bank account, payout, notification, booking and venue screens; and the associated tests. Migration SQL was inspected as source history only and was not executed or changed.

## Confirmed regression

### 1. Flat walk-in pricing is multiplied by resource quantity — High

Current evidence:

```text
activ-backend/src/modules/venues/venues.service.ts:6464-6472
  if (service.charge_model === "PER_PERSON") return base * participantCount;
  if (service.charge_model === "PER_UNIT") return base * resourceQuantity;
  return base * resourceQuantity;
```

The DTO and Prisma enum define the third model as `FLAT` (`add-venue-service.dto.ts:57`, `schema.prisma:1115-1118`). A flat price is therefore multiplied when `resourceQuantity` is greater than one. The pre-dynamic implementation in `ee15922` returned the selected availability rate directly; the new branch added the multiplication in `ee15922..b440109`.

Impact: partner walk-in charges can be overstated, affecting customer charges, partner earnings and commission calculations. Recommended surgical fix: make the final branch `return base;`; add unit/integration coverage for flat, per-person, per-unit, hourly and multi-resource cases.

## Potential business-logic regressions requiring targeted testing

### 2. Occupancy counter versus reservation-row reconstruction — High test priority

The old `venues.service.ts` path called `effectiveSlotOccupancy()` from `bookings/slot-capacity.ts`; that helper counted confirmed/pending booking rows, unlinked active attempts and reserved walk-ins while deliberately excluding `booked_quantity` to avoid double counting. The new path at `venues.service.ts:6379-6425` reads allocation holds, reserved walk-ins, and adds `normalizedSlot.booked_quantity`.

The change is internally consistent with the current payment writer: `normalized-booking-payment.service.ts:117-141` checks and increments `booked_quantity`, while `slot-capacity.ts:17-24` and `slot-capacity-coordinator.ts:19-27` document the counter/row separation. It is not proven safe for historical rows whose counter is stale or zero, nor for mixed old/new booking records. The current code also uses `resource_quantity` for resource inventory and `participant_count` for participant inventory (`venues.service.ts:6417-6425`), which is correct only if all old rows have those quantities populated.

Required tests: confirmed booking with counter; pending booking with no counter; expired and active holds; linked and unlinked attempts; participant inventory; resource inventory; reserved walk-in; cancelled walk-in; stale counter; and simultaneous partner walk-in plus customer payment.

### 3. Legacy capacity and resource/court fallback — Medium

Legacy services enter the normalized capacity branch whenever `facility_id` exists. The capacity is `normalizedSlot.capacity` for participant inventory, otherwise `service.resource_count ?? courtCount` (`venues.service.ts:6421-6425`). The legacy ACTIV-booking fallback separately compares overlapping bookings against `courtCount` only (`venues.service.ts:6474-6493`). If a legacy service has a non-null dynamic `resource_count` but its actual onboarding court count differs, these two branches can disagree. This is a targeted-test finding, not a confirmed production defect.

Required tests: booking configuration disabled with two and four onboarding courts, null/non-null resource count, normalized slots present/absent, overlapping multi-slot bookings, and mixed walk-ins.

### 4. Walk-in quantity validation and legacy behavior — Medium

Configured services validate participant and resource ranges (`venues.service.ts:6267-6278`), while legacy services default both quantities to one and skip those range checks. All requests are now required to be temporally continuous (`venues.service.ts:6294-6299`), including legacy services. This is an intentional dynamic-booking behavior introduced by `b440109`, but it changes the old legacy contract and needs explicit regression coverage. Also test null/zero/non-integer quantities at the DTO boundary and old rows with null quantity fields.

### 5. Configuration version and concurrent configuration changes — Medium

Operational configuration mutations increment `booking_config_version` (`venues.service.ts:3907-3934`) and lock the service row before checking future bookings and active holds (`venues.service.ts:3961-3988`). This protects concurrent configuration writers, but the transaction does not acquire the same service lock in the hold/payment writers; the safety claim therefore needs a real concurrent test. Also test whether submitting unchanged configuration fields should increment the version, since `configKeys.some(...)` treats supplied values as a mutation even when the value is unchanged.

### 6. Allocation-based end times — Verified implementation, test still required

The management response uses the last allocated slot end time, falling back to the legacy slot (`venues.service.ts:4701-4706`). The availability grid also expands `booking_allocations` before calculating overlap (`venues.service.ts:6047-6057`). This preserves multi-slot booking end times, but requires an integration test with non-contiguous rejection and a contiguous multi-slot allocation.

### 7. Activity sibling pause conversion — Potential state-transition risk

When a venue-wide pause is detected, the selected activity-management transaction converts every currently active approved sibling to `is_active=false`, records paused slots, reopens the venue, and later applies the selected activity’s requested active state (`venues.service.ts:4774-4825`, `4971-5015`). This is deliberate compatibility logic, not a merge loss. Test a venue with three activities, resume one, pause one, repeat the operation, and verify that previously paused siblings do not get reopened or have their pause records duplicated.

## Approval, live venue, user-app visibility, and quick actions

The current flow matches the requested business sequence:

1. Activity approval: `processActivityApproval()` accepts only `PENDING`, sets `APPROVED`, records reviewer/timestamps, and sets `is_active=true` (`venues.service.ts:5813-5851`).
2. Venue approval does not implicitly publish it to users: `approveVenueAtomically()` sets the venue to `PUBLISHED` but records `liveByAdmin:false` for a normal approval and mirrors activity visibility (`venues.service.ts:3315-3340`).
3. Admin live action: `makeLive()` requires `PUBLISHED`, partner identity/KYC prerequisites, approved bank account and configured availability, then sets `booking_accept=true` and `liveByAdmin=true` (`venues.service.ts:1364-1457`).
4. Partner cannot bypass admin live: `pauseBookings()` rejects a partner attempt to turn booking acceptance on unless `liveReady` and `liveByAdmin=true` (`venues.service.ts:1318-1328`).
5. User visibility: `syncLegacyActivityVisibility()` requires `PUBLISHED`, venue `booking_accept=true`, and an approved active service before marking the consumer projection approved (`activity-visibility.ts:6-21`). Public venue queries require the same venue and service conditions (`venues.service.ts:1606-1615`).
6. Quick actions: current Flutter `ActivityManagementScreen.dart` no longer renders the “Booking Configuration” action, while the underlying configuration method/backend remains. This is a UI-only hide; no functionality or API route was removed.

This is verified from the current source, not inferred from commit ancestry. The remaining end-to-end risk is environment/data state: a stale `venue_activities` projection or an existing venue with `booking_accept=false` will correctly remain absent from the user app until the admin live action succeeds.

## GST, PAN and Aadhaar behavior

The current source enforces Aadhaar and PAN for admin live readiness (`venues.service.ts:130-138`); GST is intentionally not in `missingLiveDetails`, so GST upload is optional for onboarding/live publication. Venue approval blocks pending KYC review (`venues.service.ts:3212-3215`), but approved GST itself is not a go-live prerequisite.

Admin GST approval updates the partner profile and upserts the approved GST number/name/document into every non-deleted venue’s legal-document projection in one serializable transaction (`partners.service.ts:831-898`). The partner document screen first uses the selected venue record as authoritative, then reads the GST request status and displays a verified document when its URL is present (`ViewDocumentScreen.dart:130-197`, `450-478`, `528-610`). Therefore the reported “approved but still not uploaded” projection is addressed in the current tree, subject to the API returning the venue legal-document record for the selected venue.

The post-merge read-side fallback in `auth.service.ts:950-1000` is intentionally defensive for older approvals. It must remain covered by the existing stale-projection tests because explicit venue-scoped deletion is treated as authoritative by `ViewDocumentScreen.dart:139-155`.

## Incoming and earlier remote functionality verified intact

The following were inspected in current production code and are not claimed solely from history:

| Functionality | Current evidence |
|---|---|
| Incoming email logo | `legacy-mail.service.ts:29`, `partner-email.ts:509-515`, asset `activ-partner-logo.png`; current asset is a valid 841×841 RGBA PNG. |
| Partner notifications | `notifications.controller.ts:9-57` exposes list, unread count, mark-read, mark-all-read and clear-all with partner/team-member role scoping. Activity submission and approval call notification/email services (`venues.service.ts:5566-5584`, `5813-5864`). |
| Activity approval admin UI | `Activ-partner-admin/src/pages/activities/ActivityApprovalList.tsx:38-69` queries status-filtered activities and calls approve/reject mutations; current backend validates the state transition. |
| Date ordering/filter behavior | `ee15922` changed server ordering; current backend retains submitted/updated/created ordering and the admin list retains submitted-date sorting (`ActivityApprovalList.tsx:25-75`). |
| Partner management | `PartnerEditor.tsx:142-215` loads partner/bank data, reveals masked bank numbers through the dedicated API, updates partner data, and invalidates partner/venue/bank queries. |
| Authentication | `auth.controller.ts:84-119` retains user, partner registration, common login and partner login; reset/password routes remain below the same controller. |
| Bank accounts | `bank-accounts.controller.ts:59-127` retains partner submission, admin submission, IFSC lookup and role guards; admin list/detail pages are wired to the same API. |
| Payouts | `payouts.controller.ts:10-34` retains partner history/export and admin recording; admin transactions show expected/completed/reversed payout dates and adjustments (`TransactionsList.tsx:65-103`). |
| Multi-slot booking display | `venues.service.ts:4701-4706`, `6047-6057`; allocation-aware end times and overlap logic are present. |

No confirmed lost incoming remote functionality was found. “Verified intact” means the implementation was opened and traced to its current route/service/UI code; it does not mean external email, push, Razorpay, or production-data delivery was live-tested in this read-only audit.

## Admin and Flutter overwrite audit

The changed admin production files were checked for route/API continuity, especially activity approvals, partner editing, transactions, bank accounts, categories, venue detail and notification dropdown. The changed Flutter production files were checked for session navigation, authentication, onboarding, activity management, direct booking, slot availability, documents, bank accounts, payouts, notifications, venue details and team management. No remote route was found overwritten by an older implementation.

The only intentional current UI removal is the Booking Configuration quick-action row. The backend configuration route, editor method and dynamic booking fields remain in place; this satisfies “hide only” and preserves logic.

## Recommended surgical fixes

1. Change the `FLAT` branch at `venues.service.ts:6472` to return `base`.
2. Add capacity reconciliation/observability for legacy slots before relying exclusively on `booked_quantity`; do not replace the current dynamic path with the old helper without deciding the authoritative source.
3. Add integration tests for mixed counter/booking/hold/walk-in occupancy and concurrent configuration-versus-hold/payment operations.
4. Add pricing tests covering flat, per-person, per-unit, hourly billing, discounts, fractional paise and resource quantities.
5. Add a three-state end-to-end approval test: activity approved but venue not live; admin live; user public query visible. Include partner bypass rejection.
6. Add GST approval tests for all existing venues, selected venue rendering, explicit venue-document deletion, and optional GST during live readiness.

## Required regression tests before deployment

* Activity approval sets `APPROVED/is_active=true` but does not make an unpublished venue visible.
* Admin live sets venue `booking_accept=true`, legacy projection approved, and user-app query visibility.
* Partner `bookingAccept=true` is rejected before admin live and succeeds after it.
* GST approval populates partner profile and every venue legal-document projection; partner app shows “View Document”.
* PAN/Aadhaar missing blocks admin live; GST missing does not.
* Flat/per-person/per-unit pricing with resource quantity 1 and 2.
* Legacy service capacity using court count; configured resource inventory; participant inventory.
* `booked_quantity` plus active holds plus walk-ins without double counting.
* Expired holds, cancelled walk-ins, linked attempts, stale counters and concurrent payment/walk-in reservations.
* Continuous multi-slot walk-ins, duration limits, allocation-based end times and non-contiguous rejection.
* Booking configuration version increments and rejection when future bookings/holds exist.
* Sibling pause conversion and idempotency.
* Notification list/read/clear, approval email logo CID, date ordering, bank account review, payout filtering/export and authentication/session refresh.

## Audit limitations and working-tree boundary

The repository had pre-existing uncommitted edits in authentication, commission, GST projection, Flutter activity management, onboarding and tests before this report was created. They were preserved and inspected as current-tree behavior; they are not attributed to `b440109` or the merge. No database migration was executed, and no assertion about production data correctness can be made from source inspection alone.
