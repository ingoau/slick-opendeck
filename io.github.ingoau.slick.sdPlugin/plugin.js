// OpenDeck plugin: Slack huddle controls, Do Not Disturb, status and unread keys, driven through
// Slick MCP (the local MCP server inside the Slick desktop client). No dependencies; Node.js 22+.
//
// Slick MCP keeps a receipt for every *write* and refuses writes after 1000, so all polling here
// uses read-only tools (slack_get_state, slack_read_ui, slack_get_unreads). Only key presses write.

"use strict";

const { SlickMcp } = require("./mcp.js");
const { COLORS, renderKey, toDataUri } = require("./icons.js");

const VERSION = "0.1.3";
const PREFIX = "io.github.ingoau.slick.";
const DEFAULT_URL = "http://127.0.0.1:38465/mcp";
// Present in Slack's main window only while you're in a huddle (the mini huddle bar).
const HUDDLE_BAR_SELECTOR = 'button[aria-label="Leave huddle"]';

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---- OpenDeck connection ---------------------------------------------------

const args = {};
for (let i = 2; i < process.argv.length - 1; i++) {
	if (process.argv[i].startsWith("-")) args[process.argv[i].slice(1)] = process.argv[i + 1];
}
if (!args.port || !args.pluginUUID || !args.registerEvent) {
	console.error("Expected -port, -pluginUUID and -registerEvent arguments from OpenDeck");
	process.exit(1);
}
if (typeof WebSocket !== "function" || typeof fetch !== "function") {
	console.error(`Node.js 22 or newer is required (running ${process.version})`);
	process.exit(1);
}
let platform = process.platform === "darwin" ? "mac" : process.platform;
try {
	platform = JSON.parse(args.info).application.platform ?? platform;
} catch {}

const ws = new WebSocket(`ws://127.0.0.1:${args.port}`);
const outbox = [];
let wsReady = false;
const send = (message) => (wsReady ? ws.send(JSON.stringify(message)) : outbox.push(message));

ws.addEventListener("open", () => {
	ws.send(JSON.stringify({ event: args.registerEvent, uuid: args.pluginUUID }));
	wsReady = true;
	for (const m of outbox.splice(0)) ws.send(JSON.stringify(m));
	send({ event: "getGlobalSettings", context: args.pluginUUID });
	log(`Connected to OpenDeck (Slick plugin ${VERSION}, ${process.version})`);
});
ws.addEventListener("close", () => {
	log("OpenDeck connection closed, exiting");
	process.exit(0);
});
ws.addEventListener("error", (e) => log("OpenDeck socket error:", e.message ?? e));

// ---- State -----------------------------------------------------------------

/** @type {Map<string, { action: string, settings: Record<string, any>, held?: boolean, holdTimer?: NodeJS.Timeout }>} */
const keys = new Map();
let globals = { url: DEFAULT_URL, token: "", pollMs: 1000 };
/** @type {SlickMcp | null} */
let mcp = null;

const state = {
	/** "setup" (no token), "connecting", "ok", "offline", "auth" */
	conn: "setup",
	connMessage: "",
	/** @type {boolean | null} */ huddle: null,
	/** @type {boolean | null} */ mic: null,
	/** @type {boolean | null} */ cam: null,
	/** @type {{ enabled: boolean, endTs: number | null } | null} */ dnd: null,
	/** @type {{ text: string, emoji: string }[]} */ statuses: [],
	/** @type {{ total: number, mentions: number, byId: Map<string, { unread: boolean, mentions: number }> } | null} */ unreads: null,
	teamId: null,
};

const kind = (action) => (action.startsWith(PREFIX) ? action.slice(PREFIX.length) : action);
const HUDDLE_KINDS = new Set(["mic", "ptt", "camera", "leave"]);

// ---- Rendering --------------------------------------------------------------

