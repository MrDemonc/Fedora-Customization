# Demonc Extensions Suite 🌊🖥️

A collection of modern, elegant, and high-performance extensions for **GNOME Shell** (compatible with GNOME 45, 46, 47, 48, 49, 50, and 51) on both **Wayland** and **X11**.

This suite transforms your GNOME desktop into a fluid and intuitive workspace inspired by macOS aesthetics and workflow, providing a sleek utility-packed top bar (**MyTopBar**) and an interactive dock with a fluid wave magnification effect (**MyDock**).

---

## ⚡ Quick One-Line Installation (via curl)

Install or update the entire suite directly from your terminal **without needing to clone or download the repository manually**:

```bash
curl -fsSL https://raw.githubusercontent.com/MrDemonc/Fedora-Extensions/main/install.sh | bash
```

The installer will prompt an interactive menu in your terminal so you can choose which components to install.

---

## 📦 Included Extensions

### 1. [MyTopBar](MyTopBar/) (`MyTopBar@demonc`)
Minimalist and modern top bar with translucent acrylic glassmorphism aesthetics.

- **Automatic Theme Detection**: Automatically detects system dark or light color scheme (`org.gnome.desktop.interface color-scheme`), seamlessly updating background tint, typography contrast, borders, and icons in real time.
- **System Menu**: Sleek system menu with customizable logo selector (Fedora, Apple, GNOME, etc.).
- **Active Application**: Live window tracking displaying active app name and title.
- **Smart Auto-Hide**: Automatically hides when maximized or fullscreen windows are active and reveals when moving cursor to the top edge. Cleanly handles minimized and background windows without unexpected popups.
- **Workspace Overview Integration**: Smoothly fades out during GNOME Workspaces and Applications grid.
- **Workspace Indicator**: Compact icon plus the number of workspaces in use, updated live with GNOME's dynamic workspaces.
- **Centered Clock & Calendar**: Customizable time and date formatting with direct native calendar integration.
- **Spotlight Search**: Fast integrated file and application search available from the top-bar search button.
- **Hardware Controls**: Interactive indicators for Wi-Fi, Bluetooth, Power Profiles, and high-definition Cairo battery graphics.
- **Floating Mode**: Optional floating top bar with rounded corners and margins.

### 2. [MyDock](MyDock/) (`MyDock@demonc`)
Compact macOS-style dock with fluid wave magnification animation.

- **Fluid Wave Effect**: Smooth, hardware-accelerated magnification wave as the mouse glides across apps.
- **Automatic Theme Detection**: Dynamic adaptation between dark and light frosted glass based on system theme.
- **Smart Auto-Hide**: Edge-triggered reveal (`pointerTracker`) when maximized or fullscreen windows are active.
- **App Drawer**: Grid button at the beginning of the dock to open GNOME's application launcher.
- **Favorite & Running Apps**: Pinned favorites and running apps with focused/running indicator dots, minimize, and restore support.
- **Window Previews**: Left-click (or Alt+click) an app with multiple windows to open a horizontal preview strip with compact live thumbnails, a clear focus highlight on the active window, and an “x” button to close each window.
- **Mounted Volumes**: Automatic detection of external USB drives and disks with one-click unmount/eject.
- **Integrated Trash Bin**: Live empty and full trash status with direct file manager access.
- **Dash Replacement**: Cleanly replaces the default GNOME Overview dash.

---

## 🚀 System Requirements

- **Desktop Environment**: GNOME Shell 45 to 51 (Fedora, Arch Linux, Ubuntu 23.10+, Debian Sid, openSUSE, etc.).
- **Display Server**: Compatible with both **Wayland** (recommended) and **X11**.
- **Standard Dependencies**:
  - `glib2` / `glib-compile-schemas` (for compiling GSettings schemas).
  - `gnome-extensions` CLI (for real-time extension enabling and reloading).
  - `python3` (for GSettings list management).

---

## 📥 Local Installation

If you prefer to clone or download the repository locally:

```bash
git clone https://github.com/MrDemonc/Fedora-Extensions.git
cd Fedora-Extensions
./install.sh
```

### Master Installer Options (`install.sh`)

Running `./install.sh` without arguments launches an interactive selection menu:
```text
What would you like to do?
  1) Install both extensions (MyTopBar + MyDock) [Recommended]
  2) Install MyTopBar only (Top bar)
  3) Install MyDock only (Bottom dock)
  4) Uninstall extensions
  5) Exit
```

You can also pass arguments directly for automated scripts:
```bash
# Install both extensions (MyTopBar + MyDock)
./install.sh all

# Install MyTopBar only
./install.sh topbar

# Install MyDock only
./install.sh dock

# Uninstall both extensions
./install.sh uninstall
```

---

## 🎨 Fedora Personalization (`fedora-setup.sh`)

`fedora-setup.sh` is a companion script that prepares a fresh **Fedora + GNOME** desktop. It is safe to re-run and backs up files before replacing them.

```bash
# Interactive menu
./fedora-setup.sh

# Or run everything automatically
./fedora-setup.sh all

# Run it without cloning the repository
curl -fsSL https://raw.githubusercontent.com/MrDemonc/Fedora-Extensions/main/fedora-setup.sh | bash
```

What it does:

