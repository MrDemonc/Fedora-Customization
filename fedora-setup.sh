#!/usr/bin/env bash
# ==============================================================================
# Fedora Setup - GNOME personalization helper
#
# Turns a fresh Fedora GNOME install into a comfortable daily driver:
#   - Reports the current GNOME extensions and their compatibility
#   - Installs Papirus-Dark icons
#   - Copies the wallpapers to ~/Pictures/wallpaper and sets Default.* as the
#     desktop background
#   - Installs the JetBrainsMono Nerd Font (terminal-only, Bold 10 pt)
#   - Makes Super open the application grid and Super+1..0 switch between
#     Hyprland-style numbered workspaces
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
SETUP_DIR="$CONFIG_HOME/fedora-setup"
BASHRC_D="$HOME/.bashrc.d"
FONT_DIR="$DATA_HOME/fonts/JetBrainsMonoNerdFont"
STARSHIP_CONFIG="$CONFIG_HOME/starship.toml"
INPUTRC="$HOME/.inputrc"
KEYBINDINGS_BACKUP="$SETUP_DIR/keybindings.backup"
TOPBAR_SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/MyTopBar@demonc/schemas"

NERD_FONT_URL="https://github.com/ryanoasis/nerd-fonts/releases/download/v3.5.1/JetBrainsMono.zip"
STARSHIP_INSTALL_URL="https://starship.rs/install.sh"
PAPIRUS_REPO="https://github.com/PapirusDevelopmentTeam/papirus-icon-theme.git"
WALLPAPER_RAW_BASE="https://raw.githubusercontent.com/MrDemonc/Fedora-Extensions/main/wallpapers"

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
# GNOME keybindings: Super -> app grid, Super+1..0 -> numbered workspaces
# ------------------------------------------------------------------------------
record_keybinding() {
    local schema="$1" key="$2"
    printf '%s\t%s\t%s\n' "$schema" "$key" "$(gsettings get "$schema" "$key")" >> "$KEYBINDINGS_BACKUP"
}

record_keybinding_once() {
    local schema="$1" key="$2"
    if ! awk -F '\t' -v s="$schema" -v k="$key" \
        '$1 == s && $2 == k { found = 1 } END { exit(found ? 0 : 1) }' \
        "$KEYBINDINGS_BACKUP"; then
        record_keybinding "$schema" "$key"
    fi
}

backup_keybindings() {
    mkdir -p "$SETUP_DIR" || return 1
    [[ -f "$KEYBINDINGS_BACKUP" ]] || : > "$KEYBINDINGS_BACKUP"

    record_keybinding_once org.gnome.mutter overlay-key
    record_keybinding_once org.gnome.shell.keybindings toggle-application-view
    record_keybinding_once org.gnome.shell.keybindings toggle-quick-settings
    record_keybinding_once org.gnome.desktop.wm.keybindings switch-to-workspace-left
    record_keybinding_once org.gnome.desktop.wm.keybindings switch-to-workspace-right
    record_keybinding_once org.gnome.desktop.wm.keybindings switch-to-workspace-up
    record_keybinding_once org.gnome.desktop.wm.keybindings switch-to-workspace-down
    record_keybinding_once org.gnome.desktop.wm.keybindings move-to-monitor-left
    record_keybinding_once org.gnome.desktop.wm.keybindings move-to-monitor-right
    record_keybinding_once org.gnome.desktop.wm.keybindings move-to-monitor-up
    record_keybinding_once org.gnome.desktop.wm.keybindings move-to-monitor-down
    record_keybinding_once org.gnome.mutter dynamic-workspaces
    record_keybinding_once org.gnome.desktop.wm.preferences num-workspaces

    local i
    for i in {1..9}; do
        record_keybinding_once org.gnome.shell.keybindings "switch-to-application-$i"
        record_keybinding_once org.gnome.shell.keybindings "open-new-window-application-$i"
    done
    for i in {1..10}; do
        record_keybinding_once org.gnome.desktop.wm.keybindings "switch-to-workspace-$i"
        record_keybinding_once org.gnome.desktop.wm.keybindings "move-to-workspace-$i"
    done

    info "Original keybindings saved in $KEYBINDINGS_BACKUP"
}