function connectionKey() {
	if (state.conn === "setup") return { bg: COLORS.warn, icon: "slick", label: "Set token" };
	if (state.conn === "auth") return { bg: COLORS.muted, icon: "slick", label: "Bad token" };
	if (state.conn === "offline") return { bg: COLORS.off, icon: "slick", label: "No Slick" };
	return null;
}

function keyFor(context) {
	const key = keys.get(context);
	if (!key) return null;
	const s = key.settings;
	const k = kind(key.action);
	const conn = connectionKey();
	if (conn && k !== "channel") return conn;

	const noHuddle = { bg: COLORS.idle, label: "No huddle" };
	switch (k) {
		case "mic":
			if (state.huddle === false) return { ...noHuddle, icon: "micOff" };
			if (state.mic === null) return { bg: COLORS.off, icon: "mic", label: "Mic ?" };
			return state.mic ? { bg: COLORS.live, icon: "mic", label: "Unmuted" } : { bg: COLORS.muted, icon: "micOff", label: "Muted" };
		case "ptt": {
			const toMute = s.mode === "mute";
			if (state.huddle === false) return { ...noHuddle, icon: "hand" };
			if (key.held) return toMute ? { bg: COLORS.muted, icon: "micOff", label: "Muted" } : { bg: COLORS.live, icon: "mic", label: "Talking" };
			return toMute
				? { bg: COLORS.idle, icon: "hand", label: state.mic === false ? "Muted" : "Hold: mute" }
				: { bg: COLORS.idle, icon: "hand", label: state.mic ? "Unmuted" : "Hold: talk" };
		}
		case "camera":
			if (state.huddle === false) return { ...noHuddle, icon: "videoOff" };
			if (state.cam === null) return { bg: COLORS.off, icon: "video", label: "Cam ?" };
			return state.cam ? { bg: COLORS.live, icon: "video", label: "Cam on" } : { bg: COLORS.muted, icon: "videoOff", label: "Cam off" };
		case "leave":
			if (state.huddle === false) return { ...noHuddle, icon: "phoneOff" };
			if (key.held) return { bg: COLORS.warn, icon: "phoneOff", label: "Hold…" };
			return { bg: COLORS.muted, icon: "phoneOff", label: "Leave" };
		case "dnd": {
			if (!state.dnd) return { bg: COLORS.off, icon: "moon", label: "DND" };
			if (!state.dnd.enabled) return { bg: COLORS.idle, icon: "moon", label: `DND ${formatMinutes(minutesSetting(s, 60))}` };
			const left = state.dnd.endTs ? Math.max(0, Math.ceil((state.dnd.endTs * 1000 - Date.now()) / 60000)) : null;
			return { bg: COLORS.accent, icon: "moon", label: left === null ? "DND on" : `DND ${formatMinutes(left)}` };
		}
		case "status": {
			const active = isStatusActive(s);
			return { bg: active ? COLORS.info : COLORS.idle, icon: "smile", label: s.label || s.text || "Clear" };
		}
		case "mentions": {
			const n = state.unreads?.mentions ?? null;
			return { bg: n ? COLORS.muted : COLORS.idle, icon: "at", label: n === null ? "Mentions" : n ? `${n} new` : "No new", badge: null };
		}
		case "channel": {
			const id = String(s.id ?? "").trim();
			if (!id) return { bg: COLORS.warn, icon: "hash", label: "Set ID" };
			const u = state.unreads?.byId.get(id);
			const isDm = /^[UW]/.test(id) || /^D/.test(id);
			return {
				bg: u?.unread ? COLORS.info : COLORS.idle,
				icon: isDm ? "user" : "hash",
				label: s.label || id,
				badge: u?.mentions || null,
			};
		}
		default:
			return { bg: COLORS.off, icon: "help", label: "?" };
	}
}

