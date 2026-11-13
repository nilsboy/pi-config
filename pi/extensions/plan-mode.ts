/**
 * Plan mode: read-only exploration.
 *
 * `/plan` or shift+tab toggles. While active:
 *   - edit, write, powershell and codemode are disabled
 *   - bash is blocked unless every command segment passes the
 *     read-only allowlist below
 *   - the input line carries a `plan> ` prompt in front of the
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
import { Editor, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { PLAN_MODE_EVENT, ViEditor } from "./vi-editor.ts";

const WRITER_TOOLS = new Set(["edit", "write", "powershell", "codemode"]);
const STATE_TYPE = "plan-mode-state";
const CONTEXT_TYPE = "plan-mode-context";
const PROMPT = "plan> ";
const PROMPT_WIDTH = 6;

// The plan-mode editor: a `plan> ` prompt in front of the cursor
// inside the input. Extends ViEditor so plan prompts keep vi normal/
// insert editing plus the mode label; the prompt overlay still applies
// in both vi modes. The prompt steals six columns from the layout
// width so every line stays inside the borders; wrapping, cursor
// math and click mapping stay consistent. Falls back to the plain
// editor when the terminal is too narrow.
export class PlanEditor extends ViEditor {
	constructor(
		tui: any,
		theme: any,
		keybindings: any,
		fullTheme?: { fg: (token: string, text: string) => string },
	) {
		super(tui, theme, keybindings, { embedWorkingStatus: true });
		// TS cannot express this override: Editor's .d.ts types layoutText
		// as a private class field (so `super.layoutText` is TS2855 and a
		// subclass method is TS2415), but at runtime it is a plain prototype
		// method dispatched via `this`. Install the `plan> ` overlay as an
		// instance override instead. The prompt renders in the theme's
		// warning color (yellow, like pi's plan-mode warnings); visible
		// width is ANSI-aware, but the cursor position is a raw string
		// index, so it must advance by the styled prefix's full length.
		// The editor factory only receives the editor-theme subset (no
		// fg), so the full theme comes in separately.
		const promptPrefix =
			typeof fullTheme?.fg === "function"
				? fullTheme.fg("warning", PROMPT)
				: PROMPT;
		const promptPrefixLen = promptPrefix.length;
		(this as unknown as {
			layoutText: (contentWidth: number) => unknown[];
		}).layoutText = (contentWidth: number): unknown[] => {
			const parent = Editor.prototype as unknown as {
				layoutText: (width: number) => unknown[];
			};
			if (contentWidth <= PROMPT_WIDTH + 1) {
				return parent.layoutText.call(this, contentWidth);
			}
			const lines = parent.layoutText
				.call(this, contentWidth - PROMPT_WIDTH) as {
				text: string;
				hasCursor?: boolean;
				cursorPos?: number;
			}[];
			const first = lines[0];
			if (first) {
				lines[0] = {
					...first,
					text: promptPrefix + first.text,
					cursorPos:
						first.cursorPos !== undefined
							? first.cursorPos + promptPrefixLen + PROMPT_WIDTH
							: undefined,
				};
			}
			return lines;
		};
	}

	handleMouse(
		event: TuiMouseEvent,
	): TuiMouseEventResult | undefined {
		const scrollOffset = (
			this as unknown as { scrollOffset: number }
		).scrollOffset;
		const paddingX = (
			this as unknown as { paddingX: number }
		).paddingX;
		const contentWidth = event.width - 2 * paddingX;
		if (
			scrollOffset === 0 &&
			event.y === 1 &&
			contentWidth > PROMPT_WIDTH + 1
		) {
			return super.handleMouse({
				...event,
				x: event.x - PROMPT_WIDTH,
			});
		}
		return super.handleMouse(event);
	}
}

// Destructive fingerprints, matched unanchored against the
// redirect-scrubbed command. The allowlist is the primary gate; these
// catch smuggled content behind an allowed prefix.
const DESTRUCTIVE_PATTERNS = [
	/\brm\b/, /\brmdir\b/, /\bmv\b/, /\bcp\b/, /\bmkdir\b/,
	/\btouch\b/, /\bchmod\b/, /\bchown\b/, /\bchgrp\b/, /\bln\b/,
	/\btee\b/, /\btruncate\b/, /\bdd\b/, /\bshred\b/,
	/\bsed\b[^|;&]*\s-i\b/,
	/\bfind\b[^|;&]*-exec(ute)?\b/, /-fprint\d*\b/,
	/\bsystem\s*\(/, /\bpython3?\s+-c\b/, /\bnode\s+-[,e]/,
	/(^|[^<0-9&])>>?/, /[<>]\(/, /\|&/,
	/\bnpm\s+(install|uninstall|update|ci|link|publish|exec|run)\b/,
	/\byarn\s+(add|remove|install|publish|dlx)\b/,
	/\bpnpm\s+(add|remove|install|publish|dlx)\b/,
	/\bpip3?\s+(install|uninstall)\b/,
	/\bapt(-get)?\s+(install|remove|purge|update|upgrade)\b/,
	/\bbrew\s+(install|uninstall|upgrade)\b/,
	/\bgit\s+(add|commit|push|pull|merge|rebase|reset|checkout|restore|stash|cherry-pick|revert|tag|init|clone|apply|clean|worktree)\b/,
	/\bsudo\b/, /\bsu\b/, /\bkill\b/, /\bpkill\b/, /\bkillall\b/,
	/\breboot\b/, /\bshutdown\b/,
	/\bsystemctl\s+(start|stop|restart|enable|disable)\b/,
	/\bservice\s+\S+\s+(start|stop|restart)\b/,
	/\bbash\b/, /\bsh\b/, /\bzsh\b/,
	/\bcurl\b[^|;&]*\s(-o\b|--output\b|-d\b|--data|-F\b|-T\b|-X\s*(POST|PUT|PATCH|DELETE)\b|@-)/i,
];

// Redirect forms that write nothing: stderr/stdout swaps and the
// bit bucket. They are masked out before the destructive scan.
const REDIRECT_MASK =
	/(?:\d?>&\d)|(?:[<>]\s*\/dev\/null(?:\.[a-z0-9]+)*)/g;

// Every command segment must match a free-form prefix, or a
// constrained tool together with its allowed subform.
const FREE_PREFIX_PATTERN =
	/^\s*(cat|head|tail|less|more|grep|find|ls|pwd|echo|printf|wc|sort|uniq|diff|file|stat|du|df|tree|which|whereis|type|env|printenv|uname|whoami|id|date|cal|uptime|ps|free|rg|fd|bat|eza|jq|column|cut|tr|basename|dirname|readlink|realpath|xxd|od|md5sum|sha1sum|sha256sum)\b/;

const CONSTRAINED_PATTERNS = [
	{ tool: /^\s*git\b/, allowed: /^\s*git\s+(status|log|diff|show|branch|remote|grep|describe|config\s+--get)/ },
	{ tool: /^\s*git\b/, allowed: /^\s*git\s+ls-/ },
	{ tool: /^\s*npm\b/, allowed: /^\s*npm\s+(list|ls|view|info|search|outdated|audit|prefix|root|docs|help)/ },
	{ tool: /^\s*node\b/, allowed: /^\s*node\s+--version/ },
	{ tool: /^\s*python3?\b/, allowed: /^\s*python3?\s+--version/ },
	{ tool: /^\s*docker\b/, allowed: /^\s*docker\s+(ps|images|logs|top|version|inspect|port)/ },
	{ tool: /^\s*sed\b/, allowed: /^\s*sed\s+-n\b/ },
	{ tool: /^\s*curl\b/, allowed: /^\s*curl\s/i },
];

// Command substitution ("$(...)", "`...`") executes even inside double
// quotes, so it is scanned on a view where single-quoted runs (inert to
// bash) are masked but double-quoted text stays. Everything else is
// data when quoted, so the remaining destructive patterns are scanned
// on the fully quoted-masked view.
const SUBSTITUTION_PATTERNS = [/\$\(/, /`/];

// Replace quoted-run contents with spaces; maskDouble=false keeps
// double-quoted text intact. Backslash escapes are consumed so \"
// cannot break the quote state.
function maskQuoted(command: string, maskDouble: boolean): string {
	let out = "";
	let active: '"' | "'" | null = null;
	let i = 0;
	while (i < command.length) {
		const char = command[i];
		if (active) {
			if (active === '"' && char === "\\") {
				out += maskDouble ? "  " : command.slice(i, i + 2);
				i += 2;
				continue;
			}
			if (char === active) {
				active = null;
				out += " ";
				i++;
				continue;
			}
			if (maskDouble || active === "'") {
				out += " ";
			} else {
				out += char;
			}
			i++;
			continue;
		}
		if (char === "'" || (maskDouble && char === '"')) {
			active = char;
			out += " ";
			i++;
			continue;
		}
		if (char === "\\" && i + 1 < command.length) {
			out += command.slice(i, i + 2);
			i += 2;
			continue;
		}
		out += char;
		i++;
	}
	return out;
}

// Split into pipeline/and-or segments the way bash does: `;`, `|`,
// `||` and `&&` only separate commands outside quotes; quoted text is
// kept verbatim inside its segment.
function splitCommandSegments(command: string): string[] {
	const segments: string[] = [];
	let current = "";
	let active: '"' | "'" | null = null;
	const flush = () => {
		if (current.trim() !== "") {
			segments.push(current);
		}
		current = "";
	};
	let i = 0;
	while (i < command.length) {
		const char = command[i];
		if (active) {
			if (active === '"' && char === "\\") {
				current += command.slice(i, i + 2);
				i += 2;
				continue;
			}
			if (char === active) {
				active = null;
			}
			current += char;
			i++;
			continue;
		}
		if (char === '"' || char === "'") {
			active = char;
			current += char;
			i++;
			continue;
		}
		if (char === "\\") {
			current += command.slice(i, i + 2);
			i += 2;
			continue;
		}
		if (char === ";") {
			flush();
			i++;
			continue;
		}
		if (char === "|") {
			flush();
			i += command[i + 1] === "|" ? 2 : 1;
			continue;
		}
		if (char === "&") {
			if (command[i + 1] === "&") {
				flush();
				i += 2;
				continue;
			}
			current += char;
			i++;
			continue;
		}
		current += char;
		i++;
	}
	flush();
	return segments;
}

export function isSafeCommand(command: string): boolean {
	const scrubbed = command.replace(REDIRECT_MASK, " ");
	if (
		SUBSTITUTION_PATTERNS.some((pattern) =>
			pattern.test(maskQuoted(scrubbed, false)),
		)
	) {
		return false;
	}
	if (
		DESTRUCTIVE_PATTERNS.some((pattern) =>
			pattern.test(maskQuoted(scrubbed, true)),
		)
	) {
		return false;
	}
	return splitCommandSegments(command).every((segment) => {
		const constrained = CONSTRAINED_PATTERNS.some(
			(pattern) => pattern.tool.test(segment) && pattern.allowed.test(segment),
		);
		return constrained || FREE_PREFIX_PATTERN.test(segment);
	});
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
					new PlanEditor(tui, theme, keybindings, ctx.ui.theme),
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

	// Strip the injected plan-mode instruction once plan mode is off.
	// Match by customType first, but content copies can lose their type
	// in some restore or reshaping paths — so also match the exact
	// marker text, which plan-mode owns and a user would not type.
	const marker = "[PLAN MODE ACTIVE]";
	const contentText = (message: unknown): string => {
		const typed = message as { content?: unknown };
		if (typeof typed.content === "string") {
			return typed.content;
		}
		if (Array.isArray(typed.content)) {
			return typed.content
				.map((block) => {
					const typedBlock = block as { type?: string; text?: string };
					return typedBlock.type === "text" ? (typedBlock.text ?? "") : "";
				})
				.join("\n");
		}
		return "";
	};
	const isPlanContextMessage = (message: unknown): boolean => {
		const typed = message as { customType?: string };
		if (typed.customType === CONTEXT_TYPE) {
			return true;
		}
		return contentText(message).startsWith(marker);
	};

	pi.on("context", async (event) => {
		if (planModeEnabled) {
			return;
		}
		const messages = event.messages.filter(
			(message) => !isPlanContextMessage(message),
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
				content: `[PLAN MODE ACTIVE]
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
