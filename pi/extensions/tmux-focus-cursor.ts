// Hides pi's drawn prompt cursor in a tmux pane that lost focus - the
// tmux counterpart of vim's FocusLost/FocusGained cursor handling.
//
// pi's fullscreen TUI enables DECSET 1004 focus reporting, so with
// tmux's focus-events on, pane switches deliver ESC [ O (lost) and
// ESC [ I (gained) to pi's pty. tmux forwards whole-window and outer-
// terminal focus changes the same way, so switching tmux windows or
// focusing another OS window hides the cursor too. pi consumes those
// sequences inside its input layer before extension terminal-input
// listeners run, so this extension observes process.stdin directly:
// prependListener runs the handler before pi's own stdin handler, and
// data listeners cannot consume input, so pi's behavior is unchanged.
//
// The toggle is public TUI API. With showHardwareCursor=false (the
// default) pi draws its reverse-video fake cursor - the block that
// stays painted in an unfocused pane; true drops the fake cursor of
// the focused editor and only positions the real terminal cursor,
// which tmux never paints in an unfocused pane. Focus-out therefore
// sets true, focus-in restores the session baseline.
//
// Limits: regular (inline) mode never requests focus reporting, so the
// extension stays inert there; with a showHardwareCursor=true baseline
// nothing hides (the real cursor is already invisible in unfocused
// panes); while a fullscreen overlay owns component focus, pi keeps
// drawing the editor's fake cursor, so a stray block can remain; and
// focus events that arrive while pi is Ctrl+Z suspended land on resume.

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import {
	type FocusScanState,
	scanFocusTransitions,
} from "./lib/tmux-focus-cursor.ts";

const WIDGET_KEY = "tmux-focus-cursor";
const GLOBAL_HOOK_KEY = "__pi_config_tmux_focus_cursor_hook__";

interface StdinHook {
	remove(): void;
}

// The stable TUI reference is captured through the widget factory pi
// hands this extension, which keeps working across tui-mode switches.
function installFocusWatch(ctx: ExtensionContext): void {
	let tui: TUI | undefined;
	let baseline = false;
	ctx.ui.setWidget(WIDGET_KEY, (captured) => {
		tui = captured;
		baseline = captured.getShowHardwareCursor();
		return {
			render: () => [],
			invalidate: () => {},
		};
	});
	let state: FocusScanState = { tail: "", inPaste: false };
	const handler = (chunk: string | Buffer): void => {
		try {
			const text =
				typeof chunk === "string" ? chunk : chunk.toString("utf8");
			const result = scanFocusTransitions(text, state);
			state = { tail: result.tail, inPaste: result.inPaste };
			if (!tui) {
				return;
			}
			for (const event of result.events) {
				tui.setShowHardwareCursor(event === "lost" ? true : baseline);
			}
		} catch {
			// An observer failure must never break pi's input handling.
		}
	};
	process.stdin.prependListener("data", handler);
	const globalHooks = globalThis as Record<string, StdinHook | undefined>;
	globalHooks[GLOBAL_HOOK_KEY] = {
		remove: () => process.stdin.removeListener("data", handler),
	};
}

function uninstallStdinHook(): void {
	const globalHooks = globalThis as Record<string, StdinHook | undefined>;
	const existing = globalHooks[GLOBAL_HOOK_KEY];
	if (!existing) {
		return;
	}
	existing.remove();
	delete globalHooks[GLOBAL_HOOK_KEY];
}

export default function tmuxFocusCursorExtension(
	pi: ExtensionAPI,
): void {
	pi.on("session_start", async (_event, ctx) => {
		// Session starts after /reload and /new rebind extensions, so
		// drop the previous session's stdin watcher before re-installing.
		uninstallStdinHook();
		if (ctx.mode !== "tui" || !ctx.hasUI) {
			return;
		}
		installFocusWatch(ctx);
	});
	pi.on("session_shutdown", () => {
		uninstallStdinHook();
	});
}
