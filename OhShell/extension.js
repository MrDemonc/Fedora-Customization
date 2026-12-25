/*
   OhShell Extension
   Unified GNOME Shell 45+ (ESM) extension combining:
   - TopBar (system menu, clock/notification center, tray, media, spotlight, status indicators)
   - Dock (macOS-style wave magnification dock)
*/

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import OhShellTopBar from './topBar.js';
import OhShellDock from './dock.js';
import OhShellWidgets from './widgets.js';

export default class OhShellExtension extends Extension {
    enable() {
        this._topBar = new OhShellTopBar(this);
        this._topBar.enable();

        this._dock = new OhShellDock(this);
        this._dock.enable();

        this._widgets = new OhShellWidgets(this);
        this._widgets.enable();
    }

    disable() {
        if (this._widgets) {
            this._widgets.disable();
            this._widgets = null;
        }
        if (this._dock) {
            this._dock.disable();
            this._dock = null;
        }
        if (this._topBar) {
            this._topBar.disable();
            this._topBar = null;
        }
    }
}
