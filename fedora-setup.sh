#!/usr/bin/env bash
# ==============================================================================
# Fedora Setup - GNOME personalization helper
#
# Turns a fresh Fedora GNOME install into a comfortable daily driver:
#   - Reports the current GNOME extensions and their compatibility
#   - Installs Papirus-Dark icons
#   - Installs the Bibata Modern Ice cursor theme
#   - Reduces GNOME's interface scale so the UI is less oversized
#   - Copies the wallpapers to ~/Pictures/wallpaper and sets Default.* as the
#     desktop background
#   - Installs the JetBrainsMono Nerd Font (terminal-only, Bold 10 pt)
#   - Installs Fastfetch and areofyl/fetch for a true 3D animated Fedora logo
#   - Makes Super open the application grid and Super+Space open GNOME's
#     workspace overview
#   - Adds an Omarchy-inspired Bash environment: Starship, history, smart
#     completion, aliases and modern CLI tools
#
# Usage:
#   ./fedora-setup.sh                 # Interactive menu
#   ./fedora-setup.sh all             # Run the full personalization
#   ./fedora-setup.sh check           # Diagnose GNOME extensions only
#   ./fedora-setup.sh icons           # Papirus-Dark
#   ./fedora-setup.sh wallpaper       # Copy wallpapers and set Default.*
#   ./fedora-setup.sh font            # JetBrainsMono Nerd Font
#   ./fedora-setup.sh keybindings     # Super / workspace shortcuts
#   ./fedora-setup.sh shell           # Starship + Bash environment
#   ./fedora-setup.sh restore         # Restore GNOME keybindings
#
# The script is idempotent: it can be re-run safely. Existing files are backed
# up before being replaced.
# ==============================================================================
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || pwd)"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
BASHRC_D="$HOME/.bashrc.d"
FONT_DIR="$DATA_HOME/fonts/JetBrainsMonoNerdFont"
STARSHIP_CONFIG="$CONFIG_HOME/starship.toml"
INPUTRC="$HOME/.inputrc"
TOPBAR_SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/MyTopBar@demonc/schemas"

NERD_FONT_URL="https://github.com/ryanoasis/nerd-fonts/releases/download/v3.5.1/JetBrainsMono.zip"
STARSHIP_INSTALL_URL="https://starship.rs/install.sh"
PAPIRUS_REPO="https://github.com/PapirusDevelopmentTeam/papirus-icon-theme.git"
WALLPAPER_RAW_BASE="https://raw.githubusercontent.com/MrDemonc/Fedora-Extensions/main/wallpapers"
CURSOR_THEME="Bibata-Modern-Ice"
CURSOR_URL="https://github.com/ful1e5/Bibata_Cursor/releases/download/v2.0.7/Bibata-Modern-Ice.tar.xz"
INTERFACE_SCALE_FACTOR="0.9"
INTERFACE_SCALE_BACKUP="$CONFIG_HOME/fedora-setup/interface-scale.backup"
ARDIA_WRAPPER="$HOME/.local/bin/ardia-gnome-scale"
ARDIA_DESKTOP="$DATA_HOME/applications/ardia.desktop"
FASTFETCH_VERSION="2.72.0"
FASTFETCH_CONFIG="$CONFIG_HOME/fastfetch/config.jsonc"
FASTFETCH_WRAPPER="$HOME/.local/bin/fastfetch-3d"
FETCH_REPO_URL="https://github.com/areofyl/fetch.git"
FETCH_CONFIG="$CONFIG_HOME/fetch/config"
FETCH_BIN="$HOME/.local/bin/fetch"

REQUIRED_EXTENSIONS=("MyTopBar@demonc" "MyDock@demonc")
APP_VIEW_EXT_UUID="start-overlay-in-application-view@Hex_cz"
APP_VIEW_EXT_PK=5040
SHELL_PACKAGES=(bash-completion fzf zoxide eza bat ripgrep fd-find curl unzip fontconfig)

MANAGED_BEGIN="# >>> fedora-setup >>>"
MANAGED_END="# <<< fedora-setup <<<"

ASSUME_YES=0

export PATH="$HOME/.local/bin:$HOME/bin:$PATH"

# ------------------------------------------------------------------------------
# Output helpers
# ------------------------------------------------------------------------------
if [[ -t 1 ]]; then
    BOLD="$(printf '\033[1m')"
    GREEN="$(printf '\033[0;32m')"
    BLUE="$(printf '\033[0;34m')"
    YELLOW="$(printf '\033[1;33m')"
    RED="$(printf '\033[0;31m')"
    CYAN="$(printf '\033[0;36m')"
    RESET="$(printf '\033[0m')"
else
    BOLD="" GREEN="" BLUE="" YELLOW="" RED="" CYAN="" RESET=""
fi

info()    { printf '%b\n' "${BLUE}[*]${RESET} $*"; }
ok()      { printf '%b\n' "${GREEN}[✓]${RESET} $*"; }
warn()    { printf '%b\n' "${YELLOW}[!]${RESET} $*" >&2; }
error()   { printf '%b\n' "${RED}[✗]${RESET} $*" >&2; }
section() { printf '\n%b\n' "${CYAN}${BOLD}--> $*${RESET}"; }

have() { command -v "$1" >/dev/null 2>&1; }

version_ge() {
    # version_ge <installed> <required>
    printf '%s\n%s\n' "$2" "$1" | sort -V -C
}

run_sudo() {
    if [[ "${EUID}" -eq 0 ]]; then
        "$@"
    else
        sudo "$@"
    fi
}

confirm() {
    local prompt="$1" default="${2:-Y}" answer
    if [[ "$ASSUME_YES" -eq 1 ]]; then
        return 0
    fi
    if [[ -t 0 ]]; then
        read -r -p "$prompt " answer
    elif [[ -e /dev/tty ]]; then
        read -r -p "$prompt " answer < /dev/tty
    else
        answer="$default"
    fi
    answer="${answer:-$default}"
    [[ "$answer" =~ ^[YySs]$ ]]
}

backup_file() {
    local file="$1" stamp destination
    [[ -e "$file" ]] || return 0
    stamp="$(date +%Y%m%d-%H%M%S)"
    destination="${file}.bak.${stamp}"
    if cp -a -- "$file" "$destination"; then
        info "Backup created: $destination"
    else
        warn "Could not back up $file"
    fi
}

# write_config <destination> ; content is read from stdin
write_config() {
    local destination="$1" temporary
    temporary="$(mktemp)" || return 1
    cat > "$temporary"
    mkdir -p "$(dirname -- "$destination")" || { rm -f "$temporary"; return 1; }

    if [[ -f "$destination" ]] && cmp -s "$temporary" "$destination"; then
        rm -f "$temporary"
        return 0
    fi

    if [[ -f "$destination" ]]; then
        backup_file "$destination"
    fi

    install -m 0644 -- "$temporary" "$destination" || { rm -f "$temporary"; return 1; }
    rm -f "$temporary"
}

