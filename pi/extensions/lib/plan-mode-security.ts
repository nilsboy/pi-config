// Pure command-gate logic for plan mode: every pipeline/and-or segment
// must match a free-form read-only prefix, or a constrained tool form;
// substitution and destructive fingerprints are caught on masked views
// of the redirect-scrubbed command. Extracted from plan-mode.ts so it
// can be unit-tested without importing the pi runtime.

// Destructive fingerprints, matched unanchored against the
// redirect-scrubbed command. The allowlist is the primary gate; these
// catch smuggled content behind an allowed prefix.
const DESTRUCTIVE_PATTERNS = [
	/\brm\b/, /\brmdir\b/, /\bmv\b/, /\bcp\b/, /\bmkdir\b/,
	/\btouch\b/, /\bchmod\b/, /\bchown\b/, /\bchgrp\b/, /\bln\b/,
	/\btee\b/, /\btruncate\b/, /\bdd\b/, /\bshred\b/,
	/\bsed\b[^|;&]*\s-i\b/,
	/\bfind\b[^|;&]*-(exec(dir)?(ute)?|ok(dir)?|delete)\b/, /-fprint\d*\b/,
	/\bsystem\s*\(/, /\bpython3?\s+-c\b/, /\bnode\s+-[,e]/,
	/(^|[^<0-9&])>>?/, /[<>]\(/, /\|&/,
	/\bnpm\s+(install|uninstall|update|ci|link|publish|exec|run)\b/,
	/\byarn\s+(add|remove|install|publish|dlx)\b/,
	/\bpnpm\s+(add|remove|install|publish|dlx)\b/,
	/\bpip3?\s+(install|uninstall)\b/,
	/\bapt(-get)?\s+(install|remove|purge|update|upgrade)\b/,
	/\bbrew\s+(install|uninstall|upgrade)\b/,
	/\bgit\s+(add|commit|push|pull|merge|rebase|reset|checkout|restore|stash|cherry-pick|revert|tag|init|clone|apply|clean|worktree)\b/,
	/\bsudo\b/, /\bsu\b/, /\bkill\b/, /\bpkill\b/, /\bkillall\b/,
	/\breboot\b/, /\bshutdown\b/,
	/\bsystemctl\s+(start|stop|restart|enable|disable)\b/,
	/\bservice\s+\S+\s+(start|stop|restart)\b/,
	/\bbash\b/, /([;&|\s]|^)sh\b/, /\bzsh\b/,
	/\bcurl\b[^|;&]*\s(-o\b|--output\b|-d\b|--data|-F\b|-T\b|-X\s*(POST|PUT|PATCH|DELETE)\b|@-)/i,
];

// Redirect forms that write nothing: stderr/stdout swaps and the
// bit bucket. They are masked out before the destructive scan.
const REDIRECT_MASK =
	/(?:\d?>&\d)|(?:[<>]\s*\/dev\/null(?:\.[a-z0-9]+)*)/g;

// Every command segment must match a free-form prefix, or a
// constrained tool together with its allowed subform.
const FREE_PREFIX_PATTERN =
	/^\s*(cat|head|tail|less|more|grep|find|ls|pwd|echo|printf|wc|sort|uniq|diff|file|stat|du|df|tree|which|whereis|type|env|printenv|uname|whoami|id|date|cal|uptime|ps|free|rg|fd|bat|eza|jq|column|cut|tr|basename|dirname|readlink|realpath|xxd|od|md5sum|sha1sum|sha256sum)\b/;

const CONSTRAINED_PATTERNS = [
	{ tool: /^\s*git\b/, allowed: /^\s*git\s+(status|log|diff|show|branch|remote|grep|describe|config\s+--get)/ },
	{ tool: /^\s*git\b/, allowed: /^\s*git\s+ls-/ },
	{ tool: /^\s*npm\b/, allowed: /^\s*npm\s+(list|ls|view|info|search|outdated|audit|prefix|root|docs|help)/ },
	{ tool: /^\s*node\b/, allowed: /^\s*node\s+--version/ },
	{ tool: /^\s*python3?\b/, allowed: /^\s*python3?\s+--version/ },
	{ tool: /^\s*docker\b/, allowed: /^\s*docker\s+(ps|images|logs|top|version|inspect|port)/ },
	{ tool: /^\s*sed\b/, allowed: /^\s*sed\s+-n\b/ },
	{ tool: /^\s*curl\b/, allowed: /^\s*curl\s/i },
];

// Command substitution ("$(...)", "`...`") executes even inside double
// quotes, so it is scanned on a view where single-quoted runs (inert to
// bash) are masked but double-quoted text stays. Everything else is
// data when quoted, so the remaining destructive patterns are scanned
// on the fully quoted-masked view.
const SUBSTITUTION_PATTERNS = [/\$\(/, /`/];

// Replace quoted-run contents with spaces; maskDouble=false keeps
// double-quoted text intact. Backslash escapes are consumed so \"
// cannot break the quote state.
function maskQuoted(command: string, maskDouble: boolean): string {
	let out = "";
	let active: '"' | "'" | null = null;
	let i = 0;
	while (i < command.length) {
		const char = command[i];
		if (active) {
			if (active === '"' && char === "\\") {
				out += maskDouble ? "  " : command.slice(i, i + 2);
				i += 2;
				continue;
			}
			if (char === active) {
				active = null;
				out += " ";
				i++;
				continue;
			}
			if (maskDouble || active === "'") {
				out += " ";
			} else {
				out += char;
			}
			i++;
			continue;
		}
		if (char === "'" || (maskDouble && char === '"')) {
			active = char;
			out += " ";
			i++;
			continue;
		}
		if (char === "\\" && i + 1 < command.length) {
			out += command.slice(i, i + 2);
			i += 2;
			continue;
		}
		out += char;
		i++;
	}
	return out;
}

// Split into pipeline/and-or segments the way bash does: `;`, `|`,
// `||` and `&&` only separate commands outside quotes; quoted text is
// kept verbatim inside its segment.
function splitCommandSegments(command: string): string[] {
	const segments: string[] = [];
	let current = "";
	let active: '"' | "'" | null = null;
	const flush = () => {
		if (current.trim() !== "") {
			segments.push(current);
		}
		current = "";
	};
	let i = 0;
	while (i < command.length) {
		const char = command[i];
		if (active) {
			if (active === '"' && char === "\\") {
				current += command.slice(i, i + 2);
				i += 2;
				continue;
			}
			if (char === active) {
				active = null;
			}
			current += char;
			i++;
			continue;
		}
		if (char === '"' || char === "'") {
			active = char;
			current += char;
			i++;
			continue;
		}
		if (char === "\\") {
			current += command.slice(i, i + 2);
			i += 2;
			continue;
		}
		if (char === ";") {
			flush();
			i++;
			continue;
		}
		if (char === "|") {
			flush();
			i += command[i + 1] === "|" ? 2 : 1;
			continue;
		}
		if (char === "&") {
			if (command[i + 1] === "&") {
				flush();
				i += 2;
				continue;
			}
			current += char;
			i++;
			continue;
		}
		current += char;
		i++;
	}
	flush();
	return segments;
}

export function isSafeCommand(command: string): boolean {
	const scrubbed = command.replace(REDIRECT_MASK, " ");
	if (
		SUBSTITUTION_PATTERNS.some((pattern) =>
			pattern.test(maskQuoted(scrubbed, false)),
		)
	) {
		return false;
	}
	if (
		DESTRUCTIVE_PATTERNS.some((pattern) =>
			pattern.test(maskQuoted(scrubbed, true)),
		)
	) {
		return false;
	}
	return splitCommandSegments(command).every((segment) => {
		const constrained = CONSTRAINED_PATTERNS.some(
			(pattern) => pattern.tool.test(segment) && pattern.allowed.test(segment),
		);
		return constrained || FREE_PREFIX_PATTERN.test(segment);
	});
}
