import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type App, test as base, expect, type Repo } from "./fixtures";

/** A server on this machine that wants a user name and a password. */
const test = base.extend<{
  server: { url: string; signIns: string[]; isSilent: boolean };
}>({
  // biome-ignore lint/correctness/noEmptyPattern: required by Playwright
  server: async ({}, use) => {
    const it = { url: "", signIns: [] as string[], isSilent: false };
    const server: Server = createServer((request, response) => {
      const [, token] = request.headers.authorization?.split(" ") ?? [];
      if (token) it.signIns.push(Buffer.from(token, "base64").toString());
      if (token && it.isSilent) return;
      response.writeHead(401, { "WWW-Authenticate": 'Basic realm="git"' });
      response.end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    it.url = `http://127.0.0.1:${port}/r.git`;
    await use(it);
    server.closeAllConnections();
    server.close();
  },
});
// Questions go through a Unix socket, see askpass.rs
test.skip(process.platform === "win32");

async function open(app: App, repo: Repo, url: string) {
  repo.git("remote", "add", "origin", url);
  // No keychain, whatever this machine has set up
  repo.git("config", "credential.helper", "");
  await app.open(repo);
}

test("a fetch asks for the user name, then the password", async ({
  app,
  page,
  repo,
  server,
}) => {
  await open(app, repo, server.url);
  const fetch = page.getByRole("button", { name: "Fetch", exact: true });
  await fetch.focus();
  await page.keyboard.press("Enter");
  const name = page.getByLabel(/^Username for/);
  await expect(name).toBeFocused();
  // One dialog for both: it does not close and open again between them
  await page.evaluate(() => {
    document.addEventListener("focusin", ({ target }) => {
      if (!(target as Element).closest("[role=dialog]"))
        document.body.dataset.left = "true";
    });
  });
  await page.keyboard.type("me");
  await page.keyboard.press("Enter");
  const password = page.getByLabel(/^Password for/);
  await expect(password).toBeFocused();
  await expect(password).toHaveValue("");
  await expect(password).toHaveAttribute("type", "password");
  await expect(page.locator("body")).not.toHaveAttribute("data-left");
  await page.keyboard.type("sesame");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/^Fetch failed: authentication/)).toBeVisible();
  expect(server.signIns).toContain("me:sesame");
  await expect(fetch).toBeFocused();
});

for (const how of ["Escape", "Cancel"])
  test(`a question left with ${how} ends the fetch`, async ({
    app,
    page,
    repo,
    server,
  }) => {
    await open(app, repo, server.url);
    await page.getByRole("button", { name: "Fetch", exact: true }).click();
    await expect(page.getByLabel(/^Username for/)).toBeFocused();
    if (how === "Escape") await page.keyboard.press("Escape");
    else
      await page.getByRole("dialog").getByRole("button", { name: how }).click();
    await expect(page.getByText("Cancelled the fetch").first()).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(server.signIns).toEqual([]);
  });

test("a fetch can still be cancelled once the questions are answered", async ({
  app,
  page,
  repo,
  server,
}) => {
  server.isSilent = true;
  await open(app, repo, server.url);
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await page.getByLabel(/^Username for/).fill("me");
  await page.keyboard.press("Enter");
  await page.getByLabel(/^Password for/).fill("sesame");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Cancelled the fetch").first()).toBeVisible();
});

test("a clone started over a repository asks too, and can be left", async ({
  app,
  page,
  repo,
  server,
  tmp,
}) => {
  await app.open(repo);
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: /^Clone/ }).click();
  const clone = page.getByRole("dialog", { name: "Clone Repository" });
  await clone.getByLabel("Repository URL").fill(server.url);
  app.dialogAnswers.push(tmp);
  await clone.getByRole("button", { name: "Choose folder" }).click();
  await clone.getByRole("button", { name: "Clone", exact: true }).click();
  const name = page.getByLabel(/^Username for/);
  await expect(name).toBeFocused();
  // Only the question is left, not the form beneath it.
  await page.keyboard.press("Escape");
  await expect(name).toHaveCount(0);
  await expect(clone.getByLabel("Repository URL")).toHaveValue(server.url);
  expect(server.signIns).toEqual([]);
});
