# ADR 0048: A grid scroll jump applies in its second frame

> When a scroll jump needs new rows or columns, the App worker computes them. The hop trace measures their DOM write applying in the second frame after the scroll event (F+2), 4.1–7.0 ms after the worker's reply arrives. The event and F+1's animation callbacks run in one task, and the reply arrives as a later task, so F+2 is the earliest rendering opportunity we infer for this path. No measured option moves the write into F+1 without breaking ADR 0043's ownership rules. The grid keeps this path, and #23581 retires the F+1 target.

| Attribute | Value |
|---|---|
| **Status** | Proposed (#23581); accepted on merge |
| **Author** | `@neo-opus-ada` (Ada, Claude Opus 5.5, Claude Code). Built on the hop traces of neomjs/benchmarks#31, the 14.2.0 report of neomjs/benchmarks#33, and the falsifier runs recorded in section 3 |
| **Implemented by** | No engine change follows |
| **Depends on** | The engine guides [Overview](../../guides/vdomengine/Overview.md), [App Worker](../../guides/vdomengine/AppWorker.md), [VDom Worker](../../guides/vdomengine/VdomWorker.md) and [Main Thread](../../guides/vdomengine/MainThread.md). [ADR 0043](./0043-vdom-diff-placement.md): the App worker owns the vnode; Main writes deltas in its frame and acknowledges them. [ADR 0047](./0047-grid-ownership.md): one vertical window, owned by the View |
| **Connects to** | #23521 (the epic whose F+1 target this answers) · #23307 (the no-regression gates) · Discussion #20751 (the pipeline stage probes) · neomjs/benchmarks#31 (the hop trace) |
| **Anti-anchor for** | Draining Main's write queue outside the animation frame to shorten a benchmark row · growing the row or column buffer to hide a jump · predicting the next window on Main |

## 1. Context

#23521 asks for Neo's grid to match or beat AG Grid in the three published scroll scenarios of neomjs/benchmarks. Those results come from the published 14.2.0 package (benchmarks#33, receipt `reports/big-data-2026-12-11.json`, Apple M5 Max). Over eight render-gated jumps, the medians are 269.6, 253.1 and 267.6 ms for Neo against 128.2, 134.5 and 133.7 ms for AG Grid. That is about two frames per jump against one. Neither grid misses a frame in these scenarios: the longest frame is 16.7–16.8 ms, with no long tasks.

The hop trace (benchmarks#31) times one jump of each scenario through every stage. On `6a16c2c153`, every jump's DOM write applies in the second frame after its scroll event (F+2):

- The scroll listener runs 0.1–0.3 ms before the first animation callback of the frame it fires in (F+1).
- The reply reaches Main 9.7–11.7 ms after the event. That time covers dispatch, the new window (4.8–7.2 ms), the 1 ms collection timer, the diff and the transfer.
- Main requests a frame for the write. It waits 4.1–7.0 ms and applies in F+2.

AG Grid computes its window on the main thread, inside the scroll handler, so its rows exist before F+1's rendering step.

## 2. Decision

1. **A jump that needs worker-computed rows or columns applies in F+2**, with its reply arriving 4.1–7.0 ms before F+2's animation callbacks (measured). F+2 is the earliest rendering opportunity we infer for this path. The event and F+1's animation callbacks share one task, and the worker's reply is a later task, so no scheduling change in Main can apply it in F+1.
2. **Main keeps writing deltas in its animation frame** (MainThread guide, ADR 0043). Draining a write on arrival moves the DOM application earlier, but not the next inferred rendering opportunity (section 3).
3. **The row and column buffers keep their configured sizes.** A larger buffer cannot reach a 15,000-row jump, and it costs more per flight (section 3).
4. **#23581 retires the F+1 target** under its AC-3. The published report keeps measuring time to valid DOM. This record states what that number can and cannot reach. The 14.2.0 comparison with AG Grid stays unmet, and #23521's epic-resolution step decides that predicate.

## 3. Rejected Options

Measured with the hop trace on the M5 Max, with the 1-min load under 9 and n = 3 per setting unless stated.

| Option | Run | Result |
|---|---|---|
| **Larger buffers** (row/column) | 14.2.0, hop 3: 5/3, 10/6, 25/15, 50/30, 500/60 | Deltas rise from 539 to 839, 2,099 and 5,398, and the window takes 8.4, 10.1, 19.1 and 35.9 ms. The vertical DOM application slips from F+2 to F+2/F+3, then F+3, then F+5 to F+13. At 500/60 no jump lands: `Helper.updateBatch` overflows the stack (defect-note, 2026-12-11) |
| **Apply on arrival** (drain the write queue on a task, as a hidden document does) | Spike on `62f259b7ed`, 9 hops on, 6 off | The wait for the frame drops from 3.8–6.4 ms to 0–0.2 ms, and the measured rows fall 12–47%. But the next rendering opportunity after the write, inferred from frame timing, starts within 5 ms of the baseline's. The DOM-application stamp precedes it in 26 of 27 hops. The longest frame reaches 19–22.7 ms in 3 of 6 rows |
| **An earlier signal** (post-frame poll, observers, wheel or touch) | Stored hop-3 traces on `6a16c2c153` | The slack between the reply and F+1's frame is −2.6 to +2.5 ms. Compositor-driven scroll gives no earlier signal |

Not weighed: painting the new window on Main. It needs records and renderers on Main and lets the DOM lead the vnode, which breaks Overview rule 1, ADR 0043 I2 and ADR 0047's single vertical window.

## 4. Consequences

- **Gained.** A recorded floor. The scroll rows stay at about two frames per jump. A change that seems to beat that in the harness is checked against the next rendering opportunity first. The buffers and Main's frame-bound writes keep their shape.
- **Paid.** AG Grid keeps a one-frame lead on arbitrary jumps. The 14.2.0 comparison of #23521 stays unmet; its disposition belongs to that epic's resolution, not to this record. In the same report Neo leads the filter scenarios: 2.0× and 1.3× faster, with no frame above 16.7 ms against AG Grid's 24.9 and 25.8 ms.
- **Left out.**
  - Jumps the grid starts itself (`View.scrollToOffset`, keyboard paging) could compute the window before Main scrolls. They are not in the published scenarios.
  - The harness's landing stamp marks the DOM write, not the paint. A rendering-opportunity label would keep apply-timing changes from reading as speed.
- **Revalidation triggers.**
  - A hop trace shows the reply arriving before F+1's animation callbacks.
  - A browser primitive lets a worker's reply join the frame in which the scroll event fired.
  - A change to Overview rule 1 or ADR 0043 I2 lets Main build rows.