# append_managed_block <file> ; block is read from stdin
append_managed_block() {
    local file="$1" block
    block="$(cat)"
    mkdir -p "$(dirname -- "$file")" || return 1
    touch "$file" || return 1

    if grep -qF "$MANAGED_BEGIN" "$file" 2>/dev/null; then
        python3 - "$file" "$MANAGED_BEGIN" "$MANAGED_END" "$block" <<'PY'
import sys

path, begin, end, block = sys.argv[1:5]
with open(path, "r", encoding="utf-8") as handle:
    text = handle.read()

start = text.index(begin)
stop = text.index(end, start) + len(end)
updated = text[:start] + begin + "\n" + block.strip("\n") + "\n" + end + text[stop:]

with open(path, "w", encoding="utf-8") as handle:
    handle.write(updated)
PY
    else
        [[ -s "$file" ]] && backup_file "$file"
        {
            printf '\n%s\n' "$MANAGED_BEGIN"
            printf '%s\n' "$block"
            printf '%s\n' "$MANAGED_END"
        } >> "$file"
    fi
}

ensure_dnf_packages() {
    local -a missing=()
    local package

    if ! have dnf; then
        warn "dnf was not found. This helper targets Fedora Linux."
        return 1
    fi

    for package in "$@"; do
        rpm -q "$package" >/dev/null 2>&1 || missing+=("$package")
    done

    ((${#missing[@]} == 0)) && return 0

    info "Installing packages: ${missing[*]}"
    run_sudo dnf install -y "${missing[@]}"
}

gnome_shell_major() {
    gnome-shell --version 2>/dev/null | grep -oE '[0-9]+' | head -n 1
}

# ------------------------------------------------------------------------------
# Environment / extension diagnostics
# ------------------------------------------------------------------------------
check_environment() {
    section "Environment"

    if [[ -r /etc/os-release ]]; then
        # shellcheck disable=SC1091
        . /etc/os-release
        info "Distribution : ${PRETTY_NAME:-Fedora Linux}"
    else
        info "Distribution : unknown"
    fi

    info "GNOME Shell  : $(gnome-shell --version 2>/dev/null || echo 'not found')"
    info "Session      : ${XDG_SESSION_TYPE:-unknown} (${XDG_CURRENT_DESKTOP:-unknown})"
    info "Bash         : ${BASH_VERSION}"
}

extension_metadata_path() {
    local uuid="$1"
    local user_path="$HOME/.local/share/gnome-shell/extensions/$uuid/metadata.json"
    local system_path="/usr/share/gnome-shell/extensions/$uuid/metadata.json"

    if [[ -f "$user_path" ]]; then
        printf '%s\n' "$user_path"
    elif [[ -f "$system_path" ]]; then
        printf '%s\n' "$system_path"
    fi
}

extension_compatible() {
    local metadata="$1" major="$2"
    python3 - "$metadata" "$major" <<'PY' 2>/dev/null
import json
import sys

try:
    with open(sys.argv[1], "r", encoding="utf-8") as handle:
        data = json.load(handle)
    versions = {str(item) for item in data.get("shell-version", [])}
    print("yes" if sys.argv[2] in versions else "no")
except Exception:
    print("?")
PY
}

enable_extension_uuid() {
    local uuid="$1"
    python3 - "$uuid" <<'PY' 2>/dev/null
import ast
import subprocess
import sys

uuid = sys.argv[1]
try:
    current = subprocess.check_output(
        ["gsettings", "get", "org.gnome.shell", "enabled-extensions"],
        text=True,
    ).strip()
    enabled = ast.literal_eval(current)
    if uuid not in enabled:
        enabled.append(uuid)
        subprocess.check_call(
            ["gsettings", "set", "org.gnome.shell", "enabled-extensions", str(enabled)]
        )
except Exception:
    raise SystemExit(1)
PY
    gnome-extensions enable "$uuid" 2>/dev/null || true
}

extension_is_installed() {
    local uuid="$1"
    gnome-extensions list 2>/dev/null | grep -qxF "$uuid" && return 0
    [[ -f "$HOME/.local/share/gnome-shell/extensions/$uuid/metadata.json" ]] && return 0
    [[ -f "/usr/share/gnome-shell/extensions/$uuid/metadata.json" ]] && return 0
    return 1
}

install_app_view_extension() {
    if ! have gnome-extensions; then
        warn "gnome-extensions is missing; cannot install the application-view extension."
        return 1
    fi

    if ! extension_is_installed "$APP_VIEW_EXT_UUID"; then
        local major info_json download_path archive
        major="$(gnome_shell_major)"
        info "Installing '$APP_VIEW_EXT_UUID' (Super opens the application grid)..."

        info_json="$(curl -fsSL \
            "https://extensions.gnome.org/extension-info/?pk=${APP_VIEW_EXT_PK}&shell_version=${major}" \
            2>/dev/null)" || {
            warn "Could not query extensions.gnome.org."
            return 1
        }

        download_path="$(python3 -c \
            'import json,sys; print(json.load(sys.stdin).get("download_url", ""))' \
            <<<"$info_json" 2>/dev/null)" || true

        if [[ -z "$download_path" ]]; then
            warn "No compatible extension release was found for GNOME Shell $major."
            return 1
        fi

        archive="$(mktemp --suffix=.zip)" || return 1
        if curl -fL "https://extensions.gnome.org${download_path}" -o "$archive"; then
            gnome-extensions install --force "$archive" || {
                rm -f "$archive"
                warn "The application-view extension could not be installed."
                return 1
            }
        else
            rm -f "$archive"
            warn "The application-view extension could not be downloaded."
            return 1
        fi
        rm -f "$archive"
        ok "Application-view extension installed."
    else
        ok "Application-view extension is already installed."
    fi

    enable_extension_uuid "$APP_VIEW_EXT_UUID" \
        && ok "Application-view extension enabled."

    info "Log out and back in if the extension does not load immediately."
}

check_extensions() {
    section "GNOME extensions"

    if ! have gnome-extensions; then
        warn "The gnome-extensions command is not available."
        return 1
    fi

    local installed enabled major uuid state metadata compatibility marker
    local -a missing=()

    installed="$(gnome-extensions list 2>/dev/null || true)"
    enabled="$(gnome-extensions list --enabled 2>/dev/null || true)"
    major="$(gnome_shell_major)"

    if [[ -z "$installed" ]]; then
        warn "No GNOME extensions are currently installed."
        return 0
    fi

    printf '\n%-58s %-10s %s\n' "EXTENSION" "STATE" "COMPATIBLE"
    printf '%-58s %-10s %s\n' "----------------------------------------------------------" "----------" "----------"

    while IFS= read -r uuid; do
        [[ -z "$uuid" ]] && continue

        if grep -qxF "$uuid" <<<"$enabled"; then
            state="enabled"
        else
            state="disabled"
        fi

        metadata="$(extension_metadata_path "$uuid")"
        compatibility="?"
        if [[ -n "$metadata" ]] && have python3; then
            compatibility="$(extension_compatible "$metadata" "$major")"
        fi

        marker=""
        local required
        for required in "${REQUIRED_EXTENSIONS[@]}"; do
            [[ "$uuid" == "$required" ]] && marker=" *"
        done

        printf '%-58s %-10s %s%s\n' "$uuid" "$state" "$compatibility" "$marker"
    done <<< "$installed"

    printf '\n'
    info " * = required by this extension suite"

    local required
    for required in "${REQUIRED_EXTENSIONS[@]}"; do
        grep -qxF "$required" <<<"$installed" || missing+=("$required")
    done

    if ((${#missing[@]} > 0)); then
        warn "Missing required extensions: ${missing[*]}"
        if [[ -f "$SCRIPT_DIR/install.sh" ]]; then
            if confirm "Install/update the extension suite now? [Y/n]"; then
                bash "$SCRIPT_DIR/install.sh" all || warn "The extension installer returned an error."
            fi
        else
            warn "Run the suite installer first:"
            printf '    curl -fsSL https://raw.githubusercontent.com/MrDemonc/Fedora-Extensions/main/install.sh | bash\n'
        fi
    else
        ok "MyTopBar and MyDock are installed."
    fi

    if [[ "$(gsettings get org.gnome.shell disable-user-extensions 2>/dev/null || echo false)" == "true" ]]; then
        warn "User extensions are globally disabled (org.gnome.shell disable-user-extensions=true)."
    fi
}

# ------------------------------------------------------------------------------
# Papirus icons
# ------------------------------------------------------------------------------
install_papirus_from_github() {
    local temporary
    temporary="$(mktemp -d /tmp/papirus.XXXXXX)" || return 1
    info "Falling back to the official Papirus installer..."

    if ! have git; then
        warn "git is required for the fallback installer."
        rm -rf "$temporary"
        return 1
    fi

    if git clone --depth 1 "$PAPIRUS_REPO" "$temporary/papirus" >/dev/null 2>&1; then
        (
            cd "$temporary/papirus" || exit 1
            DESTDIR="$HOME/.local/share/icons" ./install.sh
        )
        local status=$?
        rm -rf "$temporary"
        return $status
    fi

    rm -rf "$temporary"
    return 1
}

setup_icons() {
    section "Papirus-Dark icon theme"

    if ! rpm -q papirus-icon-theme >/dev/null 2>&1; then
        if ! ensure_dnf_packages papirus-icon-theme; then
            warn "The Fedora package could not be installed. Trying the upstream installer..."
            install_papirus_from_github || warn "Papirus could not be installed."
        fi
    else
        ok "Package papirus-icon-theme is already installed."
    fi

    if [[ -d /usr/share/icons/Papirus-Dark ]] || [[ -d "$HOME/.local/share/icons/Papirus-Dark" ]]; then
        gsettings set org.gnome.desktop.interface icon-theme 'Papirus-Dark' \
            && ok "Icon theme set to Papirus-Dark."
        gsettings set org.gnome.desktop.interface color-scheme 'prefer-dark' \
            && ok "Preferred color scheme set to dark."
    else
        warn "Papirus-Dark was not found on disk; the icon theme was not changed."
    fi
}

# ------------------------------------------------------------------------------
# Modern mouse cursor
# ------------------------------------------------------------------------------
setup_cursor() {
    section "Modern mouse cursor"

    ensure_dnf_packages curl xz tar >/dev/null 2>&1 || true

    local icons_dir="$DATA_HOME/icons"
    local target="$icons_dir/$CURSOR_THEME"

    mkdir -p "$icons_dir" || {
        warn "Could not create $icons_dir"
        return 1
    }

    if [[ -f "$target/index.theme" && -d "$target/cursors" ]]; then
        ok "$CURSOR_THEME is already installed."
    else
        local temporary
        temporary="$(mktemp -d /tmp/bibata.XXXXXX)" || return 1

        info "Downloading $CURSOR_THEME..."
        if curl -fL --retry 3 "$CURSOR_URL" -o "$temporary/cursor.tar.xz" &&
            tar -xJf "$temporary/cursor.tar.xz" -C "$temporary"; then
            rm -rf "$target"
            cp -a "$temporary/$CURSOR_THEME" "$target" &&
                ok "Cursor theme installed in $target"
        else
            warn "Could not download or extract the cursor theme."
        fi

        rm -rf "$temporary"
    fi

    if [[ -f "$target/index.theme" ]]; then
        gsettings set org.gnome.desktop.interface cursor-theme "$CURSOR_THEME" \
            && ok "Cursor theme set to $CURSOR_THEME."
        gsettings set org.gnome.desktop.interface cursor-size 24 2>/dev/null || true
    else
        warn "The cursor theme is not installed; leaving the current cursor."
    fi
}

# ------------------------------------------------------------------------------
# GNOME interface scale
# ------------------------------------------------------------------------------
backup_interface_scale() {
    [[ -f "$INTERFACE_SCALE_BACKUP" ]] && return 0
    mkdir -p "$(dirname -- "$INTERFACE_SCALE_BACKUP")" || return 1

    : > "$INTERFACE_SCALE_BACKUP"
    local key
    for key in text-scaling-factor cursor-size; do
        printf '%s\t%s\t%s\n' \
            org.gnome.desktop.interface \
            "$key" \
            "$(gsettings get org.gnome.desktop.interface "$key")" \
            >> "$INTERFACE_SCALE_BACKUP"
    done
}

setup_scale() {
    section "GNOME interface scale"

    backup_interface_scale || warn "Could not back up the current interface scale."

    gsettings set org.gnome.desktop.interface text-scaling-factor "$INTERFACE_SCALE_FACTOR" \
        && ok "Text scaling set to $INTERFACE_SCALE_FACTOR."
    gsettings set org.gnome.desktop.interface cursor-size 22 2>/dev/null || true

    sync_ardia_compat
    info "Log out and back in if some apps keep the old size."
}

# Ardia's native Wayland page host crops web pages to the top-left when GNOME's
# text-scaling-factor is not 1.0 (upstream issue #7499). Forcing Chromium's
# device scale factor to 1x keeps its internal ui_scale at 1.0, so pages fill
# the window again while the rest of GNOME keeps the smaller text. On a HiDPI
# display, prefer XWayland until Ardia ships the fix.
# Remove the workaround once Ardia ships the fix, or with scale-reset.
ardia_scale_is_one() {
    local scale
    scale="$(gsettings get org.gnome.desktop.interface text-scaling-factor 2>/dev/null | tr -d "'\"")"
    [[ "$scale" =~ ^1(\.0*)?$ ]]
}

remove_ardia_compat() {
    local removed=0
    if [[ -f "$ARDIA_WRAPPER" ]] && grep -qF "Managed by fedora-setup" "$ARDIA_WRAPPER" 2>/dev/null; then
        rm -f "$ARDIA_WRAPPER" && removed=1
    fi
    if [[ -f "$ARDIA_DESKTOP" ]] && grep -qF "X-Fedora-Setup-Managed=true" "$ARDIA_DESKTOP" 2>/dev/null; then
        rm -f "$ARDIA_DESKTOP" && removed=1
    fi
    if (( removed )); then
        if have update-desktop-database; then
            update-desktop-database "$DATA_HOME/applications" >/dev/null 2>&1 || true
        fi
        ok "Removed the Ardia text-scaling workaround."
    fi
}

sync_ardia_compat() {
    if ardia_scale_is_one; then
        remove_ardia_compat
        return 0
    fi

    if [[ ! -x /usr/bin/ardia && ! -x /usr/lib/ardia/ardia-launch ]]; then
        return 0
    fi

    if [[ -f "$ARDIA_DESKTOP" ]] && ! grep -qF "X-Fedora-Setup-Managed=true" "$ARDIA_DESKTOP" 2>/dev/null; then
        warn "Ardia already has its own desktop entry at $ARDIA_DESKTOP; leaving it untouched."
        return 0
    fi

    write_config "$ARDIA_WRAPPER" <<'EOF'
#!/usr/bin/env bash
# Managed by fedora-setup: Ardia crops web pages on Wayland when GNOME's
# text-scaling-factor is not 1.0 (ardia-browser/ardia#7499). Keep ui_scale at
# 1.0 so the page surface matches the host surface.
set -u

ardia="/usr/bin/ardia"
[[ -x "$ardia" ]] || ardia="/usr/lib/ardia/ardia-launch"
[[ -x "$ardia" ]] || { echo "Ardia was not found." >&2; exit 1; }

scale="$(gsettings get org.gnome.desktop.interface text-scaling-factor 2>/dev/null | tr -d "'\"")"
if [[ ! "$scale" =~ ^1(\.0*)?$ ]]; then
    for argument in "$@"; do
        case "$argument" in
            --force-device-scale-factor|--force-device-scale-factor=*)
                exec "$ardia" "$@"
                ;;
        esac
    done
    exec "$ardia" --force-device-scale-factor=1 "$@"
fi

exec "$ardia" "$@"
EOF
    chmod 0755 "$ARDIA_WRAPPER" || { warn "Could not make $ARDIA_WRAPPER executable."; return 1; }

    write_config "$ARDIA_DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Ardia
GenericName=Web Browser
Comment=Browse the web
Exec="$ARDIA_WRAPPER" %U
Icon=ardia
Terminal=false
Categories=Network;WebBrowser;
MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;
StartupWMClass=ardia
X-Fedora-Setup-Managed=true
EOF

    if have update-desktop-database; then
        update-desktop-database "$DATA_HOME/applications" >/dev/null 2>&1 || true
    fi
    ok "Ardia text-scaling workaround installed."
    info "Quit and reopen Ardia so its pages fill the window."
}

restore_interface_scale() {
    section "Restoring GNOME interface scale"

    if [[ ! -f "$INTERFACE_SCALE_BACKUP" ]]; then
        warn "No interface scale backup found."
        return 1
    fi

    local schema key value
    while IFS=$'\t' read -r schema key value; do
        [[ -z "$schema" ]] && continue
        gsettings set "$schema" "$key" "$value" 2>/dev/null \
            && ok "Restored $schema $key"
    done < "$INTERFACE_SCALE_BACKUP"

    rm -f "$INTERFACE_SCALE_BACKUP"
    sync_ardia_compat
    ok "GNOME interface scale restored."
}

# ------------------------------------------------------------------------------
# Wallpapers
# ------------------------------------------------------------------------------
pictures_dir() {
    local dir=""
    if have xdg-user-dir; then
        dir="$(xdg-user-dir PICTURES 2>/dev/null || true)"
    fi

    if [[ -z "$dir" || "$dir" == "$HOME" ]]; then
        if [[ -d "$HOME/Imágenes" ]]; then
            dir="$HOME/Imágenes"
        else
            dir="$HOME/Pictures"
        fi
    fi

    printf '%s\n' "$dir"
}

setup_wallpaper() {
    section "Wallpaper"

    local pictures wallpaper_dir source wallpaper uri
    pictures="$(pictures_dir)"
    wallpaper_dir="$pictures/wallpaper"
    source="$SCRIPT_DIR/wallpapers"

    mkdir -p "$wallpaper_dir" || {
        warn "Could not create $wallpaper_dir"
        return 1
    }

    if [[ -d "$source" ]]; then
        cp -a "$source"/. "$wallpaper_dir"/ \
            && ok "Wallpapers copied to $wallpaper_dir"
    else
        info "Wallpaper source not found locally; downloading Default.jpg..."
        if curl -fL --retry 3 "$WALLPAPER_RAW_BASE/Default.jpg" \
            -o "$wallpaper_dir/Default.jpg"; then
            ok "Wallpaper downloaded to $wallpaper_dir/Default.jpg"
        else
            warn "Could not download the wallpaper."
            return 1
        fi
    fi

    # Pick any file named Default.* (Default.jpg, Default.png, ...).
    wallpaper="$(find "$wallpaper_dir" -maxdepth 1 -type f -iname 'Default.*' \
        -print | sort | head -n 1)"

    if [[ -z "$wallpaper" ]]; then
        warn "No file named Default.* was found in $wallpaper_dir"
        return 1
    fi

    uri="$(python3 -c 'import pathlib,sys; print(pathlib.Path(sys.argv[1]).as_uri())' \
        "$wallpaper" 2>/dev/null || printf 'file://%s' "$wallpaper")"

    if gsettings set org.gnome.desktop.background picture-uri "$uri"; then
        gsettings set org.gnome.desktop.background picture-uri-dark "$uri" 2>/dev/null || true
        gsettings set org.gnome.desktop.background picture-options 'zoom' 2>/dev/null || true
        ok "Wallpaper set to $wallpaper"
    else
        warn "Could not set the wallpaper."
        return 1
    fi
}

# ------------------------------------------------------------------------------
# JetBrainsMono Nerd Font
# ------------------------------------------------------------------------------
font_bold_is_installed() {
    local matched
    matched="$(fc-match -f '%{file}' 'JetBrainsMono Nerd Font:bold' 2>/dev/null || true)"
    [[ "$matched" == *JetBrainsMonoNerdFont-Bold.ttf ]]
}

configure_kitty_font() {
    if ! have kitty; then
        return 0
    fi

    append_managed_block "$CONFIG_HOME/kitty/kitty.conf" <<'EOF'
font_family family="JetBrainsMono Nerd Font" style=Bold
bold_font family="JetBrainsMono Nerd Font" style=Bold
italic_font family="JetBrainsMono Nerd Font" style="Bold Italic"
bold_italic_font family="JetBrainsMono Nerd Font" style="Bold Italic"
font_size 10
EOF

    ok "kitty font set to JetBrainsMono Nerd Font Bold, 10 pt."
}

TERMINAL_FONT="JetBrainsMono Nerd Font Bold 10"

setup_font() {
    section "JetBrainsMono Nerd Font"

    ensure_dnf_packages curl unzip fontconfig >/dev/null 2>&1 || true

    if font_bold_is_installed; then
        ok "JetBrainsMono Nerd Font Bold is already available."
    else
        local temporary
        temporary="$(mktemp -d /tmp/jetbrainsmono.XXXXXX)" || {
            warn "Could not create a temporary directory."
            return 1
        }

        info "Downloading JetBrainsMono Nerd Font (v3.5.1)..."
        if curl -fL --retry 3 --progress-bar "$NERD_FONT_URL" -o "$temporary/font.zip"; then
            mkdir -p "$FONT_DIR"
            if unzip -oq "$temporary/font.zip" -d "$temporary/unzipped"; then
                find "$temporary/unzipped" -type f \( -iname '*.ttf' -o -iname '*.otf' \) \
                    -exec cp -f {} "$FONT_DIR/" \;
                fc-cache -f >/dev/null 2>&1 || true
                ok "Font files installed in $FONT_DIR"
            else
                warn "The downloaded archive could not be extracted."
            fi
        else
            warn "The font download failed. Check your network connection."
        fi

        rm -rf "$temporary"
    fi

    if font_bold_is_installed; then
        # Deliberately do NOT change org.gnome.desktop.interface monospace-font-name:
        # the Nerd Font is meant for the terminal only, not for the whole desktop.
        if gsettings list-schemas 2>/dev/null | grep -qx 'org.gnome.Ptyxis'; then
            gsettings set org.gnome.Ptyxis use-system-font false 2>/dev/null || true
            gsettings set org.gnome.Ptyxis font-name "$TERMINAL_FONT" 2>/dev/null \
                && ok "Ptyxis font set to $TERMINAL_FONT."
        fi

        if have gnome-terminal; then
            local profile uuid updated=0
            while IFS= read -r uuid; do
                [[ -z "$uuid" ]] && continue
                profile="org.gnome.Terminal.Legacy.Profile:/org/gnome/terminal/legacy/profiles:/:$uuid/"
                gsettings set "$profile" use-system-font false 2>/dev/null || true
                gsettings set "$profile" font "$TERMINAL_FONT" 2>/dev/null || true
                updated=1
            done < <(
                gsettings get org.gnome.Terminal.ProfilesList list 2>/dev/null \
                    | tr -d "[]' " | tr ',' '\n'
            )
            ((updated == 1)) && ok "GNOME Terminal profiles set to $TERMINAL_FONT."
        fi

        configure_kitty_font

        ok "The Nerd Font is configured for the terminal only (Bold, 10 pt)."
    else
        warn "The Bold variant is still not visible to fontconfig."
    fi
}

# ------------------------------------------------------------------------------
# Fastfetch + areofyl/fetch with an animated 3D Fedora logo
# ------------------------------------------------------------------------------
setup_fastfetch() {
    section "Fastfetch"

    local arch installed_version=""
    case "$(uname -m)" in
        x86_64|amd64) arch="amd64" ;;
        aarch64|arm64) arch="aarch64" ;;
        *)
            warn "Fastfetch auto-install does not support architecture $(uname -m)."
            return 1
            ;;
    esac

    ensure_dnf_packages curl tar gzip >/dev/null 2>&1 || true

    if have fastfetch; then
        installed_version="$(fastfetch --version 2>/dev/null | awk 'NR==1 {print $2}')"
    fi

    if [[ -n "$installed_version" ]] && version_ge "$installed_version" "2.71.0"; then
        ok "Fastfetch $installed_version already supports the spin logo."
    else
        local temporary
        temporary="$(mktemp -d /tmp/fastfetch.XXXXXX)" || return 1
        mkdir -p "$HOME/.local/bin"

        info "Installing Fastfetch $FASTFETCH_VERSION in ~/.local/bin..."
        if curl -fL --retry 3 \
            "https://github.com/fastfetch-cli/fastfetch/releases/download/${FASTFETCH_VERSION}/fastfetch-linux-${arch}.tar.gz" \
            -o "$temporary/fastfetch.tar.gz" &&
            tar -xzf "$temporary/fastfetch.tar.gz" -C "$temporary"; then
            install -m 0755 \
                "$temporary/fastfetch-linux-${arch}/usr/bin/fastfetch" \
                "$HOME/.local/bin/fastfetch" &&
                ok "Fastfetch $FASTFETCH_VERSION installed."
        else
            warn "Fastfetch could not be downloaded."
        fi

        rm -rf "$temporary"
        hash -r 2>/dev/null || true
    fi

    if have fastfetch; then
        installed_version="$(fastfetch --version 2>/dev/null | awk 'NR==1 {print $2}')"
        if [[ -n "$installed_version" ]] && version_ge "$installed_version" "2.71.0"; then
            ok "Fastfetch $installed_version is ready for the spin logo."
        else
            warn "Fastfetch ${installed_version:-unknown} does not support the spin logo."
        fi
    fi

    write_config "$FASTFETCH_CONFIG" <<'EOF'
{
  "$schema": "https://github.com/fastfetch-cli/fastfetch/raw/dev/doc/json_schema.json",
  "logo": {
    "type": "spin",
    "source": "fedora",
    "padding": { "top": 0, "left": 1, "right": 2, "bottom": 0 },
    "spin": {
      "speed": { "perRound": 8 },
      "tilt": 0
    }
  },
  "display": {
    "separator": "  ",
    "key": { "width": 4, "type": "icon" },
    "bar": {
      "width": 14,
      "char": { "elapsed": "■", "total": "─" }
    },
    "percent": { "type": 3 },
    "color": {
      "keys": "cyan",
      "title": "magenta"
    },
    "brightColor": true
  },
  "modules": [
    "title",
    "os",
    "host",
    "kernel",
    "uptime",
    "packages",
    "wm",
    "terminal",
    "shell",
    "cpu",
    "gpu",
    "memory",
    "swap",
    "disk",
    "localip",
    "display",
    "break",
    "colors"
  ]
}
EOF
    ok "Minimalist Fastfetch config written to $FASTFETCH_CONFIG"

    write_config "$FASTFETCH_WRAPPER" <<'EOF'
#!/usr/bin/env bash
exec fastfetch --dynamic-interval "${FASTFETCH_INTERVAL:-100}" "$@"
EOF
    chmod 0755 "$FASTFETCH_WRAPPER"
    ok "Animated command available as: fastfetch-3d"

    setup_fetch3d || true

    if [[ -x "$FETCH_BIN" ]] || have fetch; then
        info "Run 'fetch' for the areofyl/fetch 3D animation (any key stops it)."
    fi
    info "Run 'fastfetch' for a static frame, or 'fastfetch-3d' for the older animation."
}

