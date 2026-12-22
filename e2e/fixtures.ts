import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test as base, expect, type Page } from "@playwright/test";

const root = resolve(import.meta.dirname, "..");
const bridgeBinary = resolve(
  process.env.CARGO_TARGET_DIR ?? join(root, "target"),
  `debug/examples/e2e-bridge${process.platform === "win32" ? ".exe" : ""}`,
);

type Reply = { ok?: unknown; err?: unknown };

/** The real Rust backend, one process per test, with an isolated HOME. */
class Backend {
  private child: ChildProcess;
  private pending = new Map<number, (reply: Reply) => void>();
  private nextId = 1;
  onEvent: (event: string, payload: unknown) => void = () => {};
  log = "";

  constructor(home: string) {
    this.child = spawn(bridgeBinary, [], { env: gitEnv(home) });
    this.child.stderr?.on("data", (d) => {
      this.log += d;
    });
    createInterface({ input: this.child.stdout as NodeJS.ReadableStream }).on(
      "line",
      (line) => {
        if (this.child.killed) return; // stopped halfway through a line
        if (!line.startsWith("@@")) {
          this.log += `${line}\n`;
          return;
        }
        const message = JSON.parse(line.slice(2));
        if (message.event) this.onEvent(message.event, message.payload);
        else {
          this.pending.get(message.id)?.(message);
          this.pending.delete(message.id);
        }
      },
    );
    // The page can still call while the test is being torn down.
    this.child.stdin?.on("error", () => {});
    this.child.on("exit", (code) => {
      for (const settle of this.pending.values())
        settle({ err: `backend exited (${code})\n${this.log}` });
      this.pending.clear();
    });
  }

  call(cmd: string, args: unknown): Promise<Reply> {
    const id = this.nextId++;
    return new Promise((settle) => {
      this.pending.set(id, settle);
      this.child.stdin?.write(`${JSON.stringify({ id, cmd, args })}\n`);
    });
  }

  stop() {
    this.child.kill();
  }
}

function gitEnv(home: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
}

/** A throwaway repository driven with the git CLI, to set up and to verify. */
export class Repo {
  constructor(
    readonly path: string,
    private home: string,
  ) {}

