# Security policy

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting for this repository. Do
not post a public issue containing a Codex auth file, token, API key, account
identifier, raw app-server response, Stream Deck log, or machine-specific
path.

If private reporting is unavailable, open a public issue containing only a
request for a private contact channel and no vulnerability details or private
data.

## Security boundaries

The plugin sends only `initialize`, `initialized`, and the read-only
`account/rateLimits/read` method to a local Codex app-server over stdio. It has
no login, logout, billing, subscription, credit-reset, account-modification,
or direct HTTP functionality. It never reads Codex credential storage.

The Codex CLI is a trusted local dependency. Install it only from OpenAI. On
Windows, the plugin also requires a valid Authenticode signature whose signer
is OpenAI before it starts the native executable. On macOS, keep the official
CLI location or your `PATH` free of untrusted executables.
