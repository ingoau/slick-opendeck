// Renders one key of each action from live Slack state, read-only, and writes the images to
// test/out/*.svg. For pressing keys, see test/e2e.js.
//
//   SLICK_MCP_TOKEN=… node test/harness.js

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { startDeck, sleep } = require("./fake-opendeck.js");

const OUT = path.join(__dirname, "out");
const keys = [
	{ kind: "mic" },
	{ kind: "ptt" },
	{ kind: "camera" },
	{ kind: "leave" },
	{ kind: "dnd" },
	{ kind: "status", settings: { text: "Testing a deck", emoji: ":test_tube:" } },
	{ kind: "mentions" },
	{ kind: "channel", settings: { id: process.env.TEST_CHANNEL || "C0266FRGV", label: "lounge" } },
];

(async () => {
	const deck = await startDeck({ keys, log: true });
	await sleep(12_000);
	fs.mkdirSync(OUT, { recursive: true });
	for (const [ctx, { svg }] of deck.images) fs.writeFileSync(path.join(OUT, `${ctx.replace("ctx-", "")}.svg`), svg);
	const missing = keys.filter((k) => !deck.images.has(`ctx-${k.kind}`)).map((k) => k.kind);
	console.log(`\nWrote ${deck.images.size} key images to ${OUT}${missing.length ? `; no image for ${missing.join(", ")}` : ""}`);
	deck.stop();
	process.exit(missing.length ? 1 : 0);
})();