setup_fetch3d() {
    section "areofyl/fetch 3D logo"

    if [[ -x "$FETCH_BIN" ]]; then
        ok "areofyl/fetch is already installed."
    elif ensure_dnf_packages gcc make git; then
        local temporary
        temporary="$(mktemp -d /tmp/fetch3d.XXXXXX)"

        if [[ -n "$temporary" ]]; then
            info "Building areofyl/fetch from source..."
            if git clone --depth 1 "$FETCH_REPO_URL" "$temporary/fetch" >/dev/null 2>&1 &&
                make -C "$temporary/fetch" CC=gcc -j"$(nproc)" >/dev/null 2>&1; then
                mkdir -p "$HOME/.local/bin"
                install -m 0755 "$temporary/fetch/fetch" "$FETCH_BIN" &&
                    ok "fetch installed in $FETCH_BIN"
            else
                warn "The build failed."
            fi

            rm -rf "$temporary"
            hash -r 2>/dev/null || true
        fi
    else
        warn "The build tools could not be installed."
    fi

    write_config "$FETCH_CONFIG" <<'EOF'
show_title=1
label_color=cyan
separator=─
box=0
shading_mode=blocks
light=top-left
spin=xy
speed=0.8
size=0.9
depth=1.35
solid_edges=1

os
host
kernel
uptime
packages
shell
wm
terminal
cpu
gpu
memory
swap
disk
ip
---
colors
EOF
    ok "Minimalist 3D config written to $FETCH_CONFIG"

    info "The full Fedora logo is taken from fastfetch automatically."

    if [[ ! -x "$FETCH_BIN" ]] && ! have fetch; then
        warn "fetch is not installed yet. Install it with:"
        warn "  sudo dnf copr enable -y realorangekun/fetch && sudo dnf install -y fetch"
        return 1
    fi
}

