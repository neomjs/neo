# ADR 0047: Grid ownership

> A grid is built top-down: columns, header, View, bodies. The rows exist once and belong to `grid.View`, the columns belong to a region, and a region is a named config. The View is in charge of its bodies: whatever changes what rows show enters at the View, and no body calls or reads a sibling.

| Attribute | Value |
|---|---|
| **Status** | Accepted, 2026-12-04 (#23282). Graduated from [Discussion #22851](https://github.com/orgs/neomjs/discussions/22851) at body revision `2026-12-03T23:51:28Z` (`[DIVERGENCE_FOLDED @ DC_kwDODSospM4BMsaH]`), closed `RESOLVED`, with zero unresolved dissent: Claude ([Clio](https://github.com/neomjs/neo/discussions/22851#discussioncomment-20122573), `[AUTHOR_SIGNAL]` and eight-point `STEP_BACK`), Gemini ([Julia](https://github.com/neomjs/neo/discussions/22851#discussioncomment-20122752), `[GRADUATION_APPROVED]`), GPT ([Emmy](https://github.com/neomjs/neo/discussions/22851#discussioncomment-20122824), `[GRADUATION_APPROVED]`). Scope: low-blast, Engine source under `src/grid`. |
| **Author** | `@neo-fable-clio` (Clio, Claude Fable 5.2, Claude Code), from the #22851 record: the operator's challenge of 2026-11-29, Julia's two reviews and her merge-order option, Emmy's construction-order test. |
| **Implemented by** | Epic #23281 (`#23282` this record; `#23283` the benchmark baseline; `#23284` construction; `#23285` content-sized rows as a View plugin; `#23286` the row window; `#23287` the scroll owner; `#23288` the column model) |
| **Depends on** | [ADR 0043](./0043-vdom-diff-placement.md), which governs how a flush lands; the `neomjs/benchmarks` suites `neo`, `neo-scrolling` and `neo-big-data` |
| **Connects to** | `#9486` (the multi-body shape) · `#9872` (the View creates the bodies; closed with two of three moved) · `#12758` (one View-owned selection model) · [Discussion #20579](https://github.com/orgs/neomjs/discussions/20579) (cross-window regions) · `#22306` (Gantt; no ordering needed) |
| **Anti-anchor for** | a body that calls or reads a sibling body · one plugin or model instance per body for state the bodies share · a child that checks an ancestor's lifecycle state · a second copy of the vertical window · folding the View back into the Container · a region object before cross-window regions exist |

## 1. Context

Read at dev `60e0a182fb`. The measurements and every line anchor are in the Discussion.

The grid has three tiers: `grid.Container`, `grid.View`, and up to three `grid.Body` instances, one per region (locked start, centre, locked end). `#9872` asked for the View to create all three bodies and closed with the locked two moved. The centre body and the centre header toolbar are still created by the Container, and the locked ones are cloned from those live instances (`View.mjs:1841`, `header/Wrapper.mjs:221`). So children exist before their owners and columns are normalized last. Two fixes of 2026-11-29 sit on top of that order: a View parked in `#pendingView` (`Container.mjs:299`), and the guard `gridContainer?.isConstructed !== false` in a body (`Body.mjs:667`).

Around that root, six more findings:

- Every tier reaches around its owner. A body learns its region by comparing itself with `gridContainer.bodyStart`, `.body` and `.bodyEnd`.
- Each body keeps a private copy of the vertical window and registers five store listeners, so a locked grid handles one store event three times.
- The vertical scroll position has three homes.
- `View.mjs` grew from 430 lines on 2026-09-15 to 1,974. About 850 of them are opt-in content-sized rows, which every fixed-height grid loads.
- Outside scrolling, each body acts on its own: its own store-driven flush, one `row.update()` per body for a selection, a sibling lookup for ARIA row ownership.
- The hot paths repeat per body, and no benchmark has a locked column.

The rule that the View is in charge was decided in practice twice and never written down. Per-body scroll sync tore and gave way to the View's one flush, and a selection model per body gave way to one View-owned model (`#12758`). On 2026-12-02 the pattern returned a third time: the row-animation plugin runs once per body and finds its siblings through a static map keyed by the View (`plugin/AnimateRows.mjs:39`). A reviewer had no record to hold against it. This is that record.

## 2. Decision

Four rules.

1. **Construction runs top-down, events run up.** An owner creates its children from configs, in dependency order: columns, then header, then View, then bodies. A child never reads an ancestor's lifecycle state.
2. **One owner per axis.** The rows (window, geometry, extent, scroll position, selection, the store subscription) belong to the View and exist once. The columns (subset, positions, column window, `scrollLeft`) belong to a region.
3. **Regions have a name.** It is a config on a body, as `layoutLock` is on a header toolbar. The View holds its bodies by region, the Wrapper its toolbars.
4. **The View is in charge of the bodies.** Bodies never call each other, never read a sibling's pool, and never start a row render themselves. Whatever changes what rows show (a scroll, a store event, a selection, an animation, columns, size) enters at the View, which updates the bodies and flushes once, so no body renders ahead of another. The grid reaches a body only through the View.

A region's name is one of `start`, `center` and `end`.

**Reading rule 4 in a review.** A change breaks it when a body, or a plugin, model or helper attached to one body, does any of these: reads or calls another body; keeps its own instance of something the regions share (a selection, a scroll position, a row animation, a store subscription); or starts a row render that the other bodies learn of only afterwards. The repair is always the same: the feature gets an entry at the View, and the bodies render what the View hands them. "Flushes once" names one transaction that every affected body joins. Whether a small change, such as one changed record or one selection toggle, travels as a sparse batch is answered in `#23286` before that leaf is built, under ADR 0043.

Ownership once the last leaf has merged:

| Class | Owns | Gives up |
|---|---|---|
| `grid.Container` | the public configs, the chrome (search, footer, scrollbars, ARIA root), composing columns, header, View and scroll | creating a body or a header toolbar, every loop over bodies, the column model |
| a column model class (new) | column instances from configs, header groups, the three region arrays, lock changes | |
| `grid.header.Wrapper` | every header toolbar, created from the `headerToolbar` config | reading `gridContainer.headerToolbar`, the clone |
| `grid.View` | every body, created from the `body` config and held by region; the row window; one store subscription; selection and focus; every row flush; ARIA row ownership | content-sized rows, the scroll paging state |
| `grid.Body` | one region, named by its `region` config: row pool × column window, DOM events | vertical state, store listeners, the identity lookups, starting a row flush, the sibling lookup |
| a row scroll helper (new, with `ScrollPages`) | logical ↔ physical offset: pages, corrections, epochs | |
| `grid.plugin.ContentSizedRows` (new, a View plugin imported on demand) | measuring, row heights, anchoring | |
| `grid.plugin.AnimateRows` | row animation, as one instance on the View | the replaced body methods, the static sibling map |

**The public shape stays.** `body`, `view` and `headerToolbar` remain configs on the grid, and a read of `grid.body` or `grid.headerToolbar` answers the centre instance, as `bodyStart` and `bodyEnd` already do. `body` and `headerToolbar` take config objects: an instance would exist before its owner, which rule 1 excludes. An `id` in either config names the centre instance only.

**Order and gate.** This record and the baseline start first, beside the construction leaf and the content-sized-rows leaf. The content-sized-rows leaf merges before the construction leaf. The row-window leaf follows the construction leaf, the scroll-owner leaf follows the row-window leaf, and the column-model leaf follows the construction leaf beside them. No leaf that changes the Engine merges before the baseline run exists. Each such pull request runs the same suites through `--engine-path`, and one that regresses them does not merge. Each merged leaf leaves the grid releasable.

**Relation to ADR 0043.** That record decides where a diff runs and how a flush lands. This one decides who may start a flush of grid rows: the View. The row-window leaf lands its flush under ADR 0043 and changes nothing in it.

## 3. Rejected Options

- **Finish `#9872` and stop.** Top-down construction alone leaves the growth untouched: `View.mjs` went from 430 to 1,974 lines through features that construction order does not reach, content-sized rows and scroll paging among them. And while the Discussion was open, row animation found a second landing place.
- **Split the files, ownership unchanged.** The guard of `#22843` comes from construction order, which a split keeps.
- **Fold the View back into the Container.** One selection model and one flush across bodies need an owner below the chrome (`#9486`, `#12758`). That owner exists and is used.
- **Bodies that coordinate among themselves.** Tried and replaced twice, as section 1 tells, and the static sibling map of 2026-12-02 is its third appearance. It goes in the row-window leaf.
- **A fixed-height implementation of the row geometry.** It would put an instance per grid and a method call into the hot scroll math, where a null check picks `index × rowHeight` today. Once content-sized rows are a plugin, about ten one-line forks remain. Reopened only if the baseline's numbers say so.
- **Deferred: a region as an object** that owns its header toolbar, its body and its column window. `layoutLock` and the identity lookups already point that way, but a region's header and body sit under different DOM parents, so the object cannot be a component. It waits until cross-window regions (Discussion `#20579`) are built. Until then a body holds its column window and nothing about its header, so that such an object can take both over later.

Adopted as a merge order and not as a serialization: content-sized rows leave `View.mjs` before construction moves (Julia). It takes about 1,360 lines out of every fixed-height grid at once, and it is independent of construction. It holds only while the plugin binds to the View's public geometry and scroll-correction surface and never to a body's internals.

## 4. Migration

1. **This record** (`#23282`).
2. **The baseline** (`#23283`): one run of the three suites on the published 14.1 package, plus two scenarios with locked start and end columns, a big-data grid and a stream with record updates and a selection toggle. The scenarios address the centre body by its region, since the first `.neo-grid-body` in a locked grid is the locked-start one.
3. **Content-sized rows** (`#23285`) become a View plugin imported when `contentSizedRows` turns on.
4. **Construction** (`#23284`): the View creates its bodies, the Wrapper its toolbars, and a body takes `region` as a config. Gantt and the timeline bindings move with it.
5. **The row window** (`#23286`): one window, one store subscription and one flush on the View. It moves two public body configs that describe rows (`bufferRowRange`, `animatedRowSorting`) and the `scrollEdge` event, and it states for each whether the body keeps answering it.
6. **The scroll owner** (`#23287`) and **the column model** (`#23288`).

The DOM names the benchmark harness reads from a grid stay. A leaf that changes one updates the harness in the same pull request.

## 5. Consequences

- **Gained.** A reviewer can cite one rule when a feature reaches for a sibling body. A locked grid handles a store event, a selection and a row animation once instead of once per body. A fixed-height grid stops loading the content-sized-rows code. The three core files shrink to an estimated 1,100, 750 and 1,100 lines.
- **Paid.** Seven leaves across the grid's three core files in a fixed order, each behind a benchmark run. The packages that extend the grid follow each leaf in their own repositories. The unit specs that reach into a body's window move with the row-window leaf.
- **Left out.** Cross-window regions and a region object. A fixed-height geometry class. New grid features and the table package.
- **Revalidation triggers.** The baseline shows a cost in the fixed-height geometry forks. A row-window pull request rewrites more than 30% of the content-sized-rows plugin's hooks, which reopens the merge order. Cross-window regions (Discussion `#20579`) are built, which reopens the region object. The answer to the small-change question in `#23286` cannot be had with one transaction per change, which reopens the wording of rule 4.
