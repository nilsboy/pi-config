# Notes

- The repository mirrors the live config at `~/.pi/agent`; `scripts/sync.sh`
  merges the tracked files back into a target config directory.
- Never copied or committed: `auth.json` (credentials), `sessions/`
  (machine-local), `models-store.json` (pi-managed store), `node_modules/`,
  `npm/.gitignore`.
- `bin/fd` is a static binary so the `find` tool works on machines without
  a system `fd` installation.
- `npm/package-lock.json` is tracked for a reproducible package setup.
- Versioning per AGENTS.md: SemVer, updated on every build. The current
  version is recorded in PROJECT.md; there is no build system, so a build
  counts as a committed, working state.
- `agent-exe-log.md` and `tmp/` are gitignored per AGENTS.md.

## Decisions

- The repository keeps the same layout as `~/.pi/agent` so the sync script
  can copy tracked files with plain `cp` and no path remapping.
- `sync.sh` defaults to a dry run; actual copying needs an explicit
  `--apply` because a pi config dir is live state.
- The script refuses an empty target, `/`, and `$HOME` as target directory.
