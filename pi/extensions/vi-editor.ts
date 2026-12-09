/**
 * vi-editor.ts — vi-style modal editing for the prompt.
 *
 * Starts in INSERT mode so ordinary typing works immediately.
 *
 *   - Escape: insert → normal mode (in normal mode, Escape reaches pi
 *     and aborts the agent run)
 *   - k / j: previous / next prompt from history (zsh vi-style)
 *   - i / a: enter insert mode (a moves right first); A: append at end
 *     of line
 *   - h / l: cursor left / right; 0: line start; $: line end (the
 *     cursor rests on the last character, as in vim); x deletes the
 *     char under the cursor — a phantom end column (recall's "end"
 *     placement, ctrl+e) counts as on the last char, and the cursor
 *     rests on the last remaining character afterwards
 *   - X: delete the character before the cursor
 *   - w / W / b / B: start of next / previous word (word vs. WORD)
 *   - dw / dW / db / dB: delete to the next / previous word boundary
 *   - diw / diW: delete the word / WORD object under the cursor
 *   - daw / dab / daW / daB: delete the word / WORD object plus its
 *     trailing whitespace (preceding whitespace at line end; with the
 *     cursor on whitespace, the following word); never joins lines
 *   - e / E: end of the current / next word or WORD
 *   - o / O: open an empty line below / above and enter insert mode
 *   - the input line is prefixed with a bold red `> ` prompt (theme
 *     error color wrapped in bold, via the same full-theme styling as
 *     the plan> prompt), the same overlay trick as plan-mode's
 *     warning-colored `plan> ` prompt
 *   - dd / D / d$ / x / X / dw / db / diw / daw and yy: the cut or
 *     copied text goes to the system clipboard (pi's copyToClipboard:
 *     native tools under Wayland/X11/macOS/Windows, OSC 52 in remote
 *     and headless sessions). pi's own delete keys (backspace,
 *     delete, ctrl+k, ctrl+u, ctrl+w, alt+d) cut to the clipboard
 *     too; an in-editor shadow of the last cut is the paste fallback
 *     when the clipboard cannot be read back
 *   - p: put (paste) the system clipboard after the cursor character,
 *     as in vim — when the read-back clipboard equals the linewise
 *     shadow (dd / yy) it goes on its own lines below the cursor
 *     line, charwise content (D, external copies — multiline works)
 *     after the cursor; the cursor rests on the last pasted
 *     character. Undoable via ctrl+-. Reads fall back to the shadow
 *     when no system clipboard answers
 *   - ctrl+y pastes the clipboard at the cursor (pi's yank binding,
 *     both modes) — the kill ring is no longer a paste source, so
 *     alt+y yank-pop stays inert
 *   - the current mode is labeled on the editor's bottom border
 *   - control sequences (ctrl+c, shift+tab, autocomplete keys, ...)
 *     reach pi in both modes
 *
 * Transcript scroll mode: ctrl+b or ctrl+f enters a pager-style scroll
 * mode instead of paging once through pi's alt-screen bindings; it
 * stays active until Escape (mode restored) or i (straight into
 * insert mode); either re-follows the transcript end and hands focus
 * back to the prompt editor.
 *
 *   - j / k or arrows: one line down / up
 *   - d / u or ctrl+d / ctrl+u: half a page down / up
 *   - ctrl+f / space / pageDown: page down; ctrl+b / pageUp: page up
 *   - g / G: top / bottom
 *   - Escape or ctrl+c: exit (back to the prompt, mode restored);
 *     i: exit straight into the prompt's insert mode; while a run is
 *     active, ctrl+c also interrupts it — when idle it stays out of
 *     pi's ctrl+c-exit flow
 *
 * The default factory installs this editor on session start and stands
 * down while plan mode is active: plan-mode.ts owns the editor whenever
 * plan mode is on (its PlanEditor extends ViEditor, so the plan prompt
 * keeps vi bindings), and vi-editor re-installs itself when plan mode
 * turns off — plan-mode emits "plan-mode:changed" on both edges.
 */

import { CustomEditor, copyToClipboard } from "@earendil-works/pi-coding-agent";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	Editor,
	getKeybindings,
	getNativeClipboard,
	type TuiMouseEvent,
	type TuiMouseEventResult,
	matchesKey,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";
import {
	type ClipboardBridge,
	type ClipboardIo,
	createClipboardBridge,
	createSystemReader,
	diffRemoved,
	spawnRead,
} from "./lib/system-clipboard.ts";

interface ScrollableTui {
	scrollBy(lines: number): void;
	scrollToTop(): void;
	scrollToBottom(): void;
	terminal: { rows: number };
}

/** Emitted by plan-mode.ts as { enabled: boolean } when plan mode toggles. */
export const PLAN_MODE_EVENT = "plan-mode:changed";

/**
 * Emitted as { mode } on vi editor mode changes (editor construction
 * included, so a swapped-in editor announces its initial insert mode).
 * Consumers: leader-keys.ts engages only in normal mode.
 */
export const VI_MODE_EVENT = "vi-mode:changed";
export type ViEditorMode = "insert" | "normal" | "scroll";

/** Tracks whether an agent run is active, for scroll-mode ctrl+c behavior. */
let agentRunning = false;

