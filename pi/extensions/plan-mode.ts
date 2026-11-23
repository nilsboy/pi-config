/**
 * Plan mode: read-only exploration.
 *
 * `/plan`, shift+tab, or the plan-mode:toggle-request bus event
 * toggles. While active:
 *   - edit, write, powershell and codemode are disabled
 *   - bash is blocked unless every command segment passes the
 *     read-only allowlist below
 *   - the input line carries a bold `plan> ` prompt in front of the
 *     cursor while plan mode is active, rendered in the theme's
 *     warning color (yellow, like pi's plan-mode warnings), with vi
 *     normal/insert editing (PlanEditor extends the shared
 *     ViEditor from vi-editor.ts)
 *   - a [PLAN MODE ACTIVE] instruction asks the agent to explore and
 *     end with a numbered plan instead of making changes
 *   - the terminal title says "π - PLAN MODE (read-only)"; there are
 *     no status-line, widget or notification rows
 *
 * State survives /new, /resume and /reload; the instruction is
 * stripped from context once plan mode is off. `--plan` starts read-only.
 */

import {
  type ExtensionContext,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import {
	PLAN_MODE_EVENT,
	VI_MODE_EVENT,
	ViEditor,
	type ViEditorMode,
} from "./vi-editor.ts";
import { isSafeCommand } from "./lib/plan-mode-security.ts";
import {
  isPlanContextMessage,
  PLAN_MODE_MARKER,
} from "./lib/plan-mode-context.ts";

const WRITER_TOOLS = new Set(["edit", "write", "powershell", "codemode"]);
const STATE_TYPE = "plan-mode-state";
const CONTEXT_TYPE = "plan-mode-context";
const PROMPT = "plan> ";
const PROMPT_WIDTH = 6;

// Inter-extension toggle request channel: any extension can emit
// { } to run the same toggle as /plan or shift+tab. plan-mode.ts
// binds the ExtensionContext at session_start to act on it.
export const PLAN_MODE_TOGGLE_EVENT = "plan-mode:toggle-request";

// The plan-mode editor: a `plan> ` prompt in front of the cursor
// inside the input. Extends ViEditor so plan prompts keep vi normal/
// insert editing plus the mode label; the inherited prompt overlay is
// re-pointed at the `plan> ` text in the theme's warning color. The
// prompt steals six columns from the layout width so every line stays
// inside the borders; wrapping, cursor math and click mapping come
// from ViEditor. Falls back to the plain editor when the terminal is
// too narrow.
export class PlanEditor extends ViEditor {
	constructor(
		tui: any,
		theme: any,
		keybindings: any,
		fullTheme?: { fg: (token: string, text: string) => string },
		onModeChange?: (mode: ViEditorMode) => void,
	) {
		super(
			tui,
			theme,
			keybindings,
			{ embedWorkingStatus: true },
			fullTheme,
			onModeChange,
		);
		// Re-point the inherited prompt overlay at the `plan> ` prompt in
		// the theme's warning color (yellow, like pi's plan-mode warnings);
		// bold comes from the inherited ViEditor promptBold.
		// Layout, cursor math and mouse mapping live in ViEditor and read
		// these fields dynamically.
		this.promptText = PROMPT;
		this.promptWidth = PROMPT_WIDTH;
		this.promptToken = "warning";
	}
}


interface PlanModeDetails {
	enabled: boolean;
	toolsBeforePlanMode?: string[];
}

interface StateEntry {
	type: string;
	customType?: string;
	data?: PlanModeDetails;
}

export default function planModeExtension(pi: ExtensionAPI): void {
	let planModeEnabled = false;
	let toolsBeforePlanMode: string[] | undefined;
	let editorBeforePlanMode:
		| ((tui: any, theme: any, keybindings: any) => any)
		| undefined;

	function setPlanEditor(ctx: ExtensionContext, active: boolean): void {
		if (ctx.mode !== "tui") {
			return;
		}
		if (active) {
			editorBeforePlanMode ??= ctx.ui.getEditorComponent();
			ctx.ui.setEditorComponent(
				(tui, theme, keybindings) =>
					new PlanEditor(
						tui,
						theme,
						keybindings,
						ctx.ui.theme,
						(mode) => pi.events.emit(VI_MODE_EVENT, { mode }),
					),
			);
			return;
		}
		ctx.ui.setEditorComponent(editorBeforePlanMode ?? undefined);
		editorBeforePlanMode = undefined;
	}

	// The `plan> ` editor prompt (warning color) is the visible signal,
	// plus the terminal title. Status entry and widget are always
	// cleared; on disable the title is restored to pi's "π - [session -] cwd"
	// format since pi only sets it on session changes.
	function updateStatus(ctx: ExtensionContext): void {
		if (!ctx.hasUI) {
			return;
		}
		ctx.ui.setStatus("plan-mode", undefined);
		ctx.ui.setWidget("plan-mode", undefined);
		if (planModeEnabled) {
			ctx.ui.setTitle("π - PLAN MODE (read-only)");
			return;
		}
		const sessionName = pi.getSessionName();
		const cwdBasename = basename(process.cwd());
		ctx.ui.setTitle(
			sessionName ? `π - ${sessionName} - ${cwdBasename}` : `π - ${cwdBasename}`,
		);
	}

	function applyPlanModeTools(): void {
		const active = pi.getActiveTools();
		pi.setActiveTools([
			...active.filter((name) => !WRITER_TOOLS.has(name)),
			"read",
			"grep",
			"find",
			"ls",
			"bash",
		]);
	}

	function enablePlanMode(ctx: ExtensionContext): void {
		if (planModeEnabled) {
			return;
		}
		planModeEnabled = true;
		toolsBeforePlanMode ??= pi.getActiveTools();
		applyPlanModeTools();
		setPlanEditor(ctx, true);
		updateStatus(ctx);
		pi.appendEntry(STATE_TYPE, {
			enabled: planModeEnabled,
			toolsBeforePlanMode,
		});
		pi.events.emit(PLAN_MODE_EVENT, { enabled: true });
	}

	function disablePlanMode(ctx: ExtensionContext): void {
		if (!planModeEnabled) {
			return;
		}
		planModeEnabled = false;
		pi.setActiveTools(toolsBeforePlanMode ?? []);
		toolsBeforePlanMode = undefined;
		setPlanEditor(ctx, false);
		updateStatus(ctx);
		pi.appendEntry(STATE_TYPE, { enabled: planModeEnabled });
		pi.events.emit(PLAN_MODE_EVENT, { enabled: false });
	}

	function togglePlanMode(ctx: ExtensionContext): void {
		if (planModeEnabled) {
			disablePlanMode(ctx);
			return;
		}
		enablePlanMode(ctx);
	}

	pi.registerCommand("plan", {
		description: "Toggle plan mode (read-only exploration)",
		getArgumentCompletions: (prefix: string) => {
			const options = ["status", "on", "off"];
			const matches = options.filter((option) => option.startsWith(prefix));
			return matches.length > 0
				? matches.map((option) => ({ value: option, label: option }))
				: null;
		},
		handler: async (args, ctx) => {
			if (args === "status") {
				if (ctx.hasUI) {
					const state = planModeEnabled
						? "read-only (edit/write off, bash allowlist)"
						: "off (full access)";
					ctx.ui.notify(`Plan mode: ${state}`, "info");
				}
				return;
			}
			if (args === "on") {
				enablePlanMode(ctx);
				return;
			}
			if (args === "off") {
				disablePlanMode(ctx);
				return;
			}
			togglePlanMode(ctx);
		},
	});

	// shift+tab is freed from `app.thinking.cycle` via keybindings.json;
	// the extension shortcut is skipped while that built-in default exists
	pi.registerShortcut("shift+tab", {
		description: "Toggle plan mode",
		handler: async (ctx) => togglePlanMode(ctx),
	});

	pi.registerFlag("plan", {
		description: "Start in plan mode (read-only exploration)",
		type: "boolean",
		default: false,
	});

	// Leader keys (and other extensions) toggle plan mode through the
	// event bus; the context is captured here once and reused, mirroring
	// the vi editor's boundCtx so the toggle works outside key handlers.
	let boundContext: ExtensionContext | undefined;
	pi.on("session_start", async (_event, ctx) => {
		if (boundContext) return;
		boundContext = ctx;
	});
	pi.events.on(PLAN_MODE_TOGGLE_EVENT, () => {
		if (boundContext) togglePlanMode(boundContext);
	});

	pi.on("tool_call", async (event) => {
		if (!planModeEnabled) {
			return;
		}
		if (WRITER_TOOLS.has(event.toolName)) {
			return {
				block: true,
				reason:
					"Plan mode is read-only: this tool is disabled. Present your " +
					"plan; the user runs /plan to re-enable writes.",
			};
		}
		if (event.toolName !== "bash") {
			return;
		}
		const command = (event.input as { command?: string } | undefined)?.command;
		if (command && !isSafeCommand(command)) {
			return {
				block: true,
				reason:
					"Plan mode is read-only: this command is not on the allowlist " +
					"(every part of a pipeline must itself be read-only).\n" +
					`Command: ${command}`,
			};
		}
	});

	// Strip the injected plan-mode instruction once plan mode is off;
	// the matcher (customType plus a marker-text fallback for copies
	// that lost their type) lives in the testable lib module.
	pi.on("context", async (event) => {
		if (planModeEnabled) {
			return;
		}
		const messages = event.messages.filter(
			(message) => !isPlanContextMessage(message, CONTEXT_TYPE),
		);
		if (messages.length === event.messages.length) {
			return;
		}
		return { messages };
	});

	pi.on("before_agent_start", async (event) => {
		if (!planModeEnabled || event.messageType !== "user") {
			return;
		}
		return {
			message: {
				customType: CONTEXT_TYPE,
				content: `${PLAN_MODE_MARKER}
You are in plan mode: a read-only exploration mode for this source.

Restrictions:
- edit, write and codemode are disabled, and you must not modify
  anything, locally or through another tool
- bash accepts only allowlisted read-only commands; every part of a
  pipeline must itself be read-only (read, grep, find, ls, git
  status/log/diff/show, npm list/view/audit, docker ps/logs, sed -n,
  curl GET); anything that writes files or state is blocked
- if exploration cannot proceed without a change, stop and say so
  instead of working around the gate

Deliverable: read the source, ask clarifying questions if needed, and
produce a numbered plan under a "Plan:" header of what you would
change, with concrete file paths. Do not apply changes.`,
				display: false,
			},
		};
	});

	pi.on("session_start", async (_event, ctx) => {
		if (pi.getFlag("plan") === true && !planModeEnabled) {
			planModeEnabled = true;
			toolsBeforePlanMode ??= pi.getActiveTools();
			applyPlanModeTools();
		}
		const entries = ctx.sessionManager.getEntries() as StateEntry[];
		const last = entries
			.filter(
				(entry) => entry.type === "custom" && entry.customType === STATE_TYPE,
			)
			.pop();
		if (last?.data) {
			if (last.data.enabled && !planModeEnabled) {
				planModeEnabled = true;
				toolsBeforePlanMode ??= pi.getActiveTools();
			}
			if (!last.data.enabled && planModeEnabled) {
				planModeEnabled = false;
				toolsBeforePlanMode = undefined;
			}
		}
		if (planModeEnabled) {
			applyPlanModeTools();
			setPlanEditor(ctx, true);
		}
		updateStatus(ctx);
	});
}
