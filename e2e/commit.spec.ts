import { expect, test } from "./fixtures";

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
