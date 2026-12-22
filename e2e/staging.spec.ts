import type { Page } from "@playwright/test";
import { expect, type Repo, test } from "./fixtures";

// Stop the UI's polling before the fixture stops the backend it polls.
test.afterEach(({ page }) => page.close());

test("leaves the diff views without an editor error", async ({
  app,
  page,
  repo,
}) => {
  repo.write("README.md", "# Demo\nmore\n");
  repo.write("new.txt", "new\n");
  await app.open(repo);
  await page.getByText("README.md").first().click();
  await expect(page.locator(".view-line").first()).toBeVisible();
  // To the single-sided editor of an added file and back.
  await page.getByText("new.txt").first().click();
  await expect(page.locator(".monaco-diff-editor")).toHaveCount(0);
  await page.getByText("README.md").first().click();
  await expect(page.locator(".monaco-diff-editor").first()).toBeVisible();

  await page.getByRole("button", { name: "Expand diff to full view" }).click();
  await expect(page.getByText("Stage Hunk")).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.locator(".monaco-diff-editor")).toHaveCount(0);
  // `app` fails the test if anything was logged as an error.
});

test("shows a change of indentation", async ({ app, page, repo }) => {
  repo.write("src/app.ts", "  export const a = 1;\nexport const b = 2;\n");
  await app.open(repo);
  await page.getByText("app.ts").first().click();
  await expect(page.locator(".line-insert").first()).toBeVisible();
});

const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => `line ${i + 1}`);
const text = (l: string[]) => `${l.join("\n")}\n`;

async function openDiff(page: Page, file: string) {
  await page.getByText(file).first().click();
  await page.getByRole("button", { name: "Expand diff to full view" }).click();
  await expect(page.locator(".line-stage-checkbox").first()).toBeVisible();
}

test("stages one hunk with its button", async ({ app, page, repo }) => {
  const old = lines(30);
  repo.commit("base", { "a.txt": text(old) });
  repo.write("a.txt", text(["top", ...old, "bottom"]));
  await app.open(repo);
  await openDiff(page, "a.txt");
  await page.getByText("Stage Hunk").nth(1).click();
  await expect
    .poll(() => repo.git("show", ":a.txt"))
    .toBe([...old, "bottom"].join("\n"));
});

test("stages only the ticked line", async ({ app, page, repo }) => {
  repo.write("README.md", "# Demo\none\ntwo\n");
  await app.open(repo);
  await openDiff(page, "README.md");
  await page.locator(".line-stage-checkbox").nth(1).click();
  await page.getByText("Stage 1 Line").click();
  await expect.poll(() => repo.git("show", ":README.md")).toBe("# Demo\ntwo");
});

// Old line 3 is replaced by new line 3: two changes with the same number.
for (const view of ["inline", "side-by-side"]) {
  test(`tells a deleted line from an added one, ${view}`, async ({
    app,
    page,
    repo,
  }) => {
    repo.commit("base", { "a.txt": "a\nb\ngone\nc\nd\n" });
    repo.write("a.txt", "a\nb\nadded\nc\nd\n");
    await app.open(repo);
    await openDiff(page, "a.txt");
    if (view === "side-by-side")
      await page.getByRole("button", { name: "Side-by-side" }).click();
    const deleted = page.locator(".original .line-stage-checkbox");
    await expect(deleted).toHaveCount(1);
    await expect(page.locator(".modified .line-stage-checkbox")).toHaveCount(1);
    await deleted.click();
    await page.getByText("Stage 1 Line").click();
    await expect.poll(() => repo.git("show", ":a.txt")).toBe("a\nb\nc\nd");
  });
}

test("follows edits made outside the app", async ({ app, page, repo }) => {
  repo.write("README.md", "# Demo\none\n");
  await app.open(repo);
  await page.getByText("README.md").first().click();
  await expect(page.locator(".view-line", { hasText: "one" })).toBeVisible();
  repo.write("README.md", "# Demo\npreview\n");
  await expect(
    page.locator(".view-line", { hasText: "preview" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Expand diff to full view" }).click();
  await expect(page.getByText("Stage Hunk")).toBeVisible();
  repo.write("README.md", "# Demo\ninserted\npreview\n");
  await expect(
    page.locator(".modified .view-line", { hasText: "inserted" }),
  ).toBeVisible();
});

test("says so when staging fails", async ({ app, page, repo }) => {
  repo.write("README.md", "# Demo\none\n");
  await app.open(repo);
  await openDiff(page, "README.md");
  const lock = ".git/index.lock"; // as while another git command is running
  repo.write(lock, "");
  await page.getByText("Stage Hunk").click();
  await expect(page.getByText(/Could not stage/)).toHaveCount(1);
  await page.getByRole("button", { name: "Close blade" }).click();
  await page.getByText("README.md").first().hover();
  await page.getByTitle("Stage", { exact: true }).click();
  await expect(page.getByText(/Could not stage/)).toHaveCount(2);
});

/** a.txt is staged and changed again; b.txt comes after it. */
function partiallyStaged(repo: Repo) {
  repo.commit("base", { "a.txt": "a\n", "b.txt": "b\n" });
  repo.write("a.txt", "a\nstaged\n");
  repo.git("add", "a.txt");
  repo.write("a.txt", "a\nstaged\nunstaged\n");
  repo.write("b.txt", "b\nbb\n");
}

test("steps past a partially staged file", async ({ app, page, repo }) => {
  partiallyStaged(repo);
  await app.open(repo);
  await expect(
    page.locator(".view-line", { hasText: /^staged/ }),
  ).toBeVisible();
  const next = page.getByRole("button", { name: /next file/i });
  await next.click();
  await expect(
    page.locator(".view-line", { hasText: "unstaged" }),
  ).toBeVisible();
  await next.click();
  await expect(page.locator(".view-line", { hasText: "bb" })).toBeVisible();

  await page.getByRole("button", { name: "Expand diff to full view" }).click();
  await expect(page.getByText("3 / 3")).toBeVisible();
  // The split view is still on screen while it animates out.
  await page
    .getByRole("toolbar", { name: "Diff viewer controls" })
    .getByRole("button", { name: "Previous file" })
    .click();
  await expect(page.getByText("2 / 3")).toBeVisible();
});

test("stages files with the keyboard", async ({ app, page, repo }) => {
  repo.commit("base", { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
  for (const f of ["a", "b", "c"]) repo.write(`${f}.txt`, "changed\n");
  await app.open(repo);
  const staged = () => repo.git("diff", "--cached", "--name-only");
  await page.getByText("a.txt", { exact: true }).first().click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect.poll(staged).toBe("b.txt");
  // Still in the list after the row moved to the other section.
  await expect(
    page.getByRole("button", { name: "Unstage b.txt" }),
  ).toBeAttached();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect.poll(staged).toBe("a.txt\nb.txt");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Close blade" })).toBeVisible();
});
