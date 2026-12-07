-- HydUni Bus — PostgreSQL Partial Indexes & Check Constraints
-- Supplements prisma/schema.prisma with predicates Prisma cannot express natively.

-- 1. Single ACTIVE trip per physical bus and per driver at any point in time
CREATE UNIQUE INDEX IF NOT EXISTS uq_trips_one_active_per_bus
  ON trips (actual_bus_id)
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_trips_one_active_per_driver
  ON trips (actual_driver_id)
  WHERE status = 'ACTIVE';

-- 2. At most one successful BOARDED record per student per trip
-- (Allows multiple historical REJECTED audit rows without blocking a later valid scan)
CREATE UNIQUE INDEX IF NOT EXISTS uq_boarding_one_boarded_per_student_trip
  ON boarding_records (trip_id, student_id)
  WHERE status = 'BOARDED';

-- 3. At most one active (non-revoked) absence declaration per student, date, and scope
CREATE UNIQUE INDEX IF NOT EXISTS uq_student_absences_active
  ON student_absences (student_id, service_date, scope)
  WHERE revoked_at IS NULL;

-- 4. Exactly one owner (bus OR driver) per DocumentExpiry row
ALTER TABLE document_expiries
  DROP CONSTRAINT IF EXISTS chk_document_expiries_single_owner;
ALTER TABLE document_expiries
  ADD CONSTRAINT chk_document_expiries_single_owner
  CHECK (num_nonnulls(bus_id, driver_id) = 1);

-- 5. Positive bus capacity and QR version, valid route stop order
ALTER TABLE buses
  DROP CONSTRAINT IF EXISTS chk_buses_positive_capacity_qr;
ALTER TABLE buses
  ADD CONSTRAINT chk_buses_positive_capacity_qr
  CHECK (capacity > 0 AND qr_version >= 1);

ALTER TABLE route_stops
  DROP CONSTRAINT IF EXISTS chk_route_stops_positive_order;
ALTER TABLE route_stops
  ADD CONSTRAINT chk_route_stops_positive_order
  CHECK (stop_order >= 1 AND offset_minutes_from_start >= 0);

-- 6. Trip lifecycle timestamp consistency
ALTER TABLE trips
  DROP CONSTRAINT IF EXISTS chk_trips_lifecycle_timestamps;
ALTER TABLE trips
  ADD CONSTRAINT chk_trips_lifecycle_timestamps
  CHECK (
    (status = 'SCHEDULED' AND started_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL)
    OR (status = 'ACTIVE' AND started_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL)
    OR (status = 'COMPLETED' AND started_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at >= started_at)
    OR (status = 'CANCELLED' AND cancelled_at IS NOT NULL AND completed_at IS NULL)
  );
