# GitHub Integration

FlowForge's GitHub extension connects your local repository to GitHub, letting you manage pull requests, issues, and authentication without leaving the app. It ships as a toggleable built-in extension.

## Authentication

Sign in to GitHub using **Device Flow** — a secure browser-based flow that never requires pasting a Personal Access Token.

- **Scope profiles** — Choose between Public Repos (read and write public repositories), Full Access (private repositories too), or Custom scope sets depending on your needs.
- **Secure token storage** — Your OAuth token is stored in your operating system's keychain (macOS Keychain, Windows Credential Manager, or libsecret on Linux).
- **Account management** — A dedicated blade shows your GitHub username, avatar, granted permissions, and remaining API requests, and lets you sign out. To change permissions, sign out and sign in again with another profile.

## Pull Requests

Browse, inspect, and create pull requests from within FlowForge.

- **Browse PRs** — View open and closed pull requests for the current repository.
- **PR details** — See the description, branches, labels, change statistics, and comments for any PR.
- **Create PRs** — Open a new pull request from your current branch with title, body, base branch selector, and draft toggle.
- **Merge PRs** — Merge with strategy selector (merge commit, squash, or rebase) and confirmation dialog.
- **Where** — **Pull Requests** and **Create Pull Request** are in the **Repository** menu and the command palette once you are signed in and a GitHub remote is detected.

## Issues

Stay on top of issues without context-switching to your browser.

- **Browse issues** — View open and closed issues for the current repository.
- **Issue details** — See descriptions, labels, assignees, and comment threads.
- **Where** — **Issues** is next to **Pull Requests** in the **Repository** menu.

## Automatic Remote Detection

FlowForge automatically detects GitHub remotes when you open a repository. If a remote matches `github.com`, the GitHub entries appear in the **Repository** menu — no manual configuration needed. Hover the GitHub button of the toolbar to see your account and the linked repository.

## Learn More

- [Getting Started](/getting-started) — Set up FlowForge and open your first repository.
- [Blade Navigation](/concepts/blade-navigation) — Understand the stack-based UI model that powers the GitHub blades.
- [Extension API](/extension-api) — Learn how extensions like GitHub register blades, commands, and toolbar actions.
