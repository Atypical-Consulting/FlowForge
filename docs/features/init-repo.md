# Repository Initialization

FlowForge can create a brand-new Git repository from any folder on your machine. The **Init Repo** blade walks you through every step — from choosing a default branch name to generating a `.gitignore` and an optional first commit.

## Opening the Init Repo Blade

When you open a folder that is not yet a Git repository, FlowForge's welcome screen offers a **Set Up Repository** button. Clicking it opens the Init Repo blade.

You can also press **Cmd/Ctrl+N**, or run *Initialize Repository* from the command palette (**Cmd/Ctrl+K**), and pick a folder.

## Default Branch Name

The first field lets you set the initial branch name. It starts with the **Default branch** of the Git settings, or `main`, and you can type any valid branch name.

## Project Type Detection

FlowForge scans the target folder and suggests a project type based on the files it finds. Detection is based on common markers:

| Marker File | Detected Type |
|-------------|---------------|
| `package.json` / `tsconfig.json` | Node.js / TypeScript |
| `Cargo.toml` | Rust |
| `pyproject.toml` / `setup.py` / `requirements.txt` | Python |
| `go.mod` | Go |
| `*.sln` / `*.csproj` | .NET |
| `pom.xml` / `build.gradle` | Java |
| `pubspec.yaml` | Flutter |
| `composer.json` | PHP |

The detected type pre-selects a recommended `.gitignore` template so you can get started quickly.

## .gitignore Templates

FlowForge loads its templates from GitHub's [gitignore repository](https://github.com/github/gitignore). Templates are organized by category:

| Category | Examples |
|----------|----------|
| Languages | C, Go, Java, Python, Rust, Swift |
| Frameworks | Node, Rails, Unity, Unreal Engine |
| Editors | JetBrains, Vim, VS Code |
| Operating Systems | macOS, Windows, Linux |

### Multi-Template Composition

Select more than one template to combine them. FlowForge merges the selected templates and deduplicates overlapping rules so your `.gitignore` stays clean.

### Offline Fallback

If GitHub's API is unreachable, FlowForge falls back to the most common templates, which are bundled with the app.

### Live Preview

A preview pane on the right side of the blade shows the final `.gitignore` content in real time as you add or remove templates.

## README Generation

Check **Generate README.md** to create a starter `README.md` with a name and a description you can fill in. The name defaults to the folder name.

A `.gitignore` or `README.md` that already exists in the folder is kept as it is.

## Initial Commit

Enable the **Create initial commit** option to have FlowForge commit `.gitignore` and `README.md` automatically. Other files in the folder are left for you to review and commit. The default commit message is:

```
Initial commit
```

You can edit the message before initializing.

## Workflow Summary

1. Open a non-Git folder in FlowForge.
2. Click **Set Up Repository** on the welcome screen.
3. Set the default branch name.
4. Select one or more `.gitignore` templates (or accept the auto-detected recommendation).
5. Optionally enable README generation and an initial commit.
6. Click **Initialize Repository** — FlowForge creates the repository, writes the selected files, and optionally commits them.

After initialization, FlowForge loads the new repository and you can start working immediately.
