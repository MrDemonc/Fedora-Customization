# OhShell 🌊

Unified GNOME Shell extension combining the macOS-inspired **TopBar** and **Dock** into a single extension (`OhShell@demonc`), with shared settings and one preferences window containing two pages: **TopBar** and **Dock**.

## Preferences

```bash
gnome-extensions prefs OhShell@demonc
```

## Contents

- `extension.js` — unified entry point that enables TopBar and Dock.
- `topBar.js` — top bar logic (system menu, notification center/clock, tray + Caffeine, media, spotlight, hardware indicators).
- `dock.js` — dock logic (wave magnification, running apps, window previews, trash, volumes, user avatar).
- `prefs.js` — GTK4/Libadwaita preferences with separate **TopBar** and **Dock** pages.
- `schemas/org.gnome.shell.extensions.ohshell.gschema.xml` — unified settings schema.
- `assets/` — icons used by the TopBar.
- `stylesheet.css` — combined TopBar and Dock styles.
