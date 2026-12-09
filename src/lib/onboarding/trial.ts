import { Prisma, type PrismaClient } from "@prisma/client";

import {
  departmentProductLineageKeys,
  getDepartmentProduct,
  installDepartmentProduct,
} from "@/lib/department-products";
import { DepartmentProductInstallError, resolveDepartmentProductForInstall } from "@/lib/department-products/install";

import { SETUP_TRIAL_MS } from "./trial-access";
import { transitionFacilityOnboarding } from "./transitions";

export class SetupTrialError extends Error {
  readonly code: "TRIAL_USED" | "TRIAL_UNAVAILABLE";

  constructor(code: SetupTrialError["code"], message: string) {
    super(message);
    this.name = "SetupTrialError";
    this.code = code;
  }
}

/** Validate a guided-setup selection. An empty selection installs nothing. */
export function publishedTrialProductKeys(keys: readonly string[]): string[] {
  const productKeys: string[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const product = resolveDepartmentProductForInstall(key);
    if (seen.has(product.installationKey)) continue;
    seen.add(product.installationKey);
    productKeys.push(product.productKey);
  }
  return productKeys;
}

/**
 * Install chosen AVAILABLE products so later setup steps have a Department row.
 * Only a newly created row is marked as a trial install. An existing licensed or
 * grandfathered Department is left unmarked.
 */
export async function installTrialDepartmentProducts(
  db: PrismaClient,
  input: { facilityId: string; productKeys: readonly string[] },
) {
  const productKeys = publishedTrialProductKeys(input.productKeys);
  if (productKeys.length === 0) return [];
  return db.$transaction((tx) => installTrialDepartmentProductsInTransaction(tx, {
    facilityId: input.facilityId,
    productKeys,
  }));
}

async function installTrialDepartmentProductsInTransaction(
  tx: Prisma.TransactionClient,
  input: { facilityId: string; productKeys: readonly string[] },
) {
  const installed = [];
  for (const productKey of input.productKeys) {
    const row = await installDepartmentProduct({
      facilityId: input.facilityId,
      productKey,
      prisma: tx,
    });
    if (row.created) {
      const product = getDepartmentProduct(productKey);
      const lineage = product ? [...departmentProductLineageKeys(product)] : [row.key];
      const entitlement = await tx.facilityDepartmentEntitlement.findFirst({
        where: { facilityId: input.facilityId, departmentKey: { in: lineage }, status: "ACTIVE" },
        select: { id: true },
      });
      if (!entitlement) {
        await tx.department.update({
          where: { id: row.id },
          data: { trialInstalledAt: new Date() },
        });
      }
    }
    installed.push(row);
  }
  return installed;
}

/** Record the one 7-day trial and acknowledge guided setup. */
export async function startSetupTrial(db: PrismaClient, facilityId: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Facility" WHERE "id" = ${facilityId} FOR UPDATE`);
    const existing = await tx.facilityBilling.findUnique({ where: { facilityId } });
    if (existing?.trialStartedAt) {
      throw new SetupTrialError("TRIAL_USED", "This facility already used its 7-day trial.");
    }
    if (existing && existing.status !== "UNMANAGED") {
      throw new SetupTrialError("TRIAL_UNAVAILABLE", "Resolve the current subscription in Billing before using a trial.");
    }
    const now = new Date();
    if (!existing) {
      await tx.facilityBilling.create({
        data: {
          facilityId,
          status: "UNMANAGED",
          setupPath: "SELF_SERVE",
          trialStartedAt: now,
          trialEndsAt: new Date(now.getTime() + SETUP_TRIAL_MS),
        },
      });
    } else {
      await tx.facilityBilling.update({
        where: { facilityId },
        data: { trialStartedAt: now, trialEndsAt: new Date(now.getTime() + SETUP_TRIAL_MS) },
      });
    }
    return transitionFacilityOnboarding(tx, { facilityId, finish: true });
  });
}

export { DepartmentProductInstallError };
