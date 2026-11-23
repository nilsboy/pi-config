// leader-keys.ts — vim-style <space> leader sequences for pi's prompt.
//
// While the editor buffer is empty, a lone space starts a leader
// sequence; plain keys then complete a mapping within
// PI_LEADER_TIMEOUT_MS (default 300, clamped 50–2000). Matched pairs:
//
//   <space>at  toggle thinking between off and the previous level
//   <space>ao  off          <space>an  minimal     <space>al  low
//   <space>am  medium       <space>ah  high       <space>ax  xhigh
//   <space>aM  max
//   <space>ap  toggle plan mode (via the plan-mode extension)
//
// vim timeoutlen-style behavior for the editor-free window: keys that
// break a sequence before it fires are replayed into the input in
// order, control/escape input discards the held keys and flows
// through, and a timeout pastes the held keys into the editor. With
// text in the editor, space is an ordinary character and everything
// passes through untouched.
//
// Sequences live in ./lib/leader-keys.ts (pure, unit-tested). The
// raw-input hook consumes before pi's key dispatch, so this works
// alongside the vi editor and plan mode; held keys are only ever
// space/a/t-style letters, never their control forms.

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import {
	LEADER,
	resolveLeaderChunk,
	resolveLeaderTimeout,
	type LeaderAction,
} from "./lib/leader-keys.ts";
import { PLAN_MODE_TOGGLE_EVENT } from "./plan-mode.ts";

interface PendingLeader {
	buffer: string;
	timer: ReturnType<typeof setTimeout>;
}

const TIMEOUT_MS = resolveLeaderTimeout(process.env.PI_LEADER_TIMEOUT_MS);

let registered = false;
let pending: PendingLeader | null = null;
let lastNonOffLevel = "medium";

function clearPending(): void {
	if (pending) clearTimeout(pending.timer);
	pending = null;
}

function armTimeout(ctx: ExtensionContext, buffer: string): void {
	const timer = setTimeout(() => {
		pending = null;
		if (ctx.hasUI) ctx.ui.pasteToEditor(buffer);
	}, TIMEOUT_MS);
	pending = { buffer, timer };
}

function applyAction(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	action: LeaderAction,
): void {
	if (action === "plan") {
		pi.events.emit(PLAN_MODE_TOGGLE_EVENT);
		return;
	}
	if (action === "toggle") {
		const current = pi.getThinkingLevel();
		if (current === "off") {
			pi.setThinkingLevel(lastNonOffLevel);
		} else {
			lastNonOffLevel = current;
			pi.setThinkingLevel("off");
		}
	} else {
		pi.setThinkingLevel(action);
		lastNonOffLevel = action;
	}
	if (action !== "plan" && ctx.hasUI) {
		ctx.ui.notify(`thinking: ${pi.getThinkingLevel()}`);
	}
}

function handleChunk(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	data: string,
): { consume: true } | { data: string } | undefined {
	if (pending === null) {
		if (data === LEADER && ctx.hasUI && ctx.ui.getEditorText() === "") {
			armTimeout(ctx, LEADER);
			return { consume: true };
		}
		return undefined;
	}
	const held = pending.buffer;
	const step = resolveLeaderChunk(held, data);
	clearPending();
	switch (step.kind) {
		case "fire": {
			pending = null;
			applyAction(pi, ctx, step.action);
			return step.rest ? { data: step.rest } : { consume: true };
		}
		case "hold": {
			pending = null;
			armTimeout(ctx, step.buffer);
			return { consume: true };
		}
		case "replay": {
			pending = null;
			return { data: step.data };
		}
		case "discard":
			pending = null;
			return undefined;
	}
}

export default function (pi: ExtensionAPI): void {
	pi.on("session_start", async (_event, ctx) => {
		if (registered || ctx.mode !== "tui") return;
		registered = true;
		ctx.ui.onTerminalInput((data) => handleChunk(pi, ctx, data));
	});
}
