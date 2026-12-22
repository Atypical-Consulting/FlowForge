import { defineConfig, devices } from "@playwright/test";
import base from "../playwright.config";

/** Pictures for the website, see site-shots.capture.ts. Not a test suite. */
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "site-shots.capture.ts",
  webServer: { ...base.webServer, cwd: ".." } as typeof base.webServer,
  projects: [
    {
      name: "shots",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
      },
    },
  ],
});
