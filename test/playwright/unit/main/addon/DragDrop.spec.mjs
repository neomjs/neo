import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'MainDragDropTest'
    },
    mockLocalStorage: false,
    mockMain        : false,
    neoConfig       : {
        unitTestMode: true
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';

// DragDrop imports the eager DomEvents main-thread singleton. Install the two native listener
// surfaces before that dynamic import; unlike a hand-written mock, EventTarget preserves real
// add/remove/dispatch semantics while the tests drive only the addon's own prototype methods.
const originalDocument  = globalThis.document,
      originalDomAccess = Neo.main.DomAccess,
      originalDomEvents = Neo.main.DomEvents,
      originalDragDrop  = Neo.main.addon.DragDrop,
      originalWindow    = globalThis.window,
      documentRef       = new EventTarget(),
      windowRef         = new EventTarget();

documentRef.body            = {};
documentRef.documentElement = {};
windowRef.screenX           = 0;
windowRef.screenY           = 0;

globalThis.document = documentRef;
globalThis.window   = windowRef;

Neo.Main ??= {};

delete Neo.main.DomAccess;
if (originalDomEvents?.className !== 'Neo.main.DomEvents') delete Neo.main.DomEvents;
delete Neo.main.addon.DragDrop;

const {default: DomEvents} = await import('../../../../../src/main/DomEvents.mjs'),
      {default: DomAccess} = await import('../../../../../src/main/DomAccess.mjs'),
      {default: Resize}    = await import('../../../../../src/main/draggable/Resize.mjs'),
      {default: DragDrop}  = await import('../../../../../src/main/addon/DragDrop.mjs'),
      createAddonContext   = (fields={}) => Object.assign(Object.create(DragDrop.prototype), fields);

// Every describe shares these imported singletons and their browser fixtures.
test.beforeEach(() => {
    Neo.main.DomAccess      = DomAccess;
    Neo.main.DomEvents      = DomEvents;
    Neo.main.addon.DragDrop = DragDrop;
    globalThis.document    = documentRef;
    globalThis.window      = windowRef
});

test.afterAll(() => {
    originalDomAccess === undefined ? delete Neo.main.DomAccess : Neo.main.DomAccess = originalDomAccess;
    originalDomEvents === undefined ? delete Neo.main.DomEvents : Neo.main.DomEvents = originalDomEvents;
    originalDragDrop  === undefined ? delete Neo.main.addon.DragDrop : Neo.main.addon.DragDrop = originalDragDrop;
    originalDocument === undefined ? delete globalThis.document : globalThis.document = originalDocument;
    originalWindow   === undefined ? delete globalThis.window   : globalThis.window   = originalWindow
});

/**
 * @summary Pointer-follow for a popup window drag.
 *
 * Every pointer frame moves the dragged popup by name and still reaches the App Worker as a
 * logical drag frame, so target claims stay pointer-owned while the OS window follows.
 */
test.describe('Neo.main.addon.DragDrop — physical window drag', () => {
    // Browser globals are per-worker state; the teardown control must precede the next drag.
    test.describe.configure({mode: 'default'});

    let originalMoveTo,
        originalSend;

    test.beforeEach(() => {
        originalMoveTo = Neo.Main.windowMoveTo;
        originalSend   = DomEvents.sendMessageToApp
    });

    test.afterEach(() => {
        Neo.Main.windowMoveTo      = originalMoveTo;
        DomEvents.sendMessageToApp = originalSend
    });

    test('a preceding fixture teardown cannot remove the next drag\'s browser globals', () => {
        delete globalThis.document;
        delete globalThis.window;

        expect(globalThis.document).toBeUndefined();
        expect(globalThis.window).toBeUndefined()
    });

    test('a window drag moves the popup under the pointer and still emits the logical drag frame', () => {
        expect(globalThis.document).toBe(documentRef);

        const moved = [],
              sent  = [],
              addon = createAddonContext({
                  dragCancelled: false,
                  dragZoneId   : 'zone-a',
                  getEventData : () => ({clientX: 10, clientY: 20}),
                  offsetX      : 20,
                  offsetY      : 10
              });

        Neo.Main.windowMoveTo      = async data => {moved.push(data); return true};
        DomEvents.sendMessageToApp = data => sent.push(data);

        DragDrop.prototype.startWindowDrag.call(addon, {popupHeight: 240, popupName: 'tearout-graph', popupWidth: 320});
        DragDrop.prototype.onDragMove.call(addon, {
            detail: {originalEvent: {screenX: 500, screenY: 300}}
        });

        const {proxyRect} = sent[0];

        expect(moved).toEqual([{windowName: 'tearout-graph', x: 480, y: 290}]);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
            dragZoneId: 'zone-a',
            screenX   : 500,
            screenY   : 300,
            type      : 'drag:move'
        });
        expect({height: proxyRect.height, width: proxyRect.width, x: proxyRect.x, y: proxyRect.y})
            .toEqual({height: 240, width: 320, x: 480, y: 290})
    });

    test('a delayed desktop popup grant applies only to the same live, uncancelled source gesture', () => {
        const native = {}, grant = {gestureId: 1, popupName: 'child', popupHeight: 240, popupWidth: 320};
        for (const [id, cancelled] of [[null, false], [2, false], [1, true]]) {
            Object.assign(native, {gestureId: id, dragCancelled: cancelled});
            expect(DragDrop.prototype.startWindowDrag.call(native, grant)).toBe(false);
            expect(native.isWindowDragging).toBeUndefined()
        }
        native.dragCancelled = false;
        expect(DragDrop.prototype.startWindowDrag.call(native, grant)).toBe(true);
        expect(native.popupName).toBe('child')
    });

    test('a refused native move skips only that move: the drag frame still flows and nothing goes unhandled', async () => {
        const sent    = [],
              seen    = [],
              observe = reason => seen.push(String(reason)),
              // The runner fails a test on an unhandled rejection, which would kill the positive
              // control, so take the listener slot exclusively and hand it back in `finally`.
              borrowed = process.listeners('unhandledRejection'),
              drain    = async () => {
                  await new Promise(resolve => setImmediate(resolve));
                  await new Promise(resolve => setTimeout(resolve, 0))
              },
              addon    = createAddonContext({
                  dragCancelled: false,
                  dragZoneId   : 'zone-a',
                  getEventData : () => ({clientX: 10, clientY: 20}),
                  offsetX      : 20,
                  offsetY      : 10
              });

        Neo.Main.windowMoveTo      = async () => {throw new Error('SecurityError: the popup navigated away')};
        DomEvents.sendMessageToApp = data => sent.push(data);
        process.removeAllListeners('unhandledRejection');
        process.on('unhandledRejection', observe);

        try {
            // Positive control first: an inert observer would make the final assertion vacuous.
            Promise.reject(new Error('observer-control'));
            await drain();
            expect(seen, 'the observer itself works').toEqual(['Error: observer-control']);
            seen.length = 0;

            DragDrop.prototype.startWindowDrag.call(addon, {popupHeight: 240, popupName: 'tearout-graph', popupWidth: 320});
            DragDrop.prototype.onDragMove.call(addon, {detail: {originalEvent: {screenX: 500, screenY: 300}}});
            await drain()
        } finally {
            process.off('unhandledRejection', observe);
            borrowed.forEach(listener => process.on('unhandledRejection', listener))
        }

        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({dragZoneId: 'zone-a', type: 'drag:move'});
        expect(seen).toEqual([])
    });

    test('a reset completes safely when no document exists at all', () => {
        // Deterministic pin for the full-suite ordering failure: resetDragState must no-op its
        // class-list side effect when globalThis.document is entirely ABSENT — a bare
        // `document` root reference throws ReferenceError before any optional chain engages.
        const addon         = createAddonContext(),
              savedDocument = globalThis.document,
              hadDocument   = 'document' in globalThis;

        try {
            delete globalThis.document;

            DragDrop.prototype.resetDragState.call(addon)
        } finally {
            hadDocument ? globalThis.document = savedDocument : delete globalThis.document
        }

        // The between-gestures baseline is applied unchanged: the document guard protects only
        // the side effect, never the state-reset semantics.
        expect(addon.dragCancelled).toBe(false);
        expect(addon.dragZoneId).toBe(null);
        expect(addon.isWindowDragging).toBe(false);
        expect(addon.popupName).toBe(null)
    })
});

