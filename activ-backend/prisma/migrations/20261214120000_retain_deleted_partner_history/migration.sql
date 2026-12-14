BEGIN;
ALTER TABLE partners
  ADD COLUMN deleted_at timestamptz(3),
  ADD CONSTRAINT deleted_partner_inactive CHECK (deleted_at IS NULL OR status = 'SUSPENDED');
ALTER TABLE venues
  ADD COLUMN deleted_at timestamptz(3),
  ADD CONSTRAINT deleted_venue_inactive CHECK (deleted_at IS NULL OR (status = 'ARCHIVED' AND NOT booking_accept));
COMMIT;
