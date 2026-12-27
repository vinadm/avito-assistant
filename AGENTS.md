# Repository Guidelines

## Project Structure & Module Organization

Chrome loads the unpacked Manifest V3 extension directly from `extension/`. Keep panel markup, styles and logic in `panel.html`, `panel.css` and `panel.js`. The service worker opens the panel. Keep browser automation in auto.js. Default to drafts. Test optional delivery with simulated messages only. Put automated checks in `tests/`.

## Build, Test, and Development Commands

When the user asks from Codex Remote to prepare a reply for the selected Avito chat, run `node prepare.mjs` on this computer and report the returned status. The panel must be open with remote commands enabled. This command never sends a message to the buyer. Do not equate preparing a draft with permission to send it.

Use Node.js 22 or later. No build or package installation is required.

- `node --test` runs offline integration checks.
- `node --check extension/panel.js` checks panel syntax.

Reload the unpacked extension at `chrome://extensions` after edits. Use fictional messages to verify the Russian interface. Never commit keys, session codes or customer conversations.

## Coding Style & Naming Conventions

No formatter or linter is configured. Use two spaces, single quotes, semicolons and camelCase for JavaScript. Choose names that describe behavior, such as `parseListingPrice` for a function that extracts a price. Include any formatter or linter configuration in the same change that introduces the tool.

## Testing Guidelines

Use node:test with strict assertions in tests/*.test.mjs. No coverage threshold is configured. Name tests after the behavior they verify, such as “returns an empty result when the price is missing.” Cover the expected result and at least one failure or boundary case. For bug fixes, add a regression test that fails before the fix.

## Commits & Pull Requests

Git history is unavailable in this workspace. As a starting convention, use short imperative commit subjects such as `Handle missing listing prices`. Keep each commit focused on one change.

In pull requests, explain the problem, summarize the change, and list verification steps and results. Link related issues and include screenshots for visible interface changes. If automated checks are unavailable, provide reproducible manual steps and the expected outcome.