test.describe('Neo.main.addon.DragDrop — main-thread resize preview', () => {
    const createStyle = (initial, initialPriorities={}) => {
        const priorities = new Map(Object.entries(initialPriorities)),
              values     = new Map(Object.entries(initial));

        return {
            getPropertyPriority: key => priorities.get(key) || '',
            getPropertyValue   : key => values.get(key) || '',
            removeProperty     : key => {
                priorities.delete(key);
                values.delete(key)
            },
            setProperty: (key, value, priority='') => {
                priorities.set(key, priority);
                values.set(key, value)
            }
        }
    };

    const createState = ({axis='width', awaitWorkerSettlement=false, preview=true, resizeNext=true}={}) => {
        const style  = createStyle({flex: '1 1 0%'}),
              target = {style};

        const resize = new Resize();

        resize.state = {
            axis,
            awaitWorkerSettlement,
            coordinate   : axis === 'width' ? 'clientX' : 'clientY',
            dragZoneId   : 'splitter-zone',
            lastSize     : 300,
            maxSize      : 590,
            minSize      : 0,
            originalStyle: {
                [axis]: {priority: '', value: ''},
                flex  : {priority: '', value: '1 1 0%'}
            },
            preview,
            parentId       : 'parent-wrapper',
            resizeNext,
            startCoordinate: 100,
            startSize      : 300,
            target,
            targetId       : 'target-wrapper'
        };

        return {
            resize,
            style
        }
    };

    test('lands path-owned DockFlip on Main before resize or proxy state and an immediate move', () => {
        const
            originalDockFlip = Neo.main.addon.DockFlip,
            originalSend     = DomEvents.sendMessageToApp,
            appEvents        = [],
            order            = [],
            host             = {id: 'dock-host'},
            root             = {id: 'splitter-root'},
            target           = {
                getBoundingClientRect() {
                    return {height: 6, left: 300, top: 0, width: 6}
                }
            };

        let presentationActive = true;

        const dragResize = {
            active: false,
            apply() {
                expect(presentationActive, 'a native move cannot mutate while FLIP still owns geometry').toBe(false);
                order.push('resize:apply')
            },
            start(path, data, dragZoneId) {
                expect(presentationActive, 'presentation lands before Resize captures state').toBe(false);
                expect(dragZoneId).toBe('splitter-zone');
                this.active = true;
                order.push('resize:start')
            }
        };

        const addon = createAddonContext({
            alwaysFireDragMove    : false,
            boundaryContainerRect : null,
            dragCancelled         : false,
            dragProxyElement      : null,
            dragProxyRect         : null,
            dragResize,
            getEventData          : () => ({}),
            isWindowDragging      : false,
            resolveDragZoneId     : () => 'splitter-zone',
            scrollContainerElement: null
        });

        Neo.main.addon.DockFlip = {
            landFromPath(path) {
                expect(path).toEqual([target, root, host]);
                presentationActive = false;
                order.push('dockFlip:land');

                return true
            }
        };
        // Deliberately retain the App event: the physical owner must be correct without an ack.
        DomEvents.sendMessageToApp = data => {
            appEvents.push(data);
            order.push('app:queued')
        };

        try {
            DragDrop.prototype.onDragStart.call(addon, {
                detail: {clientX: 300, clientY: 0},
                path  : [target, root, host],
                target
            });
            DragDrop.prototype.onDragMove.call(addon, {
                detail: {
                    clientX      : 340,
                    clientY      : 0,
                    originalEvent: {screenX: 340, screenY: 0}
                }
            })
        } finally {
            originalDockFlip === undefined
                ? delete Neo.main.addon.DockFlip
                : Neo.main.addon.DockFlip = originalDockFlip;
            DomEvents.sendMessageToApp = originalSend
        }

        expect(appEvents).toHaveLength(1);
        expect(appEvents[0].type).toBe('drag:start');
        expect(order).toEqual(['dockFlip:land', 'resize:start', 'app:queued', 'resize:apply'])
    });

    test('a missing DockFlip addon or path-owned host leaves native admission synchronous', () => {
        const
            originalDockFlip = Neo.main.addon.DockFlip,
            originalSend     = DomEvents.sendMessageToApp,
            scenarios        = [
                {dockFlip: undefined, name: 'missing addon'},
                {
                    dockFlip: {
                        landFromPath() {
                            return false
                        }
                    },
                    name: 'no path-owned host'
                }
            ];

        try {
            DomEvents.sendMessageToApp = () => {};

            scenarios.forEach(({dockFlip, name}) => {
                const
                    starts = [],
                    target = {getBoundingClientRect: () => ({height: 6, left: 0, top: 0, width: 6})},
                    addon  = createAddonContext({
                        dragResize       : {start: (...args) => starts.push(args)},
                        getEventData     : () => ({}),
                        resolveDragZoneId: () => 'splitter-zone'
                    });

                dockFlip === undefined
                    ? delete Neo.main.addon.DockFlip
                    : Neo.main.addon.DockFlip = dockFlip;

                expect(() => DragDrop.prototype.onDragStart.call(addon, {
                    detail: {clientX: 0, clientY: 0},
                    path  : [target],
                    target
                }), name).not.toThrow();
                expect(starts, name).toHaveLength(1)
            })
        } finally {
            originalDockFlip === undefined
                ? delete Neo.main.addon.DockFlip
                : Neo.main.addon.DockFlip = originalDockFlip;
            DomEvents.sendMessageToApp = originalSend
        }
    });

    test('live pointer frames resize the real target and terminal resolution keeps that DOM preview', () => {
        const {resize, style} = createState();

        expect(resize.apply({clientX: 180, clientY: 0})).toBe(220);
        expect(style.getPropertyValue('flex')).toBe('none');
        expect(style.getPropertyValue('width')).toBe('220px');

        expect(resize.finish({clientX: 190, clientY: 0})).toEqual({
            axis: 'width', size: 210, targetId: 'target-wrapper', velocity: 0
        });
        expect(resize.state).toBeNull();
        expect(style.getPropertyValue('width')).toBe('210px')
    });

    test('a custom preview property restores absence and priority without owning desktop styles', () => {
        const
            originalGetElement    = DomAccess.getElement,
            originalGetLayoutRect = DomAccess.getLayoutRect,
            firstProperty         = '--sheet-preview-height',
            secondProperty        = '--other-preview-height',
            style                 = createStyle(
                {flex: '1 1 auto', height: '410px', [secondProperty]: '300px'},
                {[secondProperty]: 'important'}
            ),
            parent                = {},
            target                = {style},
            resize                = new Resize(),
            path                  = [{id: 'sheet-handle'}],
            register              = previewProperty => resize.register({
                dragElementRootId: 'sheet-handle',
                dragZoneId       : 'sheet-zone',
                resizeConfig     : {
                    awaitWorkerSettlement: true,
                    axis                 : 'height',
                    parentId             : 'parent',
                    preview              : true,
                    previewProperty,
                    resizeNext           : true,
                    targetId             : 'target'
                }
            });

        DomAccess.getElement    = id => ({parent, target})[id] || null;
        DomAccess.getLayoutRect = element => ({height: element === parent ? 800 : 300});

        try {
            register(firstProperty);
            resize.start(path, {clientY: 300}, 'sheet-zone');
            expect(resize.apply({clientY: 240})).toBe(360);
            expect(style.getPropertyValue(firstProperty)).toBe('360px');
            expect(style.getPropertyValue('height')).toBe('410px');
            expect(style.getPropertyValue('flex')).toBe('1 1 auto');

            register(secondProperty);
            expect(style.getPropertyValue(firstProperty), 'refresh restores the first property to absence').toBe('');
            expect(style.getPropertyValue(secondProperty), 'refresh replays the last pointer frame').toBe('360px');
            expect(style.getPropertyPriority(secondProperty)).toBe('');

            style.setProperty('height', '420px', 'important');
            style.setProperty('flex', '1 0 auto');

            const terminal = resize.finish({clientY: 220});

            expect(terminal).toMatchObject({axis: 'height', size: 380, targetId: 'target'});
            expect(resize.settle({dragZoneId: 'sheet-zone', generation: terminal.generation, restore: true, targetId: 'target'})).toBe(true);
            expect(style.getPropertyValue(secondProperty)).toBe('300px');
            expect(style.getPropertyPriority(secondProperty)).toBe('important');
            expect(style.getPropertyValue('height')).toBe('420px');
            expect(style.getPropertyPriority('height')).toBe('important');
            expect(style.getPropertyValue('flex')).toBe('1 0 auto');

            register('--invalid name');
            resize.start(path, {clientY: 300}, 'sheet-zone');
            expect(resize.apply({clientY: 240})).toBe(360);
            expect(style.getPropertyValue('--invalid name')).toBe('');
            expect(style.getPropertyValue('height')).toBe('360px');
            expect(resize.cancel()).toBe(true);
            expect(style.getPropertyValue('height')).toBe('420px');
            expect(style.getPropertyPriority('height')).toBe('important')
        } finally {
            DomAccess.getElement    = originalGetElement;
            DomAccess.getLayoutRect = originalGetLayoutRect
        }
    });

    test('the terminal reports the release velocity of the timed frames inside the window, positive while growing', () => {
        let {resize} = createState();

        // resizeNext: the pointer moving left grows the target, 30px in 30ms
        resize.apply({clientX: 100, clientY: 0, timeStamp: 1000});
        resize.apply({clientX: 85,  clientY: 0, timeStamp: 1015});

        expect(resize.finish({clientX: 70, clientY: 0, timeStamp: 1030}).velocity).toBe(1);

        ({resize} = createState({axis: 'height', resizeNext: false}));

        // A frame older than the window measures nothing: only the last two count, 20px down in 10ms
        resize.apply({clientX: 0, clientY: 100, timeStamp: 1000});
        resize.apply({clientX: 0, clientY: 300, timeStamp: 1150});

        expect(resize.finish({clientX: 0, clientY: 320, timeStamp: 1160}).velocity).toBe(2);

        ({resize} = createState());

        // A pointer that rested past the window releases at 0, and untimed frames are not sampled
        resize.apply({clientX: 100, clientY: 0, timeStamp: 1000});
        resize.apply({clientX: 50,  clientY: 0});

        expect(resize.finish({clientX: 50, clientY: 0, timeStamp: 1200}).velocity).toBe(0)
    });

    test('a stroke that rests before its release measures 0', () => {
        const {resize} = createState({axis: 'height'});

        // 60px up in 16ms, then still for 79ms: the chord across the window read +0.632 and flung a resting drag
        resize.apply({clientX: 0, clientY: 422, timeStamp: 1000});
        resize.apply({clientX: 0, clientY: 362, timeStamp: 1016});
        resize.apply({clientX: 0, clientY: 362, timeStamp: 1050});
        resize.apply({clientX: 0, clientY: 362, timeStamp: 1080});

        expect(resize.finish({clientX: 0, clientY: 362, timeStamp: 1095}).velocity).toBe(0)
    });

    test('a stroke that reverses before its release measures only its last direction', () => {
        const {resize} = createState({axis: 'height'});

        // 100px up, then 50px down over the last 70ms: the chord read +0.556 and flung against the release
        resize.apply({clientX: 0, clientY: 422, timeStamp: 1000});
        resize.apply({clientX: 0, clientY: 322, timeStamp: 1020});
        resize.apply({clientX: 0, clientY: 350, timeStamp: 1055});

        expect(resize.finish({clientX: 0, clientY: 372, timeStamp: 1090}).velocity).toBeCloseTo(-50 / 70, 6)
    });

    test('release jitter inside the slop neither ends a stroke nor reverses it', () => {
        const {resize} = createState({axis: 'height'});

        // 52px up in 16ms, then 1px back as the finger lifts: the flick still measures its whole stroke
        resize.apply({clientX: 0, clientY: 422, timeStamp: 1000});
        resize.apply({clientX: 0, clientY: 400, timeStamp: 1008});
        resize.apply({clientX: 0, clientY: 370, timeStamp: 1016});

        expect(resize.finish({clientX: 0, clientY: 371, timeStamp: 1024}).velocity).toBeCloseTo(51 / 24, 6)
    });

    test('previous/horizontal math is symmetric and deferred mode computes without mutating', () => {
        let state = createState({axis: 'height', resizeNext: false});

        expect(state.resize.apply({clientX: 0, clientY: 160})).toBe(360);
        expect(state.style.getPropertyValue('height')).toBe('360px');

        state = createState({preview: false});

        expect(state.resize.finish({clientX: 180, clientY: 0})).toEqual({
            axis: 'width', size: 220, targetId: 'target-wrapper', velocity: 0
        });
        expect(state.style.getPropertyValue('width')).toBe('');
        expect(state.style.getPropertyValue('flex')).toBe('1 1 0%')
    });

    test('CSS min/max bounds clamp both live preview and terminal output', () => {
        const {resize, style} = createState();

        Object.assign(resize.state, {minSize: 180, maxSize: 420});

        expect(resize.apply({clientX: 500, clientY: 0})).toBe(180);
        expect(style.getPropertyValue('width')).toBe('180px');

        expect(resize.finish({clientX: -500, clientY: 0})).toEqual({
            axis: 'width', size: 420, targetId: 'target-wrapper', velocity: 0
        });
        expect(style.getPropertyValue('width')).toBe('420px')
    });

    test('worker settlement keeps accepted pixels, restores rejected pixels, and rejects stale generations', () => {
        let state = createState({awaitWorkerSettlement: true}),
            terminal;

        terminal = state.resize.finish({clientX: 190, clientY: 0});

        expect(terminal).toEqual({
            axis      : 'width',
            generation: 1,
            size      : 210,
            targetId  : 'target-wrapper',
            velocity  : 0
        });
        expect(state.style.getPropertyValue('width')).toBe('210px');
        expect(state.resize.settle({
            dragZoneId: 'splitter-zone',
            generation: 2,
            restore   : true,
            targetId  : 'target-wrapper'
        }), 'a stale verdict cannot touch the current terminal').toBe(false);
        expect(state.style.getPropertyValue('width')).toBe('210px');
        expect(state.resize.settle({
            dragZoneId: 'splitter-zone',
            generation: 1,
            restore   : true,
            targetId  : 'target-wrapper'
        })).toBe(true);
        expect(state.style.getPropertyValue('width')).toBe('');
        expect(state.style.getPropertyValue('flex')).toBe('1 1 0%');
        expect(state.resize.pendingTerminal).toBeNull();

        state    = createState({awaitWorkerSettlement: true});
        terminal = state.resize.finish({clientX: 180, clientY: 0});

        expect(state.resize.settle({
            dragZoneId: 'splitter-zone',
            generation: terminal.generation,
            targetId  : 'target-wrapper'
        })).toBe(true);
        expect(state.style.getPropertyValue('width'), 'acceptance retains terminal pixels until projection owns them')
            .toBe('220px');
        expect(state.resize.pendingTerminal).toBeNull()
    });

    for (const [action, resizeConfig] of [['replaces', {axis: 'width', targetId: 'retired-target'}], ['cancels', null]]) {
        test(`a stale handshake recovers a recreated root and never ${action} the active resize`, () => {
            const {resize, style} = createState(),
                  active          = resize.state,
                  addon           = createAddonContext({dragResize: resize, gestureId: 2, offsetX: 12, zoneRegistrations: {}}),
                  path            = [{id: 'recreated-root'}];

            resize.gesture = {dragZoneId: 'splitter-zone', clientX: 100, clientY: 0};
            resize.createState = () => null; // A retired target has no measurable DOM node.
            resize.apply({clientX: 150, clientY: 0});
            expect(style.getPropertyValue('width')).toBe('250px');

            expect(DragDrop.prototype.setConfigs.call(addon, {
                dragElementRootId: path[0].id, dragZoneId: 'splitter-zone', gestureId: 1, offsetX: 99, resizeConfig
            })).toEqual({boundaryContainerRect: null});
            expect(DragDrop.prototype.resolveDragZoneId.call(addon, path)).toBe('splitter-zone');
            expect(resize.resolve(path)).toBeNull();
            expect(resize.state).toBe(active);
            expect(style.getPropertyValue('width')).toBe('250px');
            expect(addon.offsetX).toBe(12)
        })
    }

    test('a cancelled handshake cannot displace the newer owner of a reused root', () => {
        const addon = createAddonContext({dragCancelled: true, gestureId: 2, zoneRegistrations: {'reused-root': 'new-zone'}});
        DragDrop.prototype.setConfigs.call(addon, {dragElementRootId: 'reused-root', dragZoneId: 'old-zone', gestureId: 2});
        expect(DragDrop.prototype.resolveDragZoneId.call(addon, [{id: 'reused-root'}])).toBe('new-zone')
    });

    test('the handshake answers where the fixed proxy\'s origin lies, before that proxy exists', () => {
        const addon    = createAddonContext({dragElementRootId: null, dragZoneId: null, zoneRegistrations: {}}),
              original = DomAccess.getFixedOrigin;

        // What iOS Safari reads with the page pinch-zoomed to 2.4x
        DomAccess.getFixedOrigin = subject => subject ? {x: 0, y: 0} : {x: -141, y: -239};

        try {
            expect(DragDrop.prototype.setConfigs.call(addon, {dragElementRootId: 'root', dragZoneId: 'zone'}))
                .toEqual({boundaryContainerRect: null, fixedOrigin: {x: -141, y: -239}})
        } finally {
            DomAccess.getFixedOrigin = original
        }
    });

    test('a same-gesture registration replaces a retired target and replays the latest pointer frame', () => {
        const
            first             = createState(),
            replacementStyle  = createStyle({flex: '1 1 0%'}),
            replacementTarget = {style: replacementStyle};

        first.resize.apply({clientX: 150, clientY: 0});
        first.resize.gesture = {
            clientX      : 100,
            clientY      : 0,
            dragZoneId   : 'splitter-zone',
            latestClientX: 180,
            latestClientY: 0
        };
        first.resize.createState = config => ({
            ...first.resize.state,
            axis         : config.axis,
            dragZoneId   : config.dragZoneId,
            lastSize     : 300,
            originalStyle: {
                flex : {priority: '', value: '1 1 0%'},
                width: {priority: '', value: ''}
            },
            parentId       : config.parentId,
            startCoordinate: 100,
            startSize      : 300,
            target         : replacementTarget,
            targetId       : config.targetId
        });

        first.resize.register({
            dragElementRootId: 'splitter-root',
            dragZoneId       : 'splitter-zone',
            resizeConfig     : {
                axis      : 'width',
                parentId  : 'current-parent',
                preview   : true,
                resizeNext: true,
                targetId  : 'current-target'
            }
        });

        expect(first.style.getPropertyValue('width'), 'the retired target regains its original authority').toBe('');
        expect(first.style.getPropertyValue('flex')).toBe('1 1 0%');
        expect(first.resize.state.targetId).toBe('current-target');
        expect(replacementStyle.getPropertyValue('width'), 'the latest frame is replayed on the current target')
            .toBe('220px')
    });

    test('createState derives pixel bounds from the target computed style', () => {
        const originalGetElement       = Neo.main.DomAccess.getElement,
              originalGetLayoutRect    = Neo.main.DomAccess.getLayoutRect,
              originalGetComputedStyle = globalThis.getComputedStyle,
              parent                   = {},
              target                   = {style: createStyle({flex: '1 1 0%'})};

        Neo.main.DomAccess.getElement = id => id === 'parent' ? parent : target;
        Neo.main.DomAccess.getLayoutRect = element => element === parent
            ? {width: 600, height: 400}
            : {width: 300, height: 200};
        globalThis.getComputedStyle = () => ({
            getPropertyValue: key => ({'min-width': '120px', 'max-width': '440px'})[key] || 'none'
        });

        try {
            const state = new Resize().createState({
                axis        : 'width',
                parentId    : 'parent',
                preview     : true,
                resizeNext  : true,
                splitterSize: 6,
                targetId    : 'target'
            }, {clientX: 100});

            expect(state.minSize).toBe(120);
            expect(state.maxSize).toBe(440)
        } finally {
            Neo.main.DomAccess.getElement    = originalGetElement;
            Neo.main.DomAccess.getLayoutRect = originalGetLayoutRect;
            originalGetComputedStyle === undefined
                ? delete globalThis.getComputedStyle
                : globalThis.getComputedStyle = originalGetComputedStyle
        }
    });

    test('createState resolves percentage bounds against the parent layout axis', () => {
        const originalGetElement       = Neo.main.DomAccess.getElement,
              originalGetLayoutRect    = Neo.main.DomAccess.getLayoutRect,
              originalGetComputedStyle = globalThis.getComputedStyle,
              parent                   = {},
              target                   = {style: createStyle({flex: '1 1 0%'})};

        Neo.main.DomAccess.getElement = id => id === 'parent' ? parent : target;
        Neo.main.DomAccess.getLayoutRect = element => element === parent
            ? {width: 800, height: 600}
            : {width: 240, height: 180};
        globalThis.getComputedStyle = () => ({
            getPropertyValue: key => ({'min-width': '120px', 'max-width': '50%'})[key] || 'none'
        });

        try {
            const state = new Resize().createState({
                axis        : 'width',
                parentId    : 'parent',
                preview     : true,
                resizeNext  : true,
                splitterSize: 6,
                targetId    : 'target'
            }, {clientX: 100});

            expect(state.minSize).toBe(120);
            expect(state.maxSize, '50% is half the 800px parent, not the literal number 50').toBe(400)
        } finally {
            Neo.main.DomAccess.getElement    = originalGetElement;
            Neo.main.DomAccess.getLayoutRect = originalGetLayoutRect;
            originalGetComputedStyle === undefined
                ? delete globalThis.getComputedStyle
                : globalThis.getComputedStyle = originalGetComputedStyle
        }
    });

    test('createState caps maxSize against the opposite sibling min bound without mutating the opposite sibling', () => {
        const originalGetElement       = Neo.main.DomAccess.getElement,
              originalGetLayoutRect    = Neo.main.DomAccess.getLayoutRect,
              originalGetComputedStyle = globalThis.getComputedStyle,
              parent                   = {},
              oppositeStyle            = createStyle({flex: '1 1 0%'}),
              opposite                 = {style: oppositeStyle},
              target                   = {style: createStyle({flex: '1 1 0%'})};

        Neo.main.DomAccess.getElement = id => ({opposite, parent, target})[id] || null;
        Neo.main.DomAccess.getLayoutRect = element => {
            if (element === parent)   return {width: 600, height: 400};
            if (element === opposite) return {width: 290, height: 400};
            return {width: 300, height: 400}
        };
        globalThis.getComputedStyle = element => ({
            getPropertyValue: key => {
                if (element === opposite && key === 'min-width') return '25%';
                if (element === target   && key === 'min-width') return '100px';
                return 'none'
            }
        });

        try {
            const resize = new Resize(),
                  state  = resize.createState({
                      axis           : 'width',
                      minSize        : 120,
                      oppositeId     : 'opposite',
                      oppositeMinSize: 160,
                      parentId       : 'parent',
                      preview        : true,
                      resizeNext     : true,
                      splitterSize   : 10,
                      targetId       : 'target'
                  }, {clientX: 300});

            resize.state = state;

            expect(state.minSize).toBe(120);
            expect(state.maxSize, 'pair span (300 + 290) minus max(25% of 600 = 150, 160) = 430').toBe(430);
            expect(state.counter).toBeNull();

            expect(resize.apply({clientX: -200, clientY: 0})).toBe(430);
            expect(target.style.getPropertyValue('width')).toBe('430px');
            expect(oppositeStyle.getPropertyValue('width')).toBe('');
            expect(oppositeStyle.getPropertyValue('flex')).toBe('1 1 0%')
        } finally {
            Neo.main.DomAccess.getElement    = originalGetElement;
            Neo.main.DomAccess.getLayoutRect = originalGetLayoutRect;
            originalGetComputedStyle === undefined
                ? delete globalThis.getComputedStyle
                : globalThis.getComputedStyle = originalGetComputedStyle
        }
    });

    test('deferred proxy mode clamps dragProxyElement position to the resize [minSize, maxSize] window', () => {
        const {resize} = createState({preview: false}),
              proxyEl  = {
                  getBoundingClientRect: () => ({height: 400, width: 10}),
                  style                : {}
              },
              addon    = createAddonContext({
                  allowOverdrag         : false,
                  alwaysFireDragMove    : false,
                  boundaryContainerRect : {bottom: 400, left: 0, right: 600, top: 0},
                  dragCancelled         : false,
                  dragProxyElement      : proxyEl,
                  dragProxyRect         : {height: 400, width: 10},
                  dragResize            : resize,
                  isWindowDragging      : false,
                  moveHorizontal        : true,
                  moveVertical          : false,
                  offsetX               : 5,
                  offsetY               : 0,
                  scrollContainerElement: null
              });

        Object.assign(resize.state, {
            maxSize        : 420,
            minSize        : 150,
            resizeNext     : true,
            startCoordinate: 300,
            startSize      : 300
        });

        DragDrop.prototype.onDragMove.call(addon, {
            detail: {
                clientX      : 550,
                clientY      : 200,
                originalEvent: {screenX: 550, screenY: 200}
            }
        });

        expect(resize.state.lastSize).toBe(150);
        expect(proxyEl.style.left, 'stops at 300 + (300 - 150) - 5 = 445px instead of following pointer to 545px')
            .toBe('445px');

        DragDrop.prototype.onDragMove.call(addon, {
            detail: {
                clientX      : 100,
                clientY      : 200,
                originalEvent: {screenX: 100, screenY: 200}
            }
        });

        expect(resize.state.lastSize).toBe(420);
        expect(proxyEl.style.left, 'stops at 300 + (300 - 420) - 5 = 175px instead of following pointer to 95px')
            .toBe('175px')
    });

    test('cancel restores exact inline authority and a live move emits no App-Worker frame', () => {
        const {resize, style} = createState(),
              addon           = createAddonContext({dragResize: resize}),
              sent            = [],
              originalSend    = DomEvents.sendMessageToApp;

        Object.assign(addon, {
            alwaysFireDragMove    : false,
            boundaryContainerRect : null,
            dragCancelled         : false,
            dragProxyElement      : null,
            dragProxyRect         : null,
            isWindowDragging      : false,
            scrollContainerElement: null
        });

        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            DragDrop.prototype.onDragMove.call(addon, {
                detail: {
                    clientX      : 180,
                    clientY      : 0,
                    originalEvent: {screenX: 180, screenY: 0}
                }
            });

            expect(style.getPropertyValue('width')).toBe('220px');
            expect(sent, 'main-thread resize frames never cross into the App Worker').toEqual([]);
            expect(resize.cancel()).toBe(true);
            expect(style.getPropertyValue('width')).toBe('');
            expect(style.getPropertyValue('flex')).toBe('1 1 0%')
        } finally {
            DomEvents.sendMessageToApp = originalSend
        }
    })
});