/** Custom entry type plan-mode.ts appends to persist plan-mode state. */
const PLAN_MODE_STATE_TYPE = "plan-mode-state";

// Red `> ` prompt overlay for the input line (same trick as plan-mode's
// colored `plan> ` prompt); the wrapped content shrinks by two columns.
const PROMPT = "> ";
const PROMPT_WIDTH = PROMPT.length;

// Normal mode key mappings: key -> escape sequence (or null for mode switch)
const NORMAL_KEYS: Record<string, string | null> = {
	h: "\x1b[D", // left
	l: "\x1b[C", // right
	"0": "\x01", // line start
	i: null, // insert mode
	a: null, // append (insert + right)
};

// Complete "d…" compound deletes: dw/dW/db/dB delete to the next /
// previous word or WORD boundary, diw/diW delete the word object under
// the cursor, daw/dab/daW/daB also take the whitespace around it.
// "d", "da" and "di" are the valid intermediate prefixes.
const VI_DELETE_OPS = new Set([
	"dw", "dW", "db", "dB", "diw", "diW", "daw", "dab", "daW", "daB", "dd", "d$",
]);

interface EditorInternals {
	state: { lines: string[]; cursorLine: number; cursorCol: number };
	setCursorCol(col: number): void;
	pushUndoSnapshot(): void;
	lastAction: string | null;
	onChange?: (text: string) => void;
}

/**
 * System clipboard access for the editor. Defaults to pi's
 * copyToClipboard plus a local reader (Wayland/X11/Termux commands,
 * then pi-tui's native clipboard); tests override it.
 */
export interface SystemClipboardIo {
	read(): Promise<string | null>;
	write(text: string): Promise<void>;
}

let systemClipboardOverride: SystemClipboardIo | undefined | null;

/** Tests install a fake read/write pair; null forces "unavailable". */
export function setSystemClipboard(impl: SystemClipboardIo | null): void {
	systemClipboardOverride = impl;
}

function defaultClipboardIo(): SystemClipboardIo {
	const reader = createSystemReader({
		platform: process.platform,
		env: process.env,
		exec: spawnRead,
		nativeText: () => getNativeClipboard()?.getText() ?? null,
	});
	return { read: reader, write: (text) => copyToClipboard(text) };
}

function clipboardIo(): SystemClipboardIo {
	if (systemClipboardOverride !== undefined) {
		const unavailable: SystemClipboardIo = {
			read: async () => null,
			write: async () => {},
		};
		return systemClipboardOverride ?? unavailable;
	}
	return defaultClipboardIo();
}

export class ViEditor extends CustomEditor {
	protected mode: "normal" | "insert" = "insert";
	private scrollMode = false;
	private modeBeforeScroll: "normal" | "insert" = "insert";
	private pendingViOp: string | null = null;
	// the system clipboard as the single register: the shadow mirrors
	// the last cut, clipShadowLinewise marks it as dd / yy output, and
	// clipboard reads fall back to it when no system clipboard answers
	private clipShadow: string | null = null;
	private clipShadowLinewise = false;
	private pendingPuts: {
		afterCursor: boolean;
		honorLinewise: boolean;
	}[] = [];
	private putBridge?: ClipboardBridge;

	protected promptText = PROMPT;
	protected promptWidth = PROMPT_WIDTH;
	protected promptToken = "error";
	protected promptBold = true;
	private promptPrefixStyle:
		| {
				fg: (token: string, text: string) => string;
				bold?: (text: string) => string;
		  }
		| undefined;

	private readonly onModeChange?: (mode: ViEditorMode) => void;

