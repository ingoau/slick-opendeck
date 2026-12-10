// End-to-end test against your real Slack, through Slick MCP. It presses every key, checks Slack's
// actual state after each press (not just what the key shows), and puts everything back.
//
// THIS CHANGES YOUR SLACK while it runs: it mutes and unmutes you, turns your camera off and on,
// sets and clears Do Not Disturb and a status, and switches channels. Run it while you're in a
// huddle to cover the huddle keys. It never leaves the huddle unless you pass --really-leave.
//
//   SLICK_MCP_TOKEN=… node test/e2e.js [--really-leave]
//
// Each press uses one Slick MCP receipt (about 30 per run).

"use strict";

const { SlickMcp } = require("../io.github.ingoau.slick.sdPlugin/mcp.js");
const { startDeck, sleep } = require("./fake-opendeck.js");

const token = process.env.SLICK_MCP_TOKEN;
if (!token) {
	console.error("Set SLICK_MCP_TOKEN");
	process.exit(2);
}
const mcp = new SlickMcp({ url: process.env.SLICK_MCP_URL || "http://127.0.0.1:38465/mcp", token, clientName: "slick-opendeck-e2e" });
const reallyLeave = process.argv.includes("--really-leave");

// ---- Reading Slack's real state ----
const self = async () => (await mcp.callTool("slack_get_state", { path: "peers.self", depth: 1 }))?.value ?? {};
const dnd = async () => (await mcp.callTool("slack_get_state", { path: "dndV2.currentMemberSnooze", depth: 1 }))?.value ?? {};
const activeStatuses = async () =>
	Object.values((await mcp.callTool("slack_get_state", { path: "customStatus", depth: 2 }))?.value ?? {}).filter((s) => s?.is_active);
// The redux route can be stale; the URL is what Slack is really showing. (Uses a receipt.)
const href = async () => (await mcp.callTool("slack_evaluate", { code: "await new Promise(r => setTimeout(r, 300)); return { href: location.href }" }))?.href;
async function inHuddle() {
	try {
		await mcp.callTool("slack_read_ui", { selector: 'button[aria-label="Leave huddle"]', limit: 1 });
		return true;
	} catch (e) {
		if (/not found/i.test(e.message)) return false;
		throw e;
	}
}

async function until(what, fn, timeoutMs = 8000) {
	const end = Date.now() + timeoutMs;
	let last;
	while (Date.now() < end) {
		last = await fn();
		if (last === true) return;
		await sleep(250);
	}
	throw new Error(`timed out waiting for ${what}`);
}

// ---- Test runner ----
const results = [];
async function test(name, fn) {
	process.stdout.write(`• ${name} … `);
	try {
		await fn();
		results.push({ name, ok: true });
		console.log("ok");
	} catch (e) {
		results.push({ name, ok: false, error: e.message });
		console.log(`FAILED: ${e.message}`);
	}
}
const skip = (name, why) => {
	results.push({ name, ok: null, error: why });
	console.log(`• ${name} … skipped (${why})`);
};

