import {test, expect} from '../../fixtures.mjs';

let rootId;

/**
 * @summary The generic Splitter's native keyboard resize journey, against real rendered geometry.
 *
 * Covers the acceptance slice the pointer work explicitly left out: the divider is a reachable
 * variable separator (Tab, named, oriented, bounded value), arrow keys along its movement axis
 * resize the selected sibling with the same final geometry as an equivalent pointer drag, rapid
 * key repeats commit serially against settled DOM, CSS min/max bounds match the pointer algebra,
 * disabled paths refuse, dynamic layout/direction/target changes refresh the exposed ARIA state,
 * and DockSplitter — which commits through a persisted dock document — keeps a static,
 * non-adjustable separator instead of a false affordance or a reducer bypass.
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

    /**
     * Mounts a two-pane fixture with one splitter between flex siblings. `direction: 'horizontal'`
     * swaps the container to a vbox so the movement axis and the panes' primary dimension stay
     * aligned; `scrollable: true` wraps the fixture in a shorter, overflow-auto host.
     */
    const mountFixture = async (page, neo, {
        liveResize      = true,
        minWidth        = null,
        oppositeMin     = null,
        maxWidth        = null,
        direction       = 'vertical',
        resizeTarget    = 'next',
        scrollable      = false
    } = {}) => {
        const horizontal = direction === 'horizontal',
              axisKey    = horizontal ? 'minHeight' : 'minWidth',
              maxKey     = horizontal ? 'maxHeight' : 'maxWidth',
              paneOf     = id => ({
                  id,
                  ntype       : 'component',
                  wrapperStyle: horizontal
                      ? {flex: '1 1 0%', minHeight: 0}
                      : {flex: '1 1 0%', minWidth: 0}
              });

        const previous = paneOf('splitter-kb-previous'),
              next     = paneOf('splitter-kb-next'),
              handle   = {
                  id   : 'splitter-kb-handle',
                  liveResize,
                  ntype: 'splitter'
              };

        horizontal && (handle.direction = 'horizontal');
        resizeTarget !== 'next' && (handle.resizeTarget = resizeTarget);

        minWidth    && ((resizeTarget === 'next' ? next : previous)[axisKey] = minWidth);
        oppositeMin && ((resizeTarget === 'next' ? previous : next)[axisKey] = oppositeMin);
        maxWidth    && (next.wrapperStyle = {...next.wrapperStyle, [maxKey]: maxWidth});

        const fixture = {
            ntype : 'container',
            height: 400,
            width : horizontal ? undefined : 1000,
            id    : 'splitter-kb-root',
            layout: horizontal ? {ntype: 'vbox', align: 'stretch'} : {ntype: 'hbox', align: 'stretch'},
            items : [previous, handle, next]
        };

        const config = scrollable
            ? {
                // a vertical splitter between hbox panes, hosted in a vertically scrollable vbox:
                // the tall spacer content overflows the 300px host, so the perpendicular up/down
                // pair has a real browser scroll default to keep
                importPath: '../container/Base.mjs',
                ntype     : 'container',
                parentId  : 'component-test-viewport',
                height    : 300,
                width     : 1000,
                id        : 'splitter-kb-scrollhost',
                layout    : {ntype: 'vbox'},
                // overflow-anchor: none — Chrome's scroll anchoring compensates for the resize
                // mutations and would masquerade as a keyboard scroll in this check
                style: {overflow: 'auto', overflowAnchor: 'none'},
                items: [
                    {id: 'splitter-kb-spacer-top',    ntype: 'component', height: 400, wrapperStyle: {flex: '0 0 400px'}},
                    {...fixture, wrapperStyle: {flex: '0 0 400px'}},
                    {id: 'splitter-kb-spacer-bottom', ntype: 'component', height: 400, wrapperStyle: {flex: '0 0 400px'}}
                ]
            }
            : {
                importPath: '../container/Base.mjs',
                parentId  : 'component-test-viewport',
                ...fixture
            };

        const result = await neo.createComponent(config);

        expect(result.success, JSON.stringify(result.error || result)).toBe(true);
        rootId = scrollable ? 'splitter-kb-scrollhost' : result.id;

        await expect(page.locator('#splitter-kb-handle')).toBeAttached();

        // the separator identity is projected after the first async layout measurement
        await expect.poll(async () =>
            await page.locator('#splitter-kb-handle').getAttribute('aria-valuenow')
        , {message: 'separator reports a measured position', timeout: 10000}).toBeTruthy();

        return result
    };

    const extentOf = (page, id, axis) => page.locator(`#${id}`).boundingBox().then(box => box[axis]);

    const pressAndSettle = async (page, key, times = 1) => {
        for (let i = 0; i < times; i++) {
            await page.keyboard.press(key);
            await page.waitForTimeout(30)
        }

        await expect.poll(async () =>
            await page.evaluate(() => Neo.main.addon.DragDrop.dragResize.state)
        , {message: 'no pointer session behind the key press', timeout: 5000}).toBe(null)
    };

    /**
     * Key repeats with no settle delay between presses: the serialization the chain promises must
     * absorb them all, which is exactly what a 30ms sleep per press masks.
     */
    const rapidPress = async (page, key, times = 1) => {
        for (let i = 0; i < times; i++) {
            await page.keyboard.press(key)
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
        await expect(handle, 'the separator carries an accessible name')
            .toHaveAttribute('aria-label', /.+/);

        const valueMin = Number(await handle.getAttribute('aria-valuemin')),
              valueMax = Number(await handle.getAttribute('aria-valuemax')),
              valueNow = Number(await handle.getAttribute('aria-valuenow'));

        expect(Number.isFinite(valueMin) && Number.isFinite(valueMax) && Number.isFinite(valueNow),
            'value and bounds are finite numbers').toBe(true);
        expect(valueNow).toBeGreaterThanOrEqual(valueMin);
        expect(valueNow).toBeLessThanOrEqual(valueMax);
        expect(valueNow, 'aria-valuenow mirrors the measured target width')
            .toBeCloseTo(await extentOf(page, 'splitter-kb-next', 'width'), 0);

        // native Tab, not a programmatic focus(): the separator must be a real tab stop
        await page.keyboard.press('Tab');
        await expect(handle).toBeFocused();

        await page.keyboard.press('Shift+Tab');
        await expect(handle).not.toBeFocused();

        await handle.focus();
        await expect(handle).toBeFocused()
    });

    test('arrow keys resize the selected sibling and honour the sibling floor', async ({neo, page}) => {
        await mountFixture(page, neo, {minWidth: 380});

        const handle = page.locator('#splitter-kb-handle'),
              start  = await extentOf(page, 'splitter-kb-next', 'width');

        await handle.focus();

        // a vertical divider: left/right resize; ArrowRight moves the divider right, shrinking
        // the next sibling, exactly like a pointer frame of the same direction
        await pressAndSettle(page, 'ArrowRight', 3);

        const shrunk = await extentOf(page, 'splitter-kb-next', 'width');

        expect(start - shrunk, 'three presses shrink the target by three steps').toBeGreaterThan(20);

        // keep shrinking: the worker sibling floor stops the shrink-side move at 380px exactly
        await pressAndSettle(page, 'ArrowRight', 20);

        const floored = await extentOf(page, 'splitter-kb-next', 'width');

        expect(floored, 'the 380px floor is hit and held')
            .toBeCloseTo(380, 0);
        expect(Number(await handle.getAttribute('aria-valuenow')), 'the exposed value tracks the commit')
            .toBeCloseTo(floored, 0);

        // up/down do nothing on a vertical divider, and no key press scrolls the page
        const before = await extentOf(page, 'splitter-kb-next', 'width'),
              scroll = await page.evaluate(() => window.scrollY);

        await pressAndSettle(page, 'ArrowUp', 2);

        expect(await extentOf(page, 'splitter-kb-next', 'width'), 'perpendicular arrows are inert')
            .toBeCloseTo(before, 0);
        expect(await page.evaluate(() => window.scrollY)).toBe(scroll)
    });

    test('rapid key repeats commit serially: six presses land six steps', async ({neo, page}) => {
        await mountFixture(page, neo);

        const start = await extentOf(page, 'splitter-kb-next', 'width');

        await page.locator('#splitter-kb-handle').focus();

        // no waitForTimeout between presses: each queued step must measure the settled commit,
        // or the stale-snapshot race drops presses (6 x 10px expected, not 20px)
        await rapidPress(page, 'ArrowLeft', 6);

        await expect.poll(async () => await extentOf(page, 'splitter-kb-next', 'width'), {
            message: 'all six repeats commit against settled DOM', timeout: 5000
        }).toBeCloseTo(start + 60, 0);

        expect(Number(await page.locator('#splitter-kb-handle').getAttribute('aria-valuenow')))
            .toBeCloseTo(start + 60, 0)
    });

    test('keyboard and pointer agree on the final geometry for equivalent bounded moves', async ({neo, page}) => {
        await mountFixture(page, neo);

        const keyboardStart = await extentOf(page, 'splitter-kb-next', 'width');

        await page.locator('#splitter-kb-handle').focus();
        await pressAndSettle(page, 'ArrowLeft', 4); // 4 x 10px

        const keyboardWidth = await extentOf(page, 'splitter-kb-next', 'width');

        expect(keyboardWidth - keyboardStart, 'four presses grow the target by 40px')
            .toBeCloseTo(40, 0);

        // fresh mount so the pointer arm starts from the same flex layout
        await neo.destroyComponent(rootId);
        rootId = null;

        // the second mount reuses every id, so the first one has to be off the page
        await expect(page.locator('#splitter-kb-root')).toHaveCount(0);

        await mountFixture(page, neo);

        const pointerStart = await extentOf(page, 'splitter-kb-next', 'width');

        await dragDivider(page, -40); // divider left = next sibling grows

        await expect.poll(async () => {
            const style = await neo.getConfig('splitter-kb-next', 'wrapperStyle');

            return style?.width ? Math.abs(parseFloat(style.width) - (await extentOf(page, 'splitter-kb-next', 'width'))) : 1
        }, {message: 'the terminal wrapperStyle reaches the outer node', timeout: 5000})
            .toBeLessThanOrEqual(1);

        const pointerWidth = await extentOf(page, 'splitter-kb-next', 'width');

        expect(pointerWidth - pointerStart, 'the pointer move grows the target by 40px')
            .toBeCloseTo(40, 0);
        expect(Math.abs(pointerWidth - keyboardWidth), 'both journeys land on the same width')
            .toBeLessThanOrEqual(2)
    });

    test('Learn separator publishes the dragged sidebar width before any keypress', async ({neo, page}) => {
        await page.setViewportSize({width: 1500, height: 900});
        await page.goto('/apps/portal/index.html#/learn/gettingstarted/Setup');

        const sidebar = page.locator('aside.sidenav-container:visible').first(),
              handle  = page.locator('.main-content-splitter:visible').first(),
              width   = () => sidebar.evaluate(el => el.getBoundingClientRect().width);

        const reported = async () => {
            const id = await handle.getAttribute('id');

            return {
                aria : Number(await handle.getAttribute('aria-valuenow')),
                state: Number(await neo.getConfig(id, 'separatorValue'))
            }
        };

        const drag = async delta => {
            const box = await handle.boundingBox(),
                  x   = box.x + box.width / 2,
                  y   = box.y + 100;

            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.waitForTimeout(120); // production Mouse sensor threshold; pointer stays held
            await page.mouse.move(x + delta, y, {steps: 20});
            await page.mouse.up()
        };

        await expect(handle).toBeAttached({timeout: 30000});
        await expect.poll(width, {message: 'the Learn sidebar starts at its CSS width', timeout: 20000})
            .toBeCloseTo(350, 0);
        await expect.poll(async () => (await reported()).aria, {timeout: 10000}).toBeCloseTo(350, 0);
        await expect.poll(async () => (await reported()).state).toBeCloseTo(350, 0);

        await drag(50);
        await expect.poll(width, {message: 'the dragged sidebar settles at 400px', timeout: 5000})
            .toBeCloseTo(400, 0);

        await expect.poll(async () => (await reported()).aria, {
            message: 'aria-valuenow follows the pointer commit before a keypress', timeout: 5000
        }).toBeCloseTo(400, 0);
        await expect.poll(async () => (await reported()).state, {
            message: 'the worker separatorValue follows the pointer commit before a keypress', timeout: 5000
        }).toBeCloseTo(400, 0);

        await handle.focus();
        expect((await reported()).aria, 'focus keeps reporting the settled width').toBeCloseTo(await width(), 0);
        expect((await reported()).state, 'focus keeps the worker value at the settled width')
            .toBeCloseTo(await width(), 0);

        await page.keyboard.press('ArrowRight');
        await expect.poll(width, {message: 'the subsequent arrow press grows the sidebar', timeout: 5000})
            .toBeCloseTo(410, 0);
        await expect.poll(async () => (await reported()).aria).toBeCloseTo(410, 0);
        await expect.poll(async () => (await reported()).state).toBeCloseTo(410, 0);

        await drag(-10);
        await expect.poll(width, {message: 'dragging back restores the 400px width', timeout: 5000})
            .toBeCloseTo(400, 0);
        await expect.poll(async () => (await reported()).aria).toBeCloseTo(400, 0);
        await expect.poll(async () => (await reported()).state).toBeCloseTo(400, 0);

        // A cancelled drag publishes nothing: width and both reported values stay at 400px
        const box = await handle.boundingBox(),
              x   = box.x + box.width / 2,
              y   = box.y + 100;

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.waitForTimeout(120);
        await page.mouse.move(x + 60, y, {steps: 10});
        await page.keyboard.press('Escape');
        await page.mouse.up();

        expect(await width(), 'a cancelled drag leaves the pane at its committed width').toBeCloseTo(400, 0);
        expect((await reported()).aria, 'a cancelled drag never exposes the uncommitted width').toBeCloseTo(400, 0);
        expect((await reported()).state, 'a cancelled drag never commits the uncommitted width').toBeCloseTo(400, 0);

        // An arrow pressed right after the release continues from the dragged width
        await drag(50);
        await page.keyboard.press('ArrowRight');
        await expect.poll(width, {message: 'the arrow keeps the drag before it', timeout: 5000}).toBeCloseTo(460, 0);
        await expect.poll(async () => (await reported()).aria).toBeCloseTo(460, 0)
    });

    test('discrete commits work with liveResize false', async ({neo, page}) => {
        await mountFixture(page, neo, {liveResize: false});

        const start = await extentOf(page, 'splitter-kb-next', 'width');

        await page.locator('#splitter-kb-handle').focus();
        await pressAndSettle(page, 'ArrowLeft', 3);

        expect(await extentOf(page, 'splitter-kb-next', 'width') - start, 'three presses grow the target by 30px')
            .toBeCloseTo(30, 0)
    });

    test('a horizontal divider answers up/down and leaves left/right native', async ({neo, page}) => {
        await mountFixture(page, neo, {direction: 'horizontal', minWidth: 100});

        const handle = page.locator('#splitter-kb-handle');

        await expect(handle).toHaveAttribute('aria-orientation', 'horizontal');

        const start = await extentOf(page, 'splitter-kb-next', 'height');

        await handle.focus();

        // pointer parity: ArrowDown moves the divider down, shrinking the next (bottom) pane
        await pressAndSettle(page, 'ArrowDown', 3);

        expect(start - await extentOf(page, 'splitter-kb-next', 'height'), 'three presses shrink the height by 30px')
            .toBeCloseTo(30, 0);

        // keep shrinking onto the 100px floor and hold
        await pressAndSettle(page, 'ArrowDown', 10);

        expect(await extentOf(page, 'splitter-kb-next', 'height'), 'the 100px floor is hit and held')
            .toBeCloseTo(100, 0);
        expect(Number(await handle.getAttribute('aria-valuenow')))
            .toBeCloseTo(100, 0);

        // ArrowUp grows again
        await pressAndSettle(page, 'ArrowUp', 2);

        expect(await extentOf(page, 'splitter-kb-next', 'height') - 100, 'two presses grow the height by 20px')
            .toBeCloseTo(20, 0);

        // left/right are the perpendicular pair here: inert on the divider
        const before = await extentOf(page, 'splitter-kb-next', 'height');

        await pressAndSettle(page, 'ArrowRight', 2);

        expect(await extentOf(page, 'splitter-kb-next', 'height'), 'perpendicular arrows are inert')
            .toBeCloseTo(before, 0)
    });

    test('resizeTarget previous resizes the pane before the divider', async ({neo, page}) => {
        await mountFixture(page, neo, {resizeTarget: 'previous', minWidth: 380});

        const handle = page.locator('#splitter-kb-handle');

        await expect(handle).toHaveAttribute('aria-controls', 'splitter-kb-previous');

        const start = await extentOf(page, 'splitter-kb-previous', 'width');

        await handle.focus();

        // previous target: ArrowRight moves the divider right and GROWS the previous pane
        await pressAndSettle(page, 'ArrowRight', 3);

        expect(await extentOf(page, 'splitter-kb-previous', 'width') - start, 'three presses grow the previous pane')
            .toBeCloseTo(30, 0);

        await pressAndSettle(page, 'ArrowLeft', 20);

        expect(await extentOf(page, 'splitter-kb-previous', 'width'), 'the previous pane honours its own floor')
            .toBeCloseTo(380, 0);
        expect(Number(await handle.getAttribute('aria-valuenow')))
            .toBeCloseTo(380, 0)
    });

    test('CSS max-width parity: the commit never reports more than the pane can render', async ({neo, page}) => {
        await mountFixture(page, neo, {maxWidth: '540px', oppositeMin: 380});

        const handle = page.locator('#splitter-kb-handle');

        await handle.focus();

        // 10 x 10px of growth demand would land on 595px; the CSS cap holds it at 540px
        await pressAndSettle(page, 'ArrowLeft', 10);

        await expect.poll(async () => (await neo.getConfig('splitter-kb-next', 'wrapperStyle'))?.width, {
            message: 'wrapperStyle.width stops at the CSS max, no one-step overshoot'
        }).toBe('540px');

        const rendered = await extentOf(page, 'splitter-kb-next', 'width');

        expect(rendered, 'the rendered pane matches the CSS cap').toBeCloseTo(540, 0);
        expect(Number(await handle.getAttribute('aria-valuenow')), 'aria-valuenow stays truthful')
            .toBeCloseTo(rendered, 0);
        expect(Number(await handle.getAttribute('aria-valuemax')), 'aria-valuemax folds the CSS cap in')
            .toBeCloseTo(540, 0);

        // the opposite sibling's own floor keeps its side from collapsing under the same presses
        expect(await extentOf(page, 'splitter-kb-previous', 'width'), 'the opposite pane keeps its 380px floor')
            .toBeGreaterThanOrEqual(379)
    });

    test('dynamic layout changes refresh the exposed ARIA bounds', async ({neo, page}) => {
        await mountFixture(page, neo);

        const handle = page.locator('#splitter-kb-handle');

        await expect(handle).toHaveAttribute('aria-valuemax', '990');

        // the parent container shrinks under the splitter: bounds and value must follow the DOM
        await neo.setConfig('splitter-kb-root', {width: 700});

        await expect.poll(async () => Number(await handle.getAttribute('aria-valuemax')), {
            message: 'aria-valuemax follows the parent resize'
        }).toBe(690);

        await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow')), {
            message: 'aria-valuenow tracks the rendered pane width'
        }).toBeCloseTo(await extentOf(page, 'splitter-kb-next', 'width'), 0);

        // flipping the target re-points the exposure at the other pane
        await neo.setConfig('splitter-kb-handle', {resizeTarget: 'previous'});

        await expect(handle).toHaveAttribute('aria-controls', 'splitter-kb-previous');

        await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow')), {
            message: 'aria-valuenow now reports the previous pane'
        }).toBeCloseTo(await extentOf(page, 'splitter-kb-previous', 'width'), 0)
    });

    test('disabled paths refuse: a disabled splitter loses its tab stop, a disabled target never moves', async ({neo, page}) => {
        await mountFixture(page, neo);

        const handle = page.locator('#splitter-kb-handle');

        // the selected sibling is disabled: the separator stays focusable but resizes nothing
        await neo.setConfig('splitter-kb-next', {disabled: true});

        const start = await extentOf(page, 'splitter-kb-next', 'width');

        await handle.focus();
        await pressAndSettle(page, 'ArrowLeft', 3);

        expect(await extentOf(page, 'splitter-kb-next', 'width'), 'a disabled target refuses keyboard resizes')
            .toBeCloseTo(start, 0);

        // the splitter itself is disabled: no tab stop, announced disabled, keys do nothing
        await neo.setConfig('splitter-kb-handle', {disabled: true});

        await expect(handle).toHaveAttribute('aria-disabled', 'true');
        await expect(handle).toHaveAttribute('tabindex', '-1');

        await pressAndSettle(page, 'ArrowLeft', 3);

        expect(await extentOf(page, 'splitter-kb-next', 'width'), 'a disabled splitter commits nothing')
            .toBeCloseTo(start, 0);

        // recovery: re-enabling restores the affordance and the resize
        await neo.setConfig('splitter-kb-handle', {disabled: false});
        await neo.setConfig('splitter-kb-next', {disabled: false});

        await expect(handle, 'aria-disabled is cleared').not.toHaveAttribute('aria-disabled', /.*/);
        await expect(handle).toHaveAttribute('tabindex', '0');

        await handle.focus();
        await pressAndSettle(page, 'ArrowLeft', 3);

        expect(await extentOf(page, 'splitter-kb-next', 'width') - start, 'the resize works again after re-enabling')
            .toBeGreaterThanOrEqual(29)
    });

    test('the movement axis is handled, the perpendicular pair stays native inside a scrollable container', async ({neo, page}) => {
        await mountFixture(page, neo, {scrollable: true});

        const host      = page.locator('#splitter-kb-scrollhost'),
              handle    = page.locator('#splitter-kb-handle'),
              scrollTop = () => host.evaluate(node => node.scrollTop);

        expect(await host.evaluate(node => node.scrollHeight > node.clientHeight),
            'the fixture actually scrolls').toBe(true);

        // Chrome animates a key's scroll, so a position read after a press depends on the machine.
        // Whether the browser may scroll is decided in the event itself: read it after DomEvents had it.
        await page.evaluate(() => {
            window.prevented = {};
            window.addEventListener('keydown', event => {window.prevented[event.key] = event.defaultPrevented})
        });

        await handle.focus();

        const before   = await extentOf(page, 'splitter-kb-next', 'width'),
              atScroll = await scrollTop();

        await pressAndSettle(page, 'ArrowLeft', 3);

        expect(await extentOf(page, 'splitter-kb-next', 'width') - before, 'axis arrows resize the pane')
            .toBeCloseTo(30, 0);

        await pressAndSettle(page, 'ArrowDown', 2);

        await expect.poll(scrollTop, {message: 'perpendicular arrows keep scrolling the container'})
            .toBeGreaterThan(atScroll);

        expect(await page.evaluate(() => window.prevented), 'only the axis pair loses its browser default')
            .toEqual({ArrowDown: false, ArrowLeft: true})
    });

    test('the shipped workbench separator is named, reachable and resizes the Inbox pane', async ({page}) => {
        await page.goto('/examples/component/splitter/index.html');

        const handle = page.locator('.neo-splitter').first();

        await expect(handle).toBeAttached();
        await expect(handle).toHaveAttribute('role', 'separator');
        await expect(handle, 'the workbench separator carries an accessible name')
            .toHaveAttribute('aria-label', /.+/);
        await expect(handle).toHaveAttribute('aria-controls', /.+/);

        const panes  = page.locator('.neo-examples-splitter-pane'),
              inbox  = panes.nth(1),
              before = (await inbox.boundingBox()).width;

        await handle.focus();
        await pressAndSettle(page, 'ArrowLeft', 3);

        expect((await inbox.boundingBox()).width - before, 'the Inbox pane grows from the keyboard')
            .toBeGreaterThanOrEqual(29)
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

        const before = await extentOf(page, 'dock-kb-a', 'width');

        await page.locator('#dock-kb-s').focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);

        expect(await extentOf(page, 'dock-kb-a', 'width'), 'arrow keys commit nothing on the dock path')
            .toBeCloseTo(before, 0);

        const document_ = await neo.getConfig('dock-kb-s', 'dockZoneDocument');

        expect(document_.nodes['kb-split-1'].sizes, 'the persisted dock document is untouched')
            .toEqual([0.5, 0.5])
    })
});