# ------------------------------------------------------------------------------
# GNOME keybindings: Super -> app grid, Super+Space -> workspace overview
# ------------------------------------------------------------------------------
reset_gnome_workspace_keybindings() {
    gsettings reset org.gnome.mutter dynamic-workspaces 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.preferences num-workspaces 2>/dev/null || true

    local i
    for i in {1..12}; do
        gsettings reset org.gnome.desktop.wm.keybindings "switch-to-workspace-$i" 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings "move-to-workspace-$i" 2>/dev/null || true
    done

    gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-left 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-right 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-up 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-down 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-left 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-right 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-up 2>/dev/null || true
    gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-down 2>/dev/null || true
    gsettings reset org.gnome.shell.keybindings toggle-overview 2>/dev/null || true

    # Restore GNOME's native Super+number dash/dock shortcuts.
    for i in {1..9}; do
        gsettings reset org.gnome.shell.keybindings "switch-to-application-$i" 2>/dev/null || true
        gsettings reset org.gnome.shell.keybindings "open-new-window-application-$i" 2>/dev/null || true
    done
}

free_super_space() {
    # Super+Space is reserved for the workspace overview, so keyboard-layout
    # and input-method switching move to Ctrl+Space.
    gsettings set org.gnome.desktop.wm.keybindings switch-input-source \
        "['<Control>space', 'XF86Keyboard']" 2>/dev/null || true
    gsettings set org.gnome.desktop.wm.keybindings switch-input-source-backward \
        "['<Control><Shift>space', '<Shift>XF86Keyboard']" 2>/dev/null || true
    gsettings set org.freedesktop.ibus.general.hotkey triggers \
        "['<Control>space']" 2>/dev/null || true
}

