import { GitBranch, Layers, Upload } from "lucide-react";
import {
  type ToolbarAction,
  useToolbarRegistry,
} from "@/framework/extension-system/toolbarRegistry";
import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../stores/domain/git-ops";
import {
  act,
  createRepoStatus,
  fireEvent,
  render,
  screen,
} from "../../../test-utils";
import { Toolbar } from "../Toolbar";

/** Core action with no `when()` -- always visible, like Staging. */
const staging: ToolbarAction = {
  id: "tb:staging",
  label: "Staging",
  icon: Layers,
  group: "app",
  priority: 10,
  execute: () => {},
};

/** Extension action gated on an open repository, like Push. */
const push: ToolbarAction = {
  id: "ext:sync:push",
  label: "Push",
  icon: Upload,
  group: "git-actions",
  priority: 90,
  source: "ext:sync",
  when: () => !!useGitOpsStore.getState().repoStatus,
  execute: () => {},
};

const createBranch: ToolbarAction = {
  id: "ext:branches:create-branch",
  label: "Create Branch",
  icon: GitBranch,
  group: "git-actions",
  priority: 80,
  source: "ext:branches",
  when: () => !!useGitOpsStore.getState().repoStatus,
  execute: () => {},
};

function openRepository() {
  act(() => {
    useGitOpsStore.setState({
      repoStatus: createRepoStatus({ branchName: "develop" }),
    });
  });
}

function closeRepository() {
  act(() => {
    useGitOpsStore.setState({ repoStatus: null });
  });
}

const button = (label: string) => screen.queryByRole("button", { name: label });

describe("Toolbar visibility", () => {
  it("shows actions whose when() becomes true after the repository opens, without remounting", () => {
    useToolbarRegistry.getState().registerMany([staging, push, createBranch]);
    render(<Toolbar />);

    // Welcome screen: only the ungated core action.
    expect(button("Staging")).toBeInTheDocument();
    expect(button("Push")).not.toBeInTheDocument();
    expect(button("Create Branch")).not.toBeInTheDocument();

    openRepository();

    expect(button("Staging")).toBeInTheDocument();
    expect(button("Push")).toBeInTheDocument();
    expect(button("Create Branch")).toBeInTheDocument();

    closeRepository();

    expect(button("Push")).not.toBeInTheDocument();
    expect(button("Create Branch")).not.toBeInTheDocument();
  });

  it("reflects an action registered after the toolbar mounted", () => {
    useToolbarRegistry.getState().register(staging);
    render(<Toolbar />);
    expect(button("Staging")).toBeInTheDocument();

    const late: ToolbarAction = {
      id: "ext:demo:late",
      label: "Late Action",
      icon: Layers,
      group: "views",
      priority: 1,
      source: "ext:demo",
      execute: () => {},
    };
    act(() => useToolbarRegistry.getState().register(late));
    expect(button("Late Action")).toBeInTheDocument();

    act(() => useToolbarRegistry.getState().unregisterBySource("ext:demo"));
    expect(button("Late Action")).not.toBeInTheDocument();
  });

  it("re-evaluates when() on refreshVisibility() for conditions outside the repo store", () => {
    let authenticated = false;
    const gated: ToolbarAction = {
      id: "ext:github:prs",
      label: "Pull Requests",
      icon: GitBranch,
      group: "git-actions",
      priority: 1,
      source: "ext:github",
      when: () => authenticated,
      execute: () => {},
    };
    useToolbarRegistry.getState().registerMany([staging, gated]);
    render(<Toolbar />);
    expect(button("Pull Requests")).not.toBeInTheDocument();

    authenticated = true;
    act(() => useToolbarRegistry.getState().refreshVisibility());
    expect(button("Pull Requests")).toBeInTheDocument();
  });
});

