# Privacy Policy — Codex Usage

_Last updated: 2026-08-05_

## Summary

Codex Usage is a local Stream Deck plugin. It starts the locally installed
Codex CLI app-server and requests read-only rate-limit information. The plugin
does not ask for, read, store, transmit, or log authentication credentials.

## Data flow

The runtime data flow is:

```text
Stream Deck app → Codex Usage plugin → local codex app-server → OpenAI
```

- The plugin starts `codex app-server` locally and communicates with it over
  the process's standard input and output. It does not open a network listener.
- Each refresh uses a fresh private app-server session so the official Codex
  CLI reloads its current login state. A failed read is retried once.
- The plugin requests only rate-limit data and uses the weekly percentage
  remaining and reset time to update the encoder display.
- The official Codex CLI process uses the sign-in you already configured and
  communicates with OpenAI. OpenAI's handling of that service request is
  governed by its own terms and privacy policy.

## Credentials and account access

The plugin:

- does not read `~/.codex/auth.json` or an OS credential store;
- does not read API keys, access tokens, refresh tokens, cookies, or passwords;
- does not forward token/key variables or unrelated host secrets to the Codex
  app-server child process;
- does not provide a credentials-path setting;
- does not receive credentials from the Codex app-server;
- does not modify your Codex login, ChatGPT subscription, billing, account,
  workspace, limits, or account settings; and
- cannot share your subscription or authorize another user to use it.

Authentication remains inside the locally installed Codex CLI. Removing the
plugin does not change your Codex login. To change or remove that login, use the
Codex CLI's own authentication commands.

## Collection, telemetry, and third parties

The plugin itself:

- has no analytics, telemetry, advertising, crash reporting, tracking pixels,
  or A/B testing;
- has no developer-operated server and does not send data to Wega Studios or
  another third party;
- does not perform its own update checks; and
- does not enable the app-server's first-party analytics-default flag.

Your existing Codex CLI installation and configuration remain under your
control and are covered by OpenAI's policies. The Stream Deck app is covered by
Elgato's policies.

## Storage and retention

- The latest weekly usage snapshot is held in plugin memory only while needed
  to render the display. The plugin does not write it to a database or file.
- The plugin has no credential settings and does not persist tokens or account
  identifiers.
- Stream Deck may retain normal action placement and plugin configuration as
  part of its own local application data.
- Local diagnostics contain only fixed operational status categories,
  timestamps, retry/failure counts, and helper-session counts. The plugin does
  not log raw error text, tokens, credentials, auth-file contents, account
  identifiers, raw app-server messages, or credential paths.

## Uninstalling

Remove the action from your Stream Deck or uninstall **Codex Usage** in the
Stream Deck app to stop the plugin. No server-side account cleanup is required
because the plugin creates no account and stores no credentials.

## Contact

For privacy questions, open an issue at
<https://github.com/Lucxar/elgato-streamdeck-codex-usage/issues>.
Do not include tokens, auth files, account identifiers, or other sensitive data
in a public issue.

## External policies

- [OpenAI Privacy Policy](https://openai.com/policies/privacy-policy/)
- [OpenAI Terms of Use](https://openai.com/policies/terms-of-use/)
- [Elgato Privacy Policy](https://www.elgato.com/s/privacy-policy)

This policy covers only the Codex Usage plugin.
