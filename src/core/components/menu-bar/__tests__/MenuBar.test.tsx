import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { useGitOpsStore } from "../../../stores/domain/git-ops";
import {
  act,
  createRepoStatus,
  fireEvent,
  render,
  screen,
} from "../../../test-utils";
import { MenuBar } from "../MenuBar";

// Extension modules import the Tauri bindings; stub them so activation is side-effect free.
vi.mock("../../../../bindings", () => ({
  commands: {},
}));

import { onActivate as activateBranches } from "../../../../extensions/branches";
import { onActivate as activateRepository } from "../../../../extensions/repository";

/** Activate the built-in extensions that back the Repository/Branch/File menus. */
async function activateMenuExtensions(): Promise<ExtensionAPI[]> {
  const apis = [new ExtensionAPI("repository"), new ExtensionAPI("branches")];
  await activateRepository(apis[0]);
  await activateBranches(apis[1]);
  return apis;
}

function openRepository() {
  act(() => {
    useGitOpsStore.setState({
      repoStatus: createRepoStatus({
        branchName: "develop",
        repoPath: "/home/user/ff-testrepo",
        repoName: "ff-testrepo",
      }),
    });
  });
}

function closeRepository() {
  act(() => {
    useGitOpsStore.setState({ repoStatus: null });
  });
}

function openMenu(label: string) {
  fireEvent.click(screen.getByRole("menuitem", { name: label }));
}

/** Labels of the open menu, without their shortcuts; a divider is "-". */
function entries(): string[] {
  return Array.from(screen.getByRole("menu").children, (el) =>
    el.getAttribute("role") === "separator"
      ? "-"
      : (el.querySelector("span")?.textContent ?? ""),
  );
}

describe("MenuBar entries", () => {
  let apis: ExtensionAPI[] = [];

  beforeEach(async () => {
    apis = await activateMenuExtensions();
  });

  afterEach(() => {
    for (const api of apis) api.cleanup();
    apis = [];
  });

  it("shows what applies to an open repository", () => {
    openRepository();
    const { unmount } = render(<MenuBar />);
    openMenu("File");
    // init-repo is not activated here, nor are the extensions behind the
    // Insights, Changelog and GitHub entries: none leaves a gap.
    expect(entries()).toEqual([
      "Open Repository...",
      "Clone Repository...",
      "-",
      "Close Repository",
    ]);
    unmount();
    render(<MenuBar />);
    openMenu("Repository");
    expect(entries()).toEqual([
      "Browse Files",
      "-",
      "Refresh All",
      "Reveal in File Manager",
    ]);
  });

  it("leaves out what needs a repository without one, down to the menu", () => {
    render(<MenuBar />);
    expect(screen.queryByRole("menuitem", { name: "Repository" })).toBeNull();
    openMenu("File");
    expect(entries()).toEqual(["Open Repository...", "Clone Repository..."]);
  });

  it("follows the repository and the extensions while a menu is open", () => {
    render(<MenuBar />);
    openMenu("File");
    openRepository();
    expect(entries()).toContain("Close Repository");
    closeRepository();
    expect(entries()).not.toContain("Close Repository");
    act(() => apis[0].cleanup());
    expect(screen.queryByRole("menuitem", { name: "File" })).toBeNull();
  });
});
