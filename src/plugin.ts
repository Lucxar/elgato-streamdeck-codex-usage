import streamDeck from "@elgato/streamdeck";

import { CodexUsageTracker } from "./actions/tracker.js";

const debug = process.env.CODEX_USAGE_DEBUG === "1";
streamDeck.logger.setLevel(debug ? "debug" : "info");

streamDeck.actions.registerAction(new CodexUsageTracker());
streamDeck.connect();
