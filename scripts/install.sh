#!/bin/sh
# Copies the plugin into OpenDeck's plugins folder. Re-run it after editing, then restart OpenDeck.
# (A symlink doesn't work: OpenDeck refuses to serve the settings page and icons from outside its
# plugins folder, so the key settings panel comes up empty.)
set -eu

PLUGIN=io.github.ingoau.slick.sdPlugin
SRC="$(cd "$(dirname "$0")/.." && pwd)/$PLUGIN"

case "$(uname -s)" in
	Darwin) DEST="$HOME/Library/Application Support/opendeck/plugins" ;;
	Linux)
		if [ -d "$HOME/.var/app/me.amankhanna.opendeck" ]; then
			DEST="$HOME/.var/app/me.amankhanna.opendeck/config/opendeck/plugins"
		else
			DEST="${XDG_CONFIG_HOME:-$HOME/.config}/opendeck/plugins"
		fi
		;;
	*) echo "On Windows, copy $PLUGIN into %APPDATA%\\opendeck\\plugins" >&2; exit 1 ;;
esac

mkdir -p "$DEST"
rm -rf "${DEST:?}/$PLUGIN"
cp -R "$SRC" "$DEST/$PLUGIN"
rm -rf "$DEST/$PLUGIN/logs"
echo "Copied to $DEST/$PLUGIN"
echo "Restart OpenDeck to load it."
