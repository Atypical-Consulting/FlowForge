import { expect, test } from "./fixtures";

test("starts on the welcome screen", async ({ app, page }) => {
  await app.launch();
  await expect(page.getByText(/open repository/i).first()).toBeVisible();
});

test("opens a repository and shows its history", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.getByText("second commit").first()).toBeVisible();
});

test("notices a file changed outside the app", async ({ app, page, repo }) => {
  await app.open(repo);
  await expect(page.getByText("All clear!")).toBeVisible();
  repo.write("outside.txt", "hello\n");
  await expect(page.getByText("outside.txt").first()).toBeVisible();
});
