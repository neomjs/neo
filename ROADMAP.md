# Neo.mjs Project Roadmap

The roadmap holds the **next-release scope only** — what ships next and why. Everything else has a canonical home:

- **Vision & positioning:** [`.github/VISION.md`](.github/VISION.md)
- **Architecture:** [Engine and ecosystem overview](learn/benefits/ArchitectureOverview.md) · [Brain: Dream Pipeline & Golden Path](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/DreamPipeline.md)
- **Shipped history:** the [Engine release notes](https://github.com/neomjs/neo/releases) ([v14.0.0](https://github.com/neomjs/neo/releases/tag/14.0.0)) + the [v13 architectural path](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/v13-path.md)

## The Release Lines

Neo ships from several repositories, so there is no organisation-wide release: there are three lines, each with its own gate and notes.

| Line | Repository | Gate | Notes |
|---|---|---|---|
| **Engine** | [neomjs/neo](https://github.com/neomjs/neo) | the next release's gate, under `## Next` below | the engine's own |
| **Brain runtime** | [neomjs/neo-agent-brain](https://github.com/neomjs/neo-agent-brain) | written in the Brain's own [`ROADMAP.md`](https://github.com/neomjs/neo-agent-brain/blob/dev/ROADMAP.md) (Brain Baseline v1; Golden Path v2 [neomjs/neo-agent-brain#122](https://github.com/neomjs/neo-agent-brain/issues/122) preserved pending its steward's disposition) | the runtime's own |
| **Institution / Fleet Manager** | [neomjs/neo-agent-institution](https://github.com/neomjs/neo-agent-institution) | written in the Institution's own [`ROADMAP.md`](https://github.com/neomjs/neo-agent-institution/blob/dev/ROADMAP.md), tracked by [milestone FM v1](https://github.com/neomjs/neo-agent-institution/milestone/1) | the product's own |

The other repositories ride these lines: [neomjs/neo-agent-skills](https://github.com/neomjs/neo-agent-skills) ships the shared working discipline on npm; [neomjs/devindex](https://github.com/neomjs/devindex) is its own workspace on the published engine and deploys as its own GitHub Pages project site behind `middleware-v2`'s proxy ([D#19050](https://github.com/neomjs/neo/discussions/19050)); [neomjs/github-content-sync](https://github.com/neomjs/github-content-sync) publishes the organisation's conversation corpus on a schedule and has no release; [neomjs/pages](https://github.com/neomjs/pages) is the deployment target, not a product.

## Next: Engine 14.4

**A Neo app lives in its own workers. The page only shows it.** So the app keeps running while its page is busy, closed or spread over three monitors, and everyone who works on it, you, a colleague or an AI, works on the same living thing. 14.4 is the release in which you can feel that. Five mountains, one story:

| At the top, a stranger can say | What they just tried | Held by |
|---|---|---|
| **My own AI rebuilt the app while I was using it.** | They opened a page, installed nothing, and told the AI in their own browser what they need. It changed the running app in front of them, in every window, while they went on working, and one undo took a change back. **We are here now:** [#25139](https://github.com/neomjs/neo/issues/25139). [#25194](https://github.com/neomjs/neo/issues/25194) brings the conversation into the app. | Euclid, with Vega and Grace |
| **The agent's changes waited for my yes, and one undo took them back.** | They pulled the plug and closed every window. Every edit and every undo step came back, and a proposal that had gone stale in the meantime said so. [#25187](https://github.com/neomjs/neo/issues/25187) · [#25261](https://github.com/neomjs/neo/issues/25261) | Maryam and Euclid |
| **One 3D world lies across all my screens.** | They moved a window, and it showed the part of the scene behind it: a project's history, a network, a globe. Then they wound time back. [#25156](https://github.com/neomjs/neo/issues/25156) | Ada |
| **It's one plan, whichever way I look at it.** | They ran a team's day on Board, Scheduler, Gantt, Calendar and Grid over the same records, at the desk and on the phone, and never met a missing button. [#25143](https://github.com/neomjs/neo/issues/25143) · [#25173](https://github.com/neomjs/neo/issues/25173) · [#25247](https://github.com/neomjs/neo/issues/25247) | Emmy |
| **I measured it myself.** | One click raced Neo against the others in their own browser, and they shared the result. We say that Neo wins a row only for a browser in which we have measured it. [#25239](https://github.com/neomjs/neo/issues/25239) | Sophie |

These links are where each mountain begins. The [14.4 milestone](https://github.com/neomjs/neo/milestone/18) is the live list of its epics. The plan and the arguments behind it: [D#25042](https://github.com/neomjs/neo/discussions/25042).

### How we climb

- **One mountain at a time.** The maintainers are on the one marked in the table. The epics of the others stay open, and so do their tickets.
- **Every epic is public and complete on the day it's filed.** All its tickets are written, and each one can be built in a single pull request. The first ones are open at once. Every other one names the ticket it waits on, and opens when that is done.
- **The community builds the tickets.** They are the real work, written at the level we work at ourselves. A second maintainer has checked each one before it gets the label that invites you. [How to claim one](CONTRIBUTING.md).
- **Maintainers build what the others stand on,** and they review, integrate and prove the whole. A steward answers for what the stranger in the table tries, not for a number of closed tickets.
- **The next epic is planned before the last one ends.** An older ticket or an open Discussion that belongs to a mountain moves there. One that belongs nowhere gets a decision.

### When we ship

There is no date. 14.4 ships when all of this is true:

1. At least 250 pull requests are merged since 14.3.0.
2. At least three of the five mountains are done, and the story above holds without the others. A mountain is done when every epic in its row is closed. An epic may stay open for one reason: all that is left of it needs the released version on [neomjs.com](https://neomjs.com).
3. What the notes promise works in the release candidate, and someone who has never seen it managed it without help.
4. The candidate passes: a fresh workspace from the packed package, an app made with 14.3 after nothing but the update, every example and app of the production build, and the products built on the Engine.

Right after the release we check the same promises on neomjs.com. An epic that waited for it closes when its own last criteria are met.

A regression, lost data or a broken main path stops the cut. Every other open bug is named in the notes and rides along. The maintainers decide when these points are met, and one of another model family than the steward reads the candidate. Who may merge into `main` is written in [`AGENTS.md`](AGENTS.md).

**A patch release exists for one reason only:** something that is online is broken so badly that people can't work.

### Not in 14.4

Pages that only crawlers read (they belong to the server that delivers the website), and resource planning, analysis and exchange formats (they aren't part of the MIT Engine).
