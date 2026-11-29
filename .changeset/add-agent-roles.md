---
"fitflow": patch
---

Add Copilot agent roles, shared instructions and Playwright smoke tests for development

Development with Copilot now follows four defined roles. The Lead turns a request into a phased plan under `notes/` and delegates each phase. The Developer implements one phase and commits it on the feature branch. The Tester checks each acceptance criterion in the running app, and the Reviewer reads the diff for bugs, access and data-safety mistakes. A shared instructions file gives every agent the same rules for branches, commits, database migrations and working near real customer data.

The project also gets its first automated tests. `pnpm test:e2e` runs eight Playwright smoke tests that check the home, FAQ, login and register pages load, that `/account` and `/admin` turn away a visitor who is not logged in, and that the first order step shows the boxes with prices. The tests are read-only: every request that is not a read, and every request to another host, is blocked, so they cannot place orders or send analytics events. Nothing changes for customers or staff using the site.
