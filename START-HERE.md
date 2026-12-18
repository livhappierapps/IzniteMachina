# IZNITE MACHINA
## The hands-on field kit

**Purpose:** Turn the previous Memory Machine codebase into the first stable foundation of Iznite Machina: a portable, secure, provider-independent memory and continuity system.

**This kit contains**
- `legacy-source/` — the original 231-file source archive, extracted without edits.
- `PROJECT-MAP.md` — where the important pieces live.
- `BUILD-ORDER.md` — a practical, prioritized sequence of work.
- `REPLIT-EXIT-PLAN.md` — every known Replit dependency/reference found in this snapshot.
- `SECURITY-REVIEW.md` — security findings and required tests.
- `DEEP-AUDIT-2026-12-15.md` — expanded static audit with confirmed findings, file references, and remediation order.
- `ARCHITECTURE-DIRECTION.md` — proposed Iznite target architecture, with decisions clearly marked as proposals.
- `WORK-LOG.md` — record what you change so the work stays reversible.
- `GLOSSARY.md` — quick explanations of project-specific terms.

## First: protect the baseline

1. Keep this ZIP unchanged as your baseline.
2. Extract it to a working folder.
3. Make a second copy named `iznite-machina-working`.
4. Initialize Git in the working copy, not in the baseline.
5. Make a commit called `baseline-import` before editing anything.
6. Never paste API keys, database URLs, encryption secrets, session secrets, or private user data into GitHub, prompts, screenshots, or issue descriptions.

The original repository `livhappierapps/IzniteMachina` was checked in this project session and was empty at that time. It is intended to remain public by the owner's choice; verify its current state before pushing. Do not push this archive until the P0/P1 findings and public-repository hygiene steps in `DEEP-AUDIT-2026-12-15.md` have been addressed or explicitly accepted. This kit does not push, deploy, migrate a database, or change that repository.

## Your first mission

Do not start by redesigning the whole application. Start with **Phase 0: establish a clean, reproducible baseline** in `BUILD-ORDER.md`.

The legacy code currently contains Replit-specific configuration. It is not ready to run independently just because it has been extracted. The docs include a map of what must be replaced.

## Important status labels

- **Observed** — directly seen in the supplied source archive.
- **Needs verification** — code exists, but behavior/tests were not independently confirmed.
- **Proposed** — recommended direction for Iznite; not implemented.
- **Blocked** — requires a decision, credential, service, or test environment.

## Source integrity

The `legacy-source/` directory is a direct extraction of `memory-machine-source.zip`. No source files have been edited for this kit. The expanded audit updates only the field-kit documentation; it does not silently patch application code. The accompanying notes are an audit and work plan, not a certification that the old application is secure or production-ready.
