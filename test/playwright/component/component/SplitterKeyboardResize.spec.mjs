import {test, expect} from '../../fixtures.mjs';

let rootId;

/**
 * @summary The generic Splitter's native keyboard resize journey, against real rendered geometry.
 *
 * Covers the acceptance slice the pointer work explicitly left out: the divider is a reachable
 * variable separator (Tab, named, oriented, bounded value), arrow keys along its movement axis
 * resize the selected sibling with the same final geometry as an equivalent pointer drag, discrete
 * commits work in both `liveResize` modes, and DockSplitter — which commits through a persisted
 * dock document — keeps a static, non-adjustable separator instead of a false affordance or a
 * reducer bypass.
 */
test.describe('Neo.component.Splitter — keyboard resize', () => {
    test.setTimeout(90000);
    test.use({viewport: {height: 800, width: 1200}});

    test.beforeEach(async ({neo, page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        await neo.loadModule('../container/Base.mjs');
        await neo.loadModule('../component/Splitter.mjs')
    });

    test.afterEach(async ({neo}) => {
        if (rootId) {
            await neo.destroyComponent(rootId);
            rootId = null
        }
    });

    const mountFixture = async (page, neo, {liveResize = true, minWidth = null} = {}) => {
        const result = await neo.createComponent({
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            height    : 400,
            id        : 'splitter-kb-root',
            layout    : {ntype: 'hbox', align: 'stretch'},
            width     : 1000,
            items     : [{
                id          : 'splitter-kb-previous',
                ntype       : 'component',
                wrapperStyle: {flex: '1 1 0%', minWidth: 0}
            }, {
                id   : 'splitter-kb-handle',
                liveResize,
                ntype: 'splitter'
            }, {
                id          : 'splitter-kb-next',
                minWidth    : minWidth ?? undefined,
                ntype       : 'component',
                wrapperStyle: {flex: '1 1 0%', minWidth: 0}
            }]
        });

        expect(result.success, JSON.stringify(result.error || result)).toBe(true);
        rootId = result.id;

        await expect(page.locator('#splitter-kb-handle')).toBeAttached();

        // the separator identity is projected after the first async layout measurement
        await expect.poll(async () =>
            await page.locator('#splitter-kb-handle').getAttribute('aria-valuenow')
        , {message: 'separator reports a measured position', timeout: 10000}).toBeTruthy();

        return result
    };

    const widthOf = async (page, id) => (await page.locator(`#${id}`).boundingBox()).width;

    const pressAndSettle = async (page, key, times = 1) => {
        for (let i = 0; i < times; i++) {
            await page.keyboard.press(key);
            await page.waitForTimeout(30)
        }

        await expect.poll(async () =>
            await page.evaluate(() => Neo.main.addon.DragDrop.dragResize.state)
        , {message: 'no pointer session behind the key press', timeout: 5000}).toBe(null)
    };

    const dragDivider = async (page, delta) => {
        const box = await page.locator('#splitter-kb-handle').boundingBox(),
              x   = box.x + box.width / 2,
              y   = box.y + box.height / 2;

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.waitForTimeout(120); // production Mouse sensor threshold; pointer stays held
        await page.mouse.move(x + delta, y, {steps: 10});
        await page.mouse.up()
    };

    test('the divider is a named, oriented, bounded variable separator reachable with Tab', async ({neo, page}) => {
        await mountFixture(page, neo);

        const handle = page.locator('#splitter-kb-handle');

        await expect(handle).toHaveAttribute('role', 'separator');
        await expect(handle).toHaveAttribute('aria-orientation', 'vertical');
        await expect(handle).toHaveAttribute('aria-controls', 'splitter-kb-next');
        await expect(handle).toHaveAttribute('tabindex', '0');

        const valueMin = Number(await handle.getAttribute('aria-valuemin')),
              valueMax = Number(await handle.getAttribute('aria-valuemax')),
              valueNow = Number(await handle.getAttribute('aria-valuenow'));

        expect(Number.isFinite(valueMin) && Number.isFinite(valueMax) && Number.isFinite(valueNow),
            'value and bounds are finite numbers').toBe(true);
        expect(valueNow).toBeGreaterThanOrEqual(valueMin);
        expect(valueNow).toBeLessThanOrEqual(valueMax);
        expect(valueNow, 'aria-valuenow mirrors the measured target width')
            .toBeCloseTo(await widthOf(page, 'splitter-kb-next'), 0);

        await handle.focus();
        await expect(handle).toBeFocused()
    });

    test('arrow keys resize the selected sibling and honour the sibling floor', async ({neo, page}) => {
        await mountFixture(page, neo, {minWidth: 380});

        const handle = page.locator('#splitter-kb-handle'),
              start  = await widthOf(page, 'splitter-kb-next');

        await handle.focus();

        // a vertical divider: left/right resize; ArrowRight moves the divider right, shrinking
        // the next sibling, exactly like a pointer frame of the same direction
        await pressAndSettle(page, 'ArrowRight', 3);

        const shrunk = await widthOf(page, 'splitter-kb-next');

        expect(start - shrunk, 'three presses shrink the target by three steps').toBeGreaterThan(20);

        await pressAndSettle(page, 'ArrowLeft', 40);

        const floored = await widthOf(page, 'splitter-kb-next');

        expect(floored, 'the worker sibling floor stops the growth exactly')
            .toBeGreaterThanOrEqual(379);
        expect(Number(await handle.getAttribute('aria-valuenow')), 'the exposed value tracks the commit')
            .toBeCloseTo(floored, 0);

        // up/down do nothing on a vertical divider, and no key press scrolls the page
        const before = await widthOf(page, 'splitter-kb-next'),
              scroll = await page.evaluate(() => window.scrollY);

        await pressAndSettle(page, 'ArrowUp', 2);

        expect(await widthOf(page, 'splitter-kb-next'), 'perpendicular arrows are inert')
            .toBeCloseTo(before, 0);
        expect(await page.evaluate(() => window.scrollY)).toBe(scroll)
    });

    test('keyboard and pointer agree on the final geometry for equivalent bounded moves', async ({neo, page}) => {
        await mountFixture(page, neo);

        const keyboardStart = await widthOf(page, 'splitter-kb-next');

        await page.locator('#splitter-kb-handle').focus();
        await pressAndSettle(page, 'ArrowLeft', 4); // 4 x 10px

        const keyboardWidth = await widthOf(page, 'splitter-kb-next');

        expect(keyboardWidth - keyboardStart, 'four presses grow the target by 40px')
            .toBeCloseTo(40, 0);

        // fresh mount so the pointer arm starts from the same flex layout
        await neo.destroyComponent(rootId);
        rootId = null;

        await mountFixture(page, neo);

        const pointerStart = await widthOf(page, 'splitter-kb-next');

        await dragDivider(page, -40); // divider left = next sibling grows

        await expect.poll(async () => {
            const style = await neo.getConfig('splitter-kb-next', 'wrapperStyle');

            return style?.width ? Math.abs(parseFloat(style.width) - (await widthOf(page, 'splitter-kb-next'))) : 1
        }, {message: 'the terminal wrapperStyle reaches the outer node', timeout: 5000})
            .toBeLessThanOrEqual(1);

        const pointerWidth = await widthOf(page, 'splitter-kb-next');

        expect(pointerWidth - pointerStart, 'the pointer move grows the target by 40px')
            .toBeCloseTo(40, 0);
        expect(Math.abs(pointerWidth - keyboardWidth), 'both journeys land on the same width')
            .toBeLessThanOrEqual(2)
    });

    test('discrete commits work with liveResize false', async ({neo, page}) => {
        await mountFixture(page, neo, {liveResize: false});

        const start = await widthOf(page, 'splitter-kb-next');

        await page.locator('#splitter-kb-handle').focus();
        await pressAndSettle(page, 'ArrowLeft', 3);

        expect(await widthOf(page, 'splitter-kb-next') - start, 'three presses grow the target by 30px')
            .toBeCloseTo(30, 0)
    });

    test('dock splitters keep a static separator: no tab stop, no value, no bypass', async ({neo, page}) => {
        await neo.loadModule('../../src/dashboard/dock/projection/LayoutAdapter.mjs');

        const DOC = {
            schema: 'neo.dock.zone.v1',
            root  : 'kb-split-1',
            items : {
                alpha: {reference: 'alpha', title: 'Alpha'},
                beta : {reference: 'beta',  title: 'Beta'}
            },
            nodes: {
                'kb-split-1': {type: 'split', orientation: 'horizontal', children: ['kb-zone-a', 'kb-zone-b'], sizes: [0.5, 0.5]},
                'kb-zone-a' : {type: 'tabs', items: ['alpha'], activeItemId: 'alpha'},
                'kb-zone-b' : {type: 'tabs', items: ['beta'],  activeItemId: 'beta'}
            }
        };

        const result = await neo.createComponent({
            importPath: '../../src/dashboard/dock/projection/LayoutAdapter.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            height    : 300,
            id        : 'dock-kb-root',
            layout    : {ntype: 'hbox', align: 'stretch'},
            width     : 600,
            items     : [
                {id: 'dock-kb-a', flex: 1, ntype: 'component'},
                {
                    ntype           : 'dashboard-dock-splitter',
                    id              : 'dock-kb-s',
                    boundaryIndex   : 0,
                    dockNodeType    : 'splitter',
                    dockZoneDocument: DOC,
                    orientation     : 'horizontal',
                    splitNodeId     : 'kb-split-1'
                },
                {id: 'dock-kb-b', flex: 1, ntype: 'component'}
            ]
        });

        expect(result.success, JSON.stringify(result.error || result)).toBe(true);
        rootId = result.id;

        await expect(page.locator('#dock-kb-s')).toBeAttached();
        await expect(page.locator('#dock-kb-s')).toHaveAttribute('role', 'separator');
        await expect(page.locator('#dock-kb-s'), 'no false adjustable affordance')
            .not.toHaveAttribute('tabindex', /.*/);
        await expect(page.locator('#dock-kb-s')).not.toHaveAttribute('aria-valuenow', /.*/);

        const before = await widthOf(page, 'dock-kb-a');

        await page.locator('#dock-kb-s').focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);

        expect(await widthOf(page, 'dock-kb-a'), 'arrow keys commit nothing on the dock path')
            .toBeCloseTo(before, 0);

        const document_ = await neo.getConfig('dock-kb-s', 'dockZoneDocument');

        expect(document_.nodes['kb-split-1'].sizes, 'the persisted dock document is untouched')
            .toEqual([0.5, 0.5])
    })
});