test.describe('Neo.main.addon.DragDrop — the zone registry teardown contract', () => {
    test('unregisterZone removes by root key AND sweeps by zone id — a wrong root key cannot strand entries', () => {
        const addon = createAddonContext({zoneRegistrations: {}});

        DragDrop.prototype.registerZone.call(addon, {dragElementRootId: 'root-a', dragZoneId: 'zone-a'});
        DragDrop.prototype.registerZone.call(addon, {dragElementRootId: 'root-b', dragZoneId: 'zone-a'});

        // The wrapping-zone destroy shape: a WRONG root key with the correct zone id.
        // The sweep must still clear every registration pointing at the zone — a stale id
        // resolving to a destroyed zone is strictly worse than a zoneless resolve.
        DragDrop.prototype.unregisterZone.call(addon, {dragElementRootId: 'wrapper-never-registered', dragZoneId: 'zone-a'});

        expect(addon.zoneRegistrations).toEqual({})
    });

    test('registerZone guards partial data; unregisterZone by root key removes just that registration', () => {
        const addon = createAddonContext({zoneRegistrations: {}});

        DragDrop.prototype.registerZone.call(addon, {dragElementRootId: 'root-a', dragZoneId: 'zone-a'});
        DragDrop.prototype.registerZone.call(addon, {dragElementRootId: 'root-b'}); // partial: no zone id — ignored
        DragDrop.prototype.unregisterZone.call(addon, {dragElementRootId: 'root-a', dragZoneId: 'zone-a'});

        expect(addon.zoneRegistrations).toEqual({})
    });

    test('resolveDragZoneId walks the event path to the first registered root', () => {
        const addon = createAddonContext({zoneRegistrations: {'root-outer': 'zone-outer', 'root-inner': 'zone-inner'}});

        expect(DragDrop.prototype.resolveDragZoneId.call(addon, [{id: 'leaf'}, {id: 'root-inner'}, {id: 'root-outer'}])).toBe('zone-inner');
        expect(DragDrop.prototype.resolveDragZoneId.call(addon, [{id: 'unregistered'}])).toBeNull();
        expect(DragDrop.prototype.resolveDragZoneId.call(addon, null)).toBeNull()
    });

    test('resize registration resolves by the same root and is swept by zone identity', () => {
        const addon = createAddonContext({dragResize: new Resize(), zoneRegistrations: {}});

        DragDrop.prototype.registerZone.call(addon, {
            dragElementRootId: 'splitter-root',
            dragZoneId       : 'splitter-zone',
            resizeConfig     : {axis: 'width', targetId: 'target-wrapper'}
        });

        expect(addon.dragResize.resolve([{id: 'splitter-root'}])).toMatchObject({
            axis      : 'width',
            dragZoneId: 'splitter-zone',
            targetId  : 'target-wrapper'
        });

        DragDrop.prototype.unregisterZone.call(addon, {
            dragElementRootId: 'wrong-root',
            dragZoneId       : 'splitter-zone'
        });

        expect(addon.dragResize.registrations).toEqual({});
        expect(addon.zoneRegistrations).toEqual({})
    })
});

