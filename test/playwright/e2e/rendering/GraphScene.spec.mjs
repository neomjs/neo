import {writeFileSync}             from 'node:fs';
import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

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
    EXAMPLE            = '/examples/component/graphScene/index.html',
    SCENE              = {nodes: 240, edges: 458, paths: 1},
    channelTolerance   = 2,
    maxMismatchSamples = 10,
    maxOutlierChannels = 16,
    maxOutlierDelta    = 16;

let reads = 0;

/**
 * @summary Formats top-left pixel coordinates and both RGBA colours when whole vs parts buffers diverge.
 * @param {Object} diff
 * @param {Number} diff.errors Channels outside `channelTolerance`
 * @param {Number} diff.max Maximum per-channel difference
 * @param {Number} diff.pixelCount Pixels with at least one channel outside `channelTolerance`
 * @param {Object[]} diff.samples Up to ten worst `{delta, parts, whole, x, y}` entries
 * @returns {String}
 */
function formatPixelMismatch({errors, max, pixelCount, samples}) {
    const places = samples.map(({delta, parts, whole, x, y}) =>
        `(${x}, ${y}) whole=[${whole.join(', ')}] parts=[${parts.join(', ')}] Δ=${delta}`
    ).join('\n  ');

    return `${errors} channels (${pixelCount} pixels) outside <= ${channelTolerance} tolerance ` +
        `(max Δ=${max}; limit: <= ${maxOutlierChannels} channels, max <= ${maxOutlierDelta})` +
        (places ? `:\n  ${places}` : '')
}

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

        const {diff, images, scales, seam, shiftedDiff} = await worker.evaluate(async ({channelTolerance, maxMismatchSamples}) => {
            const
                renderer = Neo.examples.component.graphScene.RendererRegistry.instances.values().next().value,
                {gl}     = renderer,
                width    = 800,
                height   = 600,
                w        = width / 2,
                h        = height / 2,
                parts    = new Uint8Array(width * height * 4),
                scales   = [],
                // Read in one worker task before a host resize or buffer presentation can intervene.
                draw     = (width, height, view, recordScale = true) => {
                    renderer.updateSize({width, height});
                    renderer.setView(view);
                    renderer.render();
                    recordScale && scales.push(renderer.pointScale());

                    const pixels = new Uint8Array(width * height * 4);

                    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
                    return pixels
                },
                compare  = (expected, actual) => {
                    let   errors  = 0, max = 0, pixelCount = 0;
                    const samples = [];

                    for (let row = 0; row < height; row++) {
                        const y = height - 1 - row;

                        for (let x = 0; x < width; x++) {
                            const i        = (row * width + x) * 4;
                            let   pixelMax = 0;

                            for (let c = 0; c < 4; c++) {
                                const delta = Math.abs(expected[i + c] - actual[i + c]);

                                if (delta > max) max = delta;
                                if (delta > pixelMax) pixelMax = delta;
                                if (delta > channelTolerance) errors++
                            }

                            if (pixelMax > channelTolerance) {
                                pixelCount++;

                                if (samples.length < maxMismatchSamples || pixelMax > samples[samples.length - 1].delta) {
                                    samples.push({
                                        delta: pixelMax,
                                        parts: [actual[i], actual[i + 1], actual[i + 2], actual[i + 3]],
                                        whole: [expected[i], expected[i + 1], expected[i + 2], expected[i + 3]],
                                        x,
                                        y
                                    });
                                    samples.sort((a, b) => b.delta - a.delta || a.y - b.y || a.x - b.x);
                                    if (samples.length > maxMismatchSamples) samples.pop()
                                }
                            }
                        }
                    }

                    return {errors, max, pixelCount, samples}
                },
                whole    = draw(width, height, null);

            for (const y of [0, h]) {
                for (const x of [0, w]) {
                    const pixels = draw(w, h, {height, width, x, y});

                    // WebGL reads rows from the bottom.
                    for (let row = 0; row < h; row++) {
                        parts.set(pixels.subarray(row * w * 4, (row + 1) * w * 4), ((h - y + row) * width + x) * 4)
                    }
                }
            }

            const
                diff         = compare(whole, parts),
                shiftedParts = parts.slice(),
                shiftedQuad  = draw(w, h, {height, width, x: w + 1, y: h}, false);

            for (let row = 0; row < h; row++) {
                shiftedParts.set(shiftedQuad.subarray(row * w * 4, (row + 1) * w * 4), (row * width + w) * 4)
            }

            const shiftedDiff = compare(whole, shiftedParts);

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

            return {diff, images, scales, seam, shiftedDiff}
        }, {channelTolerance, maxMismatchSamples});

        for (const [index, name] of ['whole', 'four-parts'].entries()) {
            await testInfo.attach(name, {body: Buffer.from(images[index], 'base64'), contentType: 'image/png'})
        }

        const
            mismatch        = formatPixelMismatch(diff),
            shiftedMismatch = formatPixelMismatch(shiftedDiff);

        testInfo.annotations.push({
            type       : 'Maximum RGBA difference',
            description: `${diff.max} (${diff.errors} channels > ${channelTolerance})`
        });
        expect(scales).toEqual(Array(7).fill(1.5));
        expect(seam).toEqual([true, true]);
        // Metal's float32 viewport transform shifts vertex 129 across x = 512 (2^9), flipping one gl.LINES
        // subpixel tie-break (2 pixels / 8 channels, max Δ=11) on Apple GPUs; keep the bound tight so a
        // real seam still fails both limits by orders of magnitude.
        expect(diff.errors, mismatch).toBeLessThanOrEqual(maxOutlierChannels);
        expect(diff.max, mismatch).toBeLessThanOrEqual(maxOutlierDelta);
        expect(shiftedDiff.errors, shiftedMismatch).toBeGreaterThan(maxOutlierChannels);
        expect(shiftedDiff.max, shiftedMismatch).toBeGreaterThan(maxOutlierDelta);
        expect(shiftedMismatch).toMatch(/\(\d+, \d+\) whole=\[\d+, \d+, \d+, \d+\] parts=\[\d+, \d+, \d+, \d+\] Δ=\d+/)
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
        const worker = page.workers().find(item => item.url().includes('/worker/App')),
            canvasId = await page.locator('canvas').getAttribute('id');
        await worker.evaluate(id => {
            const comp = Neo.get(id), dbl = comp.onDoubleClick.bind(comp);
            self.graphDblClicksCompleted = 0;
            comp.onDoubleClick = async (...args) => {
                await dbl(...args);
                self.graphDblClicksCompleted++
            }
        }, canvasId);
        await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
        await expect.poll(() => worker.evaluate(() => self.graphDblClicksCompleted),
            {message: 'the double-click handler finishes its pick'}).toBe(1);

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
        const worker = page.workers().find(item => item.url().includes('/worker/Canvas'));
        await expect.poll(() => worker.evaluate(() => Neo.examples.component.graphScene.RendererRegistry.instances.values().next().value.mouse.x),
            {message: 'the held move reaches the canvas worker'}).toBeCloseTo(100, 0);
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
    });

    test('poster export matches the live canvas at buffer size without mutating state (AC-1) and supports transparent and opaque grounds (AC-4)', async ({page}, testInfo) => {
        await sizedSceneDrawn(page);

        const worker = page.workers().find(item => item.url().includes('worker/Canvas'));

        expect(worker).toBeTruthy();

        const result = await worker.evaluate(async () => {
            const
                renderer = Neo.examples.component.graphScene.RendererRegistry.instances.values().next().value,
                {gl}     = renderer,
                width    = gl.canvas.width,
                height   = gl.canvas.height;

            // Render a fresh frame and read its premultiplied buffer in one synchronous task.
            renderer.render();

            const live = new Uint8Array(width * height * 4);

            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, live);

            const snapshot = () => ({
                camera     : {...renderer.camera, target: [...renderer.camera.target]},
                canvas     : [gl.canvas.width, gl.canvas.height],
                drawnLabels: renderer.drawnLabels.map(label => ({...label})),
                frames     : renderer.frames,
                view       : renderer.view
            });

            const before = snapshot();

            const decodeBlob = async blob => {
                const
                    bitmap = await createImageBitmap(blob),
                    canvas = new OffscreenCanvas(bitmap.width, bitmap.height),
                    ctx    = canvas.getContext('2d');

                ctx.drawImage(bitmap, 0, 0);
                const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;

                bitmap.close();
                return {data, height: canvas.height, width: canvas.width}
            };

            const
                transparentBlob = await renderer.toBlob({background: null, height, width}),
                afterFirst      = snapshot(),
                transparent     = await decodeBlob(transparentBlob);

            let maxDiff = 0, errors = 0, nonEmpty = 0;

            for (let row = 0; row < height; row++) {
                const
                    liveRow = (height - 1 - row) * width * 4,
                    expRow  = row * width * 4;

                for (let x = 0; x < width; x++) {
                    const
                        li = liveRow + x * 4,
                        ei = expRow + x * 4,
                        ea = transparent.data[ei + 3];

                    if (ea > 0) nonEmpty++;

                    const
                        epR = ea === 255 ? transparent.data[ei]     : Math.round(transparent.data[ei]     * ea / 255),
                        epG = ea === 255 ? transparent.data[ei + 1] : Math.round(transparent.data[ei + 1] * ea / 255),
                        epB = ea === 255 ? transparent.data[ei + 2] : Math.round(transparent.data[ei + 2] * ea / 255),
                        d   = Math.max(
                            Math.abs(live[li]     - epR),
                            Math.abs(live[li + 1] - epG),
                            Math.abs(live[li + 2] - epB),
                            Math.abs(live[li + 3] - ea)
                        );

                    if (d > maxDiff) maxDiff = d;
                    if (d > 2) errors++
                }
            }

            const pixelAt = (img, x, y) => {
                const i = (y * img.width + x) * 4;

                return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]
            };

            const
                corners            = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]],
                transparentCorners = corners.map(([x, y]) => pixelAt(transparent, x, y)),
                opaqueBlob         = await renderer.toBlob({background: '#101828', height, width}),
                afterSecond        = snapshot(),
                opaque             = await decodeBlob(opaqueBlob),
                opaqueCorners      = corners.map(([x, y]) => pixelAt(opaque, x, y));

            let minOpaqueAlpha = 255;

            for (let i = 3; i < opaque.data.length; i += 4) {
                if (opaque.data[i] < minOpaqueAlpha) minOpaqueAlpha = opaque.data[i]
            }

            return {
                afterFirst,
                afterSecond,
                before,
                errors,
                height,
                maxDiff,
                minOpaqueAlpha,
                nonEmpty,
                opaqueCorners,
                opaqueType     : opaqueBlob.type,
                transparentCorners,
                transparentType: transparentBlob.type,
                width
            }
        });

        testInfo.annotations.push({type: 'AC-1 max channel diff', description: `${result.maxDiff} (${result.width}x${result.height})`});
        expect(result.transparentType).toBe('image/png');
        expect(result.opaqueType).toBe('image/png');
        expect(result.afterFirst, 'transparent poster export leaves visible state untouched').toEqual(result.before);
        expect(result.afterSecond, 'opaque poster export leaves visible state untouched').toEqual(result.before);
        expect(result.nonEmpty, 'poster contains rendered scene pixels').toBeGreaterThan(1000);
        expect(result.maxDiff, `${result.errors} pixels outside <= 2/255 AC-1 tolerance`).toBeLessThanOrEqual(2);
        expect(result.transparentCorners, 'AC-4 transparent empty corners have alpha 0').toEqual(Array(4).fill([0, 0, 0, 0]));
        expect(result.opaqueCorners, 'AC-4 opaque empty corners match #101828').toEqual(Array(4).fill([16, 24, 40, 255]));
        expect(result.minOpaqueAlpha, 'AC-4 opaque output has full alpha everywhere').toBe(255)
    });

    test('A2 poster (7016x4961) has zero tile seams (AC-2), keeps Canvas Worker chunks under 100 ms (AC-3), and renders crisp labels (AC-5)', async ({page}, testInfo) => {
        test.setTimeout(120000);
        await sizedSceneDrawn(page);

        const worker = page.workers().find(item => item.url().includes('worker/Canvas'));

        expect(worker).toBeTruthy();

        const result = await worker.evaluate(async () => {
            const
                renderer = Neo.examples.component.graphScene.RendererRegistry.instances.values().next().value,
                width    = 7016,
                height   = 4961,
                bg       = '#101828';

            let
                active     = true,
                lastTick   = performance.now(),
                maxChunkMs = 0,
                ticks      = 0,
                gaps       = [];

            const heartbeat = () => {
                if (!active) return;

                const now = performance.now(), gap = now - lastTick;

                lastTick = now;
                ticks++;
                gaps.push(Math.round(gap * 10) / 10);
                if (gap > maxChunkMs) maxChunkMs = gap;
                setTimeout(heartbeat, 0)
            };

            setTimeout(heartbeat, 0);

            const t0          = performance.now();
            const defaultBlob = await renderer.toBlob({background: bg, height, width});
            const defaultMs   = performance.now() - t0;

            active = false;

            const shiftedBlob = await renderer.toBlob({background: bg, height, tileOrigin: {x: 337, y: 271}, width});

            const [bmpA, bmpB] = await Promise.all([createImageBitmap(defaultBlob), createImageBitmap(shiftedBlob)]);

            try {
                const
                    vSeams = [337, 1024, 1361, 2048, 2385, 3072, 3409, 4096, 4433, 5120, 5457, 6144, 6481],
                    hSeams = [271, 1024, 1295, 2048, 2319, 3072, 3343, 4096, 4367],
                    half   = 8;

                let maxSeamDiff = 0, seamErrors = 0, seamPixelsChecked = 0;

                const compareStrip = (sx, sy, sw, sh) => {
                    const
                        cA   = new OffscreenCanvas(sw, sh),
                        cB   = new OffscreenCanvas(sw, sh),
                        ctxA = cA.getContext('2d'),
                        ctxB = cB.getContext('2d');

                    ctxA.drawImage(bmpA, sx, sy, sw, sh, 0, 0, sw, sh);
                    ctxB.drawImage(bmpB, sx, sy, sw, sh, 0, 0, sw, sh);

                    const
                        dA = ctxA.getImageData(0, 0, sw, sh).data,
                        dB = ctxB.getImageData(0, 0, sw, sh).data;

                    for (let i = 0; i < dA.length; i++) {
                        const diff = Math.abs(dA[i] - dB[i]);

                        if (diff > maxSeamDiff) maxSeamDiff = diff;
                        if (diff > 2) seamErrors++
                    }

                    seamPixelsChecked += sw * sh
                };

                for (const sx of vSeams) {
                    compareStrip(Math.max(0, sx - half), 0, half * 2, height)
                }

                for (const sy of hSeams) {
                    compareStrip(0, Math.max(0, sy - half), width, half * 2)
                }

                // AC-5: Crop around a drawn label nearest the centre of the A2 poster.
                const
                    GraphScene = renderer.constructor,
                    M          = GraphScene.orbitMatrix(renderer.camera, width / height, renderer.fov),
                    drawn      = renderer.drawnLabels,
                    picked     = drawn
                        .map(label => {
                            const
                                p  = renderer.scene.positions.subarray(label.index * 3, label.index * 3 + 3),
                                pt = GraphScene.project(M, p[0], p[1], p[2], width, height);

                            return pt && {index: label.index, pt, text: label.text}
                        })
                        .filter(Boolean)
                        .sort((a, b) => Math.hypot(a.pt[0] - width / 2, a.pt[1] - height / 2) - Math.hypot(b.pt[0] - width / 2, b.pt[1] - height / 2))[0];

                const
                    cutW = 480,
                    cutH = 320,
                    // Label sits above its node point on A2; frame full dark outline halo plus node top.
                    cutX    = Math.max(0, Math.min(width  - cutW, Math.round(picked.pt[0] - cutW / 2))),
                    cutY    = Math.max(0, Math.min(height - cutH, Math.round(picked.pt[1] - cutH * 0.85))),
                    cut     = new OffscreenCanvas(cutW, cutH),
                    cutCtx  = cut.getContext('2d');

                cutCtx.drawImage(bmpA, cutX, cutY, cutW, cutH, 0, 0, cutW, cutH);

                const cutData = cutCtx.getImageData(0, 0, cutW, cutH).data;

                let minX = cutW, maxX = -1, minY = cutH, maxY = -1, brightPixels = 0;

                for (let y = 0; y < cutH; y++) {
                    for (let x = 0; x < cutW; x++) {
                        const i = (y * cutW + x) * 4;

                        if (cutData[i] >= 225 && cutData[i + 1] >= 225 && cutData[i + 2] >= 225 && cutData[i + 3] >= 240) {
                            brightPixels++;
                            if (x < minX) minX = x;
                            if (x > maxX) maxX = x;
                            if (y < minY) minY = y;
                            if (y > maxY) maxY = y
                        }
                    }
                }

                const
                    cutBlob = await cut.convertToBlob({type: 'image/png'}),
                    reader  = new globalThis.FileReaderSync(),
                    cutPng  = reader.readAsDataURL(cutBlob).split(',')[1];

                return {
                    a2Dimensions     : [bmpA.width, bmpA.height],
                    cutBounds        : {height: maxY >= minY ? maxY - minY + 1 : 0, width: maxX >= minX ? maxX - minX + 1 : 0},
                    cutBrightPixels  : brightPixels,
                    cutOrigin        : [cutX, cutY],
                    cutPng,
                    cutSize          : [cutW, cutH],
                    defaultBlobBytes : defaultBlob.size,
                    defaultMs        : Math.round(defaultMs * 10) / 10,
                    gaps,
                    labelText        : picked.text,
                    maxChunkMs       : Math.round(maxChunkMs * 10) / 10,
                    maxSeamDiff,
                    seamErrors,
                    seamPixelsChecked,
                    shiftedDimensions: [bmpB.width, bmpB.height],
                    ticks
                }
            } finally {
                bmpA.close();
                bmpB.close()
            }
        });

        const cutoutBuffer = Buffer.from(result.cutPng, 'base64');

        await testInfo.attach('a2-label-cutout', {body: cutoutBuffer, contentType: 'image/png'});

        if (process.env.GRAPHSCENE_A2_CUTOUT_PATH) {
            writeFileSync(process.env.GRAPHSCENE_A2_CUTOUT_PATH, cutoutBuffer)
        }

        testInfo.annotations.push(
            {type: 'AC-2 max seam diff', description: `${result.maxSeamDiff} across ${result.seamPixelsChecked} seam pixels`},
            {type: 'AC-3 max Canvas Worker chunk', description: `${result.maxChunkMs} ms (${result.ticks} ticks over ${result.defaultMs} ms)`},
            {type: 'AC-5 A2 label glyph box', description: `${result.labelText}: ${result.cutBounds.width}x${result.cutBounds.height} px (${result.cutBrightPixels} bright px)`}
        );

        expect(result.a2Dimensions).toEqual([7016, 4961]);
        expect(result.shiftedDimensions).toEqual([7016, 4961]);
        expect(result.maxSeamDiff, `${result.seamErrors} seam channels outside <= 2/255 tolerance`).toBeLessThanOrEqual(2);
        expect(result.ticks, 'Canvas Worker yielded multiple times during A2 render').toBeGreaterThan(5);
        expect(result.maxChunkMs, `AC-3: no Canvas Worker chunk exceeds 100 ms; gaps=${JSON.stringify(result.gaps)}`).toBeLessThan(100);
        expect(result.cutBounds.height, 'AC-5: A2 label glyph height scales crisply').toBeGreaterThanOrEqual(40);
        expect(result.cutBounds.width, 'AC-5: A2 label glyph width scales crisply').toBeGreaterThanOrEqual(40);
        expect(result.cutBrightPixels, 'AC-5: A2 label renders dense crisp foreground pixels').toBeGreaterThan(400)
    });

    test('Save as picture menu populates a valid blob download link and revokes replaced object URLs', async ({page, workerErrors}) => {
        await sizedSceneDrawn(page);

        await page.getByRole('button', {name: 'Save as picture'}).click();
        await expect(page.getByText('Link preview (1,200 × 630)')).toBeVisible();
        await expect(page.getByText('4K (3,840 × 2,160)')).toBeVisible();
        await expect(page.getByText('A2 at 300 dpi (7,016 × 4,961)')).toBeVisible();

        await page.getByText('Link preview (1,200 × 630)').click();

        const link = page.locator('a.graph-scene-download');

        await expect(link).toBeVisible({timeout: 15000});
        await expect(link).toHaveAttribute('download', 'graph-scene-1200x630.png');

        const firstHref = await link.getAttribute('href');

        expect(firstHref).toMatch(/^blob:/);

        const decoded = await page.evaluate(async url => {
            const
                response = await fetch(url),
                blob     = await response.blob(),
                bitmap   = await createImageBitmap(blob),
                size     = {height: bitmap.height, type: blob.type, width: bitmap.width};

            bitmap.close();
            return size
        }, firstHref);

        expect(decoded).toEqual({height: 630, type: 'image/png', width: 1200});

        // Trigger a second export and verify the old object URL is replaced and revoked.
        await page.getByRole('button', {name: 'Save as picture'}).click();
        await page.getByText('Link preview (1,200 × 630)').click();

        await expect.poll(() => link.getAttribute('href'), {message: 'second export replaces the blob URL'}).not.toBe(firstHref);

        const revoked = await page.evaluate(async oldUrl => {
            try {
                await fetch(oldUrl);
                return false
            } catch {
                return true
            }
        }, firstHref);

        expect(revoked, 'prior object URL is revoked on replacement').toBe(true);

        // A rejected export (lost context) surfaces an error without replacing the last good download link.
        workerErrors.expect(/cannot export a poster without a live WebGL2 context/);
        const secondHref = await link.getAttribute('href');

        await page.getByRole('button', {name: 'Lose context'}).click();
        await expect.poll(async () => {
            await page.getByRole('button', {name: 'Read stats'}).click();
            return page.locator('.graph-scene-stats').textContent()
        }).toContain('context lost');

        await page.getByRole('button', {name: 'Save as picture'}).click();
        await page.getByText('Link preview (1,200 × 630)').click();

        await expect(page.locator('.graph-scene-stats')).toContainText('save failed', {timeout: 10000});
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute('href', secondHref);

        const stillFetchable = await page.evaluate(async url => {
            const response = await fetch(url);
            return response.ok && (await response.blob()).size > 0
        }, secondHref);

        expect(stillFetchable, 'last good download URL stays intact after a rejected export').toBe(true);
        await page.getByRole('button', {name: 'Restore context'}).click()
    });

    test('poster export preserves active setView crop, rejects superseded or torn-down exports cleanly, and validates options', async ({page}, testInfo) => {
        const pageErrors = [];

        page.on('pageerror', error => pageErrors.push(error.message));
        await sizedSceneDrawn(page);

        const worker = page.workers().find(item => item.url().includes('worker/Canvas'));

        expect(worker).toBeTruthy();

        const result = await worker.evaluate(async () => {
            const
                renderer = Neo.examples.component.graphScene.RendererRegistry.instances.values().next().value,
                {gl}     = renderer,
                width    = gl.canvas.width,
                height   = gl.canvas.height,
                ratio    = renderer.canvasSize?.devicePixelRatio || 1;

            const decodeBlob = async blob => {
                const
                    bitmap = await createImageBitmap(blob),
                    canvas = new OffscreenCanvas(bitmap.width, bitmap.height),
                    ctx    = canvas.getContext('2d');

                ctx.drawImage(bitmap, 0, 0);
                const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;

                bitmap.close();
                return {data, height: canvas.height, width: canvas.width}
            };

            const countNonEmpty = img => {
                let count = 0;

                for (let i = 3; i < img.data.length; i += 4) {
                    if (img.data[i] > 0) count++
                }

                return count
            };

            // Cropped setView matches the live canvas pixel-for-pixel within 2/255.
            const cssW = Math.round(width / ratio),
                  cssH = Math.round(height / ratio);

            renderer.setView({height: cssH * 2, width: cssW * 2, x: cssW, y: 0});
            await renderer.whenDrawn();
            renderer.render();

            const liveCrop = new Uint8Array(width * height * 4);

            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, liveCrop);

            const cropBlob = await renderer.toBlob({background: null, height, width}),
                  cropImg  = await decodeBlob(cropBlob);

            let cropMaxDiff = 0, cropErrors = 0, cropNonEmpty = 0;

            for (let row = 0; row < height; row++) {
                const
                    liveRow = (height - 1 - row) * width * 4,
                    expRow  = row * width * 4;

                for (let x = 0; x < width; x++) {
                    const
                        li = liveRow + x * 4,
                        ei = expRow + x * 4,
                        ea = cropImg.data[ei + 3];

                    if (ea > 0) cropNonEmpty++;

                    const
                        epR = ea === 255 ? cropImg.data[ei]     : Math.round(cropImg.data[ei]     * ea / 255),
                        epG = ea === 255 ? cropImg.data[ei + 1] : Math.round(cropImg.data[ei + 1] * ea / 255),
                        epB = ea === 255 ? cropImg.data[ei + 2] : Math.round(cropImg.data[ei + 2] * ea / 255),
                        d   = Math.max(
                            Math.abs(liveCrop[li]     - epR),
                            Math.abs(liveCrop[li + 1] - epG),
                            Math.abs(liveCrop[li + 2] - epB),
                            Math.abs(liveCrop[li + 3] - ea)
                        );

                    if (d > cropMaxDiff) cropMaxDiff = d;
                    if (d > 2) cropErrors++
                }
            }

            // Reset view before generation-isolation and option-validation checks.
            renderer.setView(null);
            await renderer.whenDrawn();

            // Interleaved setScene during multi-tile export rejects cleanly with zero GL errors.
            const makeScene = nodeCount => {
                const positions = new Float32Array(nodeCount * 3),
                      colors    = new Float32Array(nodeCount * 3),
                      sizes     = new Float32Array(nodeCount),
                      edges     = new Uint32Array(nodeCount * 2);

                for (let i = 0; i < nodeCount; i++) {
                    const a = i * 0.37;

                    positions[i * 3]     = Math.cos(a) * (1 + (i % 5) * 0.2);
                    positions[i * 3 + 1] = Math.sin(a) * (1 + (i % 5) * 0.2);
                    positions[i * 3 + 2] = ((i % 11) - 5) * 0.12;
                    colors[i * 3]        = 0.4;
                    colors[i * 3 + 1]    = 0.7;
                    colors[i * 3 + 2]    = 1.0;
                    sizes[i]             = 14;
                    edges[i * 2]         = i;
                    edges[i * 2 + 1]     = (i + 1) % nodeCount
                }

                return {colors, edges, positions, sizes}
            };

            while (gl.getError() !== 0) {}

            let   sceneReplaceError = null;
            const pendingReplace    = renderer.toBlob({background: null, height, tileSize: 384, width});

            renderer.setScene(makeScene(1200));

            try {
                await pendingReplace
            } catch (error) {
                sceneReplaceError = {code: error.code, message: error.message}
            }

            const glErrorAfterReplace = gl.getError();

            await renderer.whenDrawn();

            const afterReplaceBlob     = await renderer.toBlob({background: null, height, tileSize: 384, width}),
                  afterReplaceNonEmpty = countNonEmpty(await decodeBlob(afterReplaceBlob));

            // Interleaved setFocus during multi-tile export rejects cleanly with zero GL errors.
            let   focusChangeError = null;
            const pendingFocus     = renderer.toBlob({background: null, height, tileSize: 384, width});

            renderer.setFocus({depth: 1, nodes: [0]});

            try {
                await pendingFocus
            } catch (error) {
                focusChangeError = {code: error.code, message: error.message}
            }

            const glErrorAfterFocus = gl.getError();

            // Malformed tile options and oversized dimensions reject with actionable ceilings.
            let nanTileError = null;

            try {
                await renderer.toBlob({height: 4961, tileSize: Number.NaN, width: 7016})
            } catch (error) {
                nanTileError = {code: error.code, message: error.message}
            }

            let oversizedError = null;

            try {
                await renderer.toBlob({height: 10000, width: 20000})
            } catch (error) {
                oversizedError = {code: error.code, maxWorkingSize: error.maxWorkingSize, message: error.message}
            }

            // Constrained 512px framebuffer ceiling: default 800x450 refuses with working size and inner tileSize
            // that all succeed and decode cleanly when passed back into toBlob under the same ceiling.
            const origTexImage2D = gl.texImage2D.bind(gl),
                  origCheckFbo   = gl.checkFramebufferStatus.bind(gl);
            let   lastTexDims       = [0, 0],
                  fboLimitError     = null,
                  retrySizePixels   = 0,
                  retryBothPixels   = 0,
                  retryTiledPixels  = 0,
                  retrySizeDims     = null,
                  retryTiledDims    = null,
                  glErrorAfterRetry = 0;

            gl.texImage2D = (...args) => {
                if (args.length >= 5 && typeof args[3] === 'number' && typeof args[4] === 'number') {
                    lastTexDims = [args[3], args[4]]
                }

                return origTexImage2D(...args)
            };

            gl.checkFramebufferStatus = target => {
                if (lastTexDims[0] > 512 || lastTexDims[1] > 512) {
                    return gl.FRAMEBUFFER_INCOMPLETE
                }

                return origCheckFbo(target)
            };

            try {
                try {
                    await renderer.toBlob({background: null, height: 450, width: 800})
                } catch (error) {
                    fboLimitError = {
                        code              : error.code,
                        maxWorkingSize    : error.maxWorkingSize,
                        maxWorkingTileSize: error.maxWorkingTileSize,
                        message           : error.message
                    }
                }

                if (fboLimitError?.maxWorkingSize?.width > 0) {
                    const sizeImg = await decodeBlob(await renderer.toBlob({background: null, ...fboLimitError.maxWorkingSize})),
                          bothImg = await decodeBlob(await renderer.toBlob({
                              background: null,
                              ...fboLimitError.maxWorkingSize,
                              tileSize  : fboLimitError.maxWorkingTileSize
                          })),
                          tiledImg  = await decodeBlob(await renderer.toBlob({
                              background: null,
                              height    : 450,
                              tileSize  : fboLimitError.maxWorkingTileSize,
                              width     : 800
                          }));

                    retrySizeDims    = [sizeImg.width, sizeImg.height];
                    retryTiledDims   = [tiledImg.width, tiledImg.height];
                    retrySizePixels  = countNonEmpty(sizeImg);
                    retryBothPixels  = countNonEmpty(bothImg);
                    retryTiledPixels = countNonEmpty(tiledImg);
                    glErrorAfterRetry = gl.getError()
                }
            } finally {
                gl.texImage2D             = origTexImage2D;
                gl.checkFramebufferStatus = origCheckFbo
            }

            // Public teardown (clearGraph) during pending export rejects cleanly with no unhandled errors.
            let   teardownError = null;
            const pendingDrop   = renderer.toBlob({background: null, height, tileSize: 384, width});

            renderer.clearGraph();

            try {
                await pendingDrop
            } catch (error) {
                teardownError = {code: error.code, message: error.message}
            }

            return {
                afterReplaceNonEmpty,
                cropErrors,
                cropMaxDiff,
                cropNonEmpty,
                fboLimitError,
                focusChangeError,
                glErrorAfterFocus,
                glErrorAfterReplace,
                glErrorAfterRetry,
                nanTileError,
                oversizedError,
                retryBothPixels,
                retrySizeDims,
                retrySizePixels,
                retryTiledDims,
                retryTiledPixels,
                sceneReplaceError,
                teardownError
            }
        });

        testInfo.annotations.push({type: 'Cropped setView max diff', description: `${result.cropMaxDiff} (${result.cropNonEmpty} non-empty px)`});
        expect(pageErrors).toEqual([]);
        expect(result.cropNonEmpty, 'cropped view poster contains rendered pixels').toBeGreaterThan(500);
        expect(result.cropMaxDiff, `${result.cropErrors} cropped pixels outside <= 2/255 tolerance`).toBeLessThanOrEqual(2);
        expect(result.sceneReplaceError?.code).toBe('EXPORT_SUPERSEDED');
        expect(result.glErrorAfterReplace, 'zero GL errors after superseded scene replacement').toBe(0);
        expect(result.afterReplaceNonEmpty, 'subsequent export on new scene succeeds cleanly').toBeGreaterThan(1000);
        expect(result.focusChangeError?.code).toBe('EXPORT_SUPERSEDED');
        expect(result.glErrorAfterFocus, 'zero GL errors after superseded focus change').toBe(0);
        expect(result.nanTileError?.code).toBe('POSTER_INVALID_TILE_OPTIONS');
        expect(result.oversizedError?.code).toBe('POSTER_SIZE_EXCEEDED');
        expect(result.oversizedError?.message).toMatch(/largest working size is \d+x\d+/);
        expect(result.fboLimitError?.code).toBe('POSTER_FRAMEBUFFER_INCOMPLETE');
        expect(result.fboLimitError?.maxWorkingSize).toEqual({height: 288, width: 512});
        expect(result.fboLimitError?.maxWorkingTileSize).toBeGreaterThanOrEqual(64);
        expect(result.fboLimitError?.maxWorkingTileSize).toBeLessThan(512);
        expect(result.retrySizeDims).toEqual([512, 288]);
        expect(result.retryTiledDims).toEqual([800, 450]);
        expect(result.retrySizePixels, 'retry with reported maxWorkingSize decodes rendered pixels').toBeGreaterThan(500);
        expect(result.retryBothPixels, 'retry with reported maxWorkingSize + maxWorkingTileSize decodes rendered pixels').toBeGreaterThan(500);
        expect(result.retryTiledPixels, 'retry at 800x450 with reported maxWorkingTileSize decodes rendered pixels').toBeGreaterThan(500);
        expect(result.glErrorAfterRetry, 'zero GL errors across framebuffer-fallback retries').toBe(0);
        expect(result.teardownError?.code).toBe('EXPORT_ABORTED')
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
        // the real GraphSceneRegistry, pointer handler, worker transport and scene remain the exercised path.
        await context.route('**/src/canvas/GraphSceneRegistry.mjs*', async route => {
            const response = await route.fetch({maxRetries: 2}), source = await response.text(),
                  needle   = 'return this.getInstance(data)?.getStats() ?? null';
            expect(source.split(needle), 'GraphSceneRegistry.getStats still has one instrumentation site').toHaveLength(2);
            rendererHits++;
            await route.fulfill({response, body: source.replace(needle,
                `const instance = this.getInstance(data); return instance ? {...instance.getStats(), pointerOriginProbe: {marker: '${marker}', mouse: {...instance.mouse}}} : null`)})
        });

        const read = () => app.callMethod(canvasId, 'getStats', []);
        try {
            await page.goto(EXAMPLE);
            await expect(page.locator('canvas')).toBeVisible({timeout: 30000});
            app = await neuralLink.connectToApp('Neo.examples.component.graphScene');
            const instances = await app.findInstances({className: 'Neo.component.GraphScene'}, ['id']);
            canvasId = (Array.isArray(instances) ? instances[0] : instances)?.id;
            expect(canvasId, 'the actual example GraphScene component is discoverable without a stats-button click').toBeTruthy();
            const canvas = page.locator(`[id="${canvasId}"]`);
            // null until the scene has an instance in the registry, and a poll doesn't ask again after an error
            await expect.poll(async () => (stats = await read())?.pointerOriginProbe?.marker,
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

test.describe('Neo.component.GraphScene — public component, multi-instance, events & window transfer', () => {
    test.use({deviceScaleFactor: 2, viewport: {width: 1000, height: 700}});

    test.beforeEach(() => {
        reads = 0
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`keyboard camera, graph walk and independent scenes (${theme})`, async ({page}) => {
            await page.goto(`${EXAMPLE}?theme=${theme}`);
            await expect(page.locator('canvas.neo-graph-scene')).toBeVisible({timeout: 30000});
            await expect(page.locator('.neo-viewport')).toHaveClass(new RegExp(theme));

            const worker = page.workers().find(item => item.url().includes('worker/App'));
            expect(worker).toBeTruthy();

            const ids = await worker.evaluate(() => {
                const app       = Object.values(Neo.apps).find(item => item.name === 'Neo.examples.component.graphScene'),
                      makeScene = suffix => Neo.create(Neo.component.GraphScene, {
                          appName: app.name,
                          flex   : 1,
                          scene  : {
                              edges    : [0, 1, 1, 2],
                              names    : {texts: ['Origin', 'Middle', 'End'].map(name => name + suffix)},
                              positions: [0, 0, 0, 0, 8, 0, 0, 16, 0]
                          }
                      }),
                      first  = makeScene(' A'),
                      second = makeScene(' B'),
                      before = Neo.create(Neo.button.Base, {appName: app.name, text: 'Before keyboard scenes'}),
                      after  = Neo.create(Neo.button.Base, {appName: app.name, text: 'After keyboard scenes'});

                app.mainView.add(before);
                app.mainView.add(first);
                app.mainView.add(second);
                app.mainView.add(after);
                globalThis.__keyboardClicks = [];
                first.on('nodeClick', data => globalThis.__keyboardClicks.push(data));

                return [first.id, second.id]
            });

            await expect.poll(() => worker.evaluate(ids => ids.every(id => Neo.get(id).drawn), ids), {timeout: 15000}).toBe(true);

            const [first, second] = ids.map(id => page.locator(`[id="${id}"]`)),
                  camera          = id => worker.evaluate(async id => (await Neo.get(id).getStats()).camera, id),
                  status          = first.locator('[role="status"]');

            await worker.evaluate(ids => Promise.all(ids.map(id => Neo.get(id).setCamera({dist: 40, pitch: 0, target: [0, 0, 0], yaw: 0}))), ids);
            const secondBefore = await camera(ids[1]),
                  firstBefore  = await camera(ids[0]);

            await page.getByRole('button', {name: 'Before keyboard scenes'}).focus();
            await page.keyboard.press('Tab');
            await expect(first).toBeFocused();
            await expect(first).toHaveCSS('outline-style', 'solid');
            expect(await first.evaluate(node => parseFloat(getComputedStyle(node).outlineWidth))).toBeGreaterThan(0);
            await expect(status).toHaveText('');

            // Three rapid key events must accumulate before any camera readback.
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('ArrowRight');
            await expect.poll(async () => (await camera(ids[0])).yaw).toBeCloseTo(firstBefore.yaw + 0.3, 6);
            await expect(status).toHaveText('');
            expect(await camera(ids[1])).toEqual(secondBefore);

            await page.keyboard.press('Shift+ArrowRight');
            await expect.poll(async () => (await camera(ids[0])).target).not.toEqual(firstBefore.target);
            await page.keyboard.press('+');
            await expect.poll(async () => (await camera(ids[0])).dist).toBeLessThan(firstBefore.dist);
            const zoomed = await camera(ids[0]);
            await page.keyboard.press('-');
            await expect.poll(async () => (await camera(ids[0])).dist).toBeGreaterThan(zoomed.dist);
            await page.keyboard.press('0');
            await expect.poll(async () => (await camera(ids[0])).target).toEqual([0, 8, 0]);
            await expect(status).toHaveText('');

            // Reset only the camera so the nearest node and the offscreen edge are deterministic.
            await worker.evaluate(id => Neo.get(id).setCamera({dist: 1, pitch: 0, target: [0, 0, 0], yaw: 0}), ids[0]);
            await page.keyboard.press('Enter');
            await expect(status).toHaveText('Origin A, 1 neighbour');
            await expect(first).toBeFocused();
            const ax = await page.context().newCDPSession(page);
            await expect.poll(async () => (await ax.send('Accessibility.getFullAXTree')).nodes.some(node =>
                !node.ignored && node.role?.value === 'StaticText' && node.name?.value === 'Origin A, 1 neighbour'
            )).toBe(true);
            await ax.detach();
            await page.keyboard.press('ArrowUp');
            await expect(status).toHaveText('Middle A, 2 neighbours, neighbour 1 of 1');
            await expect.poll(async () => (await camera(ids[0])).target).toEqual([0, 8, 0]);
            await page.keyboard.press('ArrowUp');
            await expect(status).toHaveText('End A, 1 neighbour, neighbour 2 of 2');
            await expect.poll(() => worker.evaluate(async id => (await Neo.get(id).getStats()).flying, ids[0])).toBe(false);
            await page.keyboard.press('Enter');
            await expect.poll(() => worker.evaluate(() => globalThis.__keyboardClicks.map(click => click.index))).toEqual([2]);
            await page.keyboard.press('Escape');
            await expect(status).toHaveText('');
            await expect(first).toBeFocused();

            const firstAfter = await camera(ids[0]);
            await page.keyboard.press('Tab');
            await expect(second).toBeFocused();
            await page.keyboard.press('ArrowLeft');
            await expect.poll(async () => (await camera(ids[1])).yaw).toBeCloseTo(secondBefore.yaw - 0.1, 6);
            expect(await camera(ids[0])).toEqual(firstAfter);
            await expect(second.locator('[role="status"]')).toHaveText('');
            await worker.evaluate(id => {Neo.get(id).keys = {j: 'onKeyLeft'}}, ids[1]);
            await page.keyboard.press('j');
            await expect.poll(async () => (await camera(ids[1])).yaw).toBeCloseTo(secondBefore.yaw - 0.2, 6);
            expect(await camera(ids[0])).toEqual(firstAfter);
            await page.keyboard.press('Tab');
            await expect(page.getByRole('button', {name: 'After keyboard scenes'})).toBeFocused()
        })
    }

    test('mounts without a custom host, isolates two instances, and cleans up on destroy', async ({page}) => {
        await page.goto(EXAMPLE);
        await expect(page.locator('canvas.neo-graph-scene')).toBeVisible({timeout: 30000});

        const appWorker    = page.workers().find(item => item.url().includes('worker/App'));
        const canvasWorker = page.workers().find(item => item.url().includes('worker/Canvas'));

        expect(appWorker).toBeTruthy();
        expect(canvasWorker).toBeTruthy();

        const setup = await appWorker.evaluate(async () => {
            const app   = Object.values(Neo.apps).find(item => item.name === 'Neo.examples.component.graphScene');
            const first = app.mainView.getReference('canvas');

            const second = Neo.create(Neo.component.GraphScene, {
                appName: app.name,
                flex   : 1,
                scene  : {
                    edges    : [0, 1, 1, 2],
                    positions: [0, 0, 0, 2, 0, 0, 4, 0, 0]
                }
            });

            app.mainView.add(second);

            return {
                firstClass: first.className,
                firstId   : first.id,
                secondId  : second.id
            }
        });

        expect(setup.firstClass).toBe('Neo.component.GraphScene');

        await expect.poll(() => canvasWorker.evaluate(() => ({
            example: Neo.examples.component.graphScene.RendererRegistry.instances.size,
            public : Neo.canvas.GraphSceneRegistry.instances.size
        })), {timeout: 15000}).toEqual({example: 1, public: 1});
        await expect.poll(() => appWorker.evaluate(id => Neo.get(id)?.drawn, setup.secondId), {timeout: 15000}).toBe(true);

        const [stats1Before, stats2Before] = await appWorker.evaluate(ids => Promise.all(ids.map(id => Neo.get(id).getStats())), [setup.firstId, setup.secondId]);

        expect(stats1Before.counts.nodes).toBe(240);
        expect(stats2Before.counts.nodes).toBe(3);

        // Camera change on instance 2 must not affect instance 1
        const camEvents = await appWorker.evaluate(async id => {
            const comp   = Neo.get(id);
            const events = [];

            comp.on('cameraChange', e => events.push(e.camera));
            await comp.flyTo(2, {distance: 3, duration: 0});
            await new Promise(resolve => setTimeout(resolve, 60));

            return events
        }, setup.secondId);

        expect(camEvents.length).toBeGreaterThanOrEqual(1);

        const [stats1After, stats2After] = await appWorker.evaluate(ids => Promise.all(ids.map(id => Neo.get(id).getStats())), [setup.firstId, setup.secondId]);

        expect(stats1After.camera).toEqual(stats1Before.camera);
        expect(stats2After.camera.target).toEqual([4, 0, 0]);

        // Destroying instance 2 removes only its renderer
        await appWorker.evaluate(id => Neo.get(id).destroy(), setup.secondId);
        await expect.poll(() => canvasWorker.evaluate(() => ({
            example: Neo.examples.component.graphScene.RendererRegistry.instances.size,
            public : Neo.canvas.GraphSceneRegistry.instances.size
        })), {timeout: 10000}).toEqual({example: 1, public: 0});

        const stats1Remaining = await appWorker.evaluate(id => Neo.get(id).getStats(), setup.firstId);
        expect(stats1Remaining.counts.nodes).toBe(240)
    });

    test('emits nodeClick with payload, suppresses clicks on drag, and deduplicates hover events', async ({page}) => {
        await page.goto(EXAMPLE);
        await expect(page.locator('canvas.neo-graph-scene')).toBeVisible({timeout: 30000});
        await sizedSceneDrawn(page);

        const appWorker = page.workers().find(item => item.url().includes('worker/App'));
        expect(appWorker).toBeTruthy();
        const compId = await appWorker.evaluate(() => {
            const app  = Object.values(Neo.apps).find(item => item.name === 'Neo.examples.component.graphScene');
            const comp = app.mainView.getReference('canvas');

            globalThis.__graphSceneEvents = {clicks: [], enters: [], leaves: [], cameras: []};
            comp.on('nodeClick',    e => globalThis.__graphSceneEvents.clicks.push({index: e.index, x: e.x, y: e.y}));
            comp.on('nodeEnter',    e => globalThis.__graphSceneEvents.enters.push({index: e.index, x: e.x, y: e.y}));
            comp.on('nodeLeave',    e => globalThis.__graphSceneEvents.leaves.push({index: e.index, x: e.x, y: e.y}));
            comp.on('cameraChange', e => globalThis.__graphSceneEvents.cameras.push(e.camera));

            return comp.id
        });

        // Fly to node 120 so it lands at the canvas center
        await page.getByRole('button', {name: 'Fly to #120'}).click();
        await statsWhen(page, stats => !stats.flying && stats.labels.drawn.some(label => label.index === 120), 'flight lands at #120');

        const box     = await page.locator('canvas.neo-graph-scene').boundingBox();
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;

        // Hover onto node 120 and wiggle 1px: nodeEnter must fire once
        await page.mouse.move(centerX, centerY);
        await expect.poll(() => appWorker.evaluate(() => globalThis.__graphSceneEvents.enters.length), {timeout: 5000}).toBe(1);
        await page.mouse.move(centerX + 1, centerY + 1);
        await page.waitForTimeout(80);
        const entersAfterWiggle = await appWorker.evaluate(() => globalThis.__graphSceneEvents.enters);
        expect(entersAfterWiggle).toHaveLength(1);
        expect(entersAfterWiggle[0].index).toBe(120);

        // Click on node 120 emits nodeClick with {index, x, y}
        await page.mouse.click(centerX, centerY);
        await expect.poll(() => appWorker.evaluate(() => globalThis.__graphSceneEvents.clicks.length), {timeout: 5000}).toBe(1);
        const clickPayload = await appWorker.evaluate(() => globalThis.__graphSceneEvents.clicks[0]);
        expect(clickPayload.index).toBe(120);
        expect(clickPayload.x).toBeCloseTo(box.width / 2, -1);
        expect(clickPayload.y).toBeCloseTo(box.height / 2, -1);

        // Leaving canvas emits nodeLeave once
        await page.mouse.move(1, 1);
        await expect.poll(() => appWorker.evaluate(() => globalThis.__graphSceneEvents.leaves.length), {timeout: 5000}).toBe(1);

        // Dragging does not emit nodeClick and emits cameraChange
        const camerasBeforeDrag = await appWorker.evaluate(() => globalThis.__graphSceneEvents.cameras.length);
        await page.mouse.move(centerX, centerY);
        await page.mouse.down();
        await page.mouse.move(centerX + 100, centerY + 25, {steps: 6});
        await page.mouse.up();

        await expect.poll(() => appWorker.evaluate(() => globalThis.__graphSceneEvents.cameras.length), {timeout: 5000}).toBeGreaterThan(camerasBeforeDrag);
        const clicksAfterDrag = await appWorker.evaluate(() => globalThis.__graphSceneEvents.clicks.length);
        expect(clicksAfterDrag).toBe(1)
    });

    test('displays unsupported fallback and emits unsupported when WebGL2 is unavailable', async ({context, page}) => {
        await context.route('**/src/canvas/GraphScene.mjs*', async route => {
            const response = await route.fetch({maxRetries: 2}),
                  body     = await response.text();

            await route.fulfill({
                response,
                body: body.replace('return !this.canvas || Boolean(this.context)', 'return false')
            })
        });

        await page.goto(EXAMPLE);

        const fallback = page.locator('div.neo-graph-scene-unsupported');
        await expect(fallback).toBeVisible({timeout: 30000});
        await expect(fallback).toHaveText('WebGL2 is not supported in this browser.');
        await expect(page.locator('canvas.neo-graph-scene')).toHaveCount(0);

        const appWorker = page.workers().find(item => item.url().includes('worker/App'));
        expect(appWorker).toBeTruthy();
        const state = await appWorker.evaluate(() => {
            const app  = Object.values(Neo.apps).find(item => item.name === 'Neo.examples.component.graphScene');
            const comp = app.mainView.getReference('canvas');

            return {drawn: comp.drawn, isUnsupported: comp.isUnsupported}
        });

        expect(state).toEqual({drawn: false, isUnsupported: true})
    });

    test('preserves scene and camera when moved between windows', async ({browser, context, page}) => {
        await context.route('**/examples/component/graphScene/neo-config.json*', async route => {
            const response = await route.fetch({maxRetries: 2}),
                  json     = JSON.parse(await response.text());

            json.useSharedWorkers = true;
            await route.fulfill({response, body: JSON.stringify(json, null, 4)})
        });

        await page.goto(EXAMPLE);
        await expect(page.locator('canvas.neo-graph-scene')).toBeVisible({timeout: 30000});
        await sizedSceneDrawn(page);

        const appWorker = await attachPageSharedAppWorker({browser, page});

        // Orbit the camera so it has a non-default framing
        const box = await page.locator('canvas.neo-graph-scene').boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 20, {steps: 6});
        await page.mouse.up();

        const before = await appWorker.evaluate(async () => {
            const app   = Object.values(Neo.apps).find(item => item.name === 'Neo.examples.component.graphScene');
            const comp  = app.mainView.getReference('canvas');
            const stats = await comp.getStats();

            return {camera: stats.camera, counts: stats.counts, windowId: comp.windowId}
        });

        let popup;
        try {
            [popup] = await Promise.all([
                page.waitForEvent('popup'),
                page.evaluate(() => Boolean(window.open('/examples/component/graphScene/index.html', 'graph-scene-transfer')))
            ]);

            await expect(popup.locator('canvas.neo-graph-scene')).toBeVisible({timeout: 30000});

            const popupWindowId = await popup.evaluate(() => Neo.worker.Manager.windowId);
            expect(popupWindowId).not.toBe(before.windowId);

            // Move the first window's GraphScene component into the popup window's Viewport
            await appWorker.evaluate(async ({fromWindowId, toWindowId}) => {
                const fromApp = Neo.apps[fromWindowId];
                const toApp   = Neo.apps[toWindowId];
                const comp    = fromApp.mainView.getReference('canvas');
                const target  = toApp.mainView.getReference('canvas');

                fromApp.mainView.remove(comp, false);
                toApp.mainView.remove(target, true);
                toApp.mainView.add(comp)
            }, {fromWindowId: before.windowId, toWindowId: popupWindowId});

            await expect.poll(() => appWorker.evaluate(toWindowId => {
                const comp = Neo.apps[toWindowId]?.mainView?.items?.find(item => item.className === 'Neo.component.GraphScene');
                return comp ? {drawn: comp.drawn, ready: comp.isCanvasReady, windowId: comp.windowId} : null
            }, popupWindowId), {timeout: 15000}).toEqual({drawn: true, ready: true, windowId: popupWindowId});

            const after = await appWorker.evaluate(toWindowId => {
                const comp = Neo.apps[toWindowId].mainView.items.find(item => item.className === 'Neo.component.GraphScene');
                return comp.getStats()
            }, popupWindowId);

            expect(after.counts).toEqual(before.counts);
            expect(after.camera.dist).toBeCloseTo(before.camera.dist, 4);
            expect(after.camera.pitch).toBeCloseTo(before.camera.pitch, 4);
            expect(after.camera.yaw).toBeCloseTo(before.camera.yaw, 4);
            expect(after.camera.target).toEqual(before.camera.target)
        } finally {
            await popup?.close().catch(() => {})
        }
    })
});