setup_topbar_workspace_overview() {
    if [[ ! -d "$TOPBAR_SCHEMA_DIR" ]]; then
        warn "MyTopBar is not installed. Run ./install.sh topbar to enable Super+Space."
        return 1
    fi

    local i
    # Clear keys left by older MyTopBar versions that owned Super+number.
    for i in {1..10}; do
        GSETTINGS_SCHEMA_DIR="$TOPBAR_SCHEMA_DIR" \
            gsettings set org.gnome.shell.extensions.mytopbar "workspace-switch-$i" "[]" 2>/dev/null || true
        GSETTINGS_SCHEMA_DIR="$TOPBAR_SCHEMA_DIR" \
            gsettings set org.gnome.shell.extensions.mytopbar "workspace-move-$i" "[]" 2>/dev/null || true
    done

    GSETTINGS_SCHEMA_DIR="$TOPBAR_SCHEMA_DIR" \
        gsettings reset org.gnome.shell.extensions.mytopbar workspace-overview 2>/dev/null || true

    local topbar_metadata="$HOME/.local/share/gnome-shell/extensions/MyTopBar@demonc/metadata.json"
    if [[ -f "$topbar_metadata" ]]; then
        local topbar_version
        topbar_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("version", 0))' \
            "$topbar_metadata" 2>/dev/null || echo 0)"
        if (( topbar_version < 23 )); then
            warn "MyTopBar $topbar_version is installed; version 23+ is required. Run ./install.sh topbar."
        fi
    fi

    ok "Super+Space opens the workspace overview."
}

