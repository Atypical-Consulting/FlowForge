import { expect, test } from "./fixtures";

test("a status refresh does not restart the repository's extensions", async ({
  app,
  repo,
  page,
}) => {
  // Refused on every discovery, with a message each time.
  repo.commit("chore: add an extension", {
    ".flowforge/extensions/old/flowforge.extension.json": JSON.stringify({
      id: "old",
      name: "Old extension",
      version: "1.0.0",
      apiVersion: "0",
      main: "index.js",
    }),
  });
  await app.open(repo);
  await expect(page.getByText(/Old extension.*requires API/)).toHaveCount(1);

  const refreshes = () =>
    app.calls.filter((c) => c.cmd === "get_repository_status").length;
  const before = refreshes();
  repo.git("branch", "elsewhere");
  repo.git("checkout", "-q", "elsewhere");
  await expect(page.getByLabel("Branch: elsewhere")).toBeVisible();
  expect(refreshes()).toBeGreaterThan(before);

  expect(app.calls.filter((c) => c.cmd === "discover_extensions")).toHaveLength(
    1,
  );
  await expect(page.getByText(/Old extension.*requires API/)).toHaveCount(1);
});
