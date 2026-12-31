import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ReviewDateForm } from "@/app/(protected)/reports/review-date-form";

test("Apply keeps a historical room and definition when no current room is listed", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewDateForm, {
      start: "2026-12-14",
      end: "2026-12-13",
      todayKey: "2026-12-16",
      spaceId: "2C",
      locationOptions: [],
      definition: "cooler_temperature",
      testId: "review-dates",
    }),
  );
  // Both filters are selects. The browser submits the selected option in each named control.
  assert.match(html, /<select\b[^>]*name="spaceId"[^>]*>(?:(?!<\/select>)[\s\S])*?<option[^>]*value="2C"[^>]*selected/);
  assert.match(html, /<select\b[^>]*name="definition"[^>]*>(?:(?!<\/select>)[\s\S])*?<option[^>]*value="cooler_temperature"[^>]*selected/);
  assert.match(html, /Selected form · no checks found/);
});

test("an equipment filter survives Apply after its assignment ends", () => {
  const html = renderToStaticMarkup(createElement(ReviewDateForm, {
    start: "2026-12-14",
    end: "2026-12-14",
    todayKey: "2026-12-16",
    spaceId: null,
    assetId: "past-asset",
    auditSlots: [],
    locationOptions: [],
    testId: "review-equipment",
  }));
  assert.match(html, /<select\b[^>]*name="assetId"[^>]*>(?:(?!<\/select>)[\s\S])*?<option[^>]*value="past-asset"[^>]*selected/);
  assert.match(html, /Selected equipment · no checks found/);
  assert.doesNotMatch(html, /name="spaceId"/);
});
