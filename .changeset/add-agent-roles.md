---
"fitflow": patch
---

Add Copilot agent roles and shared instructions for development

Development with Copilot now follows four defined roles. The Lead turns a request into a phased plan under `notes/` and delegates each phase. The Developer implements one phase and commits it on the feature branch. The Tester checks each acceptance criterion in the running app, and the Reviewer reads the diff for bugs, access and data-safety mistakes. A shared instructions file gives every agent the same rules for branches, commits, database migrations and working near real customer data. Nothing changes for customers or staff using the site.
