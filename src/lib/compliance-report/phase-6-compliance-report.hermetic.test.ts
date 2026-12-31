import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import type { AuditRecordSlot } from "@/lib/audit/audit-records";
import ExcelJS from "exceljs";

import { complianceReportAccessDecision } from "./authorize-compliance-report";
import { composeComplianceReport } from "./compose-compliance-report";
import { renderComplianceCsv } from "./render-compliance-csv";
import { renderCompliancePdf } from "./render-compliance-pdf";
import { renderComplianceWorkbook } from "./render-compliance-workbook";
import { complianceReportFilename } from "./report-filename";
import type { ComplianceReportMetadata } from "./types";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function slot(partial: Partial<AuditRecordSlot> & Pick<AuditRecordSlot, "serviceDate" | "slotState">): AuditRecordSlot {
  return {
    departmentId: "dep",
    catalogStableKey: "cooler",
    catalogVersion: 1,
    definitionLabel: "Cooler Temperature Log",
    recordForm: "Reading",
    requirementSegmentId: "seg",
    attachmentStableKey: "att",
    spaceId: null,
    assetId: "asset",
    unitId: null,
    cycleStableKey: null,
    windowStartLocal: null,
    windowEndLocal: null,
    requirementKey: `${partial.serviceDate}-${partial.windowStartLocal ?? partial.slotState}`,
    placeLabel: "Reach-In Cooler #1",
    placeLabelCertainty: "CURRENT_LABEL",
    record: null,
    followUps: [],
    corrections: [],
    waiver: null,
    waiverAllowed: false,
    source: "CANONICAL_RECORD",
    ...partial,
  };
}

const metadata: ComplianceReportMetadata = {
  facilityName: "Terrace View",
  departmentName: "Dietary",
  templateName: "Cooler Temperature Log",
  templateStableKey: "cooler",
  fromDateKey: "2026-10-14",
  toDateKey: "2026-10-15",
  generatedAt: "2026-10-15T12:14:00.000Z",
  generatedBy: "Manager",
  timezone: "America/New_York",
  filters: ["All locations"],
};

test("cooler packet counts scheduled checks without the recheck", async () => {
  const report = composeComplianceReport({
    metadata,
    slots: [
      slot({
        serviceDate: "2026-10-14",
        windowStartLocal: "06:00",
        slotState: "COMPLETE",
        record: record("r1", 38, false, 1),
      }),
      slot({
        serviceDate: "2026-10-14",
        windowStartLocal: "14:00",
        slotState: "COMPLETE",
        record: record("r2", 39, false, 1),
      }),
      slot({
        serviceDate: "2026-10-15",
        windowStartLocal: "06:00",
        slotState: "COMPLETE_WITH_CORRECTIVE_ACTION",
        record: record("r3", 55, true, 1, "Food moved to another cooler."),
        followUps: [
          {
            id: "first-recheck",
            followsRecordId: "r3",
            valueNumber: 45,
            occurredAt: null,
            recordedAt: "2026-10-15T10:45:00.000Z",
            recordedByLabel: "Jane Smith",
            outOfStandard: true,
          },
          {
            id: "recheck",
            followsRecordId: "first-recheck",
            valueNumber: 38,
            occurredAt: null,
            recordedAt: "2026-10-15T11:00:00.000Z",
            recordedByLabel: "Jane Smith",
            outOfStandard: false,
          },
        ],
      }),
      slot({
        serviceDate: "2026-10-15",
        windowStartLocal: "14:00",
        slotState: "NOT_COMPLETE",
      }),
    ],
    attachments: [
      {
        id: "photo1",
        recordId: "r3",
        kind: "PHOTO",
        filename: "cooler.jpg",
        contentType: "image/png",
        signedBy: null,
        signedAt: null,
      },
    ],
  });
  assert.equal(report.summary.expected, 4);
  assert.equal(report.summary.completed, 3);
  assert.equal(report.summary.missed, 1);
  assert.equal(report.summary.exceptions, 1);
  const pdf = decodePdfText(await renderCompliancePdf(report, new Map([["photo1", png]])));
  assert.match(pdf, /%PDF/);
  assert.match(pdf, /Expected 4/);
  assert.match(pdf, /Completed 3/);
  assert.match(pdf, /Missed 1/);
  assert.match(pdf, /Food moved to another cooler/);
  assert.match(pdf, /Recheck: 45/);
  assert.match(pdf, /Recheck: 38/);
  assert.match(pdf, /cooler.jpg/);
  const book = await readBook(await renderComplianceWorkbook(report));
  assert.deepEqual(book.worksheets.map((sheet) => sheet.name), ["Summary", "Records", "Responses", "Exceptions"]);
  assert.equal(book.getWorksheet("Summary")?.getCell("B13").value, 3);
  assert.equal(book.getWorksheet("Records")?.getRow(2).getCell(12).value, 38);
  const csv = renderComplianceCsv(report, "slots");
  assert.match(csv, /NOT_COMPLETE/);
  assert.match(csv, /,55,/);
  assert.match(csv, /45\|38/);
  for (const sheet of ["Records", "Exceptions"]) {
    assert.ok(book.getWorksheet(sheet)?.getSheetValues().flat().includes("45, 38"), sheet);
  }
  assert.equal(complianceReportFilename({
    facilityName: "Terrace View",
    templateName: "Cooler Temperature Log",
    fromDateKey: "2026-10-14",
    toDateKey: "2026-10-15",
    extension: "pdf",
  }), "Terrace_View_Cooler_Temperature_Log_2026-10-14_to_2026-10-15.pdf");
});

