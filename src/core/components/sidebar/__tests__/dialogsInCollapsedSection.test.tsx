import { act, render, screen } from "@testing-library/react";
import { Archive } from "lucide-react";
import { BranchList } from "@/extensions/branches/components/BranchList";
import { StashList } from "@/extensions/stash/components/StashList";
import { TagList } from "@/extensions/tags/components/TagList";
import { WorktreeSidebarPanel } from "@/extensions/worktrees/components/WorktreeSidebarPanel";
import { ok } from "../../../test-utils/mocks/tauri-commands";
import { SidebarSection } from "../SidebarSection";

vi.mock("../../../../bindings", () => ({
  commands: new Proxy({}, { get: () => async () => ok([]) }),
}));

const noop = () => {};

// The dialogs are also opened from the palette, the toolbar and shortcuts,
// which do not expand the section they live in.
const panels = {
  "Create Branch": () => (
    <BranchList showCreateDialog onCloseCreateDialog={noop} />
  ),
  "Stash Changes": () => <StashList showSaveDialog onCloseSaveDialog={noop} />,
  "Create Tag": () => <TagList showCreateDialog onCloseCreateDialog={noop} />,
  "Create Worktree": () => <WorktreeSidebarPanel />,
};

it.each(Object.entries(panels))(
  "%s is visible while its section is collapsed",
  async (name, Panel) => {
    await act(async () => {
      render(
        <SidebarSection id="any" title="Any" icon={Archive}>
          <Panel />
        </SidebarSection>,
      );
    });
    act(() => {
      document.dispatchEvent(new CustomEvent("worktree:open-create-dialog"));
    });

    expect(screen.getByText(name)).toBeVisible();
  },
);
