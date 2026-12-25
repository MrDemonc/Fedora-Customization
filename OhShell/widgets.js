/*
   OhShell Desktop Widgets
   macOS-style desktop widgets rendered on the background layer:
   - System Monitor (CPU, GPU, RAM, Disk)
   - Calendar
   - Weather
   Widgets can be dragged with the mouse, snap/align to screen edges and to
   other widgets, and their positions are persisted in GSettings.
*/

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const WIDGET_WIDTH = 248;
const BAR_WIDTH = 220;
const WIDGET_MARGIN = 20;
const WIDGET_GAP = 12;
const SNAP_TOLERANCE = 10;
const SYSTEM_UPDATE_MS = 1500;
const CALENDAR_UPDATE_MS = 60000;
const WEATHER_UPDATE_MS = 900000;

const MONTHS_ES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const WEEKDAYS_ES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export default class OhShellWidgets {
    constructor(extension) {
        this._extension = extension;
        this.path = extension.path;
        this._settings = extension.getSettings();
    }

    enable() {
        this._destroyed = false;
        this._backgroundGroup = Main.layoutManager._backgroundGroup || null;
        this._layer = null;
        this._cards = new Map();
        this._positions = {};
        this._drag = null;
        this._dragCaptureId = 0;
        this._resize = null;
        this._resizeCaptureId = 0;
        this._startupTimerIds = [];

        this._systemCard = null;
        this._sysRows = null;
        this._calendarCard = null;
        this._calendarGrid = null;
        this._calendarTitle = null;
        this._calendarDateKey = '';
        this._weatherCard = null;
        this._weatherTempLabel = null;
        this._weatherDescLabel = null;
        this._weatherMetaLabel = null;
        this._weatherLocationLabel = null;
        this._weatherIcon = null;
        this._weatherCancellable = null;
        this._systemTimerId = 0;
        this._calendarTimerId = 0;
        this._weatherTimerId = 0;

        this._imageCard = null;
        this._imagePlaceholder = null;
        this._imageCounterLabel = null;
        this._imageHandles = [];
        this._images = [];
        this._imageIndex = 0;
        this._imageWidth = 248;
        this._imageHeight = 160;
        this._imageTimerId = 0;

        this._prevCpu = null;
        this._gpuMode = null;
        this._gpuPath = null;
        this._prevGpu = null;

        this._interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._interfaceSettings.connectObject(
            'changed::color-scheme', () => this._applyTheme(),
            this
        );

        try {
            St.Settings.get().connectObject(
                'notify::color-scheme', () => this._applyTheme(),
                this
            );
        } catch (e) {
            // ignore
        }

        Main.layoutManager.connectObject(
            'monitors-changed', () => this._positionWidgets(),
            this
        );

        this._settings.connectObject(
            'changed::widget-system-monitor', () => this._rebuildWidgets(),
            'changed::widget-calendar', () => this._rebuildWidgets(),
            'changed::widget-weather', () => this._rebuildWidgets(),
            'changed::widget-images', () => this._rebuildWidgets(),
            'changed::widget-transparency', () => this._applyTheme(),
            'changed::widget-image-paths', () => this._onImageSettingsChanged(),
            'changed::widget-image-interval', () => this._restartImageTimer(),
            'changed::widget-image-width', () => this._onImageSizeSettingChanged(),
            'changed::widget-image-height', () => this._onImageSizeSettingChanged(),
            'changed::bar-height', () => this._positionWidgets(),
            this
        );

        this._rebuildWidgets();
        this._startTimers();
        this._scheduleStartupReconcile();
    }

    disable() {
        this._destroyed = true;

        this._endDrag(false);
        this._endResize(false);
        if (this._dragCaptureId) {
            try { global.stage.disconnect(this._dragCaptureId); } catch (e) {}
            this._dragCaptureId = 0;
        }
        if (this._resizeCaptureId) {
            try { global.stage.disconnect(this._resizeCaptureId); } catch (e) {}
            this._resizeCaptureId = 0;
        }

        for (const timerId of this._startupTimerIds) {
            try { GLib.source_remove(timerId); } catch (e) {}
        }
        this._startupTimerIds = [];

        if (this._systemTimerId) {
            GLib.source_remove(this._systemTimerId);
            this._systemTimerId = 0;
        }
        if (this._calendarTimerId) {
            GLib.source_remove(this._calendarTimerId);
            this._calendarTimerId = 0;
        }
        if (this._weatherTimerId) {
            GLib.source_remove(this._weatherTimerId);
            this._weatherTimerId = 0;
        }
        if (this._imageTimerId) {
            GLib.source_remove(this._imageTimerId);
            this._imageTimerId = 0;
        }
        if (this._weatherCancellable) {
            try { this._weatherCancellable.cancel(); } catch (e) {}
            this._weatherCancellable = null;
        }

        for (const card of this._cards.values()) {
            try { card.destroy(); } catch (e) {}
        }
        this._cards.clear();
        if (this._layer) {
            try { this._layer.destroy(); } catch (e) {}
            this._layer = null;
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
        Main.layoutManager.disconnectObject(this);

        this._systemCard = null;
        this._sysRows = null;
        this._calendarCard = null;
        this._calendarGrid = null;
        this._calendarTitle = null;
        this._weatherCard = null;
        this._weatherTempLabel = null;
        this._weatherDescLabel = null;
        this._weatherMetaLabel = null;
        this._weatherLocationLabel = null;
        this._weatherIcon = null;
        this._imageCard = null;
        this._imagePlaceholder = null;
        this._imageCounterLabel = null;
        this._imageHandles = [];
        this._images = [];
        this._backgroundGroup = null;
    }

    _scheduleStartupReconcile() {
        for (const delay of [500, 1600]) {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                const idx = this._startupTimerIds.indexOf(id);
                if (idx >= 0)
                    this._startupTimerIds.splice(idx, 1);
                if (!this._destroyed)
                    this._reconcileWidgets();
                return GLib.SOURCE_REMOVE;
            });
            this._startupTimerIds.push(id);
        }
    }

    _ensureLayer() {
        if (!this._backgroundGroup)
            this._backgroundGroup = Main.layoutManager._backgroundGroup || null;
        if (!this._backgroundGroup)
            return false;

        if (this._layer && this._layer.get_parent() !== this._backgroundGroup) {
            try { this._layer.destroy(); } catch (e) {}
            this._layer = null;
        }
        if (!this._layer) {
            this._layer = new St.Widget({
                style_class: 'wave-widgets-layer',
                reactive: false,
            });
            this._backgroundGroup.add_child(this._layer);
        }
        return true;
    }

    _positionLayer() {
        if (!this._layer || !this._backgroundGroup)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        this._layer.set_position(Math.round(monitor.x), Math.round(monitor.y));
        this._layer.set_size(monitor.width, monitor.height);
    }

    _reconcileWidgets() {
        if (this._destroyed)
            return;

        const bg = Main.layoutManager._backgroundGroup || null;
        if (bg && bg !== this._backgroundGroup) {
            this._backgroundGroup = bg;
            if (this._layer) {
                try { this._layer.destroy(); } catch (e) {}
                this._layer = null;
            }
            this._rebuildWidgets();
            return;
        }
        if (!this._backgroundGroup) {
            this._backgroundGroup = bg;
            if (this._backgroundGroup)
                this._rebuildWidgets();
            return;
        }
        if (!this._ensureLayer())
            return;

        const anyEnabled = this._settings && (
            this._settings.get_boolean('widget-system-monitor') ||
            this._settings.get_boolean('widget-calendar') ||
            this._settings.get_boolean('widget-weather') ||
            this._settings.get_boolean('widget-images')
        );
        if (anyEnabled && this._cards.size === 0) {
            this._rebuildWidgets();
            return;
        }

        if (this._cards.size > 0 && Object.keys(this._positions).length === 0)
            this._assignDefaultPositions();
        this._ensureCardsOnTop();
        this._positionLayer();
        this._positionWidgets();
    }

    _ensureCardsOnTop() {
        if (!this._backgroundGroup || !this._layer)
            return;
        try {
            this._backgroundGroup.set_child_above_sibling(this._layer, null);
        } catch (e) {
            // ignore
        }
        for (const key of ['system', 'calendar', 'weather', 'images']) {
            const card = this._cards.get(key);
            if (!card)
                continue;
            try {
                this._layer.set_child_above_sibling(card, null);
            } catch (e) {
                // ignore
            }
        }
    }

    _startTimers() {
        if (!this._systemTimerId) {
            this._systemTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SYSTEM_UPDATE_MS, () => {
                this._updateSystemMonitor();
                return GLib.SOURCE_CONTINUE;
            });
        }
        if (!this._calendarTimerId) {
            this._calendarTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CALENDAR_UPDATE_MS, () => {
                this._updateCalendar();
                return GLib.SOURCE_CONTINUE;
            });
        }
        if (!this._weatherTimerId) {
            this._weatherTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WEATHER_UPDATE_MS, () => {
                if (this._weatherCard)
                    this._fetchWeather();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    // --- POSITIONS & LAYOUT ---

    _loadWidgetPositions() {
        this._positions = {};
        try {
            const raw = this._settings.get_string('widget-positions') || '{}';
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                for (const key of ['system', 'calendar', 'weather', 'images']) {
                    const pos = parsed[key];
                    if (pos && typeof pos.x === 'number' && typeof pos.y === 'number')
                        this._positions[key] = { x: pos.x, y: pos.y };
                }
            }
        } catch (e) {
            this._positions = {};
        }
    }

    _saveWidgetPositions() {
        if (!this._settings)
            return;
        try {
            this._settings.set_string('widget-positions', JSON.stringify(this._positions));
        } catch (e) {
            // ignore
        }
    }

    _getCardSize(card) {
        if (!card)
            return { width: WIDGET_WIDTH, height: 180 };
        if (card === this._imageCard)
            return { width: this._getImageWidth(), height: this._getImageHeight() };
        let width = card.width || 0;
        let height = card.height || 0;
        if (!width) {
            try {
                width = card.get_preferred_width(-1)?.[1] || WIDGET_WIDTH;
            } catch (e) {
                width = WIDGET_WIDTH;
            }
        }
        if (!height) {
            try {
                height = card.get_preferred_height(width)?.[1] || 180;
            } catch (e) {
                height = 180;
            }
        }
        return { width: width || WIDGET_WIDTH, height: height || 180 };
    }

    _clampToMonitor(x, y, width, height, monitor) {
        const maxX = Math.max(0, monitor.width - width);
        const maxY = Math.max(0, monitor.height - height);
        return {
            x: Math.max(0, Math.min(x, maxX)),
            y: Math.max(0, Math.min(y, maxY)),
        };
    }

    _positionWidgets() {
        const bg = Main.layoutManager._backgroundGroup || this._backgroundGroup;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!bg || !monitor)
            return;
        this._backgroundGroup = bg;
        if (!this._ensureLayer())
            return;
        this._positionLayer();

        for (const [key, card] of this._cards) {
            const pos = this._positions[key];
            if (!pos)
                continue;
            const { width, height } = this._getCardSize(card);
            const clamped = this._clampToMonitor(pos.x, pos.y, width, height, monitor);
            this._positions[key] = clamped;
            card.set_position(Math.round(clamped.x), Math.round(clamped.y));
        }
    }

    _assignDefaultPositions() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        const barHeight = this._settings ? (this._settings.get_int('bar-height') || 26) : 26;
        const topY = barHeight + 18;

        for (const key of ['system', 'calendar', 'weather', 'images']) {
            const card = this._cards.get(key);
            if (!card || this._positions[key])
                continue;

            let maxBottom = topY;
            for (const [otherKey, otherCard] of this._cards) {
                if (otherKey === key)
                    continue;
                const otherPos = this._positions[otherKey];
                if (!otherPos)
                    continue;
                const otherSize = this._getCardSize(otherCard);
                maxBottom = Math.max(maxBottom, otherPos.y + otherSize.height + WIDGET_GAP);
            }

            const { width } = this._getCardSize(card);
            this._positions[key] = {
                x: Math.max(0, monitor.width - width - WIDGET_MARGIN),
                y: maxBottom,
            };
        }
    }

    // --- DRAG & SNAP ---

    _attachDragHandler(card, key) {
        card.reactive = true;
        card.connect('button-press-event', (actor, event) => {
            if (event.get_button() !== 1)
                return Clutter.EVENT_PROPAGATE;
            this._startDrag(key, card, event);
            return Clutter.EVENT_STOP;
        });
    }

    _startDrag(key, card, event) {
        this._endDrag(false);
        this._endResize(false);

        const [pointerX, pointerY] = event.get_coords();
        const [actorX, actorY] = card.get_transformed_position();
        this._drag = {
            key,
            card,
            offsetX: pointerX - actorX,
            offsetY: pointerY - actorY,
            moved: false,
        };

        try {
            this._dragCaptureId = global.stage.connect(
                'captured-event',
                (_stage, ev) => this._onDragCapturedEvent(ev)
            );
        } catch (e) {
            this._drag = null;
        }
    }

    _onDragCapturedEvent(event) {
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;

        const type = event.type();
        if (type === Clutter.EventType.MOTION) {
            const [pointerX, pointerY] = event.get_coords();
            this._updateDragPosition(pointerX, pointerY);
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.BUTTON_RELEASE && event.get_button() === 1) {
            this._endDrag(true);
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.KEY_PRESS &&
            event.get_key_symbol() === Clutter.KEY_Escape) {
            this._endDrag(false);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _updateDragPosition(pointerX, pointerY) {
        if (!this._drag || !this._backgroundGroup)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        const { key, card, offsetX, offsetY } = this._drag;
        const { width, height } = this._getCardSize(card);

        let x = pointerX - offsetX - monitor.x;
        let y = pointerY - offsetY - monitor.y;
        const clamped = this._clampToMonitor(x, y, width, height, monitor);
        x = clamped.x;
        y = clamped.y;

        const snapped = this._computeSnap(x, y, width, height, key, monitor);
        this._positions[key] = { x: snapped.x, y: snapped.y };
        card.set_position(Math.round(snapped.x), Math.round(snapped.y));
        try { card.queue_redraw(); } catch (e) {}
        this._drag.moved = true;
    }

    _computeSnap(x, y, width, height, key, monitor) {
        const xTargets = [
            WIDGET_MARGIN,
            monitor.width - width - WIDGET_MARGIN,
            (monitor.width - width) / 2,
        ];
        const yTargets = [
            WIDGET_MARGIN,
            monitor.height - height - WIDGET_MARGIN,
            (monitor.height - height) / 2,
        ];

        for (const [otherKey, otherCard] of this._cards) {
            if (otherKey === key || !otherCard || otherCard === this._drag?.card)
                continue;
            const otherPos = this._positions[otherKey];
            if (!otherPos)
                continue;
            const otherSize = this._getCardSize(otherCard);
            const ox = otherPos.x;
            const oy = otherPos.y;
            const ow = otherSize.width;
            const oh = otherSize.height;

            xTargets.push(
                ox,
                ox + (ow - width) / 2,
                ox + ow - width
            );
            yTargets.push(
                oy,
                oy + (oh - height) / 2,
                oy + oh - height
            );
        }

        let bestX = x;
        let bestY = y;
        let bestDistX = SNAP_TOLERANCE + 0.01;
        let bestDistY = SNAP_TOLERANCE + 0.01;

        for (const target of xTargets) {
            const dist = Math.abs(x - target);
            if (dist < bestDistX) {
                bestDistX = dist;
                bestX = target;
            }
        }
        for (const target of yTargets) {
            const dist = Math.abs(y - target);
            if (dist < bestDistY) {
                bestDistY = dist;
                bestY = target;
            }
        }

        const clamped = this._clampToMonitor(bestX, bestY, width, height, monitor);
        return {
            x: Math.round(clamped.x),
            y: Math.round(clamped.y),
        };
    }

    _startResize(key, card, event, corner = 'br') {
        this._endDrag(false);
        this._endResize(false);

        const [pointerX, pointerY] = event.get_coords();
        const width = this._getImageWidth();
        const height = this._getImageHeight();
        const startPos = this._positions[key]
            ? { x: this._positions[key].x, y: this._positions[key].y }
            : { x: 0, y: 0 };
        this._resize = {
            key,
            card,
            corner,
            startX: pointerX,
            startY: pointerY,
            startWidth: width,
            startHeight: height,
            startPos,
            moved: false,
        };

        try {
            this._resizeCaptureId = global.stage.connect(
                'captured-event',
                (_stage, ev) => this._onResizeCapturedEvent(ev)
            );
        } catch (e) {
            this._resize = null;
        }
    }

    _onResizeCapturedEvent(event) {
        if (!this._resize)
            return Clutter.EVENT_PROPAGATE;

        const type = event.type();
        if (type === Clutter.EventType.MOTION) {
            const [pointerX, pointerY] = event.get_coords();
            this._updateResizePosition(pointerX, pointerY);
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.BUTTON_RELEASE && event.get_button() === 1) {
            this._endResize(true);
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.KEY_PRESS &&
            event.get_key_symbol() === Clutter.KEY_Escape) {
            this._endResize(false);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _updateResizePosition(pointerX, pointerY) {
        if (!this._resize || !this._imageCard || !this._backgroundGroup)
            return;

        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        const {
            corner, startX, startY, startWidth, startHeight, startPos, card,
        } = this._resize;

        const dx = pointerX - startX;
        const dy = pointerY - startY;
        const fromLeft = corner.includes('l');
        const fromTop = corner.includes('t');

        let newWidth = fromLeft ? startWidth - dx : startWidth + dx;
        let newHeight = fromTop ? startHeight - dy : startHeight + dy;
        newWidth = this._clampImageWidth(newWidth);
        newHeight = this._clampImageHeight(newHeight);

        let newX = fromLeft ? startPos.x + (startWidth - newWidth) : startPos.x;
        let newY = fromTop ? startPos.y + (startHeight - newHeight) : startPos.y;
        const clamped = this._clampToMonitor(newX, newY, newWidth, newHeight, monitor);

        this._imageWidth = newWidth;
        this._imageHeight = newHeight;
        this._positions.images = clamped;
        this._applyImageCardStyle();
        card.set_position(Math.round(clamped.x), Math.round(clamped.y));
        try { card.queue_redraw(); } catch (e) {}
        this._resize.moved = true;
    }

    _endResize(saveSize) {
        if (this._resizeCaptureId) {
            try { global.stage.disconnect(this._resizeCaptureId); } catch (e) {}
            this._resizeCaptureId = 0;
        }
        const resize = this._resize;
        this._resize = null;
        if (!resize)
            return;

        if (!saveSize && resize.moved) {
            this._imageWidth = resize.startWidth;
            this._imageHeight = resize.startHeight;
            this._positions.images = { ...resize.startPos };
            this._applyImageCardStyle();
            this._positionWidgets();
            return;
        }

        if (saveSize && resize.moved && this._settings) {
            try {
                this._settings.set_int('widget-image-width', this._imageWidth);
                this._settings.set_int('widget-image-height', this._imageHeight);
            } catch (e) {
                // ignore
            }
            this._saveWidgetPositions();
        }
    }

    _endDrag(savePosition) {
        if (this._dragCaptureId) {
            try { global.stage.disconnect(this._dragCaptureId); } catch (e) {}
            this._dragCaptureId = 0;
        }
        const moved = Boolean(this._drag?.moved);
        this._drag = null;
        if (savePosition && moved)
            this._saveWidgetPositions();
    }

    // --- WIDGET BUILDING ---

    _rebuildWidgets() {
        if (this._destroyed)
            return;

        this._endDrag(false);
        this._endResize(false);

        for (const card of this._cards.values()) {
            try { card.destroy(); } catch (e) {}
        }
        this._cards.clear();

        this._systemCard = null;
        this._sysRows = null;
        this._calendarCard = null;
        this._calendarGrid = null;
        this._calendarTitle = null;
        this._calendarDateKey = '';
        this._weatherCard = null;
        this._weatherTempLabel = null;
        this._weatherDescLabel = null;
        this._weatherMetaLabel = null;
        this._weatherLocationLabel = null;
        this._weatherIcon = null;
        this._imageCard = null;
        this._imagePlaceholder = null;
        this._imageCounterLabel = null;
        this._imageHandles = [];

        this._backgroundGroup = Main.layoutManager._backgroundGroup || this._backgroundGroup;
        if (!this._ensureLayer())
            return;

        this._loadWidgetPositions();

        const showSystem = this._settings.get_boolean('widget-system-monitor');
        const showCalendar = this._settings.get_boolean('widget-calendar');
        const showWeather = this._settings.get_boolean('widget-weather');
        const showImages = this._settings.get_boolean('widget-images');

        if (showSystem)
            this._buildSystemMonitor();
        if (showCalendar)
            this._buildCalendar();
        if (showWeather)
            this._buildWeather();
        if (showImages)
            this._buildImageWidget();

        this._applyTheme();
        this._ensureCardsOnTop();

        if (this._systemCard)
            this._updateSystemMonitor();
        if (this._calendarCard)
            this._updateCalendar();
        if (this._weatherCard)
            this._fetchWeather();

        this._assignDefaultPositions();
        this._positionWidgets();
        this._restartImageTimer();

        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (!this._destroyed) {
                this._ensureCardsOnTop();
                this._positionWidgets();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _isLightMode() {
        try {
            if (this._interfaceSettings) {
                const scheme = this._interfaceSettings.get_string('color-scheme');
                if (scheme === 'prefer-dark')
                    return false;
                if (scheme === 'prefer-light')
                    return true;
            }
            const stSettings = St.Settings.get();
            if (stSettings && stSettings.colorScheme !== undefined)
                return stSettings.colorScheme === St.SystemColorScheme.PREFER_LIGHT;
        } catch (e) {
            // ignore
        }
        return false;
    }

    _applyTheme() {
        const light = this._isLightMode();
        const transparent = this._settings ? this._settings.get_boolean('widget-transparency') : true;
        for (const card of this._cards.values()) {
            if (light) {
                card.add_style_class_name('theme-light');
                card.remove_style_class_name('theme-dark');
            } else {
                card.add_style_class_name('theme-dark');
                card.remove_style_class_name('theme-light');
            }
            if (transparent)
                card.remove_style_class_name('no-transparency');
            else
                card.add_style_class_name('no-transparency');
        }
    }

    _createCard(key, titleText, iconName) {
        const card = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'wave-widget-card',
            reactive: true,
            track_hover: true,
            x_expand: false,
            style: `spacing: 10px; padding: 14px; width: ${WIDGET_WIDTH}px;`,
        });

        const header = new St.BoxLayout({
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 7px;',
        });
        const icon = new St.Icon({
            icon_name: iconName,
            icon_size: 13,
            style_class: 'wave-widget-title-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(icon);

        const title = new St.Label({
            text: titleText,
            style_class: 'wave-widget-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(title);
        card.add_child(header);

        this._layer.add_child(card);
        this._cards.set(key, card);
        this._attachDragHandler(card, key);
        return card;
    }

    // --- SYSTEM MONITOR ---

    _buildSystemMonitor() {
        const card = this._createCard('system', _('Monitor del sistema'), 'utilities-system-monitor-symbolic');
        this._systemCard = card;
        this._sysRows = {
            cpu: this._addMetricRow(card, 'CPU'),
            gpu: this._addMetricRow(card, 'GPU'),
            ram: this._addMetricRow(card, 'RAM'),
            disk: this._addMetricRow(card, _('Disco')),
        };
    }

    _addMetricRow(card, name) {
        const row = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style: 'spacing: 4px;',
        });

        const top = new St.BoxLayout({
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const nameLabel = new St.Label({
            text: name,
            style_class: 'wave-widget-metric-name',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const valueLabel = new St.Label({
            text: '—',
            style_class: 'wave-widget-metric-value',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        top.add_child(nameLabel);
        top.add_child(valueLabel);
        row.add_child(top);

        const track = new St.BoxLayout({
            style_class: 'wave-widget-bar-track',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
            style: `width: ${BAR_WIDTH}px; height: 4px; border-radius: 2px;`,
        });
        const fill = new St.Widget({
            style_class: 'wave-widget-bar-fill',
            style: 'width: 0px; height: 4px; border-radius: 2px;',
        });
        track.add_child(fill);
        row.add_child(track);

        card.add_child(row);
        return { valueLabel, fill };
    }

    _setMetric(row, percent, text) {
        if (!row)
            return;
        row.valueLabel.text = text;
        const pct = Math.max(0, Math.min(100, percent || 0));
        row.fill.width = Math.max(1, Math.round((BAR_WIDTH * pct) / 100));
    }

    _updateSystemMonitor() {
        if (!this._sysRows || this._destroyed)
            return;

        const cpu = this._readCpuUsage();
        this._setMetric(
            this._sysRows.cpu,
            cpu ?? 0,
            cpu === null ? '—' : `${cpu.toFixed(0)}%`
        );

        const gpu = this._readGpuUsage();
        this._setMetric(
            this._sysRows.gpu,
            gpu ?? 0,
            gpu === null ? '—' : `${gpu.toFixed(0)}%`
        );

        const ram = this._readRamUsage();
        this._setMetric(
            this._sysRows.ram,
            ram.percent,
            `${ram.percent.toFixed(0)}% · ${ram.usedGb.toFixed(1)}/${ram.totalGb.toFixed(1)} GB`
        );

        const disk = this._readDiskUsage();
        this._setMetric(
            this._sysRows.disk,
            disk.percent,
            `${disk.percent.toFixed(0)}% · ${disk.usedGb.toFixed(0)}/${disk.totalGb.toFixed(0)} GB`
        );
    }

    _readCpuUsage() {
        try {
            const [ok, bytes] = GLib.file_get_contents('/proc/stat');
            if (!ok)
                return null;
            const firstLine = new TextDecoder().decode(bytes).split('\n')[0];
            const parts = firstLine.trim().split(/\s+/).slice(1).map(Number);
            const idle = (parts[3] || 0) + (parts[4] || 0);
            const total = parts.reduce((sum, value) => sum + (value || 0), 0);
            const prev = this._prevCpu;
            this._prevCpu = { idle, total };
            if (!prev || total <= prev.total)
                return 0;
            const totalDiff = total - prev.total;
            const idleDiff = idle - prev.idle;
            return Math.max(0, Math.min(100, (1 - idleDiff / totalDiff) * 100));
        } catch (e) {
            return null;
        }
    }

    _findGpuSource() {
        if (this._gpuMode !== null)
            return;

        for (let card = 0; card < 4; card++) {
            const busyPath = `/sys/class/drm/card${card}/device/gpu_busy_percent`;
            try {
                const [ok] = GLib.file_get_contents(busyPath);
                if (ok) {
                    this._gpuMode = 'busy';
                    this._gpuPath = busyPath;
                    return;
                }
            } catch (e) {
                // try next
            }

            for (const suffix of [
                `gt/gt0/rc6_residency_ms`,
                `device/gt/gt0/rc6_residency_ms`,
            ]) {
                const rc6Path = `/sys/class/drm/card${card}/${suffix}`;
                try {
                    const [ok] = GLib.file_get_contents(rc6Path);
                    if (ok) {
                        this._gpuMode = 'rc6';
                        this._gpuPath = rc6Path;
                        return;
                    }
                } catch (e) {
                    // try next
                }
            }
        }

        this._gpuMode = 'none';
    }

    _readGpuUsage() {
        try {
            this._findGpuSource();
            if (this._gpuMode === 'none' || !this._gpuPath)
                return null;

            const [ok, bytes] = GLib.file_get_contents(this._gpuPath);
            if (!ok)
                return null;
            const value = Number(new TextDecoder().decode(bytes).trim());
            if (Number.isNaN(value))
                return null;

            if (this._gpuMode === 'busy')
                return Math.max(0, Math.min(100, value));

            // Intel rc6 residency: approximate busy time from idle residency delta.
            const nowMs = GLib.get_monotonic_time() / 1000;
            const prev = this._prevGpu;
            this._prevGpu = { rc6: value, time: nowMs };
            if (!prev || nowMs <= prev.time)
                return 0;
            const elapsed = nowMs - prev.time;
            const rc6Delta = Math.max(0, value - prev.rc6);
            return Math.max(0, Math.min(100, 100 - (rc6Delta / elapsed) * 100));
        } catch (e) {
            return null;
        }
    }

    _readRamUsage() {
        let totalKb = 0;
        let availableKb = 0;
        try {
            const [ok, bytes] = GLib.file_get_contents('/proc/meminfo');
            if (ok) {
                const text = new TextDecoder().decode(bytes);
                const totalMatch = text.match(/^MemTotal:\s+(\d+)\s+kB/m);
                const availMatch = text.match(/^MemAvailable:\s+(\d+)\s+kB/m);
                if (totalMatch) totalKb = Number(totalMatch[1]);
                if (availMatch) availableKb = Number(availMatch[1]);
            }
        } catch (e) {
            // ignore
        }
        if (!totalKb)
            return { percent: 0, usedGb: 0, totalGb: 0 };
        const usedKb = Math.max(0, totalKb - availableKb);
        return {
            percent: (usedKb / totalKb) * 100,
            usedGb: usedKb / 1024 / 1024,
            totalGb: totalKb / 1024 / 1024,
        };
    }

    _readDiskUsage() {
        try {
            const info = Gio.File.new_for_path('/').query_filesystem_info(
                'filesystem::size,filesystem::free',
                null
            );
            const size = info.get_attribute_uint64('filesystem::size');
            const free = info.get_attribute_uint64('filesystem::free');
            if (!size)
                return { percent: 0, usedGb: 0, totalGb: 0 };
            const used = Math.max(0, size - free);
            return {
                percent: (used / size) * 100,
                usedGb: used / 1024 / 1024 / 1024,
                totalGb: size / 1024 / 1024 / 1024,
            };
        } catch (e) {
            return { percent: 0, usedGb: 0, totalGb: 0 };
        }
    }

    // --- CALENDAR ---

    _buildCalendar() {
        const card = this._createCard('calendar', _('Calendario'), 'x-office-calendar-symbolic');
        this._calendarCard = card;

        this._calendarTitle = new St.Label({
            text: '',
            style_class: 'wave-widget-calendar-month',
            x_align: Clutter.ActorAlign.START,
        });
        card.add_child(this._calendarTitle);

        const weekdaysRow = new St.BoxLayout({
            x_align: Clutter.ActorAlign.START,
            style: 'spacing: 2px;',
        });
        for (const dayName of WEEKDAYS_ES) {
            weekdaysRow.add_child(new St.Label({
                text: dayName,
                style_class: 'wave-widget-calendar-weekday',
                style: 'width: 30px; text-align: center;',
                x_align: Clutter.ActorAlign.CENTER,
            }));
        }
        card.add_child(weekdaysRow);

        this._calendarGrid = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.START,
            style: 'spacing: 3px;',
        });
        card.add_child(this._calendarGrid);
    }

    _updateCalendar() {
        if (!this._calendarGrid || !this._calendarTitle || this._destroyed)
            return;

        const now = GLib.DateTime.new_now_local();
        const dateKey = `${now.get_year()}-${now.get_month()}-${now.get_day_of_month()}`;
        if (dateKey === this._calendarDateKey)
            return;
        this._calendarDateKey = dateKey;

        const year = now.get_year();
        const month = now.get_month();
        const today = now.get_day_of_month();
        const firstDay = GLib.DateTime.new_local(year, month, 1, 0, 0, 0);
        const firstWeekday = firstDay.get_day_of_week(); // 1 = Monday ... 7 = Sunday
        const daysInMonth = new Date(year, month, 0).getDate();

        this._calendarTitle.text = `${MONTHS_ES[month - 1]} ${year}`;
        this._calendarGrid.destroy_all_children();

        const leadingBlanks = firstWeekday - 1;
        const totalCells = leadingBlanks + daysInMonth;
        const totalRows = Math.ceil(totalCells / 7);

        let cell = 0;
        for (let row = 0; row < totalRows; row++) {
            const rowBox = new St.BoxLayout({
                style: 'spacing: 2px;',
                x_align: Clutter.ActorAlign.START,
            });

            for (let col = 0; col < 7; col++, cell++) {
                const dayNumber = cell - leadingBlanks + 1;
                const isDay = dayNumber >= 1 && dayNumber <= daysInMonth;
                const label = new St.Label({
                    text: isDay ? `${dayNumber}` : '',
                    style_class: 'wave-widget-calendar-day',
                    style: 'width: 30px; height: 22px; text-align: center;',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (isDay && dayNumber === today)
                    label.add_style_class_name('wave-widget-calendar-today');
                rowBox.add_child(label);
            }
            this._calendarGrid.add_child(rowBox);
        }
    }

    // --- WEATHER ---

    _buildWeather() {
        const card = this._createCard('weather', _('Clima'), 'weather-few-clouds-symbolic');
        this._weatherCard = card;

        const mainRow = new St.BoxLayout({
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 10px;',
        });

        this._weatherIcon = new St.Icon({
            icon_name: 'weather-few-clouds-symbolic',
            icon_size: 30,
            style_class: 'wave-widget-weather-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        mainRow.add_child(this._weatherIcon);

        const infoBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style: 'spacing: 1px;',
        });

        this._weatherTempLabel = new St.Label({
            text: '—°C',
            style_class: 'wave-widget-weather-temp',
            x_align: Clutter.ActorAlign.START,
        });
        infoBox.add_child(this._weatherTempLabel);

        this._weatherDescLabel = new St.Label({
            text: _('Cargando...'),
            style_class: 'wave-widget-weather-desc',
            x_align: Clutter.ActorAlign.START,
        });
        this._weatherDescLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        infoBox.add_child(this._weatherDescLabel);

        mainRow.add_child(infoBox);
        card.add_child(mainRow);

        this._weatherLocationLabel = new St.Label({
            text: '',
            style_class: 'wave-widget-weather-location',
            x_align: Clutter.ActorAlign.START,
        });
        card.add_child(this._weatherLocationLabel);

        this._weatherMetaLabel = new St.Label({
            text: '',
            style_class: 'wave-widget-weather-meta',
            x_align: Clutter.ActorAlign.START,
        });
        card.add_child(this._weatherMetaLabel);
    }

    // --- IMAGE WIDGET ---

    _clampImageWidth(width) {
        return Math.max(120, Math.min(720, Math.round(Number(width) || 248)));
    }

    _clampImageHeight(height) {
        return Math.max(100, Math.min(600, Math.round(Number(height) || 160)));
    }

    _getImageWidth() {
        return this._clampImageWidth(this._imageWidth);
    }

    _getImageHeight() {
        return this._clampImageHeight(this._imageHeight);
    }

    _buildImageWidget() {
        this._imageWidth = this._clampImageWidth(this._settings.get_int('widget-image-width') || 248);
        this._imageHeight = this._clampImageHeight(this._settings.get_int('widget-image-height') || 160);
        this._images = (this._settings.get_strv('widget-image-paths') || []).filter(Boolean);
        if (this._imageIndex >= this._images.length)
            this._imageIndex = 0;

        const card = new St.Widget({
            style_class: 'wave-widget-card wave-widget-image-card',
            reactive: true,
            track_hover: true,
            clip_to_allocation: true,
        });
        this._layer.add_child(card);
        this._cards.set('images', card);
        this._imageCard = card;
        this._imageHandles = [];
        this._attachDragHandler(card, 'images');

        const placeholder = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style: 'spacing: 6px; padding: 10px;',
        });
        placeholder.add_child(new St.Icon({
            icon_name: 'image-x-generic-symbolic',
            icon_size: 26,
            style_class: 'wave-widget-image-placeholder-icon',
            x_align: Clutter.ActorAlign.CENTER,
        }));
        const placeholderLabel = new St.Label({
            text: _('Añade imágenes\nConfiguración → Widgets'),
            style_class: 'wave-widget-image-placeholder-text',
            x_align: Clutter.ActorAlign.CENTER,
        });
        placeholderLabel.clutter_text.line_alignment = Pango.Alignment.CENTER;
        placeholder.add_child(placeholderLabel);
        card.add_child(placeholder);
        this._imagePlaceholder = placeholder;

        const counter = new St.Label({
            text: '',
            style_class: 'wave-widget-image-counter',
            visible: false,
        });
        card.add_child(counter);
        this._imageCounterLabel = counter;

        for (const corner of ['tl', 'tr', 'bl', 'br']) {
            const handle = new St.Button({
                style_class: `wave-widget-resize-handle wave-widget-resize-${corner}`,
                can_focus: false,
                reactive: true,
                track_hover: true,
            });
            handle.connect('button-press-event', (actor, event) => {
                if (event.get_button() !== 1)
                    return Clutter.EVENT_PROPAGATE;
                this._startResize('images', card, event, corner);
                return Clutter.EVENT_STOP;
            });
            card.add_child(handle);
            this._imageHandles.push({ corner, actor: handle });
        }

        this._applyImageCardStyle();
        this._updateImageWidgetImage();
    }

    _applyImageCardStyle() {
        if (!this._imageCard)
            return;

        const width = this._getImageWidth();
        const height = this._getImageHeight();
        let style = `padding: 0; width: ${width}px; height: ${height}px;`;
        const uri = this._images && this._images.length > 0
            ? this._images[this._imageIndex]
            : null;
        if (uri) {
            try {
                const fileUri = Gio.File.new_for_uri(uri).get_uri();
                style += ` background-image: url("${fileUri}");`;
            } catch (e) {
                // invalid URI
            }
        }
        this._imageCard.style = style;
        try {
            this._imageCard.set_size(width, height);
        } catch (e) {
            // ignore
        }
        this._layoutImageWidgetChildren(width, height);
    }

    _layoutImageWidgetChildren(width, height) {
        if (!this._imageCard)
            return;

        if (this._imagePlaceholder) {
            try {
                const [, pw] = this._imagePlaceholder.get_preferred_width(-1);
                const [, ph] = this._imagePlaceholder.get_preferred_height(pw);
                const w = pw || 180;
                const h = ph || 70;
                this._imagePlaceholder.set_position(
                    Math.round((width - w) / 2),
                    Math.round((height - h) / 2)
                );
            } catch (e) {
                // ignore
            }
        }

        if (this._imageCounterLabel && this._imageCounterLabel.visible) {
            try {
                const [, cw] = this._imageCounterLabel.get_preferred_width(-1);
                const [, ch] = this._imageCounterLabel.get_preferred_height(cw);
                const w = cw || 30;
                const h = ch || 16;
                this._imageCounterLabel.set_position(
                    Math.round((width - w) / 2),
                    Math.max(4, height - h - 8)
                );
            } catch (e) {
                // ignore
            }
        }

        const handleSize = 14;
        const margin = 4;
        for (const { corner, actor } of this._imageHandles || []) {
            const x = corner.includes('l') ? margin : width - handleSize - margin;
            const y = corner.includes('t') ? margin : height - handleSize - margin;
            try {
                actor.set_size(handleSize, handleSize);
                actor.set_position(Math.round(x), Math.round(y));
            } catch (e) {
                // ignore
            }
        }
    }

    _updateImageWidgetImage() {
        if (!this._imageCard)
            return;

        if (this._images.length === 0) {
            this._imageIndex = 0;
        } else if (this._imageIndex < 0 || this._imageIndex >= this._images.length) {
            this._imageIndex = 0;
        }

        if (this._imagePlaceholder)
            this._imagePlaceholder.visible = this._images.length === 0;

        this._applyImageCardStyle();

        if (this._imageCounterLabel) {
            if (this._images.length > 1) {
                this._imageCounterLabel.text = `${this._imageIndex + 1}/${this._images.length}`;
                this._imageCounterLabel.visible = true;
            } else {
                this._imageCounterLabel.text = '';
                this._imageCounterLabel.visible = false;
            }
        }
        this._layoutImageWidgetChildren(this._getImageWidth(), this._getImageHeight());
    }

    _onImageSettingsChanged() {
        if (this._destroyed || !this._settings)
            return;

        this._images = (this._settings.get_strv('widget-image-paths') || []).filter(Boolean);
        if (this._imageIndex >= this._images.length)
            this._imageIndex = 0;
        if (this._imageCard)
            this._updateImageWidgetImage();
        this._restartImageTimer();
    }

    _onImageSizeSettingChanged() {
        if (this._destroyed || !this._settings)
            return;

        this._imageWidth = this._clampImageWidth(this._settings.get_int('widget-image-width') || 248);
        this._imageHeight = this._clampImageHeight(this._settings.get_int('widget-image-height') || 160);
        if (this._imageCard) {
            this._applyImageCardStyle();
            this._positionWidgets();
        }
    }

    _restartImageTimer() {
        if (this._imageTimerId) {
            GLib.source_remove(this._imageTimerId);
            this._imageTimerId = 0;
        }
        if (this._destroyed || !this._settings || !this._imageCard)
            return;
        if (!this._settings.get_boolean('widget-images'))
            return;

        const images = (this._settings.get_strv('widget-image-paths') || []).filter(Boolean);
        if (images.length <= 1)
            return;

        const interval = Math.max(3, this._settings.get_int('widget-image-interval') || 10);
        this._imageTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            if (this._destroyed || !this._settings || !this._imageCard)
                return GLib.SOURCE_CONTINUE;
            const currentImages = (this._settings.get_strv('widget-image-paths') || []).filter(Boolean);
            if (currentImages.length <= 1)
                return GLib.SOURCE_CONTINUE;
            this._imageIndex = (this._imageIndex + 1) % currentImages.length;
            this._updateImageWidgetImage();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _fetchWeather() {
        if (!this._weatherCard || this._destroyed)
            return;

        if (this._weatherCancellable) {
            try { this._weatherCancellable.cancel(); } catch (e) {}
        }
        const cancellable = new Gio.Cancellable();
        this._weatherCancellable = cancellable;

        let file;
        try {
            file = Gio.File.new_for_uri('https://wttr.in/?format=j1');
        } catch (e) {
            this._setWeatherError();
            return;
        }

        file.load_contents_async(cancellable, (f, res) => {
            if (this._destroyed || !this._weatherCard || this._weatherCancellable !== cancellable)
                return;

            try {
                const result = f.load_contents_finish(res);
                const contents = result[1];
                const text = new TextDecoder().decode(contents);
                const data = JSON.parse(text);
                this._applyWeatherData(data);
            } catch (e) {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    this._setWeatherError();
            }
        });
    }

    _setWeatherError() {
        if (this._destroyed || !this._weatherCard)
            return;
        if (this._weatherTempLabel)
            this._weatherTempLabel.text = '—°C';
        if (this._weatherDescLabel)
            this._weatherDescLabel.text = _('No disponible');
        if (this._weatherLocationLabel)
            this._weatherLocationLabel.text = '';
        if (this._weatherMetaLabel)
            this._weatherMetaLabel.text = '';
    }

    _applyWeatherData(data) {
        if (this._destroyed || !this._weatherCard)
            return;

        const current = data?.current_condition?.[0];
        if (!current) {
            this._setWeatherError();
            return;
        }

        const temp = current.temp_C ?? '—';
        const desc = current.weatherDesc?.[0]?.value || '';
        const humidity = current.humidity;
        const wind = current.windspeedKmph;
        const feels = current.FeelsLikeC;
        const area = data?.nearest_area?.[0]?.areaName?.[0]?.value || '';

        if (this._weatherTempLabel)
            this._weatherTempLabel.text = `${temp}°C`;
        if (this._weatherDescLabel)
            this._weatherDescLabel.text = desc || '—';
        if (this._weatherLocationLabel)
            this._weatherLocationLabel.text = area;
        if (this._weatherMetaLabel) {
            const parts = [];
            if (humidity !== undefined)
                parts.push(`${_('Humedad')} ${humidity}%`);
            if (wind !== undefined)
                parts.push(`${_('Viento')} ${wind} km/h`);
            if (feels !== undefined)
                parts.push(`${_('Sensación')} ${feels}°C`);
            this._weatherMetaLabel.text = parts.join(' · ');
        }

        if (this._weatherIcon) {
            const lower = desc.toLowerCase();
            let iconName = 'weather-few-clouds-symbolic';
            if (/(rain|shower|drizzle|lluvia|chubasco)/.test(lower))
                iconName = 'weather-showers-symbolic';
            else if (/(snow|sleet|nieve)/.test(lower))
                iconName = 'weather-snow-symbolic';
            else if (/(thunder|storm|tormenta)/.test(lower))
                iconName = 'weather-storm-symbolic';
            else if (/(overcast|cloud|nublado|nubes)/.test(lower))
                iconName = 'weather-overcast-symbolic';
            else if (/(clear|sunny|soleado|despejado)/.test(lower))
                iconName = 'weather-clear-symbolic';
            this._weatherIcon.icon_name = iconName;
        }
    }
}
