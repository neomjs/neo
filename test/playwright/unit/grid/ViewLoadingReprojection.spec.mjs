/**
 * @file test/playwright/unit/grid/ViewLoadingReprojection.spec.mjs
 * @summary Clearing `isLoading` re-projects every body, because a store load that arrived while
 * loading was dropped rather than deferred.
 *
 * `Neo.grid.Body#createViewData` opens with a guard block that returns when the body cannot measure
 * — and a loading view cannot. The guard sits BEFORE the `isVdomUpdating` branch that would
 * re-register the work, so a `load` event arriving inside the loading window is not postponed, it is
 * discarded, and nothing schedules another. The rows then keep projecting the pre-load state after
 * the mask clears, with the store already correct — only the paint is missing.
 *
 * The consumer shape that hits it is the documented one: wrap a bulk store mutation in `isLoading`
 * so the grid shows a spinner while it commits. `examples/grid/treeBigData` does exactly that around
 * `expandAll()`, and three of its five e2e arms were red for it. The same symptom had been fixed and
 * closed once before on the identical assertion, which is why this arm lives in the tier CI runs.
 *
 * The re-projection is deferred one tick deliberately: the mask removal published by this very call
 * is still in flight, so a synchronous re-projection meets the guard while the body still measures as
 * masked and is dropped exactly like the load it was meant to rescue.
 *
 * @see Neo.grid.View
 * @see Neo.grid.Body#createViewData
 */

import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridViewLoadingReprojectionTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import GridView       from '../../../../src/grid/View.mjs';

const appName = 'GridViewLoadingReprojectionTest';

/**
 * A stand-in for one body: the view only asks it to re-project, and recording the arguments is what
 * the contract is about — `force` must be true, or a projection whose record identity is unchanged
 * (every row of a bulk expand) would be skipped as a no-op.
 * @returns {Object}
 */
function createBodyStub() {
    return {
        _containerWidth: 600,
        calls          : [],
        columnPositions: {getCount: () => 1},
        items          : [],
        mountedColumns : [0, 0],
        setScrollHeight() { return false },

        renderWindow({force}) {
            this.calls.push({force});
            return true
        }
    }
}

test.describe('Neo.grid.View — clearing isLoading re-projects', () => {
    let view;

    const attachBodies = (...bodies) => {
        view.bodyStart = bodies.length === 3 ? bodies[0] : null;
        view.body      = bodies.length === 3 ? bodies[1] : bodies[0];
        view.bodyEnd   = bodies.length === 3 ? bodies[2] : null;
        return bodies
    };

    test.beforeEach(() => {
        // a bare View, no grid container: it selects nothing — the default RowModel would register
        // against the container that does not exist here, and these arms are about re-projection
        view = Neo.create(GridView, {
            appName,
            availableRows : 5,
            gridContainer : {getPlugin() { return null }, store: {count: 10, isLoading: false, on() {}, un() {}}},
            selectionModel: null
        })
    });

    test.afterEach(() => {
        if (view && !view.isDestroyed) {
            view.bodyStart = view.body = view.bodyEnd = null;
            view.destroy()
        }
        view = null
    });

    test('a load dropped during loading is recovered when the flag clears', async () => {
        const [body] = attachBodies(createBodyStub());

        view.isLoading = 'Loading';

        expect(body.calls, 'entering the loading state re-projects nothing').toEqual([]);

        view.isLoading = false;

        // NOT synchronous: the mask removal this assignment published is still in flight, and a
        // re-projection landing inside it meets the same guard that dropped the original load
        expect(body.calls, 'deferred past the mask removal').toEqual([]);

        await view.timeout(10);

        expect(body.calls, 'exactly one re-projection').toHaveLength(1);
        // force:true — a bulk expand changes no record identity, so an unforced pass would skip it
        expect(body.calls[0]).toEqual({force: true})
    });

    test('every body is asked, not only the centre one', async () => {
        const bodies = attachBodies(createBodyStub(), createBodyStub(), createBodyStub());

        view.isLoading = 'Loading';
        view.isLoading = false;

        await view.timeout(10);

        // bodyStart / body / bodyEnd project the same store through the same guard, so a
        // locked-column grid would otherwise clear its mask over two stale flanks
        expect(bodies.map(body => body.calls.length)).toEqual([1, 1, 1])
    });

    test('entering the loading state never re-projects', async () => {
        const [body] = attachBodies(createBodyStub());

        view.isLoading = 'Loading';

        await view.timeout(10);

        expect(body.calls).toEqual([])
    });

    test('a view destroyed inside the deferral does not project into its own teardown', async () => {
        const [body] = attachBodies(createBodyStub());

        view.isLoading = 'Loading';
        view.isLoading = false;
        view.body = null;
        view.destroy();

        await new Promise(resolve => setTimeout(resolve, 20));

        expect(body.calls, 'the deferred pass saw the teardown').toEqual([]);

        view = null
    });

    test('an unexpected failure inside the deferral still reaches the console', async () => {
        const consoleErrors = [],
              originalError = console.error,
              boom          = new Error('projection exploded');

        view.createViewData = () => { throw boom };

        console.error = (...args) => consoleErrors.push(args);

        try {
            view.isLoading = 'Loading';
            view.isLoading = false;

            await new Promise(resolve => setTimeout(resolve, 50))
        } finally {
            console.error = originalError
        }

        expect(consoleErrors, 'a live failure has no caller to propagate to, so it must be reported')
            .toHaveLength(1);
        expect(consoleErrors[0][1].reason, 'the real reason survives, unwrapped').toBe(boom)
    });

    test('the expected teardown cancellation is consumed silently', async () => {
        const consoleErrors = [],
              originalError = console.error;

        attachBodies(createBodyStub());

        console.error = (...args) => consoleErrors.push(args);

        try {
            view.isLoading = 'Loading';
            view.isLoading = false;
            view.body = null;
            view.destroy();

            await new Promise(resolve => setTimeout(resolve, 50))
        } finally {
            console.error = originalError
        }

        expect(consoleErrors, 'Neo.isDestroyed is an expected end, not a reportable failure').toEqual([]);

        view = null
    })
});