test.describe('Neo.main.addon.DragDrop — dock sort-first boundary motion (#17926)', () => {
    test('a sort-first move can leave the toolbar and keep following the pointer inside the workspace boundary', () => {
        const originalSend = DomEvents.sendMessageToApp,
              sent         = [];

        const createAddon = boundaryContainerRect => createAddonContext({
            allowOverdrag       : false,
            alwaysFireDragMove  : true,
            boundaryContainerRect,
            dragCancelled       : false,
            dragProxyElement    : {
                getBoundingClientRect: () => ({height: 20, width: 80}),
                style                : {}
            },
            dragProxyRect   : {height: 20, width: 80},
            dragZoneId      : 'dock-tab-sort-zone',
            getEventData    : event => ({clientX: event.detail.clientX, clientY: event.detail.clientY}),
            isWindowDragging: false,
            moveHorizontal  : true,
            moveVertical    : true,
            offsetX         : 5,
            offsetY         : 5
        });
        const move = (addon, clientY) => DragDrop.prototype.onDragMove.call(addon, {
            detail: {
                clientX      : 45,
                clientY,
                originalEvent: {screenX: 45, screenY: clientY}
            }
        });

        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            const toolbarBound = createAddon({bottom: 40, left: 0, right: 240, top: 0});

            // The user sorts inside the strip first, then exits it on a later frame.
            move(toolbarBound, 20);
            move(toolbarBound, 200);

            expect(sent.map(frame => frame.proxyRect.top)).toEqual([15, 20]);

            sent.length = 0;

            const workspaceBound = createAddon({bottom: 400, left: 0, right: 800, top: 0});

            move(workspaceBound, 20);
            move(workspaceBound, 200);

            // Same gesture, same non-overdrag policy: the workspace boundary keeps the proxy at
            // the pointer instead of parking it at the source toolbar's edge.
            expect(sent.map(frame => frame.proxyRect.top)).toEqual([15, 195]);
            expect(sent.at(-1)).toMatchObject({clientY: 200, type: 'drag:move'})
        } finally {
            DomEvents.sendMessageToApp = originalSend
        }
    })
});

