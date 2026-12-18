# GitNotes agent entry point

This is the repository-level instruction file. The detailed mandatory rules are in [docs/AGENT.md](docs/AGENT.md).

## Required preflight for every task

1. Confirm the repository is exactly `servitantgit/GitNote`, branch `main`; inspect the current HEAD before writing.
2. Read [project memory](docs/PROJECT-MEMORY.md), [accepted decisions](docs/DECISIONS.md), and [known issues](docs/KNOWN-ISSUES.md).
3. Read [detailed agent rules](docs/AGENT.md) and only the relevant sections of the implementation, architecture, research and audit documents. Do not load the entire historical `docs/PROJECT_DOCS.md` for unrelated tasks.
4. Check the active plan and its completion evidence. Do not invent a next stage or resume superseded work.
5. For regressions, identify the exact known-good/first-bad commits and causal mechanism before changing code. Add focused tests and relevant browser/E2E coverage.
6. Review the diff, verify all required CI jobs on the exact final SHA, and update the memory/decision/issue registers when facts change.

## Identity guard

- GitNotes source repository: `servitantgit/GitNote`.
- Production site: https://gitnotes.pages.dev/.
- MD-Editor is a separate reference implementation. Never modify its repository or deployment as part of GitNotes work.
