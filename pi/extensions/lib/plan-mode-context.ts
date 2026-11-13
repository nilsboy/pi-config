// Strip the injected plan-mode instruction once plan mode is off.
// Match by customType first, but content copies can lose their type in
// some restore or reshaping paths — so also match the exact marker
// text, which plan-mode owns and a user would not type.

export const PLAN_MODE_MARKER = "[PLAN MODE ACTIVE]";

function contentText(message: unknown): string {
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
}

export function isPlanContextMessage(
	message: unknown,
	contextType: string,
): boolean {
	const typed = message as { customType?: string };
	if (typed.customType === contextType) {
		return true;
	}
	return contentText(message).startsWith(PLAN_MODE_MARKER);
}
