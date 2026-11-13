#!/usr/bin/env bash
# Download Audiveris (optical music recognition) into tools/, which git ignores.
#
#   scripts/setup-audiveris.sh                    # the pinned version; asks you to accept its license
#   scripts/setup-audiveris.sh --accept-license   # you've read the license (AGPL-3.0) and accept it
#   AUDIVERIS_VERSION=5.11.0 scripts/setup-audiveris.sh
#
# macOS: the official app (it brings its own Java). Linux (Ubuntu): the official .deb, unpacked into tools/
# without installing system-wide. Windows: install the official .msi by hand (see README).
# The server finds it in tools/ automatically; or set ROSETTE_AUDIVERIS_PATH in .env to use another copy.
set -euo pipefail

VERSION="${AUDIVERIS_VERSION:-5.11.0}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="$ROOT/tools"
BASE="https://github.com/Audiveris/audiveris/releases/download/$VERSION"
mkdir -p "$TOOLS"

# Audiveris is free software under the GNU AGPL-3.0. The macOS download asks you to agree to it before it opens.
accept_license() {
  [[ "${1:-}" == "--accept-license" ]] && return 0
  echo "Audiveris is licensed under the GNU Affero General Public License v3.0:"
  echo "  https://github.com/Audiveris/audiveris/blob/$VERSION/LICENSE"
  read -r -p "Do you accept this license? [y/N] " answer
  [[ "$answer" =~ ^[Yy] ]] || { echo "Not installed."; exit 1; }
}

case "$(uname -s)" in
  Darwin)
    if [[ -x "$TOOLS/Audiveris.app/Contents/MacOS/Audiveris" ]]; then
      echo "Audiveris is already in tools/. Delete tools/Audiveris.app to download it again."; exit 0
    fi
    accept_license "${1:-}"
    case "$(uname -m)" in arm64) ARCH=arm64 ;; *) ARCH=x86_64 ;; esac
    FILE="Audiveris-$VERSION-macosx-$ARCH.dmg"
    echo "Downloading $FILE (about 85 MB)..."
    curl -fL --progress-bar -o "$TOOLS/$FILE" "$BASE/$FILE"
    MNT="$(mktemp -d)"
    # the disk image shows the license and waits for "Y"; you accepted above
    echo Y | PAGER=cat hdiutil attach -nobrowse -quiet -mountpoint "$MNT" "$TOOLS/$FILE" > /dev/null
    trap 'hdiutil detach -quiet "$MNT" || true; rm -f "$TOOLS/$FILE"' EXIT
    cp -R "$MNT/Audiveris.app" "$TOOLS/"
    EXE="$TOOLS/Audiveris.app/Contents/MacOS/Audiveris"
    ;;
  Linux)
    if [[ -x "$TOOLS/audiveris/opt/audiveris/bin/Audiveris" ]]; then
      echo "Audiveris is already in tools/. Delete tools/audiveris to download it again."; exit 0
    fi
    accept_license "${1:-}"
    [[ "$(uname -m)" == "x86_64" ]] || { echo "Official Linux builds are x86_64 only. Use Docker or build from source."; exit 1; }
    UBUNTU="$(. /etc/os-release 2>/dev/null && echo "${VERSION_ID:-24.04}")"
    [[ "$UBUNTU" == 22.* ]] && UB=22.04 || UB=24.04
    FILE="Audiveris-$VERSION-ubuntu$UB-x86_64.deb"
    echo "Downloading $FILE..."
    curl -fL --progress-bar -o "$TOOLS/$FILE" "$BASE/$FILE"
    trap 'rm -f "$TOOLS/$FILE"' EXIT
    mkdir -p "$TOOLS/audiveris"
    dpkg-deb -x "$TOOLS/$FILE" "$TOOLS/audiveris"
    EXE="$TOOLS/audiveris/opt/audiveris/bin/Audiveris"
    ;;
  *)
    echo "On Windows, install Audiveris-$VERSION-windows-x86_64.msi from"
    echo "  https://github.com/Audiveris/audiveris/releases/tag/$VERSION"
    echo "then set ROSETTE_AUDIVERIS_PATH in .env if it isn't in C:\\Program Files\\Audiveris."
    exit 1
    ;;
esac

if [[ -x "$EXE" ]]; then
  echo "Audiveris $VERSION is ready: $EXE"
else
  echo "Something went wrong: $EXE not found."; exit 1
fi
