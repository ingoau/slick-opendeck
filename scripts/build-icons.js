// Writes the static icons the manifest points at (action list icons and default key images).
// The plugin draws live key images itself at runtime; these are only what OpenDeck shows before that.
// Usage: node scripts/build-icons.js

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { COLORS, renderKey, renderActionIcon } = require("../io.github.ingoau.slick.sdPlugin/icons.js");

const root = path.join(__dirname, "..", "io.github.ingoau.slick.sdPlugin", "icons");

const actions = {
	mic: { icon: "mic", key: { bg: COLORS.live, icon: "mic", label: "Mic" } },
	ptt: { icon: "hand", key: { bg: COLORS.idle, icon: "hand", label: "Hold: talk" } },
	camera: { icon: "video", key: { bg: COLORS.live, icon: "video", label: "Camera" } },
	leave: { icon: "phoneOff", key: { bg: COLORS.muted, icon: "phoneOff", label: "Leave" } },
	dnd: { icon: "moon", key: { bg: COLORS.accent, icon: "moon", label: "DND" } },
	status: { icon: "smile", key: { bg: COLORS.info, icon: "smile", label: "Status" } },
	mentions: { icon: "at", key: { bg: COLORS.idle, icon: "at", label: "Mentions" } },
	channel: { icon: "hash", key: { bg: COLORS.idle, icon: "hash", label: "Channel" } },
};

const write = (rel, svg) => {
	const file = path.join(root, rel);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, svg + "\n");
};

for (const [name, { icon, key }] of Object.entries(actions)) {
	write(`actions/${name}.svg`, renderActionIcon(icon));
	write(`keys/${name}.svg`, renderKey(key));
}
// The plugin icon is Slick's own app icon (icons/plugin.png, plugin@2x.png); the category icon is
// its logo in white, like OpenDeck's other category icons.
write("category.svg", renderActionIcon("slick"));
console.log(`Wrote icons to ${root}`);
