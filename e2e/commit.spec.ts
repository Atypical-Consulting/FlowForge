import { expect, test } from "./fixtures";

const mod = () =>
  test.info().project.use.userAgent?.includes("Mac") ? "Meta" : "Control";
const lines = (n: number) => Array.from({ length: n }, (_, i) => `f${i}`);

// Stop the UI's polling before the fixture stops the backend it polls.
test.afterEach(({ page }) => page.close());

test("makes the first commit of a repository", async ({
  app,
  page,
  createRepo,
}) => {
  const repo = createRepo();
  repo.write("dossier été/fichier à.txt", "x\r\ny\r\n");
  repo.write("plain.txt", "x\n");
  const staged = () =>
    repo.git("-c", "core.quotepath=off", "diff", "--cached", "--name-only");
  await app.open(repo);
  await page.getByRole("button", { name: "Stage plain.txt" }).click();
  await expect.poll(staged).toBe("plain.txt");
  await page.getByRole("button", { name: "Unstage plain.txt" }).click();
  await expect.poll(staged).toBe("");
  await page
    .getByRole("button", { name: "Stage dossier été/fichier à.txt" })
    .click();
  await expect.poll(staged).toBe("dossier été/fichier à.txt");

  const message = page.getByPlaceholder("Commit message...");
  await message.fill("feat: été\n\nBody");
  await page.getByRole("button", { name: "Commit", exact: true }).click();
  await expect(message).toHaveValue("");
  expect(repo.git("log", "--format=%B")).toBe("feat: été\n\nBody");
  expect(repo.git("status", "--porcelain")).toBe("?? plain.txt");
});

test("commits and pushes from the structured editor", async ({
  app,
  page,
  repo,
  createRepo,
}) => {
  const remote = createRepo("remote.git", { bare: true });
  repo.git("remote", "add", "origin", remote.path);
  repo.git("push", "-q", "-u", "origin", "main");
  repo.write("README.md", "# D\n");
  repo.git("add", "-A");
  await app.open(repo);
  await page.getByLabel("Conventional Commits").check();
  await page.getByTitle("Open in full-width blade").click();
  await page
    .getByPlaceholder("A brief description of the change")
    .last()
    .fill("add things");
  await page.getByRole("button", { name: /feat/i }).first().click();
  await page.getByRole("button", { name: "Commit & Push" }).click();
  await expect
    .poll(() => remote.git("log", "-1", "--format=%s", "main"))
    .toMatch(/^feat.*: add things$/);
});

test("the form is in Changes, usable in a small window, and keeps its text", async ({
  app,
  page,
  repo,
}) => {
  await page.setViewportSize({ width: 900, height: 600 });
  repo.commit(
    "base",
    Object.fromEntries(lines(20).map((n) => [`${n}.txt`, "a\n"])),
  );
  for (const n of lines(20)) repo.write(`${n}.txt`, "b\n");
  await app.open(repo);
  await expect(page.getByText("No staged changes to commit")).toBeVisible();
  const message = page.getByPlaceholder("Commit message...");
  const list = page.getByRole("region", { name: "Changed files" });
  const height = async (l: typeof list) => (await l.boundingBox())?.height ?? 0;
  const empty = await height(message);
  await message.fill(lines(30).join("\n"));
  // It grew, and both keep enough room.
  expect(await height(message)).toBeGreaterThan(empty);
  expect(await height(list)).toBeGreaterThan(200);
  await expect(
    page.getByRole("button", { name: "Commit", exact: true }),
  ).toBeInViewport({ ratio: 1 });

  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(message).toHaveCount(0);

  // Asking for the message, or for Amend, opens it where it is.
  await page.keyboard.press(`${mod()}+k`);
  await page
    .getByRole("combobox", { name: "Search commands" })
    .fill("write commit");
  await page.keyboard.press("Enter");
  await expect(message).toBeFocused();
  await expect(message).toHaveValue(lines(30).join("\n"));
  await message.fill("");

  await page.keyboard.press(`${mod()}+2`);
  await expect(message).toHaveCount(0);
  await page.keyboard.press(`${mod()}+Shift+m`);
  await expect(message).toHaveValue(/^base\s*$/);
  await expect(message).toBeFocused();
  await expect(page.getByLabel("Amend last commit")).toBeChecked();
});