const lastImage = new Map();
function render(context) {
	const spec = keyFor(context);
	if (!spec) return;
	const image = toDataUri(renderKey(spec));
	if (lastImage.get(context) === image) return;
	lastImage.set(context, image);
	send({ event: "setImage", context, payload: { image, target: 0 } });
}
function renderAll(filter = () => true) {
	for (const [context, key] of keys) if (filter(kind(key.action))) render(context);
}

const formatMinutes = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}` : `${m}m`);
const minutesSetting = (s, fallback) => {
	const n = Number(s.minutes);
	return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};
const normEmoji = (e) => {
	const t = String(e ?? "").trim();
	return t && !t.startsWith(":") ? `:${t}:` : t;
};
function isStatusActive(s) {
	const text = String(s.text ?? "");
	const emoji = normEmoji(s.emoji);
	if (!text && !emoji) return state.statuses.length === 0;
	return state.statuses.some((a) => a.text === text && (!emoji || a.emoji === emoji));
}

// ---- Slick MCP ----------------------------------------------------------------

function configure(settings) {
	const next = {
		url: String(settings?.url || DEFAULT_URL).trim(),
		token: String(settings?.token || process.env.SLICK_MCP_TOKEN || "").trim().replace(/^Bearer\s+/i, ""),
		pollMs: Math.max(250, Number(settings?.pollMs) || 1000),
	};
	const changed = next.url !== globals.url || next.token !== globals.token;
	globals = next;
	if (!changed && mcp) return;
	void mcp?.close();
	mcp = next.token ? new SlickMcp({ url: next.url, token: next.token, clientName: "opendeck-slick", clientVersion: VERSION }) : null;
	log(mcp ? `Using Slick MCP at ${next.url}` : "No Slick MCP token set; add it in any Slick key's settings");
	Object.assign(state, { conn: mcp ? "connecting" : "setup", huddle: null, mic: null, cam: null, dnd: null, unreads: null, teamId: null });
	for (const p of Object.values(pollers)) p.last = 0;
	renderAll();
}

function noteError(e) {
	const conn = e.auth ? "auth" : e.connection ? "offline" : state.conn;
	if (conn !== state.conn || e.message !== state.connMessage) log("Slick MCP:", e.message);
	state.connMessage = e.message;
	if (conn !== state.conn) {
		state.conn = conn;
		renderAll();
	}
}
function noteOk() {
	if (state.conn !== "ok") {
		state.conn = "ok";
		state.connMessage = "";
		log("Slick MCP connected");
		renderAll();
	}
}

async function call(tool, toolArgs) {
	if (!mcp) throw Object.assign(new Error("Slick MCP token not set"), { connection: true });
	try {
		const result = await mcp.callTool(tool, toolArgs);
		noteOk();
		return result;
	} catch (e) {
		noteError(e);
		throw e;
	}
}

// ---- Polling (read-only tools only: no receipts) ----------------------------------

const pollers = {
	huddle: {
		kinds: HUDDLE_KINDS,
		every: () => globals.pollMs,
		async run() {
			let huddle;
			try {
				await call("slack_read_ui", { selector: HUDDLE_BAR_SELECTOR, limit: 1 });
				huddle = true;
			} catch (e) {
				if (e.connection || !/root not found|no element|not found/i.test(e.message)) throw e;
				huddle = false;
			}
			let mic = null;
			let cam = null;
			if (huddle) {
				const self = (await call("slack_get_state", { path: "peers.self", depth: 1 }))?.value;
				if (typeof self?.isMicrophoneEnabled === "boolean") mic = self.isMicrophoneEnabled;
				if (typeof self?.isCameraEnabled === "boolean") cam = self.isCameraEnabled;
			}
			if (huddle !== state.huddle || mic !== state.mic || cam !== state.cam) {
				Object.assign(state, { huddle, mic, cam });
				renderAll((k) => HUDDLE_KINDS.has(k));
			}
		},
	},
	dnd: {
		kinds: new Set(["dnd"]),
		every: () => 5000,
		async run() {
			const v = (await call("slack_get_state", { path: "dndV2.currentMemberSnooze", depth: 1 }))?.value;
			state.dnd = { enabled: Boolean(v?.snoozeEnabled), endTs: v?.snoozeEndTs ?? null };
			renderAll((k) => k === "dnd");
		},
	},
	status: {
		kinds: new Set(["status"]),
		every: () => 5000,
		async run() {
			const v = (await call("slack_get_state", { path: "customStatus", depth: 2 }))?.value ?? {};
			state.statuses = Object.values(v)
				.filter((x) => x && typeof x === "object" && x.is_active)
				.map((x) => ({ text: String(x.text ?? ""), emoji: String(x.emoji ?? "") }));
			renderAll((k) => k === "status");
		},
	},
	unreads: {
		kinds: new Set(["mentions", "channel"]),
		every: () => 10_000,
		async run() {
			const v = await call("slack_get_unreads", { limit: 200 });
			const byId = new Map();
			for (const c of v?.conversations ?? []) byId.set(c.id, { unread: Boolean(c.has_unreads), mentions: Number(c.mention_count) || 0 });
			state.unreads = { total: Number(v?.total) || 0, mentions: Number(v?.total_mentions) || 0, byId };
			renderAll((k) => k === "mentions" || k === "channel");
		},
	},
};
for (const p of Object.values(pollers)) Object.assign(p, { last: 0, busy: false });

function visibleKinds() {
	const set = new Set();
	for (const key of keys.values()) set.add(kind(key.action));
	return set;
}

async function tick() {
	if (!mcp) return;
	const visible = visibleKinds();
	const now = Date.now();
	await Promise.all(
		Object.values(pollers).map(async (p) => {
			if (p.busy || ![...p.kinds].some((k) => visible.has(k))) return;
			// Back off while Slick is unreachable.
			const every = state.conn === "offline" || state.conn === "auth" ? Math.max(5000, p.every()) : p.every();
			if (now - p.last < every) return;
			p.busy = true;
			p.last = now;
			try {
				await p.run();
			} catch {
				// noteError already recorded it.
			} finally {
				p.busy = false;
			}
		}),
	);
}
setInterval(() => void tick(), 250);
// DND countdowns tick down between polls.
setInterval(() => renderAll((k) => k === "dnd"), 30_000);

const refreshSoon = (name, ms = 300) => setTimeout(() => {
	pollers[name].last = 0;
	void tick();
}, ms);

// ---- Actions (writes: each uses one Slick MCP receipt) -------------------------------

// Huddle writes run one at a time, so a quick push-to-talk tap can't arrive out of order.
let huddleQueue = Promise.resolve();
const queueHuddle = (fn) => (huddleQueue = huddleQueue.then(fn, fn));

// Slack runs mic and leave thunks in the workspace ("team") store: on the client store,
// setSelfMicrophone throws reading isMicrophoneBlockedByBrowser. toggleVideo only works on the
// client store.
const dispatch = (name, actionArgs, store = "team") =>
	call("slack_dispatch_action", actionArgs === undefined ? { name, store } : { name, args: actionArgs, store });

async function setMic(enabled) {
	await dispatch("setSelfMicrophone", { isMicrophoneEnabled: enabled, source: "KeyboardShortcut" });
	state.mic = enabled;
	renderAll((k) => HUDDLE_KINDS.has(k));
}

async function setCamera(enabled) {
	await dispatch("toggleVideo", { setVideoEnabled: enabled }, "client");
	state.cam = enabled;
	renderAll((k) => HUDDLE_KINDS.has(k));
}

/** Writes are skipped when we know there's no huddle, so they don't burn receipts. */
function requireHuddle(context) {
	if (state.huddle === false) {
		send({ event: "showAlert", context });
		return false;
	}
	return true;
}

async function guarded(context, fn) {
	try {
		await fn();
	} catch (e) {
		log(`${keys.get(context)?.action ?? "action"} failed:`, e.message);
		send({ event: "showAlert", context });
	}
}

const handlers = {
	mic: {
		down: (ctx, s) =>
			requireHuddle(ctx) &&
			queueHuddle(() =>
				guarded(ctx, async () => {
					if (s.mode === "mute") return setMic(false);
					if (s.mode === "unmute") return setMic(true);
					// Set explicitly when the state is known, so the key and Slack can't drift apart.
					if (state.mic === null) {
						await dispatch("toggleSelfMicrophone");
						refreshSoon("huddle", 100);
					} else await setMic(!state.mic);
				}),
			),
	},
	ptt: {
		down: (ctx, s, key) => {
			if (!requireHuddle(ctx)) return;
			key.held = true;
			render(ctx);
			queueHuddle(() => guarded(ctx, () => setMic(s.mode !== "mute")));
		},
		up: (ctx, s, key) => {
			if (!key.held) return;
			key.held = false;
			render(ctx);
			queueHuddle(() => guarded(ctx, () => setMic(s.mode === "mute")));
		},
	},
	camera: {
		down: (ctx, s) =>
			requireHuddle(ctx) &&
			queueHuddle(() =>
				guarded(ctx, async () => {
					if (s.mode === "off") return setCamera(false);
					if (s.mode === "on") return setCamera(true);
					if (state.cam === null) {
						pollers.huddle.last = 0;
						await pollers.huddle.run();
					}
					await setCamera(!state.cam);
				}),
			),
	},
	leave: {
		down: (ctx, s, key) => {
			if (!requireHuddle(ctx)) return;
			const holdMs = Math.max(0, Number(s.holdMs ?? 600) || 0);
			const fire = () => {
				key.held = false;
				key.holdTimer = undefined;
				render(ctx);
				queueHuddle(() =>
					guarded(ctx, async () => {
						await dispatch("leaveHuddle", { source: "opendeck" });
						send({ event: "showOk", context: ctx });
						refreshSoon("huddle", 800);
					}),
				);
			};
			if (holdMs === 0) return fire();
			key.held = true;
			render(ctx);
			key.holdTimer = setTimeout(fire, holdMs);
		},
		up: (ctx, s, key) => {
			if (!key.holdTimer) return;
			clearTimeout(key.holdTimer);
			key.holdTimer = undefined;
			key.held = false;
			render(ctx);
		},
	},
	dnd: {
		down: (ctx, s) =>
			guarded(ctx, async () => {
				const minutes = state.dnd?.enabled ? 0 : Math.min(1440, Math.max(1, minutesSetting(s, 60)));
				await call("slack_set_dnd", { minutes });
				state.dnd = { enabled: minutes > 0, endTs: minutes ? Math.floor(Date.now() / 1000) + minutes * 60 : null };
				renderAll((k) => k === "dnd");
				refreshSoon("dnd", 1500);
			}),
	},
	status: {
		down: (ctx, s) =>
			guarded(ctx, async () => {
				const text = String(s.text ?? "").slice(0, 100);
				const emoji = normEmoji(s.emoji);
				const clear = (!text && !emoji) || isStatusActive(s);
				const minutes = minutesSetting(s, 0);
				await call("slack_set_status", {
					text: clear ? "" : text,
					emoji: clear ? "" : emoji,
					expires_at: !clear && minutes ? Math.floor(Date.now() / 1000) + minutes * 60 : 0,
				});
				state.statuses = clear ? [] : [{ text, emoji }];
				renderAll((k) => k === "status");
				refreshSoon("status", 1500);
			}),
	},
	mentions: {
		// Slack's "Activity" shortcut.
		down: (ctx) =>
			guarded(ctx, () => call("slack_keypress", { key: "M", modifiers: [platform === "mac" ? "meta" : "control", "shift"] })),
	},
	channel: {
		down: (ctx, s) =>
			guarded(ctx, async () => {
				const id = String(s.id ?? "").trim();
				if (!id) throw new Error("No channel or user ID set");
				if (/^[UW]/.test(id)) {
					await call("slack_open_conversation", { users: id });
					return;
				}
				const team = String(s.team ?? "").trim() || (await teamId());
				await call("slack_open", { uri: `slack://channel?team=${encodeURIComponent(team)}&id=${encodeURIComponent(id)}` });
				refreshSoon("unreads", 1500);
			}),
	},
};

