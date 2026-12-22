import type { Page } from "@playwright/test";
import { type App, expect, type Repo, test } from "./fixtures";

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
