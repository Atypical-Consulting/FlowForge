# Download

FlowForge is available for macOS, Windows, and Linux. Download the latest release below.

## Latest Release

Get the file for your platform from the [latest release](https://github.com/Atypical-Consulting/FlowForge/releases/latest), which also lists what changed. In the names below, `<version>` is the version number.

### macOS

| File | Architecture |
|------|-------------|
| `FlowForge_<version>_aarch64.dmg` | Apple Silicon (M1/M2/M3/M4) |

Open the `.dmg` file, drag FlowForge into your Applications folder, and launch it from Spotlight or Launchpad.

### Windows

| File | Architecture |
|------|-------------|
| `FlowForge_<version>_x64-setup.exe` | x64 (installer) |
| `FlowForge_<version>_x64_en-US.msi` | x64 (MSI) |

Run the `.exe` installer or use the `.msi` package for system-wide deployment. Both install FlowForge and add it to your Start menu.

### Linux

| File | Architecture |
|------|-------------|
| `FlowForge_<version>_amd64.deb` | x64 (Debian/Ubuntu) |
| `FlowForge_<version>_amd64.AppImage` | x64 (AppImage) |
| `FlowForge-<version>-1.x86_64.rpm` | x64 (Fedora/RHEL) |

**Debian/Ubuntu:**
```bash
sudo dpkg -i FlowForge_<version>_amd64.deb
```

**Fedora/RHEL:**
```bash
sudo rpm -i FlowForge-<version>-1.x86_64.rpm
```

**AppImage:**
```bash
chmod +x FlowForge_<version>_amd64.AppImage
./FlowForge_<version>_amd64.AppImage
```

**ARM64 (aarch64):** starting with the release after v1.9.0, Linux `arm64` assets (`.deb`, `.AppImage`, `.rpm`) are also published for aarch64 machines such as Raspberry Pi 5 or Apple Silicon Macs running Asahi Linux. Look for the `arm64` / `aarch64` suffix on the [Releases page](https://github.com/Atypical-Consulting/FlowForge/releases).

## Prerequisites

- **Git** must be installed and available on your `PATH`.
- macOS 11+, Windows 10+, or a modern Linux distribution with GTK3/WebKit2GTK.

## All Releases

Browse all versions on the [GitHub Releases page](https://github.com/Atypical-Consulting/FlowForge/releases).
