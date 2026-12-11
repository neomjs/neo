import fs                         from 'node:fs';
import os                         from 'node:os';
import path                       from 'node:path';
import {expect, test}             from '../../fixtures.mjs';
import {recordGestures}           from '../../gestureRecorder.mjs';
import {createFileServer, listen} from '../../../../buildScripts/util/fileServer.mjs';
import {normalizeGestureRequest}  from '../../../../src/ai/client/gestureTrace.mjs';

test.use({hasTouch: true});

const TARGET = 'gesture-recorder-target',
      traces = page => page.evaluate(() => globalThis[Symbol.for('neo.gestureTraces')]),
      stage  = 'position:fixed;left:30px;top:120px;width:240px;height:200px;touch-action:none';

// Two contacts, a staggered lift, and a third contact that lands while the second is down: a partial-lift
// replacement, as a phone session records one. Chromium delivers one touchend per lifted point, so the plan does too.
const planned = [
    {t: 0,  contacts: [{id: 'first',  state: 'down', x: 40,  y: 60}]},
    {t: 16, contacts: [{id: 'second', state: 'down', x: 160, y: 60}]},
    {t: 32, contacts: [{id: 'first',  state: 'move', x: 52,  y: 70}, {id: 'second', state: 'move', x: 150, y: 74}]},
    {t: 48, contacts: [{id: 'first',  state: 'up',   x: 52,  y: 70}]},
    {t: 64, contacts: [{id: 'third',  state: 'down', x: 90,  y: 120}]},
    {t: 80, contacts: [{id: 'second', state: 'move', x: 140, y: 90}, {id: 'third', state: 'move', x: 96, y: 128}]},
    {t: 96, contacts: [{id: 'second', state: 'up',   x: 140, y: 90}]},
    {t: 96, contacts: [{id: 'third',  state: 'up',   x: 96,  y: 128}]}
];

/**
 * @summary Expects a recording to carry the planned contacts under arrival labels, at the planned times.
 * Chromium may split one intended multi-contact `touchmove` across consecutive same-timestamp DOM events;
 * only an expected multi-contact move frame absorbs split slices, while distinct single-contact frames at
 * equal `t` stay 1-to-1 so intermediate snapshots cannot be collapsed.
 * @param {Object[]} frames
 * @param {Object[]} expected Frames with the labels the recording should carry.
 */
function expectFrames(frames, expected) {
    let cursor = 0;

    expected.forEach((plan, index) => {
        const isMultiMove = plan.contacts.length > 1 && plan.contacts.every(contact => contact.state === 'move');

        if (!isMultiMove) {
            expect(cursor, `frame ${index} missing`).toBeLessThan(frames.length);
            expect(frames[cursor].contacts, `frame ${index} contacts`).toEqual(plan.contacts);
            expect(frames[cursor].t, `frame ${index} timestamp`).toBeCloseTo(plan.t, 0);
            cursor++;
            return
        }

        const collected     = [],
              seen          = new Set(),
              expectedOrder = new Map(plan.contacts.map((contact, order) => [contact.id, order]));

        while (cursor < frames.length && collected.length < plan.contacts.length) {
            const next = frames[cursor];

            if (!next.contacts.length || !next.contacts.every(contact => contact.state === 'move') || Math.abs(next.t - plan.t) >= 0.5) {
                break
            }

            if (next.contacts.some(contact => seen.has(contact.id))) {
                break
            }

            expect(next.t, `frame ${index} timestamp`).toBeCloseTo(plan.t, 0);
            next.contacts.forEach(contact => {
                seen.add(contact.id);
                collected.push(contact)
            });
            cursor++
        }

        collected.sort((a, b) => (expectedOrder.get(a.id) ?? Infinity) - (expectedOrder.get(b.id) ?? Infinity));
        expect(collected, `frame ${index} contacts`).toEqual(plan.contacts)
    });

    expect(cursor, 'unexpected trailing recorded frames').toBe(frames.length)
}