/**
 * @summary Escape reaches a drag wherever the keyboard focus is. The gesture owner cancels its own drag as
 * before; a window without a gesture of its own (the vessel or the target of a cross-window drag) asks the
 * App Worker, which asks the owner through `cancelDrag`.
 */
test.describe('Neo.main.addon.DragDrop — Escape across windows', () => {
    let originalKeyData, originalSend, sent;

    test.beforeEach(() => {
        originalKeyData = DomEvents.getKeyboardEventData;
        originalSend    = DomEvents.sendMessageToApp;
        sent            = [];

        DomEvents.getKeyboardEventData = event => ({key: event.key});
        DomEvents.sendMessageToApp     = data  => sent.push(data)
    });

    test.afterEach(() => {
        DomEvents.getKeyboardEventData = originalKeyData;
        DomEvents.sendMessageToApp     = originalSend
    });

    test('Escape in a window without its own gesture asks the App Worker once to cancel a cross-window one', () => {
        let prevented = false;

        const addon = createAddonContext({dragCancelled: false, dragZoneId: null});

        DragDrop.prototype.onKeyDown.call(addon, {key: 'Escape', preventDefault: () => {prevented = true}});
        DragDrop.prototype.onKeyDown.call(addon, {key: 'Enter',  preventDefault: () => {prevented = true}});

        expect(sent).toEqual([{crossWindow: true, key: 'Escape', type: 'drag:cancel'}]);
        expect(prevented, 'a window that owns no gesture leaves Escape to its own UI').toBe(false)
    });

    test('the gesture owner still cancels its own drag on Escape, once', () => {
        let prevented = 0;

        const
            addon = createAddonContext({dragCancelled: false, dragZoneId: 'zone-a'}),
            event = {key: 'Escape', preventDefault: () => prevented++};

        DragDrop.prototype.onKeyDown.call(addon, event);
        DragDrop.prototype.onKeyDown.call(addon, event);

        expect(sent).toEqual([{dragZoneId: 'zone-a', key: 'Escape', type: 'drag:cancel'}]);
        expect(addon.dragCancelled).toBe(true);
        expect(prevented, 'only the Escape that cancelled keeps its default from the page').toBe(1)
    });

    test('cancelDrag cancels the gesture this window owns, once; without one it sends nothing', () => {
        let resizeCancels = 0;

        const
            owner = createAddonContext({dragCancelled: false, dragResize: {cancel: () => resizeCancels++}, dragZoneId: 'zone-a'}),
            idle  = createAddonContext({dragCancelled: false, dragZoneId: null});

        DragDrop.prototype.cancelDrag.call(owner);
        DragDrop.prototype.cancelDrag.call(owner);
        DragDrop.prototype.cancelDrag.call(idle);

        expect(sent).toEqual([{dragZoneId: 'zone-a', type: 'drag:cancel'}]);
        expect(owner.dragCancelled).toBe(true);
        expect(resizeCancels).toBe(1);
        expect(idle.dragCancelled).toBe(false)
    })
});

