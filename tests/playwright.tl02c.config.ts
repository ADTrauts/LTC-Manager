import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tl02c",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.TL02C_BASE_URL,
    channel: "chrome",
    headless: true,
    viewport: { width: 1400, height: 960 },
  },
});
