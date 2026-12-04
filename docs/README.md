# docs/

Approved project documents live here so the whole team reads the same version.

Suggested contents, copied from the CapStone folder:

    docs/
    ├── SRS-RTU-Tindahan-v2.0-Complete.md   Software Requirements Specification
    ├── RTU-Tindahan-Tech-Stack.txt         Approved technology stack
    ├── SRS_Gap_Analysis.md                 Gap analysis between SRS versions
    └── diagrams/                           Figma exports, ERD, architecture

## Setup & how-to

- `setup/EMAIL-SETUP.md` — sending verification mail: Mailtrap for local testing,
  Gmail for the deployed backend, plus troubleshooting and rotation rules.
- `setup/AUTH-HARDENING.md` — password reset by code, token lifetime, and ending
  sessions, with the migration path for each.
- `setup/GUEST-ACCESS.md` — AV-11: what a visitor can reach, measured against the
  running service, and the one deliberate deviation from the SRS with its cost
  written down.
- `setup/POSTGRES.md` — the approved database, the switch in settings, and the
  proof that migrations and the full suite pass on PostgreSQL 16.
- `setup/INTEGRATION-SETUP.md` — connecting the React app to the Django API.
- `setup/BACKUP.md` — the nightly verified database copy (database plus uploads),
  the restore procedure, and the drill that proved a copy by reading it back
  through the ORM.
- `setup/SPRINT-1-FOUNDATION.md` — Sprint 1 foundation notes: decisions, API,
  and Sprint 2 candidates.
- `setup/TEAM-SETUP.md` — team onboarding and database troubleshooting.

## Policy & guidelines

- `policy/SCREENING.md` — the content-screening boundary: provider rules, the
  deterministic stub, and the moderator queue.
- `policy/POSTING-AND-SELLING-GUIDELINE.md` — the panel's posting and selling
  rules in Markdown, each one mapped to where the system enforces it.
- `policy/PRIVACY.md` — PR-01: the privacy notice itself — what is collected and
  why, who sees it, how long it is kept, the rights and where each is exercised,
  and what is verified by tests rather than asserted.
- `policy/SCREENING-RULES.md` — AI-10: the two kinds of screening phrase, the
  seed and the code floor, what an edit reaches (queue and language model), and
  who may change it.
- `policy/MESSAGE-REPORTS.md` — MS-04 and MS-05: who may report a conversation,
  the one message a moderator is allowed to read, and who is deliberately told
  nothing.
- `policy/APPEALS.md` — the appeal flow behind AI-06 and RM-08: what can be
  appealed, the separation rule that stops a moderator reviewing their own
  decision, the suspended-account path, and the endpoints.
- `policy/DATA-RETENTION.md` — the retention period behind PR-05: which setting
  governs what, what the nightly purge deletes, what it never touches, and the
  default chosen while the University confirms the number.
- `policy/AUTH-CODE-FLOW.md` — sign-up flow keeps its own document: the 6-digit
  code flow explained.

## UX & design

- `ux/ACCESSIBILITY.md` — UX-05: the contrast audit of both themes, the three
  token values it failed, and what it cannot cover.
- `ux/UX-360.md` — UX-01: the measurement of every page at 360 px, the two wide
  elements that are intentional scroll containers, and the one cosmetic note.
- `ux/USABILITY-TEST.md` — UX-02: the twenty-minute protocol for ten new users,
  the exact words to say, the score sheet, and the rule for reading the result.

## Ops & status

- `ops/DEMO-RUNBOOK.md` — the eight-minute demonstration: pre-flight checks, what
  each role should show, what to say, and what to do when a step misbehaves.
- `ops/SRS-STATUS.md` — every requirement in the SRS with its status in the running
  system, generated from `reference/SRS-v1.3-FIXED.md`. Regenerate after an SRS
  revision.
- `ops/REQUIREMENTS-TRACE.md` — each requirement ID this repository cites, the
  file that enforces it, the surface to touch, and the test that would fail if it
  stopped being true.

## Root-level

- `TESTING-STORE.md` — model-level test list for the official store (see
  `TUTORIAL-OFFICIAL-STORE.md`).
- `TUTORIAL-OFFICIAL-STORE.md` — walkthrough of the official RTU store flow.
- `PERFORMANCE.md` — PF-01, PF-02, PF-04: the load test, the hardware the
  numbers describe, the page-load timing, and the two changes they forced
  (gunicorn, SQLite in WAL mode).
- `API-CATALOG-AND-STORE.md` — the full API catalog and store reference.

## Reference

- `reference/` — the team's SRS (v1.3) and the SRS gap analysis, so the
  requirement matrix can be checked against the source rather than a summary.

## Reports

- `reports/` — stress-test summaries and the live deployment page-load reference.

## Rules

- Markdown is preferred over `.docx` so changes show up in pull request diffs.
- Keep one current version of each document. Move old versions to
  `docs/archive/` rather than deleting them.
- Never put survey responses with respondent names in this repository unless
  the team has agreed it is necessary.
