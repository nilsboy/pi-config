import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	setSystemClipboard,
	type SystemClipboardIo,
	ViEditor,
	type ViEditorMode,
} from "../pi/extensions/vi-editor.ts";
import { PlanEditor } from "../pi/extensions/plan-mode.ts";

function themeFg(token: string, text: string): string {
	const colors: Record<string, number> = {
		error: 31,
		warning: 33,
	};
	return `\x1b[${colors[token] ?? 90}m${text}\x1b[0m`;
}

function themeBold(text: string): string {
	return `\x1b[1m${text}\x1b[0m`;
}

// the overlay's styled prefix: bold wrapped around the colored prompt
const PROMPT_PREFIX = themeBold(themeFg("error", "> "));
const PREFIX_LEN = PROMPT_PREFIX.length;

const THEME = {
	borderColor: (s: string) => s,
	fg: themeFg,
	bold: themeBold,
};

function makeEditor(rows = 40): ViEditor {
	const tui = {
		terminal: { rows },
		requestRender: () => {},
		scrollBy: () => {},
		scrollToTop: () => {},
		scrollToBottom: () => {},
		// pi's TuiAltScreen always installs this in fullscreen mode
		scrollToEndIndicator: () => " ↓ Jump to latest message · G ",
	};
	const keybindings = { matches: () => false };
	return new ViEditor(tui, THEME, keybindings, undefined, THEME);
}

function typeText(editor: ViEditor, text: string): void {
	for (const ch of text) {
		editor.handleInput(ch);
	}
}

// Clipboard fakes at file scope: every test in both describes sees a
// fresh, empty clipboard unless it overrides clipRead. null = no
// system source answers, so p falls back to the shadow of the last
// cut. The hooks sit at file scope so the overlay describes get them
// too (their x/ctrl+e paths now cut to the clipboard as well).
let clipWrites: string[];
let clipRead: string | null;
let pendingRead: Promise<string | null> | null;

function installFakeClipboard(): void {
	setSystemClipboard({
		read: async () => pendingRead ?? clipRead,
		write: async (text) => {
			clipWrites.push(text);
		},
	});
}

beforeEach(() => {
	clipWrites = [];
	clipRead = null;
	pendingRead = null;
	installFakeClipboard();
});

afterEach(() => {
	setSystemClipboard(undefined);
});

