<!-- Contributing guide: https://github.com/neomjs/neo/blob/dev/CONTRIBUTING.md
     Submit pull requests against `dev` (never `main`).
     Validate locally before opening: npx neo-agent-skills-pr-body --body-file <path-to-body.md> -->

Resolves #

<!-- Exactly one standalone `Resolves #<issue-id>` line (`Closes` and `Fixes` fail CI).
     Only finishing part of an issue? Comment on the issue first so a maintainer can help scope it. -->

<!-- Summarize what shipped, why, and whether it changes public behavior or requires migration (do not copy the ticket body): -->

- [ ] I'd welcome an offer of help with this PR (optional).
  To agree to a proposed edit, reply to the offer on the PR. [How assistance works](https://github.com/neomjs/neo/blob/dev/CONTRIBUTING.md#help-with-your-pull-request)

<!-- Rate achieved vs required Evidence Level L1-L4 (L1 static/docs, L2 unit/spec tests, L3 live probe, L4 operator handoff; see https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/process/evidence-ladder.md): -->
Evidence: L<X> (<what you ran locally or in CI>) -> L<Y> required (<ticket ACs>).

<!-- Existing agent PR guard: name the net changed LOC (tests included) and the replaced or removed layer.
     If nothing is removed, explicitly say why; outside contributors can omit this declaration. -->
Deletes: <net LOC including tests, replaced or removed layer; or none — reason>

## AC Evidence
| AC | Proof |
|---|---|
| AC-1 | <owning spec path or local command + receipt; or `No structured ACs on #N`> |

## Deltas from ticket
<None substantive, or what changed from the ticket>

## Test Evidence
<All coverage runs in CI, or outside-CI receipts (E2E, visual, live runtime, manual checks)>

<!-- Changed anything under apps/, examples/ or docs/app/, a theme stylesheet or a themed src/ class? CI's
     `rendered surface evidence` check then needs two visible sections in this body:
     ## Before and after
        two image embeds, the whole page as released and as changed
        (or the line `Zero-paint witness: <command> — 0 differences`)
        For a brand new page or example there is no before image, so attach rendered frames of the new
        surface instead, desktop and phone widths and light and dark mode where they apply. Do not use
        the zero paint witness line for a new page, since it only proves an existing surface did not change.
        Keep screenshots out of the final tree. Drag and drop them into this body, or commit them, link
        them pinned to that commit, and remove them in a later commit of the same pull request.
        Outside contributor pull requests do not fail CI for missing agent only visual headings, and a
        reviewer can capture frames when needed. Screenshots still help review move faster.
        Full guidance: https://github.com/neomjs/neo/blob/dev/CONTRIBUTING.md#visual-evidence-for-ui-changes-and-new-pages
     Frame critique: <what a reviewer could fault in each embedded frame and what became of it; e.g. clipping, overlap, truncated label or mismatched siblings. Omit only when no frames are embedded.>
     ## Cold look
        two context-free readers' grades of the unlabelled pair for a new or re-composed surface,
        or only the line `Cold look: n/a — <reason>` for a change that composes nothing new -->

## Post-Merge Validation
<None required, or - [ ] checks verifiable only after merge>

<!-- LLM / AI disclosure: if an LLM assisted or authored this PR, specify the exact model, version,
     reasoning effort (write `reasoning: default` if your tool exposes no effort setting), and agent or
     harness on the `Authored by` line below (keep comma-separated; do not join version and effort
     with `/`). Rationale: naming the model, version, and reasoning effort ensures cross-rival-lab
     review routing (every PR naming a model lab is reviewed by a maintainer running a rival lab's
     model). If no LLM was used, write `(no LLM)`. -->
Authored by @<github-handle> (<model + version>, reasoning: <effort or default>, <agent or harness>).
