import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'GestureTransformUnit'}, neoConfig: {unitTestMode: true}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';

const originalDocument = globalThis.document,
      originalWindow   = globalThis.window,
      originalRemotes  = {DomAccess: Neo.main.DomAccess, DomEvents: Neo.main.DomEvents},
      documentRef      = new EventTarget(),
      windowRef        = new EventTarget(),
      pending          = new Map();

let sequenceId = 0;

documentRef.body            = new EventTarget();
documentRef.documentElement = {};
documentRef.defaultView     = windowRef;
windowRef.requestAnimationFrame = callback => {
    const id = ++sequenceId;
    pending.set(id, callback);
    return id
};
windowRef.cancelAnimationFrame = id => pending.delete(id);
globalThis.document = documentRef;
globalThis.window   = windowRef;
Neo.worker.Manager.on ??= () => {};

delete Neo.main.DomAccess;

const {default: Gesture}   = await import('../../../../../src/main/addon/Gesture.mjs'),
      {default: DomAccess} = await import('../../../../../src/main/DomAccess.mjs'),
      {default: DomEvents} = await import('../../../../../src/main/DomEvents.mjs'),
      originalSend         = DomEvents.sendMessageToApp;

/** @summary Flushes the owning document's currently scheduled animation frame. */
function flush() {
    const callbacks = [...pending.values()];
    pending.clear();
    callbacks.forEach(callback => callback())
}

const point = (id, x, y) => ({id, x, y});

let addon, messages;

test.beforeEach(() => {
    pending.clear();
    messages = [];
    DomEvents.sendMessageToApp = data => messages.push(data);
    addon = Neo.create(Gesture)
});

test.afterEach(() => {
    addon.destroy();
    DomEvents.sendMessageToApp = originalSend
});

test.afterAll(() => {
    globalThis.document = originalDocument;
    globalThis.window   = originalWindow;
    Object.assign(Neo.main, originalRemotes)
});

/**
 * @param {String} family
 * @returns {Object} A claim and its Main-local contact-sample entry point.
 */
function createClaim(family) {
    const sequence = {claims: new Map(), path: [], pointerType: 'touch'},
          claim    = {family, gestureId: null, live: true, owner: {componentId: 'test', id: 'root', registrationId: 1}, sequence};

    sequence.claims.set(family, claim);

    return {
        claim,
        send(kind, contacts, elapsed, changed=contacts.map(({id}) => id)) {
            claim.frame = {changed, contacts, elapsed, pointerType: 'touch', trusted: false};
            addon.fire('contact', {claim, kind, ...claim.frame})
        }
    }
}

test('an opted-in touch pan admits the initial marked boundary and clears the marker when released', () => {
    const id     = 'boundary-pan',
          marker = 'data-neo-pan-at-scroll-start',
          attrs  = new Set(),
          node   = {
              id, dataset: {neoId: id}, scrollTop: 80,
              hasAttribute   : name => attrs.has(name),
              removeAttribute: name => attrs.delete(name),
              toggleAttribute: (name, value) => value ? attrs.add(name) : attrs.delete(name)
          },
          event  = {composedPath: () => [node], isTrusted: true, timeStamp: 0},
          native = new Event('scroll'),
          read   = DomEvents.getEventData,
          lookup = DomAccess.getElement;

    Object.defineProperty(native, 'target', {value: node});
    windowRef.CSS = {supports: () => true};
    DomAccess.getElement = key => key === id ? node : null;
    DomEvents.getEventData = () => ({path: []});

    try {
        addon.register({componentId: id, id, registrationId: 1, events: ['pan:start'], gestureOptions: {pan: {atScrollStart: true}}});
        expect(node.hasAttribute(marker)).toBe(false);

        const midList = addon.createSequence(event, 'touch');
        expect(midList.claims.has('pan')).toBe(false);

        node.scrollTop = 0;
        documentRef.dispatchEvent(native);
        expect(node.hasAttribute(marker)).toBe(true);
        expect(midList.claims.has('pan')).toBe(false);
        expect(addon.createSequence(event, 'touch').claims.has('pan')).toBe(true);
        expect(addon.createSequence(event, 'mouse').claims.has('pan')).toBe(false);

        node.scrollTop = 80;
        expect(addon.createSequence(event, 'touch').claims.has('pan')).toBe(false);
        windowRef.dispatchEvent(new Event('pageshow'));
        expect(node.hasAttribute(marker)).toBe(false);
        node.scrollTop = 0;
        documentRef.dispatchEvent(native);

        addon.register({componentId: id, id, registrationId: 2, events: ['pan:start']});
        expect(node.hasAttribute(marker)).toBe(false);
        node.scrollTop = 80;
        expect(addon.createSequence(event, 'touch').claims.has('pan')).toBe(true)
    } finally {
        DomAccess.getElement = lookup;
        DomEvents.getEventData = read;
        delete windowRef.CSS
    }
});

