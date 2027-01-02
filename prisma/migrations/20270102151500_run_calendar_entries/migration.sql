-- These composite targets make cross-facility or cross-department references impossible.
-- Both underlying ids are already primary keys. No existing data is rewritten.
CREATE UNIQUE INDEX "calendar_department_scope" ON "Department" ("facilityId", "id");
CREATE UNIQUE INDEX "calendar_departmentoperatorrelationship_scope"
    ON "DepartmentOperatorRelationship" ("departmentId", "id");

CREATE TABLE "RunCalendarEntry" (
    "id" TEXT PRIMARY KEY,
    "facilityId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "operatorPeriodId" TEXT,
    "ownerId" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL CHECK ("seriesId" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    "serviceDate" DATE NOT NULL CHECK ("serviceDate" BETWEEN DATE '1000-01-01' AND DATE '9999-12-31'),
    "kind" TEXT NOT NULL CHECK ("kind" IN ('meeting', 'event', 'request', 'reminder')),
    "visibility" TEXT NOT NULL CHECK ("visibility" IN ('personal', 'team')),
    "values" JSONB NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "calendar_entry_department" FOREIGN KEY ("facilityId", "departmentId")
        REFERENCES "Department" ("facilityId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "calendar_entry_period" FOREIGN KEY ("departmentId", "operatorPeriodId")
        REFERENCES "DepartmentOperatorRelationship" ("departmentId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "calendar_entry_owner" FOREIGN KEY ("ownerId")
        REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "calendar_entry_payload" CHECK ((
        jsonb_typeof("values") = 'object'
        AND jsonb_typeof("values"->'title') = 'string'
        AND length(btrim("values"->>'title')) BETWEEN 1 AND 90
        AND "values"->>'kind' = "kind"
        AND "values"->>'date' = to_char("serviceDate"::timestamp, 'YYYY-MM-DD')
        AND "values"->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND CASE WHEN "kind" = 'reminder' THEN "values"->>'visibility' = "visibility"
                 ELSE "visibility" = 'team' AND NOT ("values" ? 'visibility') END
    ) IS TRUE)
);
CREATE UNIQUE INDEX "calendar_entry_occurrence" ON "RunCalendarEntry" ("ownerId", "seriesId", "serviceDate");
CREATE INDEX "calendar_entry_range" ON "RunCalendarEntry" ("facilityId", "departmentId", "operatorPeriodId", "serviceDate");
CREATE INDEX "calendar_entry_operator" ON "RunCalendarEntry" ("departmentId", "operatorPeriodId");

CREATE TABLE "RunCalendarTemplate" (
    "id" TEXT PRIMARY KEY,
    "facilityId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "operatorPeriodId" TEXT,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL CHECK ("name" = btrim("name") AND length("name") BETWEEN 1 AND 90),
    "values" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "calendar_template_department" FOREIGN KEY ("facilityId", "departmentId")
        REFERENCES "Department" ("facilityId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "calendar_template_period" FOREIGN KEY ("departmentId", "operatorPeriodId")
        REFERENCES "DepartmentOperatorRelationship" ("departmentId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "calendar_template_owner" FOREIGN KEY ("ownerId")
        REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "calendar_template_payload" CHECK ((
        jsonb_typeof("values") = 'object'
        AND jsonb_typeof("values"->'title') = 'string'
        AND length(btrim("values"->>'title')) BETWEEN 1 AND 90
        AND "values"->>'kind' IN ('meeting', 'event', 'request', 'reminder')
    ) IS TRUE)
);
CREATE UNIQUE INDEX "calendar_template_name"
    ON "RunCalendarTemplate" ("facilityId", "departmentId", "ownerId", "name", "operatorPeriodId");
-- SQL NULLs normally compare as distinct in a unique index. The no-operator scope is one scope.
CREATE UNIQUE INDEX "calendar_template_name_without_period"
    ON "RunCalendarTemplate" ("facilityId", "departmentId", "ownerId", "name")
    WHERE "operatorPeriodId" IS NULL;
CREATE INDEX "calendar_template_list"
    ON "RunCalendarTemplate" ("ownerId", "facilityId", "departmentId", "operatorPeriodId", "updatedAt");
CREATE INDEX "calendar_template_operator" ON "RunCalendarTemplate" ("departmentId", "operatorPeriodId");

-- The existing facility_operations_scope function classifies a fixed set of tables.
-- These two carry their own verified facilityId. Hold the same shared lock through commit.
CREATE FUNCTION guard_run_calendar_scope() RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
DECLARE
  target_facility TEXT;
  paused_at TIMESTAMP(3);
BEGIN
  IF TG_OP = 'UPDATE' AND
     (NEW."facilityId", NEW."departmentId", NEW."operatorPeriodId", NEW."ownerId")
     IS DISTINCT FROM (OLD."facilityId", OLD."departmentId", OLD."operatorPeriodId", OLD."ownerId") THEN
    RAISE EXCEPTION 'Calendar ownership cannot be reassigned' USING ERRCODE = '23514';
  END IF;
  target_facility := CASE WHEN TG_OP = 'DELETE' THEN OLD."facilityId" ELSE NEW."facilityId" END;
  SELECT "operationsSuspendedAt" INTO paused_at FROM public."Facility" WHERE "id" = target_facility FOR SHARE;
  IF NOT FOUND OR paused_at IS NOT NULL THEN
    RAISE EXCEPTION 'Operational changes are paused for this Facility.'
      USING ERRCODE = '23514', CONSTRAINT = 'facility_operations_paused';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER facility_operations_pause BEFORE INSERT OR UPDATE OR DELETE ON "RunCalendarEntry"
    FOR EACH ROW EXECUTE FUNCTION guard_run_calendar_scope();
CREATE TRIGGER facility_operations_pause BEFORE INSERT OR UPDATE OR DELETE ON "RunCalendarTemplate"
    FOR EACH ROW EXECUTE FUNCTION guard_run_calendar_scope();