/** The signed-in workspace ID, for slack:// deep links. Read-only lookup, cached. */
async function teamId() {
	if (state.teamId) return state.teamId;
	const windows = await call("slack_get_workspaces", {});
	const win = (Array.isArray(windows) ? windows : []).find((w) => w.focused) ?? windows?.[0];
	const team = win?.workspaces?.find((w) => /^T/.test(w.id))?.id ?? win?.workspace_id;
	if (!team) throw new Error("Couldn't work out the Slack workspace ID; set it in the key's settings");
	state.teamId = team;
	return team;
}

// ---- OpenDeck events ----------------------------------------------------------

ws.addEventListener("message", (event) => {
	let m;
	try {
		m = JSON.parse(event.data);
	} catch {
		return;
	}
	const { event: type, context, action, payload } = m;

	switch (type) {
		case "didReceiveGlobalSettings":
			configure(payload?.settings ?? {});
			return;
		case "willAppear":
			keys.set(context, { action, settings: payload?.settings ?? {} });
			lastImage.delete(context);
			render(context);
			void tick();
			return;
		case "willDisappear": {
			const key = keys.get(context);
			if (key?.holdTimer) clearTimeout(key.holdTimer);
			// Releasing a page mid push-to-talk shouldn't leave the mic open.
			if (key?.held && kind(key.action) === "ptt") handlers.ptt.up(context, key.settings, key);
			keys.delete(context);
			lastImage.delete(context);
			return;
		}
		case "didReceiveSettings": {
			const key = keys.get(context);
			if (!key) return;
			key.settings = payload?.settings ?? {};
			render(context);
			void tick();
			return;
		}
		case "keyDown":
		case "keyUp": {
			const key = keys.get(context) ?? { action, settings: payload?.settings ?? {} };
			if (!keys.has(context)) keys.set(context, key);
			if (payload?.settings) key.settings = payload.settings;
			if (!mcp) {
				send({ event: "showAlert", context });
				return;
			}
			const h = handlers[kind(action)];
			const fn = type === "keyDown" ? h?.down : h?.up;
			if (fn) void fn(context, key.settings, key);
			return;
		}
		case "sendToPlugin":
			void fromPropertyInspector(context, action, payload ?? {});
			return;
	}
});

async function fromPropertyInspector(context, action, payload) {
	const reply = (p) => send({ event: "sendToPropertyInspector", action, context, payload: p });
	if (payload.cmd === "setGlobals") {
		const settings = { ...globals, ...payload.settings };
		send({ event: "setGlobalSettings", context: args.pluginUUID, payload: settings });
		configure(settings);
		reply({ cmd: "globals", settings: { ...globals } });
	}
	if (payload.cmd === "getGlobals") reply({ cmd: "globals", settings: { ...globals } });
	if (payload.cmd === "test" || payload.cmd === "setGlobals") {
		if (!mcp) return reply({ cmd: "status", ok: false, message: "Paste the Slick MCP token first." });
		try {
			const w = await call("slack_get_workspaces", {});
			const names = [...new Set((Array.isArray(w) ? w : []).flatMap((x) => x.workspaces?.map((y) => y.name) ?? []))];
			reply({ cmd: "status", ok: true, message: `Connected${names.length ? ` to ${names.join(", ")}` : ""}.` });
		} catch (e) {
			reply({ cmd: "status", ok: false, message: e.message });
		}
	}
}

process.on("SIGTERM", async () => {
	await mcp?.close();
	process.exit(0);
});
