-- Guided setup may install chosen Departments before checkout.
-- One FacilityBilling trial window records the 7-day skip. It is not a license.

ALTER TABLE "Department" ADD COLUMN "trialInstalledAt" TIMESTAMP(3);

ALTER TABLE "FacilityBilling" ADD COLUMN "trialStartedAt" TIMESTAMP(3);
ALTER TABLE "FacilityBilling" ADD COLUMN "trialEndsAt" TIMESTAMP(3);