test("reports preserve scalar responses alongside repeating rows", async () => {
  const report = composeComplianceReport({
    metadata,
    slots: [slot({
      serviceDate: "2026-10-15",
      slotState: "COMPLETE",
      record: record("r1", 38, false, 1),
      scalarResponses: [
        { column: "Cooler temperature", value: "38", unit: "F", outOfStandard: false },
        { column: "Door open", value: "No", unit: "", outOfStandard: false },
      ],
      repeatResponses: [
        { group: "Shelves", row: "1", column: "Label", value: "Top", unit: "", outOfStandard: false },
      ],
    })],
  });
  assert.deepEqual(report.responses.map(({ field, response }) => [field, response]), [
    ["Cooler temperature", "38"],
    ["Door open", "No"],
    ["Label", "Top"],
  ]);
  assert.match(renderComplianceCsv(report, "responses"), /Door open,No/);
  assert.match(decodePdfText(await renderCompliancePdf(report, new Map())), /Door open: No/);
  const book = await readBook(await renderComplianceWorkbook(report));
  assert.equal(book.getWorksheet("Responses")?.rowCount, 4);
});

test("inspection packet reuses the derived 61.5% failure across renderers", async () => {
  const audit = composeComplianceReport({
    metadata: {
      ...metadata,
      templateName: "Kitchen Sanitation Audit — Certification",
      templateStableKey: "kitchen",
    },
    slots: [
      slot({
        serviceDate: "2026-10-15",
        slotState: "COMPLETE_WITH_CORRECTIVE_ACTION",
        catalogStableKey: "kitchen",
        catalogVersion: 1,
        definitionLabel: "Kitchen Sanitation Audit — Certification",
        recordForm: "Inspection",
        placeLabel: "Kitchen",
        record: record("audit1", null, true, 1, "Relabeled the open pan."),
        inspection: {
          percentage: 61.5,
          outcome: "FAIL",
          criticalFailureCount: 1,
          sectionScores: [
            { sectionKey: "food_storage", label: "Food Storage", earnedPoints: 10, possiblePoints: 15, percentage: 66.7 },
          ],
          questions: [
            { field: "Labeled", response: "Compliant", notApplicable: false, outOfStandard: false, section: "food_storage", scoreWeight: 5, earned: 5, critical: true },
            { field: "Dry storage", response: "N/A", notApplicable: true, outOfStandard: false, section: "food_storage", scoreWeight: 10, earned: null, critical: false },
            { field: "Sanitizer", response: "Non-Compliant", notApplicable: false, outOfStandard: true, section: "equipment", scoreWeight: 20, earned: 0, critical: true },
          ],
        },
      }),
    ],
    attachments: [
      {
        id: "sig",
        recordId: "audit1",
        kind: "SIGNATURE",
        filename: "signature.png",
        contentType: "image/png",
        signedBy: "Jane Smith",
        signedAt: "2026-10-15T18:47:00.000Z",
      },
      {
        id: "file",
        recordId: "audit1",
        kind: "FILE",
        filename: "service-report.pdf",
        contentType: "application/pdf",
        signedBy: null,
        signedAt: null,
      },
    ],
  });
  assert.equal(audit.summary.averageInspectionScore, 61.5);
  assert.equal(audit.summary.failedInspections, 1);
  assert.equal(audit.summary.criticalFailures, 1);
  const pdf = decodePdfText(await renderCompliancePdf(audit, new Map([["sig", png]])));
  assert.match(pdf, /61\.5%/);
  assert.match(pdf, /FAIL/);
  assert.match(pdf, /Critical failures 1/);
  assert.match(pdf, /N\/A/);
  assert.match(pdf, /Food Storage 10\/15/);
  assert.match(pdf, /Signed by: Jane Smith/);
  assert.match(pdf, /service-report.pdf/);
  assert.doesNotMatch(pdf, /DOH Certified|CMS Approved/);
  const book = await readBook(await renderComplianceWorkbook(audit));
  assert.equal(book.getWorksheet("Summary")?.getCell("B18").value, 0.615);
  const response = book.getWorksheet("Responses");
  const texts = response?.getSheetValues().flat().map(String) ?? [];
  assert.ok(texts.includes("N/A"));
  const csv = renderComplianceCsv(audit, "responses");
  assert.match(csv, /61\.5,FAIL/);
  assert.match(csv, /N\/A/);
  assert.match(csv, /notApplicable/);
});