test('a recorded gesture replays through the Neural Link fixture as it was recorded (#22869)', async ({context, neuralLink, page}) => {
    await context.addInitScript(recordGestures);
    await neuralLink.routeConfig(context, config => ({...config, useAiClient: true}));
    await page.goto('/examples/button/base/index.html');

    const app      = await neuralLink.connectToApp('Neo.examples.button.base'),
          windowId = await page.evaluate(() => String(Neo.worker.Manager.windowId)),
          drive    = (provider, frames, target = TARGET) => app.driveGesture({frames, provider, target, windowId}),
          labels   = {first: 'A', second: 'B', third: 'C'},
          relabel  = planned.map(({contacts, t}) => ({t, contacts: contacts.map(contact => ({...contact, id: labels[contact.id]}))}));

    await page.evaluate(({id, style}) => {
        const node = document.createElement('div');

        node.id = id;
        node.setAttribute('style', style + ';z-index:2147483647');
        document.body.append(node)
    }, {id: TARGET, style: stage});

    const receipt = await drive('browser', planned);

    expect(receipt, JSON.stringify(receipt)).toMatchObject({provider: 'browser', status: 'complete', success: true, trusted: true});

    const [recorded] = await traces(page);

    expect(recorded).toMatchObject({page: '/examples/button/base/index.html', target: TARGET, size: {width: 240, height: 200}});
    expectFrames(recorded.frames, relabel);

    // Replaying the recording through the fixture records it again: the trace survives its own round trip.
    expect(await drive('browser', recorded.frames, recorded.target)).toMatchObject({
        provider: 'browser', sequences: ['end'], status: 'complete', success: true, terminal: 'end', trusted: true
    });

    const [, replayed] = await traces(page);

    expect(replayed).toMatchObject({target: TARGET, size: recorded.size});
    expectFrames(replayed.frames, recorded.frames);

    // Engine input is untrusted: an Engine replay, aimed at a component owner, never comes back as a recording.
    const [main] = await app.queryComponent({className: 'Neo.examples.button.base.MainContainer'}, ['id']);

    expect(await app.driveGesture({preset: {kind: 'hold', at: {x: 10, y: 10}, durationMs: 50}, provider: 'engine', target: main.id, windowId}))
        .toMatchObject({provider: 'engine', success: true, trusted: false});
    expect(await traces(page)).toHaveLength(2)
});

test('a trace keeps the target its contacts landed in, though a touched node moves before the lift (#22869)', async ({context, page}) => {
    await context.addInitScript(recordGestures);
    await page.goto('data:text/html,' + encodeURIComponent('<!doctype html><body style="margin:0">' +
        `<div id="original" style="${stage}"><div class="item" style="width:100px;height:100px"></div></div>` +
        '<div id="elsewhere" style="position:fixed;left:300px;top:120px;width:200px;height:200px"></div></body>'));

    const cdp  = await context.newCDPSession(page),
          send = (type, ...points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points.map(([id, x, y]) => ({id, x, y}))});

    // One contact lands on the item inside #original, and the item moves to #elsewhere before the lift.
    await send('touchStart', [1, 70, 170]);
    await send('touchMove',  [1, 80, 170]);
    await page.evaluate(() => document.getElementById('elsewhere').append(document.querySelector('.item')));
    await send('touchMove',  [1, 90, 170]);
    await send('touchEnd',   [1, 90, 170]);

    // Two contacts that land in different containers share no target but body.
    await send('touchStart', [2, 70, 170]);
    await send('touchStart', [2, 70, 170], [3, 350, 170]);
    await send('touchEnd',   [2, 70, 170], [3, 350, 170]);

    await expect.poll(async () => (await traces(page))?.length).toBe(2);

    const [moved, mixed] = await traces(page);

    // Chromium may merge back-to-back moves, so only the ends are exact; every frame keeps #original's origin.
    expect(moved).toMatchObject({target: 'original', size: {width: 240, height: 200}});
    expect(moved.frames[0].contacts).toEqual([{id: 'A', state: 'down', x: 40, y: 50}]);
    expect(moved.frames.at(-1).contacts).toEqual([{id: 'A', state: 'up', x: 60, y: 50}]);
    expect(moved.frames.every(({contacts}) => contacts.every(({x, y}) => x >= 40 && x <= 60 && y === 50))).toBe(true);
    expect(mixed.target).toBe('body')
});

