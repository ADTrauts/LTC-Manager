-- Facility Room Type department defaults + per-room opt-outs.
-- Defaults materialize into UnitSpaceResponsibility; they do not invent Logs, Coverage, or Teams.

CREATE TABLE "FacilityRoomTypeDepartmentDefault" (
    "id" TEXT NOT NULL,
    "facilityRoomTypeId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacilityRoomTypeDepartmentDefault_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UnitSpaceResponsibilityExclusion" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnitSpaceResponsibilityExclusion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FacilityRoomTypeDepartmentDefault_facilityRoomTypeId_departmentId_key" ON "FacilityRoomTypeDepartmentDefault"("facilityRoomTypeId", "departmentId");
CREATE INDEX "FacilityRoomTypeDepartmentDefault_facilityRoomTypeId_idx" ON "FacilityRoomTypeDepartmentDefault"("facilityRoomTypeId");
CREATE INDEX "FacilityRoomTypeDepartmentDefault_departmentId_idx" ON "FacilityRoomTypeDepartmentDefault"("departmentId");

CREATE UNIQUE INDEX "UnitSpaceResponsibilityExclusion_spaceId_departmentId_key" ON "UnitSpaceResponsibilityExclusion"("spaceId", "departmentId");
CREATE INDEX "UnitSpaceResponsibilityExclusion_spaceId_idx" ON "UnitSpaceResponsibilityExclusion"("spaceId");
CREATE INDEX "UnitSpaceResponsibilityExclusion_departmentId_idx" ON "UnitSpaceResponsibilityExclusion"("departmentId");

ALTER TABLE "FacilityRoomTypeDepartmentDefault" ADD CONSTRAINT "FacilityRoomTypeDepartmentDefault_facilityRoomTypeId_fkey" FOREIGN KEY ("facilityRoomTypeId") REFERENCES "FacilityRoomType"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FacilityRoomTypeDepartmentDefault" ADD CONSTRAINT "FacilityRoomTypeDepartmentDefault_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UnitSpaceResponsibilityExclusion" ADD CONSTRAINT "UnitSpaceResponsibilityExclusion_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "UnitSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UnitSpaceResponsibilityExclusion" ADD CONSTRAINT "UnitSpaceResponsibilityExclusion_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
