# Topology Graph

Shows the commit history in one table: the graph of the branches, their labels, the subject, author, date and hash of each commit.

## File Structure

```
topology/
├── README.md
├── manifest.json
├── index.ts                    # Entry point (onActivate / onDeactivate)
├── __tests__/
├── blades/
│   └── TopologyRootBlade.tsx   # Root blade (lazy-loaded)
├── components/
│   ├── HistoryTable.tsx        # The table: toolbar, virtual rows, selection, keyboard, menu
│   ├── CommitRow.tsx           # One commit
│   ├── GraphCell.tsx           # The part of the graph in one row (SVG)
│   ├── RefLabels.tsx           # Branches, remotes, tags and stashes, with "+N"
│   └── ColumnResizer.tsx
└── lib/
    ├── graphLayout.ts          # Columns and colours of the lines
    ├── columns.ts              # Which columns fit, and how wide
    ├── refLabels.ts            # Groups refs by commit; a local branch and its remotes share a label
    ├── commitDate.ts
    └── switchToBranch.ts
```

## How the graph is laid out

The backend (`src-tauri/src/git/graph.rs`) lists the commits in the order of `git log --date-order`, with their parents. `layoutGraph` then goes through them once, from the newest:

- the first parent of a commit continues straight down in its column;
- the other parents of a merge join a lane that already leads to them, or open one where it crosses the fewest others;
- a lane is free again at the commit it ends in; nothing passes through a commit it does not concern;
- a row depends only on those above it, so loading more never moves or recolours what is on screen.

The stashes are right above the commit they were made on, along one dotted line like that of the uncommitted changes. Their other parents (the index and the new files) are not shown.

HEAD keeps the leftmost column. `main` and `develop` have the colours of the branch list, by the Gitflow names of the repository; every other line takes the colour that is farthest from its neighbours. The colours are `--graph-lane-*` in `src/index.css`.

The core shows the same table without the graph when this extension is turned off.

## Blades

| Type | Title | Singleton | Lazy | Core Override |
|------|-------|-----------|------|---------------|
| `topology-graph` | History | Yes | Yes | Yes |

## Commands

| ID | Title | Category | Shortcut | Description |
|----|-------|----------|----------|-------------|
| `show-graph` | Show Commit Graph | Navigation | | Show the commits and their branches as a graph |

## Toolbar Actions

This extension does not contribute any toolbar actions.

## Sidebar Panels

This extension does not contribute any sidebar panels.

## Lifecycle

- **onActivate**: Registers the topology-graph blade (coreOverride) and the command.
- **onDeactivate**: No-op. Cleanup is handled by `api.cleanup()`. The commits stay in GitOpsStore (shared core state).

<details>
<summary>Extension Directory Convention</summary>

Every FlowForge extension should follow this directory structure:

```
extension-name/
├── README.md          # Extension documentation (this file)
├── manifest.json      # Extension metadata
├── index.ts           # Entry point (onActivate / onDeactivate)
├── blades/            # Blade components
├── components/        # Shared UI components
├── commands/          # Command definitions (if complex)
├── hooks/             # React hooks
├── machines/          # XState machines
├── types.ts           # Extension-specific types
└── store.ts           # Zustand stores
```

</details>
