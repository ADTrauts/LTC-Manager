-- Additive only. No existing session version or device binding is modified.
CREATE TABLE "DeviceSession" (
    "id" UUID NOT NULL,
    "sessionKey" UUID NOT NULL,
    "actorRef" TEXT NOT NULL,
    "sessionVersion" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "unitId" TEXT,
    "signedInAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    CONSTRAINT "DeviceSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeviceSession_sessionKey_key" ON "DeviceSession"("sessionKey");
CREATE INDEX "DeviceSession_actorRef_sessionVersion_expiresAt_idx" ON "DeviceSession"("actorRef", "sessionVersion", "expiresAt");
CREATE INDEX "DeviceSession_expiresAt_idx" ON "DeviceSession"("expiresAt");
