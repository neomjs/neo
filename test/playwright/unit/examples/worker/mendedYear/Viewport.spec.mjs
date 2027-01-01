/**
 * @file test/playwright/unit/examples/worker/mendedYear/Viewport.spec.mjs
 * @summary Holds the page of the Mended Year example to its one rule, that the day lives once: the numbers, the wheel and the running
 * year follow from it. And every way to a bug, the pointer, a tap, the keys and a word, ends in the same few lines about it.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'MendedYearViewportTest'}});

import {expect, test}        from '@playwright/test';
import fs                    from 'node:fs';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import BowlCanvas            from '../../../../../../examples/worker/mendedYear/BowlCanvas.mjs';
import Bugs                  from '../../../../../../examples/worker/mendedYear/Bugs.mjs';
import ViewportController    from '../../../../../../examples/worker/mendedYear/ViewportController.mjs';
import ViewportStateProvider from '../../../../../../examples/worker/mendedYear/ViewportStateProvider.mjs';

const
    file = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/mendedYear.json', import.meta.url), 'utf8')),
    rows = [
        {finder: 'mia',  fix: 11,   found: '2026-01-02T00:00Z', id: 1, mended: '2026-01-02T00:14Z', mender: 'neo-opus-ada', title: 'The grid forgets a row'},
        {finder: 'neo-opus-vega', fix: 12, found: '2026-03-01T00:00Z', id: 2, mended: '2026-04-10T00:00Z', mender: 'tom', title: 'The splitter jumps'},
        {finder: 'mia',  fix: null, found: '2026-06-01T00:00Z', id: 3, mended: '2026-06-01T05:00Z', mender: null, title: 'A slow grid'},
        {finder: 'tom',  fix: null, found: '2026-12-25T10:00Z', id: 4, mended: null,                mender: null, title: 'Still broken'}
    ];

test.describe('Neo.examples.worker.mendedYear', () => {
    let host, provider;

    /**
     * @summary A page whose bugs have arrived.
     * @param {Object[]} bugs
     * @param {String}   asOf
     */
    function open(bugs, asOf) {
        provider = Neo.create(ViewportStateProvider, {stores: {bugs: {autoLoad: false, module: Bugs}}});

        const store = provider.getStore('bugs');

        store.set({asOf, data: bugs, isLoaded: true});
        provider.onBugsLoad()
    }

    /**
     * @summary A bowl on the page whose worker answers by itself.
     * @param {Object} [answers]
     */
    function stand(answers={}) {
        const calls = [], {cuts, days, end, year} = Bugs.createCuts(rows, '2026-12-25T12:00Z');

        host = Neo.create(BowlCanvas, {cuts, date: end, days, year});

        // No page is mounted here, so the canvas and its worker are stand-ins
        Object.defineProperties(host, {
            isCanvasReady: {configurable: true, get: () => true, set: () => {}},
            renderer     : {configurable: true, value: new Proxy({}, {get: (target, name) => data => {
                calls.push([name, data]);
                return answers[name]?.(data)
            }})}
        });

        host.canvasRect = {height: 900, left: 0, top: 0, width: 1440};
        host.hasCracks  = true;

        return calls
    }

    const says = name => provider.getData(name);

    test.afterEach(() => {
        host?.destroy();
        provider?.destroy();
        host = provider = null
    });

    test('counts for every day what is mended by then, and what is open', () => {
        open(rows, '2026-12-25T12:00Z');

        const on = date => {
            provider.setData('date', date);
            return [says('dateText'), says('mended'), says('open')]
        };

        expect(on(0)).toEqual(['1 January', 0, 0]);
        expect(on(1)).toEqual(['2 January', 0, 1]);
        expect(on(1.01)).toEqual(['2 January', 1, 0]);
        expect(on(80)).toEqual(['22 March', 1, 1]);
        expect(on(99)).toEqual(['10 April', 2, 0]);
        expect(on(says('end'))).toEqual(['25 December', 3, 1]);
        expect(says('totalText')).toBe('4')
    });

    test('works its numbers out from the rows of the file', () => {
        open(file.bugs, file.asOf);
        provider.setData('date', says('end'));

        const open_ = file.bugs.filter(({mended}) => mended === null).length;

        expect([says('total'), says('mended'), says('open')]).toEqual([file.bugs.length, file.bugs.length - open_, open_]);
        expect(says('mendedText')).toBe((file.bugs.length - open_).toLocaleString('en-US'))
    });

    test('tells what broke, who found it, who mended it and how long it took', () => {
        open(rows, '2026-12-25T12:00Z');
        provider.setData('date', says('end'));

        const about = id => {
            provider.setData('chosen', id);
            const {foundText, id: found, isMended, mendedText, title, url} = says('bug');
            return [found, title, foundText, mendedText, isMended, url]
        };

        // Who is an AI agent is said, not left to a guess
        expect(about(1)).toEqual([1, 'The grid forgets a row', 'Found on 2 January by mia', 'Mended after 14 minutes by AI agent neo-opus-ada', true, 'https://github.com/neomjs/neo/issues/1']);
        expect(about(2).slice(2, 4)).toEqual(['Found on 1 March by AI agent neo-opus-vega', 'Mended after 40 days by tom']);
        expect(about(3)[3]).toBe('Mended after 5 hours');
        expect(about(4).slice(3, 5)).toEqual(['Still open after 2 hours', false]);
        expect(about(null)[0]).toBeNull();

        // The crack under the pointer comes before the one that was chosen
        provider.setData({chosen: 1, pointed: 2});
        expect(says('bug').id).toBe(2);
        provider.setData('pointed', null);
        expect(says('bug').id).toBe(1)
    });

    test('names who has mended a bug, and who was only assigned to it', () => {
        open([rows[0], {...rows[1], fix: null}, rows[2]], '2026-12-25T12:00Z');
        provider.setData('date', says('end'));

        expect([1, 2, 3].map(id => {
            provider.setData('chosen', id);
            return says('bug').mendedText
        })).toEqual(['Mended after 14 minutes by AI agent neo-opus-ada', 'Mended after 40 days. It was assigned to tom', 'Mended after 5 hours'])
    });

    test('says of a bug what was known on the shown day, and lets it go before the day on which it was found', () => {
        open(rows, '2026-12-25T12:00Z');

        // The second was found on 1 March and mended on 10 April
        for (const name of ['chosen', 'pointed']) {
            const on = date => {
                provider.setData('date', date);
                return [says('bug').id, says('bug').isMended, says('bug').mendedText]
            };

            provider.setData({chosen: null, date: 200, pointed: null});
            provider.setData(name, 2);

            expect(on(99)).toEqual([2, true, 'Mended after 40 days by tom']);
            expect(on(69)).toEqual([2, false, 'Still open after 10 days']);
            expect(on(59)).toEqual([2, false, 'Still open after a moment']);
            expect(on(120)).toEqual([2, true, 'Mended after 40 days by tom']);

            expect(on(58)[0]).toBeNull();
            expect(says(name)).toBeNull();

            // It doesn't come back by itself
            expect(on(120)[0]).toBeNull()
        }
    });

    test('says how many bugs are left, and in which time half of all were mended', () => {
        open(rows, '2026-12-25T12:00Z');

        // One within minutes, one within five hours, one after 40 days, and one is still open
        expect([says('leftText'), says('halfText')]).toEqual(['1', '5 hours']);

        open(file.bugs, file.asOf);

        const hours = file.bugs.map(({found, mended}) => mended ? (Date.parse(mended) - Date.parse(found)) / 36e5 : Infinity),
              half  = Number(says('halfText').match(/^([\d.]+) hours$/)[1]);

        expect(hours.filter(wait => wait <= half).length).toBeGreaterThanOrEqual(file.bugs.length / 2);
        expect(hours.filter(wait => wait <= half - .1).length).toBeLessThan(file.bugs.length / 2)
    });

    test('knows on which day each month begins', () => {
        const [january, february, march, ...others] = ViewportStateProvider.monthsOf(2026);

        expect([january, february, march]).toEqual([{label: 'Jan', value: 0}, {label: 'Feb', value: 31}, {label: 'Mar', value: 59}]);
        expect(others.at(-1)).toEqual({label: 'Dec', value: 334});
        expect(ViewportStateProvider.monthsOf(2028)[2].value).toBe(60)
    });

    test('says a time as people do', () => {
        expect([0, 1 / 1440, 14 / 1440, 1 / 24, 5 / 24, 1.5, 2, 258.7].map(day => ViewportStateProvider.spanOf(day)))
            .toEqual(['a moment', '1 minute', '14 minutes', '1 hour', '5 hours', '36 hours', '2 days', '259 days'])
    });

    test('runs through the year on its own, stops at its last day, and gives way to a hand', () => {
        open(rows, '2026-12-25T12:00Z');
        provider.setData('playing', true);
        expect(provider.clock.animationId).not.toBeNull();
        provider.clock.cancel();

        provider.onFrame(0);
        provider.onFrame(50);
        expect(says('date')).toBeCloseTo(provider.pace / 20, 6);

        // A tab that was hidden for an hour goes on where it was
        provider.onFrame(3600050);
        expect(says('date')).toBeCloseTo(provider.pace * .15, 6);
        expect(says('playing')).toBe(true);

        provider.setData('date', 200);
        expect(says('playing')).toBe(false);

        provider.setData({date: says('end') - .1});
        provider.setData('playing', true);
        provider.clock.cancel();
        provider.onFrame(0);
        provider.onFrame(90);
        expect(says('date')).toBe(says('end'));
        expect(says('playing')).toBe(false);
        expect(provider.clock.animationId).toBeNull()
    });

    test('starts over from the last day without the chosen bug, and holds the year without touching it', () => {
        const state      = {chosen: 7, date: 300, end: 300, playing: false},
              controller = {getState: name => state[name], setState: (name, value) => state[name] = value};

        ViewportController.prototype.onPlayClick.call(controller);
        expect(state).toEqual({chosen: null, date: 0, end: 300, playing: true});

        Object.assign(state, {chosen: 7, date: 120});
        ViewportController.prototype.onPlayClick.call(controller);
        expect(state).toEqual({chosen: 7, date: 120, end: 300, playing: false})
    });

    test('starts the year when the bowl stands, and shows its end to those who want no motion', () => {
        const state      = {date: 0, end: 300},
              controller = {getState: name => state[name], setState: (name, value) => state[name] = value};

        ViewportController.prototype.onStand.call(controller, {still: false});
        expect(state).toEqual({date: 0, end: 300, playing: true});

        delete state.playing;
        ViewportController.prototype.onStand.call(controller, {still: true});
        expect(state).toEqual({date: 300, end: 300});

        // A bowl that comes back, after a lost canvas for example, keeps its day
        state.date = 120;
        ViewportController.prototype.onStand.call(controller, {still: false});
        expect(state).toEqual({date: 120, end: 300})
    });

    test('goes on without a bowl where none can be drawn', async () => {
        const answers = {whenDrawn: () => true}, heard = [], state = {date: 0, end: 300};

        stand(answers);
        host.readMotion = async () => {};
        host.on({stand: () => heard.push('stand'), unsupported: () => heard.push('unsupported')});

        await host.open();
        answers.whenDrawn = () => false;
        await host.open();
        expect(heard).toEqual(['stand', 'unsupported']);

        // A canvas that went away has no picture either, but that says nothing about the browser
        host.rendererGraph = {canvasId: 'one'};
        answers.whenDrawn  = () => {
            host.rendererGraph = null;
            return false
        };
        await host.open();
        expect(heard).toHaveLength(2);

        ViewportController.prototype.onUnsupported.call({getState: name => state[name], setState: values => Object.assign(state, values)});
        expect(state).toEqual({date: 300, end: 300, hasBowl: false});

        // The words about a bug don't need it
        host.hasCracks = false;
        await host.show(3);
        expect(host.chosen).toBe(3)
    });

    test('leads to the widest crack, and to the open bug that waits longest, on the last day of the year', () => {
        const {cuts}     = Bugs.createCuts([...rows, {...rows[3], found: '2026-12-01T00:00Z', id: 6}], '2026-12-25T12:00Z'),
              shown      = [],
              state      = {cuts, date: 30, end: 358.5},
              controller = Neo.create(ViewportController, {component: {getController: () => null, on: () => {}, un: () => {}}});

        Object.assign(controller, {
            getReference: () => ({show: id => shown.push([id, state.date])}),
            getState    : name => state[name],
            setState    : (name, value) => state[name] = value
        });

        controller.onWidestClick();
        state.date = 30;
        controller.onOpenClick();
        expect(shown).toEqual([[2, 358.5], [6, 358.5]]);

        // Nothing is open any more
        state.cuts = cuts.filter(({mended}) => mended !== null);
        controller.onOpenClick();
        expect(shown).toHaveLength(2)
    });

    test('follows a word to a bug of any day', () => {
        const state      = {date: 0, end: 300, found: [7]},
              steps      = [],
              controller = {
                  getReference: () => ({next: step => steps.push([step, state.date])}),
                  getState    : name => state[name],
                  setState    : (name, value) => state[name] = value
              };

        ViewportController.prototype.onWordKeyDown.call(controller, {key: 'a'});
        expect(steps).toEqual([]);

        ViewportController.prototype.onWordKeyDown.call(controller, {key: 'Enter'});
        expect(steps).toEqual([[1, 300]]);

        // Without a word it goes on from the shown day
        Object.assign(state, {date: 120, found: null});
        ViewportController.prototype.onWordKeyDown.call(controller, {key: 'Enter'});
        expect(steps.at(-1)).toEqual([1, 120])
    });

    test('turns a crack to the front, and looks at it from its own height', async () => {
        let up = .8;

        stand({whereIs: () => ({turn: 2, up})});

        await host.show(1);
        expect([host.chosen, host.turn]).toEqual([1, 2]);
        expect(host.tilt).toBeGreaterThan(.4);
        expect(host.tilt).toBeLessThan(.6);

        // Down there the clay faces the wheel, so the eye goes down to its edge
        up = .1;
        await host.show(2);
        expect([host.chosen, host.turn, host.tilt]).toEqual([2, 2, .03])
    });

    test('points at nothing while the year runs', () => {
        const calls = stand({pick: () => 1});

        host.pointed = 3;
        host.running = true;
        expect(host.pointed).toBeNull();

        host.getPointerPosition = ({x, y}) => ({x, y});
        host.onPointerMove({buttons: 0, x: 1, y: 1});
        expect(calls.filter(([name]) => name === 'pick')).toEqual([])
    });

    test('turns the wheel with the day', () => {
        const calls = stand();

        host.date = 100;

        const view = calls.filter(([name]) => name === 'setView').at(-1)[1];

        expect(view.date).toBe(100);
        expect(view.turn).toBeCloseTo(100 / 365 * Math.PI * 2, 9)
    });

    test('takes a hand on the wheel, and holds the year for it', () => {
        stand();

        const {tilt, turn} = host;
        let   grabbed      = 0;

        host.on('grab', () => grabbed++);
        host.onPan({phase: 'start', stepX: 0, stepY: 0, velocityX: 0});
        host.onPan({phase: 'move', stepX: 100, stepY: 40, velocityX: 0});

        // What is on the wall goes with the hand: to the right, so an earlier day comes to the front
        expect(host.turn).toBeLessThan(turn);
        expect(host.tilt).toBeGreaterThan(tilt);
        expect(grabbed).toBe(1);

        host.onPan({phase: 'move', stepX: 0, stepY: 9999, velocityX: 0});
        expect(host.tilt).toBe(1.4);

        host.onWheel({deltaMode: 0, deltaY: -99999});
        expect(host.zoom).toBe(6)
    });

    test('holds the year for a key and a tap as well', async () => {
        let grabbed = 0;

        stand({pick: () => 2, whereIs: () => ({turn: 2, up: .5})});
        host.on('grab', () => grabbed++);

        for (const act of ['onKeyLeft', 'onKeyPageDown', 'onKeyPageUp', 'onKeyRight', 'onTap']) {
            grabbed = 0;
            await host[act]({x: 1, y: 1});
            expect(grabbed, act).toBe(1)
        }
    });

    test('goes on in the direction of a swing, however fast it was', () => {
        stand();
        host.canvasRect = {height: 844, left: 0, top: 0, width: 390};
        host.still      = false;

        for (const velocityX of [-.5, 2, -3, 30]) {
            const {turn} = host;

            host.onPan({phase: 'end', stepX: 0, stepY: 0, velocityX});

            // The worker takes the shorter way, so half around is the most that keeps its direction
            const by = (turn - host.turn) * Math.sign(velocityX);

            expect(by).toBeGreaterThan(.4);
            expect(by).toBeLessThan(Math.PI)
        }
    });

    test('comes as much closer as two fingers go apart, in every new pinch', () => {
        stand();

        host.onPinch({phase: 'start', scale: 1});
        host.onPinch({phase: 'move', scale: 1.5});
        host.onPinch({phase: 'move', scale: 2});
        expect(host.zoom).toBeCloseTo(2, 9);

        host.onPinch({phase: 'start', scale: 1});
        host.onPinch({phase: 'move', scale: 1.5});
        expect(host.zoom).toBeCloseTo(3, 9)
    });

    test('goes from bug to bug by the day on which they were found, and only through those a word has found', async () => {
        stand({whereIs: ({id}) => ({turn: id, up: .5})});

        const next = async step => {
            host.next(step);
            await Promise.resolve();
            return host.chosen
        };

        expect([await next(1), await next(1), await next(1), await next(1), await next(1)]).toEqual([1, 2, 3, 4, 1]);
        expect(await next(-1)).toBe(4);

        host.found = [1, 3];
        expect([await next(1), await next(1), await next(1)]).toEqual([1, 3, 1]);

        // In May nobody knows of the bug of June
        host.set({chosen: null, date: 140, found: null});
        expect(await next(-1)).toBe(2);

        // Two of the same minute, the later one open for longer
        host.set({chosen: 1, cuts: Bugs.createCuts([...rows, {...rows[1], id: 5, mended: null}], '2026-12-25T12:00Z').cuts});
        expect([await next(1), await next(1), await next(1)]).toEqual([2, 5, 1])
    });

    test('keeps the crack that was tapped, and lets it go with a second tap or beside the bowl', async () => {
        let id = 2;

        stand({pick: () => id});

        await host.onTap({x: 1, y: 1});
        expect(host.chosen).toBe(2);
        await host.onTap({x: 1, y: 1});
        expect(host.chosen).toBeNull();
        await host.onTap({x: 1, y: 1});
        id = null;
        await host.onTap({x: 1, y: 1});
        expect(host.chosen).toBeNull()
    });

    test('ends at the crack where the pointer stopped, however fast it came', async () => {
        const waiting = [];

        stand({pick: ({x}) => new Promise(resolve => waiting.push(() => resolve(x)))});
        host.getPointerPosition = ({x, y}) => ({x, y});

        [1, 2, 3, 4].forEach(x => host.onPointerMove({buttons: 0, x, y: 0}));

        while (waiting.length) {
            waiting.shift()();
            await new Promise(resolve => setTimeout(resolve))
        }

        expect(host.pointed).toBe(4);

        // Who has left the bowl points at nothing, even if the worker answers later
        host.onPointerMove({buttons: 0, x: 5, y: 0});
        host.onPointerLeave();
        waiting.shift()();
        await new Promise(resolve => setTimeout(resolve));
        expect(host.pointed).toBeNull()
    });

    test('lets the last gesture win when a tap answer arrives late', async () => {
        const picks = [];

        stand({
            pick   : () => new Promise(resolve => picks.push(resolve)),
            whereIs: ({id}) => ({turn: id, up: .5})
        });

        // Tap starts, pointer leaves, ArrowRight picks id 1, then the late tap resolves with id 3
        const tap = host.onTap({x: 1, y: 1});
        host.onPointerLeave();
        host.onKeyRight();
        await Promise.resolve();
        expect(host.chosen).toBe(1);

        picks.shift()(3);
        await tap;
        expect(host.chosen).toBe(1);

        // Two taps whose answers arrive in order: the second wins
        host.chosen = null;
        const firstInOrder  = host.onTap({x: 1, y: 1});
        const secondInOrder = host.onTap({x: 2, y: 2});

        picks.shift()(1);
        await firstInOrder;
        expect(host.chosen).toBeNull();

        picks.shift()(2);
        await secondInOrder;
        expect(host.chosen).toBe(2);

        // Two taps whose answers arrive swapped: the second still wins
        host.chosen = null;
        const firstSwapped  = host.onTap({x: 1, y: 1});
        const secondSwapped = host.onTap({x: 2, y: 2});
        const resolveFirst  = picks.shift();
        const resolveSecond = picks.shift();

        resolveSecond(2);
        await secondSwapped;
        expect(host.chosen).toBe(2);

        resolveFirst(1);
        await firstSwapped;
        expect(host.chosen).toBe(2);

        // Closing the card while an answer is open leaves it closed (both from a chosen bug and from null)
        const closingFromChosen = host.onTap({x: 1, y: 1});
        host.chosen = null;
        picks.shift()(3);
        await closingFromChosen;
        expect(host.chosen).toBeNull();

        const closingFromNull = host.onTap({x: 1, y: 1});
        host.onKeyEscape();
        picks.shift()(3);
        await closingFromNull;
        expect(host.chosen).toBeNull();

        // A tap still commits when nothing is pointing (touch devices)
        host.isPointing = false;
        const touchTap = host.onTap({x: 1, y: 1});
        picks.shift()(4);
        await touchTap;
        expect(host.chosen).toBe(4);

        // Changing the day or letting the year run cancels an open tap
        const duringDate = host.onTap({x: 1, y: 1});
        host.date = 100;
        picks.shift()(2);
        await duringDate;
        expect(host.chosen).toBe(4);

        const duringRun = host.onTap({x: 1, y: 1});
        host.running = true;
        picks.shift()(2);
        await duringRun;
        expect(host.chosen).toBe(4)
    });

    test('does not turn the bowl back when an earlier show() answers late', async () => {
        const places = [];

        stand({whereIs: () => new Promise(resolve => places.push(resolve))});

        const first         = host.show(1);
        const second        = host.show(2);
        const resolveFirst  = places.shift();
        const resolveSecond = places.shift();

        resolveSecond({turn: 2, up: 1});
        await second;
        expect(host.turn).toBe(2);
        expect(host.tilt).toBeCloseTo(.6, 9);

        resolveFirst({turn: .5, up: .2});
        await first;
        expect(host.turn).toBe(2);
        expect(host.tilt).toBeCloseTo(.6, 9)
    });
});
