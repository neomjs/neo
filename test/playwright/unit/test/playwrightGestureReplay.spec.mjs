import {expect, test}        from '@playwright/test';
import {driveBrowserGesture} from '../../playwrightGestureReplay.mjs';

test('a liveness check crossing the deadline cancels the contact and releases the page', async () => {
    const originalNow = performance.now,
          sent        = [],
          events      = [],
          eventTypes  = {touchStart: 'touchstart', touchEnd: 'touchend', touchCancel: 'touchcancel'},
          point       = {clientX: 1, clientY: 1, identifier: 1, inside: true};

    let now = 0, checks = 0;

    const state = {
              events,
              clockAvailable: true,
              left          : 0,
              top           : 0,
              start         : 0,

              isLive() {
                  // The second transport liveness response arrives after the first trace's deadline.
                  if (++checks === 2) now = 101;
                  return true
              },

              dispose() {
                  events.length = 0
              }
          },
          cdp = {
              async send(_method, {type}) {
                  sent.push(type);
                  events.push({
                      active : type === 'touchStart' ? [point] : [],
                      changed: [point],
                      time   : now,
                      type   : eventTypes[type]
                  })
              },
              async detach() {}
          },
          page = {
              context       : () => ({newCDPSession: async () => cdp}),
              evaluate      : async () => true,
              evaluateHandle: async () => ({evaluate: async fn => fn(state), dispose: async () => {}}),
              isClosed      : () => false
          },
          options = {pages: () => [page], workerId: 'worker'},
          request = {
              provider : 'browser',
              target   : 'body',
              timeoutMs: 100,
              windowId : '1',
              frames   : [
                  {t: 0, contacts: [{id: 'A', x: 1, y: 1, state: 'down'}]},
                  {t: 0, contacts: [{id: 'A', x: 1, y: 1, state: 'up'}]}
              ]
          };

    performance.now = () => now;

    try {
        await expect(driveBrowserGesture(request, options)).resolves.toMatchObject({
            cleanup: {attempted: true, succeeded: true},
            error  : {code: 'GESTURE_TIMEOUT'},
            status : 'interrupted',
            success: false
        });
        expect(sent).toEqual(['touchStart', 'touchCancel']);

        now = 0;
        await expect(driveBrowserGesture(request, options)).resolves.toMatchObject({status: 'complete', success: true});
        expect(sent).toEqual(['touchStart', 'touchCancel', 'touchStart', 'touchEnd']);

        state.clockAvailable = false;
        await expect(driveBrowserGesture(request, options)).resolves.toMatchObject({
            observationAvailable: false,
            error               : {code: 'BROWSER_PROVIDER_UNAVAILABLE'},
            success             : false
        });
        expect(sent).toEqual(['touchStart', 'touchCancel', 'touchStart', 'touchEnd'])
    } finally {
        performance.now = originalNow
    }
});

test('a touchmove Main dispatches after its command resolved still completes the step', async () => {
    const events     = [],
          queued     = [],
          eventTypes = {touchEnd: 'touchend', touchMove: 'touchmove', touchStart: 'touchstart'},
          point      = x => ({clientX: x, clientY: 1, identifier: 1, inside: true}),
          state      = {events, clockAvailable: true, left: 0, top: 0, start: 0, isLive: () => true, dispose() {}},
          cdp        = {
              async send(_method, {type, touchPoints: [{x}]}) {
                  const event = {active: type === 'touchEnd' ? [] : [point(x)], changed: [point(x)], time: 0, type: eventTypes[type]};

                  // Chromium acknowledges a non-blocking touchmove first and dispatches it on Main's next frame.
                  (type === 'touchMove' ? queued : events).push(event)
              },
              async detach() {}
          },
          // Each page read lets Main dispatch what was queued before it, as a frame passing would.
          observer = {evaluate: async fn => {const result = fn(state); events.push(...queued.splice(0)); return result}, dispose: async () => {}},
          page     = {
              context       : () => ({newCDPSession: async () => cdp}),
              evaluate      : async () => true,
              evaluateHandle: async () => observer,
              isClosed      : () => false
          },
          receipt  = await driveBrowserGesture({
              provider: 'browser',
              target  : 'body',
              windowId: '1',
              frames  : [
                  {t: 0,  contacts: [{id: 'A', x: 1, y: 1, state: 'down'}]},
                  {t: 8,  contacts: [{id: 'A', x: 2, y: 1, state: 'move'}]},
                  {t: 16, contacts: [{id: 'A', x: 3, y: 1, state: 'move'}]},
                  {t: 24, contacts: [{id: 'A', x: 3, y: 1, state: 'up'}]}
              ]
          }, {pages: () => [page], workerId: 'worker'});

    expect(receipt, JSON.stringify(receipt.error)).toMatchObject({status: 'complete', success: true, terminal: 'end'});
    expect(receipt.observed.flatMap(({events}) => events.map(({type}) => type))).toEqual(['touchstart', 'touchmove', 'touchmove', 'touchend'])
});

test('recycles CDP touch point IDs within 0..31 across traces with more than 31 sequential contacts', async () => {
    const dispatchedIds = [],
          events        = [],
          active        = new Map(),
          eventTypes    = {touchEnd: 'touchend', touchStart: 'touchstart'},
          state         = {events, clockAvailable: true, left: 10, top: 20, start: 0, isLive: () => true, dispose() {}},
          cdp           = {
              async send(_method, {type, touchPoints}) {
                  for (const point of touchPoints) {
                      if (!Number.isInteger(point.id) || point.id < 0 || point.id > 31) {
                          throw new Error(`Protocol error (Input.dispatchTouchEvent): TouchPoint id '${point.id}' is out of valid range.`)
                      }
                      dispatchedIds.push(point.id)
                  }

                  const changed = touchPoints.map(({id, x, y}) => ({clientX: x, clientY: y, identifier: id, inside: true}));

                  if (type === 'touchStart') {
                      for (const point of changed) active.set(point.identifier, point)
                  } else if (type === 'touchEnd') {
                      for (const point of changed) active.delete(point.identifier)
                  }

                  events.push({active: [...active.values()], changed, time: 0, type: eventTypes[type]})
              },
              async detach() {}
          },
          page          = {
              context       : () => ({newCDPSession: async () => cdp}),
              evaluate      : async () => true,
              evaluateHandle: async () => ({evaluate: async fn => fn(state), dispose: async () => {}}),
              isClosed      : () => false
          },
          frames        = [];

    for (let i = 1; i <= 35; i++) {
        frames.push(
            {t: (i - 1) * 2,     contacts: [{id: `c${i}`, x: i, y: 1, state: 'down'}]},
            {t: (i - 1) * 2 + 1, contacts: [{id: `c${i}`, x: i, y: 1, state: 'up'}]}
        )
    }

    const receipt = await driveBrowserGesture({
        provider: 'browser',
        target  : 'body',
        windowId: '1',
        frames
    }, {pages: () => [page], workerId: 'worker'});

    expect(receipt, JSON.stringify(receipt.error)).toMatchObject({status: 'complete', success: true, terminal: 'end'});
    expect(Math.min(...dispatchedIds)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...dispatchedIds)).toBeLessThanOrEqual(31);
    expect(receipt.observed.filter((_, index) => index % 2 === 0).map(sample => sample.changed[0])).toEqual(
        Array.from({length: 35}, (_, index) => `c${index + 1}`)
    )
});
