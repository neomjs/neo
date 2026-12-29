import {expect, test} from '../../fixtures.mjs';

/**
 * @summary `Neo.canvas.GraphScene` drawing a real WebGL2 scene on the canvas worker, read through the example's
 * stats: a scene draws on arrival and nothing while idle, a drag orbits, the drawing buffer follows the device
 * pixel ratio, labels follow their nodes, a fly-to centres its node, the wheel brings the near look's names and
 * floor, a lost context comes back with its scene and its labels, and a resize keeps it.
 *
 * Fixture: `examples/component/graphScene`, whose demo scene of 240 nodes has 458 edges, one path, a label on each
 * of the path's 20 nodes, and a name, its index, on every node; its renderer's near look has a 6 px floor.
 */
const
    EXAMPLE = '/examples/component/graphScene/index.html',
    SCENE   = {nodes: 240, edges: 458, paths: 1};

let reads = 0;

/**
 * @summary Clicks "Read stats" and waits for that read's JSON on the stats line.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function readStats(page) {
    const read  = ++reads;
    let   stats = null;

    await page.getByRole('button', {name: 'Read stats'}).click();
    await expect.poll(async () => {
        stats = JSON.parse(await page.locator('.graph-scene-stats').getAttribute('data-stats') || 'null');
        return stats?.read
    }, {message: `stats read ${read} lands`}).toBe(read);

    return stats
}

/**
 * @summary Reads the stats until they satisfy a predicate.
 * @param {import('@playwright/test').Page} page
 * @param {Function} predicate
 * @param {String} message
 * @returns {Promise<Object>}
 */
async function statsWhen(page, predicate, message) {
    let stats = null;

    await expect.poll(async () => predicate(stats = await readStats(page)), {message, timeout: 10000}).toBe(true);

    return stats
}