test("mixed template versions stay on the records that used them", () => {
  const report = composeComplianceReport({
    metadata,
    slots: [
      slot({ serviceDate: "2026-10-01", slotState: "COMPLETE", record: record("a", 38, false, 1) }),
      slot({ serviceDate: "2026-10-16", slotState: "COMPLETE", catalogVersion: 2, record: record("b", 40, false, 2) }),
    ],
  });
  assert.deepEqual(report.versions, [
    { version: 1, records: 1 },
    { version: 2, records: 1 },
  ]);
  assert.equal(report.records[0]?.slot.record?.valueNumber, 38);
  assert.equal(report.records[1]?.slot.record?.templateVersion, 2);
});

test("export authorization stays inside the signed-in facility and department", () => {
  const denied = complianceReportAccessDecision({
    sessionFacilityId: "fac",
    requestedDepartmentId: "other",
    facilityDepartmentIds: ["dietary"],
    memberDepartmentIds: ["dietary"],
  });
  assert.equal(denied.ok, false);
  const outsider = complianceReportAccessDecision({
    sessionFacilityId: "fac",
    requestedDepartmentId: "dietary",
    facilityDepartmentIds: ["dietary"],
    memberDepartmentIds: ["housekeeping"],
  });
  assert.equal(outsider.ok, false);
  const admin = complianceReportAccessDecision({
    sessionFacilityId: "fac",
    requestedDepartmentId: "all",
    facilityDepartmentIds: ["dietary", "housekeeping"],
    memberDepartmentIds: "ALL",
  });
  assert.equal(admin.ok, true);
  if (admin.ok) assert.deepEqual(admin.departmentIds, ["dietary", "housekeeping"]);
  const route = readFileSync(join(process.cwd(), "src/app/(protected)/reports/export/route.ts"), "utf8");
  assert.match(route, /session\.facilityId/);
  assert.match(route, /complianceReportAccessDecision/);
  assert.doesNotMatch(route, /access:\s*"public"/);
  assert.doesNotMatch(readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8"), /model ReportRecord/);
});

function decodePdfText(bytes: Buffer): string {
  const raw = bytes.toString("latin1");
  const decoded = [...raw.matchAll(/<([0-9A-Fa-f]+)>/g)]
    .map((match) => Buffer.from(match[1] ?? "", "hex").toString("latin1"))
    .join("");
  return `${raw}\n${decoded}`;
}

function record(
  id: string,
  value: number | null,
  outOfStandard: boolean,
  version: number,
  correctiveActionText: string | null = null,
): NonNullable<AuditRecordSlot["record"]> {
  return {
    id,
    occurredAt: "2026-10-15T12:00:00.000Z",
    recordedAt: "2026-10-15T12:05:00.000Z",
    recordedByLabel: "Jane Smith",
    valueNumber: value,
    valueText: null,
    outOfStandard,
    correctiveActionText,
    templateVersion: version,
    status: outOfStandard ? "COMPLETED_WITH_CORRECTIVE_ACTION" : "COMPLETED",
  };
}

async function readBook(bytes: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return book;
}

test("pending review, action and failed inspection use one exception set, independent of expected work", async () => {
  const serviceDate = "2026-10-15";
  const slots = [
    slot({ serviceDate, slotState: "NEEDS_REVIEW", record: { ...record("review", 50, true, 1), unit: "ppm", status: "NEEDS_REVIEW" } }),
    slot({ serviceDate, slotState: "COMPLETE_WITH_CORRECTIVE_ACTION", record: record("action", 51, true, 1, "Moved"),
      followUps: [{ id: "later", occurredAt: null, recordedAt: null, recordedByLabel: null, valueNumber: 0, unit: "ppm", outOfStandard: false }] }),
    slot({ serviceDate, slotState: "COMPLETE", record: record("failed", null, false, 1), catalogStableKey: "inspection",
      inspection: { percentage: 50, outcome: "FAIL", criticalFailureCount: 1, questions: [] } }),
    slot({ serviceDate, slotState: "WAIVED",
      inspection: { percentage: 0, outcome: "FAIL", criticalFailureCount: 1, questions: [] } }),
    slot({ serviceDate, slotState: "UNAVAILABLE", record: record("history", 52, true, 1, "Stored action") }),
    slot({ serviceDate, slotState: "DUE" }),
    slot({ serviceDate, slotState: "UPCOMING" }),
  ];
  const report = composeComplianceReport({ metadata, slots });
  assert.deepEqual(report.exceptions.map((row) => row.recordId), ["review", "action", "failed"]);
  assert.equal(report.summary.exceptions, report.exceptions.length);
  assert.equal(report.templateLines.find((row) => row.templateKey === "cooler")?.exceptions, 2);
  assert.equal(report.templateLines.find((row) => row.templateKey === "inspection")?.exceptions, 1);
  assert.equal(report.summary.needsReview, 1);
  assert.equal(report.summary.corrective, 1);
  assert.equal(report.summary.unavailable, 1);
  assert.equal(report.summary.expected, 6);
  assert.equal(report.summary.completed, 3);
  assert.equal(report.summary.waived, 1);
  assert.equal(report.summary.due, 1);
  assert.equal(report.summary.upcoming, 1);
  assert.equal(report.summary.failedInspections, 1);
  assert.equal(report.summary.averageInspectionScore, 50);
  assert.equal(report.responses.some((answer) => answer.recordId === "history"), true);
  const pdf = decodePdfText(await renderCompliancePdf(report));
  assert.match(pdf, /Exceptions 3/);
  assert.match(pdf, /Needs review 1/);
  assert.match(pdf, /With corrective action 1/);
  assert.match(pdf, /Stored action/);
  assert.match(pdf, /50 ppm/);
  assert.match(pdf, /Recheck: 0 ppm/);
  assert.equal(report.responses.find((answer) => answer.recordId === "review")?.unit, "ppm");
  assert.match(pdf, /Due now 1/);
  assert.match(pdf, /Upcoming 1/);
  const workbook = await readBook(await renderComplianceWorkbook(report));
  assert.equal(workbook.getWorksheet("Summary")?.getCell("B17").value, 3);
  assert.equal(workbook.getWorksheet("Exceptions")?.rowCount, 4);
  assert.equal(workbook.getWorksheet("Exceptions")?.getCell("I2").value, "Needs review");
  assert.equal(workbook.getWorksheet("Exceptions")?.getCell("J2").value, "ppm");
  assert.equal(workbook.getWorksheet("Records")?.getCell("W2").value, "ppm");
  assert.equal(workbook.getWorksheet("Records")?.getCell("O3").value, "0 ppm");
  assert.equal(workbook.getWorksheet("Exceptions")?.getCell("F3").value, "0 ppm");
  assert.equal(workbook.getWorksheet("Records")?.getCell("Q5").value, null);
});

test("inspection and repeated cells retain their own identities, units and source version across all renderers", async () => {
  const report = composeComplianceReport({
    metadata, slots: [slot({
      serviceDate: "2026-10-15", slotState: "COMPLETE", record: record("mixed", 0, false, 2), catalogVersion: 3,
      inspection: { percentage: null, outcome: null, criticalFailureCount: 0, questions: [
        { fieldKey: "condition", field: "Condition", response: "N/A", notApplicable: true, outOfStandard: false },
        { fieldKey: "pressure", field: "Gauge", response: "0 psi", notApplicable: false, outOfStandard: false, unit: "psi" },
      ] },
      scalarResponses: [
        { fieldKey: "condition", column: "Condition", value: "N/A", unit: "", outOfStandard: false },
        { fieldKey: "pressure", column: "Gauge", value: "0", unit: "psi", outOfStandard: false },
        { fieldKey: "code", column: "Gauge", value: "004", unit: "", outOfStandard: false },
      ],
      repeatResponses: [
        { group: "Readings", row: "A", column: "Gauge", value: "7", unit: "psi", outOfStandard: false },
        { group: "Readings", row: "B", column: "Gauge", value: "6", unit: "psi", outOfStandard: false },
      ],
    })],
  });
  assert.deepEqual(report.responses.map((r) => r.response), ["N/A", "0", "004", "7", "6"]);
  assert.equal(report.summary.completed, 1);
  assert.equal(report.summary.averageInspectionScore, null);
  assert.equal(renderComplianceCsv(report, "slots").trim().split("\n").length, 2);
  const csv = renderComplianceCsv(report, "responses");
  assert.equal(csv.trim().split("\n").length, 6);
  assert.match(csv, /Gauge,0,psi,.*Cooler Temperature Log,2,.*pressure/);
  assert.match(csv, /Gauge,7,psi,.*Readings,A/);
  const pdf = decodePdfText(await renderCompliancePdf(report));
  assert.match(pdf, /Condition: N\/A/);
  assert.match(pdf, /Gauge: 0 psi/);
  assert.match(pdf, /Gauge: 004/);
  assert.match(pdf, /Gauge: 7 psi/);
  assert.match(pdf, /Gauge: 6 psi/);
  assert.doesNotMatch(pdf, /psi psi|Score 0%|In standard/);
  const book = await readBook(await renderComplianceWorkbook(report));
  assert.equal(book.getWorksheet("Records")?.getCell("U2").value, "mixed");
  const answers = book.getWorksheet("Responses");
  assert.equal(answers?.rowCount, 6);
  assert.equal(answers?.getCell("H2").value, true);
  assert.equal(answers?.getCell("F3").value, 0);
  assert.equal(answers?.getCell("G3").value, "psi");
  assert.equal(answers?.getCell("F4").value, "004");
  assert.equal(answers?.getCell("N5").value, "A");
  assert.equal(answers?.getCell("N6").value, "B");
  assert.equal(answers?.getCell("O6").value, 2);
});

test("scoped export names identify the selected neighborhood without changing unscoped names", () => {
  const input = {
    facilityName: "Harbor",
    templateName: "Dinner check",
    fromDateKey: "2026-10-14",
    toDateKey: "2026-10-14",
    extension: "csv" as const,
  };
  const name = (roomLabel: string | null) => complianceReportFilename({ ...input, roomLabel });
  assert.equal(name("1B Lighthouse / Servery"), "Harbor_Dinner_check_1B_Lighthouse_Servery_2026-10-14.csv");
  assert.notEqual(name("1A Naval Park / Servery"), name("1B Lighthouse / Servery"));
  assert.equal(name(null), "Harbor_Dinner_check_2026-10-14.csv");
  assert.equal(name(" / "), name(null));
  assert.doesNotMatch(name('1B"\r\n / Dining Room'), /["/\r\n]/);
  assert.ok(complianceReportFilename({
    ...input, facilityName: "a".repeat(100), templateName: "b".repeat(100),
    roomLabel: "c".repeat(100), toDateKey: "2026-10-18", extension: "xlsx",
  }).length <= 255);
});