test('split same-timestamp multi-touch move delivery matches an expected multi-contact move while distinct same-time frames keep their intermediate snapshot (#22998)', async ({context, page}) => {
    await context.addInitScript(recordGestures);
    await page.goto('data:text/html,' + encodeURIComponent(`<!doctype html><body style="margin:0"><div id="stage" style="${stage}"></div></body>`));

    await page.evaluate(() => {
        globalThis.__moveEvents = 0;
        window.addEventListener('touchmove', () => {globalThis.__moveEvents++}, {capture: true, passive: true})
    });

    const cdp  = await context.newCDPSession(page),
          base = Date.now(),
          send = (type, offsetMs, ...points) => cdp.send('Input.dispatchTouchEvent', {
              timestamp  : (base + offsetMs) / 1000,
              type,
              touchPoints: points.map(([id, x, y]) => ({id, x, y}))
          });

    // 1. Two separate trusted touchmove DOM events at t=32 (contact B then contact A):
    //    recordGestures preserves BOTH raw DOM frames (no heuristic collapse), while expectFrames
    //    matches the split delivery against one expected multi-contact move frame at t=32.
    await send('touchStart', 0,  [1, 30, 170]);
    await send('touchStart', 16, [1, 30, 170], [2, 40, 170]);
    await send('touchMove',  32, [1, 30, 170], [2, 50, 170]);
    await expect.poll(() => page.evaluate(() => globalThis.__moveEvents)).toBe(1);
    await send('touchMove',  32, [1, 35, 170], [2, 50, 170]);
    await expect.poll(() => page.evaluate(() => globalThis.__moveEvents)).toBe(2);
    await send('touchEnd',   48, [1, 35, 170]);
    await send('touchEnd',   48, [2, 50, 170]);

    await expect.poll(async () => (await traces(page))?.length).toBe(1);

    const [recorded] = await traces(page);

    // Split delivery against one intended multi-contact move frame at t=32 passes:
    expectFrames(recorded.frames, [
        {t: 0,  contacts: [{id: 'A', state: 'down', x: 0,  y: 50}]},
        {t: 16, contacts: [{id: 'B', state: 'down', x: 10, y: 50}]},
        {t: 32, contacts: [{id: 'A', state: 'move', x: 5,  y: 50}, {id: 'B', state: 'move', x: 20, y: 50}]},
        {t: 48, contacts: [{id: 'A', state: 'up',   x: 5,  y: 50}]},
        {t: 48, contacts: [{id: 'B', state: 'up',   x: 20, y: 50}]}
    ]);

    // Opposing control: the raw recording still preserves two distinct frames at t=32, so
    // recompiling through normalizeGestureRequest keeps BOTH intermediate active pairs (0,20) then (5,20).
    expectFrames(recorded.frames, [
        {t: 0,  contacts: [{id: 'A', state: 'down', x: 0,  y: 50}]},
        {t: 16, contacts: [{id: 'B', state: 'down', x: 10, y: 50}]},
        {t: 32, contacts: [{id: 'B', state: 'move', x: 20, y: 50}]},
        {t: 32, contacts: [{id: 'A', state: 'move', x: 5,  y: 50}]},
        {t: 48, contacts: [{id: 'A', state: 'up',   x: 5,  y: 50}]},
        {t: 48, contacts: [{id: 'B', state: 'up',   x: 20, y: 50}]}
    ]);

    const compiled   = normalizeGestureRequest({frames: recorded.frames, provider: 'browser', target: 'stage', windowId: '1'}),
          movesAtT32 = compiled.frames
              .filter(({t}) => Math.abs(t - 32) < 0.5)
              .flatMap(({events}) => events.map(({active}) => active.map(({id, x}) => `${id}:${x}`)));

    expect(movesAtT32).toEqual([['A:0', 'B:20'], ['A:5', 'B:20']]);

    // Negative control: distinct same-time single-contact frames remain order-sensitive in expectFrames.
    expect(() => expectFrames(recorded.frames, [
        {t: 0,  contacts: [{id: 'A', state: 'down', x: 0,  y: 50}]},
        {t: 16, contacts: [{id: 'B', state: 'down', x: 10, y: 50}]},
        {t: 32, contacts: [{id: 'A', state: 'move', x: 5,  y: 50}]},
        {t: 32, contacts: [{id: 'B', state: 'move', x: 20, y: 50}]},
        {t: 48, contacts: [{id: 'A', state: 'up',   x: 5,  y: 50}]},
        {t: 48, contacts: [{id: 'B', state: 'up',   x: 20, y: 50}]}
    ])).toThrow()
});

