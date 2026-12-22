import type { Page } from "@playwright/test";
import { type App, expect, type Repo, test } from "./fixtures";

async function browseTo(
  { app, page }: { app: App; page: Page },
  repo: Repo,
  file: string,
) {
  await page.setViewportSize({ width: 1700, height: 900 });
  await app.open(repo);
  await page.getByRole("button", { name: "Browse Repository" }).click();
  await page.getByRole("option", { name: file }).click();
}

test("a 3D model comes back after the graphics context was lost", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("model", {
    "cube.gltf":
      '{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[]}]}',
  });
  await browseTo({ app, page }, repo, "cube.gltf");

  const canvas = page.locator("canvas");
  await expect(
    page.getByRole("button", { name: "Show metadata" }),
  ).toBeVisible();
  await canvas.evaluate((el: HTMLCanvasElement) => {
    const gl = el.getContext("webgl2")?.getExtension("WEBGL_lose_context");
    gl?.loseContext();
    setTimeout(() => gl?.restoreContext(), 200);
  });
  await expect(page.getByText("3D rendering context lost")).toBeVisible();
  // 300 is the width of a canvas that nothing draws on
  await expect
    .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width))
    .toBeGreaterThan(300);
});
