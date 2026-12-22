import { type App, expect, type Repo, test } from "./fixtures";

const CONFIG = {
  mainBranch: "main",
  developBranch: "develop",
  featurePrefix: "feature/",
  releasePrefix: "release/",
  hotfixPrefix: "hotfix/",
};

/** Run a command on the real backend, without the UI. */
async function call(app: App, cmd: string, args: Record<string, unknown> = {}) {
  return app.invoke(cmd, args);
}

async function openAndInit(app: App, repo: Repo, config = CONFIG) {
  await call(app, "open_repository", { path: repo.path });
  const reply = await call(app, "init_gitflow", {
    config,
    pushDevelop: false,
  });
  expect(reply.err).toBeUndefined();
}

const branch = (repo: Repo) => repo.git("branch", "--show-current");
const state = (repo: Repo) =>
  repo.git("for-each-ref", "--format=%(refname) %(objectname)");

test.describe("gitflow commands", () => {
  test("honour the configured branch names and prefixes", async ({
    app,
    repo,
  }) => {
    repo.git("branch", "-m", "main", "trunk");
    await openAndInit(app, repo, {
      mainBranch: "trunk",
      developBranch: "next",
      featurePrefix: "feat/",
      releasePrefix: "rel/",
      hotfixPrefix: "fix/",
    });

    const status = (await call(app, "get_gitflow_status")).ok as Record<
      string,
      unknown
    >;
    expect(status.isGitflowReady).toBe(true);
    expect(status.canStartFeature).toBe(true);

    expect(await call(app, "start_feature", { name: "x" })).toMatchObject({
      ok: "feat/x",
    });
    repo.commit("feat: x", { "x.txt": "x" });
    expect(await call(app, "finish_feature")).toMatchObject({ ok: null });
    expect(branch(repo)).toBe("next");

    expect(
      await call(app, "start_release", { version: "1.0.0" }),
    ).toMatchObject({
      ok: "rel/1.0.0",
    });
    expect(
      await call(app, "finish_release", { tagMessage: null }),
    ).toMatchObject({
      ok: "v1.0.0",
    });
    expect(repo.git("merge-base", "--is-ancestor", "v1.0.0", "trunk")).toBe("");

    repo.git("checkout", "-q", "trunk");
    expect(await call(app, "start_hotfix", { name: "y" })).toMatchObject({
      ok: "fix/y",
    });
  });

  test("recognise a repository initialised by the git-flow CLI", async ({
    app,
    repo,
  }) => {
    repo.git("branch", "develop");
    repo.git("config", "gitflow.branch.master", "main");
    repo.git("config", "gitflow.branch.develop", "develop");
    repo.git("config", "gitflow.prefix.versiontag", "");
    await call(app, "open_repository", { path: repo.path });
    const status = (await call(app, "get_gitflow_status")).ok as {
      context: { isInitialized: boolean };
    };
    expect(status.context.isInitialized).toBe(true);
  });

  test("write the key the git-flow CLI reads", async ({ app, repo }) => {
    await openAndInit(app, repo);
    expect(repo.git("config", "gitflow.branch.master")).toBe("main");
  });

  test("use the configured version tag prefix", async ({ app, repo }) => {
    repo.git("config", "gitflow.prefix.versiontag", "rel-");
    await openAndInit(app, repo);
    expect(repo.git("config", "gitflow.prefix.versiontag")).toBe("rel-");
    await call(app, "start_release", { version: "1.0.0" });
    expect(
      await call(app, "finish_release", { tagMessage: null }),
    ).toMatchObject({
      ok: "rel-1.0.0",
    });
  });

  test("accept versions as hotfix names and semver pre-releases", async ({
    app,
    repo,
  }) => {
    await openAndInit(app, repo);
    expect(
      await call(app, "start_release", { version: "2.0.0-rc.1" }),
    ).toMatchObject({ ok: "release/2.0.0-rc.1" });
    repo.git("checkout", "-q", "main");
    expect(await call(app, "start_hotfix", { name: "1.0.1" })).toMatchObject({
      ok: "hotfix/1.0.1",
    });
  });

  test("refuse a release whose tag exists, changing nothing", async ({
    app,
    repo,
  }) => {
    await openAndInit(app, repo);
    repo.git("tag", "v1.0.0", "main");
    const start = await call(app, "start_release", { version: "1.0.0" });
    expect(JSON.stringify(start.err)).toContain("v1.0.0");
    repo.git("tag", "-d", "v1.0.0");
    await call(app, "start_release", { version: "1.0.0" });
    repo.commit("chore: bump", { "v.txt": "1.0.0" });
    // Made by somebody else since the start
    repo.git("tag", "v1.0.0", "main");
    const before = state(repo);
    const reply = await call(app, "finish_release", { tagMessage: null });
    expect(JSON.stringify(reply.err)).toContain("v1.0.0");
    expect(state(repo)).toBe(before);
    expect(branch(repo)).toBe("release/1.0.0");
  });

  test("stay on the flow branch when a finish conflicts", async ({
    app,
    repo,
  }) => {
    await openAndInit(app, repo);
    await call(app, "start_feature", { name: "x" });
    repo.commit("feat: x", { "README.md": "feature\n" });
    repo.git("checkout", "-q", "develop");
    repo.commit("feat: other", { "README.md": "develop\n" });
    repo.git("checkout", "-q", "feature/x");
    const before = state(repo);
    const reply = await call(app, "finish_feature");
    expect(JSON.stringify(reply.err)).toContain("MergeConflict");
    expect(state(repo)).toBe(before);
    expect(branch(repo)).toBe("feature/x");
    expect(repo.git("status", "--porcelain")).toBe("");
  });

  test("leave no half-done merge when git has no identity", async ({
    app,
    repo,
  }) => {
    await openAndInit(app, repo);
    await call(app, "start_feature", { name: "x" });
    repo.commit("feat: x", { "x.txt": "x" });
    repo.git("config", "--global", "--unset-all", "user.name");
    repo.git("config", "--global", "--unset-all", "user.email");
    const before = state(repo);
    const reply = await call(app, "finish_feature");
    expect(reply.err).toBeDefined();
    expect(state(repo)).toBe(before);
    expect(branch(repo)).toBe("feature/x");
    expect(repo.git("status", "--porcelain")).toBe("");
    expect(repo.git("status")).not.toContain("merg");
  });

  test("add no empty merge commit when there is nothing to merge", async ({
    app,
    repo,
  }) => {
    await openAndInit(app, repo);
    await call(app, "start_feature", { name: "x" });
    const develop = repo.git("rev-parse", "develop");
    expect(await call(app, "finish_feature")).toMatchObject({ ok: null });
    expect(repo.git("rev-parse", "develop")).toBe(develop);
  });

  test("keep an unfinished merge on the flow branch", async ({ app, repo }) => {
    await openAndInit(app, repo);
    repo.git("checkout", "-q", "-b", "side");
    repo.commit("feat: side", { "side.txt": "s" });
    repo.git("checkout", "-q", "develop");
    await call(app, "start_feature", { name: "x" });
    repo.commit("feat: x", { "x.txt": "x" });
    repo.git("merge", "-s", "ours", "--no-commit", "side");
    const reply = await call(app, "finish_feature");
    expect(reply.err).toBeDefined();
    expect(repo.git("rev-parse", "MERGE_HEAD")).toBe(
      repo.git("rev-parse", "side"),
    );
    expect(branch(repo)).toBe("feature/x");
  });

  test("leave files alone when develop is checked out in a worktree", async ({
    app,
    repo,
    tmp,
  }) => {
    await openAndInit(app, repo);
    repo.commit("feat: dev", { "dev.txt": "dev" });
    repo.git("checkout", "-q", "-b", "feature/x", "main");
    repo.commit("feat: x", { "x.txt": "x" });
    repo.git("worktree", "add", "-q", `${tmp}/wt`, "develop");
    for (const cmd of ["finish_feature", "abort_gitflow"]) {
      const reply = await call(app, cmd);
      expect(JSON.stringify(reply.err)).toContain("worktree");
      expect(branch(repo)).toBe("feature/x");
      expect(repo.git("status", "--porcelain")).toBe("");
    }
  });
});