/** Drain clipboard microtask chains without a text condition. */
async function flush(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

/** Drain the paste chain and demand the pasted text as the result. */
async function settlePaste(editor: ViEditor, want: string): Promise<void> {
	await flush();
	expect(editor.getText()).toBe(want);
}

/** Raw index of the fake-cursor marker in the first rendered line. */
function drawnCursorCol(editor: ViEditor, width = 60): number {
	const line = editor.render(width)[1] ?? "";
	const marker = line.indexOf("\x1b_pi:c\x07");
	expect(marker).toBeGreaterThanOrEqual(0);
	return marker - PREFIX_LEN;
}

describe("vi editor prompt overlay cursor", () => {
	it("inserts a newline on Shift+Enter without submitting", () => {
		for (const sequence of ["\x1b[13;2u", "\x1b[13;2~", "\x1b\r"]) {
			const editor = makeEditor();
			typeText(editor, "first");
			editor.handleInput(sequence);
			typeText(editor, "second");
			expect(editor.getText()).toBe("first\nsecond");
		}
	});

	const FAKE_CURSOR_START = "\x1b_pi:fc\x07";
	const FAKE_CURSOR_END = "\x1b_pi:/fc\x07";

	/** Text the fake cursor is drawn over (" " for an appended cursor). */
	function drawnCursorText(editor: ViEditor, width = 60): string {
		const line = editor.render(width)[1] ?? "";
		const start = line.indexOf(FAKE_CURSOR_START);
		const end = line.indexOf(FAKE_CURSOR_END);
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		return line.slice(start + FAKE_CURSOR_START.length, end);
	}

	it("wraps the prompt in bold inside the theme color", () => {
		const editor = makeEditor();
		editor.focused = true;
		const line = editor.render(60)[1] ?? "";
		expect(line.startsWith(PROMPT_PREFIX)).toBe(true);
	});

	it("draws the recall cursor 0 columns right of the logical cursor", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello world");
		editor.handleInput("\r");
		editor.addToHistory("hello world");
		editor.handleInput("\x1b"); // normal mode
		editor.handleInput("k"); // recall previous prompt
		expect(editor.getCursor()).toEqual({ line: 0, col: 0 });
		expect(drawnCursorCol(editor)).toBe(0);
	});

	it("keeps the drawn cursor on the logical column through motions", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello world");
		editor.handleInput("\r");
		editor.addToHistory("hello world");
		editor.handleInput("\x1b");
		editor.handleInput("k");
		for (const key of ["w", "l", "w", "b", "0", "l", "l"]) {
			editor.handleInput(key);
			expect(drawnCursorCol(editor)).toBe(editor.getCursor().col);
		}
	});

	it("makes $ rest the cursor on the last character (vim)", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hi");
		editor.handleInput("\x1b"); // normal mode
		editor.handleInput("$");
		expect(editor.getCursor()).toEqual({ line: 0, col: 1 });
		// the drawn cursor replaces the last character instead of
		// appending an end-column space cursor
		expect(drawnCursorText(editor)).toBe("i");
	});

	it("deletes the last char with x at the phantom end column", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hi");
		editor.handleInput("\x1b"); // normal mode
		editor.handleInput("\x05"); // ctrl+e: pi's line end (phantom column)
		expect(editor.getCursor()).toEqual({ line: 0, col: 2 });
		editor.handleInput("x");
		expect(editor.getText()).toBe("h");
		// the cursor rests on the last remaining character, as in vim
		expect(editor.getCursor()).toEqual({ line: 0, col: 0 });
	});

	it("deletes the char under the cursor with x mid-line", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello");
		editor.handleInput("\x1b"); // normal mode
		typeText(editor, "\x01"); // 0: line start
		expect(editor.getCursor()).toEqual({ line: 0, col: 0 });
		editor.handleInput("x");
		expect(editor.getText()).toBe("ello");
	});

	it("keeps the end-cursor look while insert-typing", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hi");
		expect(drawnCursorCol(editor)).toBe(2);
	});

	it("maps the drawn cursor correctly on a wrapped first line", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello ".repeat(14).trimEnd());
		editor.handleInput("\x1b"); // normal mode
		editor.handleInput("0"); // line start
		editor.handleInput("w"); // inside the first chunk
		const cursor = editor.getCursor();
		expect(cursor.col).toBeLessThan(50);
		expect(drawnCursorCol(editor)).toBe(cursor.col);
	});

	it("blanks the fullscreen scroll-to-end badge", () => {
		const editor = makeEditor() as unknown as {
			tui: { scrollToEndIndicator?: unknown };
		};
		expect(editor.tui.scrollToEndIndicator).toBeUndefined();
	});

	it("re-blanks the badge when a fresh renderer restores it", () => {
		const editor = makeEditor() as unknown as {
			tui: { scrollToEndIndicator?: unknown };
		};
		// simulate pi's runtime renderer replacement: the new TuiAltScreen
		// arrives with the default indicator again
		editor.tui.scrollToEndIndicator = () => " ↓ Jump to latest message ";
		typeText(editor, "hello world");
		editor.render(60);
		expect(editor.tui.scrollToEndIndicator).toBeUndefined();
	});

	it("still labels the editor border with the mode", () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello world");
		editor.handleInput("\x1b"); // normal mode
		const lines = editor.render(60);
		expect(lines[lines.length - 1].endsWith(" NORMAL ")).toBe(true);
	});
});

