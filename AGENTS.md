# AGENTS.md

## Rules

- Don't touch this file
- Wrap markdown files at 80 characters
- Fix grammar errors in markdown files
- Maintain an agent-exe-log.md with timestamps to protocoll every command that is
  being executed in the shell
  - to be able to recover from a crash
  - write the file before execution
  - write it again after execution adding the exit code
  - gitignore it
- Put your notes/documentation into NOTES.md
- Keep README.md current
- Use SemVer versioning and start at 1.0.0 and update on every change
- Add or update tests
- Implement changes done to PROJECT.md
- On success commit
- Use ./tmp/ for tempfiles and gitignore the directory

## Code Style

- use descriptive names
- avoid unnecessary comments
- don't use end of line comments
- wrap at 80 characters
