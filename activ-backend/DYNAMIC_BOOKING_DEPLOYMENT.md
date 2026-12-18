# Dynamic booking deployment

The Partner Backend is the only migration owner. The User Backend mirrors the
shared schema and must never run this migration.

## Safe rollout order

1. Back up PostgreSQL and rehearse `20261216120000_dynamic_booking_configuration`
   against a production-shaped disposable database.
2. Deploy the Partner Backend migration. It is additive: legacy `slot_id`
   columns remain the primary-slot compatibility pointer and existing amounts
   are not recalculated.
3. Deploy both backends, then Partner Admin, Partner Flutter, and User Flutter.
4. Configure and review one activity at a time. Existing activities stay on
   legacy single-slot behavior because `booking_config_enabled` defaults to
   `false`.
5. Enable an activity only after its slots, limits, labels, inventory model,
   duration rules, and pricing semantics have been verified.

The migration backfills one allocation row for each historical attempt and
booking using its existing primary slot and stored quantity. Historical
participant counts remain `NULL`; no participant count or financial value is
inferred.

## Validation

- Run `PG_BIN=/path/to/postgres/bin npm run test:postgres` in Partner Backend.
- Confirm migration deploy is a no-op on its second execution.
- Confirm allocation counts match booking/attempt counts immediately after
  migration.
- Exercise flat, per-person, and per-unit quotes; multi-slot confirmation;
  cancellation; rescheduling; walk-ins; and final-slot lifecycle transitions.

## Operational rollback

Disable `booking_config_enabled` for activities with no future bookings or
active holds. Do not drop allocation tables or new columns during an incident;
old clients and legacy bookings continue to use `slot_id`. Database rollback is
therefore a later reviewed migration, not an emergency destructive command.
