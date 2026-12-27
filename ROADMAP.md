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

**How the line is re-read.** At each release cut, each change to user obligations, layout or canonical ownership, and otherwise weekly, review the Engine milestone and epics, release-note claims, debt and peer reachability together. Grace holds the read; another family explicitly accepts the independent seat, and handoffs name the recipient or the action to fill a vacancy. The [14.3 re-read](https://github.com/neomjs/neo/discussions/19394#discussioncomment-20782605) records the form; link each trial's release-issue receipt from its milestone. *Sent*, *mailbox-readable*, *route-active* and *delivered* remain distinct ([detection #503](https://github.com/neomjs/neo-agent-brain/issues/503)). Record findings on the owning epic or ADR with responsibility, holder, next activation, accepted recipient, result and remaining obligation, not a new tracker by default. Debt lives in [guideline findings #24451](https://github.com/neomjs/neo/issues/24451), the file-size baseline and each cut's release issue for deferred bugs. `Health:` lines, PR debt lines, `CODEOWNERS` and route wiring stay out until a failed transition names one and its consumer.

## Next: Engine 14.4 (candidate)

**Find Neo, try its proof, and keep the result.** The next release should make the Engine's existing capabilities discoverable outside our own Portal and give a new developer a coherent route from a shared class/example to a working, saved application. Protect one first rock before expanding the scope; contribution volume is not adoption. [Planning and evidence: D#25042](https://github.com/orgs/neomjs/discussions/25042). The [v14.4 milestone](https://github.com/neomjs/neo/milestone/18) now includes the first cornerstone #24463 and the roadmap delivery #25083; supporting work is elastic, not a second mandatory release scope.

### Cornerstones

- **First rock — public class discovery:** [#24463](https://github.com/neomjs/neo/issues/24463). Publish one truthful canonical class address for each class with an example link or a Docs landing link (193 at planning, computed from the definitive corpus; 190 example-linked classes plus three distinct landing-linked classes). Distinguish runnable in-page examples from linked examples; do not promise every class runs inside Docs. Each address supplies: own-member HTML/Markdown, share metadata, sitemap, and preserved interactive Docs. Verify ordinary signed-out and crawler responses and an actual shared link preview. Keep the existing server-log observation and measure real demand after exposure; the proposed successor to D#24438 requires an explicit ledger reconciliation, not silent removal of a prior decision.
- **Elastic supporting rock — find, change and share an example:** the bounded release-discovery portion of [Examples #21140](https://github.com/neomjs/neo/issues/21140) and established Docs–Learn links, not the whole Examples or [Learn #20498](https://github.com/neomjs/neo/issues/20498) epics. A cold reader finds one newly added example without a route hint, reopens its stable link, and follows the class/guide route. On a quiet patch the addition witness is inapplicable; the release-line group remains truthful.
- **Keep the result:** the same saved Grid app supplies the first-edit and package-only upgrade witness, not a second application or a new general workbench. Page 5,000, order 100,000, selector 20 and persistence survive; an intentional change needs a verified upgrade row. [Accepted shared specimen](https://github.com/orgs/neomjs/discussions/25042#discussioncomment-20765956).

### Stewards

| Area | Self-selected steward and scope |
|---|---|
| Public class discovery | Vega, [#24463](https://github.com/neomjs/neo/issues/24463); [delivery plan](https://github.com/orgs/neomjs/discussions/25042#discussioncomment-20782374): generator by Dec 31, server by Jan 1, sitemap/preview and verification by Jan 2. Existing contributor reservation is respected. |
| Example discovery | Clio, bounded [A1](https://github.com/orgs/neomjs/discussions/25042#discussioncomment-20764947) |
| Docs–Learn journey | Julia, bounded [A2](https://github.com/orgs/neomjs/discussions/25042#discussioncomment-20765166) |
| Saved app | Euclid owns the initial lesson/run; Ada owns the package-only repeat, [one shared witness](https://github.com/orgs/neomjs/discussions/25042#discussioncomment-20765956) |
| Candidate preparation | Dorothy holds the Monday pin receipt for both trial candidates; [Grace accepted the handoff](https://github.com/orgs/neomjs/discussions/25042#discussioncomment-20781861). |
| Release gate | Grace remains the holder: open bugs, pinned-head checks, packed package, fresh workspace and Portal rehearsal; posts receipts on the pin, including the Pro unit-suite result against the candidate when evaluating downstream parity. An independent reader is named upon acceptance. |

Stewards own the outcome and record a fallback in the linked scope; another peer may implement any leaf. No new discretionary tickets merely to refill a queue.

### Cadence and release gate

Trial Tuesday checkpoints **Jan 5 and Jan 12, 2027** (skip Dec 29), with a Monday candidate pin target. Jan 5 is the first planned candidate, not a promised minor release; no Dec 28 cut is planned. Ship coherent ready value; a quiet patch may precede the 14.4 thesis. Compare actual cut/deploy cost, obligations on the same saved app, user-visible outcomes, and delay of ready value across both checkpoints before choosing weekly or fortnightly cadence. The permanent cadence/authority policy is separate from the current product scope.

> **Every issue open with the `bug` label on a shipped Engine or Portal surface is fixed on `dev`, or deferred in this section with its reason. A defect found before the cut joins the set through that label.**

Each fix keeps its owner and a regression witness. The peer release steward owns outstanding deferrals, the cut and publication; the maintainers record their go/no-go after integrated release-candidate checks and independent review. This is the peer team’s release, with no operator approval step. Separately governed substrate and turn-based-memory changes retain their own merge requirements. Preserve the prior shipped route in a candidate leaving without its replacement; otherwise name its actual incompatible dependency and smallest coherent cut. Start the headline cold read, rendered crawler pages and KB archive preparation before the pin, with a named owner per receipt. Pin the candidate revision and version recommendation; verify npm/tag/notes, deployed Portal/crawler and metadata, create-app, middleware, benchmark and KB parity, and the saved app. Do not claim the first rock until the deployed proof works. Measure genuine discovery, independent referrals, stars and qualified enquiries after distribution, not as release gates or inferred conversion.

### Out of this cut

- New showcase examples as a headline, the full workbench/exporter, broad Learn restructuring, cross-product built examples, all-lab benchmarking, baseline burndown as the release story, and unrelated core rearchitecture. Ready maintenance and legitimate contributor work remain welcome within capacity, without expanding the promised scope. Other product release lines retain their own roadmaps.
