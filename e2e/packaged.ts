/**
 * Smoke test of the app as it is shipped: its own window, WebView and backend,
 * which the Playwright suite replaces. Only for a machine that can be thrown
 * away, as it writes to the settings of the user:
 *
 *   npx tauri build --no-bundle
 *   CI=1 node e2e/packaged.ts <app> <folder for the screenshots>
 *
 * Needs `tauri-driver` and WebKitWebDriver in the PATH on Linux. On Windows, the
 * msedgedriver of the version of WebView2 in the folder $EDGEWEBDRIVER, and
 * WebView2 told to open port 9222, as ci.yml does.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

assert(process.env.CI, "writes to the settings of the user: only with CI=1");
const windows = process.platform === "win32";
const application = resolve(process.argv[2]);
const shots = resolve(process.argv[3]);
mkdirSync(shots, { recursive: true });

// The terminal of the system, which notes where it was opened.
const terminal = mkdtempSync(join(tmpdir(), "terminal-"));
if (!windows) {
  const script = `#!/bin/sh\npwd > "${terminal}/opened"\n`;
  writeFileSync(join(terminal, "x-terminal-emulator"), script, { mode: 0o755 });
  process.env.PATH = `${terminal}:${process.env.PATH}`;
}

// WebView2 ignores what tauri-driver asks of it: there the app opens a port,
// see ci.yml, and the driver joins it.
const driver = windows
  ? spawn(join(process.env.EDGEWEBDRIVER ?? "", "msedgedriver.exe"), [
      "--port=4444",
    ])
  : spawn("tauri-driver", { stdio: "inherit" });

async function until<T>(what: string, look: () => T | Promise<T>): Promise<T> {
  let last: unknown;
  for (const end = Date.now() + 30_000; Date.now() < end; await sleep(200)) {
    try {
      const found = await look();
      if (found) return found;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`waited in vain for ${what}`, { cause: last });
}

async function call(method: string, path: string, body?: object) {
  const reply = await fetch(`http://127.0.0.1:4444${path}`, {
    method,
    body: body && JSON.stringify(body),
  });
  const { value } = JSON.parse(await reply.text());
  if (!reply.ok) throw new Error(`${path}: ${value.error}: ${value.message}`);
  return value;
}

/** The app, from its start to its end. */
class App {
  private session: string;
  constructor(session: string) {
    this.session = session;
  }

  static async start() {
    if (windows) spawn(application, { stdio: "inherit" });
    const alwaysMatch = windows
      ? { "ms:edgeOptions": { debuggerAddress: "127.0.0.1:9222" } }
      : { "tauri:options": { application } };
    const capabilities = { alwaysMatch };
    const { sessionId } = await until("the app to start", () =>
      call("POST", "/session", { capabilities }),
    );
    return new App(`/session/${sessionId}`);
  }

  run(script: string, ...args: unknown[]) {
    return call("POST", `${this.session}/execute/sync`, { script, args });
  }

  /** The element that `xpath` finds, once it is on screen. */
  private async element(xpath: string): Promise<string> {
    const found = await until(xpath, async () => {
      const using = { using: "xpath", value: xpath };
      const all = await call("POST", `${this.session}/elements`, using);
      for (const element of all) {
        const path = `${this.session}/element/${Object.values(element)[0]}`;
        if (await call("GET", `${path}/displayed`)) return path;
      }
    });
    return found as string;
  }

  sees = (text: string) =>
    until(text, () =>
      this.run("return document.body.innerText.includes(arguments[0])", text),
    );

  /** Click what has this name, or starts with it. */
  async click(name: string) {
    const starts = (what: string) => `starts-with(${what}, "${name}")`;
    const named = `${starts("@aria-label")} or ${starts("@title")} or .//text()[${starts("normalize-space(.)")}]`;
    const control =
      "self::button or self::a or @role='option' or @role='tab' or @role='menuitem'";
    const xpath = `//*[(${control}) and (${named})]`;
    // It may move or be replaced while the page settles.
    await until(name, async () => {
      await call("POST", `${await this.element(xpath)}/click`, {});
      return true;
    });
  }

