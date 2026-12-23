# Branch Management

FlowForge makes it easy to work with branches through a visual interface that supports both local and remote operations.

## Viewing Branches

The Branches panel lists local and remote branches, grouped by scope. Toggle between **Local**, **Remote**, and **Recent** views using the scope selector. The current branch is highlighted and shown in the header. The colour of a branch icon tells its Gitflow type (hover it for the name), and **merged** marks a branch the current one already contains; permanent branches such as `main` and `develop` never get it.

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

**Fetch**, **Pull** and **Push** are in the toolbar. When the current branch differs from its upstream, they say by how much: **Pull 2**, **Push 3**. A branch that is not on the remote yet has **Publish** instead, which pushes it and sets its upstream. In a narrow window, a button with nothing to announce shows its icon only. A transfer that takes more than a few seconds can be stopped with **Cancel**.

The counts follow the last fetch; set an auto-fetch interval in the Git settings to keep them fresh. See [Keyboard Shortcuts](/reference/keyboard-shortcuts) for the shortcuts.