test('a popup Escape from a retired gesture cannot cancel a newer source drag', () => {
    const source = {dragZoneId: 'window-zone', gestureId: 2};
    expect(DragDrop.prototype.cancelDrag.call(source, {gestureId: 1, key: 'Escape'})).toBe(false);
    expect(source.dragCancelled).toBeUndefined()
});

/**
 * @summary A re-render can replace the pressed node inside the sensor's start delay; the sensor then
 * dispatches `drag:start` on `document`, and the addon must read the press from `detail`.
 */
test.describe('Neo.main.addon.DragDrop — a drag start whose pressed node a re-render replaced', () => {
    const
        rectOf      = (left, top, width, height) => () => ({height, left, top, width}),
        toolbar     = {id: 'neo-tab-header-toolbar-4'},
        createAddon = () => createAddonContext({
            dragResize       : null,
            zoneRegistrations: {'neo-tab-header-toolbar-4': 'neo-dock-tab-sortzone-4'}
        }),
        start = (addon, event) => {
            const
                sent         = [],
                activeDoc    = globalThis.document,
                originalSend = DomEvents.sendMessageToApp;

            globalThis.document        = documentRef;
            DomEvents.sendMessageToApp = data => sent.push(data);

            try {
                DragDrop.prototype.onDragStart.call(addon, event)
            } finally {
                globalThis.document        = activeDoc;
                DomEvents.sendMessageToApp = originalSend
            }

            return sent
        };

    test('dispatched from document, it measures the replacement node and resolves the zone from the press path', () => {
        const
            pressed     = {getBoundingClientRect: rectOf(0, 0, 0, 0), id: 'neo-tab-header-button-17', isConnected: false},
            replacement = {getBoundingClientRect: rectOf(1100, 121, 48, 32), id: 'neo-tab-header-button-17', isConnected: true},
            addon       = createAddon();

        documentRef.getElementById = id => id === replacement.id ? replacement : null;

        let sent;

        try {
            sent = start(addon, {
                composedPath: () => [documentRef, windowRef],
                detail      : {
                    clientX      : 1112,
                    clientY      : 131,
                    element      : pressed,
                    originalEvent: {composedPath: () => [pressed, toolbar], target: pressed, timeStamp: 0, type: 'mousedown'},
                    path         : [pressed, toolbar]
                },
                target: documentRef
            })
        } finally {
            delete documentRef.getElementById
        }

        expect(addon.dragZoneId).toBe('neo-dock-tab-sortzone-4');
        expect(addon.dragProxyRect).toEqual({height: 32, left: 1100, top: 121, width: 48});
        expect([addon.offsetX, addon.offsetY]).toEqual([12, 10]);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({dragZoneId: 'neo-dock-tab-sortzone-4', type: 'drag:start'});
        expect(sent[0].path.map(node => node.id), 'the App routes drag:start by this path').toEqual(['neo-tab-header-button-17', 'neo-tab-header-toolbar-4']);
        expect(sent[0].path[0].isConnected, 'the App sizes its proxy from the live replacement').toBe(true)
    });

    test('dispatched on the connected node, it keeps the dispatch target and path', () => {
        const
            pressed = {getBoundingClientRect: rectOf(40, 8, 60, 30), id: 'neo-tab-header-button-3', isConnected: true},
            moved   = {id: 'neo-tab-header-toolbar-9'},
            addon   = createAddon();

        addon.zoneRegistrations = {'neo-tab-header-toolbar-9': 'neo-dock-tab-sortzone-9'};

        const sent = start(addon, {
            detail: {
                clientX      : 50,
                clientY      : 20,
                element      : pressed,
                originalEvent: {composedPath: () => [pressed, toolbar], target: pressed, timeStamp: 0, type: 'mousedown'},
                path         : [pressed, toolbar]
            },
            path  : [pressed, moved],
            target: pressed
        });

        expect(addon.dragZoneId, 'the live ancestors, not the press path, own a connected node').toBe('neo-dock-tab-sortzone-9');
        expect([addon.offsetX, addon.offsetY]).toEqual([10, 12]);
        expect(sent[0].path.map(node => node.id)).toEqual(['neo-tab-header-button-3', 'neo-tab-header-toolbar-9'])
    })
});

/**
 * @summary The one Pointer sensor behind the addon: the former mouse names still reach it, and a
 * captured stream, which names the document root, is serialized as what lies under the pointer.
 */