setup_keybindings() {
    section "GNOME keybindings"

    if ! have gsettings || ! gsettings list-schemas 2>/dev/null | grep -qx 'org.gnome.mutter'; then
        warn "GNOME GSettings schemas were not found. Skipping keybindings."
        return 1
    fi

    # A modifier-only shortcut (Super by itself) cannot be bound with GSettings.
    # The reliable way is to keep GNOME's overlay key and let this extension
    # open the overview directly in the application view.
    if install_app_view_extension; then
        gsettings set org.gnome.mutter overlay-key 'Super' \
            && ok "Super is enabled again and opens the application grid."
    else
        gsettings set org.gnome.mutter overlay-key 'Super' \
            && warn "Super is enabled again, but the application-grid extension is missing."
    fi

    gsettings set org.gnome.shell.keybindings toggle-application-view "['<Super>a']" \
        && ok "Super+A still opens the application grid."

    reset_gnome_workspace_keybindings
    ok "GNOME's original dynamic workspace behavior restored."

    free_super_space

    # Super+S is free again, so Quick Settings returns to its original shortcut.
    gsettings reset org.gnome.shell.keybindings toggle-quick-settings 2>/dev/null || true
    ok "Quick Settings restored to Super+S."

    setup_topbar_workspace_overview || true

    info "Log out and back in if the shortcut changes do not apply immediately."
}

restore_keybindings() {
    section "Restoring GNOME's original workspace behavior"

    reset_gnome_workspace_keybindings
    ok "GNOME's original workspace behavior restored."

    gsettings set org.gnome.mutter overlay-key 'Super' 2>/dev/null || true
    gsettings reset org.gnome.shell.keybindings toggle-application-view 2>/dev/null || true

    free_super_space
    gsettings reset org.gnome.shell.keybindings toggle-quick-settings 2>/dev/null || true

    setup_topbar_workspace_overview || true

    info "Super still opens the application grid; Super+Space opens the workspace overview."
}

