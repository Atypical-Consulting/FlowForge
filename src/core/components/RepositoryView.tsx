import { useSelector } from "@xstate/react";
import { Archive, GitBranch, Tag } from "lucide-react";
import type { ErrorInfo, ReactNode } from "react";
import { Component, useCallback, useEffect, useMemo, useState } from "react";
import type { Layout } from "react-resizable-panels";
import { useGroupRef } from "react-resizable-panels";
import { useNavigationActorRef } from "@/framework/layout/navigation/context";
import {
  getVisiblePanels,
  type SidebarPanelConfig,
  useSidebarPanelRegistry,
} from "@/framework/layout/sidebarPanelRegistry";
import { BranchList } from "../../extensions/branches/components/BranchList";
import { StashList } from "../../extensions/stash/components/StashList";
import { TagList } from "../../extensions/tags/components/TagList";
import { BladeContainer } from "../blades/_shared";
import { useGitOpsStore as useRepositoryStore } from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";
import { useUIStore } from "../stores/domain/ui-state";
import { CommitForm } from "./commit/CommitForm";
import { CommitFormSlotContext } from "./commit/CommitFormSlot";
import { ResizablePanel, ResizablePanelLayout, ResizeHandle } from "./layout";
import { SidebarSection } from "./sidebar";

// Minimal error boundary for extension panels (react-error-boundary not in deps)
class ExtensionPanelErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Extension panel error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-3 text-xs text-ctp-red">
          Panel error: {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

function DynamicSidebarPanels() {
  const _panels = useSidebarPanelRegistry((s) => s.items);
  const _visibilityTick = useSidebarPanelRegistry((s) => s.visibilityTick);

  // Recompute when the registry items or visibility tick change so that
  // asynchronously-registered extension panels and when()-based visibility
  // changes are reflected. The subscriptions above trigger the re-render;
  // these deps ensure the memoized value is refreshed on that render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: _panels/_visibilityTick are intentional re-render triggers — getVisiblePanels() reads the registry imperatively, so these deps force a recompute when the registry changes.
  const visiblePanels = useMemo(
    () => getVisiblePanels(),
    [_panels, _visibilityTick],
  );

  if (visiblePanels.length === 0) return null;

  return (
    <>
      {visiblePanels.map((panel) => (
        <ExtensionSidebarSection key={panel.id} panel={panel} />
      ))}
    </>
  );
}

function ExtensionSidebarSection({ panel }: { panel: SidebarPanelConfig }) {
  // `badge` is invoked during render so it may subscribe to stores via hooks.
  const badge = panel.badge?.();

  return (
    <SidebarSection
      id={panel.id}
      title={panel.title}
      icon={panel.icon}
      count={badge}
      defaultOpen={panel.defaultOpen ?? false}
      renderAction={panel.renderAction}
    >
      <ExtensionPanelErrorBoundary>
        <panel.component />
      </ExtensionPanelErrorBoundary>
    </SidebarSection>
  );
}

export function RepositoryView() {
  const status = useRepositoryStore((s) => s.repoStatus);
  const localBranchCount = useRepositoryStore((s) =>
    s.branchesLoaded ? s.branchAllList.filter((b) => !b.isRemote).length : null,
  );
  const stashCount = useRepositoryStore((s) =>
    s.stashesLoaded ? s.stashList.length : null,
  );
  const tagCount = useRepositoryStore((s) =>
    s.tagsLoaded ? s.tagList.length : null,
  );
  const [commitFormSlot, setCommitFormSlot] = useState<HTMLElement | null>(
    null,
  );
  const [showBranchDialog, setShowBranchDialog] = useState(false);
  const [showStashDialog, setShowStashDialog] = useState(false);
  const [showTagDialog, setShowTagDialog] = useState(false);

  // Imperative ref for programmatic layout control
  const groupRef = useGroupRef();

  // Layout store subscriptions
  const layoutState = usePreferencesStore((s) => s.layoutState);
  const setPanelSizes = usePreferencesStore((s) => s.setPanelSizes);
  const setBladeWidth = usePreferencesStore((s) => s.setBladeWidth);

  const isDiffExpanded = useUIStore((s) => s.stagingDiffExpanded);

  // The store decides the layout: apply it whenever it changes.
  const { panelSizes, focusedPanel } = layoutState;
  const sidebarHidden =
    focusedPanel === "blades" ||
    layoutState.hiddenPanels.includes("sidebar") ||
    isDiffExpanded;
  useEffect(() => {
    groupRef.current?.setLayout(
      sidebarHidden ? { sidebar: 0, blades: 100 } : panelSizes,
    );
  }, [panelSizes, sidebarHidden, groupRef]);

  // Expanding is for the blade that was open: over once back at the root blade,
  // or in another repository.
  const rootOnlyId = useSelector(useNavigationActorRef(), (s) =>
    s.context.bladeStack.length === 1 ? s.context.bladeStack[0].id : null,
  );
  useEffect(() => {
    if (rootOnlyId) usePreferencesStore.getState().exitFocusMode();
  }, [rootOnlyId]);

  // Remember a resize only when it comes from the user. The library also calls
  // back on mount and after setLayout().
  const handleLayoutChanged = useCallback(
    (layout: Layout, meta: { isUserInteraction: boolean }) => {
      if (meta.isUserInteraction) setPanelSizes(layout);
    },
    [setPanelSizes],
  );

  // The dialogs of the sidebar, when asked for by the command palette
  useEffect(() => {
    const dialogs = [
      ["create-branch-dialog", () => setShowBranchDialog(true)],
      ["save-stash-dialog", () => setShowStashDialog(true)],
      ["create-tag-dialog", () => setShowTagDialog(true)],
    ] as const;
    for (const [event, show] of dialogs) document.addEventListener(event, show);
    return () => {
      for (const [event, show] of dialogs)
        document.removeEventListener(event, show);
    };
  }, []);

  if (!status) return null;

  return (
    <ResizablePanelLayout
      autoSaveId="repo-layout"
      direction="horizontal"
      groupRef={groupRef}
      onLayoutChanged={handleLayoutChanged}
    >
      {/* Left sidebar - Branches, Stash, Tags */}
      <ResizablePanel
        id="sidebar"
        defaultSize={20}
        minSize={15}
        maxSize={30}
        collapsible
        collapsedSize={0}
      >
        <div className="h-full border-r border-ctp-surface0 bg-ctp-base flex flex-col">
          {/* Scrollable sections container */}
          <div className="flex-1 overflow-y-auto">
            {/* Branches section */}
            <SidebarSection
              id="branches"
              title="Branches"
              icon={GitBranch}
              count={localBranchCount}
              defaultOpen
              action={{
                title: "Create new branch",
                onClick: () => setShowBranchDialog(true),
              }}
            >
              <BranchList
                showCreateDialog={showBranchDialog}
                onCloseCreateDialog={() => setShowBranchDialog(false)}
              />
            </SidebarSection>

            {/* Stash section */}
            <SidebarSection
              id="stashes"
              title="Stashes"
              icon={Archive}
              count={stashCount}
              action={{
                title: "Save new stash",
                onClick: () => setShowStashDialog(true),
              }}
            >
              <StashList
                showSaveDialog={showStashDialog}
                onCloseSaveDialog={() => setShowStashDialog(false)}
              />
            </SidebarSection>

            {/* Tags section */}
            <SidebarSection
              id="tags"
              title="Tags"
              icon={Tag}
              count={tagCount}
              action={{
                title: "Create new tag",
                onClick: () => setShowTagDialog(true),
              }}
            >
              <TagList
                showCreateDialog={showTagDialog}
                onCloseCreateDialog={() => setShowTagDialog(false)}
                onOpenCreateDialog={() => setShowTagDialog(true)}
              />
            </SidebarSection>

            {/* Extension-contributed sidebar panels */}
            <DynamicSidebarPanels />
          </div>
        </div>
      </ResizablePanel>

      <ResizeHandle />

      {/* Main area - Blade Container */}
      <ResizablePanel id="blades" defaultSize={80}>
        <CommitForm slot={commitFormSlot} />
        <CommitFormSlotContext.Provider value={setCommitFormSlot}>
          <BladeContainer
            isFocusMode={layoutState.focusedPanel !== null}
            bladeWidths={layoutState.bladeWidths}
            onBladeResize={setBladeWidth}
            onToggleFocusMode={() => {
              const {
                layoutState: ls,
                enterFocusMode,
                exitFocusMode,
              } = usePreferencesStore.getState();
              if (ls.focusedPanel) {
                exitFocusMode();
              } else {
                enterFocusMode("blades");
              }
            }}
          />
        </CommitFormSlotContext.Provider>
      </ResizablePanel>
    </ResizablePanelLayout>
  );
}
