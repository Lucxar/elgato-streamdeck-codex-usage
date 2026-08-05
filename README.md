# Codex Usage for Stream Deck +

An encoder-only Stream Deck plugin that shows the weekly Codex usage limit for
the ChatGPT account already signed in through the local Codex CLI.

> This is an independent community project. It is not affiliated with,
> endorsed by, or sponsored by OpenAI.

## Features

- Weekly Codex allowance remaining or used, plus reset time, on a Stream Deck + dial
- Rotate the dial to switch between the complementary **Left** and **Used** views
- Press the dial or touch the display to refresh immediately
- Automatic refresh every five minutes
- Fresh private Codex app-server session for every refresh, preventing stale
  login state when Codex is also open elsewhere
- No token, API key, or credentials configuration in the plugin

## Requirements

- A Stream Deck device with rotary encoders, such as Stream Deck +
- Stream Deck app 6.5 or newer
- Windows 10+ or macOS 12+
- [Codex CLI](https://developers.openai.com/codex/cli/) installed in its
  standard location or available as `codex` on `PATH`
- Codex CLI signed in with ChatGPT (`codex login`)

The weekly subscription limit comes from a ChatGPT sign-in. API-key login uses
usage-based API billing and may not expose a weekly Codex subscription limit.
Check the active login with:

```text
codex --version
codex login status
```

## Installation

### Packaged release

Download the latest `.streamDeckPlugin` file from
[GitHub Releases](https://github.com/Lucxar/elgato-streamdeck-codex-usage/releases)
and open it. The Stream Deck app will guide you through installation.

### From source

Building from source additionally requires Node.js 20+ and the Elgato Stream
Deck CLI.

```bash
git clone https://github.com/Lucxar/elgato-streamdeck-codex-usage.git
cd elgato-streamdeck-codex-usage
npm ci
npm run build
streamdeck link com.wegastudios.codex-usage.sdPlugin
```

Then drag **Usage Tracker** from the **Codex Usage** category onto a free dial.

Useful development commands:

```text
npm test
npm run smoke   # opt-in local app-server check; usage values stay hidden
npm run build
npm run validate
npm run package
```

## Usage

| Gesture | Effect |
| --- | --- |
| Press dial | Refresh now |
| Touch display | Refresh now |
| Rotate dial | Switch between weekly percentage left and used |

The display shows either the percentage of the weekly allowance remaining or
the complementary percentage already used, a matching progress bar, and the
time until reset when Codex provides it. The selected view is remembered per
dial. The plugin refreshes in the background every five minutes.

The Property Inspector contains status, a manual refresh button, and Codex CLI
installation guidance. It intentionally has no credentials or token field.

## How it works

1. Before each refresh, the plugin starts a fresh locally installed
   `codex app-server` process using its standard JSONL-over-stdio transport.
2. It sends a read-only request for the current rate limits.
3. It renders only the weekly limit on the encoder display.

The previous helper is closed before the next refresh, which makes the
official Codex CLI reload its own current login state. A failed read is retried
once with another clean helper. The plugin still never reads an auth file or
receives a credential.

The plugin does **not** read `~/.codex/auth.json`, environment tokens, API keys,
browser cookies, or account credentials. Token/key environment variables are
not forwarded to the child process. It does not receive a token from the
Codex CLI, and it does not make authenticated HTTP requests itself. Authentication
and communication with OpenAI remain inside the official Codex CLI process.
On Windows, the plugin additionally verifies that the native executable has a
valid OpenAI Authenticode signature before starting it. On macOS, install Codex
only from OpenAI and keep untrusted executables out of the CLI location and
`PATH`.

See [PRIVACY.md](PRIVACY.md) for the complete data-flow and retention details.

## Experimental compatibility notice

`codex app-server` is currently marked as experimental by the Codex CLI and is
intended primarily for local development and debugging. Its methods or response
shape may change between Codex CLI releases. A future CLI update can therefore
require a plugin update. If the display stops updating after a Codex CLI update,
check this repository for a compatible release.

## Troubleshooting

### `Codex CLI not found`

- Run `codex --version` in a normal terminal.
- Install or update the [Codex CLI](https://developers.openai.com/codex/cli/).
- Ensure `codex` is on `PATH`, then restart the Stream Deck app.

### `Codex is not signed in`

- Run `codex login` and choose ChatGPT sign-in.
- Confirm the result with `codex login status`.
- Restart the Stream Deck app or press the dial to refresh.

### `Weekly limit unavailable`

- Confirm that Codex CLI is signed in with ChatGPT rather than an API key.
- Update Codex CLI and this plugin to compatible versions.
- The app-server interface is experimental; see the compatibility notice above.

### The percentage stays stale while Codex is open

- Install version 1.1.1 or newer. It isolates every refresh in a fresh Codex
  app-server session so a login refresh in another Codex process cannot leave
  Stream Deck on an invalidated session.
- Press the dial once after updating to request an immediate refresh.
- Open the Property Inspector to see the last attempt, last success, failure
  count, and helper-session count. These diagnostics contain no account or
  credential values.

### The action does not appear

The action registers only for encoder devices. Key-only Stream Deck models do
not show it in their action list.

## Security

- Never place Codex auth files, tokens, `.env` files, or credential exports in
  this repository.
- Generated plugin bundles and local logs are ignored by Git.
- The plugin has no analytics, telemetry, crash reporting, unrelated
  third-party integration, or developer-operated service.

If you discover a security issue, follow [SECURITY.md](SECURITY.md). Never put
credentials or private account data in a public issue.

## License

MIT — see [LICENSE](LICENSE).

Copyright © 2026 Wega Studios.

## Trademark notice

Codex and OpenAI are trademarks of OpenAI. Stream Deck and Elgato are trademarks
of their respective owners.
