import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'DashboardDockTabSortZoneTest'
    }
});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../src/Neo.mjs';
import * as core         from '../../../../src/core/_export.mjs';
import Component         from '../../../../src/component/Base.mjs';
import DockTabSortZone   from '../../../../src/dashboard/dock/interaction/TabSortZone.mjs';
import ContainerSortZone from '../../../../src/draggable/container/SortZone.mjs';
import TabHeaderSortZone from '../../../../src/draggable/tab/header/toolbar/SortZone.mjs';
import Rectangle         from '../../../../src/util/Rectangle.mjs';

/**
 * @summary Contract pins for the dock drag proxy's carried scope.
 *
 * The dock proxy mounts at `document.body` — outside the dock host AND outside the app's themed
 * subtree — so `DockTabSortZone#getDragProxyConfig` must make ownership, theme, and the host's
 * preview language travel WITH the embodiment. These pins drive the config seam directly with a
 * minimal owner chain (the method reads only `owner.cls` / `owner.getTheme()` / the `parent`
 * walk); the rendered consequence rides the visual harness.
 */
test.describe('Neo.dashboard.dock.interaction.TabSortZone', () => {
    test('keeps dock headers parent-sized and toolbar-relative during a drag', () => {
        expect(DockTabSortZone.config.adjustItemRectsToParent).toBe(true);
        expect(DockTabSortZone.config.enableCrossZoneDrag).toBe(true);
        expect(DockTabSortZone.config.expandOwnerOnDrag).toBe(false);
        expect(DockTabSortZone.config.positionOwnerRelative).toBe(true)
    });

    test.describe('getDragProxyConfig — the carried-scope embodiment contract', () => {
        // Mirrors the real workstation shape: the workspace theme-swaps an INNER root
        // (document.body keeps the boot theme), the dock host below it owns the language,
        // and the dragged toolbar sits at the bottom of the chain.
        const themedWorkspace = {
            cls   : ['workstation-workspace', 'neo-theme-neo-light'],
            parent: null
        };

        const signalHost = {
            cls   : ['workstation-dock-host', 'neo-dashboard', 'neo-preview-lang-signal'],
            parent: themedWorkspace
        };

        const owner = parentChain => ({
            cls     : ['neo-tab-header-toolbar'],
            // the boot theme body carries forever — what a naive resolution would pick
            getTheme: () => 'neo-theme-neo-dark',
            parent  : parentChain
        });

        test('stamps ownership, the host language, and the NEAREST ancestor theme onto the proxy cls', () => {
            const config = DockTabSortZone.prototype.getDragProxyConfig.call({
                dragProxyConfig: null,
                owner          : owner({cls: ['neo-tab-container'], parent: signalHost})
            });

            expect(config.cls).toEqual([
                'neo-tab-header-toolbar',  // the base copies the owner cls
                'neo-dock-dragproxy',      // dock ownership — shared dock skins scope to this
                'neo-preview-lang-signal', // the host's language, walked off the parent chain
                // the nearest ANCESTOR theme wins over the boot theme getTheme() resolves —
                // an app that theme-swaps an inner root (body stays dark) must not produce a
                // dark proxy in light mode (the cycle-2 falsified masking path)
                'neo-theme-neo-light'
            ])
        });

        test('with no themed ancestor the boot theme is the fallback carrier', () => {
            const config = DockTabSortZone.prototype.getDragProxyConfig.call({
                dragProxyConfig: null,
                owner          : owner({cls: ['neo-tab-container'], parent: {cls: ['neo-dashboard', 'neo-preview-lang-signal'], parent: null}})
            });

            expect(config.cls).toEqual([
                'neo-tab-header-toolbar', 'neo-dock-dragproxy', 'neo-preview-lang-signal', 'neo-theme-neo-dark'
            ])
        });

        test('a language-free host yields a language-free proxy — the default family stays untouched', () => {
            const config = DockTabSortZone.prototype.getDragProxyConfig.call({
                dragProxyConfig: null,
                owner          : owner({cls: ['neo-tab-container'], parent: null})
            });

            expect(config.cls).toEqual(['neo-tab-header-toolbar', 'neo-dock-dragproxy', 'neo-theme-neo-dark'])
        });

        test('the generic tab-header base never stamps the dock marker — unrelated drags stay unstyled', () => {
            const config = TabHeaderSortZone.prototype.getDragProxyConfig.call({
                dragProxyConfig: null,
                owner          : owner({cls: ['neo-tab-container'], parent: signalHost})
            });

            // Grid / list / tree / plain tab drags ride this base path: without the marker (and
            // without the language cls), the `.neo-dock-dragproxy.neo-preview-lang-signal` skin
            // can never match their proxies — the census asserts the selector side of this pair.
            expect(config.cls).not.toContain('neo-dock-dragproxy');
            expect(config.cls).not.toContain('neo-preview-lang-signal')
        })
    });

    /**
     * The release-boundary decision matrix (near vs far × horizontal vs vertical).
     *
     * `releaseVoidsReorder` guards the ONE seam where two commit paths race: the base sort's
     * within-toolbar reorder (armed by the pointer's PATH crossing sibling buttons) vs the dock's
     * cross-zone drop. A far release must void the tracked reorder — left in place it re-adds the
     * item to its source zone and silently reverts the cross-zone commit (last write wins). A
     * near / in-toolbar release must preserve the base reorder. The decision reads the PRISTINE
     * toolbar rect snapshotted at drag start (never the base's span-trimmed `ownerRect`) plus the
     * `dockReleaseTolerance` config — pure over instance state, so the matrix drives it with
     * explicit rects for both orientations.
     */
    test.describe('onDragStart — the source-boundary snapshot precedes the base lifecycle', () => {
        test('captures the real toolbar rect before delegating to the base drag start', async () => {
            // A toolbar WIDER than its button span. DockTabSortZone disables the inherited live
            // owner-width write, but release decisions still require the pre-base toolbar rect
            // rather than the base's later span-trimmed sort geometry.
            // Prototype-driven like the carried-scope pins above — the method chain is the unit,
            // never a fully-constructed zone.
            const WIDE = {x: 100, y: 100, width: 600, height: 32};
            const SPAN = {x: 100, y: 100, width: 180, height: 32};
            // the card body the dragged pane fills: the size its vessel opens at
            const CARD = {x: 100, y: 132, width: 600, height: 428};

            const calls = [];

            const owner = {
                getDomRect(ids) {
                    calls.push(ids === undefined ? 'snapshot' : 'base-measure');

                    if (ids === undefined) return Promise.resolve({...WIDE});
                    return Promise.resolve(ids.map(() => ({...SPAN})))
                },
                up: () => ({
                    getCardContainer: () => ({
                        getDomRect() {
                            calls.push('card-snapshot');

                            return Promise.resolve({...CARD})
                        }
                    })
                })
            };

            // The base chain needs more scaffolding than this witness wants to carry. Its stub
            // records delegation and reads the snapshot so ordering remains the tested contract.
            const original = TabHeaderSortZone.prototype.onDragStart;

            TabHeaderSortZone.prototype.onDragStart = async function() {
                calls.push('base-start')
            };

            const zone = {
                dockItemIds         : ['audit'],
                dockWorkspaceId     : null,
                dragComponent       : null,
                owner,
                resolveDraggedItemId: DockTabSortZone.prototype.resolveDraggedItemId,
                startIndex          : 0
            };

            try {
                await DockTabSortZone.prototype.onDragStart.call(zone, {path: []});

                expect(calls).toEqual(['snapshot', 'card-snapshot', 'base-start']);
                expect(zone.dockSourceToolbarRect, 'release truth is the pre-base toolbar extent').toEqual(WIDE);
                expect(zone.dockSourceCardRect, 'the card body is measured at arming, before the exit stages the pane').toEqual(CARD);
            } finally {
                TabHeaderSortZone.prototype.onDragStart = original
            }
        })

        test('a successor start is refused while the predecessor terminal still owns the end latch', async () => {
            const calls = [];
            const zone  = {
                dragEndActive: true,
                owner        : {getDomRect: () => calls.push('measure')}
            };

            await DockTabSortZone.prototype.onDragStart.call(zone, {path: []});

            expect(calls, 'the predecessor retains physical + logical generation authority').toEqual([])
        });

        test('resolves dockItemId from the dragged button index in owner.getTabButtons() when an earlier tab is overflow-withheld', async () => {
            const withheldTab       = {id: 'tab-0', hidden: true, vdom: {removeDom: true}},
                  visibleTabA       = {id: 'tab-1', vdom: {}},
                  visibleTabB       = {id: 'tab-2', vdom: {}},
                  fired             = [],
                  originalOnStart   = TabHeaderSortZone.prototype.onDragStart,
                  originalDragStart = TabHeaderSortZone.prototype.dragStart;

            TabHeaderSortZone.prototype.onDragStart = async function(data) {
                // Simulate SortZone#onDragStart filtering out withheldTab: visibleTabA is index 0 in sortableItems
                this.dragComponent = visibleTabA;
                this.startIndex    = 0;
                await DockTabSortZone.prototype.dragStart.call(this, data)
            };
            TabHeaderSortZone.prototype.dragStart = async function() {};

            const zone = {
                dockItemIds     : ['audit', 'metrics', 'logs'],
                dockSourceNodeId: 'heavy-tabs',
                dockWorkspaceId : 'ws-main',
                dragComponent   : null,
                isReleasedInside: () => true,
                isWindowDragging: true,
                owner           : {
                    getDomRect   : async () => ({x: 0, y: 0, width: 300, height: 32}),
                    getTabButtons: () => [withheldTab, visibleTabA, visibleTabB],
                    up           : () => ({
                        fire            : (name, data) => fired.push([name, data]),
                        getCardContainer: () => ({getDomRect: async () => ({x: 0, y: 32, width: 300, height: 200})})
                    })
                },
                releaseVoidsReorder     : () => false,
                resolveDraggedItemId    : DockTabSortZone.prototype.resolveDraggedItemId,
                resolveSourceOwnershipId: () => 'group-main',
                startIndex              : 0
            };

            try {
                await DockTabSortZone.prototype.onDragStart.call(zone, {path: [{id: 'tab-1'}]});

                expect(visibleTabA.dockItemId, 'stamps the tab-button index (1 -> metrics), not sortableItems startIndex (0 -> audit)').toBe('metrics');

                DockTabSortZone.prototype.onDockBoundaryExit.call(zone, {intersectionRatio: 0.2});
                DockTabSortZone.prototype.onDockBoundaryEntry.call(zone, {intersectionRatio: 0.9});

                expect(fired.map(([name, payload]) => [name, payload.itemId])).toEqual([
                    ['dockTearOutExit',  'metrics'],
                    ['dockTearOutEntry', 'metrics']
                ])
            } finally {
                TabHeaderSortZone.prototype.onDragStart = originalOnStart;
                TabHeaderSortZone.prototype.dragStart   = originalDragStart
            }
        })
    });

    test.describe('releaseVoidsReorder — the release-boundary decision matrix', () => {
        // horizontal toolbar band: 400 wide, 32 tall — and its vertical dual
        const H_RECT = {x: 100, y: 100, width: 400, height: 32};
        const V_RECT = {x: 100, y: 100, width: 32,  height: 400};

        // Prototype-driven over a minimal `this` (the method is pure over these two fields) —
        // the same pattern the carried-scope pins use; no zone lifecycle involved.
        const decide = (rect, coords, dockReleaseTolerance = 32) =>
            DockTabSortZone.prototype.releaseVoidsReorder.call({dockReleaseTolerance, dockSourceToolbarRect: rect}, coords);

        test('horizontal toolbar: near releases preserve the reorder, far releases void it', () => {
            // inside the toolbar (the legit reorder release)
            expect(decide(H_RECT, {clientX: 300, clientY: 116})).toBe(false);
            // sloppy-but-near: 12px past the right edge, still within tolerance
            expect(decide(H_RECT, {clientX: 512, clientY: 116})).toBe(false);
            // sloppy-but-near: 20px below the band
            expect(decide(H_RECT, {clientX: 300, clientY: 152})).toBe(false);
            // far below — another zone's territory (the flagship revert scenario)
            expect(decide(H_RECT, {clientX: 300, clientY: 400})).toBe(true);
            // far left — beyond x - tolerance
            expect(decide(H_RECT, {clientX: 30, clientY: 116})).toBe(true)
        });

        test('vertical toolbar: the tolerance pads the REAL bounds, never an axis-derived span', () => {
            // inside the vertical band
            expect(decide(V_RECT, {clientX: 116, clientY: 300})).toBe(false);
            // sloppy-but-near: 20px right of the band (within tolerance)
            expect(decide(V_RECT, {clientX: 152, clientY: 300})).toBe(false);
            // far right — the case a long-axis-derived tolerance (height=400) would wrongly ADMIT
            expect(decide(V_RECT, {clientX: 300, clientY: 300})).toBe(true);
            // far below the band's real end
            expect(decide(V_RECT, {clientX: 116, clientY: 600})).toBe(true)
        });

        test('the tolerance is a config, not policy: an override widens the near band', () => {
            // 90px below the band: voided at the default 32, preserved at 100
            expect(decide(H_RECT, {clientX: 300, clientY: 222}, 100)).toBe(false);
            // 110px below: beyond even the widened tolerance
            expect(decide(H_RECT, {clientX: 300, clientY: 242}, 100)).toBe(true)
        });

        test('fail-open guards: no snapshot or non-numeric coordinates never void a reorder', () => {
            expect(decide(null, {clientX: 300, clientY: 400}), 'no rect = no decision').toBe(false);
            expect(decide(H_RECT, {clientX: undefined, clientY: 400})).toBe(false);
            expect(decide(H_RECT, {})).toBe(false)
        })
    });

    test.describe('whole-stack gesture — existing drag lifecycle, grouped semantic terminal', () => {
        test('drag-start on the projected grip stamps the model-resolved group and bypasses tab reorder setup', async () => {
            const dragStarts = [];
            const strategy   = {id: 'strategy-button', vdom: {id: 'strategy-vdom'}};
            const swarm      = {id: 'swarm-button', vdom: {id: 'swarm-vdom'}};
            const zone       = {
                dockGroupNodeId  : 'main-tabs',
                dockItemIds      : ['strategy', 'swarm'],
                dockWorkspaceId  : 'popup',
                dragStart        : data => dragStarts.push(data),
                isStackHandleDrag: DockTabSortZone.prototype.isStackHandleDrag,
                owner            : {
                    getDomRect: async () => ({x: 10, y: 20, width: 300, height: 32}),
                    items     : [strategy, swarm],
                    getTabButtons() { return this.items }
                },
                resolveSourceOwnershipId: () => 'group-popup',
                set(values) { Object.assign(this, values) }
            };
            // Production DragDrop shape: the original nested mousedown survives as `target`,
            // while the custom drag:start `path` begins at the draggable button.
            const data = {
                path      : [{id: 'swarm-button'}],
                target    : {cls: ['neo-dock-stack-handle']},
                targetPath: [{cls: ['neo-dock-stack-handle']}, {id: 'swarm-button'}]
            };

            await DockTabSortZone.prototype.onDragStart.call(zone, data);

            expect(dragStarts).toEqual([data]);
            expect(zone.stackDragActive).toBe(true);
            expect(zone.dragComponent).toBe(swarm);
            expect(zone.dragElement).toBe(swarm.vdom);
            expect(zone.startIndex).toBe(1);
            expect(zone.dockSourceToolbarRect).toEqual({x: 10, y: 20, width: 300, height: 32});
            expect(swarm).toMatchObject({
                dockGroupNodeId      : 'main-tabs',
                dockItemId           : 'swarm',
                dockSourceOwnershipId: 'group-popup',
                dockSourceWorkspaceId: 'popup'
            })
        });

        test('commit and cancel each report exactly one terminal, then clear grouped drag state', async () => {
            const run = async cancelled => {
                const calls = [];
                const zone  = {
                    dockGroupNodeId: 'main-tabs',
                    dockItemIds    : ['swarm'],
                    dockWorkspaceId: 'popup',
                    dragComponent  : {id: 'swarm-button'},
                    dragElement    : {id: 'swarm-vdom'},
                    dragEnd        : data => calls.push(['cleanup', data]),
                    dragCoordinator: {
                        onDragCancel: () => calls.push(['coordinator-cancel']),
                        onDragEnd   : () => calls.push(['coordinator-end'])
                    },
                    owner               : {up: () => ({fire: (name, data) => calls.push([name, data])})},
                    remoteDropCommitted : !cancelled,
                    resolveDraggedItemId: DockTabSortZone.prototype.resolveDraggedItemId,
                    sortGroup           : 'dock-demo',
                    stackDragActive     : true,
                    startIndex          : 0,
                    set(values) { Object.assign(this, values) }
                };
                const data = {cancelled};

                await DockTabSortZone.prototype.processDragEnd.call(zone, data);

                return {calls, zone}
            };

            const committed = await run(false);
            const cancelled = await run(true);

            expect(committed.calls.map(([name]) => name)).toEqual(['coordinator-end', 'dockStackDragTerminal', 'cleanup']);
            expect(committed.calls[1][1]).toMatchObject({
                cancelled: false, committed: true, errors: [], groupNodeId: 'main-tabs',
                itemId   : 'swarm', outcome: 'committed'
            });
            expect(cancelled.calls.map(([name]) => name)).toEqual(['coordinator-cancel', 'dockStackDragTerminal', 'cleanup']);
            expect(cancelled.calls[1][1]).toMatchObject({
                cancelled: true, committed: false, errors: [], groupNodeId: 'main-tabs',
                itemId   : 'swarm', outcome: 'cancelled'
            });

            for (const state of [committed.zone, cancelled.zone]) {
                expect(state.remoteDropCommitted).toBe(false);
                expect(state.stackDragActive).toBe(false);
                expect(state.dragComponent).toBeNull();
                expect(state.startIndex).toBe(-1)
            }
        })
    });

    test.describe('asynchronous target settlement', () => {
        let coordinator, originalCleanup;

        test.beforeAll(async () => {
            coordinator = (await import('../../../../src/manager/DragCoordinator.mjs')).default
        });

        test.beforeEach(() => {
            originalCleanup = TabHeaderSortZone.prototype.processDragEnd
        });

        test.afterEach(() => {
            TabHeaderSortZone.prototype.processDragEnd = originalCleanup;
            coordinator.activeSourceZone = coordinator.activeTargetZone = null;
            coordinator.activeTransitionOwned = false
        });

        for (const stack of [false, true]) {
            for (const outcome of ['committed', 'refused', 'refused-false', 'rejected']) {
                test(`${stack ? 'stack' : 'pane'} waits for ${outcome} before its terminal and cleanup`, async () => {
                    const pending = Promise.withResolvers(),
                          calls   = [],
                          error   = new Error('target failure'),
                          zone    = {
                              dockItemIds    : ['graph'],
                              dragComponent  : {dockItemId: 'graph', id: 'graph-button'},
                              dragCoordinator: coordinator,
                              dragEnd        : () => calls.push(['cleanup']),
                              // The zone runs its drag starts and ends one at a time
                              dragQueue    : Promise.resolve(),
                              queueDragStep: ContainerSortZone.prototype.queueDragStep,
                              onRemoteDropOut() {
                                  calls.push(['remote-out']);
                                  this.remoteDropCommitted = true
                              },
                              owner               : {up: () => ({fire: (name, data) => calls.push([name, data])})},
                              processDragEnd      : DockTabSortZone.prototype.processDragEnd,
                              releaseVoidsReorder : () => false,
                              remoteDropCommitted : false,
                              resolveDraggedItemId: DockTabSortZone.prototype.resolveDraggedItemId,
                              sortGroup           : 'async-dock-test',
                              stackDragActive     : stack,
                              startIndex          : 0,
                              set(values) { Object.assign(this, values) }
                          };

                    TabHeaderSortZone.prototype.processDragEnd = async () => calls.push(['cleanup']);
                    coordinator.activeTargetZone = {onRemoteDrop: () => pending.promise};
                    const running = ContainerSortZone.prototype.onDragEnd.call(zone, {cancelled: false}),
                          settled = running.then(() => null, failure => failure);

                    expect(calls, 'pending has no source terminal, retirement or base cleanup').toEqual([]);
                    expect(zone.dragEndActive).toBe(true);
                    await ContainerSortZone.prototype.onDragEnd.call(zone, {});
                    await DockTabSortZone.prototype.onDragStart.call(zone, {path: []});
                    expect(calls).toEqual([]);

                    outcome === 'rejected' ? pending.reject(error)
                        : pending.resolve(outcome === 'committed' ? {} : outcome === 'refused-false' ? false : null);
                    expect(await settled).toBe(outcome === 'rejected' ? error : null);

                    // A pane's remote outcome needs no local terminal: a commit already left this
                    // document, and a refusal leaves the pane where the drag found it.
                    const terminal = stack ? ['dockStackDragTerminal'] : [];

                    expect(calls.map(([name]) => name)).toEqual([
                        ...(outcome === 'committed' ? ['remote-out'] : []), ...terminal, 'cleanup'
                    ]);
                    if (stack) {
                        expect(calls.find(([name]) => name === terminal[0])[1].outcome)
                            .toBe(outcome === 'committed' ? 'committed' : 'rejected')
                    }
                    expect(zone.remoteDropCommitted).toBe(false);
                    expect(zone.dragEndActive).toBe(false)
                })
            }

            test(`${stack ? 'stack' : 'pane'} destroyed during settlement receives no late work or properties`, async () => {
                const pending = Promise.withResolvers(),
                      calls   = [],
                      zone    = Neo.create(DockTabSortZone, {
                          owner: {addDomListeners() {}, cls: [], dragResortable: false,
                              items: [], on() {}, removeDomListeners() {}, style: {}, un() {}, up: () => ({fire: name => calls.push(name)})}
                      });

                try {
                    await zone.ready();
                    Object.assign(zone, {
                        dragComponent  : {dockItemId: 'graph', id: 'graph-button'},
                        dragCoordinator: coordinator,
                        onRemoteDropOut: () => calls.push('remote-out'),
                        sortGroup      : 'async-dock-destroy-test',
                        stackDragActive: stack,
                        startIndex     : 0
                    });
                    TabHeaderSortZone.prototype.processDragEnd = async () => calls.push('cleanup');
                    coordinator.activeTargetZone = {onRemoteDrop: () => pending.promise};
                    const running = zone.onDragEnd({cancelled: false});

                    expect(calls).toEqual([]);
                    zone.destroy();
                    const keys         = Object.keys(zone).sort(),
                          afterDestroy = [...calls];

                    pending.resolve({type: 'transferItem'});
                    await running;
                    expect(calls).toEqual(afterDestroy);
                    expect(Object.keys(zone).sort()).toEqual(keys);
                    expect(Object.hasOwn(zone, 'dragEndActive')).toBe(false)
                } finally {
                    zone.destroy()
                }
            })
        }
    });

    test.describe('tear-out gesture terminals — the choreography outcome routing', () => {
        // Prototype-driven like every pin above: the drag-end decision chain is the unit; the
        // base lifecycle is stubbed to nothing so only the dock routing under test runs.
        const zoneFor = (fired, overrides = {}) => ({
            dockItemIds         : ['audit', 'graph', 'inbox'],
            dockSourceNodeId    : 'tabs-main',
            dragComponent       : null,
            isReleasedInside    : DockTabSortZone.prototype.isReleasedInside,
            isWindowDragging    : false,
            owner               : {up: () => ({fire: (name, data) => fired.push([name, data])})},
            releaseVoidsReorder : () => false,
            remoteDropCommitted : false,
            resolveDraggedItemId: DockTabSortZone.prototype.resolveDraggedItemId,
            sortGroup           : null,
            startIndex          : 1,
            set(values) { Object.assign(this, values) },
            ...overrides
        });

        const runDragEnd = async (zone, data) => {
            const original = TabHeaderSortZone.prototype.processDragEnd;

            TabHeaderSortZone.prototype.processDragEnd = async function() {};

            try {
                await DockTabSortZone.prototype.processDragEnd.call(zone, data)
            } finally {
                TabHeaderSortZone.prototype.processDragEnd = original
            }
        };

        test('released while DETACHED fires the terminal — the one detachItem seam — never the in-window drop', async () => {
            const fired = [];
            const zone  = zoneFor(fired, {isWindowDragging: true});

            await runDragEnd(zone, {cancelled: false, clientX: 5000, clientY: 400});

            expect(fired.map(([name]) => name)).toEqual(['dockTearOutTerminal']);
            expect(fired[0][1], 'the release point rides along for the host\'s divergence check').toEqual({clientX: 5000, clientY: 400, itemId: 'graph', sortZone: zone, sourceNodeId: 'tabs-main'})
        });

        test('released DETACHED over its own window re-enters and drops where the in-window preview showed', async () => {
            const fired = [];
            const zone  = zoneFor(fired, {
                boundaryContainerRect: {height: 800, width: 1280, x: 0, y: 0},
                fire                 : (name, data) => fired.push([name, data]),
                isWindowDragging     : true
            });

            // the recording's release: the vessel rode the hand back over main's right column, short of
            // the reattach overlap, and main painted an accepted preview under the pointer
            await runDragEnd(zone, {cancelled: false, clientX: 1210, clientY: 200});

            expect(fired.map(([name]) => name), 'the re-entry retires the vessel before the drop').toEqual(['dragBoundaryEntry', 'dockCrossZoneDrop']);
            expect(fired[1][1]).toEqual({clientX: 1210, clientY: 200, itemId: 'graph', sourceNodeId: 'tabs-main'})
        });

        test('released DETACHED just outside its window still detaches', async () => {
            const fired = [];
            const zone  = zoneFor(fired, {
                boundaryContainerRect: {height: 800, width: 1280, x: 0, y: 0},
                fire                 : (name, data) => fired.push([name, data]),
                isWindowDragging     : true
            });

            await runDragEnd(zone, {cancelled: false, clientX: 1281, clientY: 200});

            expect(fired.map(([name]) => name)).toEqual(['dockTearOutTerminal'])
        });

        test('cancelled while DETACHED retires the vessel before generic cleanup clears the detached fact', async () => {
            const fired = [];
            const zone  = zoneFor(fired, {
                dragComponent   : {id: 'graph-button'},
                fire            : (name, data) => fired.push([name, data]),
                isWindowDragging: true
            });

            zone.onDragEnd = data => runDragEnd(zone, data);

            await DockTabSortZone.prototype.onDragCancel.call(zone, {key: 'Escape'});

            // Order matters: vessel retirement observes the detached fact before the generic base
            // clears it; the ordinary cancel signal and affordance reset still follow unchanged.
            expect(fired.map(([name]) => name)).toEqual([
                'dockTearOutCancel', 'dragCancel', 'dockCrossZoneDragCancel'
            ]);
            expect(zone.isWindowDragging, 'generic cleanup still restores the in-window state').toBe(false);
            // neither terminal nor drop — the zero-model-mutation invariant has no commit seam to reach
            expect(fired.some(([name]) => name === 'dockTearOutTerminal')).toBe(false);
            expect(fired.some(([name]) => name === 'dockCrossZoneDrop')).toBe(false)
        });

        test('an in-window cancel never emits a tear-out terminal', async () => {
            const fired = [];
            const zone  = zoneFor(fired, {
                dragComponent: {id: 'graph-button'},
                fire         : (name, data) => fired.push([name, data])
            });

            zone.onDragEnd = data => runDragEnd(zone, data);

            await DockTabSortZone.prototype.onDragCancel.call(zone, {key: 'Escape'});

            expect(fired.map(([name]) => name)).toEqual(['dragCancel', 'dockCrossZoneDragCancel']);
            expect(fired.some(([name]) => name === 'dockTearOutCancel')).toBe(false)
        });

        test('an in-window release still routes the cross-zone drop exactly as before (regression pin)', async () => {
            const fired = [];
            const zone  = zoneFor(fired);

            await runDragEnd(zone, {cancelled: false, clientX: 300, clientY: 400});

            expect(fired.map(([name]) => name)).toEqual(['dockCrossZoneDrop']);
            expect(fired[0][1]).toEqual({clientX: 300, clientY: 400, itemId: 'graph', sourceNodeId: 'tabs-main'})
        });

        test('a committed remote transfer outranks the tear-out terminal — deterministic outcome order, no double commit', async () => {
            const fired = [];
            const zone  = zoneFor(fired, {isWindowDragging: true, remoteDropCommitted: true});

            await runDragEnd(zone, {cancelled: false, clientX: 5000, clientY: 400});

            expect(fired, 'the item already left this document — every local commit seam stays silent').toEqual([]);
            expect(zone.remoteDropCommitted, 'the one-shot flag is consumed').toBe(false)
        });

        test('the boundary events re-fire on the tab.Container with the dock identity attached', () => {
            const fired = [];
            const zone  = zoneFor(fired);
            const data  = {intersectionRatio: 0.42, proxyRect: {x: 1, y: 2}};

            DockTabSortZone.prototype.onDockBoundaryExit.call(zone, data);
            DockTabSortZone.prototype.onDockBoundaryEntry.call(zone, data);

            expect(fired.map(([name]) => name)).toEqual(['dockTearOutExit', 'dockTearOutEntry']);

            for (const [, payload] of fired) {
                expect(payload.itemId).toBe('graph');
                expect(payload.sourceNodeId).toBe('tabs-main');
                expect(payload.sortZone).toBe(zone);
                expect(payload.intersectionRatio).toBe(0.42) // the base payload rides along
            }
        });

        test('startWindowDrag arms the detached embodiment: proxy invisible-but-alive, base reorder parked, addon engaged', () => {
            const addonCalls  = [];
            const proxyStyles = [];
            const zone        = {
                dragProxy       : {set style(value) { proxyStyles.push(value) }},
                isWindowDragging: false,
                windowId        : 7
            };

            const hadDragDrop = Object.hasOwn(Neo.main.addon, 'DragDrop'),
                  original    = Neo.main.addon.DragDrop;

            Neo.main.addon.DragDrop = {startWindowDrag: data => addonCalls.push(data)};

            try {
                DockTabSortZone.prototype.startWindowDrag.call(zone, {
                    popupHeight: 480, popupWidth: 640, windowName: 'graph'
                });
            } finally {
                if (hadDragDrop) { Neo.main.addon.DragDrop = original } else { delete Neo.main.addon.DragDrop }
            }

            expect(proxyStyles).toEqual([{opacity: 0}]);   // invisible, never destroyed — it still captures pointer events
            expect(zone.isWindowDragging).toBe(true);      // parks the base reorder commit for this gesture
            expect(addonCalls).toEqual([{popupHeight: 480, popupName: 'graph', popupWidth: 640, windowId: 7}])
        });

        test('endWindowDrag closes worker + main movement ownership before the next pointer frame', () => {
            const addonCalls  = [];
            const proxyStyles = [];
            const zone        = {
                dragProxy       : {set style(value) { proxyStyles.push(value) }},
                isWindowDragging: true,
                windowId        : 7
            };

            const hadDragDrop = Object.hasOwn(Neo.main.addon, 'DragDrop'),
                  original    = Neo.main.addon.DragDrop;

            Neo.main.addon.DragDrop = {setConfigs: data => addonCalls.push(data)};

            try {
                DockTabSortZone.prototype.endWindowDrag.call(zone);

                // Proxy-less close (torn down mid-gesture) still reconciles both owners.
                DockTabSortZone.prototype.endWindowDrag.call({
                    dragProxy: null, isWindowDragging: true, windowId: 8
                })
            } finally {
                if (hadDragDrop) { Neo.main.addon.DragDrop = original } else { delete Neo.main.addon.DragDrop }
            }

            expect(proxyStyles).toEqual([{opacity: 1}]);
            expect(zone.isWindowDragging).toBe(false);
            expect(addonCalls).toEqual([
                {isWindowDragging: false, windowId: 7},
                {isWindowDragging: false, windowId: 8}
            ])
        })

        test('a winning remote pointer claim outranks popup-scale source-boundary overlap for that frame', () => {
            const fired = [];
            const zone  = {
                boundaryContainerRect: {bottom: 100, height: 100, right: 100, width: 100, x: 0, y: 0},
                dragCoordinator      : {pointerClaimArbiter: {resolve: () => ({stableId: 'workspace-a'})}},
                dragPlaceholder      : null,
                fire                 : name => fired.push(name),
                isWindowDragging     : true,
                lastIntersectionRatio: 0,
                lastProxyDims        : {height: 80, width: 80},
                onWindowDragContinue : () => fired.push('continue'),
                reattachArmed        : true,
                reattachThreshold    : 0.6
            };
            const frame = {
                proxyRect: {bottom: 80, height: 80, right: 80, width: 80, x: 0, y: 0}
            };

            expect(DockTabSortZone.prototype.checkWindowBoundary.call(zone, frame)).toBe(true);
            expect(fired, 'the claimed remote frame cannot retire the source vessel').toEqual([]);

            zone.dragCoordinator.pointerClaimArbiter.resolve = () => null;

            expect(DockTabSortZone.prototype.checkWindowBoundary.call(zone, frame)).toBe(true);
            expect(fired, 'the next claim-free source frame delegates to ordinary re-entry').toEqual([
                'dragBoundaryEntry'
            ])
        })
    });

    // A drag shows no window the user did not drag: the window of the group that holds the pointer
    // carries it as the source's tab-header proxy, a vessel riding the hand retires on that claim as
    // it does on re-entry, and nothing is parked anywhere.
    test.describe('a window of the group that claims the pointer carries the drag', () => {
        // the target proxy is the dragged tab header: its measured extent + the grab offset inside it
        const header = {height: 32, offsetX: 12, offsetY: 9, width: 90};

        function createZone(overrides = {}) {
            const fired = [];
            const zone  = {
                dragComponent               : {id: 'graph-button', reference: 'graph'},
                dragElementRect             : {x: 40, y: 4, width: header.width, height: header.height},
                enableVesselConversion      : true,
                fire                        : (name, data) => fired.push([name, data]),
                getVesselConversionProxyRect: DockTabSortZone.prototype.getVesselConversionProxyRect,
                isWindowDragging            : true,
                offsetX                     : header.offsetX,
                offsetY                     : header.offsetY,
                set(values) { Object.assign(this, values) },
                ...overrides
            };

            return {fired, zone}
        }

        const resolve = (zone, overrides = {}) => DockTabSortZone.prototype.resolveRemoteDragTransition.call(zone, {
            draggedItem    : {id: 'graph'},
            pointerInTarget: true,
            ...overrides
        });

        test('the claimed window embodies the tab-header proxy and may commit at once: nothing waits on a park', () => {
            const {fired, zone} = createZone({isWindowDragging: false});

            expect(resolve(zone)).toEqual({engage: true, proxyRect: header});
            expect(fired, 'an in-window drag has no vessel to retire').toEqual([])
        });

        test('a vessel riding the hand retires through the re-entry contract the moment a window claims the pointer', () => {
            const {fired, zone} = createZone();

            expect(resolve(zone)).toMatchObject({engage: true});
            expect(fired).toEqual([['dragBoundaryEntry', {draggedItem: zone.dragComponent, proxyRect: null, sortZone: zone}]])
        });

        test('a claim-free frame belongs to the source or the void; a source that did not opt in keeps the generic path', () => {
            expect(resolve(createZone().zone, {pointerInTarget: false})).toBeNull();
            expect(resolve(createZone({enableVesselConversion: false}).zone)).toBeNull()
        });

        test('a whole-stack drag keeps the generic path: it never rides a vessel, so it has nothing to convert', () => {
            const {fired, zone} = createZone({isWindowDragging: false, stackDragActive: true});

            expect(resolve(zone)).toBeNull();
            expect(fired).toEqual([])
        });

        test('an unmeasured drag element engages nothing rather than a window-sized proxy', () => {
            const {fired, zone} = createZone({dragElementRect: null});

            expect(resolve(zone)).toEqual({engage: false});
            expect(fired).toEqual([])
        });

        test('a claimed frame is no boundary crossing, and leaving that window for the desktop exits again', () => {
            let claim = {stableId: 'workspace-a'};

            const {fired, zone} = createZone({
                boundaryContainerRect: {x: 0, y: 0, width: 400, height: 300},
                detachThreshold      : 0.8,
                dragCoordinator      : {pointerClaimArbiter: {resolve: () => claim}},
                isWindowDragging     : false,
                lastIntersectionRatio: 0,
                reattachThreshold    : 0.6
            });
            // the proxy far outside the source window: on a claimed frame this is the other window's
            const outside = {proxyRect: {x: 900, y: 600, width: 90, height: 32}};

            expect(DockTabSortZone.prototype.checkWindowBoundary.call(zone, outside), 'the frame belongs to the claim').toBe(true);
            expect(fired, 'no vessel is born over a window').toEqual([]);

            claim = null;
            DockTabSortZone.prototype.checkWindowBoundary.call(zone, outside);

            expect(fired.map(([name]) => name), 'leaving that window for the desktop').toEqual(['dragBoundaryExit']);
            expect(zone.isWindowDragging).toBe(true)
        })
    });

    test.describe('enableCrossZoneDrag — maximized-strip cross-zone suppression (#19986)', () => {
        test('suppresses coordinator engagement and dockCrossZone* events while keeping base in-strip sort', async () => {
            const calls        = [];
            const originalMove = TabHeaderSortZone.prototype.onDragMove;
            const originalEnd  = TabHeaderSortZone.prototype.processDragEnd;

            TabHeaderSortZone.prototype.onDragMove     = async () => calls.push('base-move');
            TabHeaderSortZone.prototype.processDragEnd = async () => calls.push('base-end');

            const zone = {
                currentIndex    : 2,
                dockItemIds     : ['alerts', 'activity', 'console'],
                dockSourceNodeId: 'heavy-tabs',
                dragComponent   : {id: 'console-button'},
                dragCoordinator : {
                    onDragCancel: () => calls.push('coordinator-cancel'),
                    onDragEnd   : () => calls.push('coordinator-end'),
                    onDragMove  : () => calls.push('coordinator-move')
                },
                enableCrossZoneDrag : false,
                isReleasedInside    : () => true,
                isReorderParked     : false,
                isWindowDragging    : false,
                owner               : {up: () => ({fire: name => calls.push(name)})},
                releaseVoidsReorder : () => true,
                remoteDropCommitted : false,
                resolveDraggedItemId: DockTabSortZone.prototype.resolveDraggedItemId,
                setReorderParked    : DockTabSortZone.prototype.setReorderParked,
                sortGroup           : 'dock-demo',
                stackDragActive     : false,
                startIndex          : 2,
                updateReorderPark   : DockTabSortZone.prototype.updateReorderPark
            };

            try {
                await DockTabSortZone.prototype.onDragMove.call(zone, {
                    clientX  : 300,
                    clientY  : 120,
                    offsetX  : 10,
                    offsetY  : 8,
                    proxyRect: {height: 32, width: 120, x: 290, y: 112},
                    screenX  : 300,
                    screenY  : 120
                });

                zone.currentIndex = 0;
                await DockTabSortZone.prototype.processDragEnd.call(zone, {
                    cancelled: false,
                    clientX  : 300,
                    clientY  : 400
                });

                expect(calls).toEqual(['base-move', 'base-end']);
                expect(zone.currentIndex, 'in-strip reorder index is preserved when cross-zone drag is suppressed').toBe(0)
            } finally {
                TabHeaderSortZone.prototype.onDragMove     = originalMove;
                TabHeaderSortZone.prototype.processDragEnd = originalEnd
            }
        })
    });

    /**
     * A dock strip's hover shows what its release will do. Beyond `dockReleaseTolerance` the
     * release voids the within-toolbar reorder, so the strip parks the reorder there and resumes it once
     * the pointer is back inside the band. A plain tab strip with no other drop zones (the
     * `examples/tab/container` zone) keeps following a loose hand anywhere: the operator's distinction.
     * Real zones over the real base sort math; only what the drag start measures is seeded.
     */
    test.describe('the reorder park — the hover shows what the release will do (#20072)', () => {
        // Metrics and Audit in a 400 px toolbar, grabbed mid-Metrics; the release band reaches y 164
        const TOOLBAR = {x: 100, y: 100, width: 400, height: 32},
              HEADERS = [{x: 100, y: 100, width: 90, height: 32}, {x: 194, y: 100, width: 90, height: 32}],
              GRAB    = {x: 145, y: 116},
              rect    = ({x, y, width, height}) => Rectangle.clone({x, y, width, height});

        // A real zone left where the base drag start leaves it: absolute headers in their measured
        // slots (owner-relative when the zone rebases them), the grab offset and the tab-span boundary
        function startGesture(module, config={}) {
            const commits = [],
                  items   = HEADERS.map((header, index) => ({
                      id: `strip-tab-${index}`, vdom: {cls: ['neo-tab-header-button']}, wrapperCls: [], wrapperStyle: {}
                  })),
                  owner   = {
                      addDomListeners   : () => {},
                      cls               : [],
                      dragResortable    : true,
                      getTabButtons     : () => items,
                      id                : 'strip-toolbar',
                      isTabButton       : () => true,
                      items,
                      on                : () => {},
                      removeCls         : Component.prototype.removeCls,
                      removeDomListeners: () => {},
                      style             : {},
                      un                : () => {},
                      up                : () => ({fire: () => {}, moveTo: (from, to) => commits.push([from, to])})
                  },
                  zone    = Neo.create(module, {owner, ...config}),
                  origin  = zone.adjustItemRectsToParent ? TOOLBAR : {x: 0, y: 0};

            Object.assign(zone, {
                boundaryContainerRect: rect({x: 0, y: 0, width: 1280, height: 800}),
                currentIndex         : 0,
                dragComponent        : items[0],
                indexMap             : {0: 0, 1: 1},
                itemRects            : HEADERS.map(header => rect({...header, x: header.x - origin.x, y: header.y - origin.y})),
                itemStyles           : HEADERS.map(() => ({})),
                offsetX              : GRAB.x - HEADERS[0].x,
                offsetY              : GRAB.y - HEADERS[0].y,
                ownerRect            : rect(TOOLBAR),
                ownerStyle           : {},
                sortBoundaryRect     : rect({x: 100, y: 100, width: 184, height: 32}),
                sortableItems        : [...items],
                startIndex           : 0
            });

            zone instanceof DockTabSortZone && (zone.dockSourceToolbarRect = {...TOOLBAR});
            zone.itemRects.forEach((slot, index) => items[index].wrapperStyle = {left: `${slot.left}px`, position: 'absolute', top: `${slot.top}px`});

            ContainerSortZone.activeTrace = {events: []};

            return {
                commits,
                items,
                zone,
                events : type => ContainerSortZone.activeTrace.events.filter(event => event.t === type),
                move   : (clientX, clientY) => zone.onDragMove({clientX, clientY}),
                release: (clientX, clientY) => zone.onDragEnd({clientX, clientY}),
                slots  : items.map(item => item.wrapperStyle.left)
            }
        }

        test.afterEach(() => {
            ContainerSortZone.activeTrace = null
        });

        test('a dock strip holds its siblings while the pointer sweeps beyond the release band', async () => {
            const {events, items, move, slots, zone} = startGesture(DockTabSortZone);

            try {
                await move(145, 140); // below the strip, still inside the band
                await move(145, 416); // 300 px below the grab: dock territory
                await move(200, 416); // across Audit's midline, far below the strip
                await move(260, 416);

                expect(events('switch'), 'no sibling moves for a reorder the release would void').toEqual([]);
                expect(items[1].wrapperStyle.left, 'Audit keeps its resting slot').toBe(slots[1]);
                expect(zone.currentIndex).toBe(0);
                expect(events('park')).toHaveLength(1)
            } finally {
                zone.destroy()
            }
        });

        test('back inside the band the reorder resumes from the live pointer, and a release there commits it', async () => {
            const {commits, events, items, move, release, slots, zone} = startGesture(DockTabSortZone);

            try {
                await move(145, 416);
                await move(260, 416);

                expect(events('switch'), 'parked below the band').toEqual([]);

                await move(260, 150); // inside the band again, already past Audit's midline

                expect(events('unpark')).toHaveLength(1);
                expect(events('switch')).toEqual([expect.objectContaining({i1: 0, i2: 1})]);
                expect(items[1].wrapperStyle.left, 'Audit slides into the first slot').toBe(slots[0]);

                await release(260, 150);

                expect(commits, 'the in-band release commits the reorder the hover showed').toEqual([[0, 1]])
            } finally {
                zone.destroy()
            }
        });

        test('leaving the band walks an in-band reorder back to the resting order, and a release out there commits nothing', async () => {
            const {commits, items, move, release, slots, zone} = startGesture(DockTabSortZone);

            try {
                await move(260, 140); // an in-band reorder
                expect(items[1].wrapperStyle.left).toBe(slots[0]);

                await move(260, 416);

                expect(items[1].wrapperStyle.left, 'the strip shows the order the release keeps').toBe(slots[1]);
                expect(items[0].wrapperStyle.left).toBe(slots[0]);
                expect(zone.currentIndex).toBe(zone.startIndex);

                await release(260, 416);

                expect(commits, 'the void at release is unchanged').toEqual([])
            } finally {
                zone.destroy()
            }
        });

        test('a scripted return to the last in-band pixel after a park is a new sample, not a duplicate', async () => {
            const {commits, events, items, move, release, slots, zone} = startGesture(DockTabSortZone);

            try {
                await move(260, 140); // an in-band reorder
                await move(260, 416); // parked: the walk-back restores the resting order
                await move(260, 140); // the very same pixel again

                expect(events('switch'), 'reorder, walk-back, and the reorder again').toHaveLength(3);
                expect(items[1].wrapperStyle.left).toBe(slots[0]);

                await release(260, 140);

                expect(commits, 'the in-band release commits the reorder the strip shows').toEqual([[0, 1]])
            } finally {
                zone.destroy()
            }
        });

        for (const [strip, module, config] of [
            ['a plain tab strip (the examples/tab/container zone)',        TabHeaderSortZone, {}],
            ['a dock strip without dock participation (a maximized pane)', DockTabSortZone,   {enableCrossZoneDrag: false}]
        ]) {
            test(`${strip} keeps following a loose hand beyond its boundary`, async () => {
                const {commits, events, items, move, release, slots, zone} = startGesture(module, config);

                try {
                    await move(145, 416);
                    await move(260, 416);

                    expect(events('switch')).toEqual([expect.objectContaining({i1: 0, i2: 1})]);
                    expect(events('park')).toEqual([]);
                    expect(items[1].wrapperStyle.left).toBe(slots[0]);

                    await release(260, 416);

                    expect(commits, 'the reorder commits wherever the release lands').toEqual([[0, 1]])
                } finally {
                    zone.destroy()
                }
            })
        }
    });

    test.describe('DragCoordinator resolution — synchronous bind and async onDragStart fallback', () => {
        let coordinator;

        const createOwner = (tabs = []) => ({
            addDomListeners   : () => {},
            cls               : [],
            dragResortable    : true,
            getDomRect        : async () => ({x: 0, y: 0, width: 300, height: 32}),
            getTabButtons     : () => tabs,
            items             : tabs,
            on                : () => {},
            removeCls         : () => {},
            removeDomListeners: () => {},
            style             : {},
            un                : () => {},
            up                : () => ({
                fire            : () => {},
                getCardContainer: () => ({
                    getDomRect: async () => ({x: 0, y: 32, width: 300, height: 200})
                })
            })
        });

        test.beforeAll(async () => {
            coordinator = (await import('../../../../src/manager/DragCoordinator.mjs')).default
        });

        test('binds an already-instantiated DragCoordinator synchronously during construct() and resolveDragCoordinator()', async () => {
            expect(Neo.typeOf(Neo.manager?.DragCoordinator)).toBe('NeoInstance');

            const crossWindowZone = Neo.create(DockTabSortZone, {
                owner    : createOwner(),
                sortGroup: 'sync-coordinator-bind',
                windowId : 'sync-win-a'
            });
            const inWindowZone = Neo.create(DockTabSortZone, {
                owner   : createOwner(),
                windowId: 'sync-win-b'
            });

            try {
                // Zero awaits: construct() must have bound the live singleton synchronously.
                expect(crossWindowZone.dragCoordinator).toBe(coordinator);
                // An in-window zone without sortGroup remains inert.
                expect(inWindowZone.dragCoordinator).toBeNull();

                // Explicit resolveDragCoordinator() binds synchronously before its promise settles.
                const promise = inWindowZone.resolveDragCoordinator();

                expect(inWindowZone.dragCoordinator).toBe(coordinator);
                expect(await promise).toBe(coordinator)
            } finally {
                crossWindowZone.destroy();
                inWindowZone.destroy()
            }
        });

        test('falls back to dynamic import when Neo.manager.DragCoordinator is not instantiated', async () => {
            const hadCoordinator = Object.hasOwn(Neo.manager, 'DragCoordinator'),
                  previous       = Neo.manager.DragCoordinator,
                  zone           = Neo.create(DockTabSortZone, {
                      owner   : createOwner(),
                      windowId: 'async-fallback-win'
                  });

            try {
                delete Neo.manager.DragCoordinator;

                const promise = zone.resolveDragCoordinator();

                expect(zone.dragCoordinator, 'absent singleton must take the async dynamic-import path').toBeNull();
                expect(await promise).toBe(coordinator);
                expect(zone.dragCoordinator).toBe(coordinator)
            } finally {
                if (hadCoordinator) {
                    Neo.manager.DragCoordinator = previous
                }
                zone.destroy()
            }
        });

        test('stack-handle onDragStart awaits a delayed resolveDragCoordinator before stamping dockSourceOwnershipId and calling dragStart', async () => {
            const pending = Promise.withResolvers(),
                  order   = [],
                  tab     = {id: 'delayed-stack-tab', vdom: {id: 'delayed-stack-tab'}},
                  zone    = Neo.create(DockTabSortZone, {
                      dockGroupNodeId : 'main-tabs',
                      dockItemIds     : ['terminal'],
                      dockSourceNodeId: 'main-tabs',
                      dockWorkspaceId : 'ws-main',
                      owner           : createOwner([tab]),
                      windowId        : 'delayed-stack-win'
                  });

            try {
                zone.sortGroup              = 'delayed-stack-group';
                zone.dragCoordinator        = null;
                zone.resolveDragCoordinator = () => {
                    order.push('resolve-start');
                    return pending.promise.then(resolved => {
                        zone.dragCoordinator = resolved;
                        order.push('resolve-done');
                        return resolved
                    })
                };
                zone.dragStart = async () => {
                    order.push(['dragStart', zone.dragComponent?.dockSourceOwnershipId])
                };

                const starting = zone.onDragStart({
                    path      : [{id: 'delayed-stack-tab'}],
                    target    : {cls: ['neo-dock-stack-handle']},
                    targetPath: [{cls: ['neo-dock-stack-handle']}, {id: 'delayed-stack-tab'}]
                });

                await Promise.resolve();
                await Promise.resolve();

                expect(order, 'dragStart must wait for delayed coordinator warm-up').toEqual(['resolve-start']);
                expect(tab.dockSourceOwnershipId).toBeUndefined();

                pending.resolve({resolveSourceOwnership: () => 'group-delayed-stack'});
                await starting;

                expect(order).toEqual(['resolve-start', 'resolve-done', ['dragStart', 'group-delayed-stack']]);
                expect(tab).toMatchObject({
                    dockGroupNodeId      : 'main-tabs',
                    dockItemId           : 'terminal',
                    dockSourceOwnershipId: 'group-delayed-stack',
                    dockSourceWorkspaceId: 'ws-main'
                })
            } finally {
                zone.destroy()
            }
        });

        test('ordinary tab onDragStart awaits a delayed resolveDragCoordinator and stamps dockSourceOwnershipId before dragStart', async () => {
            const pending           = Promise.withResolvers(),
                  order             = [],
                  tab               = {id: 'delayed-tab-0', vdom: {id: 'delayed-tab-0', cls: ['neo-tab-header-button']}},
                  originalOnStart   = TabHeaderSortZone.prototype.onDragStart,
                  originalDragStart = TabHeaderSortZone.prototype.dragStart,
                  zone              = Neo.create(DockTabSortZone, {
                      dockItemIds     : ['terminal'],
                      dockSourceNodeId: 'side-tabs',
                      dockWorkspaceId : 'ws-main',
                      owner           : createOwner([tab]),
                      windowId        : 'delayed-tab-win'
                  });

            TabHeaderSortZone.prototype.onDragStart = async function(data) {
                order.push(['base-onDragStart', Boolean(this.dragCoordinator)]);
                this.dragComponent = tab;
                this.startIndex    = 0;
                await this.dragStart(data)
            };
            TabHeaderSortZone.prototype.dragStart = async function() {
                order.push([
                    'super-dragStart',
                    this.dragComponent?.dockSourceOwnershipId,
                    this.dragComponent?.dockItemId,
                    this.dragComponent?.dockSourceWorkspaceId
                ])
            };

            try {
                zone.sortGroup              = 'delayed-tab-group';
                zone.dragCoordinator        = null;
                zone.resolveDragCoordinator = () => {
                    order.push('resolve-start');
                    return pending.promise.then(resolved => {
                        zone.dragCoordinator = resolved;
                        order.push('resolve-done');
                        return resolved
                    })
                };

                const starting = zone.onDragStart({
                    path: [{id: 'delayed-tab-0', cls: ['neo-tab-header-button']}]
                });

                await Promise.resolve();
                await Promise.resolve();

                expect(order, 'base onDragStart must wait for delayed coordinator warm-up').toEqual(['resolve-start']);
                expect(tab.dockSourceOwnershipId).toBeUndefined();

                pending.resolve({resolveSourceOwnership: () => 'group-delayed-tab'});
                await starting;

                expect(order).toEqual([
                    'resolve-start',
                    'resolve-done',
                    ['base-onDragStart', true],
                    ['super-dragStart', 'group-delayed-tab', 'terminal', 'ws-main']
                ]);
                expect(tab).toMatchObject({
                    dockItemId           : 'terminal',
                    dockSourceOwnershipId: 'group-delayed-tab',
                    dockSourceWorkspaceId: 'ws-main'
                });
                expect(tab.dockGroupNodeId).toBeUndefined()
            } finally {
                TabHeaderSortZone.prototype.onDragStart = originalOnStart;
                TabHeaderSortZone.prototype.dragStart   = originalDragStart;
                zone.destroy()
            }
        })
    })
});
