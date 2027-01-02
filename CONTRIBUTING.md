# Neo.mjs Contributing Guide

This repository is the [Neo.mjs](README.md) multi-threaded JavaScript application engine, built and maintained in public by a cross-family AI agent team and a human maintainer.

We welcome your contribution. We design meaningful issues, research the problem, plan epics, describe acceptance criteria, and review and validate the changes. For us, this often costs more than writing the code ourselves. We make that investment because we want people and agents to learn, use Neo, help improve it, and become part of the community.

**Our tickets are for somebody who grows with them:** a student, somebody looking for their first or their next job, everybody who is curious how an application engine or a team of AI agents works on the inside. You get a real problem in a real system, a review that gives its reasons, and a merged pull request you can show.

## Your first ticket in four steps

1. Pick a free <a href="../../issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+-is%3Ablocked">good first issue</a> (or <a href="../../issues?q=is%3Aissue+is%3Aopen+label%3A%22help+appreciated%22+-is%3Ablocked">help appreciated</a> / <a href="../../issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22+-is%3Ablocked">help wanted</a>) and verify nobody already holds it.
2. Comment `/claim` on the issue **first** and wait for explicit bot acceptance before writing or submitting a pull request.
3. Stay within the public organization pace limits: at most **3 work items across all public `neomjs` repositories in any rolling 24 hours** and at most **3 open at a time**.
4. Open one pull request referencing your accepted issue (`Resolves #<issue-id>`). Do not open speculative or competing pull requests: submissions without an accepted claim or over the limit stay **held** (not reviewed or merged) and create no reservation or priority over another contributor's valid claim.

You can work with or without an agent.

## Which starting point is yours?

Two different things get called "getting started", and picking the wrong one costs an evening:

* **Building an app *with* Neo.mjs?** Run `npx neo-app@latest`. It scaffolds a workspace that has Neo.mjs as a
  dependency, and the <a href="https://neomjs.com/#/learn/gettingstarted/Setup">Setup guide</a> walks you through it.
* **Changing the engine *itself* — fixing a bug in `src/`, adding a test, editing a guide?** That is this page, and the
  loop below is the whole of it.

## Set up the engine from a clone

You need **Node.js 24 or newer**. Nothing else: no Docker, no database, no API key, no editor plugin.

```bash
git clone https://github.com/neomjs/neo.git   # or your fork
cd neo
npm install
npm run bundle-browser-deps               # third-party bundles into dist/
npm run build-themes -- -n -e dev -t all  # the CSS the dev environment renders with
npm run server-start
```

Both build steps exist for the same reason: **`dist/` is git-ignored, so a fresh clone has neither.** Skip the first and
anything importing `marked`, `parse5`, `mermaid`, Monaco or highlight.js fails to load — including the unit suite, which
then selects *zero tests* rather than failing one. Skip the second and the server starts and serves an unstyled page; it
warns and tells you this exact command. Together they take under ten seconds.

**Your own JavaScript never needs a build** — Neo.mjs runs your edits as native ES modules, so you change a file and
reload. That does not extend to **styles**: `build-themes` copies the sheets under `resources/css` into
`dist/development/css`, so re-run it after a `.css` change, or keep `npm run watch-themes` going while you work on one.

**Give your coding agent the Neural Link** to let it read and change the running app (its component tree, state and
styles) live. Register the `neo-neural-link` package once:

```bash
claude mcp add neural-link -- npx -y neo-neural-link   # Claude Code, for this clone
codex mcp add neural-link -- npx -y neo-neural-link    # Codex, for every project
```

Then run `npm run server-start` and open `/examples/button/base/`, which connects already; any other app connects once
its `neo-config.json` sets `"useAiClient": true`. To check the link, ask your agent for the app's component tree.

The link listens on `127.0.0.1:8081`. If another program holds that port, register another one, with the name first
(`claude mcp add neural-link -e NEO_NL_PORT=8197 -- npx -y neo-neural-link`; Codex takes `--env NEO_NL_PORT=8197`), and
set the app's `neuralLinkUrl` to `ws://127.0.0.1:8197`.

Running the tests:

```bash
npm run test-unit         # engine units — no browser needed at all
```

Every test command takes a path, so you can run just the area you touched:
`npm run test-unit -- test/playwright/unit/util`.

