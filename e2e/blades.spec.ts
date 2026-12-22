import type { Page } from "@playwright/test";
import { expect, type Repo, test } from "./fixtures";

const mod = () =>
  test.info().project.use.userAgent?.includes("Mac") ? "Meta" : "Control";

// Stop the UI's polling before the fixture stops the backend it polls.
test.afterEach(({ page }) => page.close());

const blade = (page: Page, name: string | RegExp) =>
  page.getByRole("region", { name, exact: true });
const strip = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name });

/** Opens the list of commits; the test repository has "second commit" last. */
async function openHistory(page: Page) {
  await page.keyboard.press(`${mod()}+2`);
  await expect(page.getByText("second commit").first()).toBeVisible();
}

function threeCommits(repo: Repo) {
  repo.commit("feat: one", { "one.txt": "1\n" });
  repo.commit("feat: two", { "two.txt": "2\n" });
}

test("a commit opens beside the list, and the next one takes its place", async ({
  app,
  repo,
  page,
}) => {
  threeCommits(repo);
  await app.open(repo);
  await openHistory(page);
  const list = blade(page, "History");
  await list.getByText("feat: one").click();
  await expect(blade(page, /^Commit [0-9a-f]{7}$/)).toContainText("one.txt");
  await expect(list).toBeVisible();

  await list.getByText("feat: two").click();
  const commit = blade(page, /^Commit [0-9a-f]{7}$/);
  await expect(commit).toHaveCount(1);
  await expect(commit).toContainText("two.txt");
  await expect(list.locator("[aria-current]")).toContainText("feat: two");

  // A third level: the list becomes a strip that leads back to it.
  await commit.getByText("two.txt").click();
  await expect(blade(page, "two.txt")).toBeVisible();
  await expect(commit).toBeVisible();
  await expect(list).toBeHidden();
  await strip(page, "Return to History").click();
  await expect(list).toBeVisible();
  await expect(commit).toHaveCount(0);
});

test("without room, the parent is a strip and keeps its place", async ({
  app,
  repo,
  page,
}) => {
  for (let i = 0; i < 60; i++) repo.commit(`chore: number ${i}.`);
  await page.setViewportSize({ width: 900, height: 600 });
  await app.open(repo);
  await openHistory(page).catch(() => {});
  const list = blade(page, "History");
  await list.getByText("number 59.").hover();
  await page.mouse.wheel(0, 650);
  await expect(list.getByText("number 59.")).toHaveCount(0);
  const row = list.getByText(/number 3\d\./).last();
  const text = (await row.textContent()) ?? "";
  await row.click();
  await expect(list).toBeHidden();
  await strip(page, "Return to History").click();
  await expect(list.getByText(text)).toBeInViewport();
});

test("the keyboard moves between the blades and closes them", async ({
  app,
  repo,
  page,
}) => {
  threeCommits(repo);
  await app.open(repo);
  await openHistory(page);
  const list = blade(page, "History");
  await list.getByText("feat: one").click();
  const commit = blade(page, /^Commit [0-9a-f]{7}$/);
  await expect(commit).toBeFocused();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(list).toBeFocused();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(commit).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(commit).toHaveCount(0);
  // Back on the row that opened it.
  await expect(list.getByRole("grid", { name: "Commits" })).toBeFocused();
  await expect(list.getByRole("row", { selected: true })).toContainText(
    "feat: one",
  );
});

test("a blade expands to the whole width, and its parent keeps its own", async ({
  app,
  repo,
  page,
}) => {
  await app.open(repo);
  await openHistory(page);
  const list = blade(page, "History");
  await list.getByText("second commit").first().click();
  const width = async () => Math.round((await list.boundingBox())?.width ?? 0);
  const handle = page.getByRole("separator", { name: "Resize History" });
  const box = await handle.boundingBox();
  if (!box) throw new Error("no resize handle");
  const before = await width();
  await page.mouse.move(box.x + 2, 300);
  await page.mouse.down();
  await page.mouse.move(box.x - 30, 300, { steps: 4 });
  await page.mouse.up();
  await expect.poll(width).toBe(before - 32);

  await page.getByRole("button", { name: "Expand blade" }).click();
  await expect(list).toBeHidden();
  await page.keyboard.press("Escape");
  await expect.poll(width).toBe(before - 32);

  // Remembered for the next commit, and after a restart.
  await page.getByRole("button", { name: "Close blade" }).click();
  await page.reload();
  await expect(page.getByLabel("Branch: main")).toBeVisible();
  await openHistory(page);
  await list.getByText("second commit").first().click();
  await expect.poll(width).toBe(before - 32);
});

test("the open diff follows the selection in the changes", async ({
  app,
  repo,
  page,
}) => {
  repo.commit("base", { "a.txt": "a\n", "b.txt": "b\n" });
  repo.write("a.txt", "a changed\n");
  repo.write("b.txt", "b changed\n");
  await app.open(repo);
  const list = blade(page, "Changes");
  await list.getByText("a.txt").first().click();
  await page.getByRole("button", { name: "Expand diff to full view" }).click();
  await expect(blade(page, "a.txt")).toBeVisible();
  await list.getByText("b.txt").first().click();
  await expect(blade(page, "b.txt")).toBeVisible();
  await expect(blade(page, "a.txt")).toHaveCount(0);
  await expect(
    page.locator(".view-line", { hasText: "b changed" }),
  ).toBeVisible();
});
