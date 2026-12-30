/**
 * @file test/playwright/unit/examples/worker/solarSystem/Desk.spec.mjs
 * @summary Holds the solar-system page to its shared state and multi-window desk rules: the slider and keyboard
 * move the day by a day, a month and a year; a background tab pauses the run and continues from the shown day; the
 * renderer draws only on state changes and a body crossing a border lands in both windows.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'SolarSystemDeskTest'}});

import {expect, test}        from '@playwright/test';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import Bodies                from '../../../../../../examples/worker/solarSystem/Bodies.mjs';
import DeskCoordinator       from '../../../../../../examples/worker/solarSystem/DeskCoordinator.mjs';
import DeskRenderer          from '../../../../../../examples/worker/solarSystem/canvas/DeskRenderer.mjs';
import Orbit                 from '../../../../../../examples/worker/solarSystem/Orbit.mjs';
import SolarCanvas           from '../../../../../../examples/worker/solarSystem/SolarCanvas.mjs';
import SolarGeometry         from '../../../../../../examples/worker/solarSystem/SolarGeometry.mjs';
import Viewport              from '../../../../../../examples/worker/solarSystem/Viewport.mjs';
import ViewportController    from '../../../../../../examples/worker/solarSystem/ViewportController.mjs';
import ViewportStateProvider from '../../../../../../examples/worker/solarSystem/ViewportStateProvider.mjs';
import WindowManager         from '../../../../../../src/manager/Window.mjs';
import StateProvider         from '../../../../../../src/state/Provider.mjs';

/**
 * @summary A 2D context that records every drawing call, for judging the renderer without a browser.
 * @param {Number} width
 * @param {Number} height
 * @returns {Object}
 */
function createContext(width=600, height=400) {
    const calls = [], canvas = {width, height, getContext: () => context},
        noop    = name => (...args) => calls.push([name, ...args]),
        context = {
            arc         : noop('arc'),
            beginPath   : noop('beginPath'),
            fill        : noop('fill'),
            fillRect    : noop('fillRect'),
            fillText    : noop('fillText'),
            lineTo      : noop('lineTo'),
            moveTo      : noop('moveTo'),
            restore     : noop('restore'),
            save        : noop('save'),
            setTransform: noop('setTransform'),
            stroke      : noop('stroke'),
            translate   : noop('translate'),
            canvas
        };

    return {calls, canvas, context}
}

