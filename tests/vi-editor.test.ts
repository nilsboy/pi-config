import { describe, expect, it } from "vitest";

import { ViEditor } from "../pi/extensions/vi-editor.ts";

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

/** Raw index of the fake-cursor marker in the first rendered line. */
function drawnCursorCol(editor: ViEditor, width = 60): number {
	const line = editor.render(width)[1] ?? "";
	const marker = line.indexOf("\x1b_pi:c\x07");
	expect(marker).toBeGreaterThanOrEqual(0);
	return marker - PREFIX_LEN;
}

describe("vi editor prompt overlay cursor", () => {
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
