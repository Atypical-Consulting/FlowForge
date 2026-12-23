# Features

FlowForge brings together the tools you need for daily Git work in a single native application.

## Core Capabilities

### Gitflow Workflow
Start, finish, and manage **feature**, **release**, and **hotfix** branches through a guided interface. FlowForge handles the merge strategy and tag creation automatically. Ships as a toggleable built-in extension — disable it to use FlowForge as a plain Git client. [Learn more &rarr;](/features/gitflow)

### Staging & Commits
View file diffs, stage individual files or hunks, write commit messages, and amend previous commits — all from a unified panel. [Learn more &rarr;](/features/staging)

### Branch Management
Create, checkout, merge, and delete branches. Pin frequently used branches and track recent activity. [Learn more &rarr;](/features/branches)

### Commit History
One table with a commit per row, beside the graph of its branches and merges. It shows the branches, remotes and tags of each commit, in all branches or only the current one. Search it, read it with the keyboard, and right-click a commit to copy it, switch to its branch, or start a branch or a tag there.

### Push, Pull & Fetch
Sync with remotes using dedicated toolbar actions or keyboard shortcuts. Progress indicators keep you informed during network operations.

### Stash Support
Save and restore work-in-progress changes with Git stash. Name your stashes for easy identification and apply or drop them as needed, from the sidebar or from the history, where each stash is above the commit it was made on.

### Repository Initialization
Create new Git repositories from any folder with guided `.gitignore` template selection, project type auto-detection, and optional initial commit generation. [Learn more &rarr;](/features/init-repo)

### Conventional Commits
Write structured commit messages with a dedicated editor that breaks messages into type, scope, description, and body fields. Live preview ensures correct formatting before you commit. Ships as a toggleable built-in extension — disable it for a plain text commit form. [Learn more &rarr;](/features/conventional-commits)

### Review Checklist
Before finishing a Gitflow branch, an advisory checklist reminds you of common pre-merge steps. Items are customizable per flow type in Settings.

### GitHub Integration
Connect your local repository to GitHub without leaving FlowForge. Browse and create pull requests, view issues, and manage your GitHub account — all from dedicated blades. Sign in securely via GitHub's Device Flow. [Learn more &rarr;](/features/github-integration)

### Content Viewers
Preview Markdown files, images, source code (via Monaco editor), NuGet packages, and 3D models (`.gltf`/`.glb`) directly in FlowForge. Each viewer is a toggleable built-in extension — when it is disabled, its files fall back to plain text display.

### Extension Platform
Most of FlowForge is made of built-in extensions you can turn on and off, such as **GitHub**, **Gitflow**, **Conventional Commits**, **Worktrees**, and one extension per file viewer. Extensions can contribute context menus, sidebar panels, status bar widgets, toolbar actions, and git operation hooks. Only built-in extensions run for now: FlowForge does not load the code of an extension found in a repository. [Learn about the API &rarr;](/extension-api)