test('backward-stepping touch timestamps clamp non-decreasing so traces compile for replay', async ({context, page}) => {
    await context.addInitScript(recordGestures);
    await page.goto('data:text/html,' + encodeURIComponent(`<!doctype html><body style="margin:0"><div id="stage" style="${stage}"></div></body>`));

    await page.evaluate(() => {
        globalThis.__moveEvents = 0;
        window.addEventListener('touchmove', () => {globalThis.__moveEvents++}, {capture: true, passive: true})
    });

    const cdp  = await context.newCDPSession(page),
          base = Date.now(),
          send = (type, offsetMs, x) => cdp.send('Input.dispatchTouchEvent', {
              timestamp  : (base + offsetMs) / 1000,
              type,
              touchPoints: [{id: 1, x, y: 170}]
          });

    await send('touchStart', 0,  40);
    await send('touchMove',  16, 60);
    await expect.poll(() => page.evaluate(() => globalThis.__moveEvents)).toBe(1);
    await send('touchMove',  15, 70);
    await expect.poll(() => page.evaluate(() => globalThis.__moveEvents)).toBe(2);
    await send('touchEnd',   32, 70);

    await expect.poll(async () => (await traces(page))?.length).toBe(1);

    const [recorded] = await traces(page);

    expect(recorded.frames).toHaveLength(4);
    expect(recorded.frames[0].t).toBe(0);
    expect(recorded.frames[2].t, 'backward timestamp clamps to previous frame').toBe(recorded.frames[1].t);
    expect(recorded.frames[3].t, 'subsequent forward timestamp still advances').toBeGreaterThan(recorded.frames[2].t);

    const compiled = normalizeGestureRequest({frames: recorded.frames, provider: 'browser', target: 'stage', windowId: '1'});

    expect(compiled.frames).toHaveLength(4);

    for (let i = 1; i < recorded.frames.length; i++) {
        expect(recorded.frames[i].t, `frame ${i} must not step backward`).toBeGreaterThanOrEqual(recorded.frames[i - 1].t)
    }
});

test('--record-gestures appends a served page\'s gesture to its trace file (#22869)', async ({page}) => {
    const root      = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-recorder-root-')),
          outside   = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-recorder-traces-')),
          traceFile = path.join(outside, 'traces.ndjson'),
          read      = () => fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '';

    fs.writeFileSync(path.join(root, 'index.html'), `<!doctype html><title>phone session</title><div id="stage" style="${stage}"></div>`);

    const server = createFileServer({root, freshness: {onListening() {}, onRequest() {}}, gestureTraces: traceFile});

    try {
        await page.goto(`http://localhost:${await listen(server, {port: 0, strict: true})}/`);

        const cdp = await page.context().newCDPSession(page);

        for (const [type, x] of [['touchStart', 40], ['touchMove', 80], ['touchMove', 120], ['touchEnd', 120]]) {
            await cdp.send('Input.dispatchTouchEvent', {type, touchPoints: [{id: 1, x: 30 + x, y: 180}]})
        }

        await expect.poll(read).toMatch(/\n$/);

        const lines = read().trim().split('\n').map(line => JSON.parse(line));

        expect(lines).toEqual(await traces(page));
        // A trace names its page, target and target size, and nothing of the device or its screen.
        expect(Object.keys(lines[0]).sort()).toEqual(['frames', 'page', 'size', 'target']);
        expect(lines[0]).toMatchObject({page: '/', target: 'stage', size: {width: 240, height: 200}});
        expect(lines[0].frames.map(({contacts}) => contacts)).toEqual([
            [{id: 'A', state: 'down', x: 40,  y: 60}],
            [{id: 'A', state: 'move', x: 80,  y: 60}],
            [{id: 'A', state: 'move', x: 120, y: 60}],
            [{id: 'A', state: 'up',   x: 120, y: 60}]
        ])
    } finally {
        server.closeAllConnections();
        server.close();
        fs.rmSync(root, {force: true, recursive: true});
        fs.rmSync(outside, {force: true, recursive: true})
    }
});
