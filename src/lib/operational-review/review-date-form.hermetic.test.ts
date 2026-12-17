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
  assert.match(html, /<option[^>]*value="2C"[^>]*selected/);
  assert.match(html, /name="definition"[^>]*value="cooler_temperature"/);
});
