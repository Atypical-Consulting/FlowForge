import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { type App, expect, type Repo, test } from "./fixtures";

async function browseTo(
  { app, page }: { app: App; page: Page },
  repo: Repo,
  file: string,
) {
  await page.setViewportSize({ width: 1700, height: 900 });
  await app.open(repo);
  await page.getByRole("menuitem", { name: "Repository" }).click();
  await page.getByRole("menuitem", { name: "Browse Files" }).click();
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

test("says so when a 3D model is damaged", async ({ app, page, repo }) => {
  repo.commit("model", { "cube.glb": "glTF\u0002\0\0\0damaged" });
  await browseTo({ app, page }, repo, "cube.glb");
  await expect(
    page.getByText("This file is not a valid 3D model"),
  ).toBeVisible();
  await expect(page.getByText(/console/)).toHaveCount(0);
  app.problems = [];
});

/** The app's "Mod" key; the chromium project claims to be Windows on any host. */
const mod = (page: Page) =>
  page.evaluate(() => (/Mac/.test(navigator.userAgent) ? "Meta" : "Control"));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

test("switches repository from Mod+O and shows its files, not the old ones", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  const other = createRepo("other");
  other.commit("other", { "README.md": "# Other repository\n" });
  repo.commit("readme", { "README.md": "# First repository\n" });
  await browseTo({ app, page }, repo, "README.md");
  await expect(
    page.getByRole("heading", { name: "First repository" }),
  ).toBeVisible();

  app.dialogAnswers.push(other.path);
  await page.keyboard.press(`${await mod(page)}+o`);
  await expect(
    page.getByRole("button", { name: "Repository: other" }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: "Repository" }).click();
  await page.getByRole("menuitem", { name: "Browse Files" }).click();
  await page.getByRole("option", { name: "README.md" }).click();
  await expect(
    page.getByRole("heading", { name: "Other repository" }),
  ).toBeVisible();
});

test("clones a local repository while another one is open", async ({
  app,
  page,
  repo,
  createRepo,
  tmp,
}) => {
  const origin = createRepo("origin");
  origin.commit("first", { "a.txt": "a\n" });
  const target = join(tmp, "clones");
  mkdirSync(target);
  await app.open(repo);

  await page.keyboard.press(`${await mod(page)}+Shift+o`);
  await page.getByLabel("Repository URL").fill(origin.path);
  app.dialogAnswers.push(target);
  await page.getByRole("button", { name: "Choose folder" }).click();
  await page.getByRole("button", { name: "Clone", exact: true }).click();

  await expect(
    page.getByRole("button", { name: "Repository: origin" }),
  ).toBeVisible();
  expect(readFileSync(join(target, "origin", "a.txt"), "utf8")).toBe("a\n");
});

test("a clone can be opened, whatever ref format git prefers, or it says why", async ({
  app,
  page,
  repo,
  tmp,
}) => {
  const target = join(tmp, "clones");
  mkdirSync(target);
  await app.open(repo);
  repo.git("config", "--global", "init.defaultRefFormat", "reftable");
  await page.keyboard.press(`${await mod(page)}+Shift+o`);
  const clone = async (url: string) => {
    await page.getByLabel("Repository URL").fill(url);
    app.dialogAnswers.push(target);
    await page.getByRole("button", { name: "Choose folder" }).click();
    await page.getByRole("button", { name: "Clone", exact: true }).click();
  };
  const newer = join(tmp, "newer");
  repo.git("init", "-q", "--object-format=sha256", newer);
  repo.git("-C", newer, "commit", "-q", "--allow-empty", "-m", "first");
  await clone(newer);
  await expect(
    page.getByText(/Could not open the clone: .*SHA-256/),
  ).toBeVisible();

  repo.git("clone", "-q", "--bare", repo.path, join(tmp, "origin.git"));
  await clone(join(tmp, "origin.git"));
  await expect(
    page.getByRole("button", { name: "Repository: origin" }),
  ).toBeVisible();
});