describe("Toolbar state", () => {
  it("follows the git store for loading and visibility", () => {
    useToolbarRegistry.getState().registerMany([
      {
        ...staging,
        label: "Refresh All",
        isLoading: () => useGitOpsStore.getState().branchIsLoading,
      },
      {
        ...push,
        label: "Undo",
        when: () => !!useGitOpsStore.getState().undoInfo?.canUndo,
      },
    ]);
    useGitOpsStore.setState({ branchIsLoading: true });
    render(<Toolbar />);
    expect(button("Refresh All")).toHaveAttribute("aria-disabled", "true");
    expect(button("Undo")).not.toBeInTheDocument();

    act(() =>
      useGitOpsStore.setState({
        branchIsLoading: false,
        undoInfo: { canUndo: true } as never,
      }),
    );
    expect(button("Refresh All")).toHaveAttribute("aria-disabled", "false");
    expect(button("Undo")).toBeInTheDocument();
  });

  it("says what the action's status says, and follows it", () => {
    useToolbarRegistry.getState().registerMany([
      {
        ...push,
        when: undefined,
        status: () => {
          const ahead = useGitOpsStore.getState().branchSync?.ahead;
          return ahead
            ? { label: `Push ${ahead}`, highlight: true }
            : { label: "Push" };
        },
      },
    ]);
    render(<Toolbar />);
    expect(button("Push")).toBeInTheDocument();
    act(() =>
      useGitOpsStore.setState({
        branchSync: { ahead: 3, behind: 0, upstream: "origin/main" },
      }),
    );
    expect(button("Push 3")).toHaveTextContent("Push 3");
  });

  it("moves with the arrows from the button that has the focus", () => {
    useToolbarRegistry.getState().registerMany(
      ["One", "Two", "Three"].map((label, i) => ({
        ...staging,
        id: label,
        label,
        priority: 90 - i,
      })),
    );
    render(<Toolbar />);
    // As a click does
    act(() => button("Three")?.focus());
    fireEvent.keyDown(screen.getByRole("toolbar"), { key: "ArrowLeft" });
    expect(button("Two")).toHaveFocus();
  });

  it("does not run an action again while it is running", async () => {
    let finish = () => {};
    const execute = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    useToolbarRegistry.getState().registerMany([{ ...staging, execute }]);
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Staging" }));
    fireEvent.click(screen.getByRole("button", { name: "Staging" }));
    expect(execute).toHaveBeenCalledOnce();
    expect(button("Staging")).toHaveAttribute("aria-disabled", "true");
    await act(async () => finish());
    expect(button("Staging")).toHaveAttribute("aria-disabled", "false");
  });

  it("stays reachable with Tab when the focused action disappears", () => {
    useToolbarRegistry
      .getState()
      .registerMany([createBranch, push, { ...staging, when: () => true }]);
    openRepository();
    render(<Toolbar />);
    fireEvent.keyDown(screen.getByRole("toolbar"), { key: "End" });
    closeRepository();
    expect(button("Staging")).toHaveAttribute("tabindex", "0");
  });

  it("moves the focus into a widget", () => {
    useToolbarRegistry.getState().registerMany([
      { ...push, when: undefined },
      {
        ...staging,
        renderCustom: () => <button type="button">Dark theme</button>,
      },
    ]);
    render(<Toolbar />);
    fireEvent.keyDown(screen.getByRole("toolbar"), { key: "End" });
    expect(button("Dark theme")).toHaveFocus();
  });
});

it("says so when an action fails", async () => {
  const failing = (id: string, execute: () => void | Promise<void>) => ({
    ...staging,
    id,
    label: id,
    execute,
  });
  useToolbarRegistry.getState().registerMany([
    failing("Rejects", () => Promise.reject(new Error("no disk"))),
    failing("Throws", () => {
      throw new Error("no memory");
    }),
  ]);
  render(<Toolbar />);
  for (const label of ["Rejects", "Throws"]) {
    await act(async () => fireEvent.click(button(label) as HTMLElement));
  }
  expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
    "Rejects failed: no disk",
    "Throws failed: no memory",
  ]);
  expect(button("Rejects")).toBeEnabled();
});