  async type(label: string, text: string) {
    const field = await this.element(`//*[@aria-label="${label}"]`);
    await call("POST", `${field}/value`, { text });
  }

  async shot(name: string) {
    await sleep(1000); // the animations
    const picture = await call("GET", `${this.session}/screenshot`);
    writeFileSync(join(shots, `${name}.png`), picture, "base64");
  }

  async end() {
    await call("DELETE", this.session);
    if (!windows) return;
    // Asks the window to close, as its button does.
    const name = basename(application);
    execFileSync("taskkill", ["/IM", name]);
    await until("the app to end", () => {
      const running = ["/FI", `IMAGENAME eq ${name}`];
      return !execFileSync("tasklist", running, { encoding: "utf8" }).includes(
        name,
      );
    });
  }
}

// A folder that needs care on every platform.
const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "flowforge-")));
const repo = join(folder, "mon dépôt");
mkdirSync(repo);
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("config", "user.name", "Smoke");
git("config", "user.email", "smoke@example.test");
writeFileSync(join(repo, "README.md"), "# Demo\n");
git("add", ".");
git("commit", "-qm", "feat: first commit");
git("branch", "other");

// As if the repository had been opened before: a native dialog cannot be driven.
const data = windows
  ? (process.env.APPDATA as string)
  : (process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"));
const settings = join(data, "com.flowforge.desktop/flowforge-settings.json");
assert(!existsSync(settings), `${settings} is somebody's`);
mkdirSync(join(settings, ".."), { recursive: true });
const recent = { path: repo, name: basename(repo), lastOpened: 1 };
const appearance = { authorPictures: false }; // nothing asked of gravatar.com
writeFileSync(
  settings,
  JSON.stringify({ "recent-repositories": [recent], settings: { appearance } }),
);

let app: App | undefined;
try {
  app = await App.start();
  await app.sees("Recent Repositories");
  await app.shot("1-start");

  if (!windows) {
    // Only shown under the pointer.
    await app.sees("mon dépôt");
    await app.run(
      `document.querySelector('[aria-label="Open in terminal"]').click()`,
    );
    await until("a terminal", () =>
      readFileSync(join(terminal, "opened"), "utf8").includes("mon dépôt"),
    );
  }

  await app.click("mon dépôt");
  await app.sees("All clear!");
  writeFileSync(join(repo, "été.txt"), "one\ntwo\n");
  await app.sees("été.txt"); // the watcher
  await app.click("Stage été.txt");
  await until("the file to be staged", () =>
    git("diff", "--cached", "--name-only", "-z").startsWith("été.txt"),
  );
  await app.shot("2-staged");
  await app.type("Commit message", "feat: from the app");
  await app.click("Commit");
  await until("the commit", () =>
    git("log", "-1", "--format=%s", "main").endsWith("the app"),
  );

  await app.click("History");
  await app.sees("feat: from the app");
  await app.sees("feat: first commit");
  await app.shot("3-history");

  await app.click("Branch: main");
  await app.click("other");
  await until("the switch", () => git("branch", "--show-current") === "other");
  assert(!existsSync(join(repo, "été.txt")));
  await app.shot("4-switched");

  const theme = () => app?.run("return document.documentElement.className");
  const before = await theme();
  await app.click("File");
  await app.click("Settings");
  await app.click("Appearance");
  await app.click(before.includes("mocha") ? "Light" : "Dark");
  await until("the other theme", async () => (await theme()) !== before);
  const chosen = await theme();
  await until("the settings", () =>
    readFileSync(settings, "utf8").includes('"theme"'),
  );
  await app.end();
  app = await App.start();
  await app.sees("mon dépôt");
  await until("the theme of before", async () => (await theme()) === chosen);
  await app.shot("5-restarted");
  await app.end();
  console.log("The packaged app works.");
} catch (e) {
  await app?.shot("failed").catch(() => {});
  throw e;
} finally {
  driver.kill();
}
