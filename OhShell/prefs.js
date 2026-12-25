/*
   OhShell Preferences
   GNOME Shell 45+ (Adwaita / GTK4)
   Two pages: TopBar and Dock
*/

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk';
import GioUnix from 'gi://GioUnix';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const DesktopAppInfo = GioUnix?.DesktopAppInfo || Gio.DesktopAppInfo;

export default class OhShellPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;

        this._buildTopBarPage(window, settings);
        this._buildDockPage(window, settings);
        this._buildWidgetsPage(window, settings);
    }

    _buildTopBarPage(window, settings) {
        const page = new Adw.PreferencesPage({
            title: _('TopBar'),
            icon_name: 'view-grid-symbolic',
        });
        window.add(page);

        // --- GROUP 1: DISEÑO Y APARIENCIA ---
        const designGroup = new Adw.PreferencesGroup({
            title: _('Diseño y Apariencia'),
            description: _('Personaliza el estilo visual, desenfoque y dimensiones de la barra.'),
        });
        page.add(designGroup);

        // Barra flotante
        const floatingRow = new Adw.SwitchRow({
            title: _('Barra flotante'),
            subtitle: _('Muestra la barra con esquinas redondeadas y márgenes flotantes.'),
        });
        settings.bind('floating-bar', floatingRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        designGroup.add(floatingRow);

        // Efecto Blur
        const blurRow = new Adw.SwitchRow({
            title: _('Efecto Blur (Vidrio esmerilado)'),
            subtitle: _('Aplica desenfoque de fondo al estilo de macOS.'),
        });
        settings.bind('bar-blur', blurRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        designGroup.add(blurRow);

        // Radio de blur
        const blurRadiusRow = new Adw.SpinRow({
            title: _('Radio del Blur (px)'),
            subtitle: _('Intensidad del efecto de desenfoque.'),
            adjustment: new Gtk.Adjustment({
                lower: 8,
                upper: 64,
                step_increment: 2,
                page_increment: 4,
                value: settings.get_int('bar-blur-radius'),
            }),
        });
        settings.bind('bar-blur-radius', blurRadiusRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        designGroup.add(blurRadiusRow);

        // Altura de la barra
        const heightRow = new Adw.SpinRow({
            title: _('Altura de la barra (px)'),
            subtitle: _('Altura vertical de la barra superior.'),
            adjustment: new Gtk.Adjustment({
                lower: 26,
                upper: 52,
                step_increment: 2,
                page_increment: 4,
                value: settings.get_int('bar-height'),
            }),
        });
        settings.bind('bar-height', heightRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        designGroup.add(heightRow);

        // Opacidad del fondo
        const opacityRow = new Adw.SpinRow({
            title: _('Opacidad del fondo (%)'),
            subtitle: _('Nivel de transparencia del fondo de la barra (recomendado 55%-75% para blur).'),
            adjustment: new Gtk.Adjustment({
                lower: 10,
                upper: 100,
                step_increment: 5,
                page_increment: 10,
                value: settings.get_int('bar-opacity'),
            }),
        });
        settings.bind('bar-opacity', opacityRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        designGroup.add(opacityRow);

        // Estilo de color
        const colorModel = new Gtk.StringList();
        colorModel.append(_('Automático (Según el sistema)'));
        colorModel.append(_('Oscuro'));
        colorModel.append(_('Claro'));
        colorModel.append(_('Negro'));
        colorModel.append(_('Personalizado'));

        const colorMap = ['auto', 'dark', 'light', 'black', 'custom'];
        const currentColor = settings.get_string('bar-color') || 'auto';
        let currentIdx = colorMap.indexOf(currentColor);
        if (currentIdx === -1) currentIdx = 0;

        const colorRow = new Adw.ComboRow({
            title: _('Color del tema'),
            subtitle: _('Elige entre automático (según modo claro/oscuro de GNOME), temas fijos o personalizado.'),
            model: colorModel,
            selected: currentIdx,
        });

        colorRow.connect('notify::selected', () => {
            const selected = colorMap[colorRow.selected] || 'auto';
            settings.set_string('bar-color', selected);
            customColorRow.set_visible(selected === 'custom');
        });
        designGroup.add(colorRow);

        // Color personalizado con selector nativo
        const initialHex = settings.get_string('bar-custom-color') || '#18181c';
        const customColorRow = new Adw.ActionRow({
            title: _('Color personalizado'),
            subtitle: _('Haz clic para elegir el tono del fondo.'),
            visible: currentColor === 'custom',
        });

        const colorButton = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({
                title: _('Seleccionar Color de la Barra'),
                with_alpha: false,
            }),
            valign: Gtk.Align.CENTER,
        });

        const initialRgba = new Gdk.RGBA();
        initialRgba.parse(initialHex);
        colorButton.set_rgba(initialRgba);

        colorButton.connect('notify::rgba', () => {
            const rgba = colorButton.get_rgba();
            const hex = this._rgbaToHex(rgba);
            settings.set_string('bar-custom-color', hex);
        });

        customColorRow.add_suffix(colorButton);
        customColorRow.activatable_widget = colorButton;
        designGroup.add(customColorRow);

        // --- GROUP: COMPORTAMIENTO Y OCULTACIÓN ---
        const behaviorGroup = new Adw.PreferencesGroup({
            title: _('Comportamiento y Ocultación'),
            description: _('Configura cómo reacciona la barra superior ante ventanas y aplicaciones.'),
        });
        page.add(behaviorGroup);

        // Ocultar con pantalla completa y ventanas maximizadas
        const autohideRow = new Adw.SwitchRow({
            title: _('Ocultar automáticamente con pantalla completa y ventanas maximizadas'),
            subtitle: _('Oculta la barra cuando una ventana esté maximizada o en pantalla completa, revelándola al pasar el cursor por el borde superior.'),
        });
        settings.bind('autohide-in-fullscreen-or-maximized', autohideRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(autohideRow);

        // --- GROUP 2: ELEMENTOS Y CONTROLES ---
        const elementsGroup = new Adw.PreferencesGroup({
            title: _('Elementos y Controles'),
            description: _('Activa o desactiva widgets individuales en la barra.'),
        });
        page.add(elementsGroup);

        // Menú Fedora / Sistema
        const systemMenuRow = new Adw.SwitchRow({
            title: _('Menú de Sistema Fedora (Izquierda)'),
            subtitle: _('Botón con logo de Fedora para accesos rápidos, reinicio y apagado seguro.'),
        });
        settings.bind('show-system-menu', systemMenuRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(systemMenuRow);

        // Aplicación activa
        const activeAppRow = new Adw.SwitchRow({
            title: _('Aplicación activa'),
            subtitle: _('Muestra el nombre e icono de la ventana enfocada con su menú de opciones.'),
        });
        settings.bind('show-active-app', activeAppRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(activeAppRow);

        // Spotlight Buscador de archivos
        const spotlightRow = new Adw.SwitchRow({
            title: _('Buscador Spotlight (Lupa)'),
            subtitle: _('Buscador flotante de archivos, carpetas y apps con botón para abrir en Nautilus.'),
        });
        settings.bind('show-spotlight', spotlightRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(spotlightRow);

        // Wi-Fi
        const wifiRow = new Adw.SwitchRow({
            title: _('Indicador de Wi-Fi'),
            subtitle: _('Muestra el estado de la conexión Wi-Fi.'),
        });
        settings.bind('show-wifi', wifiRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(wifiRow);

        // Ethernet
        const ethernetRow = new Adw.SwitchRow({
            title: _('Sección Ethernet'),
            subtitle: _('Muestra los controles de Ethernet (conectar/desconectar, detalles y perfiles cableados) en el menú de red.'),
        });
        settings.bind('show-ethernet', ethernetRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(ethernetRow);

        // Bluetooth
        const btRow = new Adw.SwitchRow({
            title: _('Indicador de Bluetooth'),
            subtitle: _('Muestra si el adaptador Bluetooth está activo o conectado.'),
        });
        settings.bind('show-bluetooth', btRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(btRow);

        // Volumen y Audio
        const volumeRow = new Adw.SwitchRow({
            title: _('Control de Volumen y Audio'),
            subtitle: _('Muestra el icono de volumen para controlar audio, micrófono y dispositivos.'),
        });
        settings.bind('show-volume', volumeRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(volumeRow);

        // Batería con porcentaje
        const batteryRow = new Adw.SwitchRow({
            title: _('Batería con porcentaje'),
            subtitle: _('Muestra el icono de la batería y su porcentaje numérico en vivo.'),
        });
        settings.bind('show-battery', batteryRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(batteryRow);

        // Centro de Notificaciones
        const notificationsRow = new Adw.SwitchRow({
            title: _('Centro de Notificaciones'),
            subtitle: _('Muestra el centro de notificaciones al hacer clic en la fecha y hora.'),
        });
        settings.bind('show-notifications', notificationsRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(notificationsRow);

        // Centro de Control
        const controlCenterRow = new Adw.SwitchRow({
            title: _('Centro de Control (Icono de sliders)'),
            subtitle: _('Abre el panel rápido de ajustes de GNOME.'),
        });
        settings.bind('show-control-center', controlCenterRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(controlCenterRow);

        // Reloj y Fecha (Esquina derecha)
        const clockRow = new Adw.SwitchRow({
            title: _('Reloj y Calendario (Esquina derecha)'),
            subtitle: _('Muestra la fecha y hora en el extremo derecho e interactúa con el calendario.'),
        });
        settings.bind('show-clock', clockRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        elementsGroup.add(clockRow);

        // Formato del reloj
        const clockFormatRow = new Adw.EntryRow({
            title: _('Formato de fecha y hora'),
            text: settings.get_string('clock-format') || '%a %d %b  %H:%M',
        });
        clockFormatRow.connect('changed', () => {
            settings.set_string('clock-format', clockFormatRow.text.trim() || '%a %d %b  %H:%M');
        });
        elementsGroup.add(clockFormatRow);
    }

    _buildDockPage(window, settings) {
        // Preferences Page
        const page = new Adw.PreferencesPage({
            title: _('Dock'),
            icon_name: 'view-paged-symbolic',
        });
        window.add(page);

        // --- GROUP 1: DIMENSIONS & WAVE EFFECT ---
        const appearanceGroup = new Adw.PreferencesGroup({
            title: _('Dimensiones y Efecto de Ola (Magnificación)'),
            description: _('Personaliza las dimensiones, relleno y la animación de ola al pasar el ratón.'),
        });
        page.add(appearanceGroup);

        // Base Icon Size
        const iconSizeRow = Adw.SpinRow.new_with_range(28, 64, 2);
        iconSizeRow.title = _('Tamaño base de los iconos (px)');
        iconSizeRow.subtitle = _('Tamaño estándar compacto del dock (por defecto: 40px).');
        settings.bind('icon-size', iconSizeRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(iconSizeRow);

        // Magnification Scale
        const scaleRow = Adw.SpinRow.new_with_range(1.1, 2.0, 0.05);
        scaleRow.title = _('Escala de magnificación (Ola)');
        scaleRow.subtitle = _('Factor máximo de aumento al pasar el ratón (por defecto: 1.45x).');
        scaleRow.digits = 2;
        settings.bind('magnification-scale', scaleRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(scaleRow);

        // Wave Radius
        const waveRadiusRow = Adw.SpinRow.new_with_range(60, 240, 10);
        waveRadiusRow.title = _('Radio de propagación de la ola (px)');
        waveRadiusRow.subtitle = _('Distancia alrededor del ratón en la que los iconos vecinos responden (por defecto: 130px).');
        settings.bind('wave-radius', waveRadiusRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(waveRadiusRow);

        // Dock Padding (spacing between dock border and icons)
        const paddingRow = Adw.SpinRow.new_with_range(2, 20, 1);
        paddingRow.title = _('Relleno interior del dock (padding px)');
        paddingRow.subtitle = _('Espaciado entre el borde del dock y los iconos.');
        settings.bind('dock-padding', paddingRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(paddingRow);

        // Corner Radius
        const radiusRow = Adw.SpinRow.new_with_range(0, 40, 2);
        radiusRow.title = _('Radio de las esquinas (px)');
        radiusRow.subtitle = _('Curvatura de los bordes del dock (0px cuadrado, 20px estándar, 32px píldora).');
        settings.bind('dock-border-radius', radiusRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(radiusRow);

        // Bottom Margin
        const marginRow = Adw.SpinRow.new_with_range(0, 30, 2);
        marginRow.title = _('Separación del borde inferior (px)');
        marginRow.subtitle = _('Margen entre el dock y la parte inferior de la pantalla.');
        settings.bind('dock-bottom-margin', marginRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        appearanceGroup.add(marginRow);

        // --- GROUP 2: COLOR, TRANSPARENCY & BLUR ---
        const colorGroup = new Adw.PreferencesGroup({
            title: _('Color, Transparencia y Estilo Visual'),
            description: _('Personaliza el fondo, la opacidad, los bordes y el color personalizado.'),
        });
        page.add(colorGroup);

        // Dock Color Theme
        const colorModel = new Gtk.StringList();
        colorModel.append(_('Automático (Según el sistema)'));
        colorModel.append(_('Oscuro (macOS Dark)'));
        colorModel.append(_('Claro (macOS Light)'));
        colorModel.append(_('Negro puro'));
        colorModel.append(_('Personalizado'));

        const colorMap = ['auto', 'dark', 'light', 'black', 'custom'];
        const currentColor = settings.get_string('dock-color') || 'auto';
        let currentIdx = colorMap.indexOf(currentColor);
        if (currentIdx === -1) currentIdx = 0;

        const colorRow = new Adw.ComboRow({
            title: _('Tema de color del dock'),
            subtitle: _('Elige entre automático (según el sistema), temas fijos o personalizado.'),
            model: colorModel,
            selected: currentIdx,
        });

        colorGroup.add(colorRow);

        // Custom Color with Wheel Dialog Button
        const colorDialog = new Gtk.ColorDialog({
            title: _('Seleccionar Color Personalizado'),
            with_alpha: false,
        });

        const colorDialogButton = new Gtk.ColorDialogButton({
            dialog: colorDialog,
            valign: Gtk.Align.CENTER,
        });

        const initialRgba = new Gdk.RGBA();
        const savedHex = settings.get_string('dock-custom-color') || '#18181c';
        initialRgba.parse(savedHex);
        colorDialogButton.set_rgba(initialRgba);

        colorDialogButton.connect('notify::rgba', () => {
            const rgba = colorDialogButton.get_rgba();
            const r = Math.round(rgba.red * 255).toString(16).padStart(2, '0');
            const g = Math.round(rgba.green * 255).toString(16).padStart(2, '0');
            const b = Math.round(rgba.blue * 255).toString(16).padStart(2, '0');
            const hex = `#${r}${g}${b}`;
            settings.set_string('dock-custom-color', hex);
        });

        const customColorRow = new Adw.ActionRow({
            title: _('Color personalizado (Círculo de colores)'),
            subtitle: _('Haz clic para abrir el círculo de colores interactivo y elegir tu tono.'),
        });
        customColorRow.add_suffix(colorDialogButton);
        customColorRow.activatable_widget = colorDialogButton;
        customColorRow.visible = (currentColor === 'custom');
        colorGroup.add(customColorRow);

        colorRow.connect('notify::selected', () => {
            const chosen = colorMap[colorRow.selected] || 'auto';
            settings.set_string('dock-color', chosen);
            customColorRow.visible = (chosen === 'custom');
        });

        // Dock Opacity
        const opacityRow = Adw.SpinRow.new_with_range(0, 100, 5);
        opacityRow.title = _('Opacidad del fondo (%)');
        opacityRow.subtitle = _('Nivel de transparencia del dock (0% transparente, 100% opaco).');
        settings.bind('dock-opacity', opacityRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        colorGroup.add(opacityRow);

        // Border Opacity
        const borderOpacityRow = Adw.SpinRow.new_with_range(0, 100, 5);
        borderOpacityRow.title = _('Opacidad del borde (%)');
        borderOpacityRow.subtitle = _('Intensidad del contorno luminoso del dock.');
        settings.bind('dock-border-opacity', borderOpacityRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        colorGroup.add(borderOpacityRow);

        // Blur Toggle
        const blurRow = new Adw.SwitchRow({
            title: _('Efecto de desenfoque experimental (Blur)'),
            subtitle: _('Aplica desenfoque detrás del dock (puede mostrar esquinas oscuras según el tema).'),
        });
        settings.bind('dock-blur', blurRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        colorGroup.add(blurRow);

        // Blur Radius
        const blurRadiusRow = Adw.SpinRow.new_with_range(5, 60, 5);
        blurRadiusRow.title = _('Radio de desenfoque (px)');
        blurRadiusRow.subtitle = _('Intensidad del efecto de desenfoque de fondo.');
        settings.bind('dock-blur-radius', blurRadiusRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        colorGroup.add(blurRadiusRow);

        // --- GROUP 3: BEHAVIOR & INTEGRATION ---
        const behaviorGroup = new Adw.PreferencesGroup({
            title: _('Elementos y Comportamiento'),
            description: _('Activa o desactiva elementos visuales y la integración con GNOME.'),
        });
        page.add(behaviorGroup);

        // Replace GNOME Overview Dash
        const replaceDashRow = new Adw.SwitchRow({
            title: _('Reemplazar el dock nativo de GNOME'),
            subtitle: _('Oculta el dash original de GNOME al presionar la tecla Super para usar este dock.'),
        });
        settings.bind('hide-overview-dash', replaceDashRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(replaceDashRow);

        // Auto-hide in fullscreen or maximized
        const autoHideRow = new Adw.SwitchRow({
            title: _('Ocultar automáticamente en pantalla completa o maximizado'),
            subtitle: _('Oculta el dock cuando una ventana está en pantalla completa o maximizada y lo muestra al pasar el ratón por el borde inferior.'),
        });
        settings.bind('autohide-in-fullscreen', autoHideRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(autoHideRow);

        // Show App Drawer
        const appDrawerRow = new Adw.SwitchRow({
            title: _('Mostrar cajón de aplicaciones'),
            subtitle: _('Muestra el icono del lanzador de aplicaciones (App Drawer) en el dock.'),
        });
        settings.bind('show-apps-drawer', appDrawerRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(appDrawerRow);

        // Show User Avatar
        const userAvatarRow = new Adw.SwitchRow({
            title: _('Mostrar foto de usuario'),
            subtitle: _('Muestra el avatar circular del usuario a la izquierda del botón de aplicaciones.'),
        });
        settings.bind('show-user-avatar', userAvatarRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(userAvatarRow);

        // Show Mounts
        const mountsRow = new Adw.SwitchRow({
            title: _('Mostrar discos y dispositivos conectados'),
            subtitle: _('Muestra memorias USB, discos externos y particiones montadas con opción de expulsar.'),
        });
        settings.bind('show-mounts', mountsRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(mountsRow);

        // Show Running Apps
        const runningRow = new Adw.SwitchRow({
            title: _('Mostrar aplicaciones en ejecución'),
            subtitle: _('Incluye en el dock las aplicaciones abiertas aunque no estén fijadas.'),
        });
        settings.bind('show-running', runningRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(runningRow);

        // Show Trash
        const trashRow = new Adw.SwitchRow({
            title: _('Mostrar papelera en el dock'),
            subtitle: _('Muestra el icono interactivo de la papelera con el tema de iconos del sistema.'),
        });
        settings.bind('show-trash', trashRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(trashRow);

        // --- GROUP 4: FAVORITE APPS MANAGER ---
        const favSettings = new Gio.Settings({ schema_id: 'org.gnome.shell' });
        const favGroup = new Adw.PreferencesGroup({
            title: _('Aplicaciones Fijadas en el Dock'),
            description: _('Gestiona las aplicaciones fijadas. Para cambiar el orden, mantén presionado un icono y arrástralo directamente en el dock.'),
        });
        page.add(favGroup);

        // Expander to add new apps
        const addExpander = new Adw.ExpanderRow({
            title: _('➕ Añadir aplicación al Dock'),
            subtitle: _('Selecciona una aplicación de la lista instalada para fijarla.'),
        });
        favGroup.add(addExpander);

        const updateFavoritesList = () => {
            const favorites = favSettings.get_strv('favorite-apps') || [];

            if (favGroup._rows) {
                for (const row of favGroup._rows)
                    favGroup.remove(row);
            }
            favGroup._rows = [];

            for (let i = 0; i < favorites.length; i++) {
                const appId = favorites[i];
                const appInfo = DesktopAppInfo ? DesktopAppInfo.new(appId) : Gio.DesktopAppInfo.new(appId);
                const title = appInfo ? appInfo.get_name() : appId;

                const row = new Adw.ActionRow({
                    title: title,
                    subtitle: appId,
                });

                if (appInfo) {
                    const icon = appInfo.get_icon();
                    if (icon) {
                        const img = Gtk.Image.new_from_gicon(icon);
                        img.pixel_size = 28;
                        row.add_prefix(img);
                    }
                }

                // Delete / Unpin button ONLY (reordering is done by hold & drag on the dock)
                const removeBtn = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat', 'destructive-action'],
                    tooltip_text: _('Desfijar del Dock'),
                });
                removeBtn.connect('clicked', () => {
                    const arr = favorites.filter(id => id !== appId);
                    favSettings.set_strv('favorite-apps', arr);
                });
                row.add_suffix(removeBtn);

                favGroup.add(row);
                favGroup._rows.push(row);
            }

            // Populate add expander
            const allApps = Gio.AppInfo.get_all()
                .filter(info => info && info.should_show() && !favorites.includes(info.get_id()))
                .sort((a, b) => a.get_name().localeCompare(b.get_name()));

            if (addExpander._rows) {
                for (const row of addExpander._rows)
                    addExpander.remove(row);
            }
            addExpander._rows = [];

            for (const appInfo of allApps) {
                const id = appInfo.get_id();
                const row = new Adw.ActionRow({
                    title: appInfo.get_name(),
                    subtitle: id,
                });

                const icon = appInfo.get_icon();
                if (icon) {
                    const img = Gtk.Image.new_from_gicon(icon);
                    img.pixel_size = 24;
                    row.add_prefix(img);
                }

                const addBtn = new Gtk.Button({
                    icon_name: 'list-add-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat', 'suggested-action'],
                    tooltip_text: _('Fijar en el Dock'),
                });

                addBtn.connect('clicked', () => {
                    const arr = [...favorites];
                    if (!arr.includes(id)) {
                        arr.push(id);
                        favSettings.set_strv('favorite-apps', arr);
                    }
                });

                row.add_suffix(addBtn);
                addExpander.add_row(row);
                addExpander._childRows = addExpander._childRows || [];
                addExpander._childRows.push(row);
            }
        };

        favSettings.connect('changed::favorite-apps', () => {
            updateFavoritesList();
        });

        updateFavoritesList();
    }

    _buildWidgetsPage(window, settings) {
        const page = new Adw.PreferencesPage({
            title: _('Widgets'),
            icon_name: 'video-display-symbolic',
        });
        window.add(page);

        const widgetsGroup = new Adw.PreferencesGroup({
            title: _('Widgets de escritorio'),
            description: _('Añade widgets al escritorio al estilo macOS. Se muestran en la parte derecha del escritorio, detrás de las ventanas.'),
        });
        page.add(widgetsGroup);

        const transparencyRow = new Adw.SwitchRow({
            title: _('Transparencia de los widgets'),
            subtitle: _('Usa tarjetas translúcidas tipo vidrio; desactívalo para un fondo sólido.'),
        });
        settings.bind('widget-transparency', transparencyRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        widgetsGroup.add(transparencyRow);

        const systemMonitorRow = new Adw.SwitchRow({
            title: _('Monitor del sistema'),
            subtitle: _('Muestra el uso de CPU, GPU, memoria RAM y espacio en disco.'),
        });
        settings.bind('widget-system-monitor', systemMonitorRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        widgetsGroup.add(systemMonitorRow);

        const calendarRow = new Adw.SwitchRow({
            title: _('Calendario'),
            subtitle: _('Muestra un calendario mensual con el día actual resaltado.'),
        });
        settings.bind('widget-calendar', calendarRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        widgetsGroup.add(calendarRow);

        const weatherRow = new Adw.SwitchRow({
            title: _('Clima'),
            subtitle: _('Muestra temperatura, condición, humedad y viento con ubicación automática (requiere internet).'),
        });
        settings.bind('widget-weather', weatherRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        widgetsGroup.add(weatherRow);

        const imageRow = new Adw.SwitchRow({
            title: _('Widget de imágenes'),
            subtitle: _('Muestra una o más imágenes en el escritorio; cambia automáticamente y se puede redimensionar desde la esquina inferior derecha.'),
        });
        settings.bind('widget-images', imageRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        widgetsGroup.add(imageRow);

        const intervalRow = new Adw.SpinRow({
            title: _('Tiempo entre imágenes (segundos)'),
            subtitle: _('Solo se aplica cuando hay más de una imagen seleccionada.'),
            adjustment: new Gtk.Adjustment({
                lower: 3,
                upper: 120,
                step_increment: 1,
                page_increment: 5,
                value: settings.get_int('widget-image-interval') || 10,
            }),
        });
        settings.bind('widget-image-interval', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        widgetsGroup.add(intervalRow);

        const imagesExpander = new Adw.ExpanderRow({
            title: _('Imágenes del widget'),
            subtitle: _('Añade una o varias imágenes. Si hay varias se cambiarán automáticamente.'),
            expanded: true,
        });
        widgetsGroup.add(imagesExpander);

        const addImageRow = new Adw.ActionRow({
            title: _('Añadir imágenes...'),
            activatable: true,
        });
        const addImageBtn = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
            tooltip_text: _('Seleccionar imágenes'),
        });
        addImageRow.add_suffix(addImageBtn);
        addImageRow.activatable_widget = addImageBtn;
        imagesExpander.add_row(addImageRow);

        addImageBtn.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({
                title: _('Seleccionar imágenes'),
            });
            dialog.open_multiple(window, null, (dlg, res) => {
                let files;
                try {
                    files = dlg.open_multiple_finish(res);
                } catch (e) {
                    return;
                }

                const current = settings.get_strv('widget-image-paths') || [];
                const additions = [];
                try {
                    const n = files?.get_n_items?.() || 0;
                    for (let i = 0; i < n; i++) {
                        const file = files.get_item(i);
                        const uri = typeof file?.get_uri === 'function' ? file.get_uri() : null;
                        if (uri && !current.includes(uri) && !additions.includes(uri))
                            additions.push(uri);
                    }
                } catch (e) {
                    // ignore
                }
                if (additions.length > 0)
                    settings.set_strv('widget-image-paths', [...current, ...additions]);
            });
        });

        const imageRows = [];
        const refreshImageRows = () => {
            for (const row of imageRows) {
                try { imagesExpander.remove(row); } catch (e) {}
            }
            imageRows.length = 0;

            const uris = settings.get_strv('widget-image-paths') || [];
            for (const uri of uris) {
                let title = uri;
                try {
                    title = Gio.File.new_for_uri(uri).get_basename() || uri;
                } catch (e) {
                    // ignore
                }
                const row = new Adw.ActionRow({
                    title,
                    subtitle: uri,
                });
                const removeBtn = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat', 'destructive-action'],
                    tooltip_text: _('Quitar imagen'),
                });
                removeBtn.connect('clicked', () => {
                    const next = (settings.get_strv('widget-image-paths') || [])
                        .filter(u => u !== uri);
                    settings.set_strv('widget-image-paths', next);
                });
                row.add_suffix(removeBtn);
                imagesExpander.add_row(row);
                imageRows.push(row);
            }
        };

        const imageSettingsId = settings.connect('changed::widget-image-paths', refreshImageRows);
        window.connect('close-request', () => {
            try { settings.disconnect(imageSettingsId); } catch (e) {}
            return false;
        });
        refreshImageRows();
    }

    _rgbaToHex(rgba) {
        const r = Math.round(rgba.red * 255).toString(16).padStart(2, '0');
        const g = Math.round(rgba.green * 255).toString(16).padStart(2, '0');
        const b = Math.round(rgba.blue * 255).toString(16).padStart(2, '0');
        return `#${r}${g}${b}`;
    }
}
