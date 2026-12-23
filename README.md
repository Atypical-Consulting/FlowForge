![FlowForge banner](.github/banner.png)

# FlowForge

> **A modern, opinionated Git client that makes Gitflow workflows a first-class citizen.**

<!-- Badges: Row 1 — Identity -->
[![Atypical-Consulting - FlowForge](https://img.shields.io/static/v1?label=Atypical-Consulting&message=FlowForge&color=blue&logo=github)](https://github.com/Atypical-Consulting/FlowForge)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-1.85+-purple?logo=rust)](https://www.rust-lang.org/)
[![stars - FlowForge](https://img.shields.io/github/stars/Atypical-Consulting/FlowForge?style=social)](https://github.com/Atypical-Consulting/FlowForge)
[![forks - FlowForge](https://img.shields.io/github/forks/Atypical-Consulting/FlowForge?style=social)](https://github.com/Atypical-Consulting/FlowForge)

<!-- Badges: Row 2 — Activity -->
[![GitHub tag](https://img.shields.io/github/tag/Atypical-Consulting/FlowForge?include_prereleases=&sort=semver&color=blue)](https://github.com/Atypical-Consulting/FlowForge/releases/)
[![issues - FlowForge](https://img.shields.io/github/issues/Atypical-Consulting/FlowForge)](https://github.com/Atypical-Consulting/FlowForge/issues)
[![GitHub pull requests](https://img.shields.io/github/issues-pr/Atypical-Consulting/FlowForge)](https://github.com/Atypical-Consulting/FlowForge/pulls)
[![GitHub last commit](https://img.shields.io/github/last-commit/Atypical-Consulting/FlowForge)](https://github.com/Atypical-Consulting/FlowForge/commits/main)

<!-- Badges: Row 3 — Quality -->
[![Docs](https://github.com/Atypical-Consulting/FlowForge/actions/workflows/docs.yml/badge.svg)](https://github.com/Atypical-Consulting/FlowForge/actions/workflows/docs.yml)
[![Release](https://github.com/Atypical-Consulting/FlowForge/actions/workflows/release-please.yml/badge.svg)](https://github.com/Atypical-Consulting/FlowForge/actions/workflows/release-please.yml)

---

## Table of Contents

- [The Problem](#the-problem)
- [The Solution](#the-solution)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Usage](#usage)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Acknowledgments](#acknowledgments)

## The Problem

Most Git GUIs treat Gitflow as an afterthought -- buried in menus or requiring manual branch naming. Developers end up memorizing naming conventions, juggling terminal commands, and hoping they picked the right base branch. The result is friction that discourages teams from adopting a structured branching strategy.

## The Solution

**FlowForge** puts Gitflow front and center with a dedicated desktop app that makes branching, releasing, and hotfixing intuitive. Start a feature, release, or hotfix with a single click -- FlowForge handles the naming, the base branch, and the merge targets so you can focus on writing code.

## Features

- **Gitflow-First Design** - Start features, releases, and hotfixes with a single click. FlowForge understands your branching strategy.
- **Commit Graph** - Read your history in one table, beside the graph of its branches and merges.
- **Staging Area** - Stage individual files or hunks with a clean, intuitive interface.
- **Conventional Commits** - Built-in support for conventional commit format with validation and type selection.
- **Branch Management** - Create, switch, merge, and delete branches without leaving the app.
- **Stash Operations** - Save and restore work-in-progress with full stash management.
- **Tag Support** - Create and manage both lightweight and annotated tags.
- **Worktree Management** - Work on multiple branches simultaneously with git worktree support.
- **Beautiful Theme** - Catppuccin colors throughout, with a light (Latte) and a dark (Mocha) theme.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Tauri 2 |
| Frontend | React 19, TypeScript |
| Styling | Tailwind CSS v4 |
| Backend | Rust |
| Git Engine | libgit2 via git2-rs (the `git` command is used only for stored credentials) |
| State Management | Zustand + TanStack Query |
| Animations | Motion |

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) >= 22.12
- [Rust](https://www.rust-lang.org/tools/install) >= 1.85 (edition 2024)
- [Git](https://git-scm.com/)

#### Platform-specific dependencies

**macOS:**
```bash
xcode-select --install
```

**Linux (Debian/Ubuntu):**
```bash
sudo apt update
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev
```

**Linux (Arch / Omarchy / Asahi):**
```bash
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget openssl gtk3 libappindicator-gtk3 librsvg patchelf rust
```

**Windows:**
- Visual Studio 2022 with C++ build tools
- WebView2 (included in Windows 11, or install from Microsoft)

### Installation

**Option 1 -- Pre-built Releases** *(recommended)*

Download the installer for your system from the [website](https://atypical-consulting.github.io/FlowForge/download) or the [Releases page](https://github.com/Atypical-Consulting/FlowForge/releases).

- **macOS (Apple Silicon):** Download the `.dmg` file and drag FlowForge to your Applications folder.
- **Windows:** Download the `.msi` installer and run it.
- **Linux:** Download the `.deb` package or `.AppImage` file. Both `amd64` (x86_64) and `arm64` (aarch64, e.g. Asahi Linux on Apple Silicon) builds are published.

> **macOS users:** FlowForge is not code-signed with an Apple Developer certificate. macOS Gatekeeper will show a "damaged" error when you first open the app. To fix this, run the following command in Terminal after installing:
> ```bash
> xattr -cr /Applications/FlowForge.app
> ```

**Option 2 -- From Source**

```bash
git clone https://github.com/Atypical-Consulting/FlowForge.git
cd FlowForge
npm install
npm run tauri build
```

The built application will be in `target/release/bundle/`.

## Usage

### Development Mode

```bash
# Start the full Tauri app with hot reload
npm run tauri dev

# Run the frontend only (without Tauri shell)
npm run dev
```

### Gitflow Workflows

1. **Start a Feature** -- Click **Feature** in the Gitflow panel, enter a name, and FlowForge creates `feature/<name>` from `develop`.
2. **Start a Release** -- Click **Release**, enter a version, and FlowForge creates `release/<version>` from `develop`.
3. **Start a Hotfix** -- Click **Hotfix**, enter a version, and FlowForge creates `hotfix/<version>` from `main`.
4. **Finish** -- When done, FlowForge merges the branch back into the correct targets and cleans up.

### Quality Tools

```bash
# Run tests
npm test

# Type check
npx tsc --noEmit

# Lint and format
npm run check
```

## Architecture

```
┌─────────────────────────────────────────────┐
│              React Frontend                 │
│   (React 19 + Tailwind + Zustand + XState) │
├─────────────────────────────────────────────┤
│             Tauri Bridge (IPC)              │
│          (Commands + Events + FS)           │
├─────────────────────────────────────────────┤
│              Rust Backend                   │
│          (Command Handlers + Logic)         │
├─────────────────────────────────────────────┤
│            libgit2 (git2-rs)               │
│       (Repo / Branch / Commit / Diff)       │
└─────────────────────────────────────────────┘
```

### Project Structure

```
FlowForge/
├── src/                    # React frontend
│   ├── core/               # App shell, shared components, stores, hooks
│   ├── extensions/         # Built-in extensions (branches, gitflow, viewers...)
│   └── framework/          # Extension system, layout, command palette
├── src-tauri/              # Rust backend
│   ├── src/
│   │   ├── extensions/     # Extension discovery and installation
│   │   └── git/            # Git operations and their Tauri commands
│   ├── Cargo.toml
│   └── tauri.conf.json
├── docs/                   # VitePress documentation site
└── package.json
```

## Roadmap

- [ ] Release management wizard with changelog generation
- [ ] Hotfix wizard with cherry-pick support
- [ ] Team collaboration features (shared branch policies)
- [ ] Custom branch naming policies
- [ ] Interactive rebase visualizer
- [x] Built-in diff and merge conflict resolver

> Want to contribute? Pick any roadmap item and open a PR!

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes using [conventional commits](https://www.conventionalcommits.org/) (`git commit -m 'feat: add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

[MIT](LICENSE) &copy; 2026 [Atypical Consulting](https://atypical.garry-ai.cloud)

## Acknowledgments

- [Catppuccin](https://github.com/catppuccin/catppuccin) for the beautiful color palette
- [Tauri](https://tauri.app/) for the amazing desktop framework
- [libgit2](https://libgit2.org/) for robust Git operations

---

Built with care by [Atypical Consulting](https://atypical.garry-ai.cloud) -- opinionated, production-grade open source.

[![Contributors](https://contrib.rocks/image?repo=Atypical-Consulting/FlowForge)](https://github.com/Atypical-Consulting/FlowForge/graphs/contributors)
