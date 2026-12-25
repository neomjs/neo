/**
 * @file test/playwright/unit/examples/worker/northStar/SkyRenderer.spec.mjs
 * @summary Holds the renderer of the north star example to its rules: it follows the named year without passing it, rests when it is
 * there, jumps for those who want no motion, gilds only where the pole has been, and draws one arc for each star.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'NorthStarSkyRendererTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Sky            from '../../../../../../examples/worker/northStar/Sky.mjs';
import SkyRenderer    from '../../../../../../examples/worker/northStar/canvas/SkyRenderer.mjs';

const
    from  = -12043,
    to    = 13596,
    stars = [
        {bv: 1.4, dec: 74.1556, id: 5563, mag: 2.08, name: 'Kochab',  pmDec: .012, pmRa: -.032, ra: 222.6763},
        {bv:  .6, dec: 89.2642, id:  424, mag: 2.02, name: 'Polaris', pmDec: -.015, pmRa: .038, ra: 37.9529},
        Sky.vega
    ];

/**
 * @summary A 2D context that notes which arcs were drawn.
 * @returns {{arcs: Array[], context: Object}}
 */
function createContext() {
    const arcs = [],
        noop   = () => {},
        canvas = {height: 900, width: 1440};

    return {arcs, context: {
        arc                 : (...args) => arcs.push(args),
        beginPath           : noop,
        canvas,
        closePath           : noop,
        createRadialGradient: () => ({addColorStop: noop}),
        fill                : noop,
        fillRect            : noop,
        lineTo              : noop,
        moveTo              : noop,
        setTransform        : noop,
        stroke              : noop,
        translate           : noop
    }}
}