test.describe('Neo.examples.worker.solarSystem shared state and desk', () => {
    let provider;

    /**
     * @summary A provider whose eight planets have arrived.
     * @param {Number} day Julian Day
     */
    function open(day = 2459204.5) {
        provider = Neo.create(ViewportStateProvider, {stores: {bodies: {module: Bodies}}});
        provider.setData('day', day)
    }

    test.afterEach(() => {
        if (provider) {
            provider.desk = null;
            provider.destroy()
        }
        provider = null;

        for (let windowId of [...DeskCoordinator.windows.keys()]) {
            DeskCoordinator.onWindowDisconnect({windowId})
        }
        DeskCoordinator.provider = null;
        DeskCoordinator.ownerWindowId = null
    });

    test('carries the eight planets of JPL\'s Table 1 with their elements and rates', () => {
        open();

        const bodies = provider.getData('bodies');

        expect(bodies).toHaveLength(8);
        expect(bodies.map(body => body.id)).toEqual(['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']);
        expect(bodies[0]).toMatchObject({a: 0.38709927, e: 0.20563593, L: 252.25032350, name: 'Mercury'});
        expect(provider.getData('from')).toBe(Orbit.range.from);
        expect(provider.getData('to')).toBe(Orbit.range.to)
    });

    test('moves the day by a day, a month and a year with the keys, and clamps at the JPL interval', () => {
        open(2459204.5);
        const controller = Neo.create(ViewportController, {component: {getStateProvider: () => provider, getTheme: () => 'neo-theme-neo-dark', isConstructed: true, on: () => {}, windowId: 'w1'}});

        try {
            controller.onViewportKeyDown({key: 'ArrowRight', shiftKey: false});
            expect(provider.getData('dayText')).toBe('22 December 2020');

            controller.onViewportKeyDown({key: 'ArrowLeft', shiftKey: false});
            expect(provider.getData('dayText')).toBe('21 December 2020');

            controller.onViewportKeyDown({key: 'PageUp', shiftKey: false});
            expect(provider.getData('dayText')).toBe('21 January 2021');

            controller.onViewportKeyDown({key: 'PageDown', shiftKey: false});
            expect(provider.getData('dayText')).toBe('21 December 2020');

            controller.onViewportKeyDown({key: 'ArrowRight', shiftKey: true});
            expect(provider.getData('dayText')).toBe('21 December 2021');

            controller.onViewportKeyDown({key: 'ArrowLeft', shiftKey: true});
            expect(provider.getData('dayText')).toBe('21 December 2020');

            // Shift and an arrow stamp the same calendar day, not 365 days across a leap year.
            provider.setData('day', Orbit.julianDay(new Date(Date.UTC(2019, 2, 1, 12))));
            controller.onViewportKeyDown({key: 'ArrowRight', shiftKey: true});
            expect(provider.getData('dayText')).toBe('1 March 2020');
            controller.onViewportKeyDown({key: 'ArrowLeft', shiftKey: true});
            expect(provider.getData('dayText')).toBe('1 March 2019');

            expect(controller.onViewportKeyDown({key: 'Enter', shiftKey: false})).toBe(false);

            provider.setData('day', Orbit.range.to);
            controller.onViewportKeyDown({key: 'ArrowRight', shiftKey: false});
            expect(provider.getData('day')).toBe(Orbit.range.to);

            provider.setData('day', Orbit.range.from);
            controller.onViewportKeyDown({key: 'ArrowLeft', shiftKey: false});
            expect(provider.getData('day')).toBe(Orbit.range.from)
        } finally {
            controller.destroy()
        }
    });

    test('the page key handler moves the day while a slider or form field owns its keys', () => {
        open(2459204.5);
        let handled = 0,
            fake    = {
                handleKeyDown(data) {
                    handled++;
                    provider.stepDays(data.key === 'ArrowRight' ? 1 : -1);
                    return true
                },
                onDocumentKeyDown: Viewport.prototype.onDocumentKeyDown
            };

        fake.onDocumentKeyDown({key: 'ArrowRight', path: [{tagName: 'body'}]});
        expect(handled).toBe(1);
        expect(provider.getData('dayText')).toBe('22 December 2020');

        fake.onDocumentKeyDown({key: 'ArrowRight', path: [{role: 'slider'}, {tagName: 'body'}]});
        expect(handled).toBe(1);
        expect(provider.getData('dayText')).toBe('22 December 2020');

        fake.onDocumentKeyDown({key: 'ArrowLeft', path: [{tagName: 'input'}]});
        expect(handled).toBe(1)
    });

    test('a popup controller edits the shared root provider through its child provider', () => {
        open(2459204.5);
        const child    = Neo.create(StateProvider, {parent: provider}),
            controller = Neo.create(ViewportController, {component: {getStateProvider: () => child, getTheme: () => 'neo-theme-neo-dark', isConstructed: true, on: () => {}, windowId: 'w2'}});

        try {
            controller.onViewportKeyDown({key: 'ArrowRight', shiftKey: false});
            expect(provider.getData('dayText')).toBe('22 December 2020');

            controller.onPlayClick();
            expect(provider.getData('playing')).toBe(true);

            provider.setData({day: 2459204.5, playing: false});
            controller.onTodayClick();
            expect(provider.getData('dayText')).toBe(Orbit.formatJulianDay(Orbit.julianDay(new Date())))
        } finally {
            controller.destroy();
            child.destroy();
            provider.setData('playing', false)
        }
    });

    test('a hidden window leaves the run on until every window is hidden', () => {
        open(2459204.5);
        provider.setData('playing', true);
        provider.clock.cancel();

        provider.setVisibility({hidden: false, windowId: 'w2'});
        provider.setVisibility({hidden: true,  windowId: 'w1'});

        expect(provider.isAllHidden()).toBe(false);
        expect(provider.clock.animationId).not.toBeNull();
        provider.clock.cancel();

        provider.setVisibility({hidden: true, windowId: 'w2'});
        expect(provider.isAllHidden()).toBe(true);
        expect(provider.clock.animationId).toBeNull();

        provider.setVisibility({hidden: false, windowId: 'w1'});
        expect(provider.clock.animationId).not.toBeNull();
        provider.clock.cancel()
    });

    test('the canvas forwards clicks only, so a page key reaches the day once', () => {
        const eventNames = SolarCanvas.config.domListeners.flatMap(listener => Object.keys(listener));

        expect(eventNames).toEqual(['click'])
    });

    test('a hidden tab runs no frames and continues from the day that was shown when it returns', () => {
        open(2459204.5);
        provider.setData('playing', true);

        expect(provider.clock.animationId).not.toBeNull();
        provider.clock.cancel();

        provider.onFrame(0);
        provider.onFrame(50);
        expect(provider.getData('day')).toBeCloseTo(2459204.5 + provider.daysPerSecond / 20, 6);

        // Hidden: no frame is requested, and the shown day stays put.
        provider.setVisibility({hidden: true, windowId: 'w1'});
        expect(provider.clock.animationId).toBeNull();

        const shown = provider.getData('day');

        provider.onFrame(30000);
        expect(provider.getData('day')).toBe(shown);
        expect(provider.clock.animationId).toBeNull();

        // Visible again: it resumes from the shown day, not from the elapsed wait.
        provider.setVisibility({hidden: false, windowId: 'w1'});
        expect(provider.clock.animationId).not.toBeNull();
        provider.clock.cancel();

        provider.onFrame(60000);
        expect(provider.getData('day')).toBeCloseTo(shown, 6)
    });

    test('standing still draws nothing; the renderer draws only on state changes', () => {
        const {calls, canvas, context} = createContext(600, 400);
        const surface                  = {bodies: [], canvas, canvasId: 'c1', ctx: context, dpr: 1, drawn: false, gen: 1, waiters: [], windowId: 'w1'};

        DeskRenderer.surfaces.set('c1', surface);

        try {
            const state = {
                bodies      : Orbit.bodies,
                day         : 2459204.5,
                scaleMode   : 'visible',
                sun         : {x: 300, y: 200},
                visibleScale: 40,
                views       : [{canvasId: 'c1', viewRect: {height: 400, width: 600, x: 0, y: 0}, windowId: 'w1'}]
            };

            DeskRenderer.setDeskState(state);
            const draws = DeskRenderer.draws;

            expect(draws).toBe(1);
            expect(calls.some(([name]) => name === 'arc')).toBe(true);

            // No clock, no further draw while the state stands still.
            expect(DeskRenderer.draws).toBe(draws);
            expect(DeskRenderer.clock).toBeUndefined();

            // A new day draws once more.
            DeskRenderer.setDeskState({...state, day: 2459204.6});
            expect(DeskRenderer.draws).toBe(draws + 1)
        } finally {
            DeskRenderer.surfaces.clear();
            DeskRenderer.state = null
        }
    });

    test('a planet crossing the border between two windows is drawn in both and once in a window', () => {
        const a   = createContext(300, 400),
            b     = createContext(300, 400),
            state = {
                bodies      : Orbit.bodies,
                day         : 2459204.5,
                scaleMode   : 'visible',
                sun         : {x: 300, y: 200},
                visibleScale: 40
            },
            positions = SolarGeometry.positions(Orbit.bodies, state.day, {scaleMode: 'visible', sun: state.sun, visibleScale: 40}),
            earth     = positions.find(body => body.id === 'earth');

        // Choose a day and sun such that Earth sits on the seam x=300.
        const crossingState = {...state, sun: {x: 300 - (earth.x - 300), y: 200 - (earth.y - 200)}};

        const surfaceA = {bodies: [], canvas: a.canvas, canvasId: 'c1', ctx: a.context, dpr: 1, drawn: false, gen: 1, waiters: [], windowId: 'w1'},
            surfaceB   = {bodies: [], canvas: b.canvas, canvasId: 'c2', ctx: b.context, dpr: 1, drawn: false, gen: 1, waiters: [], windowId: 'w2'};

        DeskRenderer.surfaces.set('c1', surfaceA);
        DeskRenderer.surfaces.set('c2', surfaceB);

        try {
            DeskRenderer.setDeskState({
                ...crossingState,
                views: [
                    {canvasId: 'c1', viewRect: {height: 400, width: 300, x: 0,   y: 0}, windowId: 'w1'},
                    {canvasId: 'c2', viewRect: {height: 400, width: 300, x: 300, y: 0}, windowId: 'w2'}
                ]
            });

            expect(surfaceA.bodies).toContain('earth');
            expect(surfaceB.bodies).toContain('earth');
            expect(surfaceA.bodies.filter(id => id === 'earth')).toHaveLength(1);
            expect(surfaceB.bodies.filter(id => id === 'earth')).toHaveLength(1);

            const stats = DeskRenderer.getStats();

            expect(stats.bySurface.c1.bodies).toContain('earth');
            expect(stats.bySurface.c2.bodies).toContain('earth')
        } finally {
            DeskRenderer.surfaces.clear();
            DeskRenderer.state = null
        }
    });

    test('a click on a planet shows its distance from the Earth and the Sun and how long its light takes', () => {
        open(2459204.5);

        provider.setData('sun', {x: 500, y: 300});
        provider.visibleScale = 40;

        provider.pick({x: 500, y: 300});
        expect(provider.getData('selectedId')).toBeNull();

        const positions = SolarGeometry.positions(provider.getData('bodies'), provider.getData('day'), {
                scaleMode   : 'visible',
                sun         : provider.getData('sun'),
                visibleScale: 40
            }),
            jupiter = positions.find(body => body.id === 'jupiter');

        expect(provider.pick({x: jupiter.x, y: jupiter.y})).toBe('jupiter');

        const text = provider.getData('selectedText');

        expect(text).toMatch(/^Jupiter is 5\.10 AU from the Sun and \d+\.\d\d AU from Earth\. Its light reaches us in \d+\.\d minutes\.$/);

        // Clicking empty space clears the selection.
        expect(provider.pick({x: -1000, y: -1000})).toBeNull();
        expect(provider.getData('selectedText')).toBe('')
    });

    test('the coordinator keeps one desk state for every window and anchors the Sun on the first canvas', async () => {
        open(2459204.5);

        const sent   = [],
            renderer = {setDeskState: state => sent.push(state)};

        WindowManager.add({id: 'w1', innerRect: {height: 500, width: 700, x: 100, y: 50}});
        WindowManager.add({id: 'w2', innerRect: {height: 500, width: 700, x: 900, y: 50}});

        DeskCoordinator.attachProvider(provider);

        await DeskCoordinator.registerWindow({canvas: {isCanvasReady: true, renderer}, canvasId: 'c1', isOwner: true,  windowId: 'w1'});
        await DeskCoordinator.registerWindow({canvas: {isCanvasReady: true, renderer}, canvasId: 'c2', isOwner: false, windowId: 'w2'});

        expect(provider.getData('sun')).toEqual({x: 450, y: 300});
        expect(sent.length).toBeGreaterThan(0);

        const state = sent.at(-1);

        expect(state.views).toHaveLength(2);
        expect(state.views[0].viewRect).toEqual({height: 500, width: 700, x: 100, y: 50});
        expect(state.views[1].viewRect).toEqual({height: 500, width: 700, x: 900, y: 50});
        expect(state.sun).toEqual({x: 450, y: 300});
        expect(state.bodies).toHaveLength(8);

        // A change of day pushes one new state to every window.
        const before = sent.length;

        provider.stepDays(1);
        expect(sent.length).toBe(before + 2);

        // A same-origin report staggers the popup to the right of the owner instead of stacking it.
        [['w1', 100], ['w2', 100]].forEach(([windowId, screenLeft]) =>
            WindowManager.onWindowPositionChange({innerHeight: 500, innerWidth: 700, outerHeight: 534, outerWidth: 700, screenLeft, screenTop: 50, windowId}));
        await DeskCoordinator.pick({localX: 0, localY: 0, windowId: 'w1'});

        const staggered = sent.at(-1).views[1].viewRect;

        expect(staggered.x).toBeGreaterThan(800)
    })
});
