import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { defineConfig } from "vitest/config";

/**
 * The TUI tests import vi-editor.ts, which imports the installed pi
 * packages. pi loads its extensions through its own module graph, so
 * the packages are not repository dependencies — resolve them the way
 * pi runs. pi-coding-agent resolves to its real root entry (like pi's
 * own jiti alias does) so the extension gets the actual export
 * surface, CustomEditor included, instead of a single module. pi-tui
 * resolves to its index. A local install wins, then pi's managed
 * install (~/.pi/agent/install/releases/<current-version>/node_modules/
 * ... as set up by `pi update`), then the executable's global lib tree
 * (~/.nvm/versions/node/vX.Y.Z/lib/node_modules/...), or
 * PI_PACKAGE_ROOT may point at the package directly.
 */
function resolveManagedInstall(): string | undefined {
	const agentDir =
		process.env.PI_AGENT_DIR ?? path.join(homedir(), ".pi", "agent");
	const versionFile = path.join(agentDir, "install", "current-version");
	if (!existsSync(versionFile)) {
		return undefined;
	}
	const version = readFileSync(versionFile, "utf8").trim();
	if (!version) {
		return undefined;
	}
	const managed = path.join(
		agentDir,
		"install",
		"releases",
		version,
		"node_modules",
		"@earendil-works",
		"pi-coding-agent",
	);
	return existsSync(managed) ? managed : undefined;
}

function resolvePiPackageRoot(): string {
	const override = process.env.PI_PACKAGE_ROOT;
	if (override) {
		return override;
	}
	const local = createRequire(path.join(process.cwd(), "package.json"));
	try {
		return path.dirname(
			local.resolve("@earendil-works/pi-coding-agent/package.json"),
		);
	} catch {
		// no local install, fall through to the managed install
	}
	const managed = resolveManagedInstall();
	if (managed) {
		return managed;
	}
	const fromExecutable = path.join(
		process.execPath,
		"../../lib/node_modules/@earendil-works/pi-coding-agent",
	);
	if (existsSync(fromExecutable)) {
		return fromExecutable;
	}
	throw new Error(
		"Cannot locate @earendil-works/pi-coding-agent for the vi-editor " +
			"TUI tests; set PI_PACKAGE_ROOT to the installed package",
	);
}

const piPackageRoot = resolvePiPackageRoot();
const piTuiRoot = path.dirname(
	createRequire(path.join(piPackageRoot, "package.json")).resolve(
		"@earendil-works/pi-tui/package.json",
	),
);

export default defineConfig({
	resolve: {
		alias: [
			{
				find: /^@earendil-works\/pi-coding-agent$/,
				replacement: path.join(piPackageRoot, "dist/index.js"),
			},
			{
				find: /^@earendil-works\/pi-tui$/,
				replacement: path.join(piTuiRoot, "dist/index.js"),
			},
		],
	},
});
