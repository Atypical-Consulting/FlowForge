/**
 * Everything the app can do is in the command palette. This is the list: an
 * action may leave a menu or the toolbar, but not this file.
 */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import "../../core/commands";
import "../../core/commands/toolbar-actions";
import { menuDefinitions } from "../../core/components/menu-bar/menu-definitions";
import { getCommands } from "../../framework/command-palette/commandRegistry";
import { ExtensionAPI } from "../../framework/extension-system/ExtensionAPI";
import { useToolbarRegistry } from "../../framework/extension-system/toolbarRegistry";

vi.mock("../../bindings", () => ({
  commands: new Proxy(
    {},
    { get: () => async () => ({ status: "error", error: "not in this test" }) },
  ),
}));

const modules = import.meta.glob<{
  onActivate: (api: ExtensionAPI) => Promise<void>;
}>("../*/index.{ts,tsx}");
const apis: ExtensionAPI[] = [];
let commandIds: string[] = [];
let toolbarCommands: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const [path, load] of Object.entries(modules)) {
    const { onActivate } = await load();
    if (!onActivate) continue;
    const api = new ExtensionAPI(path.split("/")[1]);
    apis.push(api);
    await onActivate(api);
  }
  // The store mock empties the registries after each test.
  commandIds = getCommands().map((c) => c.id);
  toolbarCommands = Object.fromEntries(
    Array.from(useToolbarRegistry.getState().items.values(), (a) => [
      a.id,
      a.commandId,
    ]),
  );
});

afterAll(() => {
  for (const api of apis) api.cleanup();
});

it("lists every action", () => {
  expect(commandIds.sort()).toMatchInlineSnapshot(`
    [
      "command-palette",
      "ext:branches:create-branch",
      "ext:branches:open-branch-manager",
      "ext:branches:show-branches",
      "ext:conflict-resolution:open-conflict-resolution",
      "ext:conventional-commits:generate-changelog",
      "ext:conventional-commits:open-conventional-commit",
      "ext:git-insights:show-insights",
      "ext:gitflow:open-gitflow-cheatsheet",
      "ext:github:account",
      "ext:github:create-pull-request",
      "ext:github:open-issues",
      "ext:github:open-pull-requests",
      "ext:github:sign-in",
      "ext:github:sign-out",
      "ext:init-repo:init-repository",
      "ext:repository:browse-files",
      "ext:repository:clone-repository",
      "ext:repository:close-repository",
      "ext:repository:open-repository",
      "ext:repository:refresh-all",
      "ext:repository:reveal",
      "ext:stash:save",
      "ext:sync:cancel",
      "ext:sync:fetch",
      "ext:sync:pull",
      "ext:sync:push",
      "ext:sync:stage-all",
      "ext:sync:toggle-amend",
      "ext:sync:undo",
      "ext:tags:create",
      "ext:topology:show-graph",
      "ext:worktrees:create-worktree",
      "ext:worktrees:refresh-worktrees",
      "focus-next-blade",
      "focus-previous-blade",
      "layout-preset-compose",
      "layout-preset-explore",
      "layout-preset-focus",
      "layout-preset-review",
      "open-extension-manager",
      "open-settings",
      "reset-layout",
      "show-changes",
      "show-history",
      "toggle-focus-mode",
      "toggle-sidebar",
      "toggle-theme",
      "write-commit-message",
    ]
  `);
});

it("has the command of every menu entry", () => {
  for (const item of menuDefinitions.flatMap((menu) => menu.items))
    if (item.type === "action") expect(commandIds).toContain(item.commandId);
});

it("has the command of every toolbar button", () => {
  const { "ext:github:github-status": _, ...actions } = toolbarCommands;
  expect(Object.keys(actions)).not.toHaveLength(0);
  for (const commandId of Object.values(actions))
    expect(commandIds).toContain(commandId);
});
