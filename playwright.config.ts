import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 1431);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1200, height: 800 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  // WebKit is what the app runs on under macOS and Linux, Chromium on Windows.
  projects: [
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: null } },
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: null } },
  ].map((p) => ({
    ...p,
    use: { ...p.use, viewport: { width: 1200, height: 800 } },
  })),
  webServer: {
    command: `npx vite build && npx vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