setup_keybindings() {
    section "GNOME keybindings"

    if ! have gsettings || ! gsettings list-schemas 2>/dev/null | grep -qx 'org.gnome.mutter'; then
        warn "GNOME GSettings schemas were not found. Skipping keybindings."
        return 1
    fi

    backup_keybindings || true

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

    # Keep the default Super+A shortcut too.
    gsettings set org.gnome.shell.keybindings toggle-application-view "['<Super>a']" \
        && ok "Super+A still opens the application grid."

    # Super+1..9 belong to GNOME's dash/dock application shortcuts by default.
    # Clear both variants so they can be used for workspaces instead.
    local i
    for i in {1..9}; do
        gsettings set org.gnome.shell.keybindings "switch-to-application-$i" "[]" 2>/dev/null || true
        gsettings set org.gnome.shell.keybindings "open-new-window-application-$i" "[]" 2>/dev/null || true
    done
    ok "Removed the Super+number application shortcuts from the dock/dash."

    # Hyprland-style lazy numbered workspaces. GNOME's built-in numeric
    # workspace actions cannot create missing workspaces, so MyTopBar owns
    # Super+N / Super+Shift+N and grows num-workspaces on demand.
    gsettings set org.gnome.mutter dynamic-workspaces false \
        && ok "Dynamic workspaces disabled (numbered workspaces are used)."
    gsettings set org.gnome.desktop.wm.preferences num-workspaces 1 \
        && ok "Starting with one workspace; new ones are created on demand."

    for i in {1..10}; do
        gsettings set org.gnome.desktop.wm.keybindings "switch-to-workspace-$i" "[]" 2>/dev/null || true
        gsettings set org.gnome.desktop.wm.keybindings "move-to-workspace-$i" "[]" 2>/dev/null || true
    done

    if [[ -d "$TOPBAR_SCHEMA_DIR" ]]; then
        for i in {1..10}; do
            GSETTINGS_SCHEMA_DIR="$TOPBAR_SCHEMA_DIR" \
                gsettings reset org.gnome.shell.extensions.mytopbar "workspace-switch-$i" 2>/dev/null || true
            GSETTINGS_SCHEMA_DIR="$TOPBAR_SCHEMA_DIR" \
                gsettings reset org.gnome.shell.extensions.mytopbar "workspace-move-$i" 2>/dev/null || true
        done
        ok "Super+1..9 / Super+0 are handled by MyTopBar (created on demand)."
        ok "Super+Shift+1..9 / Super+Shift+0 move the focused window and follow it."

        local topbar_metadata="$HOME/.local/share/gnome-shell/extensions/MyTopBar@demonc/metadata.json"
        if [[ -f "$topbar_metadata" ]]; then
            local topbar_version
            topbar_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("version", 0))' \
                "$topbar_metadata" 2>/dev/null || echo 0)"
            if (( topbar_version < 21 )); then
                warn "MyTopBar $topbar_version is installed; version 21+ is required. Run ./install.sh topbar."
            fi
        fi
    else
        warn "MyTopBar is not installed. Run ./install.sh topbar to enable Super+number workspaces."
    fi

    # Quick Settings returns to its original Super+S shortcut now that the
    # workspace shortcuts use the number row.
    gsettings set org.gnome.shell.keybindings toggle-quick-settings "['<Super>s']" \
        && ok "Quick Settings restored to Super+S."

    # Restore GNOME's default directional workspace navigation. The numbered
    # Super+N bindings are provided by MyTopBar.
    gsettings set org.gnome.desktop.wm.keybindings switch-to-workspace-left \
        "['<Super>Page_Up', '<Super>KP_Prior', '<Super><Alt>Left', '<Control><Alt>Left']" || true
    gsettings set org.gnome.desktop.wm.keybindings switch-to-workspace-right \
        "['<Super>Page_Down', '<Super>KP_Next', '<Super><Alt>Right', '<Control><Alt>Right']" || true
    gsettings set org.gnome.desktop.wm.keybindings switch-to-workspace-up \
        "['<Control><Alt>Up']" || true
    gsettings set org.gnome.desktop.wm.keybindings switch-to-workspace-down \
        "['<Control><Alt>Down']" || true

    # Restore the default Super+Shift+Arrow monitor shortcuts.
    gsettings set org.gnome.desktop.wm.keybindings move-to-monitor-left \
        "['<Super><Shift>Left']" || true
    gsettings set org.gnome.desktop.wm.keybindings move-to-monitor-right \
        "['<Super><Shift>Right']" || true
    gsettings set org.gnome.desktop.wm.keybindings move-to-monitor-up \
        "['<Super><Shift>Up']" || true
    gsettings set org.gnome.desktop.wm.keybindings move-to-monitor-down \
        "['<Super><Shift>Down']" || true

    info "Log out and back in if the shortcut changes do not apply immediately."
}

