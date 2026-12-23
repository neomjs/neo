# The Worker Errors Fixture

A Neo.mjs application runs its logic inside workers (App, VDom, Data). An error thrown inside a worker rejects nothing in the test's own context — the run only learns about it if something carries the line to the page. The `workerErrors` fixture is the shared answer: every spec that imports `test` from the repo's Playwright fixtures (`test/playwright/fixtures.mjs`) gets it **automatically**, and the test fails at teardown if a worker error or an uncaught page error reached the page console without a waiver.

Because it is an auto fixture, a spec never requests it to be protected; it opts out of nothing. A clean page that threw nothing asserts nothing.

## What it reads

| Channel | What reaches the fixture | How it is named |
| :--- | :--- | :--- |
| Dedicated worker console error | The worker's own `console.error` | Prefixed with the worker script's name: `…/worker/App.mjs` → `App Worker: ` |
| SharedWorker mirror | The error a SharedWorker prints into an inspector context no page can read, mirrored to the page by `Neo.worker.Base#forwardErrorToMainThread` in development — one path every SharedWorker shares (App, Data, VDom, Canvas, Task) | Prefixed with the worker's class name: `App Worker: `, `Data Worker: `, `VDom Worker: `, … — the same shape the fixture names dedicated workers by, so a waiver reads in either mode |
| Uncaught page error | Playwright's `pageerror` event | `pageerror: <message>` followed by the stack frames |

The prefixes are the point: a failure names its source. `Cannot destructure property 'silentSelect' of 'view' as it is null` alone could come from anywhere; `App Worker: TypeError: …` points into the worker that owns the state.

## Waiving an error you provoked

Some tests deliberately break the engine to assert the recovery: a wedged flight whose queued updates release, a rejection probe mirrored from the App worker. Register a waiver **before** the error happens, with a non-global `RegExp`:

```javascript
import {expect, test} from '../../fixtures.mjs';

test('a wedged reply releases the disjoint updates queued behind it', async ({page, workerErrors}) => {
    workerErrors.expect(/vdom update wedged/);

    // ... withhold a write reply, wait for the watchdog ...
});
```

A waiver is an expectation, not a mute. It waives **every** line matching the named pattern — zero, one, or a hundred occurrences; the count is not checked — and every other error still fails the test. A pattern that never fired costs nothing, so a spec that stops provoking its error keeps passing. A test that must pin an exact count asserts on `workerErrors.lines` instead, as `WedgedFlightRelease.spec.mjs` does. The waiver filter runs at teardown, so a waiver registered **before** the triggering step holds even if an earlier assertion throws — and keep the pattern non-global: a `/g` RegExp carries its `lastIndex` across lines, and stateful matching can silently skip a line the report needed to see.

## Waiting for your own error

A worker error often lands in the page console **after** the gesture, on the next worker round trip. Asserting synchronously reads before it arrives. `workerErrors.lines` exposes what has been seen so far, so wait for the arrival with `expect.poll`:

```javascript
const probe = /^App Worker: Error: neo-worker-mirror unhandled rejection probe/;

workerErrors.expect(probe);

// ... provoke the unhandled rejection inside the App worker ...

await expect.poll(() => workerErrors.lines.some(line => probe.test(line)), {
    message: 'the unhandled rejection must reach the page console',
    timeout : 5000
}).toBe(true)
```

The same getter serves the inverse assertion — that a drain produced **nothing**. A cancel that reaches into a destroyed grid throws from `BaseModel.silently`, but the mirrored line arrives after the worker round trip, so the spec drains first and then filters:

```javascript
await roundTrip(page); // let the App worker drain before the mirrored line can arrive

expect(workerErrors.lines.filter(line => /silentSelect|BaseModel/.test(line)),
       'the cancel completed without reaching into the destroyed grid').toEqual([])
```

## The `browser.newPage()` bypass

The fixture wires its listeners onto the `{page}` fixture's page. A page a spec opens itself gets **no listeners** — its worker errors and page throws are invisible, and the test passes while the coverage silently drops:

```javascript
// Wrong: nothing listens on this page
const page = await browser.newPage({reducedMotion: 'reduce'});

// Right: the fixture page, with context options declared on the suite
test.use({reducedMotion: 'reduce'});

test('…', async ({page}) => { /* workerErrors covers everything this page loads */ });
```

This is not hypothetical. The Docs class-catalog walk ran on two manually opened `browser.newPage()` windows until it moved to the `{page}` fixture — at which point the fixture immediately surfaced a real engine bug: a lazy `DragZone` constructed after `Neo.tree.List` teardown threw during the walk. The fix landed in the engine, and the walk now guards all 588 classes against worker errors. If a spec opens pages manually, the errors it would have caught do not disappear — they resurface later as a flaky failure in some other spec's run.

## Where it fits

The fixture rides on the browser tiers. The unit suite simulates the worker architecture inside one Node thread, and its specs import `test` from `@playwright/test` directly — no worker console exists for the fixture to read. On the browser tiers the guard applies to `{page}` tests in specs that import `test` from the repo's fixtures — not automatically to every spec in the directory. Most Component specs still import `@playwright/test` directly, and in Whitebox E2E a handful do (`BufferedSwipeActions`, `MobileSearch`, `PullToRefresh`, `PipelineInterceptorWorkspace`, `BigDataMultiBodyNL`): until such a spec switches its import, its worker errors stay invisible to the fixture.

| Tier | Reads worker errors |
| :--- | :--- |
| [Unit Testing](UnitTesting.md) | No — workers are simulated in one Node thread |
| [Component Testing](ComponentTesting.md) | Yes, for `{page}` tests in specs importing the repo's fixtures |
| [Whitebox E2E](WhiteboxE2E.md) | Yes, for `{page}` tests in specs importing the repo's fixtures |

A spec that needs a page the fixture does not shape (a second window, a fresh context) should open it through a fixture of its own that wires the same listeners, or accept and document the gap — never rely on the silence a bypassed fixture leaves behind.