test('rotation uses stable pair order and accumulates 270 degrees before one paint', () => {
    const {send} = createClaim('rotate'),
          center = point(0, 100, 100),
          over   = point(1, 140, 100);

    send('start', [center, over], 0);
    send('move', [point(1, 100, 140), center], 1, [1]);
    send('move', [center, point(1, 60, 100)], 2, [1]);
    send('move', [point(1, 100, 60), center], 3, [1]);

    expect(pending.size).toBe(1);
    expect(messages.map(({phase}) => phase)).toEqual(['start']);
    flush();

    expect(messages.map(({phase}) => phase)).toEqual(['start', 'move']);
    expect(messages[0]).toMatchObject({rotation: 0, x: 120, y: 100});
    expect(messages[1]).toMatchObject({rotation: 270, x: 100, y: 80, changed: [1]});
    expect(messages[1].gestureId).toBe(messages[0].gestureId)
});

test('pinch preserves finite totals at near overlap and rebase, then carries its latest geometry to end', () => {
    const {send} = createClaim('pinch');

    send('start', [point(0, 50, 100), point(1, 90, 100)], 0);
    send('move', [point(0, 30, 110), point(1, 110, 110)], 20);
    flush();
    expect(messages[1]).toMatchObject({phase: 'move', scale: 2, x: 70, y: 110});

    send('move', [point(0, 70, 110), point(1, 70, 110)], 22);
    send('move', [point(0, 50, 110), point(1, 90, 110)], 24);
    send('move', [point(0, 55, 120), point(1, 75, 120)], 26);
    const stale = [...pending.values()][0];

    send('end', [point(1, 75, 120)], 30, [0]);
    expect(pending.size).toBe(0);
    expect(messages.at(-1)).toMatchObject({phase: 'end', scale: 1, x: 65, y: 120, elapsed: 30, contacts: [], changed: [0]});
    stale();
    expect(messages.map(({phase}) => phase)).toEqual(['start', 'move', 'end'])
});

test('a new pair uses zero-based public ids and the surviving contact’s down time', () => {
    const {send} = createClaim('rotate');

    send('start', [point(3, 100, 100)], 10, [3]);
    send('start', [point(3, 100, 100), point(4, 60, 101)], 40, [4]);
    send('move', [point(3, 100, 100), point(4, 60, 99)], 45, [4]);
    flush();
    expect(messages[0]).toMatchObject({phase: 'start', elapsed: 30, contacts: [{id: 0}, {id: 1}], changed: [1]});
    // 2 px of perpendicular travel at this span sweeps a 1 px arc, inside the transform slop
    expect(messages[1]).toMatchObject({phase: 'move', rotation: 0});

    send('end', [point(4, 60, 99)], 60, [3]);
    send('start', [point(4, 60, 99), point(6, 60, 130)], 100, [6]);

    expect(messages[3]).toMatchObject({phase: 'start', rotation: 0, elapsed: 60, contacts: [{id: 0}, {id: 1}], changed: [1]});
    expect(messages[3].gestureId).not.toBe(messages[0].gestureId);
    send('cancel', [], 150, [4, 6]);
    expect(messages[4]).toMatchObject({phase: 'cancel', rotation: 0, elapsed: 110, contacts: [], changed: [0, 1]})
});

