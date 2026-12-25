#!/usr/bin/env bash
# ==============================================================================
# OhShell (TopBar + Dock + Widgets) - Fedora Linux + GNOME Installer
# Supports local execution and remote execution via curl:
#   curl -fsSL https://raw.githubusercontent.com/MrDemonc/Fedora-Customization/main/install.sh | bash
# ==============================================================================
set -e

# Detect script location
if [ -n "$BASH_SOURCE" ]; then
    SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || pwd)"
else
    SCRIPT_DIR="$(pwd)"
fi

EXT_DIR="$HOME/.local/share/gnome-shell/extensions"
UUID="OhShell@demonc"
OLD_UUIDS=("MyTopBar@demonc" "MyDock@demonc" "wave-topbar@demonc" "mac-wave-dock@demonc")

# Colors for terminal output
GREEN="\033[0;32m"
BLUE="\033[0;34m"
YELLOW="\033[1;33m"
CYAN="\033[0;36m"
BOLD="\033[1m"
RESET="\033[0m"

# Remote execution handler (curl ... | bash)
handle_remote_mode() {
    if [ ! -d "$SCRIPT_DIR/OhShell" ]; then
        echo -e "${CYAN}[*] Remote execution detected. Fetching OhShell source files...${RESET}"
        TMP_DIR=$(mktemp -d /tmp/ohshell-ext.XXXXXX)
        trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

        REPO_URL="https://github.com/MrDemonc/Fedora-Customization"
        REPO_BRANCH="main"
        CLONED=0

        if command -v git &>/dev/null; then
            if git clone --depth 1 --branch "$REPO_BRANCH" "$REPO_URL.git" "$TMP_DIR/repo" 2>/dev/null; then
                CLONED=1
                SCRIPT_DIR="$TMP_DIR/repo"
            fi
        fi

        if [ "$CLONED" -eq 0 ]; then
            echo -e "${CYAN}[*] Downloading source tarball from GitHub...${RESET}"
            curl -fsSL "$REPO_URL/archive/refs/heads/$REPO_BRANCH.tar.gz" | tar -xz -C "$TMP_DIR"
            EXTRACTED_DIR=$(find "$TMP_DIR" -maxdepth 1 -type d -name "Fedora-Customization-*" | head -n 1)
            if [ -n "$EXTRACTED_DIR" ] && [ -d "$EXTRACTED_DIR" ]; then
                SCRIPT_DIR="$EXTRACTED_DIR"
            else
                echo -e "${YELLOW}Error: Could not download OhShell source files from repository.${RESET}"
                exit 1
            fi
        fi
        echo -e "${GREEN}[✓] Source files downloaded successfully.${RESET}\n"
    fi
}

print_banner() {
    echo -e "${BLUE}${BOLD}"
    echo "=========================================================="
    echo "          OhShell - Fedora Linux (GNOME) Installer         "
    echo "             (TopBar + Dock + Widgets)                    "
    echo "=========================================================="
    echo -e "${RESET}"
}

enable_in_gsettings() {
    local uuid="$1"
    python3 -c "
import subprocess, ast
try:
    out = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions']).decode().strip()
    lst = ast.literal_eval(out)
    if '$uuid' not in lst:
        lst.append('$uuid')
        subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', str(lst)])
        print('    [+] Extension enabled in org.gnome.shell.enabled-extensions ($uuid).')
    else:
        print('    [*] Extension was already enabled in enabled-extensions.')
except Exception as e:
    print('    [!] Warning updating gsettings:', e)
" 2>/dev/null || true
}

remove_from_gsettings() {
    local uuid="$1"
    python3 -c "
import subprocess, ast
try:
    out = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions']).decode().strip()
    lst = ast.literal_eval(out)
    if '$uuid' in lst:
        lst = [x for x in lst if x != '$uuid']
        subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', str(lst)])
except Exception:
    pass
" 2>/dev/null || true
}