(async () => {
	// ---- Remember what to put back ----
	const huddle = await inHuddle();
	const s0 = await self();
	const original = {
		mic: s0.isMicrophoneEnabled,
		cam: s0.isCameraEnabled,
		dnd: await dnd(),
		statuses: await activeStatuses(),
		href: await href(),
	};
	const originalChannel = original.href?.match(/\/client\/[^/]+\/([CDG][A-Z0-9]+)/)?.[1] ?? null;
	console.log(`Before: huddle=${huddle} mic=${original.mic} cam=${original.cam} dnd=${Boolean(original.dnd.snoozeEnabled)} statuses=${original.statuses.length} view=${original.href}\n`);

	// A channel to jump to that isn't the one on screen.
	const unreads = await mcp.callTool("slack_get_unreads", { limit: 50 });
	const target = unreads?.conversations?.find((c) => c.id !== originalChannel && /^C/.test(c.id))?.id;

	const deck = await startDeck({
		keys: [
			{ id: "mic", kind: "mic" },
			{ id: "mic-mute", kind: "mic", settings: { mode: "mute" } },
			{ id: "mic-unmute", kind: "mic", settings: { mode: "unmute" } },
			{ id: "ptt", kind: "ptt" },
			{ id: "ptm", kind: "ptt", settings: { mode: "mute" } },
			{ id: "camera", kind: "camera" },
			{ id: "leave", kind: "leave", settings: { holdMs: 600 } },
			{ id: "dnd", kind: "dnd", settings: { minutes: 15 } },
			{ id: "status", kind: "status", settings: { text: "Testing my stream deck", emoji: ":test_tube:", minutes: 10 } },
			{ id: "mentions", kind: "mentions" },
			{ id: "channel", kind: "channel", settings: { id: target ?? "C0000000", label: "test" } },
		],
	});
	await deck.waitForLabel("dnd", /DND/, 10_000);

	const micIs = (want) => async () => (await self()).isMicrophoneEnabled === want;
	const camIs = (want) => async () => (await self()).isCameraEnabled === want;

	if (!huddle) {
		for (const n of ["mic toggle", "mic mute/unmute", "push to talk", "push to mute", "camera toggle", "leave (short tap)"]) skip(n, "not in a huddle");
		await test("huddle keys show NO HUDDLE and refuse presses", async () => {
			await deck.waitForLabel("mic", /NO HUDDLE/);
			const before = deck.alerts.length;
			await deck.press("mic");
			await until("an alert", async () => deck.alerts.length > before, 3000);
		});
	} else {
		await test("mic toggle", async () => {
			const start = (await self()).isMicrophoneEnabled;
			await deck.press("mic");
			await until(`mic ${!start}`, micIs(!start));
			await deck.waitForLabel("mic", start ? /^MUTED$/ : /^UNMUTED$/);
			await deck.press("mic");
			await until(`mic ${start}`, micIs(start));
			await deck.waitForLabel("mic", start ? /^UNMUTED$/ : /^MUTED$/);
		});

		await test("mic mute/unmute", async () => {
			await deck.press("mic-mute");
			await until("mic muted", micIs(false));
			await deck.press("mic-mute"); // pressing again stays muted
			await sleep(800);
			if ((await self()).isMicrophoneEnabled !== false) throw new Error("second mute press unmuted");
			await deck.press("mic-unmute");
			await until("mic live", micIs(true));
		});

		await test("push to talk (hold unmutes, release mutes)", async () => {
			await deck.press("mic-mute");
			await until("mic muted", micIs(false));
			deck.down("ptt");
			await until("mic live while held", micIs(true));
			await deck.waitForLabel("ptt", /TALKING/);
			deck.up("ptt");
			await until("mic muted after release", micIs(false));
		});

		await test("push to talk (quick tap ends muted)", async () => {
			await deck.press("ptt", 30);
			await sleep(1500);
			if ((await self()).isMicrophoneEnabled !== false) throw new Error("mic left live after a quick tap");
		});

		await test("push to mute (hold mutes, release unmutes)", async () => {
			await deck.press("mic-unmute");
			await until("mic live", micIs(true));
			deck.down("ptm");
			await until("mic muted while held", micIs(false));
			deck.up("ptm");
			await until("mic live after release", micIs(true));
		});

		await test("camera toggle", async () => {
			const start = (await self()).isCameraEnabled;
			await deck.press("camera");
			await until(`camera ${!start}`, camIs(!start));
			await deck.waitForLabel("camera", start ? /CAM OFF/ : /CAM ON/);
			await deck.press("camera");
			await until(`camera ${start}`, camIs(start));
		});

		await test("leave (short tap doesn't leave)", async () => {
			await deck.press("leave", 150);
			await sleep(1500);
			if (!(await inHuddle())) throw new Error("left the huddle on a short tap");
			await deck.waitForLabel("leave", /LEAVE/);
		});
	}

	await test("do not disturb on, then off", async () => {
		const wasOn = Boolean((await dnd()).snoozeEnabled);
		if (wasOn) {
			await deck.press("dnd");
			await until("DND off", async () => !(await dnd()).snoozeEnabled);
		}
		await deck.press("dnd");
		await until("DND on", async () => Boolean((await dnd()).snoozeEnabled));
		await deck.waitForLabel("dnd", /DND (1[45]M|15M)/);
		await deck.press("dnd");
		await until("DND off", async () => !(await dnd()).snoozeEnabled);
	});

	await test("status set, then cleared", async () => {
		await deck.press("status");
		await until("status set", async () => (await activeStatuses()).some((s) => s.text === "Testing my stream deck" && s.emoji === ":test_tube:"));
		await sleep(5500); // the status poll runs every 5 s
		await deck.press("status");
		await until("status cleared", async () => !(await activeStatuses()).some((s) => s.text === "Testing my stream deck"));
	});

	await test("mentions opens Activity", async () => {
		await deck.press("mentions");
		await until("Activity", async () => /activity/.test((await href()) ?? ""), 5000);
	});

	if (target) {
		await test("channel opens the channel", async () => {
			await deck.press("channel");
			await until(`channel ${target}`, async () => ((await href()) ?? "").includes(target), 5000);
		});
	} else skip("channel opens the channel", "no other channel with unreads to jump to");

	if (huddle && reallyLeave) {
		await test("leave (hold leaves)", async () => {
			await deck.press("leave", 900);
			await until("out of the huddle", async () => !(await inHuddle()), 6000);
			await deck.waitForLabel("leave", /NO HUDDLE/);
		});
	}

	deck.stop();

	// ---- Put everything back ----
	console.log("\nRestoring…");
	const restore = [];
	if (huddle && !reallyLeave) {
		const now = await self();
		if (typeof original.mic === "boolean" && now.isMicrophoneEnabled !== original.mic) {
			await mcp.callTool("slack_dispatch_action", { name: "setSelfMicrophone", args: { isMicrophoneEnabled: original.mic, source: "KeyboardShortcut" } });
			restore.push(`mic → ${original.mic}`);
		}
		if (typeof original.cam === "boolean" && now.isCameraEnabled !== original.cam) {
			await mcp.callTool("slack_dispatch_action", { name: "toggleVideo", args: { setVideoEnabled: original.cam }, store: "client" });
			restore.push(`camera → ${original.cam}`);
		}
	}
	if (original.dnd.snoozeEnabled && original.dnd.snoozeEndTs) {
		const minutes = Math.ceil((original.dnd.snoozeEndTs * 1000 - Date.now()) / 60000);
		if (minutes > 0) {
			await mcp.callTool("slack_set_dnd", { minutes: Math.min(1440, minutes) });
			restore.push(`DND → ${minutes} min`);
		}
	}
	const st = original.statuses[0];
	if (st) {
		await mcp.callTool("slack_set_status", { text: st.text ?? "", emoji: st.emoji ?? "", expires_at: st.date_expire ?? 0 });
		restore.push(`status → ${st.text || st.emoji}`);
	}
	if (originalChannel) {
		await mcp.callTool("slack_open", { uri: `slack://channel?team=${(await teamId()) ?? ""}&id=${originalChannel}` });
		restore.push(`view → ${originalChannel}`);
	}
	const s1 = await self();
	console.log(`  ${restore.join(", ") || "nothing to restore"}`);
	console.log(`After:  mic=${s1.isMicrophoneEnabled} cam=${s1.isCameraEnabled} dnd=${Boolean((await dnd()).snoozeEnabled)} view=${await href()}`);

	await mcp.close();
	const failed = results.filter((r) => r.ok === false);
	const passed = results.filter((r) => r.ok === true).length;
	console.log(`\n${passed} passed, ${failed.length} failed, ${results.length - passed - failed.length} skipped`);
	process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
	console.error("E2E crashed:", e);
	process.exit(1);
});

async function teamId() {
	const windows = await mcp.callTool("slack_get_workspaces", {});
	const win = (Array.isArray(windows) ? windows : []).find((w) => w.focused) ?? windows?.[0];
	return win?.workspaces?.find((w) => /^T/.test(w.id))?.id ?? win?.workspace_id;
}
