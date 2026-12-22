# Settings

Open Settings with **Cmd/Ctrl + ,** or through the command palette. Settings are organized into the following categories.

## General

| Setting | Description | Default |
| --- | --- | --- |
| Default view | The view shown when opening a repository: Changes or History (`changes` or `history`). | `changes` |

The history itself remembers the width of its columns, and whether it shows all branches or the current one.

## Git

### Git Identity

Configure your global Git identity used for commits:

- **User name** — maps to `user.name`
- **User email** — maps to `user.email`
- **Default branch** — maps to `init.defaultBranch`

### Repository Defaults

| Setting | Description | Default |
| --- | --- | --- |
| Default remote | The remote name used for push, pull, and fetch operations. | `origin` |
| Auto-fetch interval | When enabled, FlowForge fetches from the default remote at the specified interval (1–60 minutes). | Disabled |

## Integrations

| Setting | Description | Default |
| --- | --- | --- |
| External editor | Pick one from the list or enter a custom path. Nothing uses it yet: it is kept for a future version. | _(empty)_ |
| External terminal | Terminal used by **Open in terminal** on a recent repository of the welcome page: pick one from the list or enter a custom path. Empty, it is the one of the system. | _(empty)_ |

## Review

Configure the advisory review checklist shown when finishing Gitflow branches. Items are organized by flow type:

- **Feature** — default items cover local testing, TODO cleanup, and requirement alignment.
- **Release** — default items cover version number, changelog, stability, and known bugs.
- **Hotfix** — default items cover issue verification, regression tests, and clean-environment testing.

Each section supports adding custom items, deleting items, and resetting to defaults. Changes persist across sessions. The checklist is advisory only and never blocks the finish action.

## Appearance

| Setting | Description | Default |
| --- | --- | --- |
| Theme | **Light** (Catppuccin Latte), **Dark** (Catppuccin Mocha), or **System** to follow your operating system. | System |
| Window title bar | Whether FlowForge shows its own title bar. **Auto** hides it on Linux tiling compositors. | Auto |
| Pictures of the authors | The pictures in the history and the insights come from [gravatar.com](https://gravatar.com), which gets a hash of the email address of each author shown. Turned off, FlowForge shows initials and sends nothing. | On |

## Toolbar

Choose which actions appear in the toolbar. All of them stay in the command palette.