- **Checks the current GNOME extensions** (state and GNOME Shell compatibility), and offers to install/update `MyTopBar` + `MyDock` when they are missing.
- **Papirus-Dark icons** via `papirus-icon-theme`, with an upstream fallback and automatic `prefer-dark` color scheme.
- **Bibata Modern Ice cursor**: modern cursor theme installed in `~/.local/share/icons` and applied system-wide.
- **Interface scale**: reduces GNOME's text scale to `0.9` and cursor size to 22, useful on smaller or low-DPI screens. Revert with `./fedora-setup.sh scale-reset`. While the text scale is not `1.0`, the script also adds a user-level Ardia launcher that forces Chromium's scale to `1x`; this works around [Ardia #7499](https://github.com/ardia-browser/ardia/issues/7499), where Wayland pages are cropped and leave black strips on the right and bottom. The workaround is removed automatically by `scale-reset`.
- **Wallpapers**: copies the repository's `wallpapers/` folder to `~/Pictures/wallpaper` (localized as `~/Imágenes/wallpaper` on Spanish systems) and sets the file named `Default.*` as the desktop background.
- **JetBrainsMono Nerd Font v3.5.1** from the official Nerd Fonts release, installed in `~/.local/share/fonts`. It is used **only by the terminal**, in **Bold 10 pt** (Ptyxis, GNOME Terminal and kitty); the desktop monospace font is left untouched.
- **3D animated Fedora logo**: installs Fastfetch 2.72.0 in `~/.local/bin` for the static config/logo source, builds [`areofyl/fetch`](https://github.com/areofyl/fetch) from source, and writes a minimalist `~/.config/fetch/config`. Run `fetch` (or the `ff3d` alias in a new terminal) for the full Fedora logo spinning in true 3D (any key stops it); `fastfetch` remains available for a static frame.
- **Super opens the application grid** instead of the workspace overview. This uses the small [`Start Overlay in Application View`](https://extensions.gnome.org/extension/5040/start-overlay-in-application-view/) extension, because GNOME cannot bind a modifier-only key through GSettings.
- **Super+Space opens the workspace overview** (the view Super used to open). Keyboard/input-method switching moves to `Ctrl+Space`. GNOME's original dynamic workspaces, Quick Settings on `Super+S`, and `Super+number` dash/dock shortcuts are preserved.
- **Omarchy-inspired shell**:
  - [Starship](https://starship.rs/) prompt with Omarchy's theme.
  - Persistent command history shared between terminals, with arrow-key prefix search.
  - Case-insensitive file/directory completion and globbing.
  - Tab completion that cycles through candidates.
  - Omarchy aliases (`..`, `...`, `....`, eza `ls`, git shortcuts, `mkcd`, `ff`, `open`...).
  - `fzf`, `zoxide`, `eza`, `bat`, `ripgrep` and `fd` integrations.

Commands:

```bash
./fedora-setup.sh check          # Diagnose GNOME/extensions only
./fedora-setup.sh icons          # Papirus-Dark
./fedora-setup.sh cursor         # Bibata Modern Ice cursor
./fedora-setup.sh scale          # Reduce GNOME interface scale
./fedora-setup.sh scale-reset    # Restore the previous scale
./fedora-setup.sh wallpaper      # Copy wallpapers and set Default.*
./fedora-setup.sh font           # JetBrainsMono Nerd Font
./fedora-setup.sh fastfetch      # Fastfetch + areofyl/fetch 3D animation
./fedora-setup.sh keybindings    # Super / workspace shortcuts
./fedora-setup.sh shell          # Starship + Bash environment
./fedora-setup.sh restore        # Restore GNOME keybindings
```

The keybinding changes can be undone with `./fedora-setup.sh restore`. The first time the application-view extension is installed, **log out and back in** so GNOME Shell loads it. Shell files live in `~/.bashrc.d/` and `~/.config/starship.toml`; the Readline settings are added inside a clearly marked block in `~/.inputrc`. Terminal fonts are written to Ptyxis' GSettings, GNOME Terminal profiles and `~/.config/kitty/kitty.conf`.

---

## ⚙️ Configuration & Preferences

Open the graphical settings panels anytime with:

- **MyTopBar Preferences**:
  ```bash
  gnome-extensions prefs MyTopBar@demonc
  ```
- **MyDock Preferences**:
  ```bash
  gnome-extensions prefs MyDock@demonc
  ```
- Or simply **right-click** directly on the Top Bar or Dock background to access settings.

---

## 🛠️ Repository Structure

```text
Demonc-extencions/
├── README.md              # Main suite documentation
├── install.sh             # Unified master installer (interactive / CLI / curl)
├── fedora-setup.sh        # Fedora/GNOME personalization helper (fonts, icons, wallpaper, keybindings, shell)
├── wallpapers/            # Wallpaper source folder (Default.* is applied as background)
├── .gitignore             # Temporary files and compiled schemas exclusion
├── MyTopBar/              # MyTopBar source code
│   ├── extension.js       # Core top bar logic
│   ├── prefs.js           # GTK4 / Libadwaita preferences panel
│   ├── pointerTracker.js  # Cursor edge proximity tracker
│   ├── stylesheet.css     # CSS styling
│   ├── metadata.json      # Metadata and supported shell versions
│   ├── assets/            # Vector icons and distribution logos
│   └── schemas/           # GSettings XML schema (org.gnome.shell.extensions.mytopbar)
└── MyDock/                # MyDock source code
    ├── extension.js       # Core dock logic and wave physics
    ├── prefs.js           # GTK4 / Libadwaita preferences panel
    ├── pointerTracker.js  # Cursor edge proximity tracker
    ├── stylesheet.css     # CSS styling
    ├── metadata.json      # Metadata and supported shell versions
    └── schemas/           # GSettings XML schema (org.gnome.shell.extensions.mydock)
```

---

## 👤 Author

- **demonc**
- Repository: [Fedora-Extensions](https://github.com/MrDemonc/Fedora-Extensions)

---

## 📄 License

This project is licensed under the GPL-3.0 License (GNU General Public License v3.0).