describe("vi editor scroll mode", () => {
	it("i exits straight into insert mode and types into the prompt", () => {
		const editor = makeEditor();
		editor.focused = true;
		editor.handleInput("\x02"); // ctrl+b: scroll mode
		let lines = editor.render(60);
		expect(lines[lines.length - 1].endsWith(" SCROLL ")).toBe(true);
		editor.handleInput("i");
		lines = editor.render(60);
		expect(lines[lines.length - 1].endsWith(" INSERT ")).toBe(true);
		typeText(editor, "hey");
		// the i keypress itself must not have landed in the buffer
		expect(editor.getText()).toBe("hey");
	});

	it("i re-follows the live transcript end like Escape", () => {
		const editor = makeEditor() as unknown as {
			tui: { scrollToBottom: () => void };
		};
		editor.focused = true;
		let bottoms = 0;
		editor.tui.scrollToBottom = () => bottoms++;
		editor.handleInput("\x02"); // scroll mode
		editor.handleInput("i");
		expect(bottoms).toBe(1);
	});

	it("i from a normal-mode scroll session still enters insert", () => {
		const editor = makeEditor();
		editor.focused = true;
		editor.handleInput("\x1b"); // normal mode
		editor.handleInput("\x02"); // scroll mode
		editor.handleInput("i");
		const lines = editor.render(60);
		expect(lines[lines.length - 1].endsWith(" INSERT ")).toBe(true);
		typeText(editor, "x");
		expect(editor.getText()).toBe("x");
	});
});