test.describe("gitflow init", () => {
  test("refuses the same branch as main and develop", async ({ app, repo }) => {
    await call(app, "open_repository", { path: repo.path });
    const reply = await call(app, "init_gitflow", {
      config: { ...CONFIG, developBranch: "main" },
      pushDevelop: false,
    });
    expect(reply.err).toBeDefined();
  });

  test("leaves no develop branch behind when it is refused", async ({
    app,
    repo,
  }) => {
    repo.git("checkout", "-q", "-b", "wip");
    repo.commit("feat: wip", { "README.md": "wip\n" });
    repo.write("README.md", "local\n");
    await call(app, "open_repository", { path: repo.path });
    const reply = await call(app, "init_gitflow", {
      config: CONFIG,
      pushDevelop: false,
    });
    expect(reply.err).toBeDefined();
    expect(repo.git("branch", "--list", "develop")).toBe("");
  });

  test("reports a develop push that failed", async ({ app, repo, tmp }) => {
    repo.git("remote", "add", "origin", `${tmp}/missing.git`);
    await call(app, "open_repository", { path: repo.path });
    const reply = await call(app, "init_gitflow", {
      config: CONFIG,
      pushDevelop: true,
    });
    expect((reply.ok as { pushError: string | null }).pushError).toBeTruthy();
  });

  test("pushes develop and tracks it", async ({ app, repo, createRepo }) => {
    const origin = createRepo("origin.git", { bare: true });
    repo.git("remote", "add", "origin", origin.path);
    repo.git("branch", "develop");
    await call(app, "open_repository", { path: repo.path });
    await call(app, "init_gitflow", { config: CONFIG, pushDevelop: true });
    expect(origin.git("rev-parse", "develop")).toBe(
      repo.git("rev-parse", "develop"),
    );
    expect(repo.git("rev-parse", "--abbrev-ref", "develop@{u}")).toBe(
      "origin/develop",
    );
  });
});

