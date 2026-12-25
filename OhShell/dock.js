/* Mac Wave Dock Extension
   GNOME Shell 45+ (ESM)
   macOS-style compact dock with wave magnification, minimize/maximize to dock,
   trash bin with system icon theme, native DND app reordering,
   drag-and-drop from App Grid to Dock, fullscreen auto-hide, and custom styling.
*/

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import { PointerTracker } from './pointerTracker.js';

// Window preview popover (horizontal thumbnails shown when clicking a
// running app that owns more than one window).
const PREVIEW_THUMB_MAX_WIDTH = 176;
const PREVIEW_THUMB_MAX_HEIGHT = 110;
const PREVIEW_THUMB_MIN_WIDTH = 92;
const PREVIEW_ITEM_GAP = 8;
const PREVIEW_POPUP_MARGIN = 10;

function getSystemUserAvatarPath() {
    const candidates = [];
    try {
        const home = GLib.get_home_dir();
        candidates.push(GLib.build_filenamev([home, '.face']));
        candidates.push(GLib.build_filenamev([home, '.face.icon']));
    } catch (e) {
        // ignore
    }
    try {
        candidates.push(GLib.build_filenamev([
            '/var/lib/AccountsService/icons',
            GLib.get_user_name(),
        ]));
    } catch (e) {
        // ignore
    }

    for (const filePath of candidates) {
        try {
            if (GLib.file_test(filePath, GLib.FileTest.EXISTS))
                return filePath;
        } catch (e) {
            // ignore
        }
    }

    // Ask AccountsService for the configured IconFile path
    try {
        const bus = Gio.DBus.system;
        const userReply = bus.call_sync(
            'org.freedesktop.Accounts',
            '/org/freedesktop/Accounts',
            'org.freedesktop.Accounts',
            'FindUserByName',
            new GLib.Variant('(s)', [GLib.get_user_name()]),
            new GLib.VariantType('(o)'),
            Gio.DBusCallFlags.NONE,
            500,
            null
        );
        const [userPath] = userReply.deepUnpack();
        const propReply = bus.call_sync(
            'org.freedesktop.Accounts',
            userPath,
            'org.freedesktop.DBus.Properties',
            'Get',
            new GLib.Variant('(ss)', ['org.freedesktop.Accounts.User', 'IconFile']),
            new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE,
            500,
            null
        );
        const [rawValue] = propReply.deepUnpack();
        let iconPath = rawValue;
        if (rawValue && typeof rawValue.unpack === 'function')
            iconPath = rawValue.unpack();
        if (typeof iconPath === 'string' && iconPath &&
            GLib.file_test(iconPath, GLib.FileTest.EXISTS)) {
            return iconPath;
        }
    } catch (e) {
        // AccountsService not available
    }

    return null;
}

function getAppIcon(app, size = 40) {
    if (app && typeof app.create_icon_texture === 'function') {
        try {
            const texture = app.create_icon_texture(size);
            if (texture)
                return texture;
        } catch (e) {
            // ignore
        }
    }

    try {
        const icon = (typeof app.get_icon === 'function') ? app.get_icon() : null;
        if (icon) {
            return new St.Icon({
                gicon: icon,
                icon_size: size,
            });
        }
    } catch (e) {
        // Fallback
    }

    // Advanced fallback: try finding desktop app info from windows or WM_CLASS
    try {
        const wins = app?.get_windows?.() || [];
        for (const w of wins) {
            const wmClass = w.get_wm_class?.();
            if (wmClass) {
                const searchResults = Gio.DesktopAppInfo.search(wmClass);
                if (searchResults && searchResults.length > 0 && searchResults[0].length > 0) {
                    const foundApp = Shell.AppSystem.get_default().lookup_app(searchResults[0][0]);
                    if (foundApp) {
                        const icon = foundApp.get_icon();
                        if (icon) {
                            return new St.Icon({
                                gicon: icon,
                                icon_size: size,
                            });
                        }
                    }
                }
            }
        }
    } catch (e) {}

    return new St.Icon({
        icon_name: 'application-x-executable',
        icon_size: size,
    });
}

function getAppFromSource(source) {
    if (!source)
        return null;
    if (source.app)
        return source.app;
    if (source._app)
        return source._app;
    if (typeof source.getApp === 'function')
        return source.getApp();
    if (source.id)
        return Shell.AppSystem.get_default().lookup_app(source.id);
    return null;
}

// Normalize desktop IDs coming from RPM, Flatpak, Snap or window-backed apps.
// Examples: "firefox.desktop" -> "firefox",
//           "firefox_firefox.desktop" (Snap) -> "firefox",
//           "org.mozilla.firefox.desktop" -> "org.mozilla.firefox".
function normalizeAppId(id) {
    if (!id)
        return '';

    let value = String(id).toLowerCase().trim();
    value = value.replace(/\.desktop$/, '');
    // Snap desktop IDs use the "<app>_<instance>" pattern.
    value = value.replace(/^([a-z0-9][a-z0-9-]*)_[a-z0-9][a-z0-9._-]*$/, '$1');
    return value;
}

function getAppIdentifiers(app) {
    // Strong identifiers come from the app/desktop entry itself.
    // Window identifiers are kept separate because many apps (Electron,
    // Java, Wine...) share generic WM_CLASS values.
    const strongIds = new Set();
    const windowIds = new Set();
    const names = new Set();

    const addId = (target, value) => {
        if (!value)
            return;
        const raw = String(value).toLowerCase().trim();
        if (!raw)
            return;
        target.add(raw);
        target.add(raw.replace(/\.desktop$/, ''));
        const normalized = normalizeAppId(raw);
        if (normalized)
            target.add(normalized);
    };

    if (!app)
        return { strongIds, windowIds, ids: strongIds, names };

    addId(strongIds, typeof app.get_id === 'function' ? app.get_id() : null);

    const appInfo = app.app_info || (typeof app.get_app_info === 'function' ? app.get_app_info() : null);
    addId(strongIds, appInfo?.get_id?.());
    addId(strongIds, appInfo?.get_startup_wm_class?.());

    try {
        const filename = appInfo?.get_filename?.();
        if (filename)
            addId(strongIds, GLib.path_get_basename(filename));
    } catch (e) {
        // ignore
    }

    const name = typeof app.get_name === 'function' ? app.get_name() : null;
    if (name)
        names.add(name.toLowerCase().trim());

    try {
        for (const win of app.get_windows?.() || []) {
            addId(windowIds, win.get_wm_class?.());
            addId(windowIds, win.get_wm_class_instance?.());
            addId(windowIds, win.get_sandboxed_app_id?.());
            addId(windowIds, win.get_gtk_application_id?.());
        }
    } catch (e) {
        // ignore
    }

    const ids = new Set([...strongIds, ...windowIds]);
    return { strongIds, windowIds, ids, names };
}

function idLooksRelated(a, b) {
    if (!a || !b || a.length < 3 || b.length < 3)
        return false;
    if (a === b)
        return true;
    // Only accept a prefix when it ends on an ID separator, so that
    // "org.gnome.Nautilus" does not match "org.gnome.NautilusPreviewer".
    return a.startsWith(`${b}-`) || b.startsWith(`${a}-`) ||
           a.startsWith(`${b}.`) || b.startsWith(`${a}.`) ||
           a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

function appsReferToSameApp(appA, appB) {
    if (!appA || !appB)
        return false;
    if (appA === appB)
        return true;

    const a = getAppIdentifiers(appA);
    const b = getAppIdentifiers(appB);

    const setsMatch = (setA, setB) => {
        for (const id of setA) {
            for (const otherId of setB) {
                if (idLooksRelated(id, otherId))
                    return true;
            }
        }
        return false;
    };

    // Compare desktop-entry IDs against each other, and against the window
    // classes owned by the other app (the usual Snap/Flatpak mismatch case).
    if (setsMatch(a.strongIds, b.strongIds) ||
        setsMatch(a.strongIds, b.windowIds) ||
        setsMatch(a.windowIds, b.strongIds))
        return true;

    // Different Shell.App instances can still own the same windows
    // (Flatpak/Snap wrappers or window-backed apps).
    try {
        const winsA = appA.get_windows?.() || [];
        const winsB = appB.get_windows?.() || [];
        if (winsA.length > 0 && winsB.length > 0) {
            const windowsB = new Set(winsB);
            if (winsA.some(win => windowsB.has(win)))
                return true;
        }

        const tracker = Shell.WindowTracker.get_default();
        for (const win of winsA) {
            if (tracker.get_app_for_window(win) === appB)
                return true;
        }
        for (const win of winsB) {
            if (tracker.get_app_for_window(win) === appA)
                return true;
        }
    } catch (e) {
        // ignore
    }

    // Last-resort name-based fallback for apps whose desktop IDs differ
    // between packagings (e.g. "Firefox" vs "Firefox Web Browser").
    for (const name of a.names) {
        if (name.length < 4)
            continue;
        for (const otherName of b.names) {
            if (otherName.length < 4)
                continue;
            if (name === otherName || name.includes(otherName) || otherName.includes(name))
                return true;
        }
    }

    return false;
}

function getWindowsForApp(app, item) {
    if (!app)
        return [];

    let windows = [];
    try {
        windows = app.get_windows() || [];
    } catch (e) {}

    if (windows.length > 0)
        return windows;

    const appSystem = Shell.AppSystem.get_default();

    // Advanced fallback for Snap, Flatpak, and mismatched WM_CLASS
    // (e.g. Spotify, Discord, Brave, Firefox ESR, etc.)
    // If the pinned Shell.App and the running Shell.App are represented by
    // different IDs, find the running app that really owns those windows.
    try {
        for (const runningApp of appSystem.get_running()) {
            if (runningApp === app)
                continue;
            if (!appsReferToSameApp(app, runningApp))
                continue;
            const runningWindows = runningApp.get_windows() || [];
            if (runningWindows.length > 0)
                return runningWindows;
        }
    } catch (e) {}

    // Direct inspection of all open windows on display
    try {
        const { ids } = getAppIdentifiers(app);
        const allWins = global.display.get_tab_list(0, null);
        const matched = allWins.filter(win => {
            if (!win || win.is_override_redirect?.())
                return false;

            const candidates = [
                win.get_wm_class?.(),
                win.get_wm_class_instance?.(),
                win.get_sandboxed_app_id?.(),
                win.get_gtk_application_id?.(),
            ];

            for (const candidate of candidates) {
                if (!candidate)
                    continue;
                const raw = String(candidate).toLowerCase().trim();
                if (!raw)
                    continue;
                if (ids.has(raw) || ids.has(normalizeAppId(raw)))
                    return true;
                for (const id of ids) {
                    if (idLooksRelated(id, raw) || idLooksRelated(id, normalizeAppId(raw)))
                        return true;
                }
            }
            return false;
        });
        if (matched.length > 0)
            return matched;
    } catch (e) {}

    return [];
}

// Windows of an app ordered like GNOME's window switcher: most recently
// used first, then any remaining (e.g. minimized or on other workspaces).
function getWindowsInOrder(app, item) {
    const windows = getWindowsForApp(app, item);
    if (windows.length <= 1)
        return windows;

    const ordered = [];
    try {
        const tabList = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null) || [];
        for (const win of tabList) {
            if (windows.includes(win) && !ordered.includes(win))
                ordered.push(win);
        }
    } catch (e) {
        // ignore
    }

    for (const win of windows) {
        if (!ordered.includes(win))
            ordered.push(win);
    }

    return ordered;
}

