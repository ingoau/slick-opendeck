// Stands in for OpenDeck: starts plugin.js against a local WebSocket server, puts one key of each
// action on a fake deck and prints what the plugin draws. Read-only unless you pass --press.
//
//   SLICK_MCP_TOKEN=… node test/harness.js            # render every key from live Slick state
//   SLICK_MCP_TOKEN=… node test/harness.js --press dnd # also press one key (this WRITES to Slack)
//
// Needs Node 22+. Writes the rendered keys to test/out/*.svg so you can look at them.

"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const PLUGIN_DIR = path.join(__dirname, "..", "io.github.ingoau.slick.sdPlugin");
const OUT = path.join(__dirname, "out");
const pressIdx = process.argv.indexOf("--press");
const press = pressIdx > 0 ? process.argv[pressIdx + 1] : null;
const kinds = ["mic", "ptt", "camera", "leave", "dnd", "status", "mentions", "channel"];
const settings = {
	status: { text: "Testing a deck", emoji: ":test_tube:" },
	channel: { id: process.env.TEST_CHANNEL || "C0266FRGV", label: "lounge" },
};

// --- a tiny WebSocket server (text frames only), so the harness has no dependencies ---
function wsServer(onConnection) {
	const server = http.createServer();
	server.on("upgrade", (req, socket) => {
		const accept = crypto
			.createHash("sha1")
			.update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
			.digest("base64");
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		let buf = Buffer.alloc(0);
		const conn = {
			send(text) {
				const data = Buffer.from(text);
				const len = data.length;
				const head = len < 126 ? Buffer.from([0x81, len]) : len < 65536 ? Buffer.from([0x81, 126, len >> 8, len & 255]) : (() => {
					const h = Buffer.alloc(10);
					h[0] = 0x81;
					h[1] = 127;
					h.writeBigUInt64BE(BigInt(len), 2);
					return h;
				})();
				socket.write(Buffer.concat([head, data]));
			},
			onmessage: () => {},
		};
		socket.on("data", (chunk) => {
			buf = Buffer.concat([buf, chunk]);
			while (buf.length >= 2) {
				let len = buf[1] & 127;
				let off = 2;
				if (len === 126) (len = buf.readUInt16BE(2)), (off = 4);
				else if (len === 127) (len = Number(buf.readBigUInt64BE(2))), (off = 10);
				const masked = buf[1] & 128;
				const total = off + (masked ? 4 : 0) + len;
				if (buf.length < total) return;
				const mask = masked ? buf.subarray(off, off + 4) : null;
				const data = Buffer.from(buf.subarray(off + (masked ? 4 : 0), total));
				if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
				const opcode = buf[0] & 15;
				buf = buf.subarray(total);
				if (opcode === 1) conn.onmessage(data.toString());
				if (opcode === 8) socket.end();
			}
		});
		onConnection(conn);
	});
	return server;
}

const images = new Map();
const events = [];

const server = wsServer((conn) => {
	conn.onmessage = (text) => {
		const m = JSON.parse(text);
		events.push(m.event);
		if (m.event === "registerPlugin") {
			conn.send(JSON.stringify({ event: "didReceiveGlobalSettings", payload: { settings: {} } }));
			for (const k of kinds) {
				conn.send(
					JSON.stringify({
						event: "willAppear",
						action: `io.github.ingoau.slick.${k}`,
						context: `ctx-${k}`,
						device: "dev",
						payload: { settings: settings[k] ?? {}, controller: "Keypad", coordinates: { row: 0, column: 0 } },
					}),
				);
			}
			if (press) {
				setTimeout(() => {
					console.log(`Pressing ${press}…`);
					const msg = (event) => ({ event, action: `io.github.ingoau.slick.${press}`, context: `ctx-${press}`, device: "dev", payload: { settings: settings[press] ?? {} } });
					conn.send(JSON.stringify(msg("keyDown")));
					setTimeout(() => conn.send(JSON.stringify(msg("keyUp"))), 150);
				}, 4000);
			}
		}
		if (m.event === "setImage") {
			const svg = Buffer.from(m.payload.image.split(",")[1], "base64").toString();
			const label = (svg.match(/<text[^>]*>([^<]*)<\/text>/) ?? [])[1] ?? "";
			const badge = (svg.match(/<\/circle><text[^>]*>([^<]*)<\/text>|r="22"[^>]*\/><text[^>]*>([^<]*)</) ?? []).slice(1).find(Boolean);
			const prev = images.get(m.context);
			images.set(m.context, { label, badge, svg });
			if (!prev || prev.label !== label || prev.badge !== badge) {
				console.log(`${m.context.padEnd(13)} ${label}${badge ? `  [badge ${badge}]` : ""}`);
			}
		}
		if (m.event === "showAlert" || m.event === "showOk") console.log(`${m.context.padEnd(13)} ${m.event}`);
	};
});

server.listen(0, "127.0.0.1", () => {
	const port = server.address().port;
	const child = spawn(
		process.execPath,
		[path.join(PLUGIN_DIR, "plugin.js"), "-port", String(port), "-pluginUUID", "io.github.ingoau.slick.sdPlugin", "-registerEvent", "registerPlugin", "-info", JSON.stringify({ application: { platform: "mac" } })],
		{ cwd: PLUGIN_DIR, env: process.env, stdio: ["ignore", "pipe", "pipe"] },
	);
	child.stdout.on("data", (d) => process.stdout.write(`  [plugin] ${d}`));
	child.stderr.on("data", (d) => process.stdout.write(`  [plugin:err] ${d}`));
	setTimeout(() => {
		fs.mkdirSync(OUT, { recursive: true });
		for (const [ctx, { svg }] of images) fs.writeFileSync(path.join(OUT, `${ctx.replace("ctx-", "")}.svg`), svg);
		console.log(`\nWrote ${images.size} key images to ${OUT}`);
		const missing = kinds.filter((k) => !images.has(`ctx-${k}`));
		if (missing.length) console.log(`No image for: ${missing.join(", ")}`);
		child.kill("SIGTERM");
		server.close();
		process.exit(missing.length ? 1 : 0);
	}, press ? 9000 : 14000);
});