  git(...args: string[]): string {
    return execFileSync("git", args, {
      cwd: this.path,
      env: gitEnv(this.home),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trimEnd();
  }

  write(file: string, content: string | Buffer) {
    const target = join(this.path, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }

  read(file: string): string {
    return readFileSync(join(this.path, file), "utf8");
  }

  commit(message: string, files: Record<string, string> = {}): string {
    for (const [file, content] of Object.entries(files))
      this.write(file, content);
    this.git("add", "-A");
    this.git("commit", "--allow-empty", "-m", message);
    return this.git("rev-parse", "HEAD");
  }
}

export class App {
  /** Answers for the native file dialog, consumed in order. */
  dialogAnswers: unknown[] = [];
  /** Every URL or path handed to the operating system. */
  opened: unknown[] = [];
  /** Backend calls, in order. */
  calls: { cmd: string; args: Record<string, unknown> }[] = [];
  /** Persisted settings, i.e. the content of flowforge-settings.json. */
  settings: Record<string, unknown> = {};
  /** Uncaught errors, `console.error` output and CSP violations. */
  problems: string[] = [];
  /** Replace a command's reply, e.g. to simulate GitHub or a failure. */
  stubs = new Map<
    string,
    (args: Record<string, unknown>) => Reply | Promise<Reply>
  >([
    // These two ask GitHub: no test may, a test that needs them stubs them.
    ...["list_gitignore_templates", "get_gitignore_template"].map(
      (cmd) =>
        [
          cmd,
          () => ({ err: { type: "NetworkError", message: "no network" } }),
        ] as const,
    ),
  ]);

  constructor(
    readonly page: Page,
    readonly backend: Backend,
    readonly home: string,
  ) {}

  async invoke(cmd: string, args: Record<string, unknown>): Promise<Reply> {
    const store = this.settings;
    const key = args.key as string;
    switch (cmd) {
      case "plugin:store|load":
      case "plugin:store|get_store":
        return { ok: 1 };
      case "plugin:store|get":
        return { ok: [store[key] ?? null, key in store] };
      case "plugin:store|has":
        return { ok: key in store };
      case "plugin:store|set":
        store[key] = args.value;
        return { ok: null };
      case "plugin:store|delete": {
        const had = key in store;
        delete store[key];
        return { ok: had };
      }
      case "plugin:store|entries":
        return { ok: Object.entries(store) };
      case "plugin:store|keys":
        return { ok: Object.keys(store) };
      case "plugin:store|save":
        return { ok: null };
      case "plugin:dialog|open":
      case "plugin:dialog|save":
        return { ok: this.dialogAnswers.shift() ?? null };
    }
    if (cmd === "plugin:path|resolve_directory") return { ok: this.home };
    if (cmd.startsWith("plugin:opener|")) {
      this.opened.push(args.url ?? args.path ?? args.paths);
      return { ok: null };
    }
    if (cmd.startsWith("plugin:"))
      return { err: `e2e harness: unhandled ${cmd}` };
    this.calls.push({ cmd, args });
    const stub = this.stubs.get(cmd);
    return stub ? stub(args) : this.backend.call(cmd, args);
  }

  async launch() {
    await this.page.goto("/");
    await expect(this.page.locator("#root")).not.toBeEmpty();
  }

  /** Launch with `repo` opened through the real "Open repository" dialog. */
  async open(repo: Repo) {
    await this.launch();
    this.dialogAnswers.push(repo.path);
    // The toolbar has a button of the same name; use the welcome screen's.
    await this.page
      .getByRole("main")
      .getByRole("button", { name: "Open Repository" })
      .click();
    await expect
      .poll(() => this.calls.some((c) => c.cmd === "open_repository"))
      .toBe(true);
    await expect(this.page.getByText("Welcome to FlowForge")).toBeHidden();
  }
}

const tauriConfig = JSON.parse(
  readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"),
);
const csp = Object.entries(tauriConfig.app.security.csp)
  .map(([directive, value]) => `${directive} ${value}`)
  .join("; ");

type Fixtures = {
  tmp: string;
  createRepo: (name?: string, options?: { bare?: boolean }) => Repo;
  repo: Repo;
  app: App;
};

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: required by Playwright
  tmp: async ({}, use) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "flowforge-e2e-")));
    mkdirSync(join(dir, "home"));
    writeFileSync(
      join(dir, "home/.gitconfig"),
      "[user]\n\tname = E2E User\n\temail = e2e@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n",
    );
    await use(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  },

  createRepo: async ({ tmp }, use) => {
    await use((name = "repo", { bare = false } = {}) => {
      const path = join(tmp, name);
      mkdirSync(path, { recursive: true });
      const repo = new Repo(path, join(tmp, "home"));
      repo.git("init", "-q", "-b", "main", ...(bare ? ["--bare"] : []));
      return repo;
    });
  },

  /** A repository with two commits on `main` and a clean tree. */
  repo: async ({ createRepo }, use) => {
    const repo = createRepo();
    repo.commit("feat: first commit", {
      "README.md": "# Demo\n",
      "src/app.ts": "export const a = 1;\nexport const b = 2;\n",
    });
    repo.commit("fix: second commit", { "src/util.ts": "export {};\n" });
    await use(repo);
  },

  app: async ({ page, tmp }, use) => {
    const home = join(tmp, "home");
    const backend = new Backend(home);
    const app = new App(page, backend, home);

    page.on("pageerror", (e) => app.problems.push(`uncaught: ${e.stack ?? e}`));
    page.on("console", (m) => {
      if (m.type() === "error") app.problems.push(`console: ${m.text()}`);
    });
    // Avatars come from the network, which tests do not use.
    await page.route("https://gravatar.com/**", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#7287fd"/><circle cx="4" cy="4" r="2" fill="#fff"/></svg>',
      }),
    );
    // Same policy as the shipped app, so a blocked worker or style shows up.
    await page.route("/", async (route) => {
      const response = await route.fetch();
      // tauri-build hashes the inline scripts of index.html the same way.
      const hashes = [
        ...(await response.text()).matchAll(/<script>([\s\S]*?)<\/script>/gi),
      ].map(
        ([, code]) =>
          `'sha256-${createHash("sha256").update(code).digest("base64")}'`,
      );
      await route.fulfill({
        response,
        headers: {
          ...response.headers(),
          "content-security-policy": csp.replace(
            "script-src",
            `script-src ${hashes.join(" ")}`,
          ),
        },
      });
    });
    await page.exposeFunction(
      "__e2eInvoke",
      (cmd: string, args: Record<string, unknown>) => app.invoke(cmd, args),
    );
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;

      // What a screen reader cannot reach, name or follow, on any screen the
      // test goes through. Monaco has its own rules.
      const unreachable = new Set<string>();
      const control = "button, a[href], input, select, textarea, [role=button]";
      // Roles whose content is read as text, controls included
      const flat =
        "button, [role=button], [role=option], [role=menuitem], [role=tab], [role=switch], [role=radio], [role=checkbox]";
      const nameOf = (el: Element) =>
        el.textContent?.trim() ||
        el.getAttribute("aria-label") ||
        el.getAttribute("aria-labelledby") ||
        el.getAttribute("title") ||
        el.getAttribute("placeholder") ||
        (el as HTMLInputElement).labels?.length ||
        el.querySelector("img[alt], [aria-label], title");
      const look = () => {
        const all = (selector: string) =>
          [...document.querySelectorAll(selector)].filter(
            (el) => !el.closest(".monaco-editor, .monaco-diff-editor"),
          );
        const report = (problem: string, el: Element) =>
          unreachable.add(
            `${problem}: ${(el.cloneNode() as Element).outerHTML.slice(0, 300)}`,
          );
        for (const el of all(flat)) {
          const inner = el.querySelector(control);
          if (inner) report("inside a control", inner);
          if (!nameOf(el)) report("without a name", el);
        }
        for (const el of all("select, textarea, input:not([type=hidden])")) {
          // The text of a list is its options, not its name
          if (
            !nameOf(
              el.tagName === "SELECT" ? (el.cloneNode() as Element) : el,
            ) &&
            !(el as HTMLInputElement).labels?.length
          )
            report("without a label", el);
        }
        for (const el of all(
          "[role=dialog], [role=listbox], [role=grid], [role=menu], [role=separator][tabindex]",
        ))
          if (
            !el.getAttribute("aria-label") &&
            !el.getAttribute("aria-labelledby")
          )
            report("without a name", el);
        for (const el of all(
          "img:not([alt]), svg[role=img]:not([aria-label]):not([aria-labelledby])",
        ))
          if (!el.querySelector("title")) report("picture without a text", el);
        const ids = new Set<string>();
        for (const el of all("[id]")) {
          if (ids.has(el.id)) report("same id twice", el);
          ids.add(el.id);
        }
        for (const name of [
          "aria-labelledby",
          "aria-describedby",
          "aria-controls",
          "aria-owns",
          "aria-activedescendant",
          "for",
        ])
          for (const el of all(`[${name}]`))
            for (const id of el.getAttribute(name)?.split(/\s+/) ?? [])
              if (id && !document.getElementById(id))
                report(`${name} of nothing`, el);
      };
      w.__unreachable = () => {
        look();
        return [...unreachable];
      };
      let planned = false;
      new MutationObserver(() => {
        if (planned) return;
        planned = true;
        setTimeout(() => {
          planned = false;
          look();
        }, 50);
      }).observe(document, { childList: true, subtree: true });
      const callbacks = new Map<number, (data: unknown) => void>();
      const listeners = new Map<number, { event: string; handler: number }>();
      let next = 1;
      const invoke = w.__e2eInvoke as (
        cmd: string,
        args: unknown,
      ) => Promise<Reply>;
      type Reply = { ok?: unknown; err?: unknown };

      w.__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main", windowLabel: "main" },
        },
        transformCallback(callback: (data: unknown) => void, once = false) {
          const id = next++;
          callbacks.set(id, (data) => {
            if (once) callbacks.delete(id);
            callback(data);
          });
          return id;
        },
        unregisterCallback: (id: number) => callbacks.delete(id),
        convertFileSrc: (path: string, protocol = "asset") =>
          `${protocol}://localhost/${encodeURIComponent(path)}`,
        async invoke(cmd: string, args: Record<string, unknown> = {}) {
          if (cmd === "plugin:event|listen") {
            const id = next++;
            listeners.set(id, {
              event: args.event as string,
              handler: args.handler as number,
            });
            return id;
          }
          if (cmd === "plugin:event|unlisten") {
            listeners.delete(args.eventId as number);
            return;
          }
          // Channels serialise themselves through JSON, as in the real IPC.
          const reply = await invoke(cmd, JSON.parse(JSON.stringify(args)));
          if ("err" in reply) throw reply.err;
          return reply.ok;
        },
      };
      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: (_: string, id: number) => listeners.delete(id),
      };
      w.__e2eEmit = (event: string, payload: unknown) => {
        if (event === "channel")
          callbacks.get((payload as { id: number }).id)?.(payload);
        for (const [id, l] of listeners)
          if (l.event === event)
            callbacks.get(l.handler)?.({ event, id, payload });
      };
    });
    backend.onEvent = (event, payload) => {
      page
        .evaluate(
          ([e, p]) =>
            (
              window as unknown as {
                __e2eEmit: (e: unknown, p: unknown) => void;
              }
            ).__e2eEmit(e, p),
          [event, payload],
        )
        .catch(() => {}); // the page is navigating or closed
    };

    await use(app);
    const unreachable = await page
      .evaluate(
        () =>
          (
            window as unknown as { __unreachable?: () => string[] }
          ).__unreachable?.() ?? [],
      )
      .catch(() => []); // the page is closed
    backend.stop();
    expect(unreachable, "controls a screen reader misses").toEqual([]);
    // Set `app.problems = []` in a test that provokes errors on purpose.
    expect(app.problems, "errors logged by the UI").toEqual([]);
  },
});

export { expect };
