import { usePaletteStore } from "@/framework/command-palette/paletteStore";
import { useBladeRegistry } from "@/framework/layout/bladeRegistry";
import "@/core/workflows";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { useToastStore } from "@/framework/stores/toast";
import { commands } from "../../../bindings";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { usePreferencesStore } from "../../stores/domain/preferences";
import {
  act,
  createRepoStatus,
  fireEvent,
  render,
  waitFor,
} from "../../test-utils";
import { useKeyboardShortcuts } from "../useKeyboardShortcuts";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

function Harness() {
  useKeyboardShortcuts();
  return null;
}

// jsdom's user agent is not a Mac: "mod" is Ctrl.
const press = (
  key: string,
  code: string,
  init: KeyboardEventInit = { ctrlKey: true },
  target: Element = document.body,
) => {
  fireEvent.keyDown(target, { key, code, ...init });
  fireEvent.keyUp(target, { key, code, ...init });
};

const topBlade = () =>
  getNavigationActor().getSnapshot().context.bladeStack.at(-1)?.type;
const paletteIsOpen = () => usePaletteStore.getState().paletteIsOpen;

beforeEach(() => {
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  usePaletteStore.getState().closePalette();
  getNavigationActor().send({ type: "RESET_STACK" });
});

describe("matching the typed key", () => {
  it("opens the settings with mod+,", () => {
    render(<Harness />);
    press(",", "Comma");
    expect(topBlade()).toBe("settings");
  });

  it("toggles the sidebar with mod+\\", () => {
    const togglePanel = vi.fn();
    usePreferencesStore.setState({ togglePanel });
    render(<Harness />);
    press("\\", "Backslash");
    expect(togglePanel).toHaveBeenCalledWith("sidebar");
  });

  it("follows the key labels on AZERTY", () => {
    render(<Harness />);
    const amend = vi.fn();
    document.addEventListener("toggle-amend", amend);
    // "?" sits on the QWERTY M key, "M" on the QWERTY semicolon key.
    press("?", "KeyM", { ctrlKey: true, shiftKey: true });
    expect(amend).not.toHaveBeenCalled();
    press("M", "Semicolon", { ctrlKey: true, shiftKey: true });
    expect(amend).toHaveBeenCalledOnce();
    document.removeEventListener("toggle-amend", amend);
  });

  it("falls back to the key position on a non-Latin layout", () => {
    render(<Harness />);
    press("л", "KeyK");
    expect(paletteIsOpen()).toBe(true);
  });
});

describe("behind an overlay", () => {
  it("does nothing while a dialog is open", () => {
    render(
      <>
        <Harness />
        <div role="dialog" aria-modal="true">
          <button type="button">OK</button>
        </div>
      </>,
    );
    press(",", "Comma");
    press("k", "KeyK");
    expect(topBlade()).not.toBe("settings");
    expect(paletteIsOpen()).toBe(false);
  });

  it("only toggles the palette while the palette is open", () => {
    render(<Harness />);
    press("k", "KeyK");
    press(",", "Comma");
    expect(topBlade()).not.toBe("settings");
    press("k", "KeyK");
    expect(paletteIsOpen()).toBe(false);
  });
});

describe("while a field has focus", () => {
  it("keeps the combinations working and leaves bare keys to the field", () => {
    const { getByRole } = render(
      <>
        <Harness />
        <textarea />
      </>,
    );
    const field = getByRole("textbox");
    press(",", "Comma", { ctrlKey: true }, field);
    expect(topBlade()).toBe("settings");
    press("Backspace", "Backspace", {}, field);
    expect(topBlade()).toBe("settings");
    press("k", "KeyK", { ctrlKey: true }, field);
    expect(paletteIsOpen()).toBe(true);
  });
});

describe("git operations", () => {
  beforeEach(() => {
    useToastStore.getState().clearAll();
    vi.spyOn(commands, "getRemotes").mockResolvedValue({
      status: "ok",
      data: [{ name: "origin", url: "" }],
    });
  });
  const toasts = () => useToastStore.getState().toasts;

  it("reports a refused stage-all instead of announcing success", async () => {
    vi.spyOn(commands, "listConflictFiles").mockResolvedValue({
      status: "ok",
      data: [],
    });
    vi.spyOn(commands, "stageAll").mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "index is locked" },
    });
    render(<Harness />);
    press("a", "KeyA", { ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0].type).toBe("error");
    expect(toasts()[0].message).toContain("index is locked");
  });

  it("does not start a second push while one is running", async () => {
    let stop = () => {};
    const push = vi.spyOn(commands, "pushToRemote").mockReturnValue(
      new Promise((_, reject) => {
        stop = () => reject(new Error("stopped"));
      }),
    );
    render(<Harness />);
    const init = { ctrlKey: true, shiftKey: true };
    press("u", "KeyU", init);
    await waitFor(() => expect(push).toHaveBeenCalledOnce());
    press("u", "KeyU", init);
    press("u", "KeyU", init);
    await act(async () => {});
    expect(push).toHaveBeenCalledOnce();
    await act(async () => stop());
  });
});

describe("Enter", () => {
  it("opens the selected commit, unless a button has the focus", () => {
    useBladeRegistry.setState({
      items: new Map([["topology-graph", {} as never]]),
    });
    useGitOpsStore.setState({ topologySelectedCommit: "abc" });
    getNavigationActor().send({
      type: "SWITCH_WORKFLOW",
      workflow: "topology",
    });
    const { getByRole } = render(
      <>
        <Harness />
        <button type="button">Fetch</button>
      </>,
    );
    press("Enter", "Enter", {}, getByRole("button"));
    expect(topBlade()).not.toBe("commit-details");
    press("Enter", "Enter", {});
    expect(topBlade()).toBe("commit-details");
  });
});

it("syncs with the default remote chosen in the settings", async () => {
  const push = vi
    .spyOn(commands, "pushToRemote")
    .mockReturnValue(new Promise(() => {}));
  const { settingsData } = usePreferencesStore.getState();
  vi.spyOn(commands, "getRemotes").mockResolvedValue({
    status: "ok",
    data: [
      { name: "origin", url: "" },
      { name: "upstream", url: "" },
    ],
  });
  usePreferencesStore.setState({
    settingsData: {
      ...settingsData,
      git: { ...settingsData.git, defaultRemote: "upstream" },
    },
  });
  render(<Harness />);
  press("U", "KeyU", { ctrlKey: true, shiftKey: true });
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith("upstream", expect.anything()),
  );
});

it("goes back with Escape once menus are closed, not to close one", () => {
  const { getByRole, rerender } = render(
    <>
      <Harness />
      <button type="button" role="menuitem">
        File
      </button>
      <div role="menu" />
    </>,
  );
  press(",", "Comma");
  press("Escape", "Escape", {});
  expect(topBlade()).toBe("settings");
  rerender(
    <>
      <Harness />
      <button type="button" role="menuitem">
        File
      </button>
    </>,
  );
  press("Escape", "Escape", {}, getByRole("menuitem"));
  expect(topBlade()).not.toBe("settings");
});