/**
 * @summary Waits for the demo scene drawn into a buffer of the canvas's CSS size at a pixel ratio of 2, with no
 * frame owed. Boot draws the scene before the first resize report lands, and the report resizes the buffer before
 * the frame it owes draws, so until `owed` clears a read pairs the new buffer with the boot frame's drawing.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function sizedSceneDrawn(page) {
    const
        box  = await page.locator('canvas').boundingBox(),
        size = [Math.floor(box.width * 2), Math.floor(box.height * 2)];

    return statsWhen(page, stats => stats.frames > 0 && !stats.owed && stats.counts?.nodes === SCENE.nodes &&
        stats.canvas?.[0] === size[0] && stats.canvas?.[1] === size[1], 'the demo scene is drawn at the CSS size times the ratio')
}

test.describe('Neo.canvas.GraphScene — a WebGL2 scene on the canvas worker', () => {
    test.use({deviceScaleFactor: 2, viewport: {width: 1000, height: 700}});

    test.beforeEach(async ({page}) => {
        reads = 0;
        await page.goto(EXAMPLE);
        await expect(page.locator('canvas')).toBeVisible({timeout: 30000})
    });

    test('four parts reproduce the whole demo scene', async ({page}, testInfo) => {
        await sizedSceneDrawn(page);

        const worker = page.workers().find(item => item.url().includes('worker/Canvas'));

        expect(worker, page.workers().map(item => item.url()).join(', ')).toBeTruthy();

        const {errors, images, max, scales, seam} = await worker.evaluate(async () => {
            const
                renderer = Neo.examples.component.graphScene.Renderer,
                {gl}     = renderer,
                width    = 800,
                height   = 600,
                w        = width / 2,
                h        = height / 2,
                parts    = new Uint8Array(width * height * 4),
                scales   = [],
                // Read in one worker task before a host resize or buffer presentation can intervene.
                draw     = (width, height, view) => {
                    renderer.updateSize({width, height});
                    renderer.setView(view);
                    renderer.render();
                    scales.push(renderer.pointScale());

                    const pixels = new Uint8Array(width * height * 4);

                    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
                    return pixels
                },
                whole = draw(width, height, null);

            for (const y of [0, h]) {
                for (const x of [0, w]) {
                    const pixels = draw(w, h, {height, width, x, y});

                    // WebGL reads rows from the bottom.
                    for (let row = 0; row < h; row++) {
                        parts.set(pixels.subarray(row * w * 4, (row + 1) * w * 4), ((h - y + row) * width + x) * 4)
                    }
                }
            }

            let max = 0, errors = 0;

            for (let i = 0; i < whole.length; i++) {
                const delta = Math.abs(whole[i] - parts[i]);

                max = Math.max(max, delta);
                if (delta > 2) errors++
            }

            // Isolate a near name above a single point. Only glyphs can paint the rows above the gap.
            renderer.setScene({positions: [0, 0, 0], sizes: [4], names: {texts: ['Across the seam']}});
            renderer.camera.dist = renderer.fittedDistance * 0.5;
            renderer.camera.touched = true;

            const seam = [0, w].map(x => {
                const pixels = draw(w, height, {height, width, x, y: 0});

                return pixels.subarray((h + 8) * w * 4).some(value => value > 0)
            });

            const images = await Promise.all([whole, parts].map(async pixels => {
                const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d'),
                      frame  = context.createImageData(width, height);

                for (let row = 0; row < height; row++) {
                    frame.data.set(pixels.subarray(row * width * 4, (row + 1) * width * 4), (height - row - 1) * width * 4)
                }

                // WebGL supplies premultiplied colour. Show it on opaque black.
                for (let i = 3; i < frame.data.length; i += 4) {
                    frame.data[i] = 255
                }

                context.putImageData(frame, 0, 0);
                const reader = new globalThis.FileReaderSync();

                return reader.readAsDataURL(await canvas.convertToBlob()).split(',')[1]
            }));

            return {errors, images, max, scales, seam}
        });

        for (const [index, name] of ['whole', 'four-parts'].entries()) {
            await testInfo.attach(name, {body: Buffer.from(images[index], 'base64'), contentType: 'image/png'})
        }

        testInfo.annotations.push({type: 'Maximum RGBA difference', description: String(max)});
        expect(scales).toEqual(Array(7).fill(1.5));
        expect(seam).toEqual([true, true]);
        expect(max, `${errors} channels outside tolerance`).toBeLessThanOrEqual(2)
    });

    test('a scene draws on arrival and nothing while idle; a drag orbits; the buffer is the size times the ratio', async ({page}) => {
        let drawn = await sizedSceneDrawn(page);

        // boot can still reach the renderer after its first sized frame, so a frame with nothing changed can land in
        // the idle second: it is timed from two reads that agree
        await expect.poll(async () => {
            const previous = drawn.frames;

            drawn = await readStats(page);
            return drawn.frames === previous
        }, {message: 'the boot frames settle', timeout: 10000}).toBe(true);

        expect(drawn.counts).toEqual(SCENE);
        expect(drawn.contextLost).toBe(false);

        const box = await page.locator('canvas').boundingBox();

        expect(drawn.canvas, 'the drawing buffer is the CSS size at a pixel ratio of 2').toEqual([Math.floor(box.width * 2), Math.floor(box.height * 2)]);

        // wall-clock-under-test: frames are owed to changes, never to a clock, so a second passes with none
        await page.waitForTimeout(1000);

        const idle = await readStats(page);

        expect(idle.frames, 'an idle second draws nothing').toBe(drawn.frames);

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, {steps: 8});
        await page.mouse.up();

        const orbited = await statsWhen(page, stats => stats.frames > idle.frames, 'the drag draws');

        expect(orbited.camera.touched).toBe(true);
        expect(orbited.camera.yaw).not.toBe(idle.camera.yaw)
    });

    test('labels draw at their nodes and follow an orbit; a fly-to lands its node at the centre', async ({page}) => {
        const drawn = await sizedSceneDrawn(page);

        expect(drawn.labels.count, 'every twelfth node is labelled').toBe(20);
        expect(drawn.uploaded.labels, 'their texts are uploaded once, as one atlas').toBe(20);
        expect(drawn.labels.drawn.length, 'the frame places some of them').toBeGreaterThan(0);
        expect(drawn.labels.drawn.length, 'never more than a frame draws').toBeLessThanOrEqual(30);

        const box = await page.locator('canvas').boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, {steps: 8});
        await page.mouse.up();

        const
            orbited = await statsWhen(page, stats => stats.frames > drawn.frames && stats.camera.touched, 'the drag draws'),
            before  = new Map(drawn.labels.drawn.map(label => [label.index, label])),
            moved   = orbited.labels.drawn.filter(({index, x, y}) => before.has(index) && Math.hypot(x - before.get(index).x, y - before.get(index).y) > 1);

        expect(moved.length, 'the labels move with their nodes').toBeGreaterThan(0);

        await page.getByRole('button', {name: 'Fly to #120'}).click();

        const
            landed = await statsWhen(page, stats => !stats.flying && stats.labels.drawn.some(label => label.index === 120), 'the flight lands with #120 drawn'),
            label  = landed.labels.drawn.find(({index}) => index === 120);

        expect(label.text).toBe('#120');
        expect(label.x, 'the node flown to sits at the centre').toBeCloseTo(box.width / 2, 0);
        expect(label.y).toBeCloseTo(box.height / 2, 0)
    });

    test('a shift drag carries the centred label and a double-click on empty ground restores the fit', async ({page}) => {
        const initial = await sizedSceneDrawn(page), box = await page.locator('canvas').boundingBox();

        await page.getByRole('button', {name: 'Fly to #120'}).click();
        const before = await statsWhen(page, stats => !stats.flying && stats.labels.drawn.some(label => label.index === 120), 'the flight lands');
        const label  = before.labels.drawn.find(item => item.index === 120);

        await page.mouse.move(box.x + label.x, box.y + label.y);
        await page.keyboard.down('Shift');
        await page.mouse.down();
        await page.mouse.move(box.x + label.x + 200, box.y + label.y, {steps: 8});
        await page.mouse.up();
        await page.keyboard.up('Shift');

        const moved = await statsWhen(page, stats => stats.frames > before.frames && !stats.owed &&
            stats.labels.drawn.some(item => item.index === 120), 'the pan draws');
        expect(moved.labels.drawn.find(item => item.index === 120).x - label.x).toBeCloseTo(200, 0);

        await page.mouse.dblclick(box.x + 8, box.y + 8);
        const restored = await statsWhen(page, stats => !stats.flying && stats.frames > moved.frames &&
            Math.abs(stats.camera.dist - initial.camera.dist) < 0.001, 'the fitted view returns');
        expect(restored.camera.target).toEqual(initial.camera.target)
    });

    test('a labelled node away from the target follows a Shift pan', async ({page}) => {
        const before = await sizedSceneDrawn(page), box = await page.locator('canvas').boundingBox(),
            label    = before.labels.drawn.find(item => item.index === 0);

        expect(label).toBeTruthy();
        await page.mouse.move(box.x + label.x, box.y + label.y);
        await page.keyboard.down('Shift');
        await page.mouse.down();
        await page.mouse.move(box.x + label.x + 80, box.y + label.y, {steps: 8});
        await page.mouse.up();
        await page.keyboard.up('Shift');
        const after = await statsWhen(page, stats => stats.frames > before.frames && !stats.owed &&
            stats.labels.drawn.some(item => item.index === 0), 'the pan draws');

        expect(after.labels.drawn.find(item => item.index === 0).x - label.x).toBeCloseTo(80, 0)
    });

    test('a double-click on a node does not restore the fitted view', async ({page}) => {
        const initial = await sizedSceneDrawn(page), box = await page.locator('canvas').boundingBox();

        await page.getByRole('button', {name: 'Fly to #120'}).click();
        const landed = await statsWhen(page, stats => !stats.flying && stats.camera.touched &&
            stats.labels.drawn.some(label => label.index === 120), 'the flight lands');
        expect(landed.camera.dist).not.toBe(initial.camera.dist);
        await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);

        const after = await readStats(page);

        expect(after.camera.dist).toBeCloseTo(landed.camera.dist, 4);
        expect(after.flying).toBe(false)
    });

    test('a press outside the canvas cannot pan it', async ({page}) => {
        const before = await sizedSceneDrawn(page), box = await page.locator('canvas').boundingBox();

        await page.mouse.move(box.x - 5, box.y + box.height / 2);
        await page.keyboard.down('Shift');
        await page.mouse.down();
        await page.mouse.move(box.x + 100, box.y + box.height / 2, {steps: 8});
        await page.mouse.up();
        await page.keyboard.up('Shift');

        const after = await readStats(page);

        expect(after.camera.target).toEqual(before.camera.target);
        expect(after.camera.yaw).toBe(before.camera.yaw)
    });

    test('a secondary click leaves the browser context menu event uncancelled', async ({page}, testInfo) => {
        await sizedSceneDrawn(page);
        const canvas = page.locator('canvas'), box = await canvas.boundingBox();

        await canvas.evaluate(node => {
            window.graphContextEvents = [];
            for (const type of ['mousedown', 'mousemove', 'mouseup', 'contextmenu']) {
                node.addEventListener(type, event => window.graphContextEvents.push(event))
            }
        });
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: 'right'});

        const events = await page.evaluate(() => window.graphContextEvents.map(event => ({type: event.type,
            trusted: event.isTrusted, prevented: event.defaultPrevented, button: event.button})));

        expect(events.filter(event => event.type === 'contextmenu')).toEqual([
            {type: 'contextmenu', trusted: true, prevented: false, button: 2}
        ]);

        await page.keyboard.press('Escape');
        await page.evaluate(() => {window.graphContextEvents = []});
        await page.mouse.down({button: 'right'});
        const beforeMove = await page.evaluate(() => window.graphContextEvents.map(event => ({type: event.type,
            trusted: event.isTrusted, prevented: event.defaultPrevented, button: event.button})));

        await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, {steps: 4});
        await page.mouse.up({button: 'right'});
        const drag = await page.evaluate(() => window.graphContextEvents.map(event => ({type: event.type,
            trusted: event.isTrusted, prevented: event.defaultPrevented, button: event.button})));

        await testInfo.attach('context-events.json', {
            body: JSON.stringify({click: events, beforeMove, drag}, null, 2), contentType: 'application/json'
        })
    });

    test('a delayed context menu is cancelled only after a secondary drag', async ({page}) => {
        await sizedSceneDrawn(page);

        const results = await page.locator('canvas').evaluate(node => {
            const send = (type, x, buttons) => node.dispatchEvent(new MouseEvent(type, {
                bubbles: true, cancelable: true, button: type === 'mousemove' ? 0 : 2, buttons, clientX: x, clientY: 100
            }));

            send('mousedown', 100, 2);
            send('mouseup', 100, 0);
            const clickAllowed = send('contextmenu', 100, 0);

            send('mousedown', 100, 2);
            send('mousemove', 140, 2);
            send('mouseup', 140, 0);
            const dragAllowed = send('contextmenu', 140, 0);

            send('mousedown', 100, 2);
            send('mousemove', 103, 2);
            send('mouseup', 103, 0);
            const jitterAllowed = send('contextmenu', 103, 0);

            // the primary button joins the drag, which then ends outside the canvas
            send('mousedown', 100, 2);
            send('mousemove', 140, 2);
            node.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, button: 0, buttons: 3, clientX: 140, clientY: 100}));
            node.dispatchEvent(new MouseEvent('mouseup', {bubbles: true, button: 0, buttons: 2, clientX: 140, clientY: 100}));
            const outside = type => document.body.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true, button: 2}));
            outside('mouseup');
            const outsideAllowed = outside('contextmenu');

            // a later click elsewhere has its menu again
            outside('mousedown');
            outside('mouseup');
            const laterAllowed = outside('contextmenu');

            return {clickAllowed, dragAllowed, jitterAllowed, laterAllowed, outsideAllowed}
        });

        expect(results).toEqual({clickAllowed: true, dragAllowed: false, jitterAllowed: true, laterAllowed: true, outsideAllowed: false})
    });

    test('the wheel brings the near look: the nodes nearest the target are named once each, beside the labels, over the floor', async ({page}) => {
        const drawn = await sizedSceneDrawn(page);

        expect(drawn.near, 'the fitted overview shows none of it').toEqual({floor: 0, share: 0});
        expect(drawn.names, 'and has drawn no name').toBeNull();

        const box = await page.locator('canvas').boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        // to the nearest the zoom allows, half the fitted distance, which is closer than near: Chromium delivers about
        // half of a turn's delta, so three turns arrive with room to spare
        for (let turn = 0; turn < 3; turn++) {
            await page.mouse.wheel(0, -600)
        }

        const
            near  = await statsWhen(page, stats => stats.near.share === 1 && stats.names?.resident > 0, 'the wheel brings the near look'),
            names = near.labels.drawn.filter(({index}) => index % 12 !== 0);

        expect(near.near.floor, 'the 6 px floor at a pixel ratio of 2').toBe(12);
        expect(names.length, 'the frame names nodes the scene does not label').toBeGreaterThan(0);
        expect(names.every(({index, text}) => text === `#${index}`), 'each by its own name').toBe(true);
        expect(new Set(near.labels.drawn.map(({index}) => index)).size, 'no node is named twice').toBe(near.labels.drawn.length);
        expect(near.labels.drawn.length, 'within what a frame draws').toBeLessThanOrEqual(30);
        expect(near.names.resident, 'every name drawn is in the atlas, which holds no more than its cells').toBeLessThanOrEqual(near.names.cells)
    });

    test('a lost context comes back with its scene, and a resize keeps it', async ({page}) => {
        const drawn = await sizedSceneDrawn(page);

        await page.getByRole('button', {name: 'Lose context'}).click();

        const lost = await statsWhen(page, stats => stats.contextLost, 'the context is lost');

        expect(lost.counts, 'the scene waits for the restore').toEqual(SCENE);
        expect(lost.uploaded, 'its GPU objects died with the context').toBeNull();

        await page.getByRole('button', {name: 'Restore context'}).click();

        const restored = await statsWhen(page, stats => !stats.contextLost && stats.restores === 1 && stats.frames > lost.frames, 'the restored context draws');

        expect(restored.counts).toEqual(SCENE);
        expect(restored.uploaded, 'the kept scene is uploaded to the new context').toMatchObject(SCENE);
        expect(restored.canvas, 'the restore sizes the new buffer as before').toEqual(drawn.canvas);
        expect(restored.uploaded.labels, 'the label atlas is drawn again for the new context').toBe(20);
        expect(restored.labels.drawn.length, 'and the labels draw').toBeGreaterThan(0);

        await page.setViewportSize({width: 700, height: 500});

        const resized = await statsWhen(page, stats => stats.canvas[0] < drawn.canvas[0] && stats.frames > restored.frames, 'the resize draws a smaller buffer');

        expect(resized.canvas[1], 'and a shorter one').toBeLessThan(drawn.canvas[1]);
        expect(resized.counts, 'a resize keeps the scene').toEqual(SCENE)
    });

    test('a click focuses the node under it and its neighbours; a drag keeps the focus; Escape or a click on empty ground ends it', async ({page}) => {
        await sizedSceneDrawn(page);

        const
            box    = await page.locator('canvas').boundingBox(),
            line   = page.getByText(/click a node|Escape ends the focus/),
            centre = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
            // the spiral's neighbours and the chords 21 steps away, in the order of the scene's edges
            ofNode = '#120 and its neighbours #99, #119, #141, #121 · Escape ends the focus';

        await page.getByRole('button', {name: 'Fly to #120'}).click();
        await statsWhen(page, stats => !stats.flying && stats.camera.touched, 'the flight lands #120 at the centre');

        await centre();
        await expect(line).toHaveText(ofNode);

        const focused = await statsWhen(page, stats => stats.focus?.easing === false && !stats.owed, 'the focus eases in and stops');

        expect(focused.focus.nodes).toBe(5);

        // wall-clock-under-test: the eased focus owes no frame once it lands
        await page.waitForTimeout(500);
        expect((await readStats(page)).frames, 'a landed focus draws nothing').toBe(focused.frames);

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, {steps: 8});
        await page.mouse.up();
        await statsWhen(page, stats => stats.frames > focused.frames, 'the drag draws');
        await expect(line, 'a drag is no click').toHaveText(ofNode);

        await page.keyboard.press('Escape');
        await expect(line).toHaveText('click a node to bring it and its neighbours forward');
        await statsWhen(page, stats => stats.focus === null, 'Escape ends the focus');

        await page.getByRole('button', {name: 'Fly to #120'}).click();
        await statsWhen(page, stats => !stats.flying, 'the flight lands again');
        await centre();
        await expect(line).toHaveText(ofNode);

        // the wheel backs off to the widest view, where the sphere leaves the canvas's left edge empty
        for (let turn = 0; turn < 4; turn++) {
            await page.mouse.wheel(0, 600)
        }

        await page.mouse.click(box.x + 8, box.y + box.height / 2);
        await expect(line).toHaveText('click a node to bring it and its neighbours forward');
        await statsWhen(page, stats => stats.focus === null, 'a click on empty ground ends the focus')
    })
});

test.describe('GraphScene native pointer origin', () => {
    test.use({deviceScaleFactor: 2, viewport: {width: 1000, height: 700}});

    test('a native pointer stays canvas-local through pane translation and offset resize', async ({context, page, neuralLink}, testInfo) => {
        const marker       = 'graph-scene-pointer-origin', expected = {x: 30, y: 20}, errors = [], observations = [];
        let   rendererHits = 0, app, canvasId, pane, stats, phase = 'instrumentation';
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => {if (message.type() === 'error') errors.push(message.text())});

        // Installed before navigation, outside the other describe's beforeEach. Only expose inherited input;
        // the example's real renderer, pointer handler, worker transport and scene remain the exercised path.
        await context.route('**/examples/component/graphScene/canvas/Renderer.mjs*', async route => {
            const response = await route.fetch({maxRetries: 2}), source = await response.text(),
                  needle   = 'return {...super.getStats(), lodLap:';
            expect(source.split(needle), 'the served example still has exactly one getStats instrumentation site').toHaveLength(2);
            rendererHits++;
            await route.fulfill({response, body: source.replace(needle,
                `return {...super.getStats(), pointerOriginProbe: {marker: '${marker}', mouse: {...this.mouse}}, lodLap:`)})
        });

        const read = () => app.callMethod(canvasId, 'getStats', []);
        try {
            await page.goto(EXAMPLE);
            await expect(page.locator('canvas')).toBeVisible({timeout: 30000});
            app = await neuralLink.connectToApp('Neo.examples.component.graphScene');
            const instances = await app.findInstances({className: 'Neo.examples.component.graphScene.SceneCanvas'}, ['id']);
            canvasId = (Array.isArray(instances) ? instances[0] : instances)?.id;
            expect(canvasId, 'the actual example SceneCanvas is discoverable without a stats-button click').toBeTruthy();
            const canvas = page.locator(`[id="${canvasId}"]`);
            await expect.poll(async () => (stats = await read()).pointerOriginProbe?.marker,
                {message: 'positive coverage: getStats from the actual canvas worker carries the routed marker'}).toBe(marker);
            expect(rendererHits).toBeGreaterThan(0);

            /** @summary Reads renderer state without moving the pointer onto the example's stats button. */
            const ready = async () => {
                await expect.poll(async () => {
                    stats = await read();
                    const box = await canvas.boundingBox(), host = await app.getComponent(canvasId, ['isCanvasReady', 'offscreenRegistered']);
                    return host.isCanvasReady && host.offscreenRegistered && stats.frames > 0 && !stats.owed &&
                        stats.counts?.nodes === SCENE.nodes && box && stats.canvas[0] === Math.floor(box.width * 2) &&
                        stats.canvas[1] === Math.floor(box.height * 2)
                }, {message: 'the real scene and drawing buffer settle at the current native canvas size'}).toBe(true)
            };
            await ready();
            pane = await canvas.evaluate(node => {
                const outer = node.parentElement;
                if (!outer?.id || getComputedStyle(outer).transform !== 'none') throw new Error('Expected an identified, initially untransformed outer pane');
                window.graphScenePointerSample = null;
                const record = event => {
                    const rect = node.getBoundingClientRect();
                    window.graphScenePointerSample = {type: event.type, trusted: event.isTrusted, targetId: event.target.id,
                        x: event.clientX - rect.left, y: event.clientY - rect.top}
                };
                node.addEventListener('mousemove', record, {capture: true});
                node.addEventListener('wheel', record, {capture: true, passive: true});
                return {id: outer.id, transform: outer.style.transform}
            });

            /** @summary Requires the trusted native event and the inherited renderer mouse to agree at (30,20). */
            const point = async label => {
                phase = label;
                const box = await canvas.boundingBox();
                await page.mouse.move(box.x + expected.x, box.y + expected.y);
                await expect.poll(() => page.evaluate(() => window.graphScenePointerSample)).toEqual({
                    type: 'mousemove', trusted: true, targetId: canvasId, ...expected
                });
                await expect.poll(async () => {
                    stats = await read();
                    return {x: stats.pointerOriginProbe.mouse.x, y: stats.pointerOriginProbe.mouse.y}
                }, {message: `${label}: the real renderer receives canvas-local (30,20)`}).toEqual(expected);
                observations.push({phase, box, mouse: stats.pointerOriginProbe.mouse, canvas: stats.canvas})
            };
            await point('before translation');
            const before = await canvas.boundingBox(), buffer = stats.canvas;
            await page.mouse.move(1, 1);
            await expect.poll(async () => (await read()).pointerOriginProbe.mouse.x).toBe(-1000);
            await page.evaluate(id => {document.getElementById(id).style.transform = 'translateX(80px)'}, pane.id);
            await expect.poll(async () => (await canvas.boundingBox()).x).toBeCloseTo(before.x + 80, 3);
            const translated = await canvas.boundingBox();
            expect(translated.width).toBe(before.width);
            expect(translated.height).toBe(before.height);
            expect(translated.y).toBe(before.y);
            expect((await read()).canvas, 'translation does not resize the drawing buffer').toEqual(buffer);
            await point('after position-only translation');

            phase = 'wheel at translated canvas';
            const distance = stats.camera.dist;
            await page.mouse.wheel(0, -120);
            await expect.poll(() => page.evaluate(() => window.graphScenePointerSample)).toEqual({
                type: 'wheel', trusted: true, targetId: canvasId, ...expected
            });
            await expect.poll(async () => (stats = await read()).camera.dist).toBeLessThan(distance);
            expect({x: stats.pointerOriginProbe.mouse.x, y: stats.pointerOriginProbe.mouse.y}).toEqual(expected);

            await page.mouse.move(1, 1);
            await expect.poll(async () => (await read()).pointerOriginProbe.mouse.x).toBe(-1000);
            await page.setViewportSize({width: 800, height: 600});
            await ready();
            const resized = await canvas.boundingBox();
            expect(resized.x).toBeCloseTo(before.x + 80, 3);
            expect(resized.width).toBeLessThan(translated.width);
            expect(resized.height).toBeLessThan(translated.height);
            await point('after resize at nonzero origin');
            expect(errors).toEqual([])
        } finally {
            if (app && canvasId) stats = await read().catch(error => ({error: error.message}));
            await testInfo.attach('native-pointer-origin.json', {
                body: JSON.stringify({phase, expected, rendererHits, stats, observations, errors}, null, 2), contentType: 'application/json'
            });
            if (pane) await page.evaluate(({id, transform}) => {
                const node = document.getElementById(id);
                if (node) node.style.transform = transform
            }, pane)
        }
    })
});
