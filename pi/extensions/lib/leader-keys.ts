// Pure leader-sequence state machine for a <space> leader key. The
// extension in ../leader-keys.ts feeds terminal chunks and completed
// buffer states through resolveLeaderChunk() and maps the resulting
// actions to pi calls.

export type LeaderAction =
	| "toggle"
	| "off"
	| "minimal"
	| "low"
	| "medium"
	| "high"
	| "xhigh"
	| "max"
	| "plan";

export const LEADER = " ";

const DEFAULT_TIMEOUT_MS = 300;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 2000;

export function resolveLeaderTimeout(value: string | undefined): number {
	const parsed = Number.parseInt(value ?? "", 10);
	if (!Number.isSafeInteger(parsed)) return DEFAULT_TIMEOUT_MS;
	return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, parsed));
}

// sequence after the leader space -> action
export const LEADER_SEQUENCES: Record<string, LeaderAction> = {
	at: "toggle",
	ao: "off",
	an: "minimal",
	al: "low",
	am: "medium",
	ah: "high",
	ax: "xhigh",
	aM: "max",
	ap: "plan",
};

export type LeaderStep =
	| { kind: "fire"; sequence: string; action: LeaderAction; rest: string }
	| { kind: "hold"; buffer: string }
	| { kind: "replay"; data: string }
	| { kind: "discard"; passthrough: string };

function hasLongerKey(
	sequences: Record<string, LeaderAction>,
	suffix: string,
): boolean {
	return Object.keys(sequences).some(
		(key) => key.length > suffix.length && key.startsWith(suffix),
	);
}

// Advance a pending leader sequence by one raw input chunk. `buffer`
// always starts with the leader space and holds the typed keys so far.
//
// The chunk may coalesce multiple keystrokes, so every character is
// stepped in turn. Escape sequences and control characters never
// extend a sequence; vim-style, an incomplete sequence meeting one is
// discarded while the chunk itself flows through unchanged. Plain
// characters replay the whole held buffer (leader included) in order
// when they break the sequence, so ordinary typing starting with a
// space is preserved. Firing consumes the matched keys; any leftover
// characters beyond the matched sequence are returned as `rest` for
// the caller to hand back to the pipeline.
export function resolveLeaderChunk(
	buffer: string,
	chunk: string,
	sequences: Record<string, LeaderAction> = LEADER_SEQUENCES,
): LeaderStep {
	if (/[\x00-\x1f\x7f]/.test(chunk)) {
		return { kind: "discard", passthrough: chunk };
	}
	for (let index = 0; index < chunk.length; index++) {
		const suffix = buffer.slice(LEADER.length) + chunk.slice(0, index + 1);
		if (hasLongerKey(sequences, suffix)) continue;
		const action = sequences[suffix];
		if (action) {
			return {
				kind: "fire",
				sequence: suffix,
				action,
				rest: chunk.slice(index + 1),
			};
		}
		return { kind: "replay", data: buffer + chunk };
	}
	return { kind: "hold", buffer: buffer + chunk };
}
