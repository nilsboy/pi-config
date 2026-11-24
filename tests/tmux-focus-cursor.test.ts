import { describe, expect, it } from "vitest";

import {
	EMPTY_FOCUS_SCAN_STATE,
	type FocusScanState,
	scanFocusTransitions,
} from "../pi/extensions/lib/tmux-focus-cursor.ts";

function scanChunks(chunks: string[]): string[][] {
	let state: FocusScanState = EMPTY_FOCUS_SCAN_STATE;
	const scanned: string[][] = [];
	for (const chunk of chunks) {
		const result = scanFocusTransitions(chunk, state);
		scanned.push(result.events);
		state = { tail: result.tail, inPaste: result.inPaste };
	}
	return scanned;
}

describe("scanFocusTransitions", () => {
	it("finds both transitions in one chunk, in order", () => {
		expect(scanFocusTransitions("a\x1b[O b\x1b[I")).toEqual({
			events: ["lost", "gained"],
			tail: "",
			inPaste: false,
		});
	});

	it("reports nothing for ordinary key input", () => {
		expect(scanFocusTransitions("hello world \x1b[A\x1b[B")).toEqual({
			events: [],
			tail: "",
			inPaste: false,
		});
	});

	it("carries a split sequence across chunks", () => {
		expect(scanChunks(["foo\x1b[", "O rest", "\x1b", "[", "I"])).toEqual([
			[],
			["lost"],
			[],
			[],
			["gained"],
		]);
	});

	it("suppresses focus bytes inside bracketed paste", () => {
		const result = scanFocusTransitions("\x1b[200~\x1b[O\x1b[201~");
		expect(result.events).toEqual([]);
		expect(result.inPaste).toBe(false);
	});

	it("keeps ignoring input until bracketed paste ends", () => {
		expect(
			scanChunks([
				"\x1b[200~",
				"pasted \x1b[O text",
				"\x1b[201~\x1b[O",
			]),
		).toEqual([[], [], ["lost"]]);
	});

	it("survives a paste start marker split across chunks", () => {
		expect(
			scanChunks(["text\x1b[20", "0~\x1b[O\x1b[201~", "\x1b[I"]),
		).toEqual([[], [], ["gained"]]);
	});

	it("survives a paste end marker split across chunks", () => {
		expect(
			scanChunks(["\x1b[200~", "data \x1b[2", "01~\x1b[O"]),
		).toEqual([[], [], ["lost"]]);
	});

	it("never lets a lone ESC prefix leak a later transition", () => {
		expect(scanChunks(["typing \x1b", "[2 more text", "more \x1b[O"]))
			.toEqual([[], [], ["lost"]]);
	});
});
