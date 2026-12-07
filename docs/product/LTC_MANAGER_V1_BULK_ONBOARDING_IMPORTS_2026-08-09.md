# LTC Manager — V1 Bulk Onboarding Imports (2026-08-09)

**Branch:** `product/v1-bulk-onboarding-imports-2026-08-09`  
**Base tip:** `dbbd36a93e6001cfc385c0314589ef0252b7184f`  
**Migration count:** 72 (no schema change)

## Purpose

Large facilities cannot configure hundreds of rooms/spaces and assets one record at a time. This phase adds **create-only** bulk CSV onboarding inside Facility Builder and Asset Builder.

## Employee import audit (precedent)

| Topic | Finding |
|-------|---------|
| Route | `/employees/import` — `ImportCsvForm` + `importEmployeesFromCsvAction` |
| Format | **CSV only** (no XLSX dependency) |
| Parser | `src/lib/csv-parse.ts` + `src/lib/employee-csv-import.ts` |
| Preview | **None** — upload mutates immediately |
| Duplicate | Upsert by email or first+last name |
| Transaction | Per-row transactions; partial file success |
| Authority | MANAGER+ |
| Limits | 500 rows / 2 MB |
| Tests | No dedicated unit tests |

**Reuse:** CSV parser, header-alias pattern, Manager-facing template download, result counts.

**Do not copy:** immediate mutation, name-based upsert ambiguity, silent field drops, lack of dry-run, lack of all-or-nothing hierarchy safety.

## Shared bulk-import UX

Component: `src/components/build/bulk-import-wizard.tsx`

Flow:

1. Download Template  
2. Upload Completed File  
3. Validate  
4. Preview  
5. Confirm Import  
6. Completion Summary  

Upload never mutates configuration. Confirm re-parses the file and revalidates authority.

Error results CSV includes: row number, status, message, original columns.

Limits: **2,000 rows / 2 MB**. Format: **CSV only**.

## Facility Structure template

Headers (downloadable template — new terminology only):

```
building,floor*,wing,locationName,locationType,roomNumber,code,description,department,customTypeLabel
```

A trailing `*` marks a column every row must fill. `neighborhood` is still accepted as an alias for `wing`.

| Column | Required | Notes |
|--------|----------|-------|
| building | no | Optional `Unit` with `hierarchyRole=BUILDING`. Empty = Floor sits at the facility root (typical LTC). |
| floor | yes (`floor*`) | Creates/reuses `Unit` with `hierarchyRole=FLOOR` (under the Building when present) |
| wing | when creating a Wing or Location | Download header is `wing`. Creates/reuses the level-2 place under Floor (`NEIGHBORHOOD`). `neighborhood` still imports. |
| locationName | when creating a lowest-level location | Human-readable name → `UnitSpace.name` (e.g. Room 101, Servery) |
| locationType | when creating a location | Facility Builder preset labels (e.g. Resident Room, Servery) |
| roomNumber | **no** (optional metadata) | max 32; blank for Servery / Dining / Office / etc. |
| code | no | max 20 |
| description | no | max 500 |
| department | no | Active department name/key → location responsibility on create. An unknown name, or a department on a Floor or Wing row, is left blank and warned. It does not block the import. An ambiguous name still blocks. |
| customTypeLabel | no | Required when locationType is Other/Custom |

### Facility Import Terminology

- Internal canonical model: optional **Building → Floor → Neighborhood/Unit → UnitSpace**.
- User-facing import language uses **Location Name** / **Location Type** / **Room Number**.
- Do not expose “UnitSpace”, “space”, or “spaceType” in templates, UI, or validation errors.
- Parser aliases (compatibility only): `space` → `locationName`, `spaceType` → `locationType`, `level0` → `building`.
- Downloaded templates use **new headers only** (including optional `building`).
- `roomNumber` is never required by import validation (including legacy-header files).
- The same Floor name may exist in two buildings; names are unique among siblings.

### Hierarchy-only rows

Supported when the Facility Builder model already allows them:

| Row intent | Example | Creates |
|------------|---------|---------|
| Floor only | `,Floor 1,,,,,,,,` | Floor at facility root |
| Building + Floor | `Science Hall,Floor 1,,,,,,,` | Building + nested Floor |
| Floor + Neighborhood | `,Floor 1,1A - Naval Park,,,,,,,` | Floor + Neighborhood |
| + Location | `,Floor 1,1A - Naval Park,Servery,Servery,,,,,` | + UnitSpace |

No empty/placeholder UnitSpace records are invented to satisfy validation.

### Hierarchy rules