function updateWindowGeometryForApp(app, item) {
    if (!app || !item)
        return;

    const windows = getWindowsForApp(app, item);
    if (windows.length === 0)
        return;

    try {
        const [itemX, itemY] = item.get_transformed_position();
        const [itemW, itemH] = item.get_transformed_size();

        const rect = new Mtk.Rectangle();
        rect.x = Math.round(itemX);
        rect.y = Math.round(itemY);
        rect.width = Math.round(itemW);
        rect.height = Math.round(itemH);

        for (const win of windows) {
            try {
                win.set_icon_geometry(rect);
            } catch (e) {
                // ignore
            }
        }
    } catch (err) {
        // ignore
    }
}

function handleAppClick(app, item) {
    if (!app)
        return;

    const windows = getWindowsInOrder(app, item);
    if (windows.length === 0) {
        // App is not running: launch it
        app.activate();
        return;
    }

    // Ensure Mutter knows the exact dock icon coordinates for minimize/restore animations
    updateWindowGeometryForApp(app, item);

    const focusWindow = global.display.get_focus_window();
    const isAppFocused = windows.some(w => w === focusWindow);

    if (isAppFocused) {
        // App is focused: minimize directly towards the dock icon!
        focusWindow.minimize();
    } else {
        // App is not focused: bring the most recently used visible window
        // to front (falling back to the most recent minimized one).
        let targetWin = windows.find(w => !w.minimized) || windows[0];
        if (targetWin.minimized) {
            targetWin.unminimize();
        }
        Main.activateWindow(targetWin);
    }
}

export default class OhShellDock {
    constructor(extension) {
        this._extension = extension;
        this.path = extension.path;
        this._settings = extension.getSettings();
    }

    openPreferences() {
        this._extension.openPreferences();
    }

    enable() {
        try {
            this.enableUnredirect = global.compositor.enable_unredirect;
            global.compositor.disable_unredirect();
        } catch (e) {
            console.warn('[MacWaveDock] Could not disable unredirect:', e);
        }

        this._items = [];
        this._contextMenu = null;
        this._blurEffect = null;

        // Auto-hide in fullscreen & maximized windows state (Zen / PointerTracker)
        this._isDockHidden = false;
        this._userForced = false;
        this._waitingForEdgeHit = false;
        this._edgeTracker = null;
        this._dockTracker = null;
        this._hideDebounceId = 0;
        this._checkDebounceId = 0;
        this._rebuildTimeoutId = 0;
        this._lastDockStructure = '';
        this._bounceUntil = 0;
        this._tooltipItem = null;
        this._tooltipSize = null;
        this._focusWin = null;

        // Horizontal window preview popover
        this._windowPreview = null;
        this._windowPreviewRow = null;
        this._windowPreviewItem = null;
        this._windowPreviewApp = null;
        this._windowPreviewWindows = [];
        this._windowPreviewStageId = 0;
        this._windowPreviewAppChangedId = 0;
        // Windows the user asked to close from the strip. Their preview is
        // removed immediately instead of waiting for the window manager.
        this._windowPreviewClosing = new WeakSet();

        // Menu manager to handle click-outside closing
        this._menuManager = new PopupMenu.PopupMenuManager(this);

        // Volume Monitor for mounted drives / removable media
        this._volumeMonitor = Gio.VolumeMonitor.get();
        this._volumeMonitor.connectObject(
            'mount-added', () => this._scheduleDockRebuild(),
            'mount-removed', () => this._scheduleDockRebuild(),
            'mount-changed', () => this._scheduleDockRebuild(),
            'volume-added', () => this._scheduleDockRebuild(),
            'volume-removed', () => this._scheduleDockRebuild(),
            'drive-connected', () => this._scheduleDockRebuild(),
            'drive-disconnected', () => this._scheduleDockRebuild(),
            this
        );

        // Base settings
        this._iconSize = this._settings.get_int('icon-size') || 40;
        this._maxScale = this._settings.get_double('magnification-scale') || 1.45;
        this._waveRadius = this._settings.get_int('wave-radius') || 130;

        // The floating dock box
        this._dockBox = new St.BoxLayout({
            name: 'mac-wave-dock-box',
            style_class: 'wave-dock-box',
            reactive: true,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: false,
        });

        // Set DND delegate so the dock receives dropped apps from App Grid & dock reorders
        this._dockBox._delegate = this;

        // macOS Floating Tooltip
        this._tooltip = new St.Label({
            style_class: 'wave-dock-tooltip',
            visible: false,
            opacity: 0,
        });

        // Add dock and tooltip directly to Chrome
        Main.layoutManager.addTopChrome(this._dockBox, {
            affectsStruts: false,
            trackFullscreen: true,
        });

        Main.layoutManager.addTopChrome(this._tooltip, {
            affectsStruts: false,
            trackFullscreen: true,
        });

        // Dock leave resets wave magnification and hides tooltip
        this._dockBox.connect('leave-event', () => {
            if (!this._dockBox)
                return Clutter.EVENT_PROPAGATE;
            this._resetWaveEffect();
            this._hideTooltip();
            return Clutter.EVENT_PROPAGATE;
        });

        // Replace native overview dash
        if (this._settings.get_boolean('hide-overview-dash')) {
            Main.overview.dash.visible = false;
        }

        // Overview visibility listener
        Main.overview.connectObject(
            'showing', () => {
                this._closeWindowPreview();
                if (this._settings.get_boolean('hide-overview-dash'))
                    Main.overview.dash.visible = false;
                this._scheduleCheck();
            },
            'hiding', () => {
                this._scheduleCheck();
            },
            this
        );

        // Dock background right-click (open settings)
        this._dockBox.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 3 && event.get_source() === this._dockBox) {
                this._showDockSettingsMenu(this._dockBox);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        // Fluid wave animation on hover
        this._dockBox.connect('motion-event', (actor, event) => {
            const [stageX] = event.get_coords();
            this._applyWaveEffect(stageX);
            return Clutter.EVENT_PROPAGATE;
        });

        // Dynamic recentering when width changes (e.g. app launched or closed)
        this._dockBox.connect('notify::width', () => this._updatePosition());

        // Monitor & layout updates
        Main.layoutManager.connectObject(
            'monitors-changed', () => {
                this._updatePosition();
                this._scheduleCheck();
            },
            this
        );

        // Favorites changed
        AppFavorites.getAppFavorites().connectObject(
            'changed', () => this._scheduleDockRebuild(),
            this
        );

        // Running applications changed
        Shell.AppSystem.get_default().connectObject(
            'app-state-changed', () => this._scheduleDockRebuild(),
            this
        );

        // Window state, focus & fullscreen changes
        global.display.connectObject(
            'in-fullscreen-changed', () => this._scheduleCheck(),
            'notify::focus-window', () => {
                this._updateRunningDots();
                this._updateAllWindowGeometries();
                this._trackFocusWindow();
                this._updateWindowPreviewFocus();
            },
            'window-created', () => {
                this._syncWindowPreview();
                this._scheduleCheck();
            },
            'restacked', () => this._scheduleCheck(),
            this
        );

        global.window_manager.connectObject(
            'size-changed', () => this._scheduleCheck(),
            'minimize', () => {
                this._syncWindowPreview();
                this._scheduleCheck();
            },
            'unminimize', () => {
                this._syncWindowPreview();
                this._scheduleCheck();
            },
            'destroy', () => {
                this._syncWindowPreview();
                this._scheduleCheck();
            },
            'map', () => this._scheduleCheck(),
            this
        );

        global.workspace_manager.connectObject(
            'active-workspace-changed', () => {
                this._syncWindowPreview();
                this._scheduleCheck();
            },
            this
        );

        // Listen to system color-scheme changes for auto dark/light theme
        this._interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._interfaceSettings.connectObject(
            'changed::color-scheme', () => this._buildDock(),
            this
        );
        try {
            St.Settings.get().connectObject(
                'notify::color-scheme', () => this._buildDock(),
                this
            );
        } catch (e) {
            // ignore
        }

        // Settings changes
        this._settings.connectObject(
            'changed::icon-size', () => {
                this._iconSize = this._settings.get_int('icon-size') || 40;
                this._buildDock();
            },
            'changed::magnification-scale', () => {
                this._maxScale = this._settings.get_double('magnification-scale') || 1.45;
            },
            'changed::wave-radius', () => {
                this._waveRadius = this._settings.get_int('wave-radius') || 130;
            },
            'changed::show-trash', () => {
                this._buildDock();
            },
            'changed::show-running', () => {
                this._buildDock();
            },
            'changed::show-apps-drawer', () => {
                this._buildDock();
            },
            'changed::show-user-avatar', () => {
                this._buildDock();
            },
            'changed::show-mounts', () => {
                this._buildDock();
            },
            'changed::dock-bottom-margin', () => {
                this._updatePosition();
            },
            'changed::dock-padding', () => {
                this._updateDockTheme();
            },
            'changed::dock-border-radius', () => {
                this._updateDockTheme();
            },
            'changed::dock-color', () => {
                this._buildDock();
            },
            'changed::dock-custom-color', () => {
                this._buildDock();
            },
            'changed::dock-opacity', () => {
                this._updateDockTheme();
            },
            'changed::dock-border-opacity', () => {
                this._updateDockTheme();
            },
            'changed::dock-blur', () => {
                this._applyBlur();
            },
            'changed::dock-blur-radius', () => {
                this._applyBlur();
            },
            'changed::hide-overview-dash', () => {
                const hideDash = this._settings.get_boolean('hide-overview-dash');
                Main.overview.dash.visible = !hideDash;
            },
            'changed::autohide-in-fullscreen', () => {
                this._scheduleCheck();
            },
            this
        );

        this._applyBlur();
        this._buildDock();
        this._trackFocusWindow();
    }

