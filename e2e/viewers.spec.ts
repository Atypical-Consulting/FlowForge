import type { Page } from "@playwright/test";
import { type App, expect, type Repo, test } from "./fixtures";

/** Every file viewer, opened from the repository browser. */

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function browse(app: App, page: Page, repo: Repo, file: string) {
  await page.setViewportSize({ width: 1700, height: 900 });
  await app.open(repo);
  await page.getByRole("menuitem", { name: "Repository" }).click();
  await page.getByRole("menuitem", { name: "Browse Files" }).click();
  await page.getByRole("option", { name: file }).click();
}

/** A red triangle whose vertices, colours and texture are all embedded. */
function triangle() {
  const floats = new Float32Array([
    ...[-1, -1, 0, 1, -1, 0, 0, 1, 0], // positions
    ...[0, 0, 1, 0, 0.5, 1], // texture coordinates
  ]);
  const buffer = Buffer.from(floats.buffer).toString("base64");
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 },
        ],
      },
    ],
    materials: [
      {
        doubleSided: true,
        extensions: { KHR_materials_unlit: {} },
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      },
    ],
    extensionsUsed: ["KHR_materials_unlit"],
    textures: [{ source: 0 }],
    images: [{ uri: `data:image/png;base64,${PNG}` }],
    buffers: [
      {
        uri: `data:application/octet-stream;base64,${buffer}`,
        byteLength: floats.byteLength,
      },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 24 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [-1, -1, 0],
        max: [1, 1, 0],
      },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
    ],
  });
}

test("code and text follow a commit made while they are open", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("text", { "notes.txt": "first text\n" });
  await browse(app, page, repo, "notes.txt");
  await expect(page.getByText("first text")).toBeVisible();
  repo.commit("text", { "notes.txt": "second text\n" });
  await expect(page.getByText("second text")).toBeVisible();

  await page.keyboard.press("Escape");
  await page.getByRole("option", { name: "src" }).click();
  await page.getByRole("option", { name: "app.ts" }).click();
  await expect(page.locator(".monaco-editor")).toContainText("const a = 1");
});

test("markdown is rendered", async ({ app, page, repo }) => {
  repo.commit("docs", {
    "guide.md":
      "# Guide\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n[more](other.md)\n",
    "other.md": "# Other page\n",
  });
  await browse(app, page, repo, "guide.md");
  await expect(page.getByRole("heading", { name: "Guide" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "2" })).toBeVisible();
  await page.getByRole("link", { name: "more" }).click();
  await expect(page.getByRole("heading", { name: "Other page" })).toBeVisible();
});

test("an image is displayed", async ({ app, page, repo }) => {
  repo.write("dot.png", Buffer.from(PNG, "base64"));
  repo.commit("image");
  await browse(app, page, repo, "dot.png");
  const image = page.getByRole("img", { name: "dot.png" });
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(1);
});

test("a package shows what its name says", async ({ app, page, repo }) => {
  app.stubs.set("fetch_nuget_info", () => ({
    err: { type: "NotFound", message: "x" },
  }));
  repo.write("My.Package.1.2.3.nupkg", Buffer.from([1, 2, 0, 3]));
  repo.commit("package");
  await browse(app, page, repo, "My.Package.1.2.3.nupkg");
  await expect(
    page.getByRole("heading", { name: /My\.Package/ }),
  ).toBeVisible();
  await expect(page.getByText("v1.2.3")).toBeVisible();
});

test("a 3D model keeps its embedded buffers and textures", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("model", { "model.gltf": triangle() });
  await browse(app, page, repo, "model.gltf");
  await expect(
    page.getByRole("button", { name: "Show metadata" }),
  ).toBeVisible();
  // `app.problems` reports what the content security policy blocks
});

test("a 3D model opened from a commit is that commit's", async ({
  app,
  page,
  repo,
}) => {
  const model = triangle();
  repo.commit("feat: the model", { "model.gltf": model });
  repo.commit("chore: break it", { "model.gltf": "{}" });
  await app.open(repo);
  const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent));
  await page.keyboard.press(mac ? "Meta+2" : "Control+2");
  await page.getByRole("row", { name: /the model/ }).click();
  await page.getByText("model.gltf").first().click();
  await page.getByRole("button", { name: "Show metadata" }).click();
  await expect(page.getByText(`${model.length} B`)).toBeVisible();
});

test("a diff of megabytes on one line leaves the window usable", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("build", { "bundle.txt": "x".repeat(2_000_000) });
  repo.write("bundle.txt", `${"x".repeat(1_999_000)}y`);
  await app.open(repo);
  await page.getByText("bundle.txt").first().click();
  const lines = page.locator(".monaco-diff-editor .view-line");
  await expect(lines.first()).toContainText("xxx");
  // Wrapped, the deleted line alone made tens of thousands of elements
  await page.waitForTimeout(2000);
  expect(await page.locator(".monaco-diff-editor *").count()).toBeLessThan(
    5000,
  );
});