	constructor(
		tui: any,
		theme: any,
		keybindings: any,
		options?: { embedWorkingStatus?: boolean },
		fullTheme?: {
			fg: (token: string, text: string) => string;
			bold?: (text: string) => string;
		},
		onModeChange?: (mode: ViEditorMode) => void,
	) {
		super(tui, theme, keybindings, options);
		// Editor.layoutText is typed private in pi-tui's .d.ts, so the
		// prompt overlay is installed as an instance override; runtime
		// dispatch via `this` is unaffected. The prompt (default bold red
		// `> `) renders in the theme's error color, wrapped in bold
		// (promptBold); the cursor position is a raw string index, so it
		// advances by the styled prefix's raw length (which already
		// contains the two visible prompt columns — adding the width again
		// shifted every drawn cursor 2 columns right of the true cursor,
		// breaking history recall + normal-mode editing). The full theme
		// comes in separately because the editor factory only hands over
		// the editor-theme subset (no fg, no bold), as learned from the
		// plan> prompt. Subclasses may re-point the fields after super();
		// the closures read them dynamically, so a late change applies
		// cleanly.
		if (typeof fullTheme?.fg === "function") {
			this.promptPrefixStyle = fullTheme;
		}
		this.onModeChange = onModeChange;
		this.suppressScrollToEndHint();
		this.installClipboardCutWatcher();
		this.emitMode();
		(this as unknown as {
			layoutText: (contentWidth: number) => unknown[];
		}).layoutText = (contentWidth: number): unknown[] => {
			const parent = Editor.prototype as unknown as {
				layoutText: (width: number) => unknown[];
			};
			if (contentWidth <= this.promptWidth + 1) {
				return parent.layoutText.call(this, contentWidth);
			}
			const promptPrefix = this.buildPromptPrefix();
			const promptPrefixLen = promptPrefix.length;
			const lines = parent.layoutText
				.call(this, contentWidth - this.promptWidth) as {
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
							? first.cursorPos + promptPrefixLen
							: undefined,
				};
			}
			return lines;
		};
	}

	// Styled prompt prefix: theme color, wrapped in bold when the full
	// theme provides bold (pi composes bold(fg(...)) the same way, e.g.
	// the OAuth selector title) and promptBold is on.
	private buildPromptPrefix(): string {
		if (!this.promptPrefixStyle) {
			return this.promptText;
		}
		const styled = this.promptPrefixStyle.fg(
			this.promptToken,
			this.promptText,
		);
		if (this.promptBold && typeof this.promptPrefixStyle.bold === "function") {
			return this.promptPrefixStyle.bold(styled);
		}
		return styled;
	}

	// TuiAltScreen (fullscreen tui mode) composites a "↓ Jump to latest
	// message" badge over the viewport while the scroll view is away
	// from the live end; the optional label callback is blanked so
	// scrolling backwards shows no hint. TuiMainScreen (regular mode)
	// has no such property and is unaffected. Re-applied per render
	// because pi may replace the renderer at runtime (a tui mode switch
	// creates a fresh TuiAltScreen with the default indicator); the
	// writes go through pi's stable reference proxy, so they reach the
	// live renderer instance.
	private suppressScrollToEndHint(): void {
		const tui = this.tui as { scrollToEndIndicator?: unknown };
		if (tui.scrollToEndIndicator !== undefined) {
			tui.scrollToEndIndicator = undefined;
		}
	}

	// ---- system clipboard as the single cut/paste register ---------------
	//
	// pi's delete methods are wrapped and the removed text is captured
	// via a before/after diff of the flat buffer, so every pi-side cut
	// (backspace, x/delete, ctrl+k, ctrl+u, ctrl+w, alt+d, ...) lands
	// on the system clipboard — as do the vi ops which record their
	// cuts explicitly. The shadow mirrors the last cut and is what
	// pastes fall back to when the clipboard cannot be read back.
	private static readonly PI_DELETE_METHODS = [
		"deleteToStartOfLine",
		"deleteToEndOfLine",
		"deleteWordBackwards",
		"deleteWordForward",
		"handleForwardDelete",
		"handleBackspace",
	] as const;

	private installClipboardCutWatcher(): void {
		const editor = this as unknown as Record<string, unknown>;
		for (const name of ViEditor.PI_DELETE_METHODS) {
			const original = editor[name];
			if (typeof original !== "function") continue;
			editor[name] = (...args: unknown[]) => {
				const before = this.flatText();
				const result = (original as (...a: unknown[]) => unknown).apply(
					this,
					args,
				);
				this.noteClipboardCut(diffRemoved(before, this.flatText()));
				return result;
			};
		}
	}

	private noteClipboardCut(text: string): void {
		if (!text) return;
		this.clipShadow = text;
		this.clipShadowLinewise = false;
		this.clipboardBridge().write(text);
	}

	private clipboardBridge(): ClipboardBridge {
		this.putBridge ??= createClipboardBridge(clipboardIo());
		return this.putBridge;
	}

	private editorKeyMatches(data: string, id: string): boolean {
		return getKeybindings().matches(data, id);
	}

	// p (after the cursor character) and ctrl+y (at the cursor). The
	// read is async (a clipboard command may spawn); each queued put
	// applies once its own read resolves, so repeated p stays p-spam
	private requestPut(afterCursor: boolean, honorLinewise: boolean): void {
		const request = { afterCursor, honorLinewise };
		this.pendingPuts.push(request);
		void this.clipboardBridge().read().then((value) => {
			const at = this.pendingPuts.indexOf(request);
			if (at < 0) return;
			this.pendingPuts.splice(at, 1);
			this.applyPut(value, request.afterCursor, request.honorLinewise);
		});
	}

	/**
	 * Applies one resolved put. A successful non-empty read pastes the
	 * system clipboard; null (no source) or an empty clipboard falls
	 * back to the shadow, so `p` keeps pasting the last cut on machines
	 * without a clipboard reader. A read equaling the linewise shadow
	 * (dd / yy output) goes on its own lines below the cursor line;
	 * anything else — including external clipboard content — pastes
	 * charwise.
	 */
	private applyPut(
		value: string | null,
		afterCursor: boolean,
		honorLinewise: boolean,
	): void {
		let text: string;
		let linewise = false;
		if (value !== null && value !== "") {
			text = value;
			linewise =
				honorLinewise &&
				this.clipShadowLinewise &&
				value === this.clipShadow;
		} else if (this.clipShadow) {
			text = this.clipShadow;
			linewise = honorLinewise && this.clipShadowLinewise;
		} else {
			return;
		}
		this.syncHistoryBrowse();
		const internals = this.internals();
		internals.pushUndoSnapshot();
		const lines = internals.state.lines;
		if (linewise) {
			const pasted = text.split("\n");
			lines.splice(internals.state.cursorLine + 1, 0, ...pasted);
			internals.state.cursorLine += 1;
			const first = pasted[0] ?? "";
			const nonBlank = first.search(/\S/);
			internals.setCursorCol(
				nonBlank === -1 ? Math.max(0, first.length - 1) : nonBlank,
			);
		} else {
			const line = lines[internals.state.cursorLine] ?? "";
			if (
				afterCursor &&
				line.length > 0 &&
				internals.state.cursorCol < line.length
			) {
				internals.setCursorCol(internals.state.cursorCol + 1);
			}
			(
				this as unknown as { insertYankedText(text: string): void }
			).insertYankedText(text);
			// vim: normal mode never rests the cursor one past the line
			// end; pi's yank leaves it there
			if (this.mode === "normal") {
				const merged = lines[internals.state.cursorLine] ?? "";
				if (
					merged.length > 0 &&
					internals.state.cursorCol >= merged.length
				) {
					internals.setCursorCol(merged.length - 1);
				}
			}
		}
		internals.lastAction = null;
		internals.onChange?.(this.getText());
		this.tui.requestRender();
	}

	// Clicks on the first visual line land on prompt-overlay columns;
	// shift them past the prompt so the editor maps x onto the content.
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
			contentWidth > this.promptWidth + 1
		) {
			return super.handleMouse({
				...event,
				x: event.x - this.promptWidth,
			});
		}
		return super.handleMouse(event);
	}

	// state/pushUndoSnapshot/setCursorCol are public at runtime but typed
	// private in Editor's .d.ts
	private internals(): EditorInternals {
		return this as unknown as EditorInternals;
	}

	private scrollTui(): ScrollableTui | undefined {
		// TuiBase implements scrollBy/scrollToTop/scrollToBottom at runtime,
		// but the TUI interface type does not declare them.
		return this.tui as unknown as ScrollableTui;
	}

	private enterScrollMode(): void {
		this.modeBeforeScroll = this.mode;
		this.scrollMode = true;
		this.emitMode();
	}

	private emitMode(): void {
		this.onModeChange?.(this.scrollMode ? "scroll" : this.mode);
	}

	handleInput(data: string): void {
		// Scroll mode consumes everything until Escape hands focus back
		if (this.scrollMode) {
			this.handleScrollInput(data);
			return;
		}

		// ctrl+b / ctrl+f initiate transcript scrolling instead of paging
		// once: they stay in scroll mode until Escape returns to the prompt
		if (matchesKey(data, "ctrl+b") || matchesKey(data, "ctrl+f")) {
			this.enterScrollMode();
			return;
		}

		if (matchesKey(data, "escape")) {
			this.pendingViOp = null;
			if (this.mode === "insert") {
				this.mode = "normal";
				// vim: leaving insert places the cursor on the last character
				// (the editor keeps it one past the end after typing)
				const internals = this.internals();
				const line = internals.state.lines[internals.state.cursorLine] ?? "";
				if (line.length > 0 && internals.state.cursorCol >= line.length) {
					internals.setCursorCol(line.length - 1);
				}
				this.emitMode();
				return;
			}
			super.handleInput(data); // abort agent, etc.
			return;
		}

		// ctrl+y is pi's yank binding; it now pastes the system clipboard
		// at the cursor, in both modes (the kill ring is no longer a
		// paste source — alt+y yank-pop is unreachable and stays inert)
		if (this.editorKeyMatches(data, "tui.editor.yank")) {
			this.pendingViOp = null;
			this.requestPut(false, false);
			return;
		}

		// Shift+Enter should insert a line break rather than submit. Route
		// the binding through pi's Ctrl+J newline input, including terminals
		// that deliver the Kitty keyboard sequence directly.
		if (
			this.mode === "insert" &&
			(this.editorKeyMatches(data, "tui.input.newLine") ||
				data === "\x1b[13;2u" ||
				data === "\x1b[13;2~" ||
				data === "\x1b\r")
		) {
			super.handleInput("\x0a");
			return;
		}

		// Insert mode: pass everything through
		if (this.mode === "insert") {
			super.handleInput(data);
			return;
		}

		// Pending compound delete (d…): any key that does not complete a
		// valid operation cancels it
		if (this.pendingViOp !== null) {
			const candidate = this.pendingViOp + data;
			this.pendingViOp = null;
			if (candidate === "d" || candidate === "da" || candidate === "di" || candidate === "y") {
				this.pendingViOp = candidate;
				return;
			}
			if (VI_DELETE_OPS.has(candidate)) {
				this.runViDelete(candidate);
				return;
			}
			if (candidate === "yy") {
				this.runViYankLine();
			}
			return;
		}

		if (data === "d" || data === "y") {
			this.pendingViOp = data;
			return;
		}

		if (data === "e" || data === "E") {
			this.runViWordEnd(data === "E");
			return;
		}

		if (data === "o" || data === "O") {
			this.runViOpenLine(data === "O");
			return;
		}

		if (data === "X") {
			if (this.internals().state.cursorCol > 0) {
				super.handleInput("\x7f"); // deleteCharBackward
			}
			return;
		}

		if (data === "D") {
			// vim: delete from cursor to end of line (same as d$)
			this.runViDelete("d$");
			return;
		}

		// vim: p puts the system clipboard after the cursor character —
		// linewise content matching the shadow (dd / yy) on its own lines
		// below, anything else after the character under the cursor
		if (data === "p") {
			this.requestPut(true, true);
			return;
		}

		// vim: $ rests the cursor on the line's last character. pi's line
		// end (ctrl+e) keeps a phantom column one past it — normal mode
		// never rests there, so $ clamps to the last char instead of
		// forwarding ctrl+e.
		if (data === "$") {
			const internals = this.internals();
			const line = internals.state.lines[internals.state.cursorLine] ?? "";
			if (line.length > 0) {
				internals.setCursorCol(line.length - 1);
			}
			return;
		}

		// vim: x deletes the character under the cursor. A phantom end
		// column (recall "end" placement, ctrl+e) behaves as on the last
		// char, like in runViDelete, and the cursor rests on the last
		// remaining character afterwards.
		if (data === "x") {
			const internals = this.internals();
			const line = internals.state.lines[internals.state.cursorLine] ?? "";
			if (line.length > 0 && internals.state.cursorCol >= line.length) {
				internals.setCursorCol(line.length - 1);
			}
			super.handleInput("\x1b[3~"); // deleteCharForward
			const rest =
				internals.state.lines[internals.state.cursorLine] ?? "";
			if (
				rest.length > 0 &&
				internals.state.cursorCol >= rest.length
			) {
				internals.setCursorCol(rest.length - 1);
			}
			return;
		}

		if (data === "w" || data === "W" || data === "b" || data === "B") {
			this.runViWordMotion(data === "W" || data === "B", data === "b" || data === "B");
			return;
		}

		if (data === "A") {
			const internals = this.internals();
			const line = internals.state.lines[internals.state.cursorLine] ?? "";
			internals.setCursorCol(line.length);
			this.mode = "insert";
			this.emitMode();
			return;
		}

		// zsh vi-style history: k recalls the previous prompt, j the next
		// one (including restoring the in-progress draft past the newest
		// entry). navigateHistory is typed private in the .d.ts but is a
		// plain prototype method at runtime that does not require the
		// cursor to be on the first/last buffer line, unlike the arrows.
		if (data === "j" || data === "k") {
			const navigate = (this as unknown as {
				navigateHistory: (direction: number) => void;
			}).navigateHistory;
			navigate.call(this, data === "k" ? -1 : 1);
			return;
		}

		// Normal mode: mapped keys, ignore other printables, forward the rest
		if (data in NORMAL_KEYS) {
			if (data === "i" || data === "a") {
				this.mode = "insert";
				this.emitMode();
				if (data === "a") {
					super.handleInput("\x1b[C"); // move right first
				}
				return;
			}
			const sequence = NORMAL_KEYS[data];
			if (sequence) {
				super.handleInput(sequence);
			}
			return;
		}

		// Printable characters do nothing in normal mode
		if (data.length === 1 && data.charCodeAt(0) >= 32) return;
		super.handleInput(data);
	}

	private handleScrollInput(data: string): void {
		const tui = this.scrollTui();
		if (!tui) {
			this.scrollMode = false;
			this.emitMode();
			return;
		}
		const rows = Math.max(3, tui.terminal.rows);
		const page = Math.max(1, rows - 2); // pi pages keep an overlap row
		const half = Math.max(1, Math.floor(rows / 2));

		// Escape exits and re-follows the live transcript end; ctrl+c exits
		// and interrupts a running agent — when idle it deliberately does
		// NOT reach pi's interrupt/exit flow (no "press ctrl+c again" trap)
		if (matchesKey(data, "escape")) {
			this.scrollMode = false;
			this.mode = this.modeBeforeScroll;
			this.emitMode();
			tui.scrollToBottom();
			return;
		}
		if (matchesKey(data, "ctrl+c")) {
			this.scrollMode = false;
			this.mode = this.modeBeforeScroll;
			this.emitMode();
			tui.scrollToBottom();
			if (agentRunning) {
				super.handleInput(data); // interrupt the run
			}
			return;
		}
		// vi: i leaves the pager straight into the prompt's insert mode,
		// re-following the live end like Escape does
		if (data === "i") {
			this.scrollMode = false;
			this.mode = "insert";
			this.emitMode();
			tui.scrollToBottom();
			return;
		}
		if (data === "j" || matchesKey(data, "down")) {
			tui.scrollBy(1);
			return;
		}
		if (data === "k" || matchesKey(data, "up")) {
			tui.scrollBy(-1);
			return;
		}
		if (data === "d" || matchesKey(data, "ctrl+d")) {
			tui.scrollBy(half);
			return;
		}
		if (data === "u" || matchesKey(data, "ctrl+u")) {
			tui.scrollBy(-half);
			return;
		}
		if (matchesKey(data, "ctrl+f") || matchesKey(data, "space") || matchesKey(data, "pageDown")) {
			tui.scrollBy(page);
			return;
		}
		if (matchesKey(data, "ctrl+b") || matchesKey(data, "pageUp")) {
			tui.scrollBy(-page);
			return;
		}
		if (data === "g") {
			tui.scrollToTop();
			return;
		}
		if (data === "G") {
			tui.scrollToBottom();
			return;
		}
		// Swallow everything else (vi keys included) while scrolling
	}

	// ---- vi word motions and text objects --------------------------------
	//
	// Operate on a flat view of the buffer (lines joined by "\n"), which
	// keeps the boundary math identical to vim's, including across line
	// breaks. Char classes: word = [A-Za-z0-9_], punct = other non-blank,
	// blank = whitespace including line breaks. WORD ("big") collapses
	// non-blanks into a single class.

	private flatText(): string {
		return this.internals().state.lines.join("\n");
	}

	private posFlat(line: number, col: number): number {
		const lines = this.internals().state.lines;
		let flat = col;
		for (let i = 0; i < line && i < lines.length; i++) {
			flat += (lines[i]?.length ?? 0) + 1;
		}
		return flat;
	}

	private flatPos(flat: number): { line: number; col: number } {
		const lines = this.internals().state.lines;
		let rest = flat;
		for (let li = 0; li < lines.length; li++) {
			const len = lines[li]?.length ?? 0;
			if (rest <= len) {
				return { line: li, col: rest };
			}
			rest -= len + 1;
		}
		const last = Math.max(0, lines.length - 1);
		return { line: last, col: lines[last]?.length ?? 0 };
	}

	private flatClass(
		text: string,
		idx: number,
		big: boolean,
	): "blank" | "nonblank" | "word" | "punct" {
		const ch = text[idx];
		if (ch === undefined || ch === "\n" || /\s/.test(ch)) return "blank";
		if (big) return "nonblank";
		return /[A-Za-z0-9_]/.test(ch) ? "word" : "punct";
	}

	// Start of the next word (w / W): skip the remainder of the current
	// run, then blanks (line breaks included), land on the next run.
	// Returns the raw landing position — one past the last character when
	// no further word exists (the caller decides whether to clamp).
	private flatWordForward(text: string, flat: number, big: boolean): number {
		const len = text.length;
		const startCls = this.flatClass(text, flat, big);
		let i = flat;
		if (startCls !== "blank") {
			i = flat + 1;
			while (i < len && this.flatClass(text, i, big) === startCls) i++;
		}
		while (i < len && this.flatClass(text, i, big) === "blank") i++;
		return Math.min(i, len);
	}

	// Start of the previous word (b / B): skip blanks backwards, then the
	// backwards run, land on its first character (crosses line breaks).
	private flatWordBackward(text: string, flat: number, big: boolean): number {
		if (text.length === 0 || flat <= 0) return flat;
		let i = flat - 1;
		while (i >= 0 && this.flatClass(text, i, big) === "blank") i--;
		if (i < 0) return 0;
		const cls = this.flatClass(text, i, big);
		while (i > 0 && this.flatClass(text, i - 1, big) === cls) i--;
		return i;
	}

	private moveToFlat(flat: number): void {
		const pos = this.flatPos(flat);
		const internals = this.internals();
		internals.state.cursorLine = pos.line;
		internals.setCursorCol(pos.col);
		this.tui.requestRender();
	}

	// Direct state edits are invalid while pi's history browser is active
	// (navigateHistory would later restore a stale draft); leave it first
	private syncHistoryBrowse(): void {
		const h = this as unknown as {
			historyIndex?: number;
			exitHistoryBrowsing?: () => void;
		};
		if ((h.historyIndex ?? -1) !== -1 && typeof h.exitHistoryBrowsing === "function") {
			h.exitHistoryBrowsing();
		}
	}

	private runViWordMotion(big: boolean, backward: boolean): void {
		const internals = this.internals();
		const text = this.flatText();
		const flat = this.posFlat(internals.state.cursorLine, internals.state.cursorCol);
		const raw = backward
			? this.flatWordBackward(text, flat, big)
			: this.flatWordForward(text, flat, big);
		// vim: a forward w past the last word moves to the last character
		const target = backward ? raw : Math.min(raw, Math.max(0, text.length - 1));
		this.moveToFlat(target);
	}

	// End of the current word (e over WORD): from mid-run to the run's
	// last char; from a run end or on blank to the end of the next run.
	// vim: e past the last word stays on the last character.
	private flatWordEnd(text: string, flat: number, big: boolean): number {
		const len = text.length;
		if (len === 0) return flat;
		const cls = this.flatClass(text, flat, big);
		let i = flat;
		if (cls !== "blank") {
			while (i + 1 < len && this.flatClass(text, i + 1, big) === cls) i++;
			if (i > flat) return i;
		}
		i = flat + 1;
		while (i < len && this.flatClass(text, i, big) === "blank") i++;
		if (i >= len) return Math.max(0, len - 1);
		const nextCls = this.flatClass(text, i, big);
		while (i + 1 < len && this.flatClass(text, i + 1, big) === nextCls) i++;
		return i;
	}

	private runViWordEnd(big: boolean): void {
		const internals = this.internals();
		const text = this.flatText();
		const flat = this.posFlat(internals.state.cursorLine, internals.state.cursorCol);
		this.moveToFlat(this.flatWordEnd(text, flat, big));
	}

	// yy: yank (copy) the whole current line onto the system clipboard
	// (marked linewise so p puts it below the cursor line). No
	// mutation: no undo snapshot, cursor stays put.
	private runViYankLine(): void {
		const internals = this.internals();
		this.syncHistoryBrowse();
		const line = internals.state.lines[internals.state.cursorLine] ?? "";
		this.clipShadow = line;
		this.clipShadowLinewise = true;
		this.clipboardBridge().write(line);
		this.tui.requestRender();
	}

	// o / O: open an empty line below / above and enter insert mode
	private runViOpenLine(above: boolean): void {
		const internals = this.internals();
		this.syncHistoryBrowse();
		internals.pushUndoSnapshot();
		const lines = internals.state.lines;
		const at = Math.min(Math.max(internals.state.cursorLine, 0) + (above ? 0 : 1), lines.length);
		lines.splice(at, 0, "");
		internals.state.cursorLine = at;
		internals.setCursorCol(0);
		internals.onChange?.(this.getText());
		internals.lastAction = null;
		this.tui.requestRender();
		this.mode = "insert";
		this.emitMode();
	}

	private runViDelete(op: string): void {
		const big = /[WB]$/.test(op) || op === "dab"; // dab = a WORD
		const text = this.flatText();
		if (text.length === 0) return;
		const internals = this.internals();
		// vim never rests the cursor past the last character, but prompts do
		// (after typing); a phantom column behaves as "on the last char"
		const lineLen0 = internals.state.lines[internals.state.cursorLine]?.length ?? 0;
		if (lineLen0 > 0 && internals.state.cursorCol >= lineLen0) {
			internals.setCursorCol(lineLen0 - 1);
		}
		const flat = this.posFlat(internals.state.cursorLine, internals.state.cursorCol);
		let s = flat;
		let e = flat;

		if (op === "dd") {
			// delete (and cut) the whole current line onto the clipboard
			// (marked linewise so p puts it below the cursor line); the
			// following line takes its place at column 0 (the previous line
			// when this was the last). The only remaining line becomes
			// empty, like vim.
			this.syncHistoryBrowse();
			internals.pushUndoSnapshot();
			const lines = internals.state.lines;
			const li = Math.min(
				Math.max(internals.state.cursorLine, 0),
				lines.length - 1,
			);
			const deleted = lines.splice(li, 1)[0] ?? "";
			if (lines.length === 0) lines.push("");
			internals.state.cursorLine = Math.min(li, lines.length - 1);
			internals.setCursorCol(0);
			this.clipShadow = deleted;
			this.clipShadowLinewise = true;
			this.clipboardBridge().write(deleted);
			internals.onChange?.(this.getText());
			this.tui.requestRender();
			return;
		}

		if (op === "d$") {
			// delete (and cut) from the cursor to the end of the line; the
			// cursor ends on the last remaining character
			this.syncHistoryBrowse();
			const pos = this.flatPos(flat);
			const line = internals.state.lines[pos.line] ?? "";
			const from = Math.min(internals.state.cursorCol, line.length);
			if (from >= line.length) return;
			internals.pushUndoSnapshot();
			const deleted = line.slice(from);
			internals.state.lines[pos.line] = line.slice(0, from);
			internals.state.cursorLine = pos.line;
			internals.setCursorCol(Math.max(0, from - 1));
			this.noteClipboardCut(deleted);
			internals.onChange?.(this.getText());
			this.tui.requestRender();
			return;
		}

		if (op === "daw" || op === "dab" || op === "daW" || op === "daB") {
			// daw family, per vim 9.1 behavior: the word plus its trailing
			// whitespace; without trailing whitespace the whitespace before
			// (line-local, never joins). With the cursor ON whitespace: the
			// whitespace run plus the following word — which may live on the
			// next line, joining through the line break; no following word
			// anywhere means no-op.
			this.syncHistoryBrowse();
			const pos = this.flatPos(flat);
			const lineText = internals.state.lines[pos.line] ?? "";
			const lineLen = lineText.length;
			const classOf = (idx: number): string => {
				const ch = lineText[idx];
				if (ch === undefined || /\s/.test(ch)) return "blank";
				if (big) return "nonblank";
				return /[A-Za-z0-9_]/.test(ch) ? "word" : "punct";
			};
			const cls = pos.col < lineLen ? classOf(pos.col) : "blank";
			if (cls === "blank") {
				let runS = Math.min(pos.col, lineLen);
				let runE = runS;
				while (runS > 0 && classOf(runS - 1) === "blank") runS--;
				while (runE < lineLen && classOf(runE) === "blank") runE++;
				let nextS = runE;
				while (nextS < lineLen && classOf(nextS) === "blank") nextS++;
				if (nextS < lineLen) {
					// whitespace + the word following it on the same line
					let nextE = nextS;
					while (nextE + 1 < lineLen && classOf(nextE + 1) === classOf(nextS)) nextE++;
					s = runS;
					e = nextE + 1;
				} else {
					// no word left on this line: cross the line break — the
					// following word may be on the next line (vim joins)
					let i = this.posFlat(pos.line, lineLen);
					while (i < text.length && this.flatClass(text, i, big) === "blank") i++;
					if (i >= text.length) {
						return; // no word anywhere after: no-op
					}
					e = i;
					while (e + 1 < text.length && this.flatClass(text, e + 1, big) === this.flatClass(text, e, big)) e++;
					s = runS;
					e = e + 1;
				}
			} else {
				let runS = pos.col;
				let runE = pos.col + 1;
				while (runS > 0 && classOf(runS - 1) === cls) runS--;
				while (runE < lineLen && classOf(runE) === cls) runE++;
				let t = runE;
				while (t < lineLen && classOf(t) === "blank") t++;
				if (t > runE) {
					s = runS; // word + trailing whitespace
					e = t;
				} else {
					// word ends the line: take the whitespace before instead
					let b = runS;
					while (b > 0 && classOf(b - 1) === "blank") b--;
					s = b;
					e = runE;
				}
				if (s === e) return;
			}
			this.deleteFlatRange(s, e);
			return;
		}

		if (op === "dw" || op === "dW" || op === "db" || op === "dB") {
			if (op === "db" || op === "dB") {
				s = this.flatWordBackward(text, flat, big);
			} else {
				e = this.flatWordForward(text, flat, big); // raw: may be text.length
				// vim: dw on the last char of a line deletes just that char
				// instead of swallowing the line break
				const pos = this.flatPos(flat);
				const lineLen = internals.state.lines[pos.line]?.length ?? 0;
				if (pos.col === lineLen - 1) {
					const lineEnd = this.posFlat(pos.line, lineLen);
					if (e > lineEnd) e = lineEnd;
				}
				if (e <= s) return;
			}
			if (e <= s) return;
		} else {
			// diw / diW: the word (or whitespace) object under the cursor
			const cls = this.flatClass(text, flat, big);
			if (cls === "blank") {
				// whitespace object is confined to the cursor's line
				const pos = this.flatPos(flat);
				const lineText = internals.state.lines[pos.line] ?? "";
				const lineLen = lineText.length;
				let runS = pos.col;
				let runE = pos.col;
				while (runS > 0 && /\s/.test(lineText[runS - 1] ?? "")) runS--;
				while (runE < lineLen && /\s/.test(lineText[runE] ?? "")) runE++;
				if (runS === runE) return;
				s = this.posFlat(pos.line, runS);
				e = this.posFlat(pos.line, runE);
			} else {
				s = flat;
				e = flat + 1;
				while (s > 0 && this.flatClass(text, s - 1, big) === cls) s--;
				while (e < text.length && this.flatClass(text, e, big) === cls) e++;
			}
		}
		this.deleteFlatRange(s, e);
	}

	private deleteFlatRange(sFlat: number, eFlat: number): void {
		if (eFlat <= sFlat) return;
		const internals = this.internals();
		const removed = this.flatText().slice(sFlat, eFlat);
		const s = this.flatPos(sFlat);
		const e = this.flatPos(eFlat);
		const lines = internals.state.lines;
		internals.pushUndoSnapshot();
		if (s.line === e.line) {
			const line = lines[s.line] ?? "";
			lines[s.line] = line.slice(0, s.col) + line.slice(e.col);
		} else {
			const head = (lines[s.line] ?? "").slice(0, s.col);
			const tail = (lines[e.line] ?? "").slice(e.col);
			lines[s.line] = head + tail;
			lines.splice(s.line + 1, e.line - s.line);
		}
		const merged = lines[s.line] ?? "";
		internals.state.cursorLine = s.line;
		internals.setCursorCol(Math.min(s.col, merged.length));
		this.noteClipboardCut(removed);
		internals.onChange?.(this.getText());
		this.tui.requestRender();
	}

	render(width: number): string[] {
		this.suppressScrollToEndHint();
		const lines = super.render(width);
		if (lines.length === 0) return lines;

		const label = this.scrollMode
			? " SCROLL "
			: this.mode === "normal"
				? " NORMAL "
				: " INSERT ";
		const last = lines.length - 1;
		const border = lines[last] ?? "";
		if (visibleWidth(border) >= label.length) {
			lines[last] = truncateToWidth(border, width - label.length, "") + label;
		}
		return lines;
	}
}

