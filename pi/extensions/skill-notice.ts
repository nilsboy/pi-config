import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type SkillDetails = { name: string; path: string };

function getSkillDetails(args: unknown): SkillDetails {
	const input = (args ?? {}) as Record<string, unknown>;
	const skill = input.skill;
	const name =
		input.name ??
		input.skillName ??
		input.skill_name ??
		(typeof skill === "string" && !skill.includes("/") ? skill : undefined);
	const path =
		input.path ??
		input.skillPath ??
		input.skill_path ??
		(typeof skill === "string" && skill.includes("/") ? skill : undefined);
	return {
		name: typeof name === "string" ? name : "unknown",
		path: typeof path === "string" ? path : "unknown",
	};
}

function decodeXml(value: string): string {
	return value.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => {
		const entities: Record<string, string> = {
			"&amp;": "&",
			"&lt;": "<",
			"&gt;": ">",
			"&quot;": '"',
			"&apos;": "'",
		};
		return entities[entity] ?? entity;
	});
}

function parseAvailableSkills(systemPrompt: string): SkillDetails[] {
	const section = systemPrompt.match(/<available_skills>([\s\S]*?)<\/available_skills>/)?.[1];
	if (!section) return [];
	const skills: SkillDetails[] = [];
	for (const match of section.matchAll(/<skill>([\s\S]*?)<\/skill>/g)) {
		const name = match[1].match(/<name>([\s\S]*?)<\/name>/)?.[1];
		const path = match[1].match(/<location>([\s\S]*?)<\/location>/)?.[1];
		if (name && path) {
			skills.push({ name: decodeXml(name.trim()), path: decodeXml(path.trim()) });
		}
	}
	return skills;
}

export default function skillNoticeExtension(pi: ExtensionAPI): void {
	const skillCalls = new Map<string, SkillDetails>();

	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		const skills = parseAvailableSkills(ctx.getSystemPrompt());
		if (skills.length === 0) return;
		const listing = skills
			.map((skill) => `- ${skill.name} from ${skill.path}`)
			.join("\n");
		ctx.ui.notify(`Available Skills:\n${listing}`, "info");
	});

	pi.on("tool_execution_start", (event, ctx) => {
		if (event.toolName !== "skill") {
			return;
		}
		const details = getSkillDetails(event.args);
		skillCalls.set(event.toolCallId, details);
		ctx.ui.notify(
			`Loading Skill: ${details.name} from ${details.path}.`,
			"error",
		);
	});

	pi.on("tool_execution_end", (event, ctx) => {
		const details = skillCalls.get(event.toolCallId);
		if (!details) {
			return;
		}
		skillCalls.delete(event.toolCallId);
		ctx.ui.notify(
			`Using Skill  : ${details.name} from ${details.path}.`,
			"error",
		);
	});
}
