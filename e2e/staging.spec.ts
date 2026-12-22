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

  await page.getByRole("button", { name: "Expand diff" }).click();
  await expect(page.getByText("Stage hunk")).toBeVisible();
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
  await expect(page.locator(".line-stage-checkbox").first()).toBeVisible();
}

test("stages one hunk with its button", async ({ app, page, repo }) => {
  const old = lines(30);
  repo.commit("base", { "a.txt": text(old) });
  repo.write("a.txt", text(["top", ...old, "bottom"]));
  await app.open(repo);
  await openDiff(page, "a.txt");
  await page.getByText("Stage hunk").nth(1).click();
  await expect
    .poll(() => repo.git("show", ":a.txt"))
    .toBe([...old, "bottom"].join("\n"));
});

test("stages only the ticked line", async ({ app, page, repo }) => {
  repo.write("README.md", "# Demo\none\ntwo\n");
  await app.open(repo);
  await openDiff(page, "README.md");
  await page.locator(".line-stage-checkbox").nth(1).click();
  await page.getByText("Stage 1 line").click();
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
    await page.getByText("Stage 1 line").click();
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

  await page.getByRole("button", { name: "Expand diff" }).click();
  await expect(page.getByText("Stage hunk")).toBeVisible();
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
  await page.getByText("Stage hunk").click();
  await expect(page.getByText(/Could not stage/)).toHaveCount(1);
  await page.getByRole("button", { name: "Stage README.md" }).click();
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

  await page.getByRole("button", { name: "Expand diff" }).click();
  await expect(page.getByText("3 / 3")).toBeVisible();
  await page.getByRole("button", { name: "Previous file" }).click();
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
  await expect(
    page.getByRole("button", { name: "Restore diff" }),
  ).toBeVisible();
});

test("expanding the diff keeps the ticked lines and the place in it", async ({
  app,
  page,
  repo,
}) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const old = lines(200);
  repo.commit("base", { "a.txt": text(old), "b.txt": "b\n" });
  repo.write("a.txt", text(old.map((l, i) => (i % 5 ? l : `${l} changed`))));
  repo.write("b.txt", "bb\n");
  await app.open(repo);
  await openDiff(page, "a.txt");
  await page.locator(".view-lines").last().hover();
  await page.mouse.wheel(0, 1500);
  await expect(page.getByText("line 1 changed")).toHaveCount(0);
  await page.locator(".line-stage-checkbox").nth(3).click();
  await expect(page.locator(".line-stage-checkbox-checked")).toHaveCount(1);
  // The code that is on screen, whatever the width.
  const top = async () => {
    const all = await page.locator(".modified .view-line").allTextContents();
    return Math.min(
      ...all.map((l) => Number(/line.(\d+)/.exec(l)?.[1] ?? 999)),
    );
  };
  const before = await top();
  const list = page.getByRole("region", { name: "Changed files" });

  await page.getByRole("button", { name: "Expand diff" }).click();
  const diff = page.getByRole("region", { name: "Diff preview" });
  await expect
    .poll(async () => (await diff.boundingBox())?.width)
    .toBeGreaterThan(850);
  await expect(page.locator(".line-stage-checkbox-checked")).toHaveCount(1);
  expect(Math.abs((await top()) - before)).toBeLessThan(12);
  // What is under it cannot be reached, by the keyboard either.
  await expect(list.locator("xpath=..")).toHaveAttribute("inert", "");

  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await diff.boundingBox())?.width)
    .toBeLessThan(600);
  await expect(page.locator(".line-stage-checkbox-checked")).toHaveCount(1);

  // Another file and back: at the same place again.
  const place = await top();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.locator(".view-line", { hasText: "bb" })).toBeVisible();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(top).toBe(place);
});

test("the keyboard expands the diff and comes back to the list", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("base", { "a.txt": "a\n", "b.txt": "b\n" });
  for (const f of ["a", "b"]) repo.write(`${f}.txt`, `${f}${f}\n`);
  await app.open(repo);
  await page.getByText("a.txt", { exact: true }).first().click();
  await page.keyboard.press("Enter");
  const diff = page.getByRole("region", { name: "Diff preview" });
  await expect(diff).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.locator(".view-line", { hasText: "bb" })).toBeVisible();
  // From within the editor too, whose own Escape only unticks lines.
  await page.locator(".modified .view-line", { hasText: "bb" }).click();
  await page.locator(".line-stage-checkbox").first().click();
  await expect(page.locator(".line-stage-checkbox-checked")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".line-stage-checkbox-checked")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Restore diff" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Expand diff" })).toBeVisible();
  await page.getByText("b.txt", { exact: true }).first().click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("region", { name: "Changed files" }),
  ).toBeFocused();
});

test("side by side takes the room it needs", async ({ app, page, repo }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  repo.commit("base", { "a.txt": "a\n" });
  repo.write("a.txt", "b\n");
  await app.open(repo);
  await openDiff(page, "a.txt");
  await page.getByRole("button", { name: "Side-by-side" }).click();
  await expect(
    page.getByRole("button", { name: "Restore diff" }),
  ).toBeVisible();
  await expect(page.locator(".monaco-diff-editor.side-by-side")).toBeVisible();
});

test("the focus goes from file to file, and stays in the list", async ({
  app,
  page,
  repo,
}) => {
  repo.commit("base", { "a.txt": "a\n", "b.txt": "b\n" });
  for (const f of ["a", "b"]) repo.write(`${f}.txt`, `${f}${f}\n`);
  await app.open(repo);
  const row = (name: string) => page.getByRole("button", { name, exact: true });
  await row("a.txt").focus();
  await page.keyboard.press("ArrowDown");
  await expect(row("b.txt")).toBeFocused();
  await page.keyboard.press("Space");
  await expect
    .poll(() => repo.git("diff", "--cached", "--name-only"))
    .toBe("b.txt");
  await expect(row("b.txt")).toHaveAttribute("aria-current", "true");
  await expect
    .poll(() =>
      page.evaluate(
        () => !!document.activeElement?.closest('[aria-label="Changed files"]'),
      ),
    )
    .toBe(true);
});

test("the command palette opens from within the diff", async ({
  app,
  page,
  repo,
}) => {
  repo.write("README.md", "# Demo\none\n");
  await app.open(repo);
  await page.locator(".modified .view-line", { hasText: "one" }).click();
  const mac = test.info().project.use.userAgent?.includes("Mac");
  await page.keyboard.press(mac ? "Meta+k" : "Control+k");
  await expect(page.getByLabel("Search commands")).toBeFocused();
});
