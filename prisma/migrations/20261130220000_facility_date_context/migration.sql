-- CreateEnum
CREATE TYPE "FacilityDateStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FacilityDateAction" AS ENUM ('DRAFT', 'PUBLISH', 'CORRECT', 'CANCEL');

-- CreateTable
CREATE TABLE "FacilityDateOccurrence" (
    "id" UUID NOT NULL,
    "facilityId" TEXT NOT NULL,
    "classificationKey" TEXT NOT NULL,
    "currentRevision" INTEGER NOT NULL,

    CONSTRAINT "FacilityDateOccurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacilityDateRevision" (
    "occurrenceId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "action" "FacilityDateAction" NOT NULL,
    "status" "FacilityDateStatus" NOT NULL,
    "label" TEXT NOT NULL,
    "serviceDate" DATE NOT NULL,
    "governingTimezone" TEXT NOT NULL,
    "referenceId" TEXT,
    "reason" TEXT,
    "actorUserId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacilityDateRevision_pkey" PRIMARY KEY ("occurrenceId","number")
);

-- CreateTable
CREATE TABLE "FacilityDateDrafter" (
    "facilityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "grantedByUserId" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacilityDateDrafter_pkey" PRIMARY KEY ("facilityId","userId")
);

-- CreateIndex
CREATE INDEX "FacilityDateOccurrence_facilityId_classificationKey_idx" ON "FacilityDateOccurrence"("facilityId", "classificationKey");

-- CreateIndex
CREATE INDEX "FacilityDateRevision_serviceDate_status_idx" ON "FacilityDateRevision"("serviceDate", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FacilityDateDrafter_userId_facilityId_key" ON "FacilityDateDrafter"("userId", "facilityId");

-- AddForeignKey
ALTER TABLE "FacilityDateOccurrence" ADD CONSTRAINT "FacilityDateOccurrence_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityDateRevision" ADD CONSTRAINT "FacilityDateRevision_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityDateRevision" ADD CONSTRAINT "FacilityDateRevision_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "FacilityDateOccurrence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityDateDrafter" ADD CONSTRAINT "FacilityDateDrafter_userId_facilityId_fkey" FOREIGN KEY ("userId", "facilityId") REFERENCES "UserFacilityAccess"("userId", "facilityId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityDateDrafter" ADD CONSTRAINT "FacilityDateDrafter_grantedByUserId_fkey" FOREIGN KEY ("grantedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

