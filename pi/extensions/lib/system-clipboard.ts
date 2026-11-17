/**
 * system-clipboard.ts — system clipboard as the single cut/paste
 * register for the vi editor.
 *
 * - diffRemoved(before, after): the text a delete operation removed,
 *   derived from the buffer text before and after the operation
 * - buildReadCommands(platform, env): candidate read commands
 *   (Wayland, X11, Termux), mirroring pi's own readClipboardText
 * - createSystemReader(deps): tries the candidates, then an injected
 *   native reader; resolves null when nothing works
 * - spawnRead: real command runner (spawn with a kill timeout)
 * - createClipboardBridge(io): serializes writes and awaits them
 *   before reads, so a read never sees an older clipboard than a
 *   queued cut
 */

import { spawn } from "node:child_process";

export interface ClipboardCommand {
	command: string;
	args: string[];
}

/** Text a delete removed ("" when the operation added or moved text). */
export function diffRemoved(before: string, after: string): string {
	let start = 0;
	const maxStart = Math.min(before.length, after.length);
	while (start < maxStart && before[start] === after[start]) start++;
	let end = 0;
	while (
		end < before.length - start &&
		end < after.length - start &&
		before[before.length - 1 - end] === after[after.length - 1 - end]
	) {
		end++;
	}
	return before.slice(start, before.length - end);
}

export function buildReadCommands(
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
): ClipboardCommand[] {
	if (platform !== "linux") return [];
	const commands: ClipboardCommand[] = [];
	if (env.TERMUX_VERSION) {
		commands.push({ command: "termux-clipboard-get", args: [] });
	}
	if (env.WAYLAND_DISPLAY) {
		commands.push({
			command: "wl-paste",
			args: ["--no-newline", "--type", "text"],
		});
	}
	if (env.DISPLAY) {
		commands.push({ command: "xclip", args: ["-selection", "clipboard", "-out"] });
		commands.push({ command: "xsel", args: ["--clipboard", "--output"] });
	}
	return commands;
}

/** null = the command failed or timed out; "" = empty clipboard. */
export function spawnRead(
	command: string,
	args: string[],
	timeoutMs: number,
): Promise<string | null> {
	return new Promise((resolve) => {
		const child = spawn(command, args, {
			stdio: ["ignore", "pipe", "ignore"],
			cwd: "/",
			detached: process.platform !== "win32",
			windowsHide: true,
		});
		const chunks: Buffer[] = [];
		let settled = false;
		const finish = (result: string | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			child.stdout?.destroy();
			finish(null);
		}, timeoutMs);
		child.on("error", () => finish(null));
		child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.on("close", (code) => {
			finish(code === 0 ? Buffer.concat(chunks).toString("utf8") : null);
		});
	});
}

export interface SystemReaderDeps {
	platform: NodeJS.Platform;
	env: NodeJS.ProcessEnv;
	exec: (command: string, args: string[], timeoutMs: number) => Promise<string | null>;
	nativeText?: () => Promise<string | null | undefined> | string | null | undefined;
	timeoutMs?: number;
}

/**
 * Returns the current system clipboard text, or null when no source
 * answers (an empty clipboard reads as "" so callers can tell the two
 * apart).
 */
export function createSystemReader(
	deps: SystemReaderDeps,
): () => Promise<string | null> {
	const commands = buildReadCommands(deps.platform, deps.env);
	return async () => {
		for (const { command, args } of commands) {
			const out = await deps
				.exec(command, args, deps.timeoutMs ?? 2000)
				.catch(() => null);
			if (out !== null) return out;
		}
		if (deps.nativeText) {
			return (await deps.nativeText()) ?? null;
		}
		return null;
	};
}

export interface ClipboardIo {
	read(): Promise<string | null>;
	write(text: string): Promise<void>;
}

export interface ClipboardBridge {
	read(): Promise<string | null>;
	write(text: string): void;
}

/**
 * fire-and-forget clipboard access for an editor's synchronous input
 * handling: writes queue so rapid cuts keep their order, and reads
 * wait for the queue so a paste never sees an older clipboard than a
 * queued write. A failing system clipboard never rejects — reads
 * resolve null and writes are swallowed (the editor's shadow keeps
 * pasting working).
 */
export function createClipboardBridge(io: ClipboardIo): ClipboardBridge {
	let chain: Promise<unknown> = Promise.resolve();
	const run = <T>(
		action: () => Promise<T>,
		fallback: T,
	): Promise<T> => (chain = chain.then(action).catch(() => fallback));
	return {
		read: () => run(() => io.read(), null),
		write: (text) => void run(() => io.write(text), undefined),
	};
}
