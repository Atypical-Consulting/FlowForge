import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { type App, expect, type Repo, test } from "./fixtures";

/** The history table, checked with what git says. */

// Stop the UI's polling before the fixture stops the backend it polls.
test.afterEach(({ page }) => page.close());

const grid = (page: Page) => page.getByRole("grid", { name: "Commits" });
const row = (page: Page, name: string | RegExp) =>
  grid(page).getByRole("row", { name });
const rows = (page: Page) => grid(page).locator("[data-index]");
const selected = (page: Page) =>
  grid(page).getByRole("row", { selected: true });
const uncommitted = "Uncommitted changes";

async function openHistory(app: App, page: Page, repo: Repo) {
  await app.open(repo);
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(rows(page).first()).toBeVisible();
}

/** `count` commits on main, "number 1" first, with a merge every ten. */
function longHistory(repo: Repo, count: number) {
  let stream = "";
  const commit = (
    mark: number,
    ref: string,
    text: string,
    ...from: string[]
  ) => {
    stream += `commit refs/heads/${ref}\nmark :${mark}\ncommitter E <e@example.test> ${1_600_000_000 + mark * 60} +0000\ndata ${text.length}\n${text}\n`;
    from.forEach((f, i) => {
      stream += `${i ? "merge" : "from"} ${f}\n`;
    });
  };
  commit(1, "main", "number 1");
  for (let i = 2; i <= count; i++) {
    if (i % 10 === 5) commit(i, "side", `number ${i}`, `:${i - 1}`);
    else if (i % 10 === 6) commit(i, "main", `number ${i}`, `:${i - 2}`);
    else if (i % 10 === 7)
      commit(i, "main", `number ${i}`, `:${i - 1}`, `:${i - 2}`);
    else commit(i, "main", `number ${i}`, `:${i - 1}`);
  }
  execFileSync("git", ["fast-import", "--quiet", "--force"], {
    cwd: repo.path,
    input: stream,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  repo.git("reset", "-q", "--hard", "main");
}

test("draws the graph of git, one commit per row", async ({
  app,
  page,
  repo,
}) => {
  repo.git("checkout", "-q", "-b", "side");
  repo.commit("feat: on the side", { "s.txt": "s\n" });
  repo.git("checkout", "-q", "main");
  repo.commit("feat: on main", { "m.txt": "m\n" });
  repo.git("merge", "-q", "--no-ff", "-m", "merge: side", "side");
  repo.git("tag", "v1.0.0");
  repo.git("remote", "add", "origin", "https://example.test/r.git");
  repo.git("update-ref", "refs/remotes/origin/main", "main");
  repo.write("new.txt", "x\n");
  await openHistory(app, page, repo);

  const expected = repo
    .git("log", "--all", "--date-order", "--format=%h %s")
    .split("\n");
  await expect(rows(page)).toHaveCount(expected.length + 1);
  await expect(rows(page).first()).toContainText(uncommitted);
  for (const [i, line] of expected.entries()) {
    const [hash, ...subject] = line.split(" ");
    await expect(rows(page).nth(i + 1)).toContainText(hash);
    await expect(rows(page).nth(i + 1)).toContainText(subject.join(" "));
  }

  // 5 commits on 2 lanes, 5 links to parents
  const nodes = grid(page).locator("[data-node]");
  await expect(nodes).toHaveCount(5);
  await expect(grid(page).locator('[data-link="out"]')).toHaveCount(5);
  expect(
    new Set(
      await nodes.evaluateAll((all) =>
        all.map((n) => (n as SVGElement).dataset.node),
      ),
    ).size,
  ).toBe(2);

  const head = row(page, /merge: side/);
  await expect(head).toContainText("Current commit, Merge");
  await expect(head).toContainText("Branch main, checked out, also on origin");
  await expect(head).toContainText("Tag v1.0.0");

  await rows(page).first().click();
  await expect(page.getByRole("region", { name: "Changes" })).toBeVisible();
});

test("the keyboard reads the history", async ({ app, page, repo }) => {
  longHistory(repo, 100);
  await openHistory(app, page, repo);
  await grid(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(selected(page)).toContainText("number 100");
  await page.keyboard.press("ArrowDown");
  await expect(selected(page)).toContainText("number 99");
  await expect(grid(page)).toHaveAttribute(
    "aria-activedescendant",
    (await selected(page).getAttribute("id")) ?? "",
  );
  await page.keyboard.press("End");
  await expect(selected(page)).toContainText("number 1");
  await expect(selected(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("PageUp");
  await expect(selected(page)).not.toHaveAttribute("data-index", "99");
  await page.keyboard.press("Home");
  await expect(selected(page)).toContainText("number 100");
  await expect(selected(page)).toBeInViewport({ ratio: 1 });

  await page.keyboard.press("Enter");
  const heading = (name: string) =>
    page.getByRole("heading", { name, exact: true });
  await expect(heading("number 100")).toBeVisible();
  // Back in the list, the details follow the selection and leave the focus.
  await page.keyboard.press("Alt+ArrowLeft");
  await grid(page).focus();
  for (const n of [99, 98, 97]) {
    await page.keyboard.press("ArrowDown");
    await expect(heading(`number ${n}`)).toBeVisible();
    await expect(grid(page)).toBeFocused();
  }
});

test("loads the whole history without moving or recolouring a row", async ({
  app,
  page,
  repo,
}) => {
  longHistory(repo, 1700);
  await openHistory(app, page, repo);
  await expect(grid(page)).toHaveAttribute("aria-rowcount", "1701");
  const graphOf = (n: number) =>
    row(page, new RegExp(`number ${n}\\b`))
      .locator("svg")
      .first()
      .innerHTML()
      // Except that the line of the selected commit stands out
      .then((svg) => svg.replaceAll(' stroke-width="3"', ""));
  const before = await graphOf(1695);

  await grid(page).focus();
  await expect(async () => {
    await page.keyboard.press("End");
    await expect(selected(page)).toContainText(/number 1(?!\d)/, {
      timeout: 200,
    });
  }).toPass();
  await expect(rows(page).last()).toContainText("number 1");

  await page.keyboard.press("Home");
  expect(await graphOf(1695)).toBe(before);
});

test("a page that fails leaves the commits, and can be asked for again", async ({
  app,
  page,
  repo,
}) => {
  longHistory(repo, 700);
  await openHistory(app, page, repo);
  app.stubs.set("get_commit_graph", () => ({
    err: { type: "Internal", message: "disk gone" },
  }));
  await grid(page).focus();
  await page.keyboard.press("End");
  await expect(page.getByText(/Could not load more commits/)).toBeVisible();
  await expect(selected(page)).toBeInViewport();

  app.stubs.delete("get_commit_graph");
  await page.getByRole("button", { name: "Load more commits" }).click();
  await expect(async () => {
    await page.keyboard.press("End");
    await grid(page).focus();
    await expect(rows(page).last()).toContainText("number 1");
  }).toPass();
});

test("keeps its place behind the commit it opened, whatever loads meanwhile", async ({
  app,
  page,
  repo,
}) => {
  longHistory(repo, 1300);
  await page.setViewportSize({ width: 900, height: 600 });
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  app.stubs.set("get_commit_graph", async (args) => {
    // The first page as usual; the next only once the list is hidden
    if (args.offset) await held;
    return app.backend.call("get_commit_graph", args);
  });
  await openHistory(app, page, repo);
  await grid(page).evaluate((el) => {
    el.scrollTop = 440 * 28;
  });
  const target = row(page, /number 850\b/);
  await expect(target).toBeVisible();
  const top = async () => Math.round((await target.boundingBox())?.y ?? 0);
  const before = await top();
  await target.click();
  await expect(page.getByRole("heading", { name: "number 850" })).toBeVisible();
  await expect(grid(page)).toBeHidden();

  answer();
  repo.git("commit", "-q", "--allow-empty", "-m", "made elsewhere");
  await expect(page.locator('[role="grid"]')).toHaveAttribute(
    "aria-rowcount",
    "1302",
  );
  await page.getByRole("button", { name: "Return to History" }).click();
  await expect(target).toBeInViewport({ ratio: 1 });
  expect(await top()).toBe(before);
});

test("a commit made elsewhere leaves the view where it is", async ({
  app,
  page,
  repo,
}) => {
  longHistory(repo, 300);
  await openHistory(app, page, repo);
  await row(page, /number 299\b/).click();
  await page.keyboard.press("Escape");
  await grid(page).evaluate((el) => {
    el.scrollTop = 100 * 28;
  });
  const target = row(page, /number 190\b/);
  const top = async () => Math.round((await target.boundingBox())?.y ?? 0);
  await expect(target).toBeVisible();
  const before = await top();

  repo.git("commit", "-q", "--allow-empty", "-m", "made elsewhere");
  await expect(grid(page)).toHaveAttribute("aria-rowcount", "302");
  await expect.poll(top).toBe(before);

  await grid(page).evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(row(page, /made elsewhere/)).toBeVisible();
  await expect(selected(page)).toContainText("number 299");
});

test("a branch and a tag start at the commit under the pointer", async ({
  app,
  page,
  repo,
}) => {
  const target = repo.git("rev-parse", "HEAD~1");
  await openHistory(app, page, repo);
  const menu = async (item: RegExp) => {
    await row(page, /feat: first commit/).click({ button: "right" });
    await page.getByRole("menuitem", { name: item }).click();
  };
  const dialog = page.getByRole("dialog");
  await menu(/Create branch here/);
  await dialog.getByLabel("Branch name").fill("from-the-past");
  await dialog.getByRole("checkbox").uncheck();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(row(page, /Branch from-the-past/)).toContainText("first commit");
  expect(repo.git("rev-parse", "from-the-past")).toBe(target);

  await menu(/Create tag here/);
  await dialog.getByLabel(/Tag name/).fill("v0");
  await dialog.getByRole("button", { name: /Create/ }).click();
  await expect(row(page, /Tag v0/)).toContainText("first commit");
  expect(repo.git("rev-parse", "v0")).toBe(target);

  await menu(/Switch to from-the-past/);
  await expect(page.getByLabel("Branch: from-the-past")).toBeVisible();
  await expect(row(page, /Branch from-the-past, checked out/)).toBeVisible();
  // The newer commit is still there.
  await expect(row(page, /fix: second commit/)).toBeVisible();
});

test("shows all branches, or the current one, and remembers it", async ({
  app,
  page,
  repo,
}) => {
  repo.git("checkout", "-q", "-b", "other");
  repo.commit("feat: only there");
  repo.git("checkout", "-q", "main");
  await openHistory(app, page, repo);
  await expect(row(page, /only there/)).toBeVisible();
  await page.getByLabel("Commits to show").selectOption("Current branch");
  await expect(row(page, /only there/)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);

  await page.reload();
  await expect(page.getByLabel("Branch: main")).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(rows(page)).toHaveCount(2);
});

test("a search hides the graph, and brings back the same view", async ({
  app,
  page,
  repo,
}) => {
  longHistory(repo, 60);
  await openHistory(app, page, repo);
  await page.getByPlaceholder("Search commits...").fill("number 1");
  await expect(rows(page)).toHaveCount(11);
  await expect(page.getByText("11 matches")).toBeVisible();
  await expect(grid(page).locator("[data-node]")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(row(page, /number 60\b/)).toBeVisible();
  await expect(grid(page).locator("[data-node]").first()).toBeVisible();
});

test("columns are resized, remembered, and give way to the subject", async ({
  app,
  page,
  repo,
}) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await openHistory(app, page, repo);
  const header = (name: string) =>
    grid(page).getByRole("columnheader", { name, exact: true });
  const width = async () =>
    Math.round((await header("Author").boundingBox())?.width ?? 0);
  const before = await width();
  const handle = page.getByRole("separator", { name: "Resize Author" });
  const box = await handle.boundingBox();
  if (!box) throw new Error("no handle");
  await page.mouse.move(box.x, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x - 60, box.y + 5, { steps: 3 });
  await page.mouse.up();
  await expect.poll(width).toBe(before + 60);
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(width).toBe(before + 74);

  await page.reload();
  await expect(page.getByLabel("Branch: main")).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect.poll(width).toBe(before + 74);
  await handle.dblclick();
  await expect.poll(width).toBe(before);

  await page.setViewportSize({ width: 560, height: 700 });
  await expect(header("Commit")).toHaveCount(0);
  await expect(header("Subject")).toBeVisible();
  await expect(header("Graph")).toBeVisible();
});

test("more branches than fit are listed on focus", async ({
  app,
  page,
  repo,
}) => {
  for (let i = 0; i < 6; i++) repo.git("branch", `topic/${i}`);
  await openHistory(app, page, repo);
  await grid(page).focus();
  await page.keyboard.press("ArrowDown");
  const more = selected(page).getByRole("button", { name: /more: Branch/ });
  await expect(more).toHaveAccessibleName(/Branch topic\/5/);
  await more.focus();
  await expect(page.getByRole("tooltip")).toContainText("topic/5");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(grid(page)).toBeVisible();
});

test("a profile that opened on the former graph view still does", async ({
  app,
  page,
  repo,
}) => {
  app.settings.settings = { general: { defaultTab: "topology" } };
  await app.open(repo);
  await expect(grid(page)).toBeVisible();
  await expect(grid(page).locator("[data-node]")).toHaveCount(2);
});

test("a detached HEAD, and a repository without commits", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  repo.git("checkout", "-q", "--detach", "HEAD~1");
  await openHistory(app, page, repo);
  await expect(row(page, /HEAD \(detached\)/)).toContainText("first commit");
  await expect(row(page, /second commit/)).toBeVisible();

  const empty = createRepo("empty");
  app.dialogAnswers.push(empty.path);
  const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent));
  await page.keyboard.press(mac ? "Meta+o" : "Control+o");
  await expect(page.getByLabel("Repository: empty")).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.getByText("No commits yet")).toBeVisible();
  await page.getByRole("button", { name: "Go to Changes" }).click();
  await expect(page.getByRole("region", { name: "Changes" })).toBeVisible();
});

test("a long subject in Arabic is cut at its end, not at its start", async ({
  app,
  page,
  repo,
}) => {
  const subject = `إصلاح ${"كلمة طويلة في الرسالة ".repeat(15)}`.trim();
  repo.commit(subject);
  await app.open(repo);
  await page.getByRole("button", { name: "History" }).click();
  const cell = page.getByTitle(subject);
  await expect(cell).toBeVisible();
  const [isCut, startsInside] = await cell.evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild as Node, 0);
    range.setEnd(el.firstChild as Node, 1);
    const first = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return [
      el.scrollWidth > el.clientWidth,
      first.left >= box.left && first.right <= box.right + 1,
    ];
  });
  expect(isCut).toBe(true);
  expect(startsInside).toBe(true);
});

test("the history is loaded before it is asked for", async ({ app, repo }) => {
  await app.open(repo);
  await expect
    .poll(() => app.calls.some((c) => c.cmd === "get_commit_graph"))
    .toBe(true);
});

test.describe("with a system in French", () => {
  test.use({ locale: "fr-FR" });
  test("writes dates in the language of the app", async ({
    app,
    page,
    repo,
  }) => {
    repo.git("commit", "--amend", "--no-edit", "--date=2020-02-03T10:00:00");
    await app.open(repo);
    await page.getByRole("button", { name: "History", exact: true }).click();
    await expect(page.getByText("Feb 3, 2020").first()).toBeVisible();
    await page.getByText("fix: second commit").dblclick();
    await expect(
      page.getByText("Monday, February 3, 2020").first(),
    ).toBeVisible();
  });
});
