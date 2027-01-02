import {expect, test}                                      from '../../fixtures.mjs';
import {attachPageSharedAppWorker, attachPageSharedWorker} from '../../sharedWorkerAppWorker.mjs';
import {keepResolutionQueries, setRatio}                   from '../utils/pixelRatio.mjs';
import {countPixelsUnlikeDominant, decodePng}              from '../utils/pngPixels.mjs';

/**
 * @summary One `Neo.canvas.MultiWindowGraphScene` behind two real browser windows that overlap on the desktop. Where
 * they overlap, both have to show the same pixels: after the first frame, after a move, and after a drag or a wheel in
 * either of them. At rest neither draws. The window that opened everything closes, and the other one goes on. On two
 * monitors of different sharpness every light lies in the same place and is as bright as on the other one.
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

/**
 * @summary Measures single lights in a picture: where the middle of their light is, and how much of it there is.
 * @param {Buffer} picture
 * @param {Object[]} lights `{x, y}` each, in CSS pixels of the picture
 * @param {Number} ratio Pixels of the picture per CSS pixel
 * @returns {{light: Number, x: Number, y: Number}[]} `light` counts per CSS area, so two ratios compare
 */
const measureLights = (picture, lights, ratio) => {
    const {channels, height, pixels, width} = decodePng(picture), ground = pixels.subarray(0, 3), reach = 7 * ratio;

    return lights.map(({x, y}) => {
        let light = 0, sumX = 0, sumY = 0;

        for (let row = Math.max(0, Math.floor(y * ratio - reach)); row < Math.min(height, y * ratio + reach); row++) {
            for (let column = Math.max(0, Math.floor(x * ratio - reach)); column < Math.min(width, x * ratio + reach); column++) {
                const at = (row * width + column) * channels, value = [0, 1, 2].reduce((sum, i) => sum + Math.abs(pixels[at + i] - ground[i]), 0);

                light += value;
                sumX  += value * (column + .5);
                sumY  += value * (row + .5)
            }
        }

        return {light: light / ratio ** 2, x: sumX / light / ratio, y: sumY / light / ratio}
    })
};

