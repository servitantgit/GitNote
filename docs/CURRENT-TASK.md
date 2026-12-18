# Current task — GitNotes

Last checked: 2026-12-18 17:04 CET
Repository: servitantgit/GitNote
Branch: main
Pre-change HEAD: 770c8ea0ee627d3db9327a2dd22c28248344bae2
Pre-change CI: run #1099, ID 50330392650, conclusion success for that exact SHA.

## Active implementation task

No new product/code implementation task is approved. Stages 3–5 in docs/ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md remain complete. Do not invent a Stage 6 or reopen closed audit items without new evidence.

## Current maintenance work

- Keep exact repository/branch/HEAD preflight and root-cause investigation rules mandatory.
- Use pwsh -File scripts/repo-preflight.ps1 before local work. For connector/API writes, independently fetch live HEAD and use compare-and-swap; the script cannot protect remote connector operations.
- Latest observed CI is green for pre-change SHA 770c8ea; verify the new documentation commit's CI separately.

## Next action

Wait for a concrete user-approved GitNotes task. Before starting it, refresh the live main SHA, read the active plan and relevant source/tests, then define the task's acceptance tests. MD-Editor remains read-only reference material.
