# Slick for OpenDeck

An [OpenDeck](https://github.com/nekename/OpenDeck) plugin that puts Slack on your stream controller: huddle mic, push-to-talk, camera and leave, plus Do Not Disturb, status presets, a mentions badge and channel shortcuts. Every key shows live state.

It talks to Slack through [Slick](https://github.com/3kh0/slick)'s **Slick MCP** plugin, a local server inside the Slick desktop client, and calls Slack's own actions as you. It's an ordinary Stream Deck SDK v2 Node plugin, so it should also load in the Elgato Stream Deck app, but it's only tested on OpenDeck.

Not affiliated with Slack, Salesforce, Elgato or Slick.

## Keys

| Key | Press | Shows |
|---|---|---|
| **Huddle mic** | Toggle, mute or unmute (setting) | Green **UNMUTED**, red **MUTED**, grey **NO HUDDLE** |
| **Push to talk** | Hold to unmute, or hold to mute (setting) | **TALKING** while held |
| **Huddle camera** | Toggle, on or off (setting) | **CAM ON** / **CAM OFF** |
| **Leave huddle** | Hold (600 ms by default) to leave | Red while you're in a huddle |
| **Do Not Disturb** | Pause notifications for N minutes; press again to resume | Time left, e.g. **DND 45M** |
| **Status preset** | Set a status (text, emoji, expiry); press again to clear it | Blue while it's your status |
| **Mentions** | Open Activity | Unread mention count |
| **Open channel or DM** | Jump to a channel (C…) or DM a person (U…) | Blue when it has unreads, red badge for mentions |

Huddle keys skip the press (and flash a warning) when you're not in a huddle.

## Install

You need [Slick](https://github.com/3kh0/slick) with the **Slick MCP** plugin turned on (Preferences → Plugins), OpenDeck 2.x, and Node.js 22 or newer.

1. Get the plugin, either way:
   - From a release: download `io.github.ingoau.slick.streamDeckPlugin`, then in OpenDeck use **Plugins → Install from file**.
   - From source: `scripts/install.sh` (copies the plugin folder into OpenDeck's) and restart OpenDeck. Don't symlink it instead: OpenDeck won't serve the settings page or icons from outside its plugins folder, so the key settings come up empty.
2. Drag a **Slick** key onto your deck and open its settings.
3. Under **Slick connection**, paste your Slick MCP token and press **Save & test**. To find the token: in Slick, open the **Slick MCP** tab, click **Copy JSON configuration**, and copy the value after `Bearer`.

**The token gives full access to your Slack account.** It's stored only in OpenDeck's settings on your computer (or set `SLICK_MCP_TOKEN` in OpenDeck's environment instead). In Slick MCP's **Exposed tools**, this plugin uses `slack_get_state`, `slack_read_ui`, `slack_get_unreads`, `slack_get_workspaces`, `slack_dispatch_action`, `slack_set_dnd`, `slack_set_status`, `slack_keypress`, `slack_open` and `slack_open_conversation`.

## How it works

- **Reading state never writes.** Keys poll with read-only Slick MCP tools: `slack_read_ui` to see whether the huddle bar is showing, `slack_get_state` for `peers.self` (mic and camera), `dndV2` and `customStatus`, and `slack_get_unreads`. Each kind of state is only polled while a key that needs it is on screen.
- **Presses call Slack's own actions**, looked up by name rather than by Slack's minified code. Mic and leave run in Slack's workspace store; the camera only works in its client store:
  - Mic: `setSelfMicrophone({ isMicrophoneEnabled, source })`. It's set explicitly whenever the current state is known, so the key and Slack can't drift apart.
  - Camera: `toggleVideo({ setVideoEnabled })`.
  - Leave: `leaveHuddle`.
  - Activity: Slack's ⌘⇧M / Ctrl+Shift+M shortcut.
  - Channels: a `slack://channel` deep link.
- **Huddle presses run one at a time**, so a quick push-to-talk tap can't arrive out of order. If a page changes while push-to-talk is held, the plugin releases it.

## Limits

- **Receipt limit:** Slick MCP keeps a receipt for every write, meaning every key press here, and refuses writes after 1000. Polling never uses receipts. To reset, quit Slick and delete `~/Library/Application Support/Slick/slick/storage/plugin:SlickMCP/operation-receipts.json` (macOS).
- **Huddle state comes from Slack's main window.** If you're in a huddle in a different workspace than the one that window is showing, the mic and camera state may read as unknown (`MIC ?`). Presses still work.
- Slack's internal actions aren't a public API, so a Slack update can break a key. The key then flashes a warning and the reason goes to OpenDeck's plugin log (`~/Library/Logs/opendeck/plugins/` on macOS).

## Development

```sh
node scripts/build-icons.js              # re-render the static icons in icons/
SLICK_MCP_TOKEN=… node test/harness.js   # fake OpenDeck: renders every key from live Slack state (read-only)
SLICK_MCP_TOKEN=… node test/e2e.js       # presses every key against your real Slack and checks the result
scripts/install.sh                       # copy into OpenDeck (then restart OpenDeck)
scripts/package.sh                       # build dist/io.github.ingoau.slick.streamDeckPlugin
```

`test/e2e.js` changes your Slack while it runs. It mutes and unmutes you, turns the camera off and on, sets and clears DND and a status, and switches channels, then puts it all back. Run it from inside a huddle to cover the huddle keys. It only leaves the huddle if you pass `--really-leave`. A run uses about 30 Slick MCP receipts.

No dependencies: `plugin.js`, `mcp.js` and `icons.js` run on Node.js 22+ as they are.

## Credits

- Slick logo and app icon: from [Slick](https://github.com/3kh0/slick) (`assets/desktop.svg`, `assets/icon.png`).
- Other icons: [Lucide](https://lucide.dev) (ISC licence).
- The Slick MCP client and the huddle approach come from [slick-bitfrost](https://github.com/ingoau/slick-bitfrost), the Bitfocus Companion version.

MIT licence.
