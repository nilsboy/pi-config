import { describe, expect, it, vi } from "vitest";
import skillNoticeExtension from "../pi/extensions/skill-notice.ts";

describe("skill notice extension", () => {
	it("lists available skills and their paths at session start", () => {
		const handlers = new Map<string, (event: any, ctx: any) => void>();
		const notify = vi.fn();
		const pi = {
			on: vi.fn((name: string, handler: (event: any, ctx: any) => void) => {
				handlers.set(name, handler);
			}),
		};
		skillNoticeExtension(pi as never);
		handlers.get("session_start")!({}, {
			hasUI: true,
			getSystemPrompt: () =>
				'<available_skills>\n<skill><name>review</name>' +
					"<location>/project/.agents/skills/review/SKILL.md</location></skill>" +
				"</available_skills>",
			ui: { notify },
		});
		expect(notify).toHaveBeenCalledWith(
			"Available Skills:\n- review from /project/.agents/skills/review/SKILL.md",
			"info",
		);
	});

	it("notifies in red at skill start and completion only", () => {
		const handlers = new Map<string, (event: any, ctx: any) => void>();
		const notify = vi.fn();
		const pi = {
			on: vi.fn((name: string, handler: (event: any, ctx: any) => void) => {
				handlers.set(name, handler);
			}),
		};
		skillNoticeExtension(pi as never);
		const ctx = { ui: { notify } };
		const start = handlers.get("tool_execution_start")!;
		const end = handlers.get("tool_execution_end")!;

		start({ toolName: "bash", toolCallId: "other" }, ctx);
		start({
			toolName: "skill",
			toolCallId: "skill-1",
			args: { name: "review", path: ".pi/skills/review/SKILL.md" },
		}, ctx);
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenLastCalledWith(
			"Loading Skill: review from .pi/skills/review/SKILL.md.",
			"error",
		);

		end({ toolCallId: "other" }, ctx);
		expect(notify).toHaveBeenCalledTimes(1);
		end({ toolCallId: "skill-1" }, ctx);
		expect(notify).toHaveBeenLastCalledWith(
			"Using Skill  : review from .pi/skills/review/SKILL.md.",
			"error",
		);
	});
});
