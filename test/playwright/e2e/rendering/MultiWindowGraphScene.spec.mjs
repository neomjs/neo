import {expect, test}                         from '../../fixtures.mjs';
import {attachPageSharedAppWorker}            from '../../sharedWorkerAppWorker.mjs';
import {countPixelsUnlikeDominant, decodePng} from '../utils/pngPixels.mjs';

/**
 * @summary One `Neo.canvas.MultiWindowGraphScene` behind two real browser windows that overlap on the desktop. Where
 * they overlap, both have to show the same pixels: after the first frame, after a move, and after a drag or a wheel in
 * either of them. At rest neither draws. The window that opened everything closes, and the other one goes on.
 *
 * Fixture: the demo scene of `examples/component/graphScene` with SharedWorkers. Each window holds nothing but a
 * `Neo.component.GraphScene`, the component as it is, because a call that names its canvas reaches the shared scene.
 */
const
    EXAMPLE = '/examples/component/graphScene/index.html',
    SCENE   = 'desk',
    SIZE    = {height: 600, width: 800},
    WORLD   = {height: 720, width: 1300, x: 0, y: 0};

/**
 * @summary The stats of the shared scene, read through the App Worker as an app reads them.
 * @param {Object} desk
 * @returns {Promise<Object>}
 */
const readStats = ({appWorker, routeId}) => appWorker.evaluate(({canvasId, windowId}) =>
    Neo.canvas.GraphSceneRegistry.getStats({canvasId, windowId}), {canvasId: SCENE, windowId: routeId()});

/**
 * @summary Says where the windows lie on the desktop.
 * @param {Object} desk
 * @returns {Promise<void>}
 */
const placeWindows = ({appWorker, places, routeId}) => appWorker.evaluate(data => Neo.canvas.GraphSceneRegistry.setWindows(data), {
    canvasId: SCENE, pixelRatio: 2, windowId: routeId(), windows: Object.entries(places).map(([canvasId, place]) => ({canvasId, ...SIZE, ...place})), world: WORLD
});

/**
 * @summary Waits until every window shows the scene as it is now.
 * @param {Object} desk
 * @returns {Promise<void>}
 */
const windowsDrawn = async ({appWorker, places, routeId}) => {
    expect(await appWorker.evaluate(({canvasIds, windowId}) => Promise.all(canvasIds.map(canvasId =>
        Neo.canvas.GraphSceneRegistry.whenDrawn({canvasId, windowId}))), {canvasIds: Object.keys(places), windowId: routeId()})).toEqual(Object.keys(places).map(() => true))
};

/**
 * @summary Leaves nothing in a window but one graph component that fills it.
 * @param {Object} desk
 * @param {String} canvasId
 * @returns {Promise<void>}
 */
const fillWindow = ({appWorker, places}, canvasId) => appWorker.evaluate(({canvasId, windowId}) => {
    const {mainView} = Neo.apps[windowId];

    mainView.removeAll();
    mainView.add({
        module   : Neo.component.GraphScene,
        flex     : 1,
        id       : canvasId,
        listeners: {nodeClick: ({index}) => {(globalThis.clicked ??= []).push([canvasId, index])}},
        style    : {minHeight: 0}
    })
}, {canvasId, windowId: places[canvasId].windowId});

/**
 * @summary The id of a window whose app has started.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String>}
 */
const startedWindow = async page => {
    await page.setViewportSize(SIZE);
    await expect(page.locator('canvas.neo-graph-scene')).toBeVisible({timeout: 30000});

    return page.evaluate(() => Neo.worker.Manager.windowId)
};

/**
 * @summary What a window shows of an area of the desktop, as the compositor painted it.
 * @param {import('@playwright/test').Page} page
 * @param {Object} place `{x, y}` of the window
 * @param {Object} area `{height, width, x, y}` on the desktop
 * @returns {Promise<Buffer>}
 */
const shoot = (page, place, {height, width, x, y}) => page.screenshot({clip: {height, width, x: x - place.x, y: y - place.y}, scale: 'device'});

/**
 * @summary Waits until two windows show the same pixels where they overlap, and something in them. Before the browser has
 * brought the first picture to the screen, both are empty and therefore equal, so one sample has to hold all of it.
 * @param {Array} first `[page, place]`
 * @param {Array} second
 * @param {String} message
 * @returns {Promise<Buffer>} The first window's picture
 */
const expectSamePixels = async ([pageA, placeA], [pageB, placeB], message) => {
    const x    = Math.max(placeA.x, placeB.x),
          y    = Math.max(placeA.y, placeB.y),
          area = {height: Math.min(placeA.y, placeB.y) + SIZE.height - y, width: Math.min(placeA.x, placeB.x) + SIZE.width - x, x, y};

    let picture;

    await expect.poll(async () => {
        const shots  = [await shoot(pageA, placeA, area), await shoot(pageB, placeB, area)],
              [a, b] = shots.map(decodePng);

        picture = shots[0];

        let differ = a.pixels.length === b.pixels.length ? 0 : Infinity;

        for (let i = 0; i < a.pixels.length; i++) {
            differ += a.pixels[i] !== b.pixels[i]
        }

        return {differ, height: a.height, isEmpty: countPixelsUnlikeDominant(picture).unlike <= 5000, width: a.width}
    }, {message, timeout: 10000}).toEqual({differ: 0, height: area.height * 2, isEmpty: false, width: area.width * 2});

    return picture
};

