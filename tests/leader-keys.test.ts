import { describe, expect, it } from "vitest";

import {
	LEADER,
	resolveLeaderChunk,
	resolveLeaderTimeout,
} from "../pi/extensions/lib/leader-keys.ts";

describe("resolveLeaderTimeout", () => {
	it("uses the default when unset or unparsable", () => {
		expect(resolveLeaderTimeout(undefined)).toBe(300);
		expect(resolveLeaderTimeout("")).toBe(300);
		expect(resolveLeaderTimeout("soon")).toBe(300);
	});

	it("clamps parseable values into the safe range", () => {
		expect(resolveLeaderTimeout("500")).toBe(500);
		expect(resolveLeaderTimeout("10")).toBe(50);
		expect(resolveLeaderTimeout("9999")).toBe(2000);
	});
});

describe("resolveLeaderChunk", () => {
	const AT = { at: "toggle" as const };
	const ALL = {
		at: "toggle",
		ao: "off",
		am: "medium",
		aM: "max",
	} as const;

	it("holds a matching prefix one character at a time", () => {
		expect(resolveLeaderChunk(LEADER, "a")).toEqual({
			kind: "hold",
			buffer: " a",
		});
	});

	it("fires when the sequence completes exactly", () => {
		expect(resolveLeaderChunk(LEADER, "at")).toEqual({
			kind: "fire",
			sequence: "at",
			action: "toggle",
			rest: "",
		});
	});

	it("fires the longest matching sequence", () => {
		const sequences = { a: "off", at: "toggle" } as const;
		expect(resolveLeaderChunk(LEADER, "a", sequences)).toEqual({
			kind: "hold",
			buffer: " a",
		});
		expect(resolveLeaderChunk(" a", "t", sequences)).toEqual({
			kind: "fire",
			sequence: "at",
			action: "toggle",
			rest: "",
		});
	});

	it("waits while a longer sequence could still follow", () => {
		const sequences = { al: "low", alt: "toggle" } as const;
		expect(resolveLeaderChunk(" a", "l", sequences)).toEqual({
			kind: "hold",
			buffer: " al",
		});
		expect(resolveLeaderChunk(" al", "t", sequences)).toEqual({
			kind: "fire",
			sequence: "alt",
			action: "toggle",
			rest: "",
		});
	});

	it("hands characters after the fired sequence back as rest", () => {
		expect(resolveLeaderChunk(" a", "tx")).toEqual({
			kind: "fire",
			sequence: "at",
			action: "toggle",
			rest: "x",
		});
	});

	it("replays the held buffer with a plain mismatch in order", () => {
		expect(resolveLeaderChunk(" a", "b")).toEqual({
			kind: "replay",
			data: " ab",
		});
	});

	it("replays coalesced keystrokes when they break mid-chunk", () => {
		expect(resolveLeaderChunk(LEADER, "ab")).toEqual({
			kind: "replay",
			data: " ab",
		});
		expect(resolveLeaderChunk(" a", "tbz")).toEqual({
			kind: "fire",
			sequence: "at",
			action: "toggle",
			rest: "bz",
		});
	});

	it("discards the buffer on control and escape input", () => {
		expect(resolveLeaderChunk(" a", "\x1b[Z")).toEqual({
			kind: "discard",
			passthrough: "\x1b[Z",
		});
		expect(resolveLeaderChunk(" at", "\x03")).toEqual({
			kind: "discard",
			passthrough: "\x03",
		});
		expect(resolveLeaderChunk(" a", "\x7f")).toEqual({
			kind: "discard",
			passthrough: "\x7f",
		});
	});

	it("distinguishes letter case in the mapping table", () => {
		expect(resolveLeaderChunk(" a", "M", ALL)).toEqual({
			kind: "fire",
			sequence: "aM",
			action: "max",
			rest: "",
		});
		expect(resolveLeaderChunk(" a", "m", ALL)).toEqual({
			kind: "fire",
			sequence: "am",
			action: "medium",
			rest: "",
		});
	});

	it("fires the plan-mode sequence without trailing rest", () => {
		expect(resolveLeaderChunk(" a", "p", { ...ALL, ap: "plan" })).toEqual({
			kind: "fire",
			sequence: "ap",
			action: "plan",
			rest: "",
		});
	});

	it("treats the leader space as literal in typed sequences", () => {
		expect(resolveLeaderChunk(" a", " ")).toEqual({
			kind: "replay",
			data: " a ",
		});
	});
});
