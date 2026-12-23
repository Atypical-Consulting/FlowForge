import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { type App, test as base, expect, type Repo } from "./fixtures";

type Fixture = {
  url: string;
  signIns: string[];
  isSilent: boolean;
  /** What it does for who signs in as me:sesame */
  serve?: (request: IncomingMessage, response: ServerResponse) => void;
};

/** A server on this machine that wants a user name and a password. */
const test = base.extend<{
  server: Fixture;
}>({
  // biome-ignore lint/correctness/noEmptyPattern: required by Playwright
  server: async ({}, use) => {
    const it: Fixture = { url: "", signIns: [], isSilent: false };
    const server: Server = createServer((request, response) => {
      const [, token] = request.headers.authorization?.split(" ") ?? [];
      if (token) it.signIns.push(Buffer.from(token, "base64").toString());
      if (token && it.isSilent) return;
      if (it.serve && it.signIns.at(-1) === "me:sesame" && token)
        return it.serve(request, response);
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

/** Answers for the repositories in `folder`, with their Git LFS files. */
function gitServer(folder: string, url: string): Fixture["serve"] {
  return (request, response) => {
    const { pathname, search } = new URL(request.url ?? "", url);
    const body: Buffer[] = [];
    if (pathname.startsWith("/lfs/")) {
      const oid = pathname.slice(5);
      const object = [oid.slice(0, 2), oid.slice(2, 4), oid].join("/");
      response.end(
        readFileSync(join(folder, "r.git/.git/lfs/objects", object)),
      );
      return;
    }
    if (pathname.endsWith("/objects/batch")) {
      request.on("data", (part) => body.push(part));
      request.on("end", () => {
        const { objects } = JSON.parse(Buffer.concat(body).toString());
        response.writeHead(200, {
          "Content-Type": "application/vnd.git-lfs+json",
        });
        response.end(
          JSON.stringify({
            transfer: "basic",
            objects: objects.map((object: { oid: string }) => ({
              ...object,
              actions: {
                download: {
                  href: `${new URL(url).origin}/lfs/${object.oid}`,
                  header: { Authorization: request.headers.authorization },
                },
              },
            })),
          }),
        );
      });
      return;
    }
    const cgi = spawn("git", ["http-backend"], {
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_PROJECT_ROOT: folder,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: pathname,
        QUERY_STRING: search.slice(1),
        REQUEST_METHOD: request.method,
        CONTENT_TYPE: request.headers["content-type"] ?? "",
        HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "",
        GIT_PROTOCOL: String(request.headers["git-protocol"] ?? ""),
      },
    });
    request.pipe(cgi.stdin);
    cgi.stdout.on("data", (part) => body.push(part));
    cgi.on("close", () => {
      const all = Buffer.concat(body);
      const end = all.indexOf("\r\n\r\n");
      for (const line of all.subarray(0, end).toString().split("\r\n")) {
        const [name, value] = line.split(": ");
        if (name === "Status") response.statusCode = Number.parseInt(value, 10);
        else response.setHeader(name, value);
      }
      response.end(all.subarray(end + 4));
    });
  };
}

for (const kind of ["a partial clone", "Git LFS"])
  test(`switching branch in ${kind} asks before it touches a file`, async ({
    app,
    page,
    createRepo,
    server,
    tmp,
  }) => {
    const origin = createRepo("r.git");
    origin.git("config", "uploadpack.allowFilter", "true");
    const isLfs = kind === "Git LFS";
    const text = (words: string) => {
      if (!isLfs) return words;
      const oid = createHash("sha256").update(words).digest("hex");
      const folder = [oid.slice(0, 2), oid.slice(2, 4), oid].join("/");
      origin.write(`.git/lfs/objects/${folder}`, words);
      return `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${words.length}\n`;
    };
    // Only pointers here, as on a server
    if (isLfs) origin.commit("attributes", { "README.md": "# Large\n" });
    origin.commit("one", {
      "a.bin": text("one\n"),
      "b.bin": text("one\n"),
      ...(isLfs && { ".gitattributes": "*.bin filter=lfs -text\n" }),
    });
    origin.git("checkout", "-q", "-b", "topic");
    origin.commit("two", { "a.bin": text("two\n"), "c.bin": text("two\n") });
    origin.git("rm", "-q", "b.bin");
    origin.git("commit", "-q", "-m", "three");
    origin.git("checkout", "-q", "main");
    server.serve = gitServer(tmp, server.url);

    const repo = createRepo("work");
    if (isLfs) repo.git("lfs", "install");
    repo.git("config", "credential.helper", "");
    const signedIn = server.url.replace("http://", "http://me:sesame@");
    // Not `repo.git`: this process is the server
    const run = (...args: string[]) =>
      promisify(execFile)("git", args, {
        cwd: repo.path,
        env: {
          ...process.env,
          HOME: app.home,
          XDG_CONFIG_HOME: join(app.home, ".config"),
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
        },
      });
    await run("remote", "add", "origin", signedIn);
    await run(
      "fetch",
      "-q",
      ...(isLfs ? [] : ["--filter=blob:none"]),
      "origin",
    );
    await run("reset", "-q", "--hard", "origin/main");
    await run("branch", "-q", "topic", "origin/topic");
    await run("remote", "set-url", "origin", server.url);
    expect(repo.read("a.bin")).toBe("one\n");

    await app.open(repo);
    const switchTo = async () => {
      await page.getByTitle("topic", { exact: true }).hover();
      await page.getByTitle("Switch to branch").click();
    };
    await switchTo();
    await expect(page.getByLabel(/^Username for/)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("switch to topic: Cancelled")).toBeVisible();
    // Said once: a banner above the list would move it under the pointer
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(repo.git("status", "--porcelain", "--branch")).toBe("## main");
    expect(repo.read("a.bin") + repo.read("b.bin")).toBe("one\none\n");

    await switchTo();
    await page.getByLabel(/^Username for/).fill("me");
    await page.keyboard.press("Enter");
    await page.getByLabel(/^Password for/).fill("sesame");
    await page.keyboard.press("Enter");
    await expect.poll(() => repo.git("branch", "--show-current")).toBe("topic");
    expect(repo.git("status", "--porcelain")).toBe("");
    expect(repo.read("a.bin") + repo.read("c.bin")).toBe("two\ntwo\n");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
