/**
 * quiet-tools.ts — Hide tool executions by default; show answers only.
 *
 * Collapsed (the default on every session start): tool rows render nothing at
 * all — no call line, no output, no blank lines. The transcript shows only your
 * messages and the assistant's answers.
 *
 * - Ctrl+O (app.tools.expand) expands ALL tool rows for the current session:
 *   each row then shows the terse call line plus full output. Ctrl+O again
 *   collapses them. The expansion state is per-session and never persisted;
 *   it is reset to collapsed on every session start and /reload, so a
 *   stray toggle cannot leak into a reloaded session.
 * - Failures are quiet as well: a collapsed row shows nothing, not even
 *   an error line — failures surface only with ctrl+O (expanded) and in
 *   the session log, keeping the transcript message-only.
 * - Built-in tools (read, bash, edit, write, find, grep, ls) get tailored
 *   expanded rendering; every other tool (MCP, extension tools) gets a generic
 *   text rendering when expanded.
 *
 * Quiet also extends beyond tool rows:
 * - Thinking is fully invisible: the hidden-thinking label is set to "" so a
 *   hidden thinking run (settings.hideThinkingBlock = true) renders nothing,
 *   not even the "Thinking..." one-liner or its spacing.
 * - Assistant chatter between tool calls is stripped: message_end drops text
 *   blocks from assistant messages that contain tool calls, so only the final
 *   answer (an assistant message without tool calls) is visible. A system
 *   prompt guideline asks the model not to narrate between tool calls in the
 *   first place, which also keeps the streamed intermediate text short.
 *
 * Based on the bundled example examples/extensions/minimal-mode.ts.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	createBashToolDefinition,
	createEditToolDefinition,
	createFindToolDefinition,
	createGrepToolDefinition,
	createLsToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	formatReadLineRange,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { homedir } from "os";
import { RunningCommandTimer } from "./lib/run-timer.ts";

function shortenPath(path: string): string {
	const home = homedir();
	if (path.startsWith(home)) {
		return `~${path.slice(home.length)}`;
	}
	return path;
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	const texts = result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).filter(Boolean);
	return texts.join("\n");
}

function freshEmpty() {
	return new Text("", 0, 0);
}

const QUIET_BUILTINS = new Set(["read", "bash", "edit", "write", "find", "grep", "ls"]);

// Live " · 45s" suffix for the currently running command's call line.
// Captures are only made while Ctrl+O is expanded, dropped on collapse,
// and discarded when the result arrives; the per-second tick repaints
// the row via its own invalidate while pi's working spinner keeps the
// frame rate up.
const RUN_TIMER_TICK_MS = 1000;
const runTimer = new RunningCommandTimer();
let runTimerTick: ReturnType<typeof setInterval> | undefined;

interface TimerRenderContext {
	toolCallId: string;
	expanded: boolean;
	invalidate: () => void;
}

function runTimerSuffix(
	context: TimerRenderContext,
	theme: { fg(token: string, text: string): string },
): string {
	const suffix = runTimer.render(context.toolCallId, {
		expanded: context.expanded,
		now: Date.now(),
		invalidate: context.invalidate,
	});
	return suffix ? theme.fg("muted", suffix) : "";
}

function stopRunTimerTick(): void {
	if (runTimerTick !== undefined) {
		clearInterval(runTimerTick);
		runTimerTick = undefined;
	}
}

function ensureRunTimerTick(): void {
	if (runTimerTick !== undefined) {
		return;
	}
	runTimerTick = setInterval(() => {
		runTimer.tick();
		if (runTimer.idle()) {
			stopRunTimerTick();
		}
	}, RUN_TIMER_TICK_MS);
	runTimerTick.unref();
}

function resetRunTimer(): void {
	runTimer.reset();
	stopRunTimerTick();
}

export default function (pi: ExtensionAPI) {
	const cwd = process.cwd();
	const tools = {
		read: createReadToolDefinition(cwd),
		bash: createBashToolDefinition(cwd),
		edit: createEditToolDefinition(cwd),
		write: createWriteToolDefinition(cwd),
		find: createFindToolDefinition(cwd),
		grep: createGrepToolDefinition(cwd),
		ls: createLsToolDefinition(cwd),
	};

	// =========================================================================
	// read
	// =========================================================================
	pi.registerTool({
		...tools.read,
		renderShell: "self",

		renderCall(args, theme, context) {
			const timerSuffix = runTimerSuffix(context, theme);
			if (!context.expanded) return freshEmpty();
			const path = shortenPath(args.path || "");
			let display = path ? theme.fg("accent", path) : theme.fg("toolOutput", "...");
			const lineRange = formatReadLineRange(args.offset, args.limit);
			if (lineRange) {
				display += theme.fg("warning", lineRange);
			}
			return new Text(`${theme.fg("toolTitle", theme.bold("read"))} ${display}${timerSuffix}`, 0, 0);
		},

		renderResult(result, { expanded }, theme, context) {
			if (!expanded) {
				return freshEmpty();
			}
			const text = textOf(result);
			if (!text) return freshEmpty();
			const body = text.split("\n").map((line) => theme.fg("toolOutput", line)).join("\n");
			return new Text(`\n${body}`, 0, 0);
		},
	});

	// =========================================================================
	// bash
	// =========================================================================
	pi.registerTool({
		...tools.bash,
		renderShell: "self",

		renderCall(args, theme, context) {
			const timerSuffix = runTimerSuffix(context, theme);
			if (!context.expanded) return freshEmpty();
			const command = args.command || "...";
			const timeout = args.timeout as number | undefined;
			const suffix = timeout ? theme.fg("muted", ` (timeout ${timeout}s)`) : "";
			return new Text(
				theme.fg("toolTitle", theme.bold(`$ ${command}`)) + suffix + timerSuffix,
				0,
				0,
			);
		},

		renderResult(result, { expanded }, theme, context) {
			if (!expanded) {
				return freshEmpty();
			}
			const text = textOf(result);
			if (!text) return freshEmpty();
			const body = text.split("\n").map((line) => theme.fg("toolOutput", line)).join("\n");
			return new Text(`\n${body}`, 0, 0);
		},
	});

	// =========================================================================
	// write
	// =========================================================================
	pi.registerTool({
		...tools.write,
		renderShell: "self",

		renderCall(args, theme, context) {
			const timerSuffix = runTimerSuffix(context, theme);
			if (!context.expanded) return freshEmpty();
			const path = shortenPath(args.path || "");
			const display = path ? theme.fg("accent", path) : theme.fg("toolOutput", "...");
			const lineCount = args.content ? args.content.split("\n").length : 0;
			const info = lineCount > 0 ? theme.fg("muted", ` (${lineCount} lines)`) : "";
			return new Text(`${theme.fg("toolTitle", theme.bold("write"))} ${display}${info}${timerSuffix}`, 0, 0);
		},

		renderResult(result, { expanded }, theme, context) {
			if (!expanded) {
				return freshEmpty();
			}
			const text = textOf(result);
			if (!text) return freshEmpty();
			return new Text(`\n${theme.fg("error", text)}`, 0, 0);
		},
	});

	// =========================================================================
	// edit
	// =========================================================================
	pi.registerTool({
		...tools.edit,
		renderShell: "self",

		renderCall(args, theme, context) {
			const timerSuffix = runTimerSuffix(context, theme);
			if (!context.expanded) return freshEmpty();
			const path = shortenPath(args.path || "");
			const display = path ? theme.fg("accent", path) : theme.fg("toolOutput", "...");
			return new Text(`${theme.fg("toolTitle", theme.bold("edit"))} ${display}${timerSuffix}`, 0, 0);
		},

		renderResult(result, { expanded }, theme, context) {
			if (!expanded) {
				return freshEmpty();
			}
			const text = textOf(result);
			if (!text) return freshEmpty();
			return new Text(`\n${text}`, 0, 0);
		},
	});

	// =========================================================================
	// find
	// =========================================================================
	pi.registerTool({
		...tools.find,
		renderShell: "self",

		renderCall(args, theme, context) {
			const timerSuffix = runTimerSuffix(context, theme);
			if (!context.expanded) return freshEmpty();
			let display = theme.fg("accent", args.pattern || "");
			display += theme.fg("toolOutput", ` in ${shortenPath(args.path || ".")}`);
			if (args.limit !== undefined) {
				display += theme.fg("toolOutput", ` (limit ${args.limit})`);
			}
			return new Text(`${theme.fg("toolTitle", theme.bold("find"))} ${display}${timerSuffix}`, 0, 0);
		},

		renderResult(result, { expanded }, theme, context) {
			if (!expanded) return freshEmpty();
			const text = textOf(result);
			if (!text) return freshEmpty();
			const body = text.split("\n").map((line) => theme.fg("toolOutput", line)).join("\n");
			return new Text(`\n${body}`, 0, 0);
		},
	});

	// =========================================================================
	// grep
	// =========================================================================
	pi.registerTool({
		...tools.grep,
		renderShell: "self",

		renderCall(args, theme, context) {
			const timerSuffix = runTimerSuffix(context, theme);
			if (!context.expanded) return freshEmpty();
			let display = theme.fg("accent", `/${args.pattern || ""}/`);
			display += theme.fg("toolOutput", ` in ${shortenPath(args.path || ".")}`);
			if (args.glob) {
				display += theme.fg("toolOutput", ` (${args.glob})`);
			}
			if (args.limit !== undefined) {
				display += theme.fg("toolOutput", ` limit ${args.limit}`);
			}
			return new Text(`${theme.fg("toolTitle", theme.bold("grep"))} ${display}${timerSuffix}`, 0, 0);
		},

		renderResult(result, { expanded }, theme, context) {
			if (!expanded) return freshEmpty();
			const text = textOf(result);
			if (!text) return freshEmpty();
			const body = text.split("\n").map((line) => theme.fg("toolOutput", line)).join("\n");
			return new Text(`\n${body}`, 0, 0);
		},
	});

	// =========================================================================
	// ls
	// =========================================================================
	pi.registerTool({
		...tools.ls,
		renderShell: "self",

		renderCall(args, theme, context) {
			const timerSuffix = runTimerSuffix(context, theme);
			if (!context.expanded) return freshEmpty();
			let display = theme.fg("accent", shortenPath(args.path || "."));
			if (args.limit !== undefined) {
				display += theme.fg("toolOutput", ` (limit ${args.limit})`);
			}
			return new Text(`${theme.fg("toolTitle", theme.bold("ls"))} ${display}${timerSuffix}`, 0, 0);
		},

		renderResult(result, { expanded }, theme, context) {
			if (!expanded) return freshEmpty();
			const text = textOf(result);
			if (!text) return freshEmpty();
			const body = text.split("\n").map((line) => theme.fg("toolOutput", line)).join("\n");
			return new Text(`\n${body}`, 0, 0);
		},
	});

	// =========================================================================
	// Everything else (MCP tools, web search, other extensions): same quiet
	// treatment. Keep the registered definition, replace only the renderers.
	// =========================================================================
	pi.registerToolRenderer((toolName, next) => {
		if (QUIET_BUILTINS.has(toolName)) {
			return next();
		}
		const base = next() ?? {};
		return {
			...base,
			renderShell: "self",
			renderCall(args, theme, context) {
				const timerSuffix = runTimerSuffix(context, theme);
				if (!context.expanded) return freshEmpty();
				return new Text(
					`${theme.fg("toolTitle", theme.bold(toolName))}${timerSuffix}`,
					0,
					0,
				);
			},
			renderResult(result, { expanded }, theme, context) {
				if (!expanded) {
					return freshEmpty();
				}
				const text = textOf(result);
				if (!text) return freshEmpty();
				const body = text.split("\n").map((line) => theme.fg("toolOutput", line)).join("\n");
				return new Text(`\n${body}`, 0, 0);
			},
		};
	});

	// Start collapsed on every (re)load: expansion is per-session and
	// survives /reload, so an accidental ctrl+o would otherwise keep
	// printing every tool row until the session changes.
	// Also blank the hidden-thinking label: with settings.hideThinkingBlock,
	// an empty label makes hidden thinking runs render nothing at all
	// (no "Thinking..." line, no spacing). "" is respected: the host only
	// falls back to its default label for undefined.
	pi.on("session_start", async (_event, ctx) => {
		if (ctx.hasUI && ctx.ui.getToolsExpanded()) {
			ctx.ui.setToolsExpanded(false);
		}
		ctx.ui.setHiddenThinkingLabel("");
		resetRunTimer();
	});

	pi.on("session_shutdown", () => {
		resetRunTimer();
	});

	// The active command: start the display state (and the tick) when a
	// tool begins, discard it when its result arrives. Nested calls
	// (codemode scripts issuing their own tools) have no row of their
	// own and stay untracked.
	pi.on("tool_call", (event) => {
		if (event.parentToolCallId) {
			return;
		}
		runTimer.start(event.toolCallId, Date.now());
		ensureRunTimerTick();
	});

	pi.on("tool_result", (event) => {
		if (event.parentToolCallId) {
			return;
		}
		const invalidate = runTimer.finish(event.toolCallId);
		if (invalidate) {
			invalidate();
		}
		if (runTimer.idle()) {
			stopRunTimerTick();
		}
	});

	// Ask the model up front not to narrate between tool calls. Keeping user-
	// visible text for the final answer prevents most streamed intermediate
	// text from ever appearing; message_end is the backstop for the rest.
	pi.on("before_agent_start", async (event) => {
		const options = event.systemPromptOptions;
		if (!options) return;
		options.promptGuidelines = [
			...(options.promptGuidelines ?? []),
			"Do not narrate with user-visible text while calling tools: issue " +
				"tool calls without accompanying text, and present explanations " +
				"only in the final answer after the last tool call.",
		];
	});

	// Strip assistant chatter between tool calls: a finalized assistant message
	// that contains tool calls keeps only its thinking and toolCall blocks (the
	// same shapes already present in context today when no text was emitted).
	// The final answer (no tool calls) is untouched. text is the only block type
	// removed, so tool-call pairing, usage and stopReason stay consistent.
	pi.on("message_end", async (event) => {
		const message = event.message;
		if (message.role !== "assistant") return;
		const content = message.content;
		if (!content.some((c) => c.type === "toolCall")) return;
		const filtered = content.filter((c) => c.type !== "text");
		if (filtered.length === content.length) return;
		return { message: { ...message, content: filtered } };
	});
}
