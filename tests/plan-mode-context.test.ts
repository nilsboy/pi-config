import { describe, expect, it } from "vitest";

import {
	isPlanContextMessage,
	PLAN_MODE_MARKER,
} from "../pi/extensions/lib/plan-mode-context.ts";

const CONTEXT_TYPE = "plan-mode-context";

describe("isPlanContextMessage", () => {
	it("matches the plan-mode custom type", () => {
		const message = { customType: CONTEXT_TYPE, content: "anything" };
		expect(isPlanContextMessage(message, CONTEXT_TYPE)).toBe(true);
	});

	it("matches the marker prefix in string content", () => {
		const message = {
			customType: "other-type",
			content: `${PLAN_MODE_MARKER}\nYou are in plan mode`,
		};
		expect(isPlanContextMessage(message, CONTEXT_TYPE)).toBe(true);
		expect(
			isPlanContextMessage({ content: PLAN_MODE_MARKER }, CONTEXT_TYPE),
		).toBe(true);
	});

	it("matches the marker prefix in block-array content", () => {
		const message = {
			customType: "other-type",
			content: [
				{ type: "text", text: `${PLAN_MODE_MARKER}\nYou are in plan` },
				{ type: "text", text: "mode" },
			],
		};
		expect(isPlanContextMessage(message, CONTEXT_TYPE)).toBe(true);
	});

	it("does not match normal messages", () => {
		const cases: unknown[] = [
			{ customType: "other-type", content: "a normal user message" },
			{
				customType: undefined,
				content: [{ type: "text", text: `see ${PLAN_MODE_MARKER} later` }],
			},
			{ customType: "other-type", content: PLAN_MODE_MARKER.slice(1) },
			{ customType: "other-type", content: "" },
			{ customType: "other-type", content: 42 },
			{ customType: "other-type" },
			{},
		];
		for (const message of cases) {
			expect(
				isPlanContextMessage(message, CONTEXT_TYPE),
				JSON.stringify(message),
			).toBe(false);
		}
	});
});
