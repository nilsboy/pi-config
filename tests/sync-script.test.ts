import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, cpSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const repoRoot = process.cwd();
const syncScript = path.join(repoRoot, "scripts", "sync.sh");
const tmpBase = path.join(repoRoot, "tmp");

const TARGET_FILES = [
	"settings.json",
	"models.json",
	"keybindings.json",
	"extensions/plan-mode.ts",
	"extensions/quiet-tools.ts",
	"extensions/tmux-focus-cursor.ts",
	"extensions/vi-editor.ts",
	"extensions/done-sound.ts",
	"extensions/leader-keys.ts",
	"extensions/lib/leader-keys.ts",
	"extensions/lib/plan-mode-security.ts",
	"extensions/lib/plan-mode-context.ts",
	"extensions/lib/done-sound.ts",
	"extensions/lib/system-clipboard.ts",
	"extensions/lib/tmux-focus-cursor.ts",
	"extensions/lib/run-timer.ts",
	"extensions/sounds/ui-hover-glass-ping.mp3",
	"npm/package.json",
	"npm/package-lock.json",
	"bin/fd",
];

function runSync(
	args: string[],
	script: string = syncScript,
): { status: number; output: string } {
	try {
		const output = execFileSync("bash", [script, ...args], {
			cwd: repoRoot,
			encoding: "utf-8",
		});
		return { status: 0, output };
	} catch (error) {
		const failure = error as {
			status?: number;
			stdout?: string;
			stderr?: string;
		};
		return {
			status: failure.status ?? 1,
			output: `${failure.stdout ?? ""}${failure.stderr ?? ""}`,
		};
	}
}

beforeEach(() => {
	mkdirSync(tmpBase, { recursive: true });
});

afterAll(() => {
	rmSync(path.join(tmpBase, "sync-repo"), { recursive: true, force: true });
});

describe("scripts/sync.sh", () => {
	it("dry-runs by default and changes nothing", () => {
		const target = path.join(tmpBase, "sync-dry");
		rmSync(target, { recursive: true, force: true });
		const result = runSync(["-t", target]);
		expect(result.status).toBe(0);
		expect(result.output).toContain(
			"dry run - no files will be copied, add --apply to copy",
		);
		expect(
			result.output.split("would copy:").length - 1,
			"one would-copy line per tracked file",
		).toBe(TARGET_FILES.length);
		expect(result.output).toContain(
			"dry run finished, nothing was changed",
		);
		expect(existsSync(target)).toBe(false);
	});

	it("applies the full mirror tree into a target directory", () => {
		const target = path.join(tmpBase, "sync-apply");
		rmSync(target, { recursive: true, force: true });
		const result = runSync(["--apply", "-t", target]);
		expect(result.status).toBe(0);
		for (const relativePath of TARGET_FILES) {
			expect(
				existsSync(path.join(target, relativePath)),
				relativePath,
			).toBe(true);
		}
		rmSync(target, { recursive: true, force: true });
	});

	it("refuses unsafe targets and missing sources", () => {
		const refusedHome = runSync(["--apply", "-t", process.env.HOME ?? ""]);
		expect(refusedHome.status).not.toBe(0);
		expect(refusedHome.output).toContain("refusing unsafe target");

		const refusedRoot = runSync(["--apply", "-t", "/"]);
		expect(refusedRoot.status).not.toBe(0);
		expect(refusedRoot.output).toContain("refusing unsafe target");

		const tempRepo = path.join(tmpBase, "sync-repo");
		mkdirSync(tempRepo, { recursive: true });
		cpSync(path.join(repoRoot, "scripts"), path.join(tempRepo, "scripts"), {
			recursive: true,
		});
		cpSync(path.join(repoRoot, "pi"), path.join(tempRepo, "pi"), {
			recursive: true,
		});
		rmSync(path.join(tempRepo, "pi", "npm", "package.json"));
		const testTarget = path.join(tmpBase, "sync-missing-target");
		const missing = runSync(
			["--apply", "-t", testTarget],
			path.join(tempRepo, "scripts", "sync.sh"),
		);
		expect(missing.status).not.toBe(0);
		expect(missing.output).toContain(
			"missing source file in repository: npm/package.json",
		);
		expect(missing.output).toContain("aborting");
	});
});
