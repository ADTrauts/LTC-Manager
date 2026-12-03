-- An earlier designation without a matching access period requires fresh administrator approval.
ALTER TABLE "FacilityDateDrafter" ADD COLUMN "accessGrantedAt" TIMESTAMP(3);
