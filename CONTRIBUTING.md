# Working rules for Iznite Machina

1. Work on a branch. Keep `main` stable.
2. One focused change per commit.
3. Add a regression test when fixing a bug.
4. Do not add secrets or real personal data to fixtures.
5. Treat generated files as generated; update their source contracts.
6. Document data migrations and provide rollback/recovery steps.
7. Never run destructive database commands against production.
8. Never change encryption keys without a tested migration and recovery plan.
9. Never grant broad connector permissions to make a demo easier.
10. Update `WORK-LOG.md` before ending a work session.

## Commit message pattern

- `docs: map legacy architecture`
- `chore: remove Replit runtime coupling`
- `fix: exclude deleted threads from retrieval`
- `test: cover deleted memory retrieval`
- `feat: add resumable import checkpoints`

## Definition of done

A task is done only when the code, tests, docs, and security implications agree. “It works on my device” is a useful signal, not the finish line.
