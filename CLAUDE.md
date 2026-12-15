# MissionPulse - working agreement

Forge (UI Kit only) app for Jira. Core rule: **a closed Jira task is not verified evidence.** A gate clears only when
evidence is ACCEPTED by a human, verified against the current ICD revision, and no RID for the current gate is open.

## Hard rules
- Production deploys need explicit owner approval. Never run `forge login`.
- Never print tokens or install links. Never enter credentials. Do not touch other apps or sites.
- No scope change without asking the owner first; stop and report. Scopes are justified in `docs/decisions.md`.
- Humans decide gates: no code path may accept evidence, record an impact disposition, close a RID or clear a gate on its own.
- Change control: proposals never auto-REVERIFY (IMPACT_ASSESSMENT_REQUIRED first); only REVERIFY_REQUIRED dispositions get tasks; acceptance needs a rationale and a different person than the submitter; MCP writes are dry-run + token.
- Vocabulary: Impact assessment, Disposition, Proposed/Active baseline, Acceptance record, RID, Traceability gap.
- Honest claims only: no Teamwork Graph, live conjunction data, Marketplace, AI approving gates, "NASA/ESA compliant".
  Say "NASA-style / ESA-style gate names".
- UI Kit components from `@forge/react` only. No Custom UI, no 3D in the app, no `Table` (use `DynamicTable`).
- Text inputs are uncontrolled (`defaultValue` + `onChange`); remount with `key` to reset or prefill.
- Verbose comments (an intermediate JS developer with little Forge experience must follow them).

## Layout
- `src/core/` pure logic (gate, templates, brief, pack, space-weather): fully unit-tested, no I/O.
- `src/jira.js`, `src/confluence.js` REST wrappers taking an injected `request`.
- `src/service.js` use-cases; `src/index.js` resolvers (Rovo/MCP + UI); `src/frontend/` UI Kit pages.
- `test/` uses `node --test` and `test/fake-jira.js`. `tools/seed-pegasus.mjs` is a dry-run seed helper.

## Commands
- `npm test` must be green. `forge lint` after any manifest change.
- Deploy: `forge deploy --non-interactive -e development`; production only with explicit owner approval. Upgrade install only if scopes changed.
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