test("sets up an existing folder without touching or committing its files", async ({
  app,
  page,
  tmp,
}) => {
  const dir = join(tmp, "existing");
  mkdirSync(dir);
  writeFileSync(join(dir, "README.md"), "precious\n");
  writeFileSync(join(dir, "secret.env"), "TOKEN=1\n");
  writeFileSync(join(dir, "package.json"), "{}\n");
  app.stubs.set("get_gitignore_template", ({ name }) => ({
    ok: { name, content: "node_modules/\n", source: "bundled" },
  }));
  await app.launch();
  app.dialogAnswers.push(dir);
  await page
    .getByRole("main")
    .getByRole("button", { name: "Open Repository" })
    .click();
  await page.getByRole("button", { name: "Set Up Repository" }).click();
  await expect(page.getByText("1 template selected")).toBeVisible();
  await page.getByRole("button", { name: "README.md" }).click();
  await page.getByRole("checkbox", { name: "Generate README.md" }).check();
  await page.getByRole("button", { name: "Initialize Repository" }).click();

  // Until `git init` ran there is no repository to ask; toPass retries that.
  await expect(() => {
    expect(git(dir, "log", "--format=%s", "--all")).toBe("Initial commit");
  }).toPass({ timeout: 10_000 });
  expect(git(dir, "ls-files").split("\n")).toEqual([".gitignore", "README.md"]);
  expect(readFileSync(join(dir, "README.md"), "utf8")).toBe("precious\n");
});

test("says so when a copy is refused", async ({ app, page, repo }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () =>
      Promise.reject(new Error("not allowed"));
  });
  await app.open(repo);
  await page.getByRole("button", { name: "History", exact: true }).click();
  await page.getByText("fix: second commit").first().click();
  await page.getByTitle("Copy full SHA").click();
  await expect(page.getByText(/Could not copy.*not allowed/)).toBeVisible();
});

test("a link to a heading of another document opens there", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("docs", {
    "guide.md": `# Guide\n\n${"text\n\n".repeat(200)}## The end\n`,
    "README.md": "[jump](guide.md#the-end)\n",
  });
  await browseTo({ app, page }, repo, "README.md");
  await page.getByRole("link", { name: "jump" }).click();
  await expect(page.getByRole("heading", { name: "The end" })).toBeInViewport();
});

test("an image inside a sentence of a README stays in the line", async ({
  app,
  page,
  repo,
}) => {
  const dot =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  repo.commit("icons", {
    "README.md": `Click ![one](${dot}) or ![two](${dot})\n`,
  });
  await browseTo({ app, page }, repo, "README.md");

  const box = async (name: string) =>
    await page.getByRole("img", { name }).boundingBox();
  await expect(page.getByRole("img", { name: "two" })).toBeVisible();
  expect((await box("two"))?.y).toBe((await box("one"))?.y);
});

test("reads a README in Arabic from right to left", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("readme", {
    "README.md": `# FlowForge

مرحبا بكم في المشروع، وهذه فقرة أولى.

- عنصر أول
- مهمة منجزة

English stays as it is.

\`\`\`
npm install # تثبيت
\`\`\`

<div dir="rtl">

FlowForge هو عميل Git

</div>
`,
  });
  await browseTo({ app, page }, repo, "README.md");
  const direction = (text: string) =>
    page
      .getByText(text)
      .last()
      .evaluate((el) => getComputedStyle(el).direction);
  await expect(page.getByText("مرحبا")).toBeVisible();
  expect(await direction("مرحبا")).toBe("rtl");
  expect(await direction("عنصر أول")).toBe("rtl");
  expect(await direction("هو عميل")).toBe("rtl");
  expect(await direction("English stays")).toBe("ltr");
  expect(await direction("npm install")).toBe("ltr");
});

test("tells a screen reader which tasks of a list are done", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("readme", { "README.md": "- [x] Sign in\n- [ ] Sign out\n" });
  await browseTo({ app, page }, repo, "README.md");
  await expect(page.getByRole("checkbox", { name: "Done" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "To do" })).not.toBeChecked();
});

