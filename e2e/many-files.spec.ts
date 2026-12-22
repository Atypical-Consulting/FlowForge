import { expect, test } from "./fixtures";

for (const view of ["Tree view", "Flat list"])
  test(`mounts only the rows in view of a long list (${view})`, async ({
    app,
    page,
    repo,
  }) => {
    const name = (i: number) => `f${String(i).padStart(3, "0")}.txt`;
    for (let i = 0; i < 600; i++) repo.write(`many/${name(i)}`, "x\n");
    await app.open(repo);
    await page.getByTitle(view).click();
    const rows = page.getByRole("button", { name: /^Stage many\/f/ });
    await expect(page.getByText(name(0)).first()).toBeVisible();
    expect(await rows.count()).toBeLessThan(200);

    // Scrolling mounts the rows that come into view.
    await page.getByText(name(0)).first().hover();
    await expect(async () => {
      await page.mouse.wheel(0, 5000);
      await expect(page.getByText(name(599)).first()).toBeInViewport({
        timeout: 200,
      });
    }).toPass();
  });
