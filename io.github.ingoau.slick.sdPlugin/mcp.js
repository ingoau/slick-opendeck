// Minimal MCP (Streamable HTTP) client for Slick's local "Slick MCP" server.
// Keeps one session open and re-initialises it if Slick restarts. No dependencies.

"use strict";

const PROTOCOL = "2025-06-18";

class McpError extends Error {
	constructor(message, { connection = false, auth = false, status } = {}) {
		super(message);
		this.connection = connection;
		this.auth = auth;
		this.status = status;
	}
}

class SlickMcp {
	constructor({ url, token, timeoutMs = 10_000, clientName = "opendeck-slick", clientVersion = "0.0.0" }) {
		this.url = url;
		this.token = token;
		this.timeoutMs = timeoutMs;
		this.clientInfo = { name: clientName, version: clientVersion };
		this.session = null;
		this.initialising = null;
		this.nextId = 1;
	}

	async #post(body, { withSession = true } = {}) {
		const headers = {
			Authorization: `Bearer ${this.token}`,
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		};
		if (withSession && this.session) {
			headers["Mcp-Session-Id"] = this.session;
			headers["MCP-Protocol-Version"] = PROTOCOL;
		}
		let res;
		try {
			res = await fetch(this.url, {
				method: "POST",
				headers,
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(this.timeoutMs),
			});
		} catch (e) {
			throw new McpError(`Cannot reach Slick MCP at ${this.url}: ${e.cause?.code ?? e.message}`, { connection: true });
		}
		const text = await res.text();
		if (res.status === 401 || res.status === 403) {
			throw new McpError("Slick MCP rejected the token", { connection: true, auth: true, status: res.status });
		}
		if (!res.ok) throw new McpError(`Slick MCP HTTP ${res.status}: ${text.slice(0, 200)}`, { status: res.status });
		return { res, message: parseBody(text) };
	}

	async #initialise() {
		this.session = null;
		const { res } = await this.#post(
			{
				jsonrpc: "2.0",
				id: this.nextId++,
				method: "initialize",
				params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: this.clientInfo },
			},
			{ withSession: false },
		);
		this.session = res.headers.get("mcp-session-id");
		await this.#post({ jsonrpc: "2.0", method: "notifications/initialized" });
	}

	async #ensureSession() {
		if (this.session) return;
		this.initialising ??= this.#initialise().finally(() => (this.initialising = null));
		await this.initialising;
	}

	/** Calls an MCP tool and returns `structuredContent.data` (or the raw result). Throws on tool errors. */
	async callTool(name, args = {}, retry = true) {
		await this.#ensureSession();
		let message;
		try {
			({ message } = await this.#post({
				jsonrpc: "2.0",
				id: this.nextId++,
				method: "tools/call",
				params: { name, arguments: args },
			}));
		} catch (e) {
			// Session expired or Slick restarted: start a new session once.
			if (retry && (e.status === 404 || e.status === 400)) {
				this.session = null;
				return this.callTool(name, args, false);
			}
			throw e;
		}
		if (message?.error) throw new McpError(message.error.message ?? JSON.stringify(message.error));
		const result = message?.result;
		if (result?.isError) throw new McpError(result.content?.map((c) => c.text).join(" ") || `${name} failed`);
		return result?.structuredContent?.data ?? result;
	}

	async close() {
		const session = this.session;
		this.session = null;
		if (!session) return;
		try {
			await fetch(this.url, {
				method: "DELETE",
				headers: { Authorization: `Bearer ${this.token}`, "Mcp-Session-Id": session, "MCP-Protocol-Version": PROTOCOL },
				signal: AbortSignal.timeout(2000),
			});
		} catch {
			// Slick may already be gone.
		}
	}
}

/** Responses arrive as JSON or as a server-sent event stream; take the last `data:` line. */
function parseBody(text) {
	if (!text) return null;
	const data = text
		.split("\n")
		.filter((line) => line.startsWith("data: "))
		.map((line) => line.slice(6));
	try {
		return JSON.parse(data.length ? data.at(-1) : text);
	} catch {
		return null;
	}
}

module.exports = { SlickMcp, McpError };