    // --- FULLSCREEN & MAXIMIZED AUTO-HIDE LOGIC (Zen / PointerTracker) ---
    _scheduleCheck() {
        if (this._checkDebounceId) {
            GLib.source_remove(this._checkDebounceId);
        }
        this._checkDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            this._checkDebounceId = 0;
            this._checkAutoHide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _trackFocusWindow() {
        if (this._focusWin) {
            this._focusWin.disconnectObject(this);
            this._focusWin = null;
        }

        const win = global.display.focus_window;
        if (!win || win.is_skip_taskbar()) {
            this._scheduleCheck();
            return;
        }

        this._focusWin = win;
        this._focusWin.connectObject(
            'position-changed', () => this._scheduleCheck(),
            'size-changed', () => this._scheduleCheck(),
            'unmanaged', () => {
                this._focusWin = null;
                this._scheduleCheck();
            },
            this
        );

        this._scheduleCheck();
    }

    _isWindowMaximizedOrFullscreen(win, monitor) {
        if (!win || win.get_monitor() !== monitor.index)
            return false;
        if (win.is_hidden() || win.minimized)
            return false;
        if (win.is_skip_taskbar())
            return false;

        // Fullscreen
        if (win.fullscreen || (typeof win.is_fullscreen === 'function' && win.is_fullscreen()))
            return true;

        // Maximized (both horizontally & vertically, or vertically tiled)
        if ((typeof win.is_maximized === 'function' && win.is_maximized()) ||
            win.maximized_vertically ||
            (win.maximized_horizontally && win.maximized_vertically)) {
            return true;
        }

        // Overlapping dock resting area
        const frameRect = win.get_frame_rect();
        if (frameRect && this._dockBox) {
            const bottomMargin = this._settings?.get_int('dock-bottom-margin') ?? 8;
            const dockH = this._dockBox.height || 64;
            const dockW = this._dockBox.width || 300;
            const dockX = this._dockBox.x;
            const dockY = monitor.y + monitor.height - dockH - bottomMargin;

            const overlaps = !(
                frameRect.x + frameRect.width <= dockX ||
                frameRect.x >= dockX + dockW ||
                frameRect.y + frameRect.height <= dockY ||
                frameRect.y >= dockY + dockH + bottomMargin
            );

            if (overlaps)
                return true;
        }

        return false;
    }

    _shouldAutoHide() {
        if (!this._settings || !this._settings.get_boolean('autohide-in-fullscreen'))
            return false;

        if (Main.overview.visible)
            return false;

        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return false;

        // 1. Primary monitor in fullscreen mode
        if (typeof monitor.inFullscreen === 'boolean' && monitor.inFullscreen)
            return true;

        if (typeof global.display.get_monitor_in_fullscreen === 'function') {
            if (global.display.get_monitor_in_fullscreen(monitor.index))
                return true;
        }

        // 2. Focused window on primary monitor
        const focusWin = global.display.focus_window;
        if (focusWin && this._isWindowMaximizedOrFullscreen(focusWin, monitor))
            return true;

        // 3. Any visible window on current active workspace on primary monitor
        const workspace = global.workspace_manager.get_active_workspace();
        if (workspace) {
            const windows = workspace.list_windows();
            for (const win of windows) {
                if (this._isWindowMaximizedOrFullscreen(win, monitor))
                    return true;
            }
        }

        return false;
    }

    _checkAutoHide() {
        if (!this._dockBox || !this._settings)
            return;

        const autohide = this._settings.get_boolean('autohide-in-fullscreen');
        if (!autohide || Main.overview.visible) {
            this._userForced = false;
            this._stopPointerWatch();
            this._teardownEdgeTracker();
            this._showDockAnimated();
            return;
        }

        if (this._shouldAutoHide()) {
            if (this._userForced)
                return;
            this._hideDockAnimated();
            this._setupEdgeTracker();
        } else {
            this._userForced = false;
            this._stopPointerWatch();
            this._showDockAnimated();
            this._teardownEdgeTracker();
        }
    }

    _setupEdgeTracker() {
        if (this._edgeTracker)
            return;

        this._edgeTracker = new PointerTracker(60, (x, y) => {
            const monitor = Main.layoutManager.primaryMonitor;
            if (!monitor)
                return;

            const distFromBottom = (monitor.y + monitor.height) - y;
            // Within 2px of the bottom edge -> reveal dock
            if (distFromBottom <= 2 && !this._waitingForEdgeHit) {
                this._waitingForEdgeHit = true;
                this._onEdgeHit();

                if (this._edgeDebounceId) {
                    GLib.source_remove(this._edgeDebounceId);
                }
                this._edgeDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                    this._edgeDebounceId = 0;
                    this._waitingForEdgeHit = false;
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
    }

    _teardownEdgeTracker() {
        if (this._edgeTracker) {
            this._edgeTracker.destroy();
            this._edgeTracker = null;
        }
        if (this._edgeDebounceId) {
            GLib.source_remove(this._edgeDebounceId);
            this._edgeDebounceId = 0;
        }
        this._waitingForEdgeHit = false;
    }

    _onEdgeHit() {
        this._teardownEdgeTracker();
        this._userForced = true;
        this._showDockAnimated();
        this._startPointerWatch();
    }

    _startPointerWatch() {
        if (this._dockTracker)
            return;

        this._dockTracker = new PointerTracker(60, (x, y) => {
            this._onPointerMove(x, y);
        });
    }

    _stopPointerWatch() {
        if (this._dockTracker) {
            this._dockTracker.destroy();
            this._dockTracker = null;
        }
        this._clearHideDebounce();
    }

    _onPointerMove(x, y) {
        if (this._isDockHidden) {
            this._stopPointerWatch();
            return;
        }

        if (this._isAnyMenuOpen()) {
            this._clearHideDebounce();
            return;
        }

        if (this._isMouseInDockArea(x, y)) {
            this._clearHideDebounce();
        } else {
            this._startHideDebounce();
        }
    }

    _startHideDebounce() {
        if (this._hideDebounceId)
            return;

        this._hideDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._hideDebounceId = 0;

            if (this._isMouseInDockArea() || this._isAnyMenuOpen()) {
                return GLib.SOURCE_REMOVE;
            }

            this._userForced = false;
            this._hideDockAnimated();
            this._stopPointerWatch();
            this._setupEdgeTracker();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearHideDebounce() {
        if (this._hideDebounceId) {
            GLib.source_remove(this._hideDebounceId);
            this._hideDebounceId = 0;
        }
    }

    _isMouseInDockArea(optX, optY) {
        const [curX, curY] = (optX !== undefined && optY !== undefined)
            ? [optX, optY]
            : global.get_pointer();

        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._dockBox)
            return false;

        const bottomMargin = this._settings?.get_int('dock-bottom-margin') ?? 8;
        const dockX = this._dockBox.x || (monitor.x + Math.round((monitor.width - this._dockBox.width) / 2));
        const dockY = this._dockBox.y || (monitor.y + monitor.height - this._dockBox.height - bottomMargin);
        const dockW = this._dockBox.width || 300;
        const dockH = this._dockBox.height || 64;

        const MARGIN_X = 30;
        const MARGIN_TOP = 25;

        return (
            curX >= (dockX - MARGIN_X) &&
            curX <= (dockX + dockW + MARGIN_X) &&
            curY >= (dockY - MARGIN_TOP) &&
            curY <= (monitor.y + monitor.height)
        );
    }

    _isAnyMenuOpen() {
        return Boolean(
            (this._contextMenu && this._contextMenu.isOpen) ||
            this._windowPreview
        );
    }

    _clearItemsHover() {
        if (global.stage.key_focus && this._dockBox && this._dockBox.contains(global.stage.key_focus)) {
            global.stage.key_focus = null;
        }
        if (this._items) {
            for (const item of this._items) {
                try {
                    item.hover = false;
                } catch (e) {
                    // ignore
                }
            }
        }
        if (this._dockBox) {
            try {
                this._dockBox.hover = false;
            } catch (e) {
                // ignore
            }
        }
    }

    _hideDockAnimated() {
        if (!this._dockBox || this._isDockHidden)
            return;

        this._isDockHidden = true;
        this._hideTooltip();
        this._resetWaveEffect();
        this._clearItemsHover();

        const bottomMargin = this._settings?.get_int('dock-bottom-margin') ?? 8;
        const hideOffset = (this._dockBox.height || 64) + bottomMargin + 25;

        this._dockBox.remove_all_transitions();
        this._dockBox.ease({
            translation_y: hideOffset,
            opacity: 0,
            duration: 250,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
        });
    }

    _showDockAnimated() {
        if (!this._dockBox)
            return;

        this._clearHideDebounce();
        this._isDockHidden = false;

        this._dockBox.remove_all_transitions();
        this._dockBox.ease({
            translation_y: 0,
            opacity: 255,
            duration: 220,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    // --- DND DROP TARGET INTERFACE ---
    handleDragOver(source, _actor, _x, _y, _time) {
        const app = getAppFromSource(source);
        if (!app || app.is_window_backed())
            return DND.DragMotionResult.NO_DROP;

        const id = app.get_id();
        if (!id)
            return DND.DragMotionResult.NO_DROP;

        const favManager = AppFavorites.getAppFavorites();
        return favManager.isFavorite(id)
            ? DND.DragMotionResult.MOVE_DROP
            : DND.DragMotionResult.COPY_DROP;
    }

    acceptDrop(source, _actor, x, _y, _time) {
        const app = getAppFromSource(source);
        if (!app || app.is_window_backed())
            return false;

        const id = app.get_id();
        if (!id)
            return false;

        const favManager = AppFavorites.getAppFavorites();
        const favorites = favManager.getFavorites();
        const isFav = favManager.isFavorite(id);

        // Calculate drop slot index among favorite apps
        let targetPos = favorites.length;
        const pinnedItems = this._items.filter(it => it._isPinned && it._app);
        for (let i = 0; i < pinnedItems.length; i++) {
            const item = pinnedItems[i];
            const [itemX] = item.get_transformed_position();
            const [dockX] = this._dockBox.get_transformed_position();
            const relCenterX = (itemX - dockX) + item.width / 2;
            if (x < relCenterX) {
                targetPos = i;
                break;
            }
        }

        const laters = global.compositor.get_laters();
        laters.add(Meta.LaterType.BEFORE_REDRAW, () => {
            if (isFav) {
                favManager.moveFavoriteToPos(id, targetPos);
            } else {
                favManager.addFavoriteAtPos(id, targetPos);
            }
            return GLib.SOURCE_REMOVE;
        });

        return true;
    }

    _applyBlur() {
        if (!this._dockBox)
            return;

        // Shell.BlurEffect with Shell.BlurMode.BACKGROUND causes dirty-rect scissor clipping
        // and box glitches in Mutter Wayland compositing. We safely remove it.
        if (this._blurEffect) {
            try {
                this._dockBox.remove_effect_by_name('dock-blur');
            } catch (e) {
                // ignore
            }
            this._blurEffect = null;
        }

        this._updateDockTheme();
    }

    _isSystemDark() {
        if (this._interfaceSettings) {
            const scheme = this._interfaceSettings.get_string('color-scheme');
            if (scheme === 'prefer-dark')
                return true;
            if (scheme === 'default' || scheme === 'prefer-light')
                return false;
        }
        try {
            const stSettings = St.Settings.get();
            if (stSettings && stSettings.colorScheme !== undefined)
                return stSettings.colorScheme === St.SystemColorScheme.PREFER_DARK;
        } catch (e) {
            // fallback
        }
        return false;
    }

    _getEffectiveColorMode() {
        const configured = this._settings ? (this._settings.get_string('dock-color') || 'auto') : 'auto';
        if (configured === 'auto') {
            return this._isSystemDark() ? 'dark' : 'light';
        }
        return configured;
    }

    _isLightMode() {
        const mode = this._getEffectiveColorMode();
        if (mode === 'light')
            return true;
        if (mode === 'dark' || mode === 'black')
            return false;
        if (mode === 'custom') {
            const customHex = this._settings?.get_string('dock-custom-color') || '#18181c';
            const clean = customHex.replace('#', '');
            if (clean.length === 6) {
                const r = parseInt(clean.substring(0, 2), 16) || 24;
                const g = parseInt(clean.substring(2, 4), 16) || 24;
                const b = parseInt(clean.substring(4, 6), 16) || 28;
                return (r * 0.299 + g * 0.587 + b * 0.114) > 160;
            }
        }
        return false;
    }

    _updateDockTheme() {
        if (!this._dockBox)
            return;

        const padding = this._settings.get_int('dock-padding') ?? 6;
        const borderRadius = this._settings.get_int('dock-border-radius') ?? 20;
        const opacity = (this._settings.get_int('dock-opacity') ?? 78) / 100;
        const borderOpacity = (this._settings.get_int('dock-border-opacity') ?? 20) / 100;
        const colorType = this._getEffectiveColorMode();

        let r = 24, g = 24, b = 28;
        let borderR = 255, borderG = 255, borderB = 255;

        if (colorType === 'light') {
            r = 242; g = 242; b = 247;
            borderR = 0; borderG = 0; borderB = 0;
        } else if (colorType === 'black') {
            r = 0; g = 0; b = 0;
        } else if (colorType === 'custom') {
            const customHex = this._settings.get_string('dock-custom-color') || '#18181c';
            const clean = customHex.replace('#', '');
            if (clean.length === 6) {
                r = parseInt(clean.substring(0, 2), 16) || 24;
                g = parseInt(clean.substring(2, 4), 16) || 24;
                b = parseInt(clean.substring(4, 6), 16) || 28;
            }
            if ((r * 0.299 + g * 0.587 + b * 0.114) > 160) {
                borderR = 0; borderG = 0; borderB = 0;
            }
        }

        const bgStr = `rgba(${r}, ${g}, ${b}, ${opacity.toFixed(2)})`;
        const borderStr = `rgba(${borderR}, ${borderG}, ${borderB}, ${borderOpacity.toFixed(2)})`;
        const hPadding = Math.round(padding * 1.8);

        // Clean CSS styling with no broken square box-shadow
        this._dockBox.set_style(`background-color: ${bgStr}; border: 1px solid ${borderStr}; border-radius: ${borderRadius}px; padding: ${padding}px ${hPadding}px;`);
        this._updateSeparators();
        this._updateRunningDots();
        this._updatePosition();
    }

    _updateSeparators() {
        if (!this._dockBox)
            return;
        const isLight = this._isLightMode();
        for (const child of this._dockBox.get_children()) {
            if (child._isSeparator) {
                child.style_class = isLight ? 'wave-dock-separator-light' : 'wave-dock-separator';
            }
        }
    }

    _updatePosition() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._dockBox)
            return;

        const bottomMargin = this._settings?.get_int('dock-bottom-margin') ?? 8;
        const [, natW] = this._dockBox.get_preferred_width(-1);
        const [, natH] = this._dockBox.get_preferred_height(natW);

        // Center horizontally and place at bottom
        const x = monitor.x + Math.round((monitor.width - natW) / 2);
        const y = monitor.y + monitor.height - natH - bottomMargin;

        this._dockBox.set_position(x, y);

        this._updateAllWindowGeometries();
    }

    _updateAllWindowGeometries() {
        for (const item of this._items) {
            if (item._app)
                updateWindowGeometryForApp(item._app, item);
        }
    }

    _createSeparator(isLightMode) {
        const sep = new St.Widget({
            style_class: isLightMode ? 'wave-dock-separator-light' : 'wave-dock-separator',
            y_align: Clutter.ActorAlign.CENTER,
        });
        sep._isSeparator = true;
        return sep;
    }

    _scheduleDockRebuild() {
        if (this._rebuildTimeoutId)
            return;

        this._rebuildTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
            this._rebuildTimeoutId = 0;
            this._rebuildDockIfNeeded();
            return GLib.SOURCE_REMOVE;
        });
    }

    _rebuildDockIfNeeded() {
        if (!this._dockBox)
            return;

        // If an icon bounce is still running, wait for it to finish before
        // rebuilding the dock so the animation is not cut short.
        const now = GLib.get_monotonic_time() / 1000;
        if (this._bounceUntil && now < this._bounceUntil) {
            const delay = Math.max(16, Math.ceil(this._bounceUntil - now));
            this._rebuildTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                this._rebuildTimeoutId = 0;
                this._rebuildDockIfNeeded();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }

        // Only rebuild when the visible dock structure actually changed.
        // App launches or focus changes should not destroy/recreate icons.
        if (this._computeDockStructure() === this._lastDockStructure) {
            this._updateRunningDots();
            this._updateSeparators();
            this._updateTrashIcon();
            this._updatePosition();
            return;
        }

        this._buildDock();
    }

    _getUnpinnedRunningApps(favoriteApps = null) {
        const favoritesManager = AppFavorites.getAppFavorites();
        const favApps = favoriteApps || favoritesManager.getFavorites();
        const appSystem = Shell.AppSystem.get_default();

        const doesAppMatchAnyFavorite = app => {
            if (!app)
                return false;

            const id = app.get_id?.();
            if (id && favoritesManager.isFavorite(id))
                return true;

            return favApps.some(favorite => appsReferToSameApp(app, favorite));
        };

        const seenRunningApps = [];
        return appSystem.get_running().filter(app => {
            const appInfo = app.app_info || (typeof app.get_app_info === 'function' ? app.get_app_info() : null);
            const hasWins = (app.get_windows?.()?.length || 0) > 0;
            if (!appInfo && !hasWins)
                return false;

            // Never add a second icon for an app that is already pinned.
            if (doesAppMatchAnyFavorite(app))
                return false;
            if (!appInfo || !appInfo.should_show())
                return false;

            // And never add the same running app twice (different wrappers).
            if (seenRunningApps.some(other => appsReferToSameApp(app, other)))
                return false;

            seenRunningApps.push(app);
            return true;
        });
    }

    _getDisplayedMounts() {
        if (!this._volumeMonitor)
            return [];

        return this._volumeMonitor.get_mounts().filter(m => {
            if (m.is_shadowed())
                return false;
            const drive = m.get_drive() || m.get_volume()?.get_drive();
            const canUnmount = m.can_unmount() || m.can_eject();
            const isRemovable = drive ? (drive.is_removable() || drive.is_media_removable()) : canUnmount;
            return canUnmount || isRemovable;
        });
    }

    _computeDockStructure() {
        const favoritesManager = AppFavorites.getAppFavorites();
        const favoriteApps = favoritesManager.getFavorites();
        const idOf = actor => actor?.get_id?.() ?? actor?.get_name?.() ?? '';
        const mounts = this._settings.get_boolean('show-mounts')
            ? this._getDisplayedMounts()
            : [];

        return JSON.stringify({
            avatar: this._settings.get_boolean('show-user-avatar'),
            drawer: this._settings.get_boolean('show-apps-drawer'),
            favorites: favoriteApps.map(idOf),
            running: this._settings.get_boolean('show-running')
                ? this._getUnpinnedRunningApps(favoriteApps).map(idOf)
                : [],
            mounts: mounts.map(m => `${m.get_name()}|${m.get_root()?.get_uri?.() ?? ''}`),
            trash: this._settings.get_boolean('show-trash'),
        });
    }

    _buildDock() {
        if (!this._dockBox)
            return;

        // The current items are about to be recreated; any popover anchored
        // to them must be dismissed first.
        this._closeWindowPreview();

        if (this._rebuildTimeoutId) {
            GLib.source_remove(this._rebuildTimeoutId);
            this._rebuildTimeoutId = 0;
        }

        const oldItems = this._items;
        this._items = [];

        for (const item of oldItems) {
            try {
                item.remove_all_transitions?.();
            } catch (e) {
                // ignore
            }
        }

        this._dockBox.destroy_all_children();

        const favoritesManager = AppFavorites.getAppFavorites();
        const favoriteApps = favoritesManager.getFavorites();
        const baseIconSize = this._iconSize;
        const isLightMode = this._isLightMode();

        // 0. User Avatar (left of the Applications launcher)
        if (this._settings.get_boolean('show-user-avatar')) {
            const userAvatarItem = this._createUserAvatarItem(baseIconSize);
            this._dockBox.add_child(userAvatarItem);
            this._items.push(userAvatarItem);
        }

        // 1. Applications Drawer / Grid launcher (if enabled, placed at start)
        if (this._settings.get_boolean('show-apps-drawer')) {
            const drawerItem = this._createAppDrawerItem(baseIconSize);
            this._dockBox.add_child(drawerItem);
            this._items.push(drawerItem);
        }

        // 2. Pinned Favorites
        for (const app of favoriteApps) {
            const item = this._createAppItem(app, baseIconSize, true);
            this._dockBox.add_child(item);
            this._items.push(item);
        }

        // 3. Running Apps not in favorites (if enabled)
        if (this._settings.get_boolean('show-running')) {
            const unpinnedRunning = this._getUnpinnedRunningApps(favoriteApps);

            if (unpinnedRunning.length > 0 && (favoriteApps.length > 0 || this._items.length > 0)) {
                this._dockBox.add_child(this._createSeparator(isLightMode));
            }

            for (const app of unpinnedRunning) {
                const item = this._createAppItem(app, baseIconSize, false);
                this._dockBox.add_child(item);
                this._items.push(item);
            }
        }

        // 4. Mounted Volumes & Removable Media (if enabled)
        if (this._settings.get_boolean('show-mounts') && this._volumeMonitor) {
            const mounts = this._getDisplayedMounts();

            if (mounts.length > 0) {
                this._dockBox.add_child(this._createSeparator(isLightMode));
                for (const mount of mounts) {
                    const mountItem = this._createMountItem(mount, baseIconSize);
                    this._dockBox.add_child(mountItem);
                    this._items.push(mountItem);
                }
            }
        }

        // 5. Trash Bin (if enabled, with system icon theme)
        if (this._settings.get_boolean('show-trash')) {
            this._dockBox.add_child(this._createSeparator(isLightMode));

            const trashItem = this._createTrashItem(baseIconSize);
            this._dockBox.add_child(trashItem);
            this._items.push(trashItem);
        }

        this._lastDockStructure = this._computeDockStructure();
        this._updateRunningDots();
        this._updateDockTheme();

        // Let children allocate, then position accurately so elements never overflow
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._updatePosition();
            return GLib.SOURCE_REMOVE;
        });
    }

    _toggleAppDrawer() {
        if (Main.overview.visible) {
            if (Main.overview.dash?.showAppsButton?.checked) {
                Main.overview.hide();
            } else if (Main.overview.dash?.showAppsButton) {
                Main.overview.dash.showAppsButton.checked = true;
            } else {
                Main.overview.show(2);
            }
        } else {
            // 2 is ControlsState.APP_GRID in GNOME Shell, showing the applications grid directly
            Main.overview.show(2);
            if (Main.overview.dash?.showAppsButton) {
                Main.overview.dash.showAppsButton.checked = true;
            }
        }
    }

    _createUserAvatarItem(size) {
        const item = new St.Button({
            style_class: 'wave-dock-item',
            reactive: true,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: false,
        });

        item._isUserAvatar = true;
        item._tooltipText = _('Cuenta de usuario');
        item.set_pivot_point(0.5, 1.0);

        const itemBox = new St.BoxLayout({
            style_class: 'wave-dock-item-box',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            clip_to_allocation: false,
        });

        const avatarSize = Math.max(18, size - 4);
        const avatarPath = getSystemUserAvatarPath();
        let avatarActor = null;

        if (avatarPath) {
            try {
                const uri = Gio.File.new_for_path(avatarPath).get_uri();
                avatarActor = new St.Widget({
                    style_class: 'wave-dock-user-avatar',
                    x_align: Clutter.ActorAlign.CENTER,
                    style: `width: ${avatarSize}px; height: ${avatarSize}px; background-image: url("${uri}");`,
                });
            } catch (e) {
                avatarActor = null;
            }
        }

        if (!avatarActor) {
            const avatarBin = new St.Bin({
                style_class: 'wave-dock-user-avatar wave-dock-user-avatar-fallback',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style: `width: ${avatarSize}px; height: ${avatarSize}px;`,
            });
            const fallbackIcon = new St.Icon({
                icon_name: 'avatar-default-symbolic',
                icon_size: Math.round(avatarSize * 0.55),
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            avatarBin.set_child(fallbackIcon);
            avatarActor = avatarBin;
        }

        itemBox.add_child(avatarActor);

        const dummyDot = new St.Widget({
            style_class: 'wave-dock-dot-inactive',
            x_align: Clutter.ActorAlign.CENTER,
        });
        itemBox.add_child(dummyDot);

        item.set_child(itemBox);

        item.connect('clicked', () => {
            this._bounceItem(item);
            if (Main.overview.visible)
                Main.overview.hide();
            GLib.spawn_command_line_async('gnome-control-center');
        });

        item.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 3) {
                this._showDockSettingsMenu(item);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return item;
    }

    _createAppDrawerItem(size) {
        const item = new St.Button({
            style_class: 'wave-dock-item',
            reactive: true,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: false,
        });

        item._isAppDrawer = true;
        item._tooltipText = _('Aplicaciones');
        item.set_pivot_point(0.5, 1.0);

        const itemBox = new St.BoxLayout({
            style_class: 'wave-dock-item-box',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            clip_to_allocation: false,
        });

        const iconActor = new St.Icon({
            icon_name: 'view-app-grid-symbolic',
            icon_size: size,
        });
        itemBox.add_child(iconActor);

        const dummyDot = new St.Widget({
            style_class: 'wave-dock-dot-inactive',
            x_align: Clutter.ActorAlign.CENTER,
        });
        itemBox.add_child(dummyDot);

        item.set_child(itemBox);

        item.connect('clicked', () => {
            this._bounceItem(item);
            this._toggleAppDrawer();
        });

        item.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 3) {
                this._showDockSettingsMenu(item);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return item;
    }

    _createMountItem(mount, size) {
        const item = new St.Button({
            style_class: 'wave-dock-item',
            reactive: true,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: false,
        });

        item._mount = mount;
        item._tooltipText = mount.get_name();
        item.set_pivot_point(0.5, 1.0);

        const itemBox = new St.BoxLayout({
            style_class: 'wave-dock-item-box',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            clip_to_allocation: false,
        });

        const gicon = mount.get_icon() || mount.get_symbolic_icon();
        const iconActor = new St.Icon({
            gicon: gicon,
            icon_size: size,
        });
        itemBox.add_child(iconActor);

        const dummyDot = new St.Widget({
            style_class: 'wave-dock-dot-inactive',
            x_align: Clutter.ActorAlign.CENTER,
        });
        itemBox.add_child(dummyDot);

        item.set_child(itemBox);

        item.connect('clicked', () => {
            this._bounceItem(item);
            if (Main.overview.visible)
                Main.overview.hide();
            Gio.AppInfo.launch_default_for_uri(mount.get_root().get_uri(), global.create_app_launch_context(0, -1));
        });

        item.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 3) {
                this._showMountContextMenu(item, mount);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return item;
    }

    _showMountContextMenu(item, mount) {
        if (this._contextMenu) {
            this._contextMenu.close();
            this._contextMenu.destroy();
            this._contextMenu = null;
        }

        const menu = new PopupMenu.PopupMenu(item, 0.5, St.Side.TOP);
        this._contextMenu = menu;
        this._menuManager.addMenu(menu);
        Main.uiGroup.add_child(menu.actor);

        const header = new PopupMenu.PopupMenuItem(mount.get_name(), { reactive: false });
        menu.addMenuItem(header);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const openItem = new PopupMenu.PopupMenuItem(_('Abrir'));
        openItem.connect('activate', () => {
            Gio.AppInfo.launch_default_for_uri(mount.get_root().get_uri(), global.create_app_launch_context(0, -1));
        });
        menu.addMenuItem(openItem);

        const canEject = mount.can_eject();
        const unmountItem = new PopupMenu.PopupMenuItem(canEject ? _('Expulsar') : _('Desmontar'));
        unmountItem.connect('activate', () => {
            if (canEject) {
                mount.eject_with_operation(Gio.MountUnmountFlags.NONE, null, null, (m, res) => {
                    try {
                        m.eject_with_operation_finish(res);
                    } catch (e) {
                        // ignore
                    }
                });
            } else {
                mount.unmount_with_operation(Gio.MountUnmountFlags.NONE, null, null, (m, res) => {
                    try {
                        m.unmount_with_operation_finish(res);
                    } catch (e) {
                        // ignore
                    }
                });
            }
        });
        menu.addMenuItem(unmountItem);

        // Quick dock preferences access
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const prefsItem = new PopupMenu.PopupMenuItem(_('Configuración'));
        prefsItem.connect('activate', () => this._openPreferencesWindow());
        menu.addMenuItem(prefsItem);

        menu.connect('destroy', () => {
            if (this._contextMenu === menu)
                this._contextMenu = null;
            if (this._dockTracker) {
                if (!this._isMouseInDockArea()) {
                    this._startHideDebounce();
                }
            } else {
                this._scheduleCheck();
            }
        });

        menu.open();
    }

    _showDockSettingsMenu(sourceActor) {
        if (this._contextMenu) {
            this._contextMenu.close();
            this._contextMenu.destroy();
            this._contextMenu = null;
        }

        const menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.TOP);
        this._contextMenu = menu;
        this._menuManager.addMenu(menu);
        Main.uiGroup.add_child(menu.actor);

        const prefsItem = new PopupMenu.PopupMenuItem(_('Configuración'));
        prefsItem.connect('activate', () => this._openPreferencesWindow());
        menu.addMenuItem(prefsItem);

        menu.connect('destroy', () => {
            if (this._contextMenu === menu)
                this._contextMenu = null;
            if (this._dockTracker) {
                if (!this._isMouseInDockArea()) {
                    this._startHideDebounce();
                }
            } else {
                this._scheduleCheck();
            }
        });

        menu.open();
    }

    _openPreferencesWindow() {
        try {
            this.openPreferences();
        } catch (e) {
            GLib.spawn_command_line_async('gnome-extensions prefs OhShell@demonc');
        }
    }

    _createAppItem(app, size, isPinned) {
        const item = new St.Button({
            style_class: 'wave-dock-item',
            reactive: true,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: false,
        });

        item._app = app;
        item._isPinned = isPinned;
        item._suppressClick = false;
        item.set_pivot_point(0.5, 1.0);

        const itemBox = new St.BoxLayout({
            style_class: 'wave-dock-item-box',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            clip_to_allocation: false,
        });

        const iconActor = getAppIcon(app, size);
        itemBox.add_child(iconActor);

        // Running dot indicator
        const dot = new St.Widget({
            style_class: 'wave-dock-dot-inactive',
            x_align: Clutter.ActorAlign.CENTER,
        });
        item._dot = dot;
        itemBox.add_child(dot);

        item.set_child(itemBox);

        // DND Source delegate so GNOME Shell knows what app is being dragged
        item._delegate = {
            app: app,
            getDragActor: () => getAppIcon(app, size),
            getDragActorSource: () => item,
        };

        // Pinned apps can be dragged natively to reorder on the dock
        if (isPinned) {
            item._draggable = DND.makeDraggable(item, {
                restoreOnSuccess: false,
            });
        }

        // 100% Reliable click using native St.Button 'clicked' signal
        item.connect('clicked', () => {
            // An Alt+click was already handled on button-press; ignore the
            // synthetic 'clicked' that follows the release.
            if (item._suppressClick) {
                item._suppressClick = false;
                return;
            }

            this._bounceItem(item);

            if (Main.overview.visible)
                Main.overview.hide();

            // Clicking the same icon again closes its preview popover.
            if (this._windowPreview && this._windowPreviewItem === item) {
                this._closeWindowPreview();
                return;
            }

            // Multi-window apps open a horizontal preview picker instead of
            // immediately focusing a window.
            if (getWindowsForApp(app, item).length > 1) {
                this._showWindowPreview(item, app);
                return;
            }

            handleAppClick(app, item);
        });

        // Right-click, middle-click and Alt+left-click handling
        item.connect('button-press-event', (actor, event) => {
            const btn = event.get_button();
            if (btn === 3) {
                this._showContextMenu(item, app, false);
                return Clutter.EVENT_STOP;
            }

            const state = event.get_state();
            const altPressed = (state & Clutter.ModifierType.MOD1_MASK) !== 0;

            // Alt+left-click opens the same visual picker as a normal click,
            // for users used to the old shortcut.
            if (btn === 1 && altPressed) {
                item._suppressClick = true;
                this._bounceItem(item);
                const windows = getWindowsForApp(app, item);
                if (windows.length > 0)
                    this._toggleWindowPreview(item, app);
                else
                    handleAppClick(app, item);
                return Clutter.EVENT_STOP;
            }

            if (btn === 2) {
                const windows = getWindowsForApp(app, item);
                if (windows.length === 0)
                    app.activate();
                else
                    app.open_new_window(-1);
                return Clutter.EVENT_STOP;
            }

            // A normal left click must not inherit a stale suppression flag.
            if (btn === 1)
                item._suppressClick = false;

            return Clutter.EVENT_PROPAGATE;
        });

        return item;
    }

    _createTrashItem(size) {
        const item = new St.Button({
            style_class: 'wave-dock-item',
            reactive: true,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: false,
        });

        item._isTrash = true;
        item._tooltipText = _('Papelera');
        item.set_pivot_point(0.5, 1.0);

        const itemBox = new St.BoxLayout({
            style_class: 'wave-dock-item-box',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            clip_to_allocation: false,
        });

        // Use system theme full-color icons
        const hasItems = this._checkTrashHasItems();
        const gicon = Gio.ThemedIcon.new_with_default_fallbacks(hasItems ? 'user-trash-full' : 'user-trash');
        const trashIcon = new St.Icon({
            gicon: gicon,
            icon_size: size,
        });
        this._trashIcon = trashIcon;
        itemBox.add_child(trashIcon);

        // Invisible spacing dot to match app heights
        const dummyDot = new St.Widget({
            style_class: 'wave-dock-dot-inactive',
            x_align: Clutter.ActorAlign.CENTER,
        });
        itemBox.add_child(dummyDot);

        item.set_child(itemBox);
        this._updateTrashIcon();

        item.connect('clicked', () => {
            this._bounceItem(item);
            if (Main.overview.visible)
                Main.overview.hide();
            Gio.AppInfo.launch_default_for_uri('trash:///', global.create_app_launch_context(0, -1));
        });

        item.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 3) {
                this._showContextMenu(item, null, true);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return item;
    }

    _checkTrashHasItems() {
        try {
            const trashFile = Gio.File.new_for_uri('trash:///');
            const enumerator = trashFile.enumerate_children(
                'standard::name',
                Gio.FileQueryInfoFlags.NONE,
                null
            );
            const hasItems = enumerator.next_file(null) !== null;
            enumerator.close(null);
            return hasItems;
        } catch (e) {
            return false;
        }
    }

    _updateTrashIcon() {
        if (!this._trashIcon)
            return;

        const hasItems = this._checkTrashHasItems();
        const iconName = hasItems ? 'user-trash-full' : 'user-trash';
        this._trashIcon.gicon = Gio.ThemedIcon.new_with_default_fallbacks(iconName);
    }

    _updateRunningDots() {
        const focusWindow = global.display.get_focus_window();
        const isLightMode = this._isLightMode();

        for (const item of this._items) {
            if (!item._dot || !item._app)
                continue;

            const windows = getWindowsForApp(item._app, item);
            if (windows.length > 0) {
                const isFocused = windows.some(w => w === focusWindow);
                if (isLightMode) {
                    item._dot.style_class = isFocused ? 'wave-dock-dot-light-active' : 'wave-dock-dot-light';
                } else {
                    item._dot.style_class = isFocused ? 'wave-dock-dot-active' : 'wave-dock-dot';
                }
            } else {
                item._dot.style_class = 'wave-dock-dot-inactive';
            }
        }
    }

    _applyWaveEffect(stageX) {
        if (DND.dragInProgress)
            return;

        const waveRadius = this._waveRadius;
        const maxScale = this._maxScale;

        let closestItem = null;
        let minDistance = Infinity;

        // Perform instant property updates without tween lag during active mousemove
        for (const item of this._items) {
            try {
                if (!item || !item.get_parent())
                    continue;

                const [itemStageX] = item.get_transformed_position();
                const itemWidth = item.width;
                const itemCenterX = itemStageX + itemWidth / 2;
                const dist = Math.abs(stageX - itemCenterX);

                if (dist < minDistance) {
                    minDistance = dist;
                    closestItem = item;
                }

                let targetScale = 1.0;
                let push = 0;

                if (dist < waveRadius) {
                    const norm = dist / waveRadius;
                    const factor = Math.cos(norm * (Math.PI / 2));
                    targetScale = 1.0 + (maxScale - 1.0) * (factor * factor);

                    // Push adjacent icons sideways so they part gracefully like waves
                    const dir = (itemCenterX < stageX) ? -1 : 1;
                    const pushFactor = Math.sin(norm * Math.PI);
                    push = dir * pushFactor * 10 * (maxScale - 1.0);
                }

                item.scale_x = targetScale;
                item.scale_y = targetScale;
                item.translation_x = push;
            } catch (e) {
                // Ignore disposed actors during rebuild
            }
        }

        // Show macOS tooltip for directly hovered item
        if (closestItem && minDistance < 32) {
            this._showTooltip(closestItem);
        } else {
            this._hideTooltip();
        }
    }

    _bounceItem(item) {
        if (!item || DND.dragInProgress)
            return;

        try {
            if (!item.get_parent())
                return;

            item.remove_all_transitions();
            this._bounceUntil = GLib.get_monotonic_time() / 1000 + 730;
            const bounceHeight = Math.max(10, Math.round((this._iconSize || 40) * 0.45));
            const fallMode = Clutter.AnimationMode.EASE_OUT_BOUNCE ??
                Clutter.AnimationMode.EASE_OUT_QUAD;

            item.translation_y = 0;
            item.ease({
                translation_y: -bounceHeight,
                duration: 160,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    try {
                        if (!item || !item.get_parent())
                            return;
                        item.ease({
                            translation_y: 0,
                            duration: 520,
                            mode: fallMode,
                        });
                    } catch (e) {
                        // Ignore disposed actors
                    }
                },
            });
        } catch (e) {
            // Ignore disposed actors
        }
    }

    _resetWaveEffect() {
        this._hideTooltip();

        // Single smooth ease back when leaving the dock
        const items = this._items ? [...this._items] : [];
        for (const item of items) {
            try {
                if (!item)
                    continue;

                item.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    translation_x: 0,
                    duration: 160,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            } catch (e) {
                // Ignore disposed actors
            }
        }
    }

    _showTooltip(item) {
        const name = item._app ? item._app.get_name() : (item._tooltipText || '');
        if (!name || !this._tooltip)
            return;

        if (this._tooltipItem !== item) {
            this._tooltipItem = item;
            this._tooltip.set_text(name);

            const [, tooltipWidth] = this._tooltip.get_preferred_width(-1);
            const [, tooltipHeight] = this._tooltip.get_preferred_height(tooltipWidth);
            this._tooltipSize = { width: tooltipWidth, height: tooltipHeight };
        }

        if (!this._tooltipSize)
            return;

        this._tooltip.opacity = 255;
        this._tooltip.visible = true;

        const [itemX, itemY] = item.get_transformed_position();
        const currentScale = item.scale_x || 1.0;
        const itemWidth = item.width * currentScale;

        const targetX = Math.round(itemX + itemWidth / 2 - this._tooltipSize.width / 2);
        const targetY = Math.round(itemY - this._tooltipSize.height - 14);

        this._tooltip.set_position(targetX, targetY);
    }

    _hideTooltip() {
        if (this._tooltip && (this._tooltip.visible || this._tooltip.opacity !== 0)) {
            this._tooltip.opacity = 0;
            this._tooltip.visible = false;
        }
        this._tooltipItem = null;
    }

    _showContextMenu(item, app, isTrash) {
        this._closeWindowPreview();

        if (this._contextMenu) {
            this._contextMenu.close();
            this._contextMenu.destroy();
            this._contextMenu = null;
        }

        const menu = new PopupMenu.PopupMenu(item, 0.5, St.Side.TOP);
        this._contextMenu = menu;
        this._menuManager.addMenu(menu);
        Main.uiGroup.add_child(menu.actor);

        if (isTrash) {
            const header = new PopupMenu.PopupMenuItem(_('Papelera'), { reactive: false });
            menu.addMenuItem(header);
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            const openItem = new PopupMenu.PopupMenuItem(_('Abrir Papelera'));
            openItem.connect('activate', () => {
                Gio.AppInfo.launch_default_for_uri('trash:///', global.create_app_launch_context(0, -1));
            });
            menu.addMenuItem(openItem);

            const emptyItem = new PopupMenu.PopupMenuItem(_('Vaciar Papelera'));
            emptyItem.connect('activate', () => {
                GLib.spawn_command_line_async('gio trash --empty');
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                    this._updateTrashIcon();
                    return GLib.SOURCE_REMOVE;
                });
            });
            menu.addMenuItem(emptyItem);
        } else {
            const appId = app.get_id();
            const favorites = AppFavorites.getAppFavorites();
            const isFav = favorites.isFavorite(appId);
            const windows = getWindowsForApp(app, item);

            // Header: App name
            const header = new PopupMenu.PopupMenuItem(app.get_name(), { reactive: false });
            menu.addMenuItem(header);
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            // Open new window
            if (windows.length > 0) {
                const newWinItem = new PopupMenu.PopupMenuItem(_('Nueva ventana'));
                newWinItem.connect('activate', () => {
                    app.open_new_window(-1);
                });
                menu.addMenuItem(newWinItem);
            }

            // Pin / Unpin option
            if (isFav) {
                const unpinItem = new PopupMenu.PopupMenuItem(_('Desfijar del Dock'));
                unpinItem.connect('activate', () => {
                    favorites.removeFavorite(appId);
                });
                menu.addMenuItem(unpinItem);
            } else {
                const pinItem = new PopupMenu.PopupMenuItem(_('Mantener en el Dock'));
                pinItem.connect('activate', () => {
                    favorites.addFavorite(appId);
                });
                menu.addMenuItem(pinItem);
            }

            // Quit application
            if (windows.length > 0) {
                menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                const quitItem = new PopupMenu.PopupMenuItem(_('Cerrar todas las ventanas'));
                quitItem.connect('activate', () => {
                    app.request_quit();
                });
                menu.addMenuItem(quitItem);
            }
        }