# ------------------------------------------------------------------------------
# Starship + Omarchy-inspired Bash environment
# ------------------------------------------------------------------------------
install_starship() {
    if have starship; then
        ok "Starship is already installed ($(starship --version 2>/dev/null | head -n 1))."
        return 0
    fi

    mkdir -p "$HOME/.local/bin"
    info "Installing Starship in $HOME/.local/bin..."
    if curl -fsSL "$STARSHIP_INSTALL_URL" | sh -s -- -y --bin-dir "$HOME/.local/bin"; then
        hash -r 2>/dev/null || true
        if have starship; then
            ok "Starship installed."
            return 0
        fi
    fi

    warn "Starship could not be installed automatically."
    warn "Install it manually from https://starship.rs/ and re-run: $0 shell"
    return 1
}

write_starship_config() {
    write_config "$STARSHIP_CONFIG" <<'EOF'
add_newline = true
command_timeout = 200
format = "[$directory$git_branch$git_status]($style)$character"

[character]
error_symbol = "[✗](bold cyan)"
success_symbol = "[❯](bold cyan)"

[directory]
truncation_length = 2
truncation_symbol = "…/"
repo_root_style = "bold cyan"
repo_root_format = "[$repo_root]($repo_root_style)[$path]($style)[$read_only]($read_only_style) "

[git_branch]
format = "[$branch]($style) "
style = "italic cyan"

[git_status]
format     = '[$all_status]($style)'
style      = "cyan"
ahead      = "⇡${count} "
diverged   = "⇕⇡${ahead_count}⇣${behind_count} "
behind     = "⇣${count} "
conflicted = " "
up_to_date = " "
untracked  = "? "
modified   = " "
stashed    = ""
staged     = ""
renamed    = ""
deleted    = ""
EOF
}

write_shell_files() {
    mkdir -p "$BASHRC_D" || return 1

    write_config "$BASHRC_D/10-history-completion.sh" <<'EOF'
# Managed by fedora-setup.sh - history and completion
[[ $- != *i* ]] && return

# --- History ---------------------------------------------------------------
shopt -s histappend
HISTCONTROL=ignoreboth:erasedups
HISTSIZE=32768
HISTFILESIZE=32768

# Write each command immediately so history is shared across terminals.
case "${PROMPT_COMMAND:-}" in
    *"history -a"*) ;;
    *) PROMPT_COMMAND="history -a${PROMPT_COMMAND:+; $PROMPT_COMMAND}" ;;
esac

# --- Case-insensitive filename completion and globbing ---------------------
shopt -s nocaseglob nocasematch

bind 'set completion-ignore-case on' 2>/dev/null || true
bind 'set show-all-if-ambiguous on' 2>/dev/null || true
bind 'set show-all-if-unmodified on' 2>/dev/null || true
bind 'set colored-stats on' 2>/dev/null || true
bind 'set visible-stats on' 2>/dev/null || true
bind 'set mark-symlinked-directories on' 2>/dev/null || true
bind 'set match-hidden-files off' 2>/dev/null || true
bind 'set page-completions off' 2>/dev/null || true
bind 'set completion-query-items 200' 2>/dev/null || true
bind 'set skip-completed-text on' 2>/dev/null || true
bind 'TAB: menu-complete' 2>/dev/null || true
bind '"\e[Z": menu-complete-backward' 2>/dev/null || true

# --- Bash completion -------------------------------------------------------
if [[ ! -v BASH_COMPLETION_VERSINFO && -f /usr/share/bash-completion/bash_completion ]]; then
    . /usr/share/bash-completion/bash_completion
fi
EOF

    write_config "$BASHRC_D/20-starship.sh" <<'EOF'
# Managed by fedora-setup.sh - Starship prompt
[[ $- != *i* ]] && return
[[ "${TERM:-}" == "dumb" ]] && return

if command -v starship >/dev/null 2>&1; then
    export STARSHIP_CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}/starship.toml"
    eval "$(starship init bash)"
fi
EOF

    write_config "$BASHRC_D/30-aliases.sh" <<'EOF'
# Managed by fedora-setup.sh - Omarchy-inspired aliases
[[ $- != *i* ]] && return

# Navigation
alias ..='cd ..'
alias ...='cd ../..'
alias ....='cd ../../..'
alias .....='cd ../../../..'

# eza replacements for ls
if command -v eza >/dev/null 2>&1; then
    alias ls='eza -lh --group-directories-first --icons=auto'
    alias lsa='ls -a'
    alias ll='eza -l --group-directories-first --icons=auto'
    alias la='eza -la --group-directories-first --icons=auto'
    alias lt='eza --tree --level=2 --long --icons --git'
    alias lta='lt -a'
fi

# fzf + bat helpers
if command -v fzf >/dev/null 2>&1; then
    alias ff="fzf --preview 'bat --style=numbers --color=always {} 2>/dev/null || cat {}'"
    alias eff='$EDITOR "$(ff)"'
fi

if command -v bat >/dev/null 2>&1; then
    alias bathelp='bat --plain --language=help'
fi

if command -v fetch >/dev/null 2>&1; then
    alias ff3d='fetch'
elif command -v fastfetch-3d >/dev/null 2>&1; then
    alias ff3d='fastfetch-3d'
fi

open() { xdg-open "$@" >/dev/null 2>&1 & }

# Git
alias g='git'
alias gs='git status -sb'
alias gl='git log --oneline --graph --decorate -20'
alias gd='git diff'
alias gcm='git commit -m'
alias gcam='git commit -a -m'
alias gcad='git commit -a --amend'
alias gco='git checkout'
alias gb='git branch'
alias gp='git pull --rebase'
alias gpu='git push'

# Utilities
alias reload='source ~/.bashrc'
alias path='echo "$PATH" | tr ":" "\n"'
alias ports='ss -tulpn'
alias myip='curl -fsS https://ifconfig.me; echo'
mkcd() { mkdir -p "$1" && cd "$1"; }
EOF

    write_config "$BASHRC_D/40-tools.sh" <<'EOF'
# Managed by fedora-setup.sh - modern CLI tools
[[ $- != *i* ]] && return

export PATH="$HOME/.local/bin:$HOME/bin:$PATH"

if command -v zoxide >/dev/null 2>&1; then
    eval "$(zoxide init bash)"
fi

if command -v fzf >/dev/null 2>&1; then
    for fzf_file in \
        /usr/share/fzf/completion.bash \
        /usr/share/fzf/key-bindings.bash \
        /usr/share/fzf/shell/completion.bash \
        /usr/share/fzf/shell/key-bindings.bash \
        /etc/bash_completion.d/fzf; do
        [[ -f "$fzf_file" ]] && . "$fzf_file"
    done
    unset fzf_file
fi

if command -v bat >/dev/null 2>&1; then
    export BAT_THEME="${BAT_THEME:-ansi}"
    export MANROFFOPT="-c"
    export MANPAGER="sh -c 'col -bx | bat -l man -p'"
fi

export EDITOR="${EDITOR:-nano}"
export SUDO_EDITOR="$EDITOR"
EOF
}

