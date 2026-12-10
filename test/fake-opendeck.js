// A stand-in for OpenDeck: runs plugin.js against a local WebSocket server, puts keys on a fake
// deck, presses them, and records what the plugin draws. No dependencies; Node 22+.

"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");
const { spawn } = require("node:child_process");

const PLUGIN_DIR = path.join(__dirname, "..", "io.github.ingoau.slick.sdPlugin");
const PREFIX = "io.github.ingoau.slick.";

/** A minimal WebSocket server: text frames only. */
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
				let head;
				if (len < 126) head = Buffer.from([0x81, len]);
				else if (len < 65536) head = Buffer.from([0x81, 126, len >> 8, len & 255]);
				else {
					head = Buffer.alloc(10);
					head[0] = 0x81;
					head[1] = 127;
					head.writeBigUInt64BE(BigInt(len), 2);
				}
				socket.write(Buffer.concat([head, data]));
			},
			onmessage: () => {},
		};
		socket.on("error", () => {});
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pulls the label and badge text back out of a key image. */
function decodeImage(dataUri) {
	const svg = Buffer.from(dataUri.split(",")[1], "base64").toString();
	const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
	const hasBadge = svg.includes('r="22"');
	return { svg, label: texts[0] ?? "", badge: hasBadge ? texts.at(-1) : null };
}

/**
 * Starts the plugin with the given keys on a fake deck.
 * @param {{ keys: { kind: string, settings?: object }[], globals?: object, log?: boolean }} opts
 */
function startDeck({ keys, globals = {}, log = false }) {
	return new Promise((resolve) => {
		const images = new Map();
		const alerts = [];
		let conn;
		// Keys are addressed by `id` (defaults to the kind), so a deck can hold two keys of one kind.
		for (const k of keys) k.id ??= k.kind;
		const ctx = (id) => `ctx-${id}`;
		const keyOf = (id) => keys.find((k) => k.id === id) ?? { id, kind: id };
		const msg = (event, id, extra = {}) => {
			const k = keyOf(id);
			return JSON.stringify({ event, action: PREFIX + k.kind, context: ctx(id), device: "dev", payload: { settings: k.settings ?? {}, ...extra } });
		};

		const deck = {
			images,
			alerts,
			label: (id) => images.get(ctx(id))?.label ?? null,
			badge: (id) => images.get(ctx(id))?.badge ?? null,
			down: (id) => conn.send(msg("keyDown", id)),
			up: (id) => conn.send(msg("keyUp", id)),
			async press(id, holdMs = 120) {
				deck.down(id);
				await sleep(holdMs);
				deck.up(id);
			},
			async waitForLabel(id, test, timeoutMs = 8000) {
				const ok = typeof test === "function" ? test : (l) => test.test(l);
				const end = Date.now() + timeoutMs;
				while (Date.now() < end) {
					const l = deck.label(id);
					if (l !== null && ok(l)) return l;
					await sleep(100);
				}
				throw new Error(`${id} key never showed ${test} (last: ${deck.label(id)})`);
			},
			stop() {
				child.kill("SIGTERM");
				server.close();
			},
		};

		const server = wsServer((c) => {
			conn = c;
			c.onmessage = (text) => {
				const m = JSON.parse(text);
				if (m.event === "registerPlugin") {
					c.send(JSON.stringify({ event: "didReceiveGlobalSettings", payload: { settings: globals } }));
					for (const k of keys) c.send(msg("willAppear", k.id, { controller: "Keypad", coordinates: { row: 0, column: 0 } }));
					resolve(deck);
				}
				if (m.event === "setImage") {
					const img = decodeImage(m.payload.image);
					const prev = images.get(m.context);
					images.set(m.context, img);
					if (log && (!prev || prev.label !== img.label || prev.badge !== img.badge)) {
						console.log(`  key ${m.context.replace("ctx-", "").padEnd(9)} ${img.label}${img.badge ? `  [badge ${img.badge}]` : ""}`);
					}
				}
				if (m.event === "showAlert" || m.event === "showOk") {
					alerts.push({ id: m.context.replace("ctx-", ""), event: m.event, at: Date.now() });
					if (log) console.log(`  key ${m.context.replace("ctx-", "").padEnd(9)} ${m.event}`);
				}
			};
		});

		let child;
		server.listen(0, "127.0.0.1", () => {
			child = spawn(
				process.execPath,
				[
					path.join(PLUGIN_DIR, "plugin.js"),
					"-port", String(server.address().port),
					"-pluginUUID", "io.github.ingoau.slick.sdPlugin",
					"-registerEvent", "registerPlugin",
					"-info", JSON.stringify({ application: { platform: process.platform === "darwin" ? "mac" : process.platform } }),
				],
				{ cwd: PLUGIN_DIR, env: process.env, stdio: ["ignore", "pipe", "pipe"] },
			);
			child.stdout.on("data", (d) => log && process.stdout.write(`  [plugin] ${d}`));
			child.stderr.on("data", (d) => process.stdout.write(`  [plugin:err] ${d}`));
		});
	});
}

module.exports = { startDeck, sleep, PLUGIN_DIR };
