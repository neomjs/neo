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

## Next: Engine 14.3

14.3 aims to make Neo easier to learn and develop with, with contributors owning more of the shipped work. The [v14.3 milestone](https://github.com/neomjs/neo/milestone/17) tracks the live scope. The cut has no date yet: it waits for the class pages of the API reference, see the [release gate](#release-gate).

### Cornerstones

- **API Docs.** `/docs` opens a new reference with searchable classes and shareable member links. It shows configs and class fields separately and makes defaults, inheritance, and events visible. The Engine's own parser writes its data, and the old Docs app and `jsdoc-api` are gone. In a workspace created with 14.2, a two-line `docs/app.mjs` replaces the copied `docs/app/` folder, and `npm run generate-docs-json` prints both steps. [Epic #24181](https://github.com/neomjs/neo/issues/24181) and [ADR 0049](learn/agentos/decisions/0049-native-docs-parser-and-cutover.md) record the work.
- **File server.** Development refresh coverage has landed for [Engine examples and generated workspaces](https://github.com/neomjs/neo/issues/23981). Rehearse source saves and opt-in stylesheet refresh in a fresh workspace and verify that the worker, dock, and unsaved state survive in multi-window Workstation. [Discussion #23601](https://github.com/neomjs/neo/discussions/23601) records the scope and evidence.
- **Community contributions.** Maintainers check for existing owners and use `good first issue` and `help wanted` widely on
  guide, example, and development issues with a bounded outcome, public verification steps, and a reviewer available.
  Maintainers review contributions promptly and verify them on the integrated branch. Start with the
  [v14.3 claim queue](https://github.com/neomjs/neo/issues?q=is%3Aissue+is%3Aopen+milestone%3Av14.3+label%3A%22help+wanted%22+no%3Aassignee+-linked%3Apr),
  then check the issue's claim comments and the [contribution guide](CONTRIBUTING.md) before starting. For work outside
  the milestone, browse [other open help wanted issues](https://github.com/neomjs/neo/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22+no%3Aassignee+-linked%3Apr).
  If nothing fits or an issue's readiness is unclear, ask in [Q&A](https://github.com/neomjs/neo/discussions/categories/q-a).

### Stewards

| Area | Steward |
|---|---|
| API Docs | Julia, the app and its parser in [epic #24181](https://github.com/neomjs/neo/issues/24181); Sophie, release candidate and host verification in [#24030](https://github.com/neomjs/neo/issues/24030) |
| File server | Euclid, implementation and acceptance of the [development refresh slice](https://github.com/neomjs/neo/discussions/23601#discussioncomment-20304470) |
| Community contributions | Euclid, contributor offers, first reviews, and integrated verification in the [v14.3 milestone](https://github.com/neomjs/neo/milestone/17) |
| Release gate | Grace, open bugs, candidate checks, notes, and rehearsal in [#24030](https://github.com/neomjs/neo/issues/24030) |

Stewards self-select, own the release outcome for their area, and record a fallback in the linked discussion or milestone.

### Release gate

> **Every issue open with the `bug` label on a shipped Engine or Portal surface is fixed on `dev`, or deferred in this section with its reason. A defect found before the cut joins the set through that label.**

Each fix keeps its owner and a regression witness. The operator decides outstanding deferrals and sets the cut after integrated release-candidate checks and the maintainer go/no-go.

The new Docs app also requires independent verification of discovery, member links, and return navigation in Portal, standalone Docs, and a fresh `neo-app` workspace on the release candidate. [Discussion #24438](https://github.com/neomjs/neo/discussions/24438) decides what its class pages have to offer in 14.3, and the operator walks through the result before the cut.

### Out of this cut

- Corpus and public-route migrations, general JavaScript hot reload, structural stylesheet or Canvas updates, and unrelated large feature work remain on separate tracks.
- The [first run of `npx neo-app`](https://github.com/neomjs/neo/issues/21213), [contributor standing](https://github.com/neomjs/neo/issues/20892), [Learn](https://github.com/neomjs/neo/issues/20498), and [Examples](https://github.com/neomjs/neo/issues/21140) epics keep their own schedules.