restore_keybindings() {
    section "Restoring GNOME keybindings"

    if [[ -f "$KEYBINDINGS_BACKUP" ]]; then
        local schema key value
        while IFS=$'\t' read -r schema key value; do
            [[ -z "$schema" ]] && continue
            if gsettings set "$schema" "$key" "$value" 2>/dev/null; then
                ok "Restored $schema $key"
            else
                warn "Could not restore $schema $key"
            fi
        done < "$KEYBINDINGS_BACKUP"
        ok "Keybindings restored from the backup."
    else
        info "No backup found. Resetting the keys to their GNOME defaults."
        gsettings reset org.gnome.mutter overlay-key 2>/dev/null || true
        gsettings reset org.gnome.mutter dynamic-workspaces 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.preferences num-workspaces 2>/dev/null || true
        gsettings reset org.gnome.shell.keybindings toggle-application-view 2>/dev/null || true
        gsettings reset org.gnome.shell.keybindings toggle-quick-settings 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-left 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-right 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-up 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings switch-to-workspace-down 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-left 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-right 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-up 2>/dev/null || true
        gsettings reset org.gnome.desktop.wm.keybindings move-to-monitor-down 2>/dev/null || true

        local i
        for i in {1..9}; do
            gsettings reset org.gnome.shell.keybindings "switch-to-application-$i" 2>/dev/null || true
            gsettings reset org.gnome.shell.keybindings "open-new-window-application-$i" 2>/dev/null || true
        done
        for i in {1..10}; do
            gsettings reset org.gnome.desktop.wm.keybindings "switch-to-workspace-$i" 2>/dev/null || true
            gsettings reset org.gnome.desktop.wm.keybindings "move-to-workspace-$i" 2>/dev/null || true
        done
        ok "GNOME default keybindings restored."
    fi

    if [[ -d "$TOPBAR_SCHEMA_DIR" ]]; then
        local i
        for i in {1..10}; do
            GSETTINGS_SCHEMA_DIR="$TOPBAR_SCHEMA_DIR" \
                gsettings set org.gnome.shell.extensions.mytopbar "workspace-switch-$i" "[]" 2>/dev/null || true
            GSETTINGS_SCHEMA_DIR="$TOPBAR_SCHEMA_DIR" \
                gsettings set org.gnome.shell.extensions.mytopbar "workspace-move-$i" "[]" 2>/dev/null || true
        done
        ok "MyTopBar Super+number workspace bindings cleared."
    fi

    if have gnome-extensions && extension_is_installed "$APP_VIEW_EXT_UUID"; then
        gnome-extensions disable "$APP_VIEW_EXT_UUID" 2>/dev/null || true
        python3 - "$APP_VIEW_EXT_UUID" <<'PY' 2>/dev/null || true
import ast
import subprocess
import sys

uuid = sys.argv[1]
current = subprocess.check_output(
    ["gsettings", "get", "org.gnome.shell", "enabled-extensions"],
    text=True,
).strip()
enabled = [item for item in ast.literal_eval(current) if item != uuid]
subprocess.check_call(
    ["gsettings", "set", "org.gnome.shell", "enabled-extensions", str(enabled)]
)
PY
        ok "Application-view extension disabled."
    fi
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
  - Super+1..9 (and Super+0) create the workspace on demand and switch to it.
  - Super+Shift+1..9 (and Super+Shift+0) move the focused window there.
  - MyTopBar shows an icon + the number of workspaces opened so far.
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
    setup_wallpaper
    setup_font
    setup_keybindings
    setup_shell
    print_summary
}

print_menu() {
    echo -e "${BOLD}Fedora Setup - what would you like to do?${RESET}"
    echo "  1) Full personalization (recommended)"
    echo "  2) Check GNOME environment and extensions"
    echo "  3) Install Papirus-Dark icons"
    echo "  4) Copy wallpapers and set Default.* as background"
    echo "  5) Install JetBrainsMono Nerd Font"
    echo "  6) Configure Super key / workspace shortcuts"
    echo "  7) Configure terminal (Starship, history, completion, aliases)"
    echo "  8) Restore GNOME keybindings"
    echo "  9) Exit"
    echo ""
}

interactive_menu() {
    print_menu

    local choice
    if [[ -t 0 ]]; then
        read -r -p "Select an option [1-9] (default 1): " choice
    elif [[ -e /dev/tty ]]; then
        read -r -p "Select an option [1-9] (default 1): " choice < /dev/tty
    else
        choice="1"
    fi

    case "${choice:-1}" in
        1) run_all ;;
        2) check_environment; check_extensions ;;
        3) setup_icons ;;
        4) setup_wallpaper ;;
        5) setup_font ;;
        6) setup_keybindings ;;
        7) setup_shell ;;
        8) restore_keybindings ;;
        9|q|Q) echo "Operation cancelled."; exit 0 ;;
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
  wallpaper      Copy wallpapers to ~/Pictures/wallpaper and set Default.*
  font           Install the JetBrainsMono Nerd Font
  keybindings    Super -> app grid, Super+1..0 -> workspaces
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
            all|check|icons|wallpaper|font|keybindings|shell|restore|menu) action="$1" ;;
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
        wallpaper) setup_wallpaper ;;
        font) setup_font ;;
        keybindings) setup_keybindings ;;
        shell) setup_shell ;;
        restore) restore_keybindings ;;
        *) error "Unknown command: $action"; print_usage; exit 1 ;;
    esac
}

if [[ -z "${BASH_SOURCE[0]:-}" || "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
