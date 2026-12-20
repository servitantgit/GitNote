# Current task — GitNotes

Last checked: 2026-12-20 15:10 CET
Repository: servitantgit/GitNote
Active PR branch: fix/no-automatic-startup-tab
Main HEAD verified before write: 0bcab3ecf8840d8c3a6154493167e55188f98b7a
PR branch HEAD before write: a6d844a947f2650d9f887d59e7607276298ddd41
Latest CI before correction: run 50641406312 on merge SHA e7688e4290215d836c5a67aadc63d2fa8d40bf6d; 4/5 jobs passed, Unit tests failed (3 fixture assertions).

## Active task

Restore a green CI run for PR #27 without changing the approved demonstration-tab behavior or weakening exact-content protections.

## Investigation

- Known-good test baseline: 3e3c6fea4c2d1b88d58efa1f97539eac54ad579b, CI run 50640446610 successful.
- First-bad code commit: 6b50e80f7ba10dab7fe4bbe6053ec522afb3a7c3; exact-content checks exposed stale shortened test fixtures.
- Startup fixture must use DEMONSTRATION_NOTE_CONTENT.
- Logout fixture must use LEGACY_WELCOME_NOTE_CONTENT.
- Production implementation and edited-note assertions remain unchanged.

## Next action

Verify the correction commit, then require all five PR CI jobs and the Cloudflare Pages check to succeed on its exact SHA. Do not merge until complete verification is green.