test.describe('Neo.canvas.MultiWindowGraphScene — one scene behind two browser windows', () => {
    test.setTimeout(120000);
    test.use({deviceScaleFactor: 2, viewport: SIZE});

    let desk, errors, popup;

    test.beforeEach(async ({browser, context, page}) => {
        errors = [];

        await context.addInitScript(keepResolutionQueries);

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
    });

    test.describe('on two monitors of different sharpness', () => {
        let canvasWorker, monitors;

        test.beforeEach(async ({browser, context, page}) => {
            canvasWorker = await attachPageSharedWorker({browser, name: 'canvas', page});
            monitors     = await Promise.all([page, popup].map(async page => ({page, session: await context.newCDPSession(page)})))
        });

        test.afterEach(() => canvasWorker?.close());

        /**
         * @summary Puts the two windows onto monitors with these ratios, and waits until each has told the scene its own.
         * @param {Number[]} ratios
         * @returns {Promise<void>}
         */
        const useMonitors = async ratios => {
            await Promise.all(monitors.map((monitor, i) => setRatio({...monitor, deviceScaleFactor: ratios[i], size: SIZE})));
            await expect.poll(async () => (await readStats(desk)).windows.map(item => item.pixelRatio)).toEqual(ratios);
            await windowsDrawn(desk)
        };

        /**
         * @summary Replaces the scene by single lights, each about two pixels of the sharper monitor wide.
         * @param {Object[]} lights `{x, y}` each, in CSS pixels of the desktop
         * @returns {Promise<void>}
         */
        const setLights = async lights => {
            await canvasWorker.evaluate(({canvasId, lights, world}) => {
                const scene = Neo.canvas.GraphSceneRegistry.instances.get(canvasId);

                scene.setCamera({pitch: 0, touched: true, yaw: 0});

                // seen from the front, a step on the desktop is the same step in the scene everywhere
                const project  = (...point) => scene.constructor.project(scene.matrix(false), ...point, world.width, world.height),
                      [x0, y0] = project(0, 0, 0),
                      [x1, y1] = project(1, 1, 0);

                scene.setScene({
                    colors   : Array(lights.length * 3).fill(0),
                    positions: lights.flatMap(({x, y}) => [(x - x0) / (x1 - x0), (y - y0) / (y1 - y0), 0]),
                    sizes    : Array(lights.length).fill(.6)
                })
            }, {canvasId: SCENE, lights, world: WORLD});
            await windowsDrawn(desk)
        };

        /**
         * @summary Measures the lights in both windows. A frame reaches the screen a moment after the worker has drawn it, and the
         * scene stands still meanwhile, so the pictures count as soon as no light is missing. They come from the protocol, because a
         * screenshot of Playwright gives a page its context's ratio back.
         * @param {Object[]} lights
         * @param {Number[]} ratios
         * @returns {Promise<Object[][]>} Per window, in CSS pixels of the desktop
         */
        const seeLights = async (lights, ratios) => {
            const places   = Object.values(desk.places),
                  isInside = (place, {x, y}) => x > place.x + 2 && x < place.x + SIZE.width - 2 && y > place.y + 2 && y < place.y + SIZE.height - 2;

            let seen;

            await expect.poll(async () => {
                seen = await Promise.all(places.map(async (place, i) => {
                    const {data} = await monitors[i].session.send('Page.captureScreenshot', {format: 'png'}),
                          local  = measureLights(Buffer.from(data, 'base64'), lights.map(({x, y}) => ({x: x - place.x, y: y - place.y})), ratios[i]);

                    return local.map(({light, x, y}) => ({light, x: x + place.x, y: y + place.y}))
                }));

                return lights.filter((light, i) =>
                    places.some((place, k) => isInside(place, light) && !seen[k][i].light) || seen.every(picture => !picture[i].light)).length
            }, {message: 'lights that a window should show and does not', timeout: 10000}).toBe(0);

            return seen
        };

        for (const ratios of [[2, 1], [1.5, 1]]) {
            test(`${ratios.join(' beside ')}: each light lies in one place, as bright in both windows, and on the seam it is there once`, async () => {
                const {places} = desk, lights = [];

                await useMonitors(ratios);

                // where the windows overlap, between two pixels in every possible way
                for (let x = 512; x < 780; x += 13.7) {
                    for (let y = 132; y < 580; y += 13.3) {
                        lights.push({x: x + y * .01, y: y + x * .01})
                    }
                }

                let other, sharp;

                await setLights(lights);

                // the scene before has light around every one of these places, so a window that still shows it lacks none
                await expect(async () => {
                    [sharp, other] = await seeLights(lights, ratios);

                    const away = other.map(({x, y}, i) => Math.hypot(x - sharp[i].x, y - sharp[i].y));

                    expect(Math.max(...away), 'the farthest from its place, in CSS pixels').toBeLessThan(.5)
                }).toPass({timeout: 10000});

                const bright = other.map(({light}, i) => light / sharp[i].light);

                expect(Math.min(...bright), 'the one that lost most of its light').toBeGreaterThan(.5);
                expect(Math.max(...bright), 'the one that gained most').toBeLessThan(1.6);

                // lights across the edge between two windows side by side, at a place no pixel of the picture begins
                const seam = Array.from({length: 21}, (light, i) => ({x: 817 + (i - 10) * .1, y: 200 + i * 15.1}));

                await setLights(seam);
                places['desk-a'].x = 401;
                await placeWindows(desk);

                const [whole] = await seeLights(seam, ratios);

                Object.assign(places['desk-a'], {x: 17});
                Object.assign(places['desk-b'], {x: 817});
                await placeWindows(desk);

                const [left, right] = await seeLights(seam, ratios),
                      both          = whole.map(({light}, i) => (left[i].light + right[i].light) / light);

                expect(left.filter(({light}, i) => light > whole[i].light * .1 && light < whole[i].light * .9).length, 'lights that the edge cuts').toBeGreaterThan(2);
                expect(Math.min(...both), 'the most that got lost at the edge').toBeGreaterThan(.7);
                expect(Math.max(...both), 'the most that is there twice').toBeLessThan(1.6);
                expect(errors).toEqual([])
            })
        }

        test('the picture follows the sharpest window: to another monitor, back, and when it closes', async ({page}) => {
            const state = () => canvasWorker.evaluate(canvasId => {
                const scene = Neo.canvas.GraphSceneRegistry.instances.get(canvasId);

                return {canvas: scene.getStats().canvas, labels: scene.surfaces.labels.ratio, uploads: scene.uploads}
            }, SCENE);

            for (const [ratios, ratio] of [[[2, 1], 2], [[1, 1], 1], [[1, 1.5], 1.5], [[2, 1], 2]]) {
                await useMonitors(ratios);
                expect(await state(), `monitors of ${ratios.join(' and ')}`).toEqual({canvas: [WORLD.width * ratio, WORLD.height * ratio], labels: ratio, uploads: 1})
            }

            delete desk.places['desk-a'];
            await page.close();
            await expect.poll(state).toEqual({canvas: [WORLD.width, WORLD.height], labels: 1, uploads: 1});
            expect(errors).toEqual([])
        })
    })
});