describe("vi editor p: puts the system clipboard", () => {
	it("puts a yanked line below the cursor (shadow fallback)", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "abc");
		editor.handleInput("\x1b"); // normal mode
		typeText(editor, "yy");
		editor.handleInput("p");
		await settlePaste(editor, "abc\nabc");
		expect(editor.getCursor()).toEqual({ line: 1, col: 0 });
	});

	it("puts a read-back clipboard equal to the yanked line", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "abc");
		editor.handleInput("\x1b");
		typeText(editor, "yy");
		clipRead = "abc";
		editor.handleInput("p");
		await settlePaste(editor, "abc\nabc");
		expect(editor.getCursor()).toEqual({ line: 1, col: 0 });
	});

	it("queues each p and applies them in order", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "abc");
		editor.handleInput("\x1b");
		typeText(editor, "yy");
		editor.handleInput("p");
		editor.handleInput("p");
		await settlePaste(editor, "abc\nabc\nabc");
		expect(editor.getCursor()).toEqual({ line: 2, col: 0 });
	});

	it("applies a paste once its read resolves, not on keypress", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "abc");
		editor.handleInput("\x1b");
		typeText(editor, "yy");
		let releaseRead: (value: string | null) => void = () => {};
		pendingRead = new Promise((resolve) => {
			releaseRead = resolve;
		});
		editor.handleInput("p");
		editor.handleInput("p");
		await flush();
		expect(editor.getText()).toBe("abc");
		releaseRead("abc");
		await settlePaste(editor, "abc\nabc\nabc");
	});

	it("moves a line with dd then p", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "cc");
		editor.handleInput("\x1b");
		editor.handleInput("O"); // open a line above, insert mode
		typeText(editor, "aa");
		editor.handleInput("\x1b");
		editor.handleInput("o"); // open a line below, insert mode
		typeText(editor, "bb");
		editor.handleInput("\x1b"); // buffer: aa | bb | cc, cursor on bb
		typeText(editor, "dd");
		expect(editor.getText()).toBe("aa\ncc");
		editor.handleInput("p");
		await settlePaste(editor, "aa\ncc\nbb");
		expect(editor.getCursor()).toEqual({ line: 2, col: 0 });
	});

	it("puts the most recent cut below (last cut wins)", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "cc");
		editor.handleInput("\x1b");
		editor.handleInput("O");
		typeText(editor, "aa");
		editor.handleInput("\x1b");
		editor.handleInput("o");
		typeText(editor, "bb");
		editor.handleInput("\x1b"); // aa | bb | cc, cursor on bb
		typeText(editor, "dd"); // cuts bb
		expect(editor.getText()).toBe("aa\ncc");
		typeText(editor, "dd"); // cuts cc — no accumulation, last wins
		expect(editor.getText()).toBe("aa");
		editor.handleInput("p");
		await settlePaste(editor, "aa\ncc");
		expect(editor.getCursor()).toEqual({ line: 1, col: 0 });
	});

	it("puts charwise content after the cursor character", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello");
		editor.handleInput("\x1b");
		typeText(editor, "ll");
		editor.handleInput("D"); // clipboard: "llo", buffer "he"
		editor.handleInput("p");
		await settlePaste(editor, "hello");
		expect(editor.getCursor()).toEqual({ line: 0, col: 4 });
	});

	it("takes a charwise paste at column 0 on an empty line", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello");
		editor.handleInput("\x1b");
		editor.handleInput("o");
		editor.handleInput("\x1b"); // second line, empty
		editor.handleInput("\x1b[A"); // up
		editor.handleInput("D"); // kills "hello", both lines empty
		editor.handleInput("\x1b[B"); // down to the empty line
		editor.handleInput("p");
		await settlePaste(editor, "\nhello");
		expect(editor.getCursor()).toEqual({ line: 1, col: 4 });
	});

	it("puts the cursor on the first non-blank of a pasted line", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "  x");
		editor.handleInput("\x1b");
		typeText(editor, "yy");
		editor.handleInput("p");
		await settlePaste(editor, "  x\n  x");
		expect(editor.getCursor()).toEqual({ line: 1, col: 2 });
	});

	it("rests on the last char when a pasted line is all blank", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "   ");
		editor.handleInput("\x1b");
		typeText(editor, "yy");
		editor.handleInput("p");
		await settlePaste(editor, "   \n   ");
		expect(editor.getCursor()).toEqual({ line: 1, col: 2 });
	});

	it("is a no-op with an empty clipboard and no shadow", async () => {
		const editor = makeEditor();
		editor.focused = true;
		editor.handleInput("\x1b");
		editor.handleInput("p");
		await settlePaste(editor, "");
		expect(editor.getCursor()).toEqual({ line: 0, col: 0 });
	});

	it("undoes the paste with ctrl+-", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "abc");
		editor.handleInput("\x1b");
		typeText(editor, "yy");
		editor.handleInput("p");
		await settlePaste(editor, "abc\nabc");
		editor.handleInput("\x1f"); // ctrl+-
		expect(editor.getText()).toBe("abc");
	});

	it("records each cut on the system clipboard", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello");
		editor.handleInput("\x1b");
		typeText(editor, "yy");
		editor.handleInput("x");
		await flush();
		expect(clipWrites).toEqual(["hello", "o"]);
	});

	it("pastes what x cut, after the cursor", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello");
		editor.handleInput("\x1b");
		editor.handleInput("x");
		editor.handleInput("p");
		await settlePaste(editor, "hello");
		expect(editor.getCursor()).toEqual({ line: 0, col: 4 });
	});

	it("pastes what pi's ctrl+u cut to the clipboard", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "hello");
		editor.handleInput("\x1b");
		await flush();
		editor.handleInput("\x15"); // ctrl+u: cut to line start
		expect(editor.getText()).toBe("o");
		editor.handleInput("p");
		await settlePaste(editor, "ohell");
		expect(editor.getCursor()).toEqual({ line: 0, col: 4 });
	});

	it("pastes external clipboard content charwise after the cursor", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "abc");
		editor.handleInput("\x1b");
		editor.handleInput("0");
		clipRead = "xyz";
		editor.handleInput("p");
		await settlePaste(editor, "axyzbc");
		expect(editor.getCursor()).toEqual({ line: 0, col: 4 });
	});

	it("splits multi-line external content inline, cursor at rest", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "ab");
		editor.handleInput("\x1b");
		editor.handleInput("0");
		clipRead = "hi\n";
		editor.handleInput("p");
		await settlePaste(editor, "ahi\nb");
		expect(editor.getCursor()).toEqual({ line: 1, col: 0 });
	});

	it("ctrl+y pastes the clipboard at the cursor (normal mode)", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "ab");
		editor.handleInput("\x1b");
		editor.handleInput("0");
		clipRead = "xyz";
		editor.handleInput("\x19"); // ctrl+y
		await settlePaste(editor, "xyzab");
		expect(editor.getCursor()).toEqual({ line: 0, col: 3 });
	});

	it("ctrl+y pastes the clipboard at the caret (insert mode)", async () => {
		const editor = makeEditor();
		editor.focused = true;
		typeText(editor, "ab");
		clipRead = "xyz";
		editor.handleInput("\x19"); // ctrl+y
		await settlePaste(editor, "abxyz");
		expect(editor.getCursor()).toEqual({ line: 0, col: 5 });
	});
});

