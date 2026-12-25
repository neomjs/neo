/**
 * @file test/playwright/unit/examples/worker/northStar/Viewport.spec.mjs
 * @summary Holds the page of the north star example to its one rule, that `year` lives once: what the page says follows from it, and
 * the names, the clock, a drag and a tap all end in it.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'NorthStarViewportTest'}});

import {expect, test}        from '@playwright/test';
import fs                    from 'node:fs';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import Sky                   from '../../../../../../examples/worker/northStar/Sky.mjs';
import SkyCanvas             from '../../../../../../examples/worker/northStar/SkyCanvas.mjs';
import StarNames             from '../../../../../../examples/worker/northStar/StarNames.mjs';
import Stars                 from '../../../../../../examples/worker/northStar/Stars.mjs';
import ViewportController    from '../../../../../../examples/worker/northStar/ViewportController.mjs';
import ViewportStateProvider from '../../../../../../examples/worker/northStar/ViewportStateProvider.mjs';

const {stars} = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/stars.json', import.meta.url), 'utf8'));

test.describe('Neo.examples.worker.northStar', () => {
    let provider;

    /**
     * @summary A page whose catalogue has arrived.
     * @param {Number} year
     */
    function open(year) {
        provider = Neo.create(ViewportStateProvider, {stores: {stars: {autoLoad: false, module: Stars}}});
        provider.getStore('stars').set({data: stars, isLoaded: true});
        provider.onStarsLoad();
        provider.setData('year', year)
    }

    /**
     * @param {String} name
     * @returns {String} What the page says under that name
     */
    const says = name => provider.getData(name);

    test.afterEach(() => {
        provider?.destroy();
        provider = null
    });

    test('counts years as people do', () => {
        expect([1, 0, -1, -2796, 2026, 13596.4, -12043].map(year => ViewportStateProvider.formatYear(year)))
            .toEqual(['AD 1', '1 BC', '2 BC', '2797 BC', 'AD 2026', 'AD 13,596', '12,044 BC'])
    });

    test('says who is north, how far from the pole, and what is known of the time', () => {
        open(2026);
        expect([says('yearText'), says('northText'), says('distanceText')]).toEqual(['AD 2026', 'Polaris is north', '0.6° from the pole']);

        provider.setData('year', -319);
        expect(says('northText')).toBe('No star is north');
        expect(says('distanceText')).toMatch(/^Kochab is closest, 7\.\d° away$/);
        expect(says('noteText')).toContain('Pytheas');

        provider.setData('year', says('from'));
        expect([says('northText'), says('noteText')]).toEqual(['Vega is north', 'Nobody writes it down.']);

        provider.setData('year', says('to'));
        expect([says('northText'), says('noteText')]).toEqual(['Vega is north', 'Vega is north again, some 25,600 years later.']);

        provider.setData('year', 700);
        expect(says('noteText')).toBe('')
    });

    test('says nothing about the sky before it knows the stars', () => {
        provider = Neo.create(ViewportStateProvider, {stores: {stars: {autoLoad: false, module: Stars}}});
        expect(says('yearText')).toBe(`AD ${new Date().getFullYear()}`);

        provider.setData('year', 5000);
        expect([says('yearText'), says('northText'), says('distanceText')]).toEqual(['AD 5000', '', '']);
        expect(provider.describe(5000)).toBe('AD 5000')
    });

    test('tells those who hear the slider what the others see', () => {
        open(2026);
        expect(provider.describe(-2796)).toBe('2797 BC, Thuban is north');
        expect(provider.describe(-319)).toBe('320 BC, no star is north')
    });

    test('begins and ends with Vega, and has a name at the star of every age', () => {
        open(2026);

        const ages = says('ages');

        expect([ages.at(0).name, ages.at(-1).name]).toEqual(['Vega', 'Vega']);
        expect([ages.at(0).value, ages.at(-1).value]).toEqual([says('from'), says('to')]);

        expect([says('fromText'), says('toText')]).toEqual(['Vega · 12,044 BC', 'Vega · AD 13,596']);

        ages.forEach(({id, name, value, x, y}) =>
            expect({x, y}, name).toEqual(Sky.project(Sky.placeOf(stars.find(row => row.id === id), value))))
    });

    test('puts each name on the side of its star where the pole does not come by', () => {
        open(2026);

        says('ages').forEach(age => {
            const {style} = StarNames.prototype.createName([age]),
                pole      = Sky.project(Sky.poleAt(age.value)),
                toPole    = [pole.x - age.x, pole.y - age.y],
                toName    = [style['--away-x'], style['--away-y']].map(away => away * style['--side']);

            expect(toName[0] * toPole[0] + toName[1] * toPole[1], age.name).toBeLessThan(0)
        })
    });

    test('walks on its own up to the last year, and stops there', () => {
        open(13540);
        provider.setData('playing', true);
        expect(provider.clock.animationId).not.toBeNull();
        provider.clock.cancel();

        provider.onFrame(0);
        provider.onFrame(50);
        expect(says('year')).toBeCloseTo(13540 + provider.pace / 20, 6);

        provider.onFrame(150);
        expect(says('year')).toBe(says('to'));
        expect(says('playing')).toBe(false);
        expect(provider.clock.animationId).toBeNull()
    });

    test('goes on from where it was when the page was hidden for a while', () => {
        open(2026);
        provider.setData('playing', true);
        provider.onFrame(0);
        provider.onFrame(30000);

        expect(says('year')).toBeLessThan(2026 + provider.pace / 5);
        expect(says('playing')).toBe(true)
    });

    test('ends as soon as somebody else sets the year', () => {
        open(2026);
        provider.setData('playing', true);
        provider.onFrame(0);
        provider.onFrame(50);
        expect(says('playing')).toBe(true);

        provider.setData('year', 3000);
        expect(says('playing')).toBe(false);
        expect(provider.clock.animationId).toBeNull()
    });

    test.describe('ViewportController', () => {
        let controller;

        test.beforeEach(() => {
            open(2026);
            controller = Neo.create(ViewportController, {component: {down: () => null, getStateProvider: () => provider, isConstructed: true}})
        });

        test.afterEach(() => {
            controller.destroy()
        });

        test('a name calls the pole to the closer of its times, and Vega from there to her other one', () => {
            const years = [says('from'), says('to')];

            provider.setData('playing', true);
            controller.onNameClick({component: {years}});
            expect(says('playing')).toBe(false);
            expect(says('year')).toBe(says('to'));

            controller.onNameClick({component: {years}});
            expect(says('year')).toBe(says('from'));

            controller.onNameClick({component: {years: [says('from')]}});
            expect(says('year')).toBe(says('from'))
        });

        test('the walk starts over once it has come to its end', () => {
            provider.setData('year', says('to'));
            controller.onPlayClick();
            expect([says('year'), says('playing')]).toEqual([says('from'), true]);

            controller.onPlayClick();
            expect(says('playing')).toBe(false);

            controller.onTodayClick();
            expect(says('year')).toBe(new Date().getFullYear())
        })
    });

    test.describe('SkyCanvas', () => {
        const size = {height: 900, width: 1440};
        let canvas;

        /**
         * @param {Number} angle  Around the middle of the picture
         * @param {String} [phase]
         * @returns {Object} A pointer 200 px away from the middle
         */
        const at = (angle, phase) => {
            const {x, y} = Sky.frameOf(size);

            return {phase, x: x + 200 * Math.cos(angle), y: y + 200 * Math.sin(angle)}
        };

        test.beforeEach(() => {
            canvas       = Neo.create(SkyCanvas, {from: -12043, rendererClassName: null, rendererImportPath: null, to: 13596, year: 2026});
            canvas.frame = Sky.frameOf(size)
        });

        test.afterEach(() => {
            canvas.destroy()
        });

        test('turns the pole by the angle the hand goes around the middle, wherever it took hold', () => {
            const angleOf = year => Math.atan2(Sky.poleAt(year)[1], Sky.poleAt(year)[0]),
                before    = angleOf(2026);

            canvas.onPan(at(-3, 'start'));
            expect(canvas.year).toBe(2026);

            // Against the clock is ahead in time, also across the seam of atan2
            canvas.onPan(at(-3.1, 'move'));
            canvas.onPan(at(-3.3, 'move'));
            expect(canvas.year).toBeGreaterThan(2026);
            expect(angleOf(canvas.year)).toBeCloseTo(before - .3, 6);

            canvas.onPan(at(-3, 'move'));
            expect(canvas.year).toBeCloseTo(2026, 3)
        });

        test('stops at the last year when the hand turns on', () => {
            canvas.year = 13000;
            canvas.onPan(at(0, 'start'));
            [-.4, -.8, -1.2].forEach(angle => canvas.onPan(at(angle, 'move')));
            expect(canvas.year).toBe(13596)
        });

        test('a tap calls the pole to its side, always within the years of the picture', () => {
            for (let angle = 0; angle < 6.28; angle += .02) {
                canvas.onTap(at(angle));
                expect(canvas.year >= -12043 && canvas.year <= 13596, `${angle}: ${canvas.year}`).toBe(true)
            }

            // Nine o'clock lies in the past, from wherever one comes
            canvas.year = 13000;
            canvas.onTap(at(Math.PI));
            expect(canvas.year).toBeLessThan(-5000);
            expect(canvas.year).toBeGreaterThan(-7000);

            // In the middle there's no side
            const {year} = canvas, {x, y} = Sky.frameOf(size);

            canvas.onTap({x, y});
            expect(canvas.year).toBe(year)
        })
    })
});