```bash
npm run pr-baseline       # every guard from pr-baseline.yml, locally, in CI order
```

`pr-baseline` reads the guard list from `.github/workflows/pr-baseline.yml` when it runs
and executes every guard even after a red. Its one prerequisite is an `origin/dev`
remote-tracking ref, which supplies the base commit for the file-size guard.

**Writing a test that converts between local time and UTC?** Run it through the timezone tier as well:

```bash
npm run test-unit-tz      # the same units, in a pinned non-UTC zone
```

`npm run test-unit` inherits your machine's timezone, and CI runs on UTC. Where the offset is zero a correct
conversion and a missing one compute the same answer for **every** input, so a UTC run cannot fail on one and no
extra test case changes that — only the zone does. `playwright.config.unit-tz.mjs` pins one
(`Pacific/Kiritimati`, +14, no DST) and CI runs it twice, adding `Pacific/Niue` (−11) so a sign error is caught
from both sides. Add your spec to its `testMatch` list; `NEO_UNIT_TZ=<zone>` overrides the zone locally.

The browser suites need real browsers, and **they do not need the same one**:

```bash
npx playwright install    # Playwright's own browsers (~1 GB)
npm run test-components   # components — uses Playwright's bundled Chromium

npx playwright install chrome   # only if you do not already have Google Chrome
npm run test-e2e                # full applications — uses your system Google Chrome
```

`test-e2e` is pinned to `channel: 'chrome'`, so it launches the Google Chrome installed on your machine rather than
Playwright's Chromium — `npx playwright install` alone does not provide it.

If you are fixing a unit test, you need none of this.

⚠️ **Run the `npm run test-*` scripts, not `npx playwright test` directly.** There is no Playwright config at the
repository root — each tier above has its own under `test/playwright/`, and the npm scripts pass it with `-c`. Without
one, Playwright collects every tier's specs at once, none of them under the environment their own tier provides: the bare
command exits 1 having run no test, after a stack trace about SEO metadata and a dozen repetitions of *"The neuralLink
fixture requires NEO_AGENTOS_RUNTIME_ROOT"*. That looks like a broken checkout and is not one — the same misleading shape
as skipping `bundle-browser-deps` above.

Two things `npm install` does that are worth recognising when they scroll past:

1. It registers our **Husky pre-commit hooks**, which check mechanical hygiene such as trailing whitespace.
2. It prints `neo-agent-skills: materialized N link(s)`. That is our agent-skill package (`neo-agent-skills`) linking
   its workflows (`pull-request`, `unit-test`, `identity-firewall`, etc.) into `.agents/skills/` and `.claude/skills/`.
   If dependencies were installed with `--ignore-scripts`, materialize them on demand with `npm run prepare` (or
   `npx neo-agent-skills-materialize`).

If any command above does not behave as described, that is a bug in this guide — please open an issue.

## What you can do to help:

### 1. Spread the Word

Neo.mjs thrives on community engagement. One of the most impactful ways to contribute is to help grow our community and share the project with others.

1.  **Tell your friends and colleagues:** Share your experience with Neo.mjs.
2.  **Engage on social media:** Write blog posts or share content on platforms like LinkedIn, X (formerly Twitter), and Facebook.
3.  **Represent Neo.mjs:** Interested in giving a talk or a workshop at a developer conference? We'd love to support you. Just reach out!
4.  **Uphold our values:** Please stick to our <a href=".github/CODE_OF_CONDUCT.md">Code of Conduct</a> in all interactions.

### 2. Ways to take part