test.describe('Neo.canvas.MultiWindowGraphScene — one scene behind two browser windows', () => {
    test.setTimeout(120000);
    test.use({deviceScaleFactor: 2, viewport: SIZE});

    let desk, errors, popup;

    test.beforeEach(async ({browser, context, page}) => {
        errors = [];

        context.on('page', target => target.on('pageerror', error => errors.push(String(error))));
        page.on('pageerror', error => errors.push(String(error)));

        await context.route('**/examples/component/graphScene/neo-config.json*', async route => {
            const response = await route.fetch({maxRetries: 2}), json = JSON.parse(await response.text());

            await route.fulfill({response, body: JSON.stringify({...json, useSharedWorkers: true})})
        });

        await page.goto(EXAMPLE);

        const windowA = await startedWindow(page);

        [popup] = await Promise.all([
            page.waitForEvent('popup'),
            page.evaluate(url => {window.open(url, 'graph-scene-b')}, EXAMPLE)
        ]);

        desk = {
            appWorker: await attachPageSharedAppWorker({browser, page}),
            places   : {'desk-a': {windowId: windowA, x: 0, y: 0}, 'desk-b': {windowId: await startedWindow(popup), x: 500, y: 120}},
            // any open window routes a call to the Canvas Worker they share
            routeId  : () => Object.values(desk.places).at(-1).windowId
        };

        await desk.appWorker.evaluate(async windowId => {
            await Neo.worker.Canvas.loadModule({path: 'src/canvas/GraphSceneRegistry.mjs', windowId});
            globalThis.demoScene = Neo.apps[windowId].mainView.getReference('canvas').scene
        }, windowA);

        // the windows first: a component that mounts on a canvas nobody named starts a scene of its own there
        await placeWindows(desk);
        await fillWindow(desk, 'desk-a');
        await fillWindow(desk, 'desk-b');
        await desk.appWorker.evaluate(data => Neo.canvas.GraphSceneRegistry.setScene({...data, ...globalThis.demoScene}), {canvasId: SCENE, windowId: windowA});
        await windowsDrawn(desk)
    });

    test.afterEach(async () => {
        await desk?.appWorker?.close().catch(() => {});
        await popup?.close().catch(() => {})
    });

    test('the overlap shows the same pixels at once, after a move, a drag and a wheel; at rest nothing is drawn', async ({page}) => {
        const {places} = desk, a = [page, places['desk-a']], b = [popup, places['desk-b']];

        const first = await expectSamePixels(a, b, 'on arrival');

        // AC-3: at rest
        const rest = await readStats(desk);

        // wall-clock-under-test: a second in which neither window may draw (AC-3)
        await page.waitForTimeout(1000);
        expect(await readStats(desk), 'a second without a change: no frame, no copy, no upload').toEqual(rest);
        expect(rest).toMatchObject({canvas: [WORLD.width * 2, WORLD.height * 2], counts: {nodes: 240}, owed: false, uploads: 1});

        // AC-2: a move
        places['desk-b'].x = 420;
        await placeWindows(desk);
        await expectSamePixels(a, b, 'after the second window moved');

        const moved = await readStats(desk);

        expect([moved.frames, moved.uploads]).toEqual([rest.frames, 1]);
        expect(moved.windows.map(item => item.copies)).toEqual([rest.windows[0].copies, rest.windows[1].copies + 1]);

        // AC-5: a drag in the second window and a wheel in the first move the one camera
        await popup.mouse.move(400, 300);
        await popup.mouse.down();
        await popup.mouse.move(490, 320, {steps: 6});
        await popup.mouse.up();
        await expect.poll(async () => (await readStats(desk)).camera.yaw - rest.camera.yaw).toBeCloseTo(90 * .006, 5);

        const turned = await expectSamePixels(a, b, 'after a drag in the second window');

        expect(turned.equals(first), 'the drag changed the picture').toBe(false);

        await page.mouse.move(600, 300);
        await page.mouse.wheel(0, -240);
        await expect.poll(async () => (await readStats(desk)).camera.dist).toBeLessThan(rest.camera.dist * .9);
        await expectSamePixels(a, b, 'after a wheel in the first window');

        // the component's own click, in the second window: the node that lies there
        const label = (await readStats(desk)).labels.drawn.find(({x, y}) => x > places['desk-b'].x + 40 && y > 160 && x < 1200 && y < 680);

        await popup.mouse.click(label.x - places['desk-b'].x, label.y - places['desk-b'].y);
        await expect.poll(() => desk.appWorker.evaluate(() => globalThis.clicked)).toEqual([['desk-b', label.index]]);

        expect((await readStats(desk)).uploads).toBe(1);
        expect(errors).toEqual([])
    });

    test('the window that opened the scene closes, the other goes on, and a new one shows the current camera', async ({context, page}) => {
        const {places} = desk, placeA = places['desk-a'];

        delete places['desk-a'];
        await page.close();
        await expect.poll(async () => (await readStats(desk)).windows.map(item => item.canvasId)).toEqual(['desk-b']);

        const before = await readStats(desk);

        await popup.mouse.move(400, 300);
        await popup.mouse.down();
        await popup.mouse.move(280, 260, {steps: 6});
        await popup.mouse.up();
        await expect.poll(async () => (await readStats(desk)).camera.yaw - before.camera.yaw).toBeCloseTo(-120 * .006, 5);

        const [next] = await Promise.all([
            context.waitForEvent('page'),
            popup.evaluate(url => {window.open(url, 'graph-scene-c')}, EXAMPLE)
        ]);

        places['desk-c'] = {...placeA, windowId: await startedWindow(next)};
        await placeWindows(desk);
        await fillWindow(desk, 'desk-c');
        await windowsDrawn(desk);
        await expectSamePixels([next, placeA], [popup, places['desk-b']], 'a window opened after the first one closed');

        const after = await readStats(desk);

        expect(after.camera.yaw).toBeCloseTo(before.camera.yaw - 120 * .006, 5);
        expect([after.uploads, after.restores]).toEqual([1, 0]);
        expect(errors).toEqual([]);

        await next.close()
    })
});