describe("vi editor mode events", () => {
	function makeModeTrackingEditor(): {
		editor: ViEditor;
		modes: ViEditorMode[];
	} {
		const modes: ViEditorMode[] = [];
		const editor = new ViEditor(
			{
				terminal: { rows: 40 },
				requestRender: () => {},
				scrollBy: () => {},
				scrollToTop: () => {},
				scrollToBottom: () => {},
				scrollToEndIndicator: () => " x ",
			},
			THEME,
			{ matches: () => false },
			undefined,
			THEME,
			(mode) => modes.push(mode),
		);
		editor.focused = true;
		return { editor, modes };
	}

	it("announces the initial insert mode on construction", () => {
		const { modes } = makeModeTrackingEditor();
		expect(modes).toEqual(["insert"]);
	});

	it("announces insert to normal on escape and back on i", () => {
		const { editor, modes } = makeModeTrackingEditor();
		editor.handleInput("\x1b");
		editor.handleInput("i");
		expect(modes).toEqual(["insert", "normal", "insert"]);
	});

	it("announces a into insert mode from normal", () => {
		const { editor, modes } = makeModeTrackingEditor();
		editor.handleInput("\x1b");
		modes.length = 0;
		editor.handleInput("a");
		expect(modes).toEqual(["insert"]);
	});

	it("announces A into insert mode from normal", () => {
		const { editor, modes } = makeModeTrackingEditor();
		editor.handleInput("\x1b");
		modes.length = 0;
		editor.handleInput("A");
		expect(modes).toEqual(["insert"]);
	});

	it("announces insert mode on o (open line)", () => {
		const { editor, modes } = makeModeTrackingEditor();
		editor.handleInput("\x1b");
		editor.handleInput("o");
		expect(modes[modes.length - 1]).toBe("insert");
	});

	it("announces scroll on ctrl+b and restores the mode on escape", () => {
		const { editor, modes } = makeModeTrackingEditor();
		editor.handleInput("\x1b"); // normal
		modes.length = 0;
		editor.handleInput("\x02"); // ctrl+b: scroll mode
		expect(modes).toEqual(["scroll"]);
		editor.handleInput("\x1b"); // leave scroll mode
		expect(modes).toEqual(["scroll", "normal"]);
	});

	it("announces insert when i exits scroll mode", () => {
		const { editor, modes } = makeModeTrackingEditor();
		editor.handleInput("\x1b"); // normal
		editor.handleInput("\x02"); // scroll
		modes.length = 0;
		editor.handleInput("i");
		expect(modes).toEqual(["insert"]);
	});
});

describe("plan editor mode events", () => {
	it("extends ViEditor and announces its initial insert mode", () => {
		const modes: ViEditorMode[] = [];
		new PlanEditor(
			{
				terminal: { rows: 40 },
				requestRender: () => {},
				scrollBy: () => {},
				scrollToTop: () => {},
				scrollToBottom: () => {},
				scrollToEndIndicator: () => " x ",
			},
			THEME,
			{ matches: () => false },
			THEME,
			(mode) => modes.push(mode),
		);
		expect(modes).toEqual(["insert"]);
	});
});