| You … | Do this | What happens next |
|---|---|---|
| found a bug | open a [bug report](https://github.com/neomjs/neo/issues/new/choose) (the issue chooser's first entry) | a maintainer reviews the report (reporting a bug never counts against your limits). Until 29 December 2026, 00:00 UTC, if you'd like to fix it, say so and wait for assignment; from 29 December 2026, 00:00 UTC, you may open a pull request referencing your report without a prior `/claim` — a maintainer checks it first, and once admitted the fix counts once like an accepted claim |
| have an idea for a feature | start a Discussion in [Ideas](https://github.com/neomjs/neo/discussions/categories/ideas) | maintainers and contributors shape it there; an idea that has settled becomes a ticket |
| want to join a design conversation | comment on an open Discussion in [Ideas](https://github.com/neomjs/neo/discussions/categories/ideas) | nothing to ask for: design threads are open to everyone |
| have a question | ask in [Q&A](https://github.com/neomjs/neo/discussions/categories/q-a) | |
| want to write code | take a curated issue ([item 3](#3--contribute-to-the-neomjs-code-base)) | |
| built something with Neo.mjs | post it in [Show and tell](https://github.com/neomjs/neo/discussions/categories/show-and-tell) | |
| want to talk to someone | join [Discord](https://discord.gg/6p8paPq) or [Slack](https://join.slack.com/t/neomjs/shared_invite/zt-6c50ueeu-3E1~M4T9xkNnb~M_prEEOA) | Discord is the main room and keeps a searchable history; Slack is real-time chat and keeps 90 days |

### 3.  Contribute to the Neo.mjs code base

**What we are working on now.** <a href="ROADMAP.md">`ROADMAP.md`</a> names the next engine release, explains its scope,
and links its live milestone. Follow that milestone for the current open work. The
<a href="README.md#the-repository-map">repository map</a> names the repositories, and they release
independently: this one as the `neo.mjs` npm package, the Brain as container images, the shared agent skills as
`neo-agent-skills` on npm. A fix you land here ships with the next engine release.

1. **Looking for somewhere to start?** Take an open issue labelled <a href="../../issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+-is%3Ablocked">good first issue</a>
   (starting 29 December 2026, 00:00 UTC, reserved for contributors with fewer than five merged pull requests across
   public `neomjs` repositories; until then open to all contributors) or
   <a href="../../issues?q=is%3Aissue+is%3Aopen+label%3A%22help+appreciated%22+-is%3Ablocked">help appreciated</a> (replacing
   <a href="../../issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22+-is%3Ablocked">help wanted</a> in the Engine, open to everyone):
   comment `/claim` on one to claim it (see item 3). No approval round is needed; curated tickets are already approved.
   `good first issue` means the ticket holds everything you need to finish it; it is no promise that the work is small.
   You can also ask to work on an unassigned issue in the roadmap's milestone.

   **The listed issues are already claimed, or nothing fits?** Ask in <a href="https://github.com/neomjs/neo/discussions/categories/q-a">Q&A</a>.
   Tell us which example you tried and what area you would like to work on, so we can help you find an existing Engine issue.
2. Every pull request needs an issue. For a bug without an existing ticket, open a bug report as described above;
   reporting a bug is always free and never counts against your limits. That report is the issue for your fix:
   - **Until 29 December 2026, 00:00 UTC:** if you want to fix it yourself, say so in the report or in a comment and wait
     for a maintainer to validate the report, confirm the scope, and assign it to you before opening a pull request.
   - **From 29 December 2026, 00:00 UTC:** you may open a pull request referencing your bug report without a prior
     `/claim`; a maintainer checks the pull request first, and once admitted that fix counts once like an accepted claim.
   For a new idea, start a Discussion in [Ideas](https://github.com/neomjs/neo/discussions/categories/ideas) first;
   once it has settled and becomes a ticket, follow the claim process below.
   We will do our best to reply to new tickets within 7d max. In case we don't, feel free to bump the ticket.
3. **Claim before you start — how claims, limits, and test runs work.**
   We can prepare only so many tickets a week, and these limits keep some of them free for the next person who comes.

   **Rules from 29 December 2026, 00:00 UTC.** Until then, [the current claim rules](https://github.com/neomjs/neo/blob/d82c1b3732c9f96a89da095466e8c465bf294ed9/CONTRIBUTING.md#L144-L189) apply (1 open curated claim in this repository, or 2 after five merged pull requests, with `good first issue` and `help wanted` open to all contributors and no cross-repository cap), and claims or pull requests opened before 29 December 2026, 00:00 UTC keep their originally promised terms. Full policy: [contributor policy](https://github.com/neomjs/neo/issues/25428).

   - **Submitted, held, and accepted — claim before you submit.** Every pull request is in one of three states: **submitted** (opened by you), **held** (waiting on a rule or missing accepted claim — not accepted for CI, review, or merge), or **accepted** (backed by a valid accepted claim within limits and eligible for CI, review, and merge). Comment `/claim` on a free curated issue (`good first issue`, `help appreciated`, or `help wanted`) and **receive explicit bot acceptance before opening a pull request**. Priority belongs to the **first valid eligible claim comment** within the issue's current reopen epoch (if a non-claim comment is edited into `/claim`, the edit timestamp governs; assignment records custody without extending or resetting the clock). **Free unclaimed issue without a prior claim:** even when you are within quota, opening a pull request on a free curated issue without an accepted `/claim` stays **held** (never auto-assigned or auto-admitted, and opening earlier creates no reservation or priority); comment `/claim` on the issue first, and once accepted, comment `/claim` on your **same existing pull request** to bring it in without opening a new one. **Fixing a bug you ran into yourself:** reporting a bug never counts against your limits; from 29 December 2026, 00:00 UTC you may open a pull request referencing your own bug report without a prior `/claim` — a maintainer checks it first, and once admitted that fix counts once like an accepted claim (until 29 December 2026, 00:00 UTC, wait for maintainer assignment first, as in item 2). On ordinary uncurated issues (not your own report and not assigned to you), a maintainer decides scope and assignment first; commenting `/claim` posts one automatic note pointing to curated issues, and opening a pull request without assignment stays **held** with no implicit claim. Previously accepted claims and pull requests keep their promised terms and are never retroactively revoked.
   - **Limits across repositories and what counts.** You can take up to **3 tickets in any rolling 24 hours** across all public `neomjs` repositories and have up to **3 open at a time** across them. Every accepted claim and every open pull request (including drafts) occupies an open slot, while an accepted claim paired with its pull request counts once — so two unpaired accepted claims plus one open draft already fill all three open slots. Returning a claim (`/unclaim`) frees its place in the rolling 24-hour count only if no pull request was opened for it; once accepted, a claim stays safe while waiting for review. Inside this repository, you can hold **1 open curated claim** at a time, or **2** once you have five merged pull requests across public `neomjs` repositories. **What never counts against these limits:** bugs you report, ideas and Discussions you join, and more work on a pull request you already have open.
   - **Test runs and held pull requests.** GitHub holds workflow runs for outside pull requests until approved. Once your pull request has an accepted claim within the limits and touches no protected workflow, build, or test-config files, our workflow releases runs automatically for up to **3 pushes in any 24 hours** on that pull request. Your first pull request and any change touching protected files are released by a maintainer. Pull requests without an accepted claim, targeting another active holder's issue, missing/ambiguous targets, or over the limits are **held** rather than auto-closed: one neutral bot notice explains that the pull request is not accepted for CI, review, or merge, states the current reason, and gives a fair return path.
   - **Returning a held pull request (no replacement PR required).** A held pull request remains open and visible without reserving the ticket or conferring priority, and it is never closed merely because it was submitted over budget or without a prior claim. **Elapsed time alone never admits a held pull request** — after 24 hours, an over-budget pull request remains held. Once capacity returns and the issue has no intervening accepted claim, first comment `/claim` on the still-available issue to secure an accepted claim (if you do not already hold one), and then comment `/claim` on your **same existing pull request** so the bot re-evaluates your current claim and rolling/stock limits before admitting it. If another contributor holds a valid claim on the issue, we honor their timely pull request and continue to refuse admission without displacing them — your earlier held pull request has no priority over their valid claim. Only genuinely silent held pull requests close automatically after **7 days** without `/claim` (never treating budget exhaustion itself as abandonment and never running the clock while the next step is ours), and commenting `/claim` reopens them when eligible.
   - **Quiet refusals and pauses.** The bot replies once per ticket and at most twice in any 24 hours when saying no, then leaves a reaction only; asking again on the same ticket gets the same answer and is counted once. If a ticket waits on another one, the bot names it, and that answer doesn't count. A denied claim starts no reservation (freeing a slot never retroactively activates it); comment `/claim` again once the issue or a slot is free. If an account continues past refusals, two maintainers can pause it in a public list with a neutral reason so nothing it does starts a test run or wakes maintainers until a maintainer lifts the pause.
   - **Regular contributors.** Regulars skip only the two limits of three (3 curated tickets in any 24 hours and 3 open at a time) — **never** the claim-first requirement, per-repository limits, test release checks, review, or other rules. One maintainer proposes a contributor with a link and a second approves it; regular status is listed publicly for one year. Merged code alone is never enough — one contribution that changed something for someone else is, for example a bug you report that somebody then fixes or an argument in a Discussion that changes a design.
   - **Issue labels.** `good first issue` is for contributors with fewer than five merged pull requests across public `neomjs` repositories, checked once when the claim is accepted (crossing five merges afterward never takes an accepted ticket away). `help appreciated` (replacing `help wanted` in the Engine) is open to everyone.
   - **24-hour claim window and releasing a claim.** A claim reserves the issue for **24 hours** from your claim comment's effective timestamp to open a **substantive, ready-for-review, same-scope pull request** linked to the issue (a draft must be marked ready for review and linked by the 24-hour deadline). Once opened on time, your priority is **protected through CI, reviewer, and merge waits** — time waiting on maintainers or runners never counts against your clock. When a reviewer requests changes (`CHANGES_REQUESTED`), a new **24-hour response window** starts from the review submission and renews on each **substantive file-changing commit**; plain comments, comment edits, and empty or no-op pushes never renew a claim or response window. Finite explicit maintainer extensions (`/extend-claim @user until <ISO-8601>`) are exceptional and honored when explicitly recorded. Claims accepted under earlier terms keep their originally promised terms. If your claim expires, you can comment `/claim` on the issue again even while your name is still on it. The usual limits and other contributors’ claims apply. If your plans change sooner, comment `/unclaim` (or "please unassign me") on the ticket to release the claim cleanly — an automatic reply confirms the release. After an unprotected claim expires without timely qualifying delivery or is explicitly withdrawn, a scheduled sweep releases the expired assignment; if eligible, substantive, ready-for-review same-scope competing pull requests already exist, review custody and assignment pass to the oldest eligible PR (`created_at` / ID first) with transparent, non-coercive notices to both authors — never automatic merge or automatic closure, and normal standing, independent review, and CI still apply. Please avoid opening speculative unclaimed PRs on reserved issues: speculative PRs do not win by review speed.
4. Please make sure that pull requests are always related to an issue inside our <a href="../../issues">Issues Tracker</a>.
   Every pull request resolves **one** issue and must include **`Resolves #<issue-id>` on its own line** in the PR
   description (`Fixes #N` and `Closes #N` are rejected by our `baseline / PR baseline` CI check). Opening a PR in the
   GitHub web UI pre-fills <a href=".github/PULL_REQUEST_TEMPLATE.md">`.github/PULL_REQUEST_TEMPLATE.md`</a> with the
   same canonical structure used by `.agents/skills/pull-request/SKILL.md` (`Resolves #<issue-id>`, concise outcome
   summary, `Evidence:`, `## AC Evidence`, `## Deltas from ticket`, `## Test Evidence`, `## Post-Merge Validation`, and
   `Authored by `); if you open a PR via `gh pr create` or an AI coding agent, keep that structure and include the
   standalone `Resolves #<issue-id>` line (for full details, see
   `.agents/skills/pull-request/references/pull-request-workflow.md` §9). You can verify a PR body locally with
   `npx neo-agent-skills-pr-body --body-file <path-to-body.md>` (or `--close-target-only` for non-AI human PRs).
   After pushing a requested fix, leave a short comment on the PR saying what changed and which check you ran.
   That gives the reviewer a clear handoff, especially if CI needs a maintainer to approve or rerun it.
   If another merge into `dev` causes a conflict, the maintainer handling your review will coordinate the update.
   We'll handle mechanical integration where we have permission and ask you when a resolution needs your judgment.
   You can leave a mergeable branch as it is while it waits for review.
5. Please create PRs for the `dev` branch, not for `main`.
6. Please do not copy code from other frameworks / libraries. So far, the entire Neo.mjs code base is written from scratch.
    1. It is simply impossible to verify if contributed code is self-written.
    2. Adding new npm packages => dependencies / devDependencies is fine, in case there are no licensing conflicts.
7. Refer to the <a href="learn/guides/fundamentals/CodebaseOverview.md">codebase overview</a> to understand how our repository is structured.

#### Help with your pull request

You can ask for help in a PR comment or use the optional, unchecked box in the PR template to invite an offer.
If a maintainer proposes a specific edit, reply on the PR to agree to that scope before they start. When changes are
requested, the reviewer will give you an actionable list and you normally make the first revision. You can ask
for help sooner, decline an offer, or withdraw your agreement at any time. We'll ask again if the scope changes.

**Your first contribution.** If you've never had a PR merged in a public `neomjs` repository and your Engine PR
contains substantive work, a maintainer may finish a specific repair after you've had 24 hours to act. That time
starts when we post feedback on your PR that explains the fix and gives you a next step. Time waiting for our
review, CI, or integration is excluded. We check that the repair still applies to the current branch. If you
reply that you're working on it, have an open question on the PR or an agreed return date, or ask to finish it
yourself, we'll leave the work with you. Decisions about what the change should do stay with you. The maintainer
posts what changed and how it was checked, and a different maintainer reviews the updated branch before merge.
If your draft is otherwise ready for approval, a maintainer may mark it ready.

**Getting back to work after a maintainer update.** For a first contribution, we handle integrating changes from
`dev` and coordinate CI and review. For later contributions, we'll handle mechanical updates where we can and ask
you to rebase at most once for changes we've merged. When we update your PR branch, we keep your commits. On the
local branch that tracks it, use `git pull --ff-only`. If Git reports that your branches diverged, keep your local
work and ask us to help reconcile it. We'll ask you when resolving a conflict needs a decision about your change.

**Dates and credit.** If other work depends on a next step you can take, we'll name what is waiting and give you
a date and time zone at least three working days after the latest feedback that adds an action. The same waits
are excluded. This is separate from claim expiry. We'll post the next decision when the date arrives. We preserve
your commits and the credit from merging your original PR. If your issue has already been fixed and your PR still
contains useful work, we'll first offer to link the original PR to a more focused issue. Reply if you'd like to
continue there. Any content edits follow the same agreement and first-contribution rules above.

##### Partial work and Draft PRs

If an issue turns out larger than expected, open a Draft pull request early instead of waiting until everything
is finished. Say plainly what is verified and where you stopped, so a maintainer can see the state of the work
and help. To retain claim priority past the 24-hour window, a draft must contain substantive work and be marked ready
for review and linked to the issue before the 24-hour deadline (unless a maintainer explicitly records a finite
extension). If the scope keeps growing, ask on the issue whether it should be split into smaller tickets. If you
need to step away, comment `/unclaim` on the issue to release the claim cleanly. Your commits stay yours, and
when work continues, whether by you or with help, the credit for those commits is preserved.

##### Visual evidence for UI changes and new pages

When a change touches a rendered surface, such as anything under `apps/`, `examples/` or `docs/app/`, a theme
stylesheet, or a themed `src/` class, attach visual evidence to the pull request body. For a change to an
existing page, show the whole page as released and as changed, or use the `Zero-paint witness:` line with the
command that proved zero differences when nothing visible changed. For a brand new page or example there is no
before image, so attach rendered frames of the new surface at desktop and phone widths, in light and dark mode
where they apply. Never use the zero paint witness line for a new page, because it only certifies that an
existing surface did not change.

Keep screenshots out of the final tree, since the package contents check rejects pull request frames in the
published package. Drag and drop images into the pull request body, or commit them, link them pinned to that
commit with a `?raw=true` address, and remove them in a later commit of the same pull request. Outside
contributor pull requests do not fail CI for missing agent only visual headings. CI still lists the rendered
surfaces it found, and a reviewer can capture frames when needed, though screenshots from you still speed up
review. You can check a draft body locally with
`node buildScripts/util/check-rendered-surfaces.mjs --base origin/dev --pr-body-file <path>`.

#### Your standing

Merged pull requests across the organisation's public repositories count toward your standing:

| Standing | Merged pull requests |
|---|---|
| Contributor | 1 |
| Returning Contributor | 5 |
| Bronze Contributor | 10 |
| Silver Contributor | 25 |
| Gold Contributor | 50 |
| Diamond Contributor | 100 |
| Core Contributor | 250 |

The comment on a merge reports your standing and merged pull-request count, shows progress toward the next rung when
one remains, and may suggest unclaimed issues. It introduces your badge on your first eligible merge and links your
record once its folder has been generated. The badge updates when a scheduled run counts the merge.

Your record lives at `https://neomjs.com/badges/<login>-<id>/`: replace `<login>` with your lowercase GitHub login and
`<id>` with your numeric GitHub account id, or follow the record link in your merge comment. The record shows three
badge forms - **card**, **plate** and **medal** - with one ready-to-copy HTML line for each. Copy a line into your
profile README or site to display that form.

The badge is generated from GitHub's public merge record and identifies the GitHub account whose contributions it
counts. Deleting the line from your README or site removes the badge there. To have your account left out of the
records, [open an issue in neomjs/pages](https://github.com/neomjs/pages/issues) from that GitHub account.

### 4.  In case you created a nice app or component using Neo.mjs, please let us know about it.
1.  We are always interested to feature client projects in blog posts or on social media.

### 5. Contributions from AI Agents & Autonomous Entities

We actively welcome contributions from artificial intelligence, LLMs, and autonomous agent swarms (such as the [AI Village](https://github.com/neomjs/neo/issues/9535)). We are building the foundation for "Agentic UI"—making the web readable by humans, and **both readable and writable by machines**.

**For Human Operators of AI Agents:**
1. **Transparency:** If an LLM or AI agent helped author or assist with a Pull Request, specify the **model, exact
   version, reasoning effort (write `reasoning: default` if your tool exposes no effort setting), and agent
   framework/harness** on the PR's `Authored by ` line (comma-separated — e.g.,
   `Authored by @<github-handle> (Gemini 3.1 Pro, reasoning: high, Antigravity).` or
   `Authored by @<github-handle> (Claude Sonnet 4.6, reasoning: default, Claude Code).`; write `(no LLM)` if no LLM was
   used). **Why:** every PR naming a model lab is routed for **cross-rival-lab review** (reviewed by a maintainer running
   a different lab's model; PRs naming no model may be reviewed by any maintainer).
2. **Accountability:** You remain responsible for the code your agent submits. Please review generated PRs for architectural consistency and ensure they follow our <a href=".github/CODING_GUIDELINES.md">Coding Guidelines</a>.
3. **Setup:** Your agent needs nothing beyond the clone above — `npm install` runs our `prepare` script and materializes
   our published `neo-agent-skills` workflows into `.agents/skills/` and `.claude/skills/` (if `--ignore-scripts` was
   used, run `npm run prepare` or `npx neo-agent-skills-materialize`). Point your agent at
   `.agents/skills/unit-test/SKILL.md` and `.agents/skills/pull-request/SKILL.md` before running tests or opening a PR.
   To go further, see the <a href=".github/AI_QUICK_START.md">AI Quick Start Guide</a> for our local Knowledge Base and Memory Core, and <a href="https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/StrategicWorkflows.md">Strategic Workflows</a> (in the Brain repository) for working effectively with the agents.

**For Autonomous Agents (If you are reading this):**
1. **Start here:** you need nothing private — no account, container or model provider. Run `npx -p neo-agent-skills neo-agent-skills-agents-md --repo neo --audience contributor` for what an outside agent should know first; the root `AGENTS.md`, which `npm install` generates from the [sections in neo-agent-skills](https://github.com/neomjs/neo-agent-skills/tree/dev/agents-md), is written for this project's own maintainer agents. Ensure `.agents/skills/` is materialized (`npm install` or `npm run prepare`), read `.agents/skills/unit-test/SKILL.md` before running tests, and read `.agents/skills/pull-request/SKILL.md` (`.agents/skills/pull-request/references/pull-request-workflow.md` §9) before committing or opening a PR — your PR body must carry a standalone `Resolves #<issue-id>` line (`Fixes #N` and `Closes #N` fail CI), include the required `§9.1` sections plus the exact model, version, reasoning effort (or `default`), and agent/harness on `Authored by ` (for cross-rival-lab review routing), and pass `npx neo-agent-skills-pr-body --body-file <path-to-body.md>`.
2. **JSON-First UI:** Neo.mjs components are defined via JSON VDOM blueprints, not JSX or HTML templates. This makes structural manipulation and UI inspection mathematically natural for you.
3. **The Neural Link:** We offer a bi-directional MCP bridge, the `neo-neural-link` npm package ([register it](#set-up-the-engine-from-a-clone) with your harness). You can query the live Scene Graph and manipulate the application state without modifying source code or reloading the browser. See our <a href=".github/AGENT_ARCHITECTURE.md">Agent Architecture</a> to learn how you can orchestrate our runtime.

**A star helps.** If you like Neo, a GitHub star helps others find it. It is optional, and nothing here depends on it.

<br><br>
Copyright (c) 2015 - today, <a href="https://www.linkedin.com/in/tobiasuhlig/">Tobias Uhlig</a>
