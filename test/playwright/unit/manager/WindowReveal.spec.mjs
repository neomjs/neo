import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'ManagerWindowRevealTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import DomUtils       from '../../../../src/main/DomUtils.mjs';

/**
 * @summary What each window is asked to draw, so that all of them show one circle (`getRevealParts()`), and how the
 * windows are asked (`startReveal()`).
 *
 * The windows are registered with their places and no chrome. For `startReveal()` a stub in place of the App worker's proxy
 * of the main thread notes every request. Whether the browser draws it is the matter of the Workstation's e2e spec.
 */
test.describe('Neo.manager.Window — one reveal across several windows (#24715)', () => {
    const click = {x: 1300, y: 40},
          // x, y, width and height on the screen. Another size, an overlap, and one far below the first window
          rects = {main: [60, 60, 1420, 940], right: [1330, 40, 780, 560], below: [420, 1050, 900, 540]};

    let answer, asked, original, WindowManager;

    test.beforeAll(async () => {
        WindowManager = (await import('../../../../src/manager/Window.mjs')).default
    });

    test.beforeEach(() => {
        WindowManager.items = [];
        WindowManager.map   = new Map();

        Object.entries(rects).forEach(([windowId, [x, y, width, height]]) => WindowManager.onWindowConnect({
            appName   : 'Reveal',
            windowData: {innerHeight: height, innerWidth: width, outerHeight: height, outerWidth: width, screenLeft: x, screenTop: y},
            windowId
        }));

        const access = Neo.main?.DomAccess ?? Neo.ns('Neo.main.DomAccess', true);

        answer   = () => Promise.resolve(true);
        asked    = [];
        original = access.startViewTransition;

        access.startViewTransition = payload => {
            asked.push(payload);
            return answer(payload)
        }
    });

    test.afterEach(() => {
        original ? Neo.main.DomAccess.startViewTransition = original : delete Neo.main.DomAccess.startViewTransition;

        WindowManager.items = [];
        WindowManager.map   = new Map()
    });

    test('every window draws the same circle on the screen, whatever its size and place', () => {
        const parts = WindowManager.getRevealParts({...click, windowId: 'main', windowIds: ['right', 'below']});

        expect([...parts.keys()]).toEqual(['main', 'right', 'below']);

        const circles = Array.from(parts, ([windowId, reveal]) => {
            const [x, y, width, height] = rects[windowId],
                  {keyframes}           = DomUtils.createRevealAnimation(reveal, width, height),
                  // Percentages of the window's own box, as CSS resolves them
                  [r, atX, atY]         = keyframes[1].clipPath.match(/-?[\d.]+(?=%)/g).map(Number);

            return {
                radius: r / 100 * Math.hypot(width, height) / Math.SQRT2,
                x     : x + atX / 100 * width,
                y     : y + atY / 100 * height
            }
        });

        // The farthest corner of all windows from the click: the lower left one of the window below
        const radius = Math.hypot(60 + click.x - 420, 1050 + 540 - 60 - click.y);

        for (const circle of circles) {
            expect(circle.x).toBeCloseTo(60 + click.x, 6);
            expect(circle.y).toBeCloseTo(60 + click.y, 6);
            expect(circle.radius).toBeCloseTo(radius, 6)
        }

        expect(parts.get('right').x, 'the click as the second window sees it').toBe(30);
        expect(parts.get('below').y, 'the third window sees the wave come from above its own edge').toBe(-950)
    });

    test('the wave crosses its first window in 500 ms, however far the others lie', () => {
        const own = Math.hypot(click.x, 940 - click.y);

        for (const windowIds of [['right'], ['right', 'below']]) {
            for (const {duration, radius} of WindowManager.getRevealParts({...click, windowId: 'main', windowIds}).values()) {
                expect(radius * (500 / duration) ** 2).toBeCloseTo(own, 6)
            }
        }

        // The rule above holds only while the easing is the square of the time: a Bezier curve with control points at thirds
        const {easing}         = WindowManager.getRevealParts({...click, windowId: 'main', windowIds: ['right']}).get('main'),
              [x1, y1, x2, y2] = easing.match(/[\d.]+/g).map(Number),
              curve            = (a, b, s) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s ** 2 * b + s ** 3;

        for (const s of [0.1, 0.35, 0.5, 0.8]) {
            expect(curve(x1, x2, s)).toBeCloseTo(s, 5);
            expect(curve(y1, y2, s)).toBeCloseTo(s ** 2, 5)
        }
    });

    test('all windows get one start, after the time the caller has for its changes', async () => {
        const before = Date.now();

        expect(await WindowManager.startReveal({...click, delay: 200, windowId: 'main', windowIds: ['right', 'below']})).toBe(true);
        expect(asked.map(payload => payload.windowId)).toEqual(['main', 'right', 'below']);
        expect(new Set(asked.map(payload => payload.reveal.startAt)).size).toBe(1);
        expect(asked[0].reveal.startAt).toBeGreaterThan(before + 200);
        expect(asked.map(payload => payload.delay)).toEqual([200, 200, 200])
    });

    test('a window alone keeps a reveal of its own, and so does one without coordinates', async () => {
        const own = {delay: 100, reveal: click, windowId: 'main'};

        await WindowManager.startReveal({...click, windowId: 'main'});
        await WindowManager.startReveal({...click, windowId: 'main', windowIds: ['main']});
        await WindowManager.startReveal({...click, windowId: 'main', windowIds: ['never-connected']});

        expect(asked).toEqual([own, own, own]);

        asked = [];
        await WindowManager.startReveal({windowId: 'main', windowIds: ['right']});
        expect(asked, 'a keyboard has no place on the screen').toEqual([{delay: 100, reveal: {x: undefined, y: undefined}, windowId: 'main'}])
    });

    test('a window that never answers holds up no other, and one that fails does not fail the reveal', async () => {
        answer = ({windowId}) => windowId === 'right' ? new Promise(() => {}) : windowId === 'below' ? Promise.reject(new Error('closed')) : Promise.resolve(true);

        const before = Date.now();

        expect(await WindowManager.startReveal({...click, windowId: 'main', windowIds: ['right', 'below']})).toBe(true);
        expect(Date.now() - before, 'the others have 100 ms for their new state, and this leaves them a half').toBeLessThan(100)
    });

    test('the window it starts in is waited for, however slow it is', async () => {
        let capture;

        answer = ({windowId}) => windowId === 'main' ? new Promise(resolve => {capture = resolve}) : Promise.resolve(true);

        let   settled = false;
        const reveal  = WindowManager.startReveal({...click, delay: 20, windowId: 'main', windowIds: ['right']}).then(value => {settled = true; return value});

        await new Promise(resolve => setTimeout(resolve, 60));
        expect(settled).toBe(false);

        capture(false);
        expect(await reveal, 'and its answer is the answer').toBe(false)
    });

    test('nothing moves for a user who asked for reduced motion', async () => {
        const {prefersReducedMotion} = Neo.config;

        try {
            Neo.config.prefersReducedMotion = true;

            expect(await WindowManager.startReveal({...click, windowId: 'main', windowIds: ['right']})).toBe(false);
            expect(asked).toEqual([])
        } finally {
            Neo.config.prefersReducedMotion = prefersReducedMotion
        }
    })
});
