import type { Page } from "@playwright/test";
import { expect, type Repo, test } from "./fixtures";

/** What the keyboard alone can do, and where it is left afterwards. */

/** See `ui-shell.spec.ts`: the app follows the emulated platform. */
const mod = () =>
  test.info().project.use.userAgent?.includes("Mac") ? "Meta" : "Control";

const LINES = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);

/** A file changed on lines 3, 20 and 38, i.e. in three hunks. */
async function openThreeHunks(
  { app, page }: { app: { open(repo: Repo): Promise<void> }; page: Page },
  repo: Repo,
) {
  repo.commit("base", { "f.txt": `${LINES.join("\n")}\n` });
  const now = LINES.map((l, i) => ([2, 19, 37].includes(i) ? `${l} new` : l));
  repo.write("f.txt", `${now.join("\n")}\n`);
  await app.open(repo);
  await expect(page.getByText("Stage hunk")).toHaveCount(3);
}

const staged = (repo: Repo) =>
  repo
    .git("diff", "--cached", "-U0")
    .split("\n")
    .filter((l) => /^[+-]line/.test(l));

test("a screen reader reaches the buttons above the hunks", async ({
  app,
  page,
  repo,
}) => {
  await openThreeHunks({ app, page }, repo);
  await expect(page.getByRole("button", { name: /^Stage hunk/ })).toHaveCount(
    3,
  );
});

test("Space ticks a line, which the shortcut stages", async ({
  app,
  page,
  repo,
}) => {
  await openThreeHunks({ app, page }, repo);
  await page.locator(".modified .view-line", { hasText: "line 3 new" }).click();
  await page.keyboard.press("Space");
  await expect(page.getByText("Stage 1 line")).toBeVisible();
  await page.keyboard.press(`${mod()}+Shift+s`);
  await expect.poll(() => staged(repo)).toEqual(["+line 3 new"]);
});
