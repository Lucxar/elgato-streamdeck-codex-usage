import streamDeck, {
  action,
  type DialAction,
  type DialDownEvent,
  type DialRotateEvent,
  type DidReceiveSettingsEvent,
  type FeedbackPayload,
  type PropertyInspectorDidAppearEvent,
  type SendToPluginEvent,
  SingletonAction,
  type TouchTapEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonValue } from "@elgato/utils";

import {
  UsageService,
  errorViewKind,
  type UsageState,
} from "../services/usage-service.js";
import {
  buildErrorView,
  buildLoadingView,
  buildOkView,
  buildRefreshingView,
  buildStaleView,
  normalizeUsageViewMode,
  rotateUsageViewMode,
  type ViewPayload,
} from "../ui/views.js";
import type { ActionSettings, UsageViewMode } from "../types.js";

type Instance = {
  action: DialAction<ActionSettings>;
  viewMode: UsageViewMode;
  unsubscribe: () => void;
};

type PropertyInspectorMessage = { type: "refresh" } | { type: "getStatus" };

@action({ UUID: "com.wegastudios.codex-usage.tracker" })
export class CodexUsageTracker extends SingletonAction<ActionSettings> {
  private readonly instances = new Map<string, Instance>();

  override async onWillAppear(ev: WillAppearEvent<ActionSettings>): Promise<void> {
    if (!ev.action.isDial()) return;

    const existing = this.instances.get(ev.action.id);
    existing?.unsubscribe();

    const instance: Instance = {
      action: ev.action,
      viewMode: normalizeUsageViewMode(ev.payload.settings.viewMode),
      unsubscribe: () => undefined,
    };
    this.instances.set(ev.action.id, instance);

    await setFeedbackSafely(instance.action, buildLoadingView());
    if (this.instances.get(ev.action.id) !== instance) {
      instance.unsubscribe();
      return;
    }
    instance.unsubscribe = UsageService.subscribe((state) => {
      if (this.instances.get(ev.action.id) !== instance) return;
      void this.renderInstance(instance, state);
      pushStatusToPropertyInspector();
    });
  }

  override onWillDisappear(ev: WillDisappearEvent<ActionSettings>): void {
    const instance = this.instances.get(ev.action.id);
    if (instance === undefined) return;
    instance.unsubscribe();
    this.instances.delete(ev.action.id);
  }

  override async onDidReceiveSettings(
    ev: DidReceiveSettingsEvent<ActionSettings>,
  ): Promise<void> {
    const instance = this.instances.get(ev.action.id);
    if (instance === undefined) return;

    const nextMode =
      ev.payload.settings.viewMode === undefined
        ? instance.viewMode
        : normalizeUsageViewMode(ev.payload.settings.viewMode);
    if (nextMode === instance.viewMode) return;
    instance.viewMode = nextMode;
    await this.renderInstance(instance, UsageService.getState());
  }

  override async onDialRotate(
    ev: DialRotateEvent<ActionSettings>,
  ): Promise<void> {
    const instance = this.instances.get(ev.action.id);
    if (instance === undefined) return;

    const nextMode = rotateUsageViewMode(instance.viewMode, ev.payload.ticks);
    if (nextMode === instance.viewMode) return;
    instance.viewMode = nextMode;

    try {
      await instance.action.setSettings({
        ...ev.payload.settings,
        viewMode: nextMode,
      });
    } catch {
      streamDeck.logger.warn("Could not persist Codex usage view mode");
    }

    if (this.instances.get(ev.action.id) !== instance) return;
    await this.renderInstance(instance, UsageService.getState());
  }

  override async onDialDown(ev: DialDownEvent<ActionSettings>): Promise<void> {
    await this.handleManualRefresh(ev.action.id);
  }

  override async onTouchTap(ev: TouchTapEvent<ActionSettings>): Promise<void> {
    await this.handleManualRefresh(ev.action.id);
  }

  override onPropertyInspectorDidAppear(
    _ev: PropertyInspectorDidAppearEvent<ActionSettings>,
  ): void {
    pushStatusToPropertyInspector();
  }

  override async onSendToPlugin(
    ev: SendToPluginEvent<JsonValue, ActionSettings>,
  ): Promise<void> {
    const message = ev.payload as Partial<PropertyInspectorMessage>;
    if (message.type === "refresh") await UsageService.forceRefresh();
    if (message.type === "refresh" || message.type === "getStatus") {
      pushStatusToPropertyInspector();
    }
  }

  private async handleManualRefresh(actionId: string): Promise<void> {
    const instance = this.instances.get(actionId);
    if (instance === undefined) return;

    await setFeedbackSafely(instance.action, buildRefreshingView());
    if (this.instances.get(actionId) !== instance) return;
    await UsageService.forceRefresh();
    if (this.instances.get(actionId) !== instance) return;
    await this.renderInstance(instance, UsageService.getState());
    if (this.instances.get(actionId) !== instance) return;
    pushStatusToPropertyInspector();
  }

  private async renderInstance(instance: Instance, state: UsageState): Promise<void> {
    if (this.instances.get(instance.action.id) !== instance) return;
    await renderState(instance.action, instance.viewMode, state);
  }
}

async function renderState(
  dial: DialAction<ActionSettings>,
  mode: UsageViewMode,
  state: UsageState,
): Promise<void> {
  let payload: ViewPayload;
  switch (state.kind) {
    case "loading":
      payload = buildLoadingView();
      break;
    case "ok":
      payload = buildOkView(state.snapshot.weekly, mode);
      break;
    case "error":
      payload = state.lastSnapshot
        ? buildStaleView(state.lastSnapshot.weekly, mode)
        : buildErrorView(errorViewKind(state.error));
      break;
  }

  try {
    await dial.setFeedback(payloadToFeedback(payload));
  } catch {
    // Fixed message only: never forward SDK/app-server payloads into logs.
    streamDeck.logger.warn("Could not update Codex usage feedback");
  }
}

async function setFeedbackSafely(
  dial: DialAction<ActionSettings>,
  payload: ViewPayload,
): Promise<void> {
  try {
    await dial.setFeedback(payloadToFeedback(payload));
  } catch {
    streamDeck.logger.warn("Could not update Codex usage feedback");
  }
}

function pushStatusToPropertyInspector(): void {
  try {
    void streamDeck.ui.sendToPropertyInspector(
      UsageService.getStatus() as unknown as JsonValue,
    );
  } catch {
    streamDeck.logger.debug("Could not send Codex usage status");
  }
}

function payloadToFeedback(payload: ViewPayload): FeedbackPayload {
  return {
    title: payload.title,
    value: payload.value,
    indicator: payload.indicator,
  };
}
