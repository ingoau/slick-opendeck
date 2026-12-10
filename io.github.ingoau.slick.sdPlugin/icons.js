// Key images, drawn as SVG at runtime. Icon outlines are from Lucide (https://lucide.dev, ISC licence).

"use strict";

const SLICK_LOGO = require("./slick-logo.js");

/** Filled icons drawn from their own viewBox rather than Lucide's 24×24 stroke grid. */
const FILLED = { slick: SLICK_LOGO };

const ICONS = {
	mic: '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
	micOff:
		'<path d="M12 19v3"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M16.95 16.95A7 7 0 0 1 5 12v-2"/><path d="M18.89 13.23A7 7 0 0 0 19 12v-2"/><path d="m2 2 20 20"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/>',
	video: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
	videoOff:
		'<path d="M10.66 6H14a2 2 0 0 1 2 2v2.5l5.248-3.062A.5.5 0 0 1 22 7.87v8.196"/><path d="M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2"/><path d="m2 2 20 20"/>',
	phoneOff:
		'<path d="M10.1 13.9a14 14 0 0 0 3.732 2.668 1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2 18 18 0 0 1-12.728-5.272"/><path d="M22 2 2 22"/><path d="M4.76 13.582A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 .244.473"/>',
	moon: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
	at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
	hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
	user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
	smile: '<path d="M15 10V9"/><path d="M16.472 15a6 6 0 0 1-8.943 0"/><path d="M9 10V9"/><circle cx="12" cy="12" r="10"/>',
	hand: '<path d="M18 11V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2"/><path d="M14 10V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v2"/><path d="M10 10.5V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
	message: '<path d="M12.7 3H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H20a2 2 0 0 0 2-2v-4.7"/><circle cx="19" cy="6" r="3"/>',
	help: '<circle cx="12" cy="12" r="10"/><path d="M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5"/><path d="M12 17h.01"/>',
};

const COLORS = {
	live: "#16a34a",
	muted: "#dc2626",
	idle: "#27272a",
	off: "#3f3f46",
	warn: "#d97706",
	accent: "#7c3aed",
	info: "#2563eb",
	badge: "#ef4444",
};

const escapeXml = (s) =>
	String(s).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);

/**
 * A full 144×144 key: coloured background, a Lucide icon, a one-line label and an optional badge.
 * @param {{ bg: string, icon: keyof ICONS, label?: string, badge?: string | number | null, fg?: string }} o
 */
function renderKey({ bg, icon, label = "", badge = null, fg = "#ffffff" }) {
	const text = String(label).toUpperCase();
	const size = Math.max(11, Math.min(22, Math.floor(128 / Math.max(1, text.length * 0.62))));
	const iconY = text ? 22 : 36;
	let svg =
		`<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">` +
		`<rect width="144" height="144" rx="20" fill="${bg}"/>` +
		(FILLED[icon]
			? `<svg x="40" y="${iconY}" width="64" height="64" viewBox="${FILLED[icon].viewBox}"><path fill="${fg}" d="${FILLED[icon].d}"/></svg>`
			: `<g transform="translate(40 ${iconY}) scale(2.667)" fill="none" stroke="${fg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[icon] ?? ICONS.help}</g>`);
	if (text) {
		svg += `<text x="72" y="124" text-anchor="middle" font-family="-apple-system, system-ui, 'Segoe UI', sans-serif" font-weight="700" font-size="${size}" fill="${fg}">${escapeXml(text)}</text>`;
	}
	if (badge !== null && badge !== undefined && badge !== "" && badge !== 0) {
		const b = String(badge).length > 2 ? "99+" : String(badge);
		svg +=
			`<circle cx="116" cy="28" r="22" fill="${COLORS.badge}" stroke="#ffffff" stroke-width="3"/>` +
			`<text x="116" y="36" text-anchor="middle" font-family="-apple-system, system-ui, sans-serif" font-weight="800" font-size="${b.length > 2 ? 16 : 22}" fill="#ffffff">${escapeXml(b)}</text>`;
	}
	return svg + "</svg>";
}

/** A white line icon on transparent, for OpenDeck's action list. */
function renderActionIcon(icon) {
	if (FILLED[icon]) {
		return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="${FILLED[icon].viewBox}"><path fill="#ffffff" d="${FILLED[icon].d}"/></svg>`;
	}
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
		`${ICONS[icon]}</svg>`
	);
}

const toDataUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

module.exports = { ICONS, COLORS, renderKey, renderActionIcon, toDataUri };