test('pinch holds scale while the pair drifts inside the slop, then reports the whole span change', () => {
    const {send} = createClaim('pinch');

    send('start', [point(0, 100, 100), point(1, 140, 100)], 0);
    send('move', [point(0, 100, 100), point(1, 141, 100)], 8);
    send('move', [point(0, 100, 100), point(1, 144, 100)], 16);
    flush();

    expect(messages.map(({phase}) => phase)).toEqual(['start', 'move']);
    expect(messages.at(-1).scale).toBe(1);

    // 14 px of span change passes the 8 px slop in one frame, and the held reference carries it whole
    send('move', [point(0, 100, 100), point(1, 154, 100)], 24);
    flush();

    expect(messages.at(-1)).toMatchObject({phase: 'move', scale: 1.35});
    expect(messages.filter(({phase}) => phase === 'move').length).toBe(2)
});

test('rotation holds while the pair drifts inside the slop, then reports the whole angle change', () => {
    const {send} = createClaim('rotate');

    send('start', [point(0, 100, 100), point(1, 140, 100)], 0);
    send('move', [point(0, 100, 100), point(1, 140, 101)], 8);
    send('move', [point(0, 100, 100), point(1, 140, 104)], 16);
    flush();

    expect(messages.at(-1).rotation).toBe(0);

    // 40 px of perpendicular travel is 45 degrees, a 15.7 px arc at the pair's 20 px radius
    send('move', [point(0, 100, 100), point(1, 140, 140)], 24);
    flush();

    expect(messages.at(-1)).toMatchObject({phase: 'move', rotation: 45})
});

test('three-contact membership changes rebase without changing the active gesture', () => {
    const {send} = createClaim('pinch'),
          a      = point(0, 100, 100), b = point(1, 180, 100), c = point(2, 200, 100);

    send('start', [a, point(1, 140, 100)], 0);
    send('move', [a, b], 10, [1]);
    flush();
    expect(messages.at(-1).scale).toBe(2);

    send('start', [a, b, c], 20, [2]);
    flush();
    expect(messages.at(-1)).toMatchObject({phase: 'move', contacts: [{id: 0}, {id: 1}, {id: 2}], scale: 2});
    expect(messages.at(-1).x).toBeCloseTo(160, 8);

    send('end', [b, c], 30, [0]);
    flush();
    expect(messages.at(-1)).toMatchObject({phase: 'move', changed: [0], contacts: [{id: 1}, {id: 2}], x: 190, scale: 2});

    send('move', [b, point(2, 220, 100)], 40, [2]);
    flush();
    expect(messages.at(-1)).toMatchObject({phase: 'move', scale: 4, x: 200});
    expect(new Set(messages.map(({gestureId}) => gestureId)).size).toBe(1)
});