test.describe('Neo.examples.worker.northStar.canvas.SkyRenderer', () => {
    let arcs, time;

    /**
     * @summary Grants the frames the renderer asks for, 60 a second.
     * @param {Number} [most=600]
     * @returns {Number[]} The year of each frame
     */
    function run(most=600) {
        const years = [];

        while (SkyRenderer.clock.animationId !== null && years.length < most) {
            SkyRenderer.clock.cancel();
            SkyRenderer.onFrame(time += 1000 / 60);
            years.push(SkyRenderer.shown.year)
        }

        return years
    }

    test.beforeEach(() => {
        const {arcs: drawn, context} = createContext();

        arcs = drawn;
        time = 0;

        SkyRenderer.set({canvas: context.canvas, canvasId: 'sky', context, windowId: 'one'});
        SkyRenderer.updateSize({height: 900, width: 1440});
        SkyRenderer.setStars({ages: [{id: 424, value: 2102}, {id: 7001, value: to}], figures: [[5563, 424]], from, stars, to})
    });

    test.afterEach(() => {
        SkyRenderer.clearGraph();
        SkyRenderer.clock.cancel()
    });

    test('opens on the named year, with the shutter closed', () => {
        SkyRenderer.setSky({exposure: 4, year: 2026});
        SkyRenderer.clock.cancel();
        SkyRenderer.onFrame(0);

        expect(SkyRenderer.shown.year).toBe(2026);
        expect(SkyRenderer.shown.exposure).toBeGreaterThan(0);
        expect(SkyRenderer.shown.exposure).toBeLessThan(.1)
    });

    test('follows to another year without passing it, and rests there', () => {
        SkyRenderer.setSky({exposure: 0, year: 2026});
        run();
        SkyRenderer.setSky({exposure: 0, year: -9000});

        const years = run(),
            steps   = years.map((year, index) => Math.abs(year - (index ? years[index - 1] : 2026)));

        expect(years.at(-1)).toBe(-9000);
        expect(Math.min(...years)).toBe(-9000);
        expect(years.length).toBeGreaterThan(60);
        expect(years.length).toBeLessThan(180);

        // It sets off gently and never goes faster than it may
        expect(Math.max(...steps)).toBeLessThan(SkyRenderer.pace.year.most / 60 * 1.01);
        expect(steps[0]).toBeLessThan(Math.max(...steps) / 4);

        expect(run()).toEqual([])
    });

    test('does not pass a year that is named while it is on its way', () => {
        SkyRenderer.setSky({exposure: 0, year: 2026});
        run();
        SkyRenderer.setSky({exposure: 0, year: -9000});
        run(30);

        const close = SkyRenderer.shown.year - 100;

        SkyRenderer.setSky({exposure: 0, year: close});
        expect(Math.min(...run())).toBe(close)
    });

    test('is there at once for those who want no motion', () => {
        SkyRenderer.setSky({exposure: 4, still: true, year: 2026});
        expect(run()).toEqual([2026]);
        SkyRenderer.setSky({exposure: 4, still: true, year: 7539});
        expect(run()).toEqual([7539]);
        expect(SkyRenderer.shown.exposure).toBe(4);
        expect(SkyRenderer.mended).toEqual({from: 2026, to: 7539})
    });

    test('draws the way in gold as far as the pole has gone, and no further', () => {
        SkyRenderer.setSky({exposure: 0, year: 2026});
        run();
        expect(SkyRenderer.mended).toEqual({from: 2026, to: 2026});

        SkyRenderer.setSky({exposure: 0, year: 5000});
        run(20);
        expect(SkyRenderer.mended.from).toBe(2026);
        expect(SkyRenderer.mended.to).toBe(SkyRenderer.shown.year);
        expect(SkyRenderer.mended.to).toBeLessThan(5000);

        const {traceLine} = SkyRenderer,
            {gold}        = SkyRenderer.getColors();
        let last;

        SkyRenderer.traceLine = line => {line.color === gold && (last = line.points)};
        run();
        SkyRenderer.traceLine = traceLine;

        expect(last.at(0)).toEqual(Sky.project(Sky.poleAt(2026)));
        expect(last.at(-1)).toEqual(Sky.project(Sky.poleAt(5000)));

        // In between it goes on without a leap, a few pixels from point to point
        expect(last.length).toBeGreaterThan(70);
        last.slice(1).forEach((point, index) => expect(Math.hypot(point.x - last[index].x, point.y - last[index].y)).toBeLessThan(.005));

        SkyRenderer.setSky({exposure: 0, year: -500});
        run();
        expect(SkyRenderer.mended).toEqual({from: -500, to: 5000})
    });

    test('ties each star to where the pole is closest to it', () => {
        const {traceLine} = SkyRenderer,
            ties          = [];

        SkyRenderer.traceLine = ({points, wide}) => {wide === 1 && ties.push(points)};
        SkyRenderer.setSky({exposure: 0, still: true, year: 2102});
        run();
        SkyRenderer.traceLine = traceLine;

        expect(ties.map(([, pole]) => pole)).toEqual([2102, to].map(year => Sky.project(Sky.poleAt(year))));

        const [star, pole] = ties[0];

        // Polaris, 0.46° away
        expect(Math.hypot(star.x - pole.x, star.y - pole.y) * 180 / Math.PI).toBeCloseTo(.48, 1)
    });

    test('draws each star as one arc, as long as the shutter was open', () => {
        SkyRenderer.setSky({exposure: 6, still: true, year: 2026});
        run();

        const {scale} = Sky.frameOf({height: 900, width: 1440}),
            trails    = arcs.filter(([, , , begin, end]) => end - begin < 6);

        expect(trails).toHaveLength(stars.length);

        // Polaris is so close to the pole that the picture hardly bends its circle: six hours are a quarter of it
        const polaris = trails.find(([, , radius]) => radius < scale * .02);

        expect(polaris[4] - polaris[3]).toBeCloseTo(Math.PI / 2, 1)
    });

    test('draws points while the shutter is closed, and later only those of the north stars', () => {
        // Which stars have a full circle around their place. Polaris and Vega have their time, and so a point that stays
        const {scale} = Sky.frameOf({height: 900, width: 1440}),
            points    = exposure => {
                arcs.length = 0;
                SkyRenderer.setSky({exposure, still: true, year: 2026});
                run();

                return stars.map((star, index) => {
                    const place = Sky.project(SkyRenderer.sky.places.subarray(index * 3, index * 3 + 3));

                    return arcs.some(([x, y, , begin, end]) =>
                        end - begin === 2 * Math.PI && Math.hypot(x - place.x * scale, y - place.y * scale) < .01)
                })
            };

        expect(points(0)).toEqual([true, true, true]);
        expect(points(4)).toEqual([false, true, true])
    });

    test('shows the faint ones by night alone', () => {
        const trails = theme => {
            SkyRenderer.theme = theme;
            SkyRenderer.setSky({exposure: 4, still: true, year: 2026});
            run();
            arcs.length = 0;
            SkyRenderer.draw();

            return arcs.filter(([, , , begin, end]) => end - begin < 6).length
        };

        SkyRenderer.setStars({ages: [], figures: [], from, stars: [...stars, {...stars[0], id: 1, mag: 5}], to});
        expect([trails('dark'), trails('light'), trails('dark')]).toEqual([4, 3, 4])
    });

    test('shows the star that is north in green, and no other', () => {
        const green = year => {
            const {context} = SkyRenderer, found = [], {fill} = context;

            context.fill = () => {context.fillStyle === SkyRenderer.getColors().leaf && found.push(arcs.at(-1))};
            SkyRenderer.setSky({exposure: 0, still: true, year});
            run();
            context.fill = fill;

            return found.length
        };

        expect(green(2026)).toBe(1);

        // It doesn't have to be one of those that have their time
        SkyRenderer.setStars({ages: [], figures: [], from, stars, to});
        expect(green(2026)).toBe(1);

        // Polaris is the closest, and not close enough
        expect(green(900)).toBe(0);
        expect(SkyRenderer.sky.north).toMatchObject({isNorth: false, star: {name: 'Polaris'}})
    });

    test('says when the picture is there, and when it never will be', async () => {
        const answers = [],
            wait      = () => SkyRenderer.whenDrawn().then(isDrawn => answers.push(isDrawn));

        SkyRenderer.setSky({exposure: 4, year: 2026});
        wait();
        run(10);
        await Promise.resolve();
        expect(answers).toEqual([]);

        run();
        await Promise.resolve();
        expect(answers).toEqual([true]);

        SkyRenderer.setSky({exposure: 4, year: 9000});
        wait();
        run(10);
        SkyRenderer.clearGraph();
        await Promise.resolve();
        expect(answers).toEqual([true, false])
    });

    test('does not let go of its canvas for the sake of another', () => {
        SkyRenderer.setSky({exposure: 0, year: 2026});
        run();
        SkyRenderer.clearGraph({canvasId: 'other'});
        expect(SkyRenderer.shown.year).toBe(2026);
        SkyRenderer.clearGraph({canvasId: 'sky', windowId: 'two'});
        expect(SkyRenderer.shown.year).toBe(2026);
        SkyRenderer.clearGraph({canvasId: 'sky', windowId: 'one'});
        expect(SkyRenderer.shown).toBeNull();
        expect(SkyRenderer.mended).toBeNull()
    })
});
