# OhShell 🌊 (Fedora Linux + GNOME)

Unified GNOME Shell extension combining the macOS-inspired **TopBar**, **Dock**, and **Desktop Widgets** into a single extension (`OhShell@demonc`), with shared settings and one preferences window containing **TopBar**, **Dock**, and **Widgets** pages.

## Preferences

```bash
gnome-extensions prefs OhShell@demonc
```

## Contents

- `extension.js` — unified entry point that enables TopBar, Dock and Widgets.
- `topBar.js` — top bar logic (Fedora Linux system menu, notification center/clock, tray + Caffeine, media, spotlight, hardware indicators).
- `dock.js` — dock logic (wave magnification, running apps, window previews, trash, volumes, user avatar).
- `widgets.js` — desktop widgets (system monitor, calendar, weather, resizable image slideshow).
- `prefs.js` — GTK4/Libadwaita preferences with separate **TopBar**, **Dock**, and **Widgets** pages.
- `schemas/org.gnome.shell.extensions.ohshell.gschema.xml` — unified settings schema.
- `assets/` — Fedora Linux logo and icons used by the TopBar.
- `stylesheet.css` — combined TopBar, Dock and Widgets styles.