test.describe('Neo.main.addon.DragDrop — the Pointer sensor surface', () => {
    const
        root    = {classList: [], id: 'root'},
        hit     = {classList: ['drop-zone'], id: 'hit'},
        parent  = {classList: [], id: 'hit-parent'},
        pressed = {classList: ['neo-draggable'], id: 'pressed'},
        // a captured pointer event: retargeted to the document root, whatever is under the pointer
        captured = type => ({composedPath: () => [root, documentRef, windowRef], target: root, timeStamp: 1, type}),
        sensorEvent = (type, eventPath) => ({
            detail: {clientX: 40, clientY: 30, eventPath, originalEvent: captured(type), path: [pressed]},
            path  : [pressed],
            target: pressed
        });

    test('the mouse names are aliases of the pointer truth, and mouseSensor stays an accessor', async () => {
        const sensor = {delay: 100, minDistance: 5},
              addon  = Object.create(DragDrop.prototype);

        Object.assign(addon, {pointerSensor: null, pointerSensorPromise: Promise.resolve(sensor)});

        expect(await addon.getPointerSensor()).toBe(sensor);
        expect(await addon.getMouseSensor(), 'the lazy construction is awaited through the old name too').toBe(sensor);

        addon.pointerSensor = sensor;

        expect(addon.mouseSensor).toBe(sensor);
        // a class field would be an own property shadowing the accessor with a permanent null
        expect(Object.hasOwn(addon, 'mouseSensor')).toBe(false);

        Object.assign(addon, {pointerSensor: null, pointerSensorPromise: null});

        expect(await addon.getMouseSensor(), 'a realm without a sensor fails closed').toBe(null)
    });

    test('a captured move is serialized with the hit-test target and path the sensor states', () => {
        const addon = createAddonContext(),
              data  = addon.getEventData(sensorEvent('pointermove', [hit, parent, windowRef]));

        expect(data.target.id).toBe('hit');
        expect(data.targetPath.map(node => node.id)).toEqual(['hit', 'hit-parent', undefined]);
        expect(data.path.map(node => node.id), 'path stays the drag:start dispatch path').toEqual(['pressed']);
        expect([data.clientX, data.clientY]).toEqual([40, 30])
    });

    test('an uncaptured move keeps the event\'s own target and path', () => {
        const addon = createAddonContext(),
              data  = addon.getEventData(sensorEvent('pointermove'));

        expect(data.target.id).toBe('root');
        expect(data.targetPath.map(node => node.id)).toEqual(['root', undefined, undefined])
    });

    test('a frame forwards the screen point the sensor states, not the event\'s fractional one', () => {
        const
            originalMoveTo = Neo.Main.windowMoveTo,
            originalSend   = DomEvents.sendMessageToApp,
            moved          = [],
            sent           = [],
            addon          = createAddonContext({dragCancelled: false, dragZoneId: 'zone-a', getEventData: () => ({}), offsetX: 20, offsetY: 10});

        Neo.Main.windowMoveTo      = async data => {moved.push(data); return true};
        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            addon.startWindowDrag({popupHeight: 240, popupName: 'tearout', popupWidth: 320});
            addon.onDragMove({
                detail: {originalEvent: {screenX: 500.93, screenY: 300.4}, screenX: 500, screenY: 300}
            })
        } finally {
            Neo.Main.windowMoveTo      = originalMoveTo;
            DomEvents.sendMessageToApp = originalSend
        }

        expect(moved).toEqual([{windowName: 'tearout', x: 480, y: 290}]);
        expect(sent[0]).toMatchObject({screenX: 500, screenY: 300, type: 'drag:move'})
    });

    test('a captured release drops on the zone under the pointer, not on the document root', () => {
        const
            originalSend = DomEvents.sendMessageToApp,
            sent         = [],
            addon        = createAddonContext({
                bodyCursorStyle   : null,
                dragCancelled     : false,
                dragResize        : null,
                dragZoneId        : 'zone-1',
                dropZoneIdentifier: {cls: ['drop-zone']},
                offsetX           : 0,
                offsetY           : 0,
                resetDragState    : () => {}
            });

        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            addon.onDragEnd(sensorEvent('pointerup', [hit, parent, windowRef]))
        } finally {
            DomEvents.sendMessageToApp = originalSend
        }

        expect(sent.map(data => data.type)).toEqual(['drag:end', 'drop']);
        expect(sent[0].isDrop).toBe(true);
        expect(sent[1].path.map(node => node.id), 'the App routes the drop by this path').toEqual(['hit', 'hit-parent', undefined]);
        expect(sent[1].target.id).toBe('hit');
        expect(sent[1].dragZoneId).toBe('zone-1')
    });

    test('a captured pointercancel over a drop zone emits drag:cancel, cancels active resize, and commits no drop', () => {
        let cancelCalls = 0,
            finishCalls = 0,
            resetCalls  = 0;

        const
            originalSend = DomEvents.sendMessageToApp,
            sent         = [],
            addon        = createAddonContext({
                bodyCursorStyle   : null,
                dragCancelled     : false,
                dragResize        : {cancel: () => cancelCalls++, finish: () => {finishCalls++; return {axis: 'width', generation: 1, size: 320, targetId: 'pane-1'}}},
                dragZoneId        : 'zone-1',
                dropZoneIdentifier: {cls: ['drop-zone']},
                offsetX           : 0,
                offsetY           : 0,
                resetDragState    : () => {resetCalls++}
            });

        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            addon.onDragEnd(sensorEvent('pointercancel', [hit, parent, windowRef]))
        } finally {
            DomEvents.sendMessageToApp = originalSend
        }

        expect(sent.map(data => data.type)).toEqual(['drag:cancel']);
        expect(sent[0]).toMatchObject({clientX: 40, clientY: 30, dragZoneId: 'zone-1', type: 'drag:cancel'});
        expect(sent[0].target.id).toBe('hit');
        expect(cancelCalls, 'active resize is cancelled rather than finished').toBe(1);
        expect(finishCalls).toBe(0);
        expect(addon.dragCancelled).toBe(true);
        expect(resetCalls).toBe(1)
    });

    test('a zoneless pointercancel cancels active resize and emits drag:cancel without dropping', () => {
        let cancelCalls = 0,
            finishCalls = 0;

        const
            originalSend = DomEvents.sendMessageToApp,
            sent         = [],
            addon        = createAddonContext({
                bodyCursorStyle   : null,
                dragCancelled     : false,
                dragResize        : {cancel: () => cancelCalls++, finish: () => {finishCalls++; return null}},
                dragZoneId        : null,
                dropZoneIdentifier: {cls: ['drop-zone']},
                offsetX           : 0,
                offsetY           : 0,
                resetDragState    : () => {}
            });

        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            addon.onDragEnd(sensorEvent('pointercancel', [hit, parent, windowRef]))
        } finally {
            DomEvents.sendMessageToApp = originalSend
        }

        expect(sent.map(data => data.type)).toEqual(['drag:cancel']);
        expect(sent[0].dragZoneId).toBeNull();
        expect(cancelCalls).toBe(1);
        expect(finishCalls).toBe(0)
    });

    test('a lost-release pointermove terminal still commits drag:end and drop', () => {
        let finishCalls = 0;

        const
            originalSend = DomEvents.sendMessageToApp,
            sent         = [],
            addon        = createAddonContext({
                bodyCursorStyle   : null,
                dragCancelled     : false,
                dragResize        : {cancel: () => {}, finish: () => {finishCalls++; return null}},
                dragZoneId        : 'zone-1',
                dropZoneIdentifier: {cls: ['drop-zone']},
                offsetX           : 0,
                offsetY           : 0,
                resetDragState    : () => {}
            });

        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            addon.onDragEnd(sensorEvent('pointermove', [hit, parent, windowRef]))
        } finally {
            DomEvents.sendMessageToApp = originalSend
        }

        expect(sent.map(data => data.type)).toEqual(['drag:end', 'drop']);
        expect(finishCalls).toBe(1)
    });

    test('drag:end states where the proxy belongs after the last move, with no proxy in the DOM', () => {
        const
            originalSend = DomEvents.sendMessageToApp,
            sent         = [],
            drop         = config => {
                const addon = createAddonContext({
                    allowOverdrag        : false,
                    bodyCursorStyle      : null,
                    boundaryContainerRect: {bottom: 460, left: 0, right: 900, top: 0},
                    dragCancelled        : false,
                    dragProxyElement     : null,
                    dragProxyRect        : {height: 40, width: 200},
                    dragResize           : null,
                    dragZoneId           : 'zone-1',
                    lastClientX          : 300,
                    lastClientY          : 200,
                    offsetX              : 20,
                    offsetY              : 10,
                    ...config
                });

                addon.onDragEnd(sensorEvent('pointerup', [hit, parent, windowRef]));

                return sent.pop().proxyPosition
            };

        DomEvents.sendMessageToApp = data => sent.push(data);

        try {
            expect(drop()).toEqual({left: 280, top: 190});
            expect(drop({lastClientX: 890, lastClientY: 455}), 'clamped like the proxy').toEqual({left: 700, top: 420});
            expect(drop({allowOverdrag: true, lastClientX: 890, lastClientY: 455})).toEqual({left: 870, top: 445})
        } finally {
            DomEvents.sendMessageToApp = originalSend
        }
    });

    test('setDragProxyElement syncs a mid-gesture mounted proxy to the latest clamped pointer coordinates (#22153)', () => {
        const
            frames       = [],
            originalSend = DomEvents.sendMessageToApp,
            proxyEl      = {
                getBoundingClientRect: () => ({height: 360, width: 200}),
                style                : {left: '100px', top: '80px'}
            },
            addon        = createAddonContext({
                allowOverdrag         : false,
                alwaysFireDragMove    : true,
                boundaryContainerRect : {bottom: 460, left: 90, right: 900, top: 70},
                clientX               : 120,
                clientY               : 95,
                dragCancelled         : false,
                dragProxyElement      : null,
                dragProxyRect         : {height: 360, left: 100, top: 80, width: 200},
                dragResize            : null,
                dragZoneId            : 'zone-col',
                gestureId             : 13,
                getEventData          : () => ({}),
                isWindowDragging      : false,
                lastClientX           : 120,
                lastClientY           : 95,
                moveHorizontal        : true,
                moveVertical          : false,
                offsetX               : 20,
                offsetY               : 15,
                scrollContainerElement: null
            });

        documentRef.getElementById = id => id === 'proxy-1' ? proxyEl : null;
        DomEvents.sendMessageToApp = frame => frames.push(frame);

        try {
            addon.onDragMove({
                detail: {clientX: 460, clientY: 40, originalEvent: {screenX: 460, screenY: 40}}
            });

            expect(addon.clientX, 'scrollContainer baseline stays untouched').toBe(120);
            expect(addon.lastClientX).toBe(460);
            expect(proxyEl.style.left, 'proxy not mounted yet').toBe('100px');

            addon.setDragProxyElement({id: 'proxy-1'});

            expect(proxyEl.style.left).toBe('440px');
            expect(proxyEl.style.top, 'moveVertical: false keeps initial slot top').toBe('80px');
            expect(frames.map(frame => frame.proxyRect), 'ordinary proxies only reposition on bind').toEqual([null])
        } finally {
            delete documentRef.getElementById;
            DomEvents.sendMessageToApp = originalSend
        }
    });

    test('only the live boundary proxy publishes the last stationary move with its measured bounds once', () => {
        const sent  = [], saved = DomEvents.sendMessageToApp, previousLookup = documentRef.getElementById,
              proxy = {style: {}, getBoundingClientRect: () => ({left: 1400, top: 100, width: 140, height: 32})},
              addon = createAddonContext({
                  alwaysFireDragMove: true, dragZoneId: 'tabs', gestureId: 7, dragProxyElement: null,
                  getEventData      : event => ({clientX: event.detail.clientX, clientY: event.detail.clientY}),
                  moveHorizontal    : true, moveVertical: true, offsetX: 20, offsetY: 10
              });
        DomEvents.sendMessageToApp = data => sent.push(data);
        documentRef.getElementById = () => proxy;
        try {
            for (const x of [1150, 1420]) {
                addon.onDragMove({detail: {clientX: x, clientY: 110, screenX: x+40, screenY: 150}})
            }
            expect(sent.map(frame => frame.proxyRect)).toEqual([null, null]);
            addon.setDragProxyElement({id: 'stale', gestureId: 6});
            expect(addon.dragProxyElement).toBeNull();
            addon.setDragProxyElement({id: 'live', gestureId: 7});
            expect(sent[2]).toMatchObject({
                type     : 'drag:move', dragZoneId: 'tabs', clientX: 1420, clientY: 110, screenX: 1460, screenY: 150,
                proxyRect: {left: 1400, top: 100, width: 140, height: 32}
            });
            addon.setDragProxyElement({id: 'live', gestureId: 7});
            expect(sent).toHaveLength(3);
            addon.dragProxyElement = null;
            addon.onDragMove({detail: {clientX: 1430, clientY: 110}});
            addon.dragCancelled = true;
            addon.setDragProxyElement({id: 'cancelled', gestureId: 7});
            expect(addon.dragProxyElement).toBeNull();
            addon.resetDragState();
            addon.setDragProxyElement({id: 'completed', gestureId: 7});
            expect(addon.dragProxyElement).toBeNull();
            addon.setDragProxyElement({id: 'completed'});
            expect(addon.dragProxyElement, 'a proxy without a gesture of its own must not join the next one').toBeNull();
            expect(sent).toHaveLength(4)
        } finally {
            DomEvents.sendMessageToApp = saved;
            if (previousLookup) documentRef.getElementById = previousLookup;
            else delete documentRef.getElementById
        }
    });

    test('scrollContainer uses the configured edge band, and 0 suppresses edge auto-scroll while keeping scroll compensation (#25122)', () => {
        const
            el    = {scrollLeft: 0, scrollTop: 0},
            rect  = {bottom: 458, left: 0, right: 400, top: 0},
            addon = createAddonContext({
                clientX               : 200,
                clientY               : 200,
                initialScrollLeft     : 0,
                initialScrollTop      : 0,
                scrollContainerElement: el,
                scrollContainerRect   : rect,
                scrollEdgeGapLeft     : 48,
                scrollEdgeGapTop      : 48,
                scrollFactorLeft      : 1,
                scrollFactorTop       : 1
            });

        // 30 px downward drag inside the 458 px interior (> 48 px from bottom): no scroll delta
        expect(DragDrop.prototype.scrollContainer.call(addon, {clientX: 200, clientY: 230}))
            .toEqual({clientX: 200, clientY: 230});
        expect(el).toEqual({scrollLeft: 0, scrollTop: 0});

        // Dragging inside the bottom 48 px band still scrolls and adds the scroll delta
        addon.clientY = 440;
        expect(DragDrop.prototype.scrollContainer.call(addon, {clientX: 200, clientY: 450}))
            .toEqual({clientX: 200, clientY: 460});
        expect(el.scrollTop).toBe(10);

        // Band 0 suppresses edge auto-scroll, but wheel-during-drag compensation still applies
        Object.assign(addon, {clientX: 200, clientY: 200, scrollEdgeGapLeft: 0, scrollEdgeGapTop: 0});
        el.scrollTop = 25;
        expect(DragDrop.prototype.scrollContainer.call(addon, {clientX: 200, clientY: 450}))
            .toEqual({clientX: 200, clientY: 475});
        expect(el.scrollTop).toBe(25);

        // Default 250 band still scrolls near the edge
        Object.assign(addon, {clientX: 200, clientY: 200, scrollEdgeGapLeft: 250, scrollEdgeGapTop: 250});
        el.scrollTop = 0;
        DragDrop.prototype.scrollContainer.call(addon, {clientX: 200, clientY: 300});
        expect(el.scrollTop).toBe(100);

        // Negative and non-finite bands clamp to 0 / fall back to 250
        Object.assign(addon, {clientX: 200, clientY: 200, scrollEdgeGapLeft: -10, scrollEdgeGapTop: NaN});
        el.scrollTop = 0;
        DragDrop.prototype.scrollContainer.call(addon, {clientX: 200, clientY: 300});
        expect(el.scrollTop, 'non-finite falls back to the 250 default').toBe(100);
        expect(el.scrollLeft, 'negative clamps to 0 and disables horizontal edge scroll').toBe(0)
    });

    test('resetDragState restores the default 250 edge band after a gesture (#25122)', () => {
        const addon = createAddonContext({scrollEdgeGapLeft: 48, scrollEdgeGapTop: 0});

        DragDrop.prototype.resetDragState.call(addon);

        expect(addon.scrollEdgeGapLeft).toBe(250);
        expect(addon.scrollEdgeGapTop).toBe(250)
    });

    test('onDragMove and setDragProxyElement dispatch applyProxyPosition polymorphically on subclass instances', () => {
        class CustomDragDrop extends DragDrop {
            static config = {
                className: 'Test.Unit.Main.Addon.DragDrop.CustomDragDrop'
            }

            applyProxyPosition(clientX, clientY, resizedSize, resizeLocally) {
                calls.push({clientX, clientY, resizeLocally, resizedSize});
                return super.applyProxyPosition(clientX, clientY, resizedSize, resizeLocally)
            }
        }
        CustomDragDrop = Neo.setupClass(CustomDragDrop);

        const
            calls        = [],
            originalSend = DomEvents.sendMessageToApp,
            proxyEl      = {
                getBoundingClientRect: () => ({height: 40, width: 120}),
                style                : {left: '10px', top: '20px'}
            },
            addon        = Object.assign(Object.create(CustomDragDrop.prototype), {
                allowOverdrag         : true,
                alwaysFireDragMove    : true,
                boundaryContainerRect : null,
                dragCancelled         : false,
                dragProxyElement      : null,
                dragProxyRect         : {height: 40, left: 10, top: 20, width: 120},
                dragResize            : null,
                dragZoneId            : 'zone-sub',
                gestureId             : 1,
                getEventData          : () => ({}),
                isWindowDragging      : false,
                lastClientX           : 80,
                lastClientY           : 60,
                moveHorizontal        : true,
                moveVertical          : true,
                offsetX               : 10,
                offsetY               : 5,
                scrollContainerElement: null
            });

        documentRef.getElementById = id => id === 'proxy-sub' ? proxyEl : null;
        DomEvents.sendMessageToApp = () => {};

        try {
            addon.setDragProxyElement({id: 'proxy-sub'});
            addon.onDragMove({
                detail: {clientX: 150, clientY: 90, originalEvent: {screenX: 150, screenY: 90}}
            });

            expect(calls).toEqual([
                {clientX: 80,  clientY: 60, resizeLocally: undefined, resizedSize: undefined},
                {clientX: 150, clientY: 90, resizeLocally: false,     resizedSize: null}
            ]);
            expect([proxyEl.style.left, proxyEl.style.top]).toEqual(['140px', '85px'])
        } finally {
            delete documentRef.getElementById;
            DomEvents.sendMessageToApp = originalSend
        }
    })
});
