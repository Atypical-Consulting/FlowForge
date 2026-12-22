import type { Page } from "@playwright/test";
import { type App, expect, type Repo, test } from "./fixtures";

// Stop the UI's polling before the fixture stops the backend it polls.
test.afterEach(({ page }) => page.close());

const base = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
const text = (edits: Record<number, string>) =>
  `${base.map((l, i) => edits[i + 1] ?? l).join("\n")}\n`;

/** Merge `topic` into `main` and stop on the conflicts. */
function conflict(repo: Repo, before: Files, ours: Files, theirs: Files) {
  repo.commit("base", before);
  repo.git("switch", "-q", "-c", "topic");
  repo.commit("theirs", theirs);
  repo.git("switch", "-q", "main");
  repo.commit("ours", ours);
  expect(() => repo.git("merge", "topic")).toThrow();
}
type Files = Record<string, string>;

async function openResolver(app: App, page: Page, repo: Repo) {
  await app.open(repo);
  await page.getByRole("button", { name: "Open conflict resolver" }).click();
  await expect(page.getByText("Result (Editable)")).toBeVisible();
}

test("accepting one side keeps what the other merged cleanly", async ({
  app,
  page,
  createRepo,
}) => {
  const repo = createRepo();
  conflict(
    repo,
    { "a.txt": text({}) },
    { "a.txt": text({ 2: "ours 2", 15: "ours 15", 28: "clean ours" }) },
    { "a.txt": text({ 2: "theirs 2", 8: "clean theirs", 15: "theirs 15" }) },
  );
  await openResolver(app, page, repo);
  await page.getByLabel("Accept Theirs for conflict 1").click();
  const done = page.getByRole("button", { name: "Mark file as resolved" });
  await expect(done).toBeDisabled();
  await page.getByLabel("Accept Ours for conflict 2").click();
  await done.click();

  await expect.poll(() => repo.git("ls-files", "-u")).toBe("");
  expect(`${repo.git("show", ":a.txt")}\n`).toBe(
    text({ 2: "theirs 2", 8: "clean theirs", 15: "ours 15", 28: "clean ours" }),
  );
  await page.getByRole("button", { name: "Commit", exact: true }).click();
  await expect
    .poll(() => repo.git("log", "-1", "--format=%P").split(" ").length)
    .toBe(2);
  expect(repo.git("status", "--porcelain")).toBe("");
});

test("edits each result on its own", async ({
  app,
  page,
  createRepo,
  browserName,
}) => {
  // The emulated platform decides, not the host: Desktop Chrome is Windows,
  // Desktop Safari is macOS.
  const mod = browserName === "chromium" ? "Control" : "Meta";
  const repo = createRepo();
  conflict(
    repo,
    { "a.txt": "a\n", "b.txt": "b\n" },
    { "a.txt": "a ours\n", "b.txt": "b ours\n" },
    { "a.txt": "a theirs\n", "b.txt": "b theirs\n" },
  );
  await openResolver(app, page, repo);
  const result = page.locator(".monaco-editor").last();
  await expect(result).toContainText("a ours");
  await result.locator(".view-line").first().click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type("mergedx");
  await page.keyboard.press("Backspace"); // must not navigate back
  await expect(result).toContainText("merged");
  await expect(
    page.getByRole("button", { name: "Mark file as resolved" }),
  ).toBeEnabled();

  await page.getByRole("button", { name: /b\.txt.*resolved/ }).click();
  await expect(result).toContainText("b ours");
  await page.getByRole("button", { name: /a\.txt.*resolved/ }).click();
  await expect(result).toContainText("merged");
  // Undo must not bring the text of b.txt into a.txt.
  await result.locator(".view-line").first().click();
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.type("!"); // proves the undo has been handled
  await expect(result).toContainText("!");
  await expect(result).toContainText("merged");
  await page.getByRole("button", { name: "Mark file as resolved" }).click();
  await expect.poll(() => repo.read("a.txt")).toContain("merged");
});
