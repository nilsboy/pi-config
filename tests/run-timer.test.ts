import { describe, expect, it } from "vitest";

import {
	RunningCommandTimer,
	formatElapsed,
} from "../pi/extensions/lib/run-timer.ts";

function makeInvalidate(): { count: () => number; call: () => void } {
	let count = 0;
	return {
		count: () => count,
		call: () => {
			count += 1;
		},
	};
}

function renderInvalidate(
	timer: RunningCommandTimer,
	toolCallId: string,
	now = 45_000,
) {
	const capture = makeInvalidate();
	const suffix = timer.render(toolCallId, {
		expanded: true,
		now,
		invalidate: capture.call,
	});
	return { capture, suffix };
}

describe("formatElapsed", () => {
	it("formats sub-second, seconds, minutes and hours", () => {
		expect(formatElapsed(0)).toBe("<1s");
		expect(formatElapsed(999)).toBe("<1s");
		expect(formatElapsed(1_000)).toBe("1s");
		expect(formatElapsed(59_999)).toBe("59s");
		expect(formatElapsed(60_000)).toBe("1m00s");
		expect(formatElapsed(243_000)).toBe("4m03s");
		expect(formatElapsed(3_600_000)).toBe("1h00m00s");
		expect(formatElapsed(3_723_000)).toBe("1h02m03s");
	});

	it("never goes negative on a skewed caller clock", () => {
		expect(formatElapsed(-5_000)).toBe("<1s");
	});
});

describe("RunningCommandTimer", () => {
	it("renders a live suffix only for the running row while expanded", () => {
		const timer = new RunningCommandTimer();
		timer.start("t1", 0);
		const { capture, suffix } = renderInvalidate(timer, "t1");
		expect(suffix).toBe(" · 45s");
		expect(capture.count()).toBe(0);
	});

	it("renders nothing for foreign rows", () => {
		const timer = new RunningCommandTimer();
		timer.start("t1", 0);
		const { suffix } = renderInvalidate(timer, "unrelated");
		expect(suffix).toBe("");
	});

	it("renders nothing for collapsed rows and drops the capture", () => {
		const timer = new RunningCommandTimer();
		timer.start("t1", 0);
		const { capture, suffix } = renderInvalidate(timer, "t1");
		expect(suffix).toBe(" · 45s");
		expect(
			timer.render("t1", {
				expanded: false,
				now: 46_000,
				invalidate: capture.call,
			}),
		).toBe("");
		timer.tick();
		expect(capture.count()).toBe(0);
	});

	it("ticks only the captured row", () => {
		const timer = new RunningCommandTimer();
		timer.start("t1", 0);
		const capture = makeInvalidate();
		timer.render("t1", {
			expanded: true,
			now: 0,
			invalidate: capture.call,
		});
		const foreign = makeInvalidate();
		timer.render("unrelated", {
			expanded: true,
			now: 0,
			invalidate: foreign.call,
		});
		timer.tick();
		expect(capture.count()).toBe(1);
		expect(foreign.count()).toBe(0);
	});

	it("repaints the row plain when the result arrives", () => {
		const timer = new RunningCommandTimer();
		timer.start("t1", 0);
		const capture = makeInvalidate();
		timer.render("t1", {
			expanded: true,
			now: 0,
			invalidate: capture.call,
		});
		const invalidate = timer.finish("t1");
		expect(invalidate).toBe(capture.call);
		invalidate?.();
		expect(capture.count()).toBe(1);
		expect(timer.idle()).toBe(true);
		expect(
			timer.render("t1", {
				expanded: true,
				now: 5_000,
				invalidate: capture.call,
			}),
		).toBe("");
	});

	it("ignores results for non-active commands", () => {
		const timer = new RunningCommandTimer();
		timer.start("t1", 0);
		expect(timer.finish("other")).toBeUndefined();
		expect(timer.idle()).toBe(false);
	});

	it("replaces a running command with a newer call", () => {
		const timer = new RunningCommandTimer();
		timer.start("t1", 0);
		timer.start("t2", 5_000);
		expect(
			timer.render("t1", {
				expanded: true,
				now: 6_000,
				invalidate: () => {},
			}),
		).toBe("");
		const { suffix } = renderInvalidate(timer, "t2", 10_000);
		expect(suffix).toBe(" · 5s");
		expect(timer.finish("t1")).toBeUndefined();
		expect(timer.finish("t2")).toBeTypeOf("function");
		expect(timer.idle()).toBe(true);
	});

	it("resets fully and reports idle only with no active command", () => {
		const timer = new RunningCommandTimer();
		expect(timer.idle()).toBe(true);
		timer.start("t1", 0);
		expect(timer.idle()).toBe(false);
		timer.reset();
		expect(timer.idle()).toBe(true);
		expect(
			timer.render("t1", {
				expanded: true,
				now: 1_000,
				invalidate: () => {},
			}),
		).toBe("");
	});
});
