#!/bin/sh
# Links (default) or copies the plugin into OpenDeck's plugins folder.
#   scripts/install.sh          symlink, for development: edits apply after restarting the plugin
#   scripts/install.sh --copy   copy the files instead
# Restart OpenDeck afterwards so it picks the plugin up.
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
if [ "${1:-}" = "--copy" ]; then
	cp -R "$SRC" "$DEST/$PLUGIN"
	echo "Copied to $DEST/$PLUGIN"
else
	ln -s "$SRC" "$DEST/$PLUGIN"
	echo "Linked $DEST/$PLUGIN -> $SRC"
fi
echo "Restart OpenDeck to load it."