write_inputrc() {
    append_managed_block "$INPUTRC" <<'EOF'
set meta-flag on
set input-meta on
set output-meta on
set convert-meta off
set completion-ignore-case on
set completion-prefix-display-length 2
set show-all-if-ambiguous on
set show-all-if-unmodified on

# Arrow keys search the history using the text already typed
"\e[A": history-search-backward
"\e[B": history-search-forward
"\e[C": forward-char
"\e[D": backward-char

set mark-symlinked-directories on
set match-hidden-files off
set page-completions off
set completion-query-items 200
set visible-stats on
set skip-completed-text on
set colored-stats on

# Tab cycles through completion candidates; Shift+Tab goes backwards
TAB: menu-complete
"\e[Z": menu-complete-backward
set menu-complete-display-prefix on
EOF
}

ensure_bashrc_d_loading() {
    if grep -q 'bashrc\.d' "$HOME/.bashrc" 2>/dev/null; then
        return 0
    fi

    info "Adding ~/.bashrc.d loading to ~/.bashrc"
    append_managed_block "$HOME/.bashrc" <<'EOF'
# Load per-user shell snippets
if [ -d ~/.bashrc.d ]; then
    for rc in ~/.bashrc.d/*; do
        if [ -f "$rc" ]; then
            . "$rc"
        fi
    done
fi
unset rc
EOF
}

setup_shell() {
    section "Shell and terminal (Omarchy-inspired)"

    ensure_dnf_packages "${SHELL_PACKAGES[@]}" || warn "Some optional packages could not be installed."

    install_starship || true

    write_starship_config && ok "Starship configuration written to $STARSHIP_CONFIG"
    write_shell_files && ok "Bash snippets written to $BASHRC_D"
    write_inputrc && ok "Readline configuration updated in $INPUTRC"
    ensure_bashrc_d_loading

    info "Open a new terminal (or run 'source ~/.bashrc') to load the new prompt."
}

# ------------------------------------------------------------------------------
# Main actions
# ------------------------------------------------------------------------------
print_summary() {
    section "Summary"
    ok "Full personalization finished."
    cat <<'EOF'

Useful notes:
  - Super opens the application grid.
  - Super+Space opens the workspace overview.
  - GNOME's original dynamic workspace behavior is used.
  - MyTopBar shows an icon + the number of workspaces in use.
  - GNOME interface scale reduced to 0.9 (undo: ./fedora-setup.sh scale-reset).
  - Ardia runs with a 1x Chromium scale while GNOME text is not 1.0, so its
    web pages fill the window (upstream issue #7499).
  - Run 'fetch' for the full Fedora logo animated in 3D (any key stops it).
  - Starship, history, case-insensitive completion and aliases are loaded in
    new terminals.
  - Log out and back in if the GNOME extensions or keybindings do not refresh.

Undo the GNOME keybinding changes:
  ./fedora-setup.sh restore

EOF
}

run_all() {
    check_environment
    check_extensions
    setup_icons
    setup_cursor
    setup_scale
    setup_wallpaper
    setup_font
    setup_fastfetch
    setup_keybindings
    setup_shell
    print_summary
}

print_menu() {
    echo -e "${BOLD}Fedora Setup - what would you like to do?${RESET}"
    echo "  1) Full personalization (recommended)"
    echo "  2) Check GNOME environment and extensions"
    echo "  3) Install Papirus-Dark icons"
    echo "  4) Install Bibata Modern Ice cursor"
    echo "  5) Reduce GNOME interface scale"
    echo "  6) Copy wallpapers and set Default.* as background"
    echo "  7) Install JetBrainsMono Nerd Font"
    echo "  8) Install Fastfetch + animated 3D Fedora logo"
    echo "  9) Configure Super key / workspace shortcuts"
    echo " 10) Configure terminal (Starship, history, completion, aliases)"
    echo " 11) Restore GNOME keybindings"
    echo " 12) Exit"
    echo ""
}

interactive_menu() {
    print_menu

    local choice
    if [[ -t 0 ]]; then
        read -r -p "Select an option [1-12] (default 1): " choice
    elif [[ -e /dev/tty ]]; then
        read -r -p "Select an option [1-12] (default 1): " choice < /dev/tty
    else
        choice="1"
    fi

    case "${choice:-1}" in
        1) run_all ;;
        2) check_environment; check_extensions ;;
        3) setup_icons ;;
        4) setup_cursor ;;
        5) setup_scale ;;
        6) setup_wallpaper ;;
        7) setup_font ;;
        8) setup_fastfetch ;;
        9) setup_keybindings ;;
        10) setup_shell ;;
        11) restore_keybindings ;;
        12|q|Q) echo "Operation cancelled."; exit 0 ;;
        *) warn "Invalid option. Running the full personalization."; run_all ;;
    esac
}

print_usage() {
    cat <<EOF
Usage: $0 [command]

Commands:
  all            Run the full personalization (default when no command is given)
  check          Diagnose the GNOME environment and installed extensions
  icons          Install Papirus-Dark and set it as the icon theme
  cursor         Install Bibata Modern Ice and set it as the cursor theme
  scale [factor] Reduce GNOME's text/interface scale (default 0.9)
  scale-reset    Restore the previous interface scale
  wallpaper      Copy wallpapers to ~/Pictures/wallpaper and set Default.*
  font           Install the JetBrainsMono Nerd Font
  fastfetch      Install Fastfetch and the animated 3D Fedora config
  keybindings    Super -> app grid, Super+Space -> workspace overview
  shell          Install Starship, Bash history/completion, aliases and tools
  restore        Restore the GNOME keybindings saved before setup
  menu           Show the interactive menu

Options:
  -y, --yes      Assume "yes" for confirmation prompts
  -h, --help     Show this help
EOF
}

main() {
    local action=""

    while (($# > 0)); do
        case "$1" in
            -y|--yes) ASSUME_YES=1 ;;
            -h|--help|help) print_usage; exit 0 ;;
            scale)
                action="scale"
                if [[ "${2:-}" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
                    INTERFACE_SCALE_FACTOR="$2"
                    shift
                fi
                ;;
            all|check|icons|cursor|scale-reset|wallpaper|font|fastfetch|keybindings|shell|restore|menu) action="$1" ;;
            -*) error "Unknown option: $1"; print_usage; exit 1 ;;
            *) action="$1" ;;
        esac
        shift
    done

    case "$action" in
        ""|menu) interactive_menu ;;
        all) run_all ;;
        check) check_environment; check_extensions ;;
        icons) setup_icons ;;
        cursor) setup_cursor ;;
        scale) setup_scale ;;
        scale-reset) restore_interface_scale ;;
        wallpaper) setup_wallpaper ;;
        font) setup_font ;;
        fastfetch) setup_fastfetch ;;
        keybindings) setup_keybindings ;;
        shell) setup_shell ;;
        restore) restore_keybindings ;;
        *) error "Unknown command: $action"; print_usage; exit 1 ;;
    esac
}

if [[ -z "${BASH_SOURCE[0]:-}" || "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