interface PlanModeStateEntry {
	type: string;
	customType?: string;
	data?: { enabled?: boolean };
}

function planModeActive(ctx: ExtensionContext): boolean {
	const entries = ctx.sessionManager.getEntries() as PlanModeStateEntry[];
	const last = entries
		.filter(
			(entry) =>
				entry.type === "custom" &&
				entry.customType === PLAN_MODE_STATE_TYPE,
		)
		.pop();
	return last?.data?.enabled === true;
}

export default function (pi: ExtensionAPI) {
	let boundCtx: ExtensionContext | undefined;

	function installViEditor(): void {
		if (!boundCtx || boundCtx.mode !== "tui") {
			return;
		}
		boundCtx.ui.setEditorComponent(
			(tui, theme, keybindings) =>
				new ViEditor(
					tui,
					theme,
					keybindings,
					undefined,
					boundCtx.ui.theme,
					(mode) => pi.events.emit(VI_MODE_EVENT, { mode }),
				),
		);
	}

	pi.on("session_start", async (_event, ctx) => {
		boundCtx = ctx;
		agentRunning = false; // fresh/switched/restored session: nothing running
		// While plan mode is on, plan-mode.ts owns the editor (its PlanEditor
		// already carries vi bindings); installing here would clobber the
		// plan> prompt.
		if (planModeActive(ctx)) {
			return;
		}
		installViEditor();
	});

	// ctrl+c only interrupts when there is something to interrupt
	pi.on("agent_start", async () => {
		agentRunning = true;
	});
	pi.on("agent_settled", async () => {
		agentRunning = false;
	});

	pi.events.on(PLAN_MODE_EVENT, (data) => {
		const enabled =
			(data as { enabled?: boolean } | undefined)?.enabled === true;
		if (!enabled) {
			installViEditor();
		}
	});
}
