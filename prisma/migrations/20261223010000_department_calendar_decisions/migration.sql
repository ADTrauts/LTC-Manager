CREATE TYPE "DepartmentCalendarAction" AS ENUM ('ACTIVATE', 'REVISE', 'WITHDRAW', 'REVIEW_REQUIRED', 'RETAIN');

CREATE TABLE "DepartmentCalendarDecision" (
    "id" TEXT PRIMARY KEY,
    "facilityId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "serviceDate" DATE NOT NULL,
    "number" INTEGER NOT NULL CHECK ("number" > 0),
    "action" "DepartmentCalendarAction" NOT NULL,
    "occurrenceId" UUID NOT NULL,
    "occurrenceRevision" INTEGER NOT NULL,
    "sourceChange" INTEGER,
    "operatorPeriodId" TEXT,
    "actorUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 500),
    "boardState" TEXT NOT NULL,
    "boardFingerprint" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL CHECK (jsonb_typeof("snapshot") = 'object'),
    FOREIGN KEY ("occurrenceId", "occurrenceRevision")
        REFERENCES "FacilityDateRevision"("occurrenceId", "number") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "calendar_decision_edition" ON "DepartmentCalendarDecision"("departmentId", "serviceDate", "number");
CREATE INDEX "calendar_decision_source" ON "DepartmentCalendarDecision"("facilityId", "occurrenceId");

-- A correction appends history. Keep the source, tenant and original service date inseparable.
CREATE FUNCTION guard_department_calendar_decision() RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Calendar decisions are immutable';
  END IF;
  PERFORM 1 FROM "Facility" f
    JOIN "Department" d ON d."facilityId" = f.id AND d.id = NEW."departmentId"
    JOIN "FacilityDateOccurrence" o ON o."facilityId" = f.id AND o.id = NEW."occurrenceId"
    JOIN "FacilityDateRevision" r ON r."occurrenceId" = o.id AND r.number = NEW."occurrenceRevision"
    WHERE f.id = NEW."facilityId" AND f."operationsSuspendedAt" IS NULL
      AND r.status = 'PUBLISHED' AND r."serviceDate" = NEW."serviceDate"
      AND (NEW."sourceChange" IS NULL OR NEW."sourceChange" = o."currentRevision")
    FOR SHARE OF f;
  IF NOT FOUND THEN RAISE EXCEPTION 'Calendar decision scope unavailable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER calendar_decision_integrity BEFORE INSERT OR UPDATE OR DELETE ON "DepartmentCalendarDecision"
FOR EACH ROW EXECUTE FUNCTION guard_department_calendar_decision();
