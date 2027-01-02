import { test, expect } from '../../fixtures.mjs';

/**
 * The two-window cross-window drag SAFETY witness — the L3 receipt (cold first gesture).
 *
 * The dock product example is single-workspace, so it cannot produce this witness; the
 * `examples/dashboard/crossWindowWitness` harness (verification-only) composes the
 * `DockCrossWindowParticipation` scenario — a registered remote target + a real `DockTabSortZone` source
 * in the same `sortGroup`, the REAL `DragCoordinator` + executor — in a REAL browser App-Worker, and
 * drives the FIRST gesture COLD (no `resolveDragCoordinator` await; the drop depends entirely on
 * `construct()`'s off-hot-path preload). This spec loads that harness and reads its reported outcome.
 *
 * Asserts exactly the ticket's safety AC: cold first gesture → cross-window transfer commits ONCE, the
 * source's local drop is suppressed ONCE, the suppression flag is consumed, and the coordinator was
 * warmed by construct-preload before the gesture.
 *
 * Run: NEO_E2E_PORT=8093 npx playwright test dashboard/DockCrossWindowWitnessNL -c test/playwright/playwright.config.e2e.mjs --workers=1
 */
test.describe('#15065 cross-window drag safety witness (L3, cold first gesture)', () => {
    test.setTimeout(120000);

    test('cross-window transfer commits ONCE and the source local drop is suppressed ONCE', async ({ page, neuralLink, workerErrors }) => {
        // The harness's windows are synthetic: the source zone's window-drag calls for 'cw-win-a' have no
        // window to reach, so the main thread's forward rejects them by construction
        workerErrors.expect(/Target worker 'cw-win-a' does not exist\./);

        await page.goto('/examples/dashboard/crossWindowWitness/');
        page.on('pageerror', err => console.error('BROWSER JS ERROR:', err));

        const app = await neuralLink.connectToApp('Neo.examples.dashboard.crossWindowWitness');

        // the harness runs the cold composition on construct and stamps the outcome onto the
        // `#witness-result` component's vdom data-attributes (a config `findInstances` returns)
        let vdom = null;

        await expect.poll(async () => {
            const found = await app.findInstances({ id: 'witness-result' }, ['vdom']),
                  inst  = Array.isArray(found) ? found[0] : found;

            vdom = inst?.properties?.vdom ?? inst?.vdom ?? null;

            return vdom?.['data-status'] === 'done' ? 'reported' : 'pending';
        }, { message: 'the cross-window witness harness must report its result', timeout: 60000, intervals: [1000] }).toBe('reported');

        const checks = [
            ['the cross-window transferItem commits EXACTLY once',                                         'data-transfer-count',              '1'],
            ['the source local dockCrossZoneDrop is SUPPRESSED (never fires) on a committed remote drop', 'data-drop-fires',                  '0'],
            ['the one-shot suppression flag is consumed, not sticky',                                     'data-remote-committed',            'false'],
            ['construct-preload warmed the coordinator BEFORE the cold first gesture',                    'data-coordinator-warmed',          'true'],
            ['coordinator was warm at the start of the cold first gesture without sleeping',              'data-coordinator-warm-at-gesture', 'true'],
            // the same gesture crossed a second root's popup first — same bare workspace ids, another
            // commit authority: no preview, no staged embodiment, no commit, its documents byte-identical
            ['a target of another Group never previews',                                                  'data-foreign-previews',            '0'],
            ['a target of another Group never commits, locally or by transfer',                           'data-foreign-transfers',           '0'],
            ['no staged embodiment: the source proxy stayed visible over the foreign popup',              'data-foreign-proxy-hidden',        'false'],
            ['the other root\'s documents are byte-identical after the gesture',                          'data-foreign-docs-intact',         'true'],
            ['the AC2 cross-window safety witness passes end-to-end',                                     'data-pass',                        'true']
        ];

        // One expectation over every claim: a red run names each one that failed, and its message is the
        // harness's whole result, the coordinator's claim decisions included
        expect(Object.fromEntries(checks.map(([claim, field]) => [claim, vdom[field]])), vdom.text)
            .toEqual(Object.fromEntries(checks.map(([claim, , value]) => [claim, value])))
    });
});