test.describe("gitflow panel", () => {
  test("offers the names of the branches that exist", async ({
    app,
    page,
    repo,
  }) => {
    repo.git("branch", "-m", "main", "master");
    repo.git("branch", "development");
    await app.open(repo);
    await page.getByText("Gitflow", { exact: true }).click();
    await page.getByRole("button", { name: "Initialize Gitflow" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Main branch")).toHaveValue("master");
    await expect(
      dialog.getByLabel("Develop branch", { exact: true }),
    ).toHaveValue("development");
    await dialog.getByRole("button", { name: "Initialize Gitflow" }).click();
    await expect(
      page.getByRole("button", { name: "Feature", exact: true }),
    ).toBeEnabled();
    expect(branch(repo)).toBe("development");
  });

  test("can initialise a repository without main or master", async ({
    app,
    page,
    repo,
  }) => {
    repo.git("branch", "-m", "main", "trunk");
    await app.open(repo);
    await page.getByText("Gitflow", { exact: true }).click();
    await page.getByRole("button", { name: "Initialize Gitflow" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Main branch")).toHaveValue("trunk");
    await dialog.getByRole("button", { name: "Initialize Gitflow" }).click();
    await expect(
      page.getByRole("button", { name: "Feature", exact: true }),
    ).toBeEnabled();
  });

  test("asks before an abort deletes the branch", async ({
    app,
    page,
    repo,
  }) => {
    await openAndInit(app, repo);
    await call(app, "start_feature", { name: "x" });
    repo.commit("feat: x", { "x.txt": "x" });
    await app.launch();
    await page.getByText("Gitflow", { exact: true }).click();
    const abort = page.getByRole("button", { name: "Abort current flow" });

    await abort.click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("feature/x");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(branch(repo)).toBe("feature/x");

    await abort.click();
    await dialog.getByRole("button", { name: "Abort" }).click();
    await expect.poll(() => branch(repo)).toBe("develop");
    expect(repo.git("branch", "--list", "feature/x")).toBe("");
  });

  test("follows the repository when another one is opened", async ({
    app,
    page,
    repo,
    createRepo,
  }) => {
    const other = createRepo("other");
    other.commit("feat: other");
    other.git("branch", "develop");
    other.git("config", "gitflow.branch.master", "main");
    app.settings["recent-repositories"] = [
      { path: other.path, name: "other", lastOpened: 1 },
    ];
    await openAndInit(app, repo);
    await call(app, "start_feature", { name: "x" });
    repo.write("README.md", "dirty\n");
    await app.launch();
    await page.getByText("Gitflow", { exact: true }).click();
    await page.getByRole("button", { name: "Finish Feature" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Finish" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    const error = page.getByRole("button", { name: "Dismiss error" });
    await expect(error).toBeVisible();

    await page.getByRole("banner").getByText("repo", { exact: true }).click();
    await page.getByText("other", { exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Hotfix" }).first(),
    ).toBeEnabled();
    await expect(error).toBeHidden();
  });
});

test("a double click on a button leaves its dialog open", async ({
  app,
  page,
  repo,
}) => {
  await app.open(repo);
  await page.getByText("Gitflow", { exact: true }).click();
  await page.getByRole("button", { name: "Initialize Gitflow" }).dblclick();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Create new worktree" }).dblclick();
  await expect(dialog).toBeVisible();
  // A click beside it still closes it
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
});

test("the dialog of a flow covers the whole window", async ({
  app,
  page,
  repo,
}) => {
  repo.git("branch", "develop");
  repo.git("config", "gitflow.branch.master", "main");
  repo.git("config", "gitflow.branch.develop", "develop");
  await app.open(repo);
  await page.getByText("Gitflow", { exact: true }).click();
  await page.getByRole("button", { name: "Hotfix", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  expect(await page.getByTestId("dialog-backdrop").boundingBox()).toEqual({
    x: 0,
    y: 0,
    width,
    height,
  });
});