test.describe('a touch pointercancel waits for the next touch event', () => {
    const id   = 'pointer-cancel-owner',
          node = {
              id, dataset: {neoId: id}, isConnected: true,
              contains             : target => target === node,
              getBoundingClientRect: () => ({left: 0, top: 0, width: 400, height: 400})
          },
          timers = new Map();

    let lookup, read, timerId;

    const touch   = x => ({identifier: 7, clientX: x, clientY: 200, target: node}),
          onTouch = (type, timeStamp, x, down=true) => addon.onTouch({
              type, isTrusted: true, timeStamp, composedPath: () => [node], touches: down ? [touch(x)] : [], changedTouches: [touch(x)]
          }),
          pointer = (type, timeStamp) => addon.onPointer({type, isTrusted: true, timeStamp, pointerId: 3, pointerType: 'touch'}),
          names   = () => messages.map(({type}) => type),
          // A fast left flick, 40 px per 16 ms sample, still moving when it lifts at 88 ms
          flick   = () => {
              pointer('pointerdown', 0);
              onTouch('touchstart', 0, 300);
              [260, 220, 180, 140, 100].forEach((x, i) => {onTouch('touchmove', 16 * (i + 1), x); flush()})
          };

    test.beforeEach(() => {
        timerId = 0;
        timers.clear();
        windowRef.setTimeout   = fn => {timers.set(++timerId, fn); return timerId};
        windowRef.clearTimeout = key => timers.delete(key);
        lookup = DomAccess.getElement;
        read   = DomEvents.getEventData;
        DomAccess.getElement   = key => key === id ? node : null;
        DomEvents.getEventData = () => ({path: []});
        addon.register({componentId: id, id, registrationId: 1, events: ['pan:start', 'pan:move', 'pan:end', 'pan:cancel', 'swipe']})
    });

    test.afterEach(() => {
        DomAccess.getElement   = lookup;
        DomEvents.getEventData = read;
        delete windowRef.setTimeout;
        delete windowRef.clearTimeout
    });

    test('WebKit\'s lift order: a cancel stamped after the final touchend releases the flick', () => {
        flick();
        pointer('pointercancel', 96);
        onTouch('touchend', 88, 100, false);
        flush();

        expect(names()).toEqual(['pan:start', 'pan:move', 'pan:move', 'pan:move', 'pan:move', 'pan:end', 'swipe']);
        expect(timers.size).toBe(0)
    });

    test('a browser takeover keeps decision 7: the next touchmove or a later touchend cancels', () => {
        flick();
        pointer('pointercancel', 84);
        onTouch('touchmove', 90, 96);
        onTouch('touchend', 100, 96, false);
        flush();
        expect(names().at(-1)).toBe('pan:cancel');
        expect(names()).not.toContain('swipe');

        messages.length = 0;
        flick();
        pointer('pointercancel', 84);
        onTouch('touchend', 92, 100, false);
        flush();
        expect(names().at(-1)).toBe('pan:cancel');
        expect(names()).not.toContain('swipe')
    });

    test('a frame queued before the held cancel publishes nothing; the next event decides the release or the takeover', () => {
        // Takeover: the queued move must not publish while the cancel is held
        pointer('pointerdown', 0);
        onTouch('touchstart', 0, 300);
        onTouch('touchmove', 16, 260);
        flush();
        onTouch('touchmove', 32, 205);
        pointer('pointercancel', 40);
        flush();
        onTouch('touchmove', 48, 150);
        flush();
        expect(names()).toEqual(['pan:start', 'pan:cancel']);

        // Release: the same queued frame stays frozen, and the lift's end carries its travel
        messages.length = 0;
        pointer('pointerdown', 100);
        onTouch('touchstart', 100, 300);
        onTouch('touchmove', 116, 260);
        flush();
        onTouch('touchmove', 132, 205);
        pointer('pointercancel', 144);
        flush();
        onTouch('touchend', 136, 205, false);
        flush();
        expect(names()).toEqual(['pan:start', 'pan:end', 'swipe']);
        expect(messages[1]).toMatchObject({deltaX: -95, stepX: -55})
    });

    test('a cancel without a following touch event applies after pointerCancelHoldMs', () => {
        flick();
        pointer('pointercancel', 84);
        flush();
        expect(names()).not.toContain('pan:cancel');
        expect(timers.size).toBe(1);

        [...timers.values()].forEach(fn => fn());
        flush();
        expect(names().at(-1)).toBe('pan:cancel');

        onTouch('touchend', 120, 100, false);
        flush();
        expect(names()).not.toContain('swipe')
    })
});
