# Findings waiting to become issues

Each file here is a problem found while working on something else and left out of that work on purpose. A file is written in the shape of one of the templates in `.github/ISSUE_TEMPLATE/`, so it can be pasted into a new GitHub issue as it is.

| Folder | For | Template |
|---|---|---|
| `bug/` | Something that behaves wrongly for a customer or for staff | Bug |
| `tech-dept/` | Cleanup, missing tests, outdated references and other structural work | Tech Debt |

- One finding per file, named after the problem.
- State what was observed and how, and say plainly what was not checked.
- When the GitHub issue exists, delete the file. The issue is then the place to follow it.

| File | Template | Found in |
|---|---|---|
| [bug/order-refused-without-profile-phone.md](./bug/order-refused-without-profile-phone.md) | Bug | #270 |
| [tech-dept/reference-schema-behind-migrations.md](./tech-dept/reference-schema-behind-migrations.md) | Tech Debt | #270 |
| [tech-dept/end-to-end-test-coverage-gaps.md](./tech-dept/end-to-end-test-coverage-gaps.md) | Tech Debt | #270 |
| [bug/order-draft-survives-sign-out.md](./bug/order-draft-survives-sign-out.md) | Bug | Order flow improvements, run 1 (branch `agents/order-flow-improvements-run1`) |
| [bug/standard-order-keeps-premium-sizes.md](./bug/standard-order-keeps-premium-sizes.md) | Bug | Order flow improvements, run 2 (branch `agents/order-flow-improvements-run2`) |
