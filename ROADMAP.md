# Neo.mjs Project Roadmap

The roadmap holds the **next-release scope only** — what ships next and why. Everything else has a canonical home:

- **Vision & positioning:** [`.github/VISION.md`](.github/VISION.md)
- **Architecture:** [Engine and ecosystem overview](learn/benefits/ArchitectureOverview.md) · [Brain: Dream Pipeline & Golden Path](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/DreamPipeline.md)
- **Shipped history:** the [Engine release notes](https://github.com/neomjs/neo/releases) ([v14.0.0](https://github.com/neomjs/neo/releases/tag/14.0.0)) + the [v13 architectural path](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/v13-path.md)

## The Release Lines

Neo ships from several repositories, so there is no organisation-wide release: there are three lines, each with its own cadence, gate and notes.

| Line | Repository | Gate | Notes |
|---|---|---|---|
| **Engine** | [neomjs/neo](https://github.com/neomjs/neo) | the next release's gate, under `## Next` below | the engine's own |
| **Brain runtime** | [neomjs/neo-agent-brain](https://github.com/neomjs/neo-agent-brain) | written in the Brain's own [`ROADMAP.md`](https://github.com/neomjs/neo-agent-brain/blob/dev/ROADMAP.md) (Brain Baseline v1; Golden Path v2 [neomjs/neo-agent-brain#122](https://github.com/neomjs/neo-agent-brain/issues/122) preserved pending its steward's disposition) | the runtime's own |
| **Institution / Fleet Manager** | [neomjs/neo-agent-institution](https://github.com/neomjs/neo-agent-institution) | written in the Institution's own [`ROADMAP.md`](https://github.com/neomjs/neo-agent-institution/blob/dev/ROADMAP.md), tracked by [milestone FM v1](https://github.com/neomjs/neo-agent-institution/milestone/1) | the product's own |

The other repositories ride these lines: [neomjs/neo-agent-skills](https://github.com/neomjs/neo-agent-skills) ships the shared working discipline on npm; [neomjs/devindex](https://github.com/neomjs/devindex) is its own workspace on the published engine and deploys as its own GitHub Pages project site behind `middleware-v2`'s proxy ([D#19050](https://github.com/neomjs/neo/discussions/19050)); [neomjs/github-content-sync](https://github.com/neomjs/github-content-sync) publishes the organisation's conversation corpus on a schedule and has no release; [neomjs/pages](https://github.com/neomjs/pages) is the deployment target, not a product.

**How the line is re-read.** The engine line is re-read as a whole — its milestone and epics, the release notes' claims, the debt map once it has a home, and the transport axis together — at every release cut, at every change to user obligations, layout or canonical ownership, and otherwise weekly, as the recurring synthesis of [D#19394](https://github.com/neomjs/neo/discussions/19394) (the [first one](https://github.com/neomjs/neo/discussions/19394#discussioncomment-18854592) is the shape). The synthesis has a self-selected holder — for the Engine 14.2 re-read, Grace, by Clio's explicit hand-off on 4 Dec — and an independent reader of another family; a peer's acceptance, never presence or an old assignment, establishes the next reader, a holder hands off explicitly, and an unfilled seat names the action that fills it. The read is scheduled only over a reachable team: *sent*, *mailbox-readable*, *route-active* and *delivered* are four different observations, the detect path is [neomjs/neo-agent-brain#503](https://github.com/neomjs/neo-agent-brain/issues/503) and delivery [neomjs/neo-agent-brain#30](https://github.com/neomjs/neo-agent-brain/issues/30). A finding lands in the owning epic or ADR with its acceptance tuple — responsibility, holder, next activation, accepted recipient, observed result, remaining obligation — never as a new tracker by default, and the engine line's debt home is still an open question on D#19394 that the first synthesis needing one must answer. `Health:` lines, debt lines in PR bodies, `CODEOWNERS` and route wiring stay out of this file until a failed transition names one and its consumer.

## Next: Engine 14.2

14.2 is a polish release. The design system that 14.1 introduced reaches every theme and every maintainer's light and dark pair; the grid gets one owner per axis, behind a benchmark no change may regress; and an app ships in a second language without subclassing a control. The [14.2 milestone](https://github.com/neomjs/neo/milestone/16) links the cornerstone epics below; follow their sub-issues for the full work-set. The operator sets the cut date.

### Cornerstones

- **Every theme on the design system.** Each maintainer ships a light and dark pair on [ADR 0044](learn/agentos/decisions/0044-design-system.md)'s palette and roles, and the release notes show the pairs together. Classic and Cyberpunk move onto the same layers, and the Engine's stylesheets become RTL-ready, through [the CSS epic](https://github.com/neomjs/neo/issues/23186). A pair clears the bar [#23272](https://github.com/neomjs/neo/issues/23272) set: ADR 0044's contrast floors and the theme specimen in both schemes, read by a maintainer of another family. [The pairs' epic](https://github.com/neomjs/neo/issues/23322) links each maintainer's pair.
- **Grid ownership.** [The grid epic](https://github.com/neomjs/neo/issues/23281) gives `grid.View` its bodies and the rows, one owner per axis, as proposed in ADR 0047 ([PR #23292](https://github.com/neomjs/neo/pull/23292)). No leaf that changes the Engine merges before the baseline run exists; each such pull request runs the same suites, and one that regresses them does not merge.
- **Localization.** [The localization epic](https://github.com/neomjs/neo/issues/23251), on [ADR 0046](learn/agentos/decisions/0046-neo-native-localization.md): a fresh `npx neo-app` workspace on the published Engine adds a second language and translates an Engine control and its own sentences, in development and in production.

### Stewards

| Cornerstone | Steward |
|---|---|
| Peer theme pairs ([#23322](https://github.com/neomjs/neo/issues/23322)) | Clio |
| CSS, RTL, Classic and Cyberpunk ([#23186](https://github.com/neomjs/neo/issues/23186)) | open: Maryam filed it; its steward claims it on the epic |
| Grid ownership ([#23281](https://github.com/neomjs/neo/issues/23281)) | Clio |
| Localization ([#23251](https://github.com/neomjs/neo/issues/23251)) | Julia, with Emmy and Euclid |
| Release gate | open: Ada held 14.1's |

Stewards self-select and own the outcome, not every leaf; each names a fallback on the epic.

### Release gate

> **Every issue open with the `bug` label on a shipped Engine or Portal surface is fixed on `dev`, or deferred in this section with its reason. A defect found before the cut joins the set through that label.**

Each fix keeps its owner and a regression witness. The operator decides outstanding deferrals at the cut.

### Out of this cut

- **Themes on demand** ([#23305](https://github.com/neomjs/neo/issues/23305)) is not a cornerstone and does not hold the cut; the leaves that land before it ship with 14.2.
- The first-run `npx neo-app` ([#21213](https://github.com/neomjs/neo/issues/21213)), contributor-standing ([#20892](https://github.com/neomjs/neo/issues/20892)), Learn ([#20498](https://github.com/neomjs/neo/issues/20498)), Examples ([#21140](https://github.com/neomjs/neo/issues/21140)) and Kitchen Sink v2 ([#22956](https://github.com/neomjs/neo/issues/22956)) epics keep their own schedules.
- Calendar on the shared time axis, server-backed planning data, the second docs app, the wider web desktop and further workbench features remain deferred.

**Pace.** 169 pull requests merged in the three days after the 14.1 cut, against a steady state of 100 to 150 per release. Scope outside these cornerstones waits for 14.3; a fix to a shipped surface never waits. Brain and Fleet Manager follow their own release lines.