- One file may mix Floor-only, Neighborhood, and Location rows.
- Repeated parent names create parents once.
- Exact existing matches are **reused** (create-only).
- Ambiguous names → invalid (no silent guess).
- Inactive / STAGED parents → invalid.
- Existing location with different type → **conflict** (no overwrite).
- Imports never delete, retire, rename, or move hierarchy.
- Invalid: locationType or roomNumber without locationName; unknown locationType.

### Valid Location Types (user-facing presets)

Resident Room, Patient Room, Servery, Dining Room, Hallway, Restroom, Office, Storage, Utility Room, Mechanical Room, Public Area, Production Area, Other / Custom (requires `customTypeLabel`).

Readable labels preferred; canonical enum tokens accepted when mappable. Unknown values → validation error (no silent coercion).

### Transaction / idempotency

- Full-file validation before write.
- Parent-before-child deterministic create order inside `prisma.$transaction`.
- Replay of the same file reuses existing nodes; create counts stay at zero.
- Large imports use extended interactive transaction timeouts (facility 120s, assets 180s) so 200+ locations / 250+ assets can confirm atomically.

## Asset template

Headers:

```
name*,equipmentType*,floor*,wing*,space,assetCode,manufacturer,model,serialNumber,facilityAssetNumber,status,department,criticality,notes,description
```

A trailing `*` marks a column every row must fill. `neighborhood` is still accepted as an alias for `wing`.

| Column | Required | Notes |
|--------|----------|-------|
| name | yes (`name*`) | min 2 |
| equipmentType | yes (`equipmentType*`) | min 2 |
| floor | yes (`floor*`) | Human-readable Floor name |
| wing | yes (`wing*`) | Wing under that Floor. Older files may use `neighborhood`. |
| space | no | Room under that Wing |
| assetCode | one of these three | Supply `assetCode`, `serialNumber`, or `facilityAssetNumber`. Any one is enough, so none of the three is marked with `*`. |
| serialNumber / facilityAssetNumber | one of these three | Stable identity for skip detection |
| status | no | Default OPERATIONAL (or ACTIVE legacy) |
| department | no | Defaults from unit PRIMARY responsibility when possible |
| criticality | no | Default ROUTINE |

### Location matching

Resolves Floor → Wing → Room by name against Facility Builder hierarchy.  
**Never** places an asset at facility root on match failure.

### Duplicate rules

| Match | Behavior |
|-------|----------|
| Exact `assetCode` | Existing / Skip |
| Exact `facilityAssetNumber` | Skip (conflict if different code) |
| Exact `serialNumber` | Skip if same name/type; else conflict |
| No match | Create |

Creates use canonical `createAsset` when Asset Ops is enabled (INITIAL status history). Does **not** create issues, repairs, evidence, or work orders.

## Authority

| Import | Authority |
|--------|-----------|
| Facility Structure | Matches Facility Builder configure actions (**MANAGER+** password). Route registry still FA-gates `/admin/facility/builder` (pre-existing inconsistency). |
| Asset | Matches Asset create action gate (**SUPERVISOR+** password). Canonical `createAsset` manage authority still requires Manager+ when Asset Ops is enabled. |
| Quick PIN | Denied |
| Frontline STAFF | Denied |

Confirmation revalidates authority server-side.

## Environment note (this closeout)

Local disposable verification ran on **PostgreSQL 14.18** (`ltc_verify_bulk_import_20260809`). PostgreSQL 16 was not available. Formal candidate sign-off requires a PG16 disposable rerun per product policy. `ltc_manager` was not touched.

## BUILD integration

- **No** new Build Home cards.
- Facility Builder: Add individually **or** Bulk Import (prominent on empty state).
- Asset Builder: Add individually **or** Bulk Import (prominent on empty state).

## Tests

- Hermetic: `src/lib/bulk-import/*.hermetic.test.ts`
- Scale DB: `src/lib/bulk-import/bulk-import.scale.db.test.ts` (≥4 floors, ≥17 neighborhoods, ≥200 spaces, ≥250 assets + replay)
- Browser: `npm run test:bulk-import-browser`

## Retained findings

1. Employee CSV import remains immediate upsert without preview — future alignment optional.
2. Facility Builder registry docs still describe FA-only while actions allow MANAGER+ (pre-existing).
3. Unit names remain facility-wide unique — templates must use unique Neighborhood names across floors.
4. Migration count unchanged at 72; no new schema.

## Out of scope (explicit)

Spreadsheet sync, scheduled imports, Sheets/API mass sync, field-mapping wizards, destructive updates, bulk retirement, AI mapping, universal ETL.
