# Notes

- The repository mirrors the live config at `~/.pi/agent`; the tracked
  files live in `./pi/`, keeping the live layout's internal structure;
  `scripts/sync.sh` merges them back into a target config directory.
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
- Testing (per AGENTS.md "add or update tests"): pure extension logic
  lives in `pi/extensions/lib/` (subdirectory without an index file,
  which pi's loader ignores) and is covered by vitest at the repo root
  (`npm test`). Per AGENTS "update on every change", every future
  change must add or update tests. The TUI layer stays untested; the
  live check after each deploy is a manual `/reload`.
- Done-sound extension (`pi/extensions/done-sound.ts`): plays a short
  sound on `agent_settled` (also after aborted runs — the prompt
  returning should be audible either way). Config via environment:
  `PI_DONE_PLAYER` (default pw-play), `PI_DONE_SOUND` (default: the
  bundled `extensions/sounds/ui-hover-glass-ping.mp3`, resolved next
  to the extension file), `PI_DONE_SOUND=""` opts out. Resolver is
  pure in lib and unit-tested; exec failures stay silent. Default
  sound provenance: "UI Hover Glass Ping" by Qvantor, freesound.org
  sound 878247, license CC0 1.0 (public domain). The mirrored file is
  freesound's public 128 kbps preview (the original WAV needs a
  freesound login; swap it in place for lossless if wanted):
  https://cdn.freesound.org/previews/878/878247_19512113-lq.mp3

## Reverts

- 1.12.1 reverted 1.12.0 (scroll-cursor parking, commit 0955b64):
  reported not working by the user on the live setup ("does not work",
  no further detail). Mechanism had relied on focus suppression plus
  an above-editor marker widget; reverted cleanly, live copies of the
  two files removed manually because sync.sh only adds, never deletes.

## Decisions

- The repository keeps the live config's internal layout inside `./pi/` so
  the sync script copies tracked files with plain `cp` and no path
  remapping.
- `sync.sh` defaults to a dry run; actual copying needs an explicit
  `--apply` because a pi config dir is live state.
- The script refuses an empty target, `/`, and `$HOME` as target directory.
