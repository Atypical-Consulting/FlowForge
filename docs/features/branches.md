# Branch Management

FlowForge makes it easy to work with branches through a visual interface that supports both local and remote operations.

## Viewing Branches

The Branches panel lists local and remote branches, grouped by scope. Toggle between **Local**, **Remote**, and **Recent** views using the scope selector. The current branch is highlighted and shown in the header.

## Creating a Branch

Click **+** next to **Branches** in the sidebar or press **Cmd/Ctrl+Shift+N**, and enter a name. The branch starts from the current commit, and FlowForge checks it out unless you clear that option.

## Checking Out

Use the **Switch to branch** button that appears when you hover a branch, its context menu, or the branch switcher in the header. If you have uncommitted changes, the header switcher offers to stash them first.

## Merging

Right-click a branch to access the merge option. FlowForge performs the merge and reports the result. If conflicts occur, the Changes panel highlights the conflicting files so you can resolve them.

## Deleting Branches

Use **Delete branch** next to a branch or in its context menu to remove it. FlowForge prevents deleting the currently checked-out branch and asks for confirmation before deleting branches that have not been merged.

## Pinned & Recent Branches

Pin frequently used branches for quick access — they appear at the top of the branch list. FlowForge also tracks your recently visited branches so you can switch back without scrolling.

## Remote Operations

Push the current branch from the toolbar or with **Cmd/Ctrl+Shift+U**. Fetch and pull operations keep your remote branch list up to date.
