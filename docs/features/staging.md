# Staging & Commits

FlowForge gives you fine-grained control over what goes into each commit, with a visual diff viewer and a streamlined commit workflow.

## Viewing Changes

The Changes view lists the files with changes: staged, changed and untracked. The diff of the selected file is beside the list, and the commit message below it.

## Staging Files

- **Stage a file** with the **+** button on its row, **Stage file** above its diff, or **Space**. **Unstage file** takes it back.
- **Stage a folder** with its **Stage folder** button, in the tree view.
- **Stage a section** with **Stage all changed** or **Stage all untracked**; **Unstage all** empties the staged section. While a filter hides some files, the buttons read **Stage listed** and **Unstage listed**, and leave the hidden ones alone.
- **Stage all files**, changed and untracked, with **Cmd/Ctrl+Shift+A**, whatever is listed.

Staging a file in conflict marks it as resolved. FlowForge asks first while conflict markers remain in it, and offers the conflict resolver.

## Writing Commits

Enter the message under the files. The first line is the summary, and the counter shows its length. **Commit** commits what is staged; without anything staged, the form says so. An unfinished message is kept for each repository while FlowForge is open.

**Write Commit Message** in the command palette opens Changes and puts the cursor in the message, from any view.

### Amend Mode

Toggle amend mode with **Cmd/Ctrl+Shift+M** to modify the most recent commit; it opens Changes if needed. The previous commit message is loaded into the text area, and any staged changes are folded into the amended commit.

## Diff Viewer

The diff beside the list is where you review and stage:

- **Stage hunk** above each hunk stages it. Tick lines in the margin to stage only those: the button then reads **Stage 2 lines**. From the keyboard, **Space** ticks the line of the cursor or the lines of the selection.
- **Previous file** and **Next file** move through the list.
- **Side-by-side** and **Inline** switch the layout; **Show all** shows the unchanged lines and **Collapse** folds them.
- **Expand diff** gives it the whole view, at the same place and with the same lines ticked. **Escape** or **Restore diff** brings the list back.

## Undo Last Commit

The **Undo** action in the toolbar takes the current branch back to where it was before the last operation. After a commit, its changes stay in your working directory, unstaged, so you can correct them and commit again. After an amend, what it had added to the commit is staged again.
