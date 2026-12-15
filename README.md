# OhShell — Arch Linux + GNOME 🌊🖥️

Modern, macOS-inspired extension and personalization suite for **GNOME Shell** (45–51) on **Arch Linux**, on both **Wayland** and **X11**.

**OhShell** is a single unified extension (`OhShell@demonc`) that combines a sleek top bar, a dock with fluid wave magnification, and desktop widgets, all managed from one preferences window with **TopBar**, **Dock**, and **Widgets** pages.

> This is the **Arch Linux** branch. For the Fedora version, see the `main` branch.

---

## 📦 Requirements (Arch Linux + GNOME)

Install Arch Linux using the ISO and choose a GNOME desktop (for example with `archinstall` selecting the GNOME profile), or install GNOME on an existing Arch system:

```bash
sudo pacman -S --needed gnome gnome-tweaks git curl glib2 python
sudo systemctl enable --now gdm
```

The installer uses `glib-compile-schemas`, `gsettings`, `python3`, and `gnome-extensions`; `install.sh` checks and installs missing Arch packages automatically with `pacman` when possible.

---

## ⚡ Install OhShell

### From GitHub (branch `arch`)

```bash
curl -fsSL https://raw.githubusercontent.com/MrDemonc/Fedora-Customization/arch/install.sh | bash
```

### Local clone

```bash
git clone -b arch https://github.com/MrDemonc/Fedora-Customization.git
cd Fedora-Customization
./install.sh
```

### Installer options

```text
What would you like to do?
  1) Install/update OhShell (TopBar + Dock) [Recommended]
  2) Uninstall OhShell
  3) Exit
```

CLI usage:

```bash
./install.sh install      # install/update OhShell
./install.sh uninstall    # uninstall OhShell (also removes old MyTopBar/MyDock)
```

The installer migrates existing MyTopBar/MyDock GSettings values when present, removes the old extensions, and enables `OhShell@demonc`. On Wayland, **log out and back in** after the first installation so GNOME Shell discovers the new extension UUID.

---

## 🎨 Arch Setup (`arch-setup.sh`)

`arch-setup.sh` turns a fresh **Arch Linux + GNOME** installation into a comfortable daily driver. It is safe to re-run and backs up files before replacing them.

```bash
# Interactive menu
./arch-setup.sh

# Run everything automatically
./arch-setup.sh all

# Or without cloning the repository
curl -fsSL https://raw.githubusercontent.com/MrDemonc/Fedora-Customization/arch/arch-setup.sh | bash
```

What it does:

- **GNOME extensions check:** reports installed extensions and shell compatibility, offers to install/update OhShell when missing.
- **Papirus-Dark icons** via the Arch `papirus-icon-theme` package, with upstream fallback and automatic `prefer-dark` color scheme.
- **Bibata Modern Ice cursor:** installs the cursor theme in `~/.local/share/icons` and applies it system-wide.
- **Interface scale:** reduces GNOME's text scale to `0.9` and cursor size to 22 for smaller/low-DPI screens. Revert with `./arch-setup.sh scale-reset`. Also installs the optional Ardia Chromium scale workaround when Ardia is present.
- **Wallpapers:** copies `wallpapers/` to `~/Pictures/wallpaper` (localized to `~/Imágenes/wallpaper` on Spanish systems) and sets `Default.*` as the background.
- **JetBrainsMono Nerd Font v3.5.1** from Nerd Fonts releases, exported in `~/.local/share/fonts` and configured for the terminal only (Ptyxis, GNOME Terminal and kitty) in Bold 10 pt.
- **Fastfetch + 3D Arch logo:** installs Fastfetch 2.72.0 in `~/.local/bin` with an animated Arch logo config, and builds [`areofyl/fetch`](https://github.com/areofyl/fetch) from source (needs `gcc`, `make`, `git`) for the full 3D Arch animation. Run `fetch`/`ff3d` in a new terminal.
- **Super opens the application grid** using the [`Start Overlay in Application View`](https://extensions.gnome.org/extension/5040/start-overlay-in-application-view/) extension.
- **Super+Space opens the workspace overview**; input/keyboard layout switching moves to `Ctrl+Space`. Dynamic workspaces, `Super+S` Quick Settings and `Super+number` shortcuts are preserved.
- **Omarchy-inspired shell:** Starship prompt, persistent shared Bash history, case-insensitive completion, aliases, `fzf`, `zoxide`, `eza`, `bat`, `ripgrep` and `fd`.

Commands:

```bash
./arch-setup.sh check          # Diagnose GNOME/extensions only
./arch-setup.sh icons          # Papirus-Dark
./arch-setup.sh cursor         # Bibata Modern Ice cursor
./arch-setup.sh scale          # Reduce GNOME interface scale
./arch-setup.sh scale-reset    # Restore the previous scale
./arch-setup.sh wallpaper      # Copy wallpapers and set Default.*
./arch-setup.sh font           # JetBrainsMono Nerd Font
./arch-setup.sh fastfetch      # Fastfetch + areofyl/fetch 3D animation
./arch-setup.sh keybindings    # Super / workspace shortcuts
./arch-setup.sh shell          # Starship + Bash environment
./arch-setup.sh restore        # Restore GNOME keybindings
```

---

## ✨ Features (OhShell)

### TopBar
- **Arch Linux system menu** (left) with settings, lock, logout, suspend, reboot and power options.
- **Automatic light/dark theme detection** and translucent acrylic glass styling.
- **Active application** indicator and window menu.
- **Smart auto-hide** on fullscreen/maximized windows with top-edge reveal.
- **Spotlight search** for files, folders and applications.
- **Wi-Fi, Bluetooth, Volume, Battery** (icon only with battery menu) and **Control Center**.
- **Clock / date / Notification Center** unified in one macOS-style menu.
- **Tray** chevron that expands inline on hover with Caffeine toggle and background app icons; clicking an app shows its available actions (show/open, new window, close).
- **Media controls** with MPRIS album art, progress and playback controls.

### Dock
- **Fluid wave magnification** on hover.
- **Circular user avatar** (can be hidden from settings) next to the Applications launcher.
- **Pinned favorites and running apps**, with indicators, minimize/restore and multi-window previews.
- **Mounted volumes** and **integrated Trash** with live state.
- **Overview dash replacement** and optional fullscreen/maximized auto-hide.
- **Configurable appearance:** icon size, wave radius, blur, colors, opacity, border radius and margins.

### Desktop Widgets
- **System Monitor:** CPU, GPU, RAM and disk usage with live metrics.
- **Calendar:** monthly calendar with today highlighted.
- **Weather:** current temperature, condition, humidity and wind (auto-location via `wttr.in`).
- **Images widget:** add multiple images, automatic slideshow with configurable interval, moves by dragging from the center and resizes from any of its **four corner handles**.
- **Transparency toggle** for glass vs. solid widget backgrounds.
- Widgets can be dragged freely around the desktop with snapping/alignment to edges and other widgets, and their positions are persisted in GSettings.

---

## ⚙️ Preferences

Open OhShell settings:

```bash
gnome-extensions prefs OhShell@demonc
```

Pages:

- **TopBar** — appearance, bar height/opacity/color, blur, behavior and visible elements, clock format.
- **Dock** — icon size, wave magnification, colors, blur, opacity, elements and pinned applications manager, show/hide user avatar.
- **Widgets** — transparency, system monitor, calendar, weather, images widget (add/remove multiple images, slideshow interval).

You can also right-click the top bar or dock background and choose **Configuración**.

---

## 🛠️ Repository Structure

```text
Fedora-Customization/        # branch: arch
├── README.md                # Arch Linux + GNOME documentation
├── install.sh               # OhShell installer (Arch-aware, local/curl)
├── arch-setup.sh            # Arch Linux GNOME personalization helper
├── wallpapers/              # Wallpaper source folder (Default.* applied)
├── User Picture/            # Default reference user avatar
├── .gitignore
└── OhShell/                 # Unified OhShell GNOME extension
    ├── extension.js         # Entry point enabling TopBar + Dock + Widgets
    ├── topBar.js            # Top bar logic
    ├── dock.js              # Dock logic and wave physics
    ├── widgets.js           # Desktop widgets
    ├── prefs.js             # Adwaita preferences (TopBar / Dock / Widgets)
    ├── pointerTracker.js    # Cursor edge proximity tracker
    ├── qr_helper.py         # Wi-Fi QR helper
    ├── assets/              # Arch logo and symbolic SVG icons
    ├── schemas/             # GSettings schema (org.gnome.shell.extensions.ohshell)
    ├── stylesheet.css       # Combined styling
    └── metadata.json        # Extension metadata (OhShell@demonc)
```

---

## 👤 Author

- **demonc**
- Repository: [Fedora-Customization](https://github.com/MrDemonc/Fedora-Customization) (branch `arch`)

## 📄 License

GPL-3.0 (GNU General Public License v3.0).
