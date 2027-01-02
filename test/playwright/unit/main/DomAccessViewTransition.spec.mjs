import {setup} from '../../setup.mjs';

const appName = 'DomAccessViewTransitionTest';

// Imports are hoisted, so `Neo` and `Neo.main` already exist here — importing DomUtils below is
// exactly what registers `Neo.main`, and is why this file was the first spec to hit the harness's
// whole-namespace guard. Occupying ONE addon leaf reproduces the deeper half of that bug: a
// container-level `??=` would find `Neo.main.addon` non-null and suppress every sibling default.
globalThis.Neo             ??= {};
globalThis.Neo.main        ??= {};
globalThis.Neo.main.addon  ??= {};
globalThis.Neo.main.addon.ImportedSibling = {marker: 'installed before setup()'};

setup({
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import DomUtils       from '../../../../src/main/DomUtils.mjs';

const importDocument = globalThis.document,
      importAccess   = Neo.main.DomAccess;
globalThis.document = {addEventListener() {}, getElementById() { return null }};
if (importAccess?.className !== 'Neo.main.DomAccess') delete Neo.main.DomAccess;
const {default: DomAccess} = await import('../../../../src/main/DomAccess.mjs');
globalThis.document = importDocument;
Neo.main.DomAccess = importAccess;

/**
 * @summary Runs the production transition method with a controlled native API, without changing the reveal geometry.
 * @param {Function} run Test body receiving the native document replacement.
 * @returns {Promise<void>}
 */
async function withTransitionDocument(run) {
    const original = globalThis.document;
    try {
        globalThis.document = {};
        await run(globalThis.document)
    } finally {
        original === undefined ? delete globalThis.document : globalThis.document = original
    }
}

test('startViewTransition acknowledges old-state capture before the update delay finishes', async () => {
    await withTransitionDocument(async doc => {
        let update, releaseDelay, settled = false;
        doc.startViewTransition = callback => {
            update = callback;
            return {ready: new Promise(() => {}), finished: new Promise(() => {})}
        };
        const pending = DomAccess.startViewTransition.call({
            timeout: () => new Promise(resolve => releaseDelay = resolve)
        }, {animate: {keyframes: [], options: {}}, delay: 100});
        pending.then(() => settled = true);
        await Promise.resolve();
        await Promise.resolve();
        expect(settled, 'the browser has not captured the old state yet').toBe(false);
        const updating = update();
        expect(await pending).toBe(true);
        expect(typeof releaseDelay).toBe('function');
        releaseDelay();
        await updating
    })
});

test('an unsupported or abandoned native capture settles false', async () => {
    await withTransitionDocument(async doc => {
        expect(await DomAccess.startViewTransition({})).toBe(false);
        doc.startViewTransition = () => ({ready: new Promise(() => {}), finished: Promise.resolve()});
        expect(await DomAccess.startViewTransition({animate: {keyframes: [], options: {}}})).toBe(false)
    })
});

test('a synchronous native start failure warns and settles false', async () => {
    await withTransitionDocument(async doc => {
        const originalWarn = console.warn,
              warnings     = [];
        console.warn = (...args) => warnings.push(args);
        doc.startViewTransition = () => { throw new Error('native start failed') };
        try {
            expect(await DomAccess.startViewTransition({animate: {keyframes: [], options: {}}})).toBe(false);
            expect(warnings).toHaveLength(1)
        } finally {
            console.warn = originalWarn
        }
    })
});

test('startViewTransition hands an edge reveal to both snapshot layers unchanged, the old layer first', async () => {
    await withTransitionDocument(async doc => {
        const animated = [],
              expected = DomUtils.createRevealAnimation({duration: 2400, edge: 'bottom'});

        doc.documentElement = {
            animate(keyframes, options) {
                animated.push({keyframes, options});
                return {cancel() {}}
            }
        };
        doc.startViewTransition = update => {
            update();
            return {ready: Promise.resolve(), finished: new Promise(() => {})}
        };

        expect(await DomAccess.startViewTransition.call({timeout: () => Promise.resolve()}, {
            delay : 0,
            reveal: {duration: 2400, edge: 'bottom'}
        })).toBe(true);

        // The effects register once the browser reports the pseudo tree ready
        await new Promise(resolve => setTimeout(resolve));

        expect(animated).toEqual([
            {keyframes: expected.oldLayer.keyframes, options: expected.oldLayer.options},
            {keyframes: expected.keyframes,          options: expected.options}
        ])
    })
});

test('startViewTransition starts nothing in a hidden window', async () => {
    await withTransitionDocument(async doc => {
        let started = 0;

        doc.hidden              = true;
        doc.startViewTransition = () => {started++};

        expect(await DomAccess.startViewTransition({reveal: {edge: 'bottom'}})).toBe(false);
        expect(started).toBe(0)
    })
});

test('startViewTransition gives both layers one start on the wall clock, also when that moment has passed', async () => {
    await withTransitionDocument(async doc => {
        for (const ahead of [150, -40]) {
            const effects = [],
                  startAt = Date.now() + ahead;

            doc.documentElement = {
                animate() {
                    effects.push({cancel() {}, startTime: null});
                    return effects.at(-1)
                }
            };
            doc.startViewTransition = update => {
                update();
                return {ready: Promise.resolve(), finished: new Promise(() => {})}
            };

            await DomAccess.startViewTransition.call({timeout: () => Promise.resolve()}, {reveal: {edge: 'bottom', startAt}});
            await new Promise(resolve => setTimeout(resolve));

            expect(effects).toHaveLength(2);
            // The document's timeline counts from the same zero as `performance.now()`
            effects.forEach(({startTime}) => expect(Math.abs(startTime - performance.now() - (startAt - Date.now()))).toBeLessThan(20))
        }
    })
});

/**
 * The reference length a `circle()` percentage radius resolves against, per CSS Shapes:
 * `sqrt(width² + height²) / sqrt(2)`.
 * @param {Number} width
 * @param {Number} height
 * @returns {Number}
 */
function radiusReference(width, height) {
    return Math.hypot(width, height) / Math.SQRT2
}

/**
 * Extracts the numbers from `circle(<r>% at <x>% <y>%)`.
 * @param {String} clipPath
 * @returns {{r: Number, x: Number, y: Number}}
 */
function parseCircle(clipPath) {
    const match = clipPath.match(/^circle\(([\d.]+)% at ([\d.]+)% ([\d.]+)%\)$/);

    expect(match, `not a percentage circle: ${clipPath}`).not.toBe(null);

    return {r: Number(match[1]), x: Number(match[2]), y: Number(match[3])}
}

/**
 * The four edges of an edge reveal, written out per edge: the axis the new state crosses, where its gradient points,
 * and the mask box's position in the first and the last frame. `DomUtils.revealEdges` is not read for these on
 * purpose: a table that is wrong would pin itself.
 * @type {Object}
 */
const edgeRows = {
    bottom: {axis: 'y', direction: 'to top',    first: '0% 0%',   last: '0% 100%'},
    left  : {axis: 'x', direction: 'to right',  first: '100% 0%', last: '0% 0%'},
    right : {axis: 'x', direction: 'to left',   first: '0% 0%',   last: '100% 0%'},
    top   : {axis: 'y', direction: 'to bottom', first: '0% 100%', last: '0% 0%'}
};

/**
 * @summary The mask box of an edge reveal: the viewport on the other axis, `length` percent of it on the crossing.
 * @param {String} edge
 * @param {Number} length
 * @returns {String}
 */
function maskSizeOf(edge, length) {
    return edgeRows[edge].axis === 'y' ? `100% ${length}%` : `${length}% 100%`
}

/**
 * @summary Resolves an edge reveal at a point of its progress the way CSS Masking does, and reports how much of the
 * viewport the new state covers, measured from the edge it enters from, and how much the band between the two states
 * covers after that.
 *
 * The mask box is `size` long on the crossing (1 is the viewport), a percentage position puts that share of the box
 * on the same line as that share of the viewport, and a gradient starts, opaque, on the side opposite to where it
 * points. The browser interpolates the position between the two keyframes; the model does the same, linearly.
 * @param {Object[]} keyframes The two frames of the reveal's new layer
 * @param {Number}   progress  0 is the first frame, 1 the last
 * @returns {{band: Number, entersFrom: String, filled: Number}} Shares of the viewport
 */
function resolveEdgeReveal(keyframes, progress) {
    const [first, last]             = keyframes,
          [, towards, solid, clear] = first.maskImage.match(/^linear-gradient\(to (top|bottom|left|right), #000 ([\d.]+)%, transparent ([\d.]+)%\)$/),
          crossing                  = towards === 'top' || towards === 'bottom' ? 1 : 0,
          share                     = value => Number(value.split(' ')[crossing].replace('%', '')) / 100,
          size                      = share(first.maskSize),
          position                  = share(first.maskPosition) + (share(last.maskPosition) - share(first.maskPosition)) * progress,
          offset                    = (1 - size) * position,
          // `to top` and `to left` start at the bottom and at the right: the new state enters from there, and a
          // distance from that edge runs against the axis
          fromAxisEnd               = towards === 'top' || towards === 'left',
          start                     = fromAxisEnd ? 1 - offset - size : offset,
          clamp                     = value => Math.min(1, Math.max(0, value)),
          filled                    = clamp(start + size * solid / 100);

    return {
        band      : clamp(start + size * clear / 100) - filled,
        entersFrom: {bottom: 'top', left: 'right', right: 'left', top: 'bottom'}[towards],
        filled
    }
}

test.describe('Neo.main.DomUtils - view transition reveal', () => {

    test('converts viewport coordinates into box-relative percentages', () => {
        const {keyframes} = DomUtils.createRevealAnimation({x: 250, y: 100}, 1000, 400),
              from        = parseCircle(keyframes[0].clipPath),
              to          = parseCircle(keyframes[1].clipPath);

        // The origin is what this arm pins; the end radius is derived and has its own arm below.
        expect(from).toMatchObject({r: 0, x: 25, y: 25});
        expect(to)  .toMatchObject({x: 25, y: 25});
        expect(to.r).toBeGreaterThan(0)
    });

    test('never emits a pixel length — the unit the pseudo-element resolved differently', () => {
        const {keyframes} = DomUtils.createRevealAnimation({x: 928, y: 29}, 1062, 997);

        // The defect this guards: a browser resolved `px` inside the view transition pseudo-element
        // in device pixels while the box stayed in CSS pixels, so every length was divided by the
        // devicePixelRatio and the reveal started at half its coordinates. Percentages resolve
        // against the box itself, so asserting the ABSENCE of px is the regression contract — a
        // correct-looking pixel value would pass a coordinate check and still render halved.
        keyframes.forEach(frame => {
            expect(frame.clipPath).not.toMatch(/px/);
            expect(frame.clipPath).toMatch(/%/)
        })
    });

    test('the end radius lands exactly on the farthest corner, from any origin', () => {
        // This is what replaced a hardcoded 3000. Two properties have to hold together, and each
        // alone is satisfiable by a wrong answer: a radius that always COVERS is satisfied by any
        // large constant (the old 3000, which finished ~46% off-screen), and a radius that never
        // OVERSHOOTS is satisfied by zero. Asserting equality pins both at once.
        const width  = 1062,
              height = 997;

        // A corner origin (worst case, farthest corner is the full diagonal) and a centre origin
        // (best case, half the diagonal) — a fixed percentage cannot be exact for both.
        [{x: 0, y: 0}, {x: width / 2, y: height / 2}, {x: 928, y: 29}].forEach(origin => {
            const {keyframes} = DomUtils.createRevealAnimation(origin, width, height),
                  endRadius   = parseCircle(keyframes[1].clipPath).r / 100 * radiusReference(width, height),
                  farthest    = Math.max(
                      Math.hypot(origin.x,         origin.y),
                      Math.hypot(width - origin.x, origin.y),
                      Math.hypot(origin.x,         height - origin.y),
                      Math.hypot(width - origin.x, height - origin.y)
                  );

            expect(endRadius).toBeCloseTo(farthest, 6)
        })
    });

    test('a radius of its own ends the circle there, in windows of any size', () => {
        for (const [width, height] of [[1062, 997], [400, 300]]) {
            const {keyframes} = DomUtils.createRevealAnimation({radius: 1800, x: 10, y: 20}, width, height);

            expect(parseCircle(keyframes[1].clipPath).r / 100 * radiusReference(width, height)).toBeCloseTo(1800, 6)
        }
    });

    test('a zero coordinate is an origin, not a missing one', () => {
        // `if (data.clientX)` read a click on the viewport's left edge as "no coordinates" and fell
        // through to the cross-fade, so the reveal silently changed shape at x === 0.
        const animation = DomUtils.createRevealAnimation({x: 0, y: 240}, 1000, 800);

        expect(animation).not.toBe(null);
        expect(parseCircle(animation.keyframes[0].clipPath)).toEqual({r: 0, x: 0, y: 30})
    });

    test('a missing origin yields no animation, leaving the UA cross-fade', () => {
        expect(DomUtils.createRevealAnimation(undefined,            1000, 800)).toBe(null);
        expect(DomUtils.createRevealAnimation({},                   1000, 800)).toBe(null);
        expect(DomUtils.createRevealAnimation({x: 10},              1000, 800)).toBe(null);
        expect(DomUtils.createRevealAnimation({x: null, y: null},   1000, 800)).toBe(null)
    });

    test('a zero-sized viewport yields no animation rather than an Infinity percentage', () => {
        // A hidden or unrendered document reports 0 for every dimension. Dividing by it produces
        // `Infinity%`, which is not a parse error — it is an accepted keyframe that renders nothing,
        // so the failure would be indistinguishable from a working cross-fade.
        expect(DomUtils.createRevealAnimation({x: 10, y: 10}, 0,    800)).toBe(null);
        expect(DomUtils.createRevealAnimation({x: 10, y: 10}, 1000, 0  )).toBe(null)
    });

    test('duration and easing stay overridable, with the reveal defaults applied otherwise', () => {
        expect(DomUtils.createRevealAnimation({x: 1, y: 1}, 100, 100).options).toEqual({
            duration     : 500,
            easing       : 'ease-in',
            fill         : 'both',
            pseudoElement: '::view-transition-new(root)'
        });

        expect(DomUtils.createRevealAnimation({duration: 800, easing: 'linear', x: 1, y: 1}, 100, 100).options)
            .toMatchObject({duration: 800, easing: 'linear'})
    });

    test('both snapshot layers stay opaque and normally blended for the complete transition', () => {
        const animation = DomUtils.createRevealAnimation({x: 20, y: 30, duration: 0}, 100, 100);

        expect(animation.oldLayer).toBeDefined();
        expect(animation.oldLayer.options).toMatchObject({
            duration     : 0,
            fill         : 'both',
            pseudoElement: '::view-transition-old(root)'
        });

        for (const layer of [animation, animation.oldLayer]) {
            expect(layer.keyframes).toHaveLength(2);
            layer.keyframes.forEach(frame => expect(frame).toMatchObject({opacity: 1, mixBlendMode: 'normal'}))
        }
    });

    test('an explicit zero duration survives — it is the reduced-motion answer, not a missing value', () => {
        // `duration || 500` rewrote 0 to 500. The same defect as reading `x: 0` as "no coordinate",
        // one object over, and it needs its own arm because the 800 control above passes either way.
        expect(DomUtils.createRevealAnimation({duration: 0, x: 1, y: 1}, 100, 100).options.duration).toBe(0);
        expect(DomUtils.createRevealAnimation({duration: 800, x: 1, y: 1}, 100, 100).options.duration).toBe(800)
    });

    test('each edge masks the new state with its own gradient direction, stretch axis and first and last position', () => {
        expect(Object.keys(DomUtils.revealEdges).sort(), 'an edge without a row here has no contract').toEqual(['bottom', 'left', 'right', 'top']);

        for (const [edge, {direction, first, last}] of Object.entries(edgeRows)) {
            const {keyframes} = DomUtils.createRevealAnimation({edge}),
                  mask        = {
                      maskImage : `linear-gradient(${direction}, #000 43.478%, transparent 56.522%)`,
                      maskRepeat: 'no-repeat',
                      maskSize  : maskSizeOf(edge, 230)
                  };

            expect(keyframes, `${edge}: two frames`).toHaveLength(2);
            expect(keyframes[0], `${edge}: the first frame`).toMatchObject({...mask, maskPosition: first});
            expect(keyframes[1], `${edge}: the last frame`).toMatchObject({...mask, maskPosition: last})
        }
    });

    test('the new state enters from the named edge: none of it in the first frame, all of it in the last, a feather-long band between', () => {
        // The rows above pin the strings; this arm resolves them as CSS Masking does, so a table that is wrong in
        // the same way as its pin (a gradient that points the other way, a position that runs backwards) still fails.
        for (const edge of Object.keys(edgeRows)) {
            for (const feather of [0, 0.3, 0.5, 1]) {
                const {keyframes} = DomUtils.createRevealAnimation({edge, feather}),
                      label       = `${edge}, feather ${feather}`,
                      first       = resolveEdgeReveal(keyframes, 0),
                      middle      = resolveEdgeReveal(keyframes, 0.5),
                      last        = resolveEdgeReveal(keyframes, 1);

                expect(first.entersFrom, `${label}: the edge it enters from`).toBe(edge);
                expect(first.filled,     `${label}: the first frame shows none of the new state`).toBeCloseTo(0, 3);
                expect(first.band,       `${label}: the first frame shows no band`).toBeCloseTo(0, 3);
                expect(last.filled,      `${label}: the last frame shows all of the new state`).toBeCloseTo(1, 3);
                expect(last.band,        `${label}: the last frame shows no band`).toBeCloseTo(0, 3);

                // Half-way the band lies across the middle of the viewport and is as long as the feather
                expect(middle.filled, `${label}: the new state half-way`).toBeCloseTo((1 - feather) / 2, 3);
                expect(middle.band,   `${label}: the band half-way`).toBeCloseTo(feather, 3)
            }
        }
    });

    test('the feather is the band between the two stops as a share of the viewport: 0.3 by default, never below 0', () => {
        // [feather, opaque stop, clear stop, the mask box as a percentage of the viewport on the crossing]
        for (const [feather, opaque, clear, length] of [
            [undefined, '43.478', '56.522', 230],
            [0,         '50',     '50',     200],
            [0.5,       '40',     '60',     250],
            [-0.4,      '50',     '50',     200]
        ]) {
            for (const [edge, {direction}] of Object.entries(edgeRows)) {
                const label = `${edge}, feather ${feather}`;

                DomUtils.createRevealAnimation({edge, feather}).keyframes.forEach(frame => {
                    expect(frame.maskImage, label).toBe(`linear-gradient(${direction}, #000 ${opaque}%, transparent ${clear}%)`);
                    expect(frame.maskSize,  label).toBe(maskSizeOf(edge, length))
                })
            }
        }

        // Not a band that runs backwards: a negative feather is the same reveal as none
        expect(DomUtils.createRevealAnimation({edge: 'bottom', feather: -3})).toEqual(DomUtils.createRevealAnimation({edge: 'bottom', feather: 0}))
    });

    test('an edge reveal has its own duration and easing defaults, both overridable, and an explicit zero duration survives', () => {
        expect(DomUtils.createRevealAnimation({edge: 'bottom'}).options).toEqual({
            duration     : 1200,
            easing       : 'ease-in-out',
            fill         : 'both',
            pseudoElement: '::view-transition-new(root)'
        });

        const custom = DomUtils.createRevealAnimation({duration: 800, easing: 'linear', edge: 'top'});

        expect(custom.options).toMatchObject({duration: 800, easing: 'linear'});

        // The old snapshot keeps the time of the new one, or it would fall back to the browser's own fade
        expect(custom.oldLayer.options).toEqual({
            duration     : 800,
            easing       : 'linear',
            fill         : 'both',
            pseudoElement: '::view-transition-old(root)'
        });

        // The reduced-motion answer, for an edge as for a point
        const instant = DomUtils.createRevealAnimation({duration: 0, edge: 'left'});

        expect(instant.options.duration).toBe(0);
        expect(instant.oldLayer.options.duration).toBe(0);
        expect(DomUtils.createRevealAnimation({duration: 800, edge: 'left'}).options.duration).toBe(800)
    });

    test('an edge reveal owns both snapshot layers: opaque, normally blended, the old one unmasked, in the payload shape of the circle', () => {
        const circle = DomUtils.createRevealAnimation({x: 20, y: 30}, 100, 100);

        for (const edge of Object.keys(edgeRows)) {
            const animation = DomUtils.createRevealAnimation({edge});

            expect(Object.keys(animation).sort(), `${edge}: the circle's payload shape`).toEqual(Object.keys(circle).sort());
            expect(Object.keys(animation.oldLayer).sort(), `${edge}: the circle's old layer shape`).toEqual(Object.keys(circle.oldLayer).sort());
            expect(animation.oldLayer.options.pseudoElement, edge).toBe('::view-transition-old(root)');

            for (const layer of [animation, animation.oldLayer]) {
                expect(layer.keyframes, `${edge}: two frames`).toHaveLength(2);
                layer.keyframes.forEach(frame => expect(frame, edge).toMatchObject({opacity: 1, mixBlendMode: 'normal'}))
            }

            // The old state is the ground the band crosses: a mask on it would show the page behind through
            animation.oldLayer.keyframes.forEach(frame => expect(frame, `${edge}: the old layer carries no mask`).not.toHaveProperty('maskImage'))
        }
    });

    test('an unknown edge yields no animation, and an edge wins over an origin', () => {
        expect(DomUtils.createRevealAnimation({edge: 'diagonal'})).toBe(null);
        expect(DomUtils.createRevealAnimation({edge: 'Bottom'})).toBe(null);

        // The edge decides, even when it is the unknown one: the origin is not a fallback
        expect(DomUtils.createRevealAnimation({edge: 'diagonal', x: 10, y: 10}, 1000, 800)).toBe(null);

        const animation = DomUtils.createRevealAnimation({edge: 'bottom', x: 250, y: 100}, 1000, 400);

        expect(animation).toEqual(DomUtils.createRevealAnimation({edge: 'bottom'}));
        animation.keyframes.forEach(frame => {
            expect(frame).not.toHaveProperty('clipPath');
            expect(frame).toHaveProperty('maskImage')
        })
    });

    test('an edge reveal never emits a pixel length, on either layer', () => {
        // The same regression contract as for the circle: only a percentage resolves against the pseudo-element's box
        for (const edge of Object.keys(edgeRows)) {
            for (const feather of [undefined, 0, 0.5]) {
                const animation = DomUtils.createRevealAnimation({edge, feather});

                expect(JSON.stringify([animation.keyframes, animation.oldLayer.keyframes]), `${edge}, feather ${feather}`).not.toMatch(/px/);

                animation.keyframes.forEach(frame => {
                    expect(frame.maskSize,     `${edge}: size`).toMatch(/%/);
                    expect(frame.maskPosition, `${edge}: position`).toMatch(/%/)
                })
            }
        }
    });
});

test.describe('test harness - Neo.main namespace defaults', () => {

    test('a pre-occupied addon leaf fills the gaps rather than vetoing every sibling', () => {
        // This file installed `Neo.main.addon.ImportedSibling` before setup() ran, standing in for
        // any import that registers one addon. Guarding the container instead of the leaves would
        // make setup() skip the rest — the harness bug this spec's own import first exposed, moved
        // one level deeper where it is harder to see.
        expect(Neo.main.addon.ImportedSibling.marker).toBe('installed before setup()');

        expect(Neo.main.addon.DragDrop).toBeDefined();
        expect(typeof Neo.main.addon.Navigator.subscribe).toBe('function');
        expect(typeof Neo.main.addon.ResizeObserver.register).toBe('function');
        expect(typeof Neo.main.addon.Stylesheet.insertCssRules).toBe('function');
        expect(typeof Neo.main.DomAccess.getBoundingClientRect).toBe('function');
        expect(typeof Neo.main.DomEvents.addDomListener).toBe('function');
        expect(typeof Neo.main.DomEvents.registerDisabledInputChars).toBe('function');
        expect(typeof Neo.main.DomEvents.registerPreventDefaultKeys).toBe('function');
        expect(typeof Neo.main.DomEvents.registerPreventDefaultTargets).toBe('function');
        expect(typeof Neo.main.DomEvents.unregisterDisabledInputChars).toBe('function');
        expect(typeof Neo.main.DomEvents.unregisterPreventDefaultKeys).toBe('function')
    });
});