        // Quick dock preferences access in every context menu
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const prefsItem = new PopupMenu.PopupMenuItem(_('Configuración'));
        prefsItem.connect('activate', () => this._openPreferencesWindow());
        menu.addMenuItem(prefsItem);

        menu.connect('destroy', () => {
            if (this._contextMenu === menu)
                this._contextMenu = null;
            if (this._dockTracker) {
                if (!this._isMouseInDockArea()) {
                    this._startHideDebounce();
                }
            } else {
                this._scheduleCheck();
            }
        });

        menu.open();
    }

    // --- HORIZONTAL WINDOW PREVIEW PICKER ---

    _toggleWindowPreview(item, app) {
        if (this._windowPreview && this._windowPreviewItem === item) {
            this._closeWindowPreview();
            return;
        }
        this._showWindowPreview(item, app);
    }

    _showWindowPreview(item, app) {
        this._closeWindowPreview();

        if (this._contextMenu) {
            this._contextMenu.close();
            this._contextMenu.destroy();
            this._contextMenu = null;
        }

        const windows = getWindowsInOrder(app, item)
            .filter(win => !this._windowPreviewClosing.has(win));
        if (windows.length === 0)
            return;

        // Very old or modified Shell builds may not expose the preview
        // actors; fall back to the classic text menu in that case.
        if (!Shell.WindowPreview || !Shell.WindowPreviewLayout) {
            this._showWindowListMenu(item, app);
            return;
        }

        this._windowPreviewItem = item;
        this._windowPreviewApp = app;

        // The Shell.App window list is the authoritative source. Listening
        // to it keeps the strip in sync when a window closes, opens or is
        // moved between workspaces.
        try {
            this._windowPreviewAppChangedId = app.connect(
                'windows-changed',
                () => this._syncWindowPreview()
            );
        } catch (e) {
            this._windowPreviewAppChangedId = 0;
        }

        const popup = new St.BoxLayout({
            style_class: 'wave-dock-window-preview',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            track_hover: true,
        });
        if (this._isLightMode())
            popup.add_style_class_name('wave-dock-window-preview-light');

        this._windowPreview = popup;
        this._windowPreviewRow = new St.BoxLayout({
            style_class: 'wave-dock-window-preview-row',
            orientation: Clutter.Orientation.HORIZONTAL,
            reactive: true,
        });
        popup.add_child(this._windowPreviewRow);

        this._buildWindowPreviewItems(windows);

        Main.uiGroup.add_child(popup);

        this._positionWindowPreview();

        popup.opacity = 0;
        popup.ease({
            opacity: 255,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });

        this._windowPreviewStageId = global.stage.connect(
            'captured-event',
            (actor, event) => this._onWindowPreviewCapturedEvent(event)
        );

        this._hideTooltip();
    }

    _buildWindowPreviewItems(windows) {
        if (!this._windowPreviewRow)
            return;

        this._windowPreviewRow.destroy_all_children();
        this._windowPreviewWindows = windows;

        const monitor = Main.layoutManager.findMonitorForActor(this._windowPreviewItem) ||
            Main.layoutManager.primaryMonitor;
        const availableWidth = Math.max(
            320,
            (monitor?.width || 1280) - 2 * (PREVIEW_POPUP_MARGIN + 12)
        );
        const count = Math.max(1, windows.length);

        // Approximate extra width per item (padding + borders + title).
        const itemExtra = 22;
        const gaps = (count - 1) * PREVIEW_ITEM_GAP;
        let thumbWidth = PREVIEW_THUMB_MAX_WIDTH;
        const estimatedWidth = count * (thumbWidth + itemExtra) + gaps;
        if (estimatedWidth > availableWidth) {
            thumbWidth = Math.floor((availableWidth - gaps) / count) - itemExtra;
            thumbWidth = Math.max(PREVIEW_THUMB_MIN_WIDTH, thumbWidth);
        }
        const thumbHeight = Math.round(
            thumbWidth * (PREVIEW_THUMB_MAX_HEIGHT / PREVIEW_THUMB_MAX_WIDTH)
        );

        for (const win of windows) {
            const previewItem = this._createWindowPreviewItem(win, thumbWidth, thumbHeight);
            if (previewItem)
                this._windowPreviewRow.add_child(previewItem);
        }

        this._updateWindowPreviewFocus();
    }

    _createWindowPreviewItem(win, thumbWidth, thumbHeight) {
        // The wrapper uses a BinLayout so the close button can float over
        // the top-right corner without being a child of the activation
        // button (that would make both buttons react to the same click).
        const item = new St.Widget({
            style_class: 'wave-dock-window-preview-item',
            reactive: true,
            track_hover: true,
        });
        item.layout_manager = new Clutter.BinLayout();
        item._window = win;

        const activateButton = new St.Button({
            style_class: 'wave-dock-window-preview-hit',
            reactive: true,
            can_focus: true,
            track_hover: true,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
        });
        item.add_child(activateButton);

        const box = new St.BoxLayout({
            style_class: 'wave-dock-window-preview-item-box',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
        });
        activateButton.set_child(box);

        const frame = new St.Widget({
            style_class: 'wave-dock-window-preview-thumb',
            width: thumbWidth,
            height: thumbHeight,
            clip_to_allocation: true,
            reactive: false,
        });
        frame.layout_manager = new Clutter.BinLayout();

        const preview = this._createWindowPreviewActor(win, thumbWidth, thumbHeight);
        if (preview) {
            frame.add_child(preview);
        } else {
            let fallback = null;
            try {
                fallback = getAppIcon(this._windowPreviewApp,
                    Math.min(48, Math.round(thumbHeight * 0.45)));
            } catch (e) {
                fallback = null;
            }
            if (fallback)
                frame.add_child(fallback);
        }
        box.add_child(frame);

        const titleRow = new St.BoxLayout({
            style_class: 'wave-dock-window-preview-title-row',
            orientation: Clutter.Orientation.HORIZONTAL,
            width: thumbWidth,
        });

        const rawTitle = String(
            win.get_title?.() || win.get_wm_class?.() || _('Ventana')
        ).replace(/\s+/g, ' ').trim() || _('Ventana');

        const label = new St.Label({
            style_class: 'wave-dock-window-preview-title',
            text: this._truncateTitle(rawTitle, 26),
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleRow.add_child(label);

        if (win.minimized) {
            const minimizedIcon = new St.Icon({
                style_class: 'wave-dock-window-preview-minimized',
                icon_name: 'window-minimize-symbolic',
                icon_size: 11,
                y_align: Clutter.ActorAlign.CENTER,
            });
            titleRow.add_child(minimizedIcon);
        }

        box.add_child(titleRow);

        activateButton.connect('clicked', () => this._activatePreviewWindow(win));

        // Floating "x" close button, drawn above the activation button.
        const closeButton = new St.Button({
            style_class: 'wave-dock-window-preview-close',
            reactive: true,
            can_focus: false,
            track_hover: true,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                icon_size: 12,
            }),
        });
        closeButton.translation_x = -7;
        closeButton.translation_y = 7;
        closeButton.connect('clicked', () => this._closePreviewWindow(win));
        item.add_child(closeButton);

        return item;
    }

    _closePreviewWindow(win) {
        if (!win)
            return;

        // Hide the preview immediately. Waiting for the window manager's
        // 'destroy' signal can leave a stale strip on screen while the
        // application takes its time to release the window.
        this._windowPreviewClosing.add(win);
        this._syncWindowPreview();

        try {
            win.delete(global.get_current_time());
        } catch (e) {
            // The window may have already been closed.
        }

        // If the application kept the window alive (e.g. it is asking for
        // confirmation), put its preview back once the close request settles.
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            if (!this._windowPreviewClosing.has(win))
                return GLib.SOURCE_REMOVE;

            let stillOpen = false;
            try {
                stillOpen = Boolean(win.get_compositor_private());
            } catch (e) {
                stillOpen = false;
            }

            this._windowPreviewClosing.delete(win);
            if (stillOpen)
                this._syncWindowPreview();

            return GLib.SOURCE_REMOVE;
        });
    }

    _createWindowPreviewActor(win, thumbWidth, thumbHeight) {
        let preview = null;
        let container = null;

        try {
            container = new Clutter.Actor();
            preview = new Shell.WindowPreview({
                reactive: false,
                can_focus: false,
                window_container: container,
            });
            container.layout_manager = new Shell.WindowPreviewLayout();
        } catch (e) {
            if (preview)
                preview.destroy();
            return null;
        }

        let clone = null;
        try {
            clone = container.layout_manager.add_window(win);
        } catch (e) {
            clone = null;
        }

        if (!clone) {
            preview.destroy();
            return null;
        }

        // The live window texture must not steal pointer events from the
        // preview button that wraps it.
        try {
            Shell.util_set_hidden_from_pick(clone, true);
        } catch (e) {
            // ignore
        }

        preview.add_child(container);

        const bbox = container.layout_manager.bounding_box;
        let naturalWidth = bbox ? bbox.get_width() : 0;
        let naturalHeight = bbox ? bbox.get_height() : 0;

        if (!naturalWidth || !naturalHeight) {
            try {
                const rect = win.get_frame_rect();
                naturalWidth = rect.width;
                naturalHeight = rect.height;
            } catch (e) {
                // ignore
            }
        }

        if (!naturalWidth || !naturalHeight) {
            preview.destroy();
            return null;
        }

        const scale = Math.min(thumbWidth / naturalWidth, thumbHeight / naturalHeight);
        preview.set_size(naturalWidth, naturalHeight);
        preview.set_pivot_point(0.5, 0.5);
        preview.set_scale(scale, scale);

        return preview;
    }

    _activatePreviewWindow(win) {
        try {
            if (win.minimized)
                win.unminimize();
            Main.activateWindow(win);
        } catch (e) {
            // The window may have been closed since the picker was opened.
        }
        this._closeWindowPreview();
    }

    _updateWindowPreviewFocus() {
        if (!this._windowPreviewRow)
            return;

        const focusWindow = global.display.get_focus_window();
        for (const child of this._windowPreviewRow.get_children()) {
            if (!child._window)
                continue;

            if (child._window === focusWindow)
                child.add_style_class_name('wave-dock-window-preview-item-active');
            else
                child.remove_style_class_name('wave-dock-window-preview-item-active');
        }
    }

    _syncWindowPreview() {
        if (!this._windowPreview || !this._windowPreviewApp || !this._windowPreviewItem)
            return;

        const windows = getWindowsInOrder(this._windowPreviewApp, this._windowPreviewItem)
            .filter(win => !this._windowPreviewClosing.has(win));
        if (windows.length === 0) {
            this._closeWindowPreview();
            return;
        }

        const changed = windows.length !== this._windowPreviewWindows.length ||
            windows.some((win, index) => win !== this._windowPreviewWindows[index]);

        if (changed) {
            this._buildWindowPreviewItems(windows);
            this._positionWindowPreview();
        } else {
            this._updateWindowPreviewFocus();
        }
    }

    _positionWindowPreview() {
        if (!this._windowPreview || !this._windowPreviewItem)
            return;

        let [, popupWidth] = this._windowPreview.get_preferred_width(-1);
        let [, popupHeight] = this._windowPreview.get_preferred_height(popupWidth);

        if (!popupWidth || !popupHeight) {
            popupWidth = this._windowPreview.width || 300;
            popupHeight = this._windowPreview.height || 200;
        }

        const [itemX, itemY] = this._windowPreviewItem.get_transformed_position();
        const [itemWidth, itemHeight] = this._windowPreviewItem.get_transformed_size();
        const monitor = Main.layoutManager.findMonitorForActor(this._windowPreviewItem) ||
            Main.layoutManager.primaryMonitor;

        let x = Math.round(itemX + itemWidth / 2 - popupWidth / 2);
        let y = Math.round(itemY - popupHeight - 12);

        if (monitor) {
            const minX = monitor.x + PREVIEW_POPUP_MARGIN;
            const maxX = Math.max(
                minX,
                monitor.x + monitor.width - popupWidth - PREVIEW_POPUP_MARGIN
            );
            x = Math.max(minX, Math.min(x, maxX));

            // If there is no room above the dock, open below it.
            if (y < monitor.y + PREVIEW_POPUP_MARGIN)
                y = Math.round(itemY + itemHeight + 12);
        }

        this._windowPreview.set_position(x, y);
    }

    _onWindowPreviewCapturedEvent(event) {
        const type = event.type();

        if (type === Clutter.EventType.KEY_PRESS) {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closeWindowPreview();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (type !== Clutter.EventType.BUTTON_PRESS)
            return Clutter.EVENT_PROPAGATE;

        const source = event.get_source();
        if (!source)
            return Clutter.EVENT_PROPAGATE;

        // Clicks inside the popover are handled by the preview buttons.
        if (this._windowPreview && this._windowPreview.contains(source))
            return Clutter.EVENT_PROPAGATE;

        // Let the owning dock icon toggle the popover closed by itself.
        if (this._windowPreviewItem &&
            (source === this._windowPreviewItem || this._windowPreviewItem.contains(source))) {
            return Clutter.EVENT_PROPAGATE;
        }

        this._closeWindowPreview();
        return Clutter.EVENT_PROPAGATE;
    }

    _closeWindowPreview() {
        if (this._windowPreviewStageId) {
            global.stage.disconnect(this._windowPreviewStageId);
            this._windowPreviewStageId = 0;
        }

        if (this._windowPreviewAppChangedId && this._windowPreviewApp) {
            try {
                this._windowPreviewApp.disconnect(this._windowPreviewAppChangedId);
            } catch (e) {
                // ignore
            }
        }
        this._windowPreviewAppChangedId = 0;

        if (this._windowPreview) {
            try {
                this._windowPreview.destroy();
            } catch (e) {
                // Already destroyed
            }
        }

        this._windowPreview = null;
        this._windowPreviewRow = null;
        this._windowPreviewItem = null;
        this._windowPreviewApp = null;
        this._windowPreviewWindows = [];

        // Resume the auto-hide logic, as the pointer is likely away from the
        // dock once the popover is dismissed.
        if (this._dockTracker) {
            if (!this._isMouseInDockArea())
                this._startHideDebounce();
        } else {
            this._scheduleCheck();
        }
    }

    _truncateTitle(title, maxLength) {
        const text = String(title || '').replace(/\s+/g, ' ').trim();
        if (text.length <= maxLength)
            return text;
        return `${text.slice(0, Math.max(1, maxLength - 1))}…`;
    }

    _showWindowListMenu(item, app) {
        this._closeWindowPreview();

        if (this._contextMenu) {
            this._contextMenu.close();
            this._contextMenu.destroy();
            this._contextMenu = null;
        }

        const windows = getWindowsInOrder(app, item)
            .filter(win => !this._windowPreviewClosing.has(win));
        if (windows.length === 0)
            return;

        const menu = new PopupMenu.PopupMenu(item, 0.5, St.Side.TOP);
        this._contextMenu = menu;
        this._menuManager.addMenu(menu);
        Main.uiGroup.add_child(menu.actor);

        const header = new PopupMenu.PopupMenuItem(app.get_name(), { reactive: false });
        menu.addMenuItem(header);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const focusWindow = global.display.get_focus_window();

        windows.forEach((win, index) => {
            let title = win.get_title?.() || win.get_wm_class?.() || _('Ventana');
            title = String(title).replace(/\s+/g, ' ').trim() || _('Ventana');
            if (title.length > 64)
                title = `${title.slice(0, 61)}…`;

            let label = `${index + 1}. ${title}`;
            if (win.minimized)
                label += `  ${_('(minimizada)')}`;

            const winItem = new PopupMenu.PopupMenuItem(label);
            if (win === focusWindow)
                winItem.setOrnament(PopupMenu.Ornament.DOT);

            winItem.connect('activate', () => {
                try {
                    if (win.minimized)
                        win.unminimize();
                    Main.activateWindow(win);
                } catch (e) {
                    // The window may have been closed since the menu opened
                }
            });

            menu.addMenuItem(winItem);
        });

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const newWinItem = new PopupMenu.PopupMenuItem(_('Nueva ventana'));
        newWinItem.connect('activate', () => app.open_new_window(-1));
        menu.addMenuItem(newWinItem);

        menu.connect('destroy', () => {
            if (this._contextMenu === menu)
                this._contextMenu = null;
            if (this._dockTracker) {
                if (!this._isMouseInDockArea())
                    this._startHideDebounce();
            } else {
                this._scheduleCheck();
            }
        });

        menu.open();
    }

    disable() {
        this._closeWindowPreview();

        if (this.enableUnredirect != null) {
            global.compositor.enable_unredirect = this.enableUnredirect;
            this.enableUnredirect = null;
        }

        this._teardownEdgeTracker();
        this._stopPointerWatch();

        if (this._checkDebounceId) {
            GLib.source_remove(this._checkDebounceId);
            this._checkDebounceId = 0;
        }

        if (this._rebuildTimeoutId) {
            GLib.source_remove(this._rebuildTimeoutId);
            this._rebuildTimeoutId = 0;
        }

        if (this._focusWin) {
            this._focusWin.disconnectObject(this);
            this._focusWin = null;
        }

        if (this._contextMenu) {
            this._contextMenu.close();
            this._contextMenu.destroy();
            this._contextMenu = null;
        }

        // Restore native GNOME overview dash
        Main.overview.dash.visible = true;

        // Disconnect all listeners
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        AppFavorites.getAppFavorites().disconnectObject(this);
        Shell.AppSystem.get_default().disconnectObject(this);
        global.window_manager.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        global.display.disconnectObject(this);

        if (this._dockBox) {
            this._dockBox.remove_all_transitions();
            this._dockBox.translation_y = 0;
            this._dockBox.opacity = 255;
            this._dockBox._delegate = null;
            Main.layoutManager.removeChrome(this._dockBox);
            this._dockBox.destroy();
            this._dockBox = null;
        }

        if (this._tooltip) {
            Main.layoutManager.removeChrome(this._tooltip);
            this._tooltip.destroy();
            this._tooltip = null;
        }

        this._items = [];

        if (this._volumeMonitor) {
            this._volumeMonitor.disconnectObject(this);
            this._volumeMonitor = null;
        }

        if (this._interfaceSettings) {
            this._interfaceSettings.disconnectObject(this);
            this._interfaceSettings = null;
        }

        try {
            St.Settings.get().disconnectObject(this);
        } catch (e) {
            // ignore
        }

        if (this._settings) {
            this._settings.disconnectObject(this);
            this._settings = null;
        }

        if (this._blurEffect) {
            this._blurEffect = null;
        }
    }
}
