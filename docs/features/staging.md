# Staging & Commits

FlowForge gives you fine-grained control over what goes into each commit, with a visual diff viewer and a streamlined commit workflow.

## Viewing Changes

The Changes panel lists all modified, added, and deleted files in your working directory. Each file shows its status icon and relative path. Click a file to view its diff in the editor pane.

## Staging Files

- **Stage a single file** with the **Stage** button that appears when you hover it, or select it and press **Space**.
- **Stage all files** with **Stage All** or the **Cmd/Ctrl+Shift+A** shortcut.
- **Unstage a file** with the **Unstage** button on a staged file.

Staged files appear in the upper section of the Changes panel, while unstaged files remain below.

## Writing Commits

Enter your commit message in the text area at the bottom of the sidebar. The first line is treated as the commit summary. Press **Commit** to create the commit.

### Amend Mode

Toggle amend mode with **Cmd/Ctrl+Shift+M** to modify the most recent commit. The previous commit message is loaded into the text area, and any staged changes are folded into the amended commit.

## Diff Viewer

The built-in diff viewer highlights added and removed lines with Catppuccin-themed colors. It supports:

- **Inline and side-by-side** layouts.
- **Syntax highlighting** for common file types.
- **Large file handling** with virtualized scrolling.

## Undo Last Commit

The **Undo** action in the toolbar takes the current branch back to where it was before the last operation. After a commit, its changes stay in your working directory, unstaged, so you can correct them and commit again.