migrate_old_settings() {
    local new_schema_dir="$EXT_DIR/$UUID/schemas"
    local old_uuid old_schema old_dir

    for pair in \
        "MyTopBar@demonc:org.gnome.shell.extensions.mytopbar" \
        "MyDock@demonc:org.gnome.shell.extensions.mydock"; do
        old_uuid="${pair%%:*}"
        old_schema="${pair##*:}"
        old_dir="$EXT_DIR/$old_uuid/schemas"
        [[ -d "$old_dir" ]] || continue

        python3 - "$old_dir" "$new_schema_dir" "$old_schema" <<'PY' 2>/dev/null || true
import os, subprocess, sys

old_dir, new_dir, old_schema = sys.argv[1:4]
env_old = dict(os.environ, GSETTINGS_SCHEMA_DIR=old_dir)
env_new = dict(os.environ, GSETTINGS_SCHEMA_DIR=new_dir)

try:
    out = subprocess.check_output(
        ['gsettings', 'list-recursively', old_schema], env=env_old
    ).decode()
except Exception:
    sys.exit(0)

for line in out.splitlines():
    parts = line.split(' ', 2)
    if len(parts) != 3:
        continue
    _, key, value = parts
    try:
        subprocess.check_call(
            ['gsettings', 'set', 'org.gnome.shell.extensions.ohshell', key, value],
            env=env_new,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except Exception:
        pass
PY
    done
}

remove_old_extensions() {
    local old_uuid
    for old_uuid in "${OLD_UUIDS[@]}"; do
        gnome-extensions disable "$old_uuid" 2>/dev/null || true
        remove_from_gsettings "$old_uuid"
        rm -rf "$EXT_DIR/$old_uuid" 2>/dev/null || true
    done
}

check_fedora_dependencies() {
    local -a missing=()
    local cmd pkg

    for pair in \
        "glib-compile-schemas:glib2" \
        "gsettings:glib2" \
        "python3:python3" \
        "gnome-extensions:gnome-shell"; do
        cmd="${pair%%:*}"
        pkg="${pair##*:}"
        if ! command -v "$cmd" &>/dev/null; then
            local exists=0
            for m in "${missing[@]:-}"; do
                [[ "$m" == "$pkg" ]] && exists=1
            done
            (( exists == 0 )) && missing+=("$pkg")
        fi
    done

    ((${#missing[@]} == 0)) && return 0

    if ! command -v dnf &>/dev/null; then
        echo -e "${YELLOW}    [!] Missing Fedora packages: ${missing[*]} (install them before using OhShell).${RESET}"
        return 1
    fi

    echo -e "${CYAN}[*] Installing missing Fedora packages: ${missing[*]}${RESET}"
    if [[ "${EUID}" -eq 0 ]]; then
        dnf install -y "${missing[@]}"
    else
        sudo dnf install -y "${missing[@]}"
    fi
}

install_ohshell() {
    echo -e "${CYAN}${BOLD}--> Installing OhShell ($UUID)...${RESET}"
    local src="$SCRIPT_DIR/OhShell"
    local dest="$EXT_DIR/$UUID"

    if [ ! -d "$src" ]; then
        echo -e "${YELLOW}Error: Directory not found: $src${RESET}"
        return 1
    fi

    check_fedora_dependencies || return 1

    echo "    1. Compiling GSettings schemas..."
    glib-compile-schemas "$src/schemas"

    echo "    2. Installing extension files to $dest..."
    mkdir -p "$EXT_DIR"
    rm -rf "$dest"
    mkdir -p "$dest"
    cp -r "$src"/* "$dest/"

    echo "    3. Migrating settings from MyTopBar / MyDock (if installed)..."
    migrate_old_settings

    echo "    4. Removing old MyTopBar / MyDock extensions..."
    remove_old_extensions

    echo "    5. Enabling in GNOME Shell..."
    enable_in_gsettings "$UUID"

    echo "    6. Reloading extension in real time..."
    gnome-extensions disable "$UUID" 2>/dev/null || true
    sleep 0.5
    gnome-extensions enable "$UUID" 2>/dev/null || true

    if ! gnome-extensions info "$UUID" >/dev/null 2>&1; then
        echo -e "${YELLOW}    [!] The current GNOME Shell session does not know the new OhShell UUID yet.${RESET}"
        echo -e "${YELLOW}        Log out and back in (on Wayland) to load OhShell.${RESET}"
    fi

    echo -e "${GREEN}    ✓ OhShell successfully installed and activated.${RESET}\n"
}

uninstall_extensions() {
    echo -e "${YELLOW}${BOLD}--> Uninstalling OhShell...${RESET}"
    for uuid in "$UUID" "${OLD_UUIDS[@]}"; do
        gnome-extensions disable "$uuid" 2>/dev/null || true
        remove_from_gsettings "$uuid"
        rm -rf "$EXT_DIR/$uuid"
    done
    echo -e "${GREEN}✓ OhShell has been successfully uninstalled.${RESET}"
}

# --- Main Flow ---
handle_remote_mode
print_banner

ACTION="$1"

# If no argument provided, show interactive menu
if [ -z "$ACTION" ]; then
    echo -e "${BOLD}What would you like to do?${RESET}"
    echo "  1) Install/update OhShell (TopBar + Dock + Widgets) [Recommended]"
    echo "  2) Uninstall OhShell"
    echo "  3) Exit"
    echo ""

    if [ -t 0 ]; then
        read -r -p "Select an option [1-3] (default 1): " USER_CHOICE
    elif [ -e /dev/tty ]; then
        read -r -p "Select an option [1-3] (default 1): " USER_CHOICE < /dev/tty
    else
        USER_CHOICE="1"
    fi

    case "$USER_CHOICE" in
        2)
            ACTION="uninstall"
            ;;
        3|q|Q)
            echo "Operation cancelled."
            exit 0
            ;;
        1|"")
            ACTION="install"
            ;;
        *)
            echo -e "${YELLOW}Invalid option. Installing OhShell by default...${RESET}"
            ACTION="install"
            ;;
    esac
fi

case "$ACTION" in
    1|all|install|ohshell|OhShell|topbar|mytopbar|MyTopBar|dock|mydock|MyDock)
        install_ohshell
        ;;
    4|uninstall|--uninstall|-u)
        uninstall_extensions
        exit 0
        ;;
    *)
        echo "Usage: $0 [install|uninstall]"
        echo ""
        echo "Options:"
        echo "  1, install, all   Install/update OhShell (TopBar + Dock + Widgets)"
        echo "  2, uninstall      Uninstall OhShell"
        exit 1
        ;;
esac

echo -e "${GREEN}${BOLD}=========================================================="
echo "  Installation completed successfully!"
echo -e "==========================================================${RESET}"
echo "OhShell (TopBar + Dock + Widgets) is installed and enabled."
echo ""
echo "To open preferences anytime:"
echo "  gnome-extensions prefs $UUID"
echo "=========================================================="