test("asks before the README typed for a new repository is lost", async ({
  app,
  page,
  repo,
  tmp,
}) => {
  const dir = join(tmp, "new");
  mkdirSync(dir);
  await app.open(repo);
  app.dialogAnswers.push(dir);
  await page.keyboard.press(`${await mod(page)}+n`);
  await page.getByRole("button", { name: "README.md" }).click();
  await page.getByRole("checkbox", { name: "Generate README.md" }).check();
  const description = page.getByLabel("Description");
  await description.fill("A long story");
  await description.blur();

  for (const leave of [
    () => page.keyboard.press("Escape"),
    () => page.getByRole("button", { name: "Cancel" }).click(),
  ]) {
    await leave();
    await page.getByRole("button", { name: "Stay" }).click();
    await expect(description).toHaveValue("A long story");
  }
  // Not when it is used
  await page.getByRole("button", { name: "Initialize Repository" }).click();
  await expect(page.getByLabel("Repository: new")).toBeVisible();
  await expect.poll(() => existsSync(join(dir, "README.md"))).toBe(true);
  expect(readFileSync(join(dir, "README.md"), "utf8")).toContain("long story");
});

test("a clone that is tried again does not still say it failed", async ({
  app,
  page,
  createRepo,
  tmp,
}) => {
  const origin = createRepo("origin");
  origin.commit("first", { "a.txt": "a\n" });
  const target = join(tmp, "clones");
  mkdirSync(target);
  await app.launch();
  await page
    .getByRole("main")
    .getByRole("button", { name: "Clone Repository" })
    .click();
  const url = page.getByLabel("Repository URL");
  await url.fill(join(tmp, "nowhere"));
  app.dialogAnswers.push(target);
  await page.getByRole("button", { name: "Choose folder" }).click();
  const clone = page.getByRole("button", { name: "Clone", exact: true });
  await clone.click();
  await expect(page.getByText(/^Clone failed/)).toBeVisible();
  await url.fill(origin.path);
  await clone.click();
  await expect(page.getByLabel("Repository: origin")).toBeVisible();
  await expect(page.getByText(/^Clone failed/)).toHaveCount(0);
});

test("a new repository starts on the default branch of the settings", async ({
  app,
  page,
  repo,
  tmp,
}) => {
  const dir = join(tmp, "new");
  mkdirSync(dir);
  await app.open(repo);
  await page.keyboard.press(`${await mod(page)}+,`);
  await page.getByRole("tab", { name: "Git" }).click();
  const setting = page.getByLabel("Default branch");
  await setting.fill("trunk");
  const saved = () => repo.git("config", "--global", "init.defaultBranch");
  await expect.poll(saved).toBe("trunk");
  await setting.fill("not a name");
  await expect(
    page.getByText(/cannot contain spaces.*Not saved/),
  ).toBeVisible();

  app.dialogAnswers.push(dir);
  await page.keyboard.press(`${await mod(page)}+n`);
  await expect(page.locator("#default-branch")).toHaveValue("trunk");
  expect(saved()).toBe("trunk");
});

test("a file dropped on the welcome page is refused, not initialized", async ({
  app,
  page,
  tmp,
}) => {
  const path = join(tmp, "notes.txt");
  writeFileSync(path, "x");
  await app.launch();
  await expect(async () => {
    // The page may not be listening yet
    await page.evaluate((path) => {
      const { __e2eEmit } = window as unknown as {
        __e2eEmit: (event: string, payload: unknown) => void;
      };
      const position = { x: 1, y: 1 };
      __e2eEmit("tauri://drag-drop", { paths: [path], position });
    }, path);
    await expect(page.getByText("Failed to open repository")).toBeVisible({
      timeout: 500,
    });
  }).toPass({ timeout: 10_000 });
  await expect(page.getByText("Set Up Repository")).toBeHidden();
  app.problems = []; // the refusal is logged too
});

test("the reason a repository could not be created is announced", async ({
  app,
  page,
  repo,
  tmp,
}) => {
  const dir = join(tmp, "new");
  mkdirSync(dir);
  await app.open(repo);
  app.dialogAnswers.push(dir);
  await page.keyboard.press(`${await mod(page)}+n`);
  await page.locator("#default-branch").fill("not a name");
  await page.getByRole("button", { name: "Initialize Repository" }).click();
  await expect(page.getByRole("alert")).toContainText("not a name");
});
