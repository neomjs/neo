import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        name: 'DockDemoWorkspaceBTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import '../../../../../../src/manager/Instance.mjs'; // defines Neo.get — the container child-add path resolves parents through it
import Component                                           from '../../../../../../src/component/Base.mjs';
import Container                                           from '../../../../../../src/container/Base.mjs';
import DemoBWorkspace, {describeCrossWindowChromeMismatch} from '../../../../../../examples/dashboard/crossWindow/DemoBWorkspace.mjs';
import DockPreview                                         from '../../../../../../src/dashboard/dock/interaction/Preview.mjs';
import PreviewContract                                     from '../../../../../../src/dashboard/dock/model/PreviewContract.mjs';
import DockProjectionReconciler                            from '../../../../../../src/dashboard/dock/projection/Reconciler.mjs';
import WorkspaceDocument                                   from '../../../../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import Operations                                          from '../../../../../../src/dashboard/dock/model/Operations.mjs';
import Persistence                                         from '../../../../../../src/dashboard/dock/model/Persistence.mjs';
import TransactionManager                                  from '../../../../../../src/manager/Transaction.mjs';

import {demoBTourScript, initialDocument} from '../../../../../../examples/dashboard/crossWindow/demoBPerspectives.mjs';
import {createCrossWindowStage}           from '../../../../../../examples/dashboard/crossWindow/DemoBCrossWindowStage.mjs';

/** @summary A caller-controlled settlement gate. @returns {{promise: Promise, resolve: Function}} */
function settlementGate() {
    let resolve;
    const promise = new Promise(settle => resolve = settle);
    return {promise, resolve}
}

/**
 * @summary Installs deterministic popup-vessel seams for the worker-side workspace specs.
 * The real OS-window round-trip is owned by the E2E witness; these seams isolate document
 * ownership, rollback, and no-spawn behavior without weakening their call contract.
 * @param {Object} [options={}]
 * @param {Error|null} [options.openError=null]
 * @param {Error|null} [options.closeError=null]
 * @param {Boolean} [options.closeResult=true]
 * @param {Boolean|Function} [options.nativeCloseResult=true]
 * @param {Boolean|Function} [options.nativeFocusResult=true]
 * @param {Boolean} [options.nativeMoveResult=true]
 * @returns {Object}
 */
function installWindowVessel({
    openError=null,
    closeError=null,
    closeResult=true,
    nativeCloseResult=true,
    nativeFocusResult=true,
    nativeMoveResult=true
} = {}) {
    let previous = {
            getWindowData     : Neo.Main.getWindowData,
            windowClose       : Neo.Main.windowClose,
            windowNativeClose : Neo.Main.windowNativeClose,
            windowNativeFocus : Neo.Main.windowNativeFocus,
            windowNativeMoveTo: Neo.Main.windowNativeMoveTo,
            windowOpen        : Neo.Main.windowOpen
        },
        state = {
            closeCalls: [], closeCount: 0, nativeCloseCalls: [], nativeMoveCalls: [],
            events    : [], focusCalls: [], openCalls: [], openCount: 0
        };

    Neo.Main.getWindowData = async () => ({
        screen    : {availHeight: 1000, availLeft: 0, availTop: 0, availWidth: 1600},
        screenLeft: 10,
        screenTop : 20
    });
    Neo.Main.windowOpen    = async data => {
        state.openCalls.push(data);
        state.openCount++;
        if (openError) throw openError;
        return true
    };
    Neo.Main.windowClose   = async data => {
        state.closeCalls.push(data);
        state.closeCount++;
        if (closeError) throw closeError;
        return closeResult
    };
    Neo.Main.windowNativeClose = async data => {
        state.nativeCloseCalls.push(data);
        return typeof nativeCloseResult === 'function' ? nativeCloseResult(data) : nativeCloseResult
    };
    Neo.Main.windowNativeFocus = async data => {
        state.focusCalls.push(data);
        state.events.push('focus');
        return typeof nativeFocusResult === 'function' ? nativeFocusResult(data) : nativeFocusResult
    };
    Neo.Main.windowNativeMoveTo = async data => {
        state.nativeMoveCalls.push(data);
        return nativeMoveResult
    };

    return {
        get closeCount() { return state.closeCount },
        get closeCalls() { return state.closeCalls },
        get events() { return state.events },
        get focusCalls() { return state.focusCalls },
        get nativeCloseCalls() { return state.nativeCloseCalls },
        get nativeMoveCalls() { return state.nativeMoveCalls },
        get openCalls() { return state.openCalls },
        get openCount() { return state.openCount },
        restore() {
            Object.assign(Neo.Main, {
                getWindowData     : previous.getWindowData,
                windowClose       : previous.windowClose,
                windowNativeClose : previous.windowNativeClose,
                windowNativeFocus : previous.windowNativeFocus,
                windowNativeMoveTo: previous.windowNativeMoveTo,
                windowOpen        : previous.windowOpen
            })
        }
    }
}

/**
 * @summary Installs exact child-window binding seams for vessel-owner tests.
 * A child binds through the REAL `Neo.manager.Transaction`, presenting the identity its opener handed
 * `Main.windowOpen` — the URL never stands in for ownership. Each bound child carries the
 * production-shaped native route minted by its opener. The manager fires `bind` synchronously and
 * discards the handler's promise, so the harness re-seats the workspace's listener through a wrapper
 * that keeps it: a connect is awaited to the handler's settlement.
 * @param {Neo.component.Base} workspace
 * @returns {{addedTo: Function, connect: Function, disconnect: Function, register: Function, restore: Function}}
 */
function installWindowConnectHarness(workspace) {
    let previous = {
            getWindowData: Neo.Main.getWindowData,
            managerGet   : Neo.manager.Window.get,
            windowOpen   : Neo.Main.windowOpen
        },
        bindings       = new Map(),
        managerRecords = new Map(),
        windows        = new Map();

    const onBind = data => {
        const settled = workspace.onTopologyBind(data);

        bindings.set(data.windowId, settled);

        return settled
    };

    TransactionManager.un({bind: workspace.onTopologyBind, scope: workspace});
    TransactionManager.on({bind: onBind, scope: workspace});

    Neo.Main.getWindowData = async () => ({
        innerHeight: 700,
        outerHeight: 740,
        screen     : {availHeight: 1000, availLeft: 0, availTop: 0, availWidth: 1600},
        screenLeft : 10,
        screenTop  : 20
    });
    Neo.manager.Window.get = windowId => managerRecords.get(windowId) ?? previous.managerGet.call(Neo.manager.Window, windowId);

    return {
        addedTo(windowId) {
            return windows.get(windowId)?.added ?? []
        },

        /**
         * A child window boots with the identity its opener wrote into its carrier and is admitted the
         * way `worker/App#registerApp` admits it. Settles with the workspace's bind handler — or at once
         * when the manager routed the window elsewhere (a fork, a slot the host never reserved).
         * @param {String} windowId
         * @param {Object} topologyIdentity
         * @returns {Promise<void>}
         */
        async connect(windowId, topologyIdentity) {
            let added       = [],
                nativeRoute = {
                    capabilities   : {close: true, focus: true, position: true},
                    nativeHandleKey: `handle-${windowId}`,
                    ownerWindowId  : workspace.windowId,
                    targetWindowId : windowId
                };

            windows.set(windowId, {added});
            managerRecords.set(windowId, {
                innerRect: {height: 320, width: 480, x: 40, y: 60},
                outerRect: {height: 360, width: 480, x: 40, y: 60},
                nativeRoute
            });
            Neo.apps[windowId] = {
                mainView: {
                    add: pane => added.push(pane)
                }
            };

            // An identity the carrier holds binds synchronously inside the admission; a forked one
            // after the carrier answered — awaited, so the handler's promise exists when read.
            await TransactionManager.admit({topologyIdentity, windowId});

            await bindings.get(windowId);

            // The Group's native lifecycle subscribes to `bind` independently of this host, and
            // `fire('bind')` awaits NO subscriber — so the host handler settling does not mean the
            // vessel source has finished admitting this window. Production polls the published
            // connection for exactly this reason (`waitForTearOutVessel`); a witness must too, or it
            // reads the observable one tick before the thing it is meant to observe exists.
            for (let attempt = 0; attempt < 50; attempt++) {
                const source   = workspace.nativeWindows?.sources.get(workspace.vesselSourceId),
                      settling = [...(source?.admissions.values() ?? [])]
                          .some(entry => entry.connectingWindowId === windowId && !entry.connected);

                if (!settling) break;

                await new Promise(resolve => setTimeout(resolve, 0))
            }
        },

        /**
         * The window left the shared heap: the manager releases its binding and announces it.
         * @param {String} windowId
         */
        async disconnect(windowId) {
            TransactionManager.release(windowId);

            // `fire('release')` awaits no subscriber either, and the Group's native lifecycle runs
            // its unbind and released effects afterwards — the reintegration a witness reads here is
            // the tail of that chain, not of the call above.
            for (let tick = 0; tick < 10; tick++) {
                await new Promise(resolve => setTimeout(resolve, 0))
            }
        },

        register(windowId, {
            innerRect={height: 520, width: 600, x: 874, y: 55},
            outerRect={height: 560, width: 600, x: 874, y: 55}
        } = {}) {
            managerRecords.set(windowId, {
                innerRect,
                outerRect,
                nativeRoute: {
                    capabilities   : {close: true, focus: true, position: true},
                    nativeHandleKey: `handle-${windowId}`,
                    ownerWindowId  : workspace.windowId,
                    targetWindowId : windowId
                }
            })
        },

        restore() {
            TransactionManager.un({bind: onBind, scope: workspace});
            TransactionManager.on({bind: workspace.onTopologyBind, scope: workspace});
            Object.assign(Neo.Main, {
                getWindowData: previous.getWindowData,
                windowOpen   : previous.windowOpen
            });
            Neo.manager.Window.get = previous.managerGet;
            windows.forEach((value, windowId) => {
                const bound = TransactionManager.findByWindow(windowId);

                // a forked newcomer's own Group leaves with the arm; the host's Group is the fixture's
                bound && bound.groupId !== workspace.topologyGroupId && TransactionManager.retireGroup(bound.groupId);
                delete Neo.apps[windowId]
            })
        }
    }
}

/**
 * @summary Contract specs for the Demo-B workspace: the dock-holder contract, the live
 * perspective capture→load round-trip over the real store, pane-instance permanence across
 * re-projections, the pop-out bookkeeping guards, and the store-born switcher. The window
 * side of pop-out (real popup + reparent) is live-surface behavior; the e2e sibling leaf
 * owns it post-merge — these specs pin every seam the workspace itself decides.
 */
test.describe('Neo.examples.dashboard.crossWindow.DemoBWorkspace', () => {
    let hostGroupId,
        workspace;

    // The Group's vessel-source views. These read the state that used to live on this host as
    // `tearOutConnects` / `tearOutPanes` / `tearOutRetirements`: a provisional connection before the
    // terminal/connect race resolves, committed ownership after it, and the closes still awaiting
    // platform acknowledgement. Asserting through them is what proves the state actually moved.
    const admissionOf  = itemId => workspace.nativeWindows?.getAdmission(workspace.vesselSourceId, `popup:${itemId}`),
          connectionOf = itemId => workspace.nativeWindows?.getConnection(workspace.vesselSourceId, `popup:${itemId}`),
          ownerOf      = itemId => workspace.nativeWindows?.getOwner(workspace.vesselSourceId, `popup:${itemId}`),
          retiringOf   = itemId => (workspace.nativeWindows?.pendingRetirements(workspace.vesselSourceId) ?? [])
              .some(vessel => vessel.itemId === itemId),
          // Retirement authority is the Group's: it opens the retirement, invokes the host's close
          // effect and keeps that authority when the close is refused. Calling the effect directly
          // exercises the platform call without the authority that makes a retry possible.
          retireVessel = vessel => workspace.nativeWindows.retire(workspace.vesselSourceId, vessel),
          // Seeding a provisional connection has no public setter by design — only a real binding
          // publishes one — so a test that needs one starts from the source's own registry.
          seedConnection = (itemId, connection) =>
              workspace.nativeWindows.sources.get(workspace.vesselSourceId).connections.set(`popup:${itemId}`, {itemId, ...connection});

    test.beforeEach(() => {
        // The host window binds into a Group the way its app registration does — before the workspace
        // constructs, as in production, so its participants register into that Group; every slot the
        // workspace reserves lives in it too, and `topologyGroupId` reads it back.
        hostGroupId = TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: 'main'}).groupId;
        workspace   = Neo.create(DemoBWorkspace, {windowId: Neo.config.windowId})
    });

    test.afterEach(() => {
        const windowId = workspace?.windowId;
        let bound;

        workspace?.destroy?.();
        workspace = null;

        // The host's Group leaves with the arm — released slots and their leases included, which a
        // live-window lookup could not find — so nothing of this window survives into the next one,
        // or into the next spec file this worker runs.
        TransactionManager.retireGroup(hostGroupId);

        while ((bound = TransactionManager.findByWindow(windowId))) {
            TransactionManager.retireGroup(bound.groupId)
        }
    });

    /**
     * @summary Announces a window's release the way the manager does for a physical death — the host
     * answers only for its own Group.
     * @param {String} windowId
     * @param {String} [workspaceKey='main']
     */
    // One `release` reaches every subscriber in production: this host AND the Group's native
    // lifecycle, which owns the vessel half. A witness driving only the host handler cannot see a
    // tear-out retire at all, so this drives both and resolves when the native half has settled.
    const releaseWindow = (windowId, workspaceKey='main') => {
        const data = {generation: 1, groupId: workspace.topologyGroupId, windowId, workspaceKey};

        return Promise.all([workspace.onTopologyRelease(data), workspace.nativeWindows?.onRelease(data)])
    };

    test('a human document publication enters the Group cursor and is undoable', async () => {
        const before     = WorkspaceDocument.clone(workspace.dockModel);
        const itemId     = Object.keys(before.items)[0];
        const descriptor = {operation: 'setItemLocked', itemId, locked: true};
        const changed    = Operations.applyOperation(before, descriptor);
        expect(changed.errors).toEqual([]);
        TransactionManager.setHistoryDepth({groupId: hostGroupId, depth: 5});
        await workspace.onWorkspaceDocumentChange(DemoBWorkspace.MAIN_WORKSPACE_ID, changed.document, {descriptor});
        expect(TransactionManager.get(hostGroupId).history?.count ?? 0).toBe(1);
        await TransactionManager.undo({groupId: hostGroupId});
        expect(workspace.dockModel).toEqual(before);
        await TransactionManager.redo({groupId: hostGroupId});
        expect(workspace.dockModel.items[itemId].locked).toBe(true);
        await workspace.awaitProjectionIdle()
    });

    test('history-disabled transfers retain their committed before-document receipt', async () => {
        TransactionManager.setHistoryDepth({groupId: hostGroupId, depth: 0});
        const before = WorkspaceDocument.clone(workspace.dockModel);
        const pair   = {sourceWorkspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID,
            targetWorkspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID,
            descriptor       : {operation: 'transferItem', itemId: 'workbench',
                sourceWorkspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID,
                targetWorkspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID,
                target           : {operation: 'addTab', tabsNodeId: 'popup-tabs'}}};
        expect(await workspace.adoptCommittedTransferPair(pair)).toBe(true);
        expect(pair.sourceBefore).toEqual(before);
        expect(workspace.popupDocument.items.workbench).toEqual(before.items.workbench);
        expect(TransactionManager.get(hostGroupId).history).toBeNull();
        await workspace.awaitProjectionIdle()
    });

    test('the holder contract: an own cloned stage, readable before any operation', () => {
        const doc = workspace.getDockZoneDocument();

        expect(doc).not.toBe(initialDocument);
        expect(doc.nodes.root.zones.center.nodeId).toBe('workbench-tabs');
        expect(doc.nodes['side-tabs'].items).toEqual(['inspector', 'timeline', 'console'])
    });

    test('tour completion reads the current beat authority after its caption callback', () => {
        const totalBeats = DemoBWorkspace.totalBeats,
              caption    = workspace.setTourCaption,
              progress   = workspace.setPipProgress,
              calls      = [];

        try {
            DemoBWorkspace.totalBeats = () => {
                calls.push('early beat read');
                return []
            };
            workspace.setTourCaption = () => {
                calls.push('caption');
                DemoBWorkspace.totalBeats = () => {
                    calls.push('current beat read');
                    return [{}, {}]
                }
            };
            workspace.setPipProgress = count => calls.push(['progress', count]);

            expect(workspace.onTourComplete({log: []})).toBeUndefined();
            expect(calls).toEqual(['caption', 'current beat read', ['progress', 2]])
        } finally {
            DemoBWorkspace.totalBeats = totalBeats;
            workspace.setTourCaption = caption;
            workspace.setPipProgress = progress
        }
    });

    test('this host conditionally activates one semantic cross-window step', () => {
        const steps = demoBTourScript.scenes.flatMap(scene => scene.steps)
            .filter(step => step.type === 'cross-window');

        expect(workspace.tourRunner.crossWindowExecutor).toBe(workspace);
        expect(steps).toEqual([{
            type             : 'cross-window',
            itemId           : 'workbench',
            sourceWorkspaceId: 'demo-b-main',
            targetWorkspaceId: 'demo-b-popup',
            targetNodeId     : 'popup-tabs',
            caption          : 'drag(workbench → popup): one real pointer gesture crosses two active OS windows. The worker instance and counter never reset.'
        }])
    });

    test('capture → load round-trip through the REAL store: one committed swap, honest names', async () => {
        const panes        = {...workspace.paneCache},
              assertTitles = () => {
                  const document = workspace.getDockZoneDocument(), host = workspace.getReference('dock-host-b');
                  for (const [nodeId, node] of Object.entries(document.nodes)) {
                      if (node.type !== 'tabs') continue;
                      const buttons = host.down({dockNodeId: nodeId}).getTabButtons();
                      expect(buttons).toHaveLength(node.items.length);
                      node.items.forEach((itemId, index) => {
                          expect(workspace.paneCache[itemId]).toBe(panes[itemId]);
                          expect(panes[itemId].header?.text).toBe(document.items[itemId].title);
                          expect(buttons[index].text).toBe(document.items[itemId].title)
                      })
                  }
              };

        assertTitles();
        // capture the boot stage under a name
        const captured = workspace.capturePerspective('Focus');

        expect(captured.saved).toBe(true);
        expect(captured.errors).toEqual([]);

        // mutate the live document (a committed split)
        const result = workspace.applyDockZoneOperation({
            operation  : 'splitNode', itemId: 'timeline', targetNodeId: 'workbench-tabs',
            orientation: 'vertical', edge: 'bottom'
        });

        expect(result.errors).toEqual([]);
        workspace.dockModel = result.document;
        await workspace.refreshDockWorkspace();
        assertTitles();

        expect(workspace.getDockZoneDocument().nodes['split-workbench-tabs-0']).toBeTruthy();

        // loading the name restores the captured shape — the split is gone again
        const loaded = await workspace.loadPerspectiveByName('Focus');

        expect(loaded.loaded).toBe(true);
        expect(workspace.getDockZoneDocument().nodes['split-workbench-tabs-0']).toBeUndefined();
        expect(workspace.getDockZoneDocument().nodes.root.zones.center.nodeId).toBe('workbench-tabs');
        await workspace.awaitProjectionIdle();
        assertTitles()
    });

    test('loading an unknown perspective fails closed and mutates nothing', async () => {
        const before = JSON.stringify(workspace.getDockZoneDocument());
        const loaded = await workspace.loadPerspectiveByName('Nope');

        expect(loaded.loaded).toBe(false);
        expect(loaded.errors.join()).toContain('no perspective named');
        expect(JSON.stringify(workspace.getDockZoneDocument())).toBe(before)
    });

    test('pane instances are PERMANENT: the same objects survive a re-projection', async () => {
        const
            workbenchBefore = workspace.resolvePane('workbench', initialDocument.items.workbench),
            inspectorBefore = workspace.resolvePane('inspector', initialDocument.items.inspector),
            chromeBefore    = DockProjectionReconciler.collectProjectedTabs(
                workspace.getReference('dock-host-b').items[0]
            );

        await workspace.refreshDockWorkspace();

        const chromeAfter = DockProjectionReconciler.collectProjectedTabs(
            workspace.getReference('dock-host-b').items[0]
        );

        expect(workspace.resolvePane('workbench', initialDocument.items.workbench)).toBe(workbenchBefore);
        expect(workspace.resolvePane('inspector', initialDocument.items.inspector)).toBe(inspectorBefore);
        expect(workbenchBefore.isDestroyed).toBeFalsy();
        expect([...chromeAfter.keys()]).toEqual([...chromeBefore.keys()]);
        chromeBefore.forEach((tab, nodeId) => expect(chromeAfter.get(nodeId)).toBe(tab))
    });

    test('popOutPane guards: unknown, uncached, and double detach all fail closed', async () => {
        // unknown item: no cache entry, no home
        let result = await workspace.popOutPane('ghost');
        expect(result.detached).toBe(false);

        // materialize the pane cache, then detach legitimately would need window seams —
        // assert the DOUBLE-detach guard by staging the bookkeeping directly
        workspace.resolvePane('workbench', initialDocument.items.workbench);
        workspace.detachedPanes.workbench = {tabsNodeId: 'workbench-tabs', windowId: null};

        result = await workspace.popOutPane('workbench');
        expect(result.detached).toBe(false);
        expect(result.errors.join()).toContain('workbench')
    });

    test('click pop-out and return each record one atomic Group row and can repeat', async () => {
        const vessel = installWindowVessel();
        workspace.resolvePane('workbench', initialDocument.items.workbench);
        try {
            for (let cycle = 0; cycle < 2; cycle++) {
                expect(await workspace.popOutPane('workbench')).toEqual({detached: true, errors: []});
                expect(TransactionManager.get(hostGroupId).history.count).toBe(cycle * 2 + 1);
                expect(workspace.dockModel.items.workbench).toBeUndefined();
                expect(workspace.popupDocument.items.workbench).toEqual(initialDocument.items.workbench);
                expect(await workspace.reattachPane('workbench')).toEqual({reattached: true, errors: []});
                expect(TransactionManager.get(hostGroupId).history.count).toBe(cycle * 2 + 2);
                expect(workspace.dockModel.items.workbench).toEqual(initialDocument.items.workbench);
                expect(workspace.popupDocument.items.workbench).toBeUndefined();
                await workspace.awaitProjectionIdle()
            }
        } finally {
            vessel.restore()
        }
    });

    test('reattach keeps home ownership when native close throws', async () => {
        const vessel = installWindowVessel({closeError: new Error('native close refused')}),
              pane   = workspace.resolvePane('workbench', initialDocument.items.workbench),
              closes = [],
              close  = Neo.Main.windowClose;

        Neo.Main.windowClose = data => {
            closes.push({
                mainOwns       : Boolean(workspace.dockModel.items.workbench),
                popupReleased  : !workspace.popupDocument.items.workbench,
                bookkeepingGone: !workspace.detachedPanes.workbench,
                samePane       : workspace.paneCache.workbench === pane
            });
            return close(data)
        };

        try {
            expect(await workspace.popOutPane('workbench')).toEqual({detached: true, errors: []});
            expect(await workspace.reattachPane('workbench')).toEqual({
                errors: ['popup close failed: native close refused'], reattached: true
            });
            expect(closes).toEqual([{
                mainOwns: true, popupReleased: true, bookkeepingGone: true, samePane: true
            }]);
            await workspace.awaitProjectionIdle();
            expect(workspace.resolvePane('workbench', initialDocument.items.workbench)).toBe(pane);
            expect(pane.isDestroyed).toBeFalsy();
            expect(workspace.vesselReservations.has('popup:workbench')).toBe(false);
            expect((await workspace.reattachPane('workbench')).reattached).toBe(false);
            expect(vessel.closeCount).toBe(1);
            expect(TransactionManager.get(hostGroupId).history.count).toBe(2)
        } finally {
            vessel.restore()
        }
    });

    test('a refused popup returns its pane without erasing an intervening Group edit', async () => {
        const vessel = installWindowVessel();
        workspace.resolvePane('workbench', initialDocument.items.workbench);
        Neo.Main.windowOpen = async () => {
            await workspace.workspaceSet.commit(DemoBWorkspace.MAIN_WORKSPACE_ID,
                [{operation: 'setItemLocked', itemId: 'console', locked: true}], {provenance: {origin: 'agent'}});
            return false
        };
        try {
            const result = await workspace.popOutPane('workbench');
            expect(result.detached).toBe(false);
            expect(workspace.dockModel.items.console.locked).toBe(true);
            expect(workspace.dockModel.nodes['workbench-tabs'].items).toEqual(['workbench']);
            expect(workspace.popupDocument.items.workbench).toBeUndefined();
            expect(TransactionManager.get(hostGroupId).history.count).toBe(3);
            await workspace.awaitProjectionIdle()
        } finally {
            vessel.restore()
        }
    });

    test('a competing G1 child cannot steal a pane already owned by the workspace target', async () => {
        const harness = installWindowConnectHarness(workspace),
              pane    = workspace.resolvePane('workbench', initialDocument.items.workbench),
              moved   = Operations.transferItem(
                  workspace.dockModel,
                  DemoBWorkspace.createPopupDocument(),
                  {
                      itemId: 'workbench', sourceWorkspaceId: 'demo-b-main', targetWorkspaceId: 'demo-b-popup',
                      target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}
                  }
              );

        workspace.dockModel     = moved.sourceDocument;
        workspace.popupDocument = moved.targetDocument;
        workspace.detachedPanes.workbench = {
            tabsNodeId: 'workbench-tabs',
            windowId  : 'workspace-target',
            windowName: 'demo-b-cross-window'
        };

        try {
            // a newcomer naming the host's Group under a slot the host never reserved binds a free slot
            // in the manager — and the host, which answers only for its reservations, ignores it
            await harness.connect('competing-g1', {
                generationToken: 'forged', groupId: workspace.topologyGroupId, workspaceKey: 'popup:workbench'
            });

            expect(harness.addedTo('competing-g1')).toEqual([]);
            expect(workspace.detachedPanes.workbench.windowId).toBe('workspace-target');
            expect(workspace.paneCache.workbench).toBe(pane)
        } finally {
            harness.restore()
        }
    });

    test('the workspace stage mounts the one child that binds its reserved slot — never a forged or replayed identity', async () => {
        const harness = installWindowConnectHarness(workspace),
              mounts  = [];
        let stageOpen;

        workspace.timeout = () => new Promise(() => {});
        workspace.mountCrossWindowTarget = async (app, windowId) => {
            mounts.push(windowId);
            workspace.crossWindowStageResolve?.({
                hostId: 'workspace-host', windowId, workspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID
            })
        };
        Neo.Main.windowOpen = async data => {
            stageOpen = data;

            // a stranger presenting the reserved slot under a foreign token forks into its own Group
            await harness.connect('forged-child', {...data.topologyIdentity, generationToken: 'forged'});

            await harness.connect('workspace-child', data.topologyIdentity);
            return true
        };

        try {
            expect(await workspace.openCrossWindowStage()).toMatchObject({windowId: 'workspace-child'});

            const params = new URL(stageOpen.url, 'https://example.test').searchParams;

            expect([...params.keys()], 'the URL names the workspace; the owner rides the carrier').toEqual(['workspaceId']);
            expect(stageOpen.topologyIdentity).toEqual({
                generationToken: expect.any(String),
                groupId        : workspace.topologyGroupId,
                workspaceKey   : DemoBWorkspace.POPUP_WORKSPACE_ID
            });
            expect(harness.addedTo('forged-child')).toEqual([]);
            expect(mounts).toEqual(['workspace-child']);

            // the same identity presented again while its binder lives forks — the stage mounts once
            await harness.connect('workspace-replay', stageOpen.topologyIdentity);
            expect(mounts).toEqual(['workspace-child'])
        } finally {
            harness.restore()
        }
    });

    for (const disposition of ['current', 'replaced', 'revoked', 'destroyed']) {
        test(`stage binding resumes after geometry with a ${disposition} host admission`, async () => {
            const windowId    = 'stage-geometry-child',
                  workspaceId = DemoBWorkspace.POPUP_WORKSPACE_ID,
                  previous    = Neo.main.addon.WindowPosition,
                  geometry    = settlementGate(),
                  entered     = settlementGate(),
                  calls       = [],
                  app         = {mainView: {}};
            let binding;

            Neo.apps[windowId] = app;
            Neo.main.addon.WindowPosition = {setConfigs: data => {
                entered.resolve(data);
                return geometry.promise
            }};
            workspace.reserveVessel(workspaceId, 'workspace-target');
            workspace.mountCrossWindowTarget = () => calls.push('stale');

            try {
                binding = workspace.onTopologyBind({groupId: hostGroupId, windowId, workspaceKey: workspaceId});
                await expect(entered.promise).resolves.toEqual({observeMovement: true, observeResize: true, windowId});
                expect(calls).toEqual([]);

                workspace.mountCrossWindowTarget = (...args) => calls.push(args);
                if (disposition === 'replaced') {
                    const reservation = workspace.vesselReservations.get(workspaceId);
                    workspace.vesselReservations.set(workspaceId, {...reservation})
                } else if (disposition === 'revoked') {
                    workspace.revokeVessel(workspaceId)
                } else if (disposition === 'destroyed') {
                    workspace.destroy()
                }

                geometry.resolve();
                await binding;
                expect(calls).toEqual(disposition === 'current' ? [[app, windowId, workspaceId]] : [])
            } finally {
                geometry.resolve();
                await binding?.catch(() => {});
                Neo.main.addon.WindowPosition = previous;
                delete Neo.apps[windowId]
            }
        })
    }

    test('registered native effects resolve current host facades and the embodiment after geometry', async () => {
        const windowId   = 'native-geometry-child',
              previous   = Neo.main.addon.WindowPosition,
              embodiment = workspace.tearOutEmbodiment,
              effects    = workspace.nativeWindows.sources.get(workspace.vesselSourceId).effects,
              geometry   = settlementGate(),
              entered    = settlementGate(),
              calls      = [],
              request    = {itemId: 'timeline'},
              vessel     = {itemId: 'timeline', windowName: 'live-vessel'},
              context    = {app: {}, itemId: 'timeline', windowId};
        let preparing;

        Neo.apps[windowId] = context.app;
        Neo.main.addon.WindowPosition = {setConfigs: () => {
            entered.resolve();
            return geometry.promise
        }};
        workspace.openTearOutVessel = data => { calls.push(['open', data]); return vessel };
        workspace.closeTearOutVessel = data => { calls.push(['close', data]); return false };

        try {
            expect(effects.open(request)).toBe(vessel);
            expect(effects.close(vessel)).toBe(false);
            preparing = effects.prepare(context);
            await entered.promise;
            workspace.tearOutEmbodiment = {stage: data => { calls.push(['stage', data]); return false }};
            geometry.resolve();

            await expect(preparing).resolves.toBe(true);
            expect(context.staged).toBe(false);
            expect(calls).toEqual([
                ['open', request], ['close', vessel], ['stage', {itemId: 'timeline', windowId}]
            ])
        } finally {
            geometry.resolve();
            await preparing?.catch(() => {});
            workspace.tearOutEmbodiment = embodiment;
            Neo.main.addon.WindowPosition = previous;
            delete Neo.apps[windowId]
        }
    });

    test('destroy during real native stage rendering cannot publish a connection or close a window', async () => {
        const windowId   = 'native-render-child',
              vessel     = installWindowVessel(),
              owner      = workspace.nativeWindows,
              sourceId   = workspace.vesselSourceId,
              source     = owner.sources.get(sourceId),
              embodiment = workspace.tearOutEmbodiment,
              pane       = workspace.resolvePane('timeline', initialDocument.items.timeline),
              rendered   = settlementGate(),
              entered    = settlementGate();
        let binding, target;

        Neo.apps[windowId] = {};
        target = Neo.create(Container, {items: [], windowId});
        Neo.apps[windowId].mainView = target;
        target.promiseUpdate = () => { entered.resolve(); return rendered.promise };

        try {
            await owner.acquire(sourceId, {
                itemId: 'timeline', proxyRect: {height: 320, width: 480, x: 40, y: 60}
            });
            expect(owner.getAdmission(sourceId, 'popup:timeline')).toBeTruthy();

            binding = owner.onBind({generation: 1, groupId: hostGroupId, windowId, workspaceKey: 'popup:timeline'});
            await entered.promise;
            expect(embodiment.isStaged('timeline')).toBe(true);
            expect(pane.parent).toBe(target);
            expect(owner.getConnection(sourceId, 'popup:timeline')).toBeNull();

            workspace.destroy();
            rendered.resolve();
            await expect(binding).resolves.toBeUndefined();

            expect(embodiment.isDestroyed).toBe(true);
            expect(owner.sources.get(sourceId)).toBe(source);
            expect(source.active).toBe(false);
            expect(owner.getConnection(sourceId, 'popup:timeline')).toBeNull();
            expect(owner.getOwner(sourceId, 'popup:timeline')).toBeNull();
            expect(vessel.nativeCloseCalls).toEqual([]);
            expect(vessel.closeCalls).toEqual([])
        } finally {
            rendered.resolve();
            await binding?.catch(() => {});
            target?.destroy();
            delete Neo.apps[windowId];
            vessel.restore()
        }
    });

    test('click pop-out admits the one child that binds its reserved slot, even when the bind beats open settlement', async () => {
        const harness = installWindowConnectHarness(workspace),
              pane    = workspace.resolvePane('workbench', initialDocument.items.workbench);
        let clickOpen;

        Neo.Main.windowOpen = async data => {
            clickOpen = data;
            await harness.connect('click-child', data.topologyIdentity);
            return true
        };

        try {
            expect(await workspace.popOutPane('workbench')).toEqual({detached: true, errors: []});

            const params = new URL(clickOpen.url, 'https://example.test').searchParams;

            expect([...params.keys()], 'the URL names the pane; the owner rides the carrier').toEqual(['popout']);
            expect(clickOpen.topologyIdentity).toEqual({
                generationToken: expect.any(String),
                groupId        : workspace.topologyGroupId,
                workspaceKey   : 'popup:workbench'
            });
            expect(harness.addedTo('click-child')).toEqual([pane]);
            expect(workspace.detachedPanes.workbench.windowId).toBe('click-child');

            await harness.connect('click-replay', clickOpen.topologyIdentity);

            expect(harness.addedTo('click-replay')).toEqual([]);
            expect(workspace.detachedPanes.workbench.windowId).toBe('click-child')
        } finally {
            harness.restore()
        }
    });

    test('a child presenting an expired or revoked reservation forks and reparents nothing — the pending record left with the slot', async () => {
        const harness = installWindowConnectHarness(workspace);
        let clickOpen;

        // The popup opens but its window never connects.
        Neo.Main.windowOpen = async data => {
            clickOpen = data;
            return true
        };
        TransactionManager.reconnectLeaseMs = 20;

        try {
            expect(await workspace.popOutPane('workbench')).toEqual({detached: true, errors: []});
            expect(workspace.vesselReservations.get('popup:workbench')).toMatchObject({flow: 'click-popout', windowId: null});

            // The lease runs out: the manager frees the slot, the workspace forgets the pending child.
            await expect.poll(() => TransactionManager.getBinding(workspace.topologyGroupId, 'popup:workbench')).toBeNull();

            expect(workspace.vesselReservations.has('popup:workbench'), 'the pending record left with the slot').toBe(false);

            await harness.connect('late-child', clickOpen.topologyIdentity);

            expect(TransactionManager.findByWindow('late-child').groupId, 'a dead lineage forks away').not.toBe(workspace.topologyGroupId);
            expect(harness.addedTo('late-child'), 'nothing was reparented into the late window').toEqual([]);
            expect(workspace.detachedPanes.workbench.windowId).toBeNull();

            // A revoked reservation is dead the same way.
            TransactionManager.reconnectLeaseMs = 20000;

            const revoked = workspace.reserveVessel('popup:revoked', 'click-popout', 'demo-b-revoked');

            workspace.revokeVessel('popup:revoked');

            expect(workspace.vesselReservations.has('popup:revoked')).toBe(false);

            await harness.connect('revoked-child', revoked);

            expect(TransactionManager.findByWindow('revoked-child').groupId).not.toBe(workspace.topologyGroupId);
            expect(harness.addedTo('revoked-child')).toEqual([])
        } finally {
            TransactionManager.reconnectLeaseMs = 20000;
            harness.restore()
        }
    });

    test('the production resolver keeps the three participants through the host window\'s release and lease expiry; a first boot registers them when its binding is accepted', async () => {
        const groupId = workspace.topologyGroupId,
              keys    = [DemoBWorkspace.MAIN_WORKSPACE_ID, DemoBWorkspace.POPUP_WORKSPACE_ID, DemoBWorkspace.POPUP2_WORKSPACE_ID];

        expect(groupId).toBe(hostGroupId);
        expect(workspace.workspaceSet.ids()).toEqual(keys);

        TransactionManager.reconnectLeaseMs = 20;

        try {
            TransactionManager.release(Neo.config.windowId);

            await expect.poll(() => TransactionManager.getBinding(groupId, 'main')).toBeNull();

            expect(TransactionManager.findByWindow(Neo.config.windowId), 'the live binding is gone').toBeNull();
            expect(workspace.topologyGroupId, 'the Group is remembered, not re-derived').toBe(groupId);
            expect(workspace.workspaceSet.ids(), 'the documents are still the Group\'s').toEqual(keys);
            expect(workspace.workspaceSet.getDocument(DemoBWorkspace.MAIN_WORKSPACE_ID)).toBe(workspace.dockModel)
        } finally {
            TransactionManager.reconnectLeaseMs = 20000
        }

        // A first boot: the window is not bound when the workspace constructs; its participants
        // register when the minted identity is accepted and announced. The fixture instance goes
        // first — this class hosts one live instance at a time — and the afterEach retires the
        // first boot's Group through its window id.
        workspace.destroy();
        workspace = Neo.create(DemoBWorkspace, {windowId: 'demo-b-first-boot'});

        expect(workspace.topologyGroupId).toBeNull();
        expect(workspace.workspaceSet.ids(), 'nothing to join yet').toEqual([]);

        const minted = await TransactionManager.admit({topologyIdentity: {}, windowId: 'demo-b-first-boot'});

        expect(minted.outcome).toBe('minted');
        expect(workspace.topologyGroupId, 'learned from the accepted binding').toBe(minted.groupId);
        expect(workspace.workspaceSet.ids(), 'registered when the Group arrived').toEqual(keys)
    });

    test('the composition host arms BOTH geometry streams: its own window at construction, each admitted vessel before publication', async () => {
        // A host composed from the dock pieces never runs the engine host's constructor, so it does
        // not inherit `observeWindowGeometry` and has to arm the addon itself — and half of the pair
        // is the defect: resize alone leaves manager.Window's row where the vessel was born, so a
        // native titlebar drag of a popup runs its claim against a rect that never follows it. The
        // pointer path cannot stand in: a titlebar placed under the pointer never produces the
        // document-leaving `mouseout` that arms the poll.
        const previous = Neo.main.addon.WindowPosition,
              calls    = [];

        Neo.main.addon.WindowPosition = {setConfigs: async data => { calls.push(data) }};

        // The stub has to be in place before construction, which is where the host arms its own window.
        workspace.destroy();
        workspace = Neo.create(DemoBWorkspace, {windowId: Neo.config.windowId});

        const harness = installWindowConnectHarness(workspace);

        Neo.Main.windowOpen = async data => {
            await harness.connect('geometry-child', data.topologyIdentity);
            return true
        };

        try {
            expect(calls, 'construction arms the host window for movement and resize')
                .toContainEqual({observeMovement: true, observeResize: true, windowId: workspace.windowId});

            expect(await workspace.popOutPane('workbench')).toEqual({detached: true, errors: []});

            expect(calls, 'admission arms the vessel for movement and resize')
                .toContainEqual({observeMovement: true, observeResize: true, windowId: 'geometry-child'});
            expect(calls.filter(call => call.observeMovement !== true), 'never half of the pair').toEqual([])
        } finally {
            harness.restore();
            Neo.main.addon.WindowPosition = previous
        }
    });

    test('tear-out bind-before-terminal embodies the one child holding its slot, and a replay stays inert', async () => {
        const harness      = installWindowConnectHarness(workspace),
              pane         = workspace.resolvePane('timeline', initialDocument.items.timeline),
              sourceParent = pane.parent,
              sourceIndex  = sourceParent.items.indexOf(pane),
              before       = JSON.stringify(workspace.getDockZoneDocument());
        let tearOutOpen;

        Neo.Main.windowOpen = async data => {
            tearOutOpen = data;
            return true
        };

        try {
            expect(await workspace.nativeWindows.acquire(workspace.vesselSourceId, {
                itemId: 'timeline', proxyRect: {height: 320, width: 480, x: 40, y: 60}
            })).toMatchObject({windowName: 'tearout-timeline'});

            // The slot is the GROUP's, not this host's: admission is readable through the source
            // that reserved it, which is the whole of what moved off `vesselReservations`.
            expect(workspace.nativeWindows.getAdmission(workspace.vesselSourceId, 'popup:timeline'))
                .toMatchObject({itemId: 'timeline', windowName: 'tearout-timeline', workspaceKey: 'popup:timeline'});

            const params = new URL(tearOutOpen.url, 'https://example.test').searchParams;

            expect(tearOutOpen.nativeCapabilities).toEqual({close: true, position: true});
            expect([...params.keys()], 'the URL names the pane; the owner rides the carrier').toEqual(['popout']);
            expect(tearOutOpen.topologyIdentity).toEqual({
                generationToken: expect.any(String),
                groupId        : workspace.topologyGroupId,
                workspaceKey   : 'popup:timeline'
            });

            await harness.connect('tear-child', tearOutOpen.topologyIdentity);
            // The published connection is the GROUP's record, which is strictly richer than the
            // host map it replaced: it also names the accepted generation and the gesture that
            // reserved the slot, so a late or replayed binding can be told from the live one.
            expect(connectionOf('timeline')).toEqual({
                generation     : expect.any(Number),
                generationToken: tearOutOpen.topologyIdentity.generationToken,
                gestureToken   : null,
                itemId         : 'timeline',
                windowId       : 'tear-child',
                windowName     : 'tearout-timeline',
                workspaceKey   : 'popup:timeline'
            });
            expect(harness.addedTo('tear-child'), 'the admitted moving vessel renders the live pane pre-terminal')
                .toEqual([pane]);
            expect(JSON.stringify(workspace.getDockZoneDocument()), 'render embodiment mutates no document truth')
                .toBe(before);
            expect(sourceParent.items, 'the hidden stand-in keeps card/header indices stable')
                .toHaveLength(3);
            expect(sourceParent.items[sourceIndex].cls).toContain('neo-dashboard-dock-vessel-placeholder');

            workspace.tearOutHandlers.adoptPane('timeline', {}, connectionOf('timeline') || null);
            expect(harness.addedTo('tear-child'), 'terminal promotion never reparents twice').toEqual([pane]);
            expect(ownerOf('timeline').windowId).toBe('tear-child');
            expect(connectionOf('timeline'), 'committed ownership has only one lifecycle map').toBeNull();

            await harness.connect('tear-replay', tearOutOpen.topologyIdentity);
            expect(harness.addedTo('tear-replay')).toEqual([]);
            expect(ownerOf('timeline').windowId).toBe('tear-child')
        } finally {
            harness.restore()
        }
    });

    test('a refused close during pane stage retains the exact route but never publishes the generation', async () => {
        let admitClose = false;

        const vessel   = installWindowVessel({nativeCloseResult: () => admitClose}),
              harness  = installWindowConnectHarness(workspace),
              stage    = workspace.tearOutEmbodiment.stage,
              restore  = workspace.tearOutEmbodiment.restore,
              restored = [];

        let resolveStage,
            stageEnteredResolve;

        const stageEntered = new Promise(resolve => stageEnteredResolve = resolve),
              stageResult  = new Promise(resolve => resolveStage = resolve),
              sortZone     = {endWindowDrag() {}, startWindowDrag() {}};

        workspace.tearOutEmbodiment.stage = data => {
            stageEnteredResolve(data);
            return stageResult
        };
        workspace.tearOutEmbodiment.restore = data => {
            restored.push(data);
            return true
        };

        try {
            await workspace.tearOutHandlers.onDockTearOutExit({
                itemId: 'timeline', proxyRect: {height: 320, width: 480, x: 40, y: 60}, sortZone
            });

            const open = vessel.openCalls.at(-1),
                  // The slot is the Group's admission now. Mid-stage it names the window it is
                  // binding and stays UNconnected — acceptance is what the stage is still deciding.
                  admitted   = {
                      ...open.topologyIdentity,
                      connected         : false,
                      connectingWindowId: 'tear-stage-race',
                      itemId            : 'timeline',
                      windowName        : 'tearout-timeline'
                  },
                  connecting = harness.connect('tear-stage-race', open.topologyIdentity);

            await expect(stageEntered).resolves.toEqual({itemId: 'timeline', windowId: 'tear-stage-race'});
            expect(admissionOf('timeline'), 'the admitted slot remembers the window it is binding').toMatchObject(admitted);

            await expect(workspace.tearOutHandlers.onDockTearOutCancel({itemId: 'timeline', sortZone})).resolves.toBe(false);

            expect(admissionOf('timeline'), 'a refused close keeps the slot for its retry').toMatchObject(admitted);
            expect(retiringOf('timeline')).toBe(true);
            expect(workspace.tearOutHandlers.activeVessel, 'the machine holds the vessel under its slot and lineage token').toEqual({
                generationToken: open.topologyIdentity.generationToken,
                itemId         : 'timeline',
                windowName     : 'tearout-timeline',
                workspaceKey   : 'popup:timeline'
            });

            resolveStage(true);
            await connecting;

            expect(restored).toEqual([{itemId: 'timeline', windowId: 'tear-stage-race'}]);
            expect(connectionOf('timeline'), 'the dead generation never becomes route authority').toBeNull();
            expect(ownerOf('timeline')).toBeNull();

            admitClose = true;

            await expect(workspace.tearOutHandlers.onDockTearOutCancel({itemId: 'timeline', sortZone})).resolves.toBe(true);
            expect(admissionOf('timeline'), 'the acknowledged close gives the slot record back').toBeNull();
            expect(retiringOf('timeline')).toBe(false);
            expect(workspace.tearOutHandlers.activeVessel).toBeNull();
            expect(vessel.nativeCloseCalls).toEqual([
                {nativeHandleKey: 'handle-tear-stage-race', targetWindowId: 'tear-stage-race', windowId: workspace.windowId},
                {nativeHandleKey: 'handle-tear-stage-race', targetWindowId: 'tear-stage-race', windowId: workspace.windowId}
            ])
        } finally {
            workspace.tearOutEmbodiment.stage   = stage;
            workspace.tearOutEmbodiment.restore = restore;
            harness.restore();
            vessel.restore()
        }
    });

    test('a disconnect during staged committed ownership reintegrates instead of taking the pre-terminal branch', async () => {
        const vessel   = installWindowVessel(),
              harness  = installWindowConnectHarness(workspace),
              stage    = workspace.tearOutEmbodiment.stage,
              isStaged = workspace.tearOutEmbodiment.isStaged,
              restore  = workspace.tearOutEmbodiment.restore,
              restored = [],
              sortZone = {endWindowDrag() {}, startWindowDrag() {}};

        let resolveStage,
            stageEnteredResolve,
            staged = false;

        const stageEntered = new Promise(resolve => stageEnteredResolve = resolve),
              stageResult  = new Promise(resolve => resolveStage = resolve);

        workspace.tearOutEmbodiment.stage = data => {
            staged = true;
            stageEnteredResolve(data);
            return stageResult
        };
        workspace.tearOutEmbodiment.isStaged = () => staged;
        workspace.tearOutEmbodiment.restore = data => {
            restored.push(data);
            staged = false;
            return true
        };

        try {
            await workspace.tearOutHandlers.onDockTearOutExit({
                itemId: 'timeline', proxyRect: {height: 320, width: 480, x: 40, y: 60}, sortZone
            });

            const connecting = harness.connect('tear-stage-committed', vessel.openCalls.at(-1).topologyIdentity);

            await expect(stageEntered).resolves.toEqual({itemId: 'timeline', windowId: 'tear-stage-committed'});
            await expect(workspace.tearOutHandlers.onDockTearOutTerminal({itemId: 'timeline', sortZone})).resolves.toBe(true);
            expect(WorkspaceDocument.findContainingTabsId(workspace.getDockZoneDocument(), 'timeline')).toBeNull();
            expect(ownerOf('timeline').windowId).toBeNull();

            await harness.disconnect('tear-stage-committed');

            expect(WorkspaceDocument.findContainingTabsId(workspace.getDockZoneDocument(), 'timeline'))
                .toBe('side-tabs');
            expect(ownerOf('timeline')).toBeNull();
            expect(workspace.vesselReservations.has('popup:timeline'), 'the dead window\'s slot record is gone').toBe(false);
            expect(restored).toEqual([{itemId: 'timeline', windowId: 'tear-stage-committed'}]);

            resolveStage(false);
            await connecting;

            expect(connectionOf('timeline')).toBeNull();
            expect(ownerOf('timeline')).toBeNull()
        } finally {
            workspace.tearOutEmbodiment.stage     = stage;
            workspace.tearOutEmbodiment.isStaged = isStaged;
            workspace.tearOutEmbodiment.restore   = restore;
            harness.restore();
            vessel.restore()
        }
    });

    test('a tear-out vessel retires only through the exact manager-owned native route', async () => {
        let admitClose = false;

        const vessel       = installWindowVessel({nativeCloseResult: () => admitClose}),
              harness      = installWindowConnectHarness(workspace),
              pane         = workspace.resolvePane('timeline', initialDocument.items.timeline),
              sourceParent = pane.parent,
              sourceIndex  = sourceParent.items.indexOf(pane);

        try {
            await workspace.nativeWindows.acquire(workspace.vesselSourceId, {
                itemId: 'timeline', proxyRect: {height: 320, width: 480, x: 40, y: 60}
            });
            await harness.connect('tear-child', vessel.openCalls.at(-1).topologyIdentity);

            const route = Neo.manager.Window.get('tear-child').nativeRoute;

            route.ownerWindowId = 'wrong-owner';
            await expect(retireVessel({
                itemId: 'timeline', windowName: 'tearout-timeline'
            })).resolves.toBe(false);
            expect(vessel.closeCalls, 'a stale exact route must never downgrade to same-name close').toEqual([]);
            expect(vessel.nativeCloseCalls).toEqual([]);

            route.ownerWindowId = workspace.windowId;

            await expect(retireVessel({
                itemId: 'timeline', windowName: 'tearout-timeline'
            })).resolves.toBe(false);
            expect(connectionOf('timeline'), 'strict close refusal retains recovery routing')
                .toMatchObject({windowId: 'tear-child'});
            expect(sourceParent.items[sourceIndex], 'refused close leaves content home, not in a doomed vessel')
                .toBe(pane);
            expect(workspace.tearOutEmbodiment.isStaged('timeline')).toBe(false);
            expect(retiringOf('timeline'), 'late connects stay fenced during retry authority')
                .toBe(true);

            admitClose = true;

            await expect(retireVessel({
                itemId: 'timeline', windowName: 'tearout-timeline'
            })).resolves.toBe(true);
            expect(connectionOf('timeline')).toBeNull();
            expect(retiringOf('timeline')).toBe(false);
            expect(vessel.nativeCloseCalls).toEqual([
                {nativeHandleKey: 'handle-tear-child', targetWindowId: 'tear-child', windowId: workspace.windowId},
                {nativeHandleKey: 'handle-tear-child', targetWindowId: 'tear-child', windowId: workspace.windowId}
            ])
        } finally {
            harness.restore();
            vessel.restore()
        }
    });

    test('pre-terminal disconnect clears the retained tear-out owner for a successor gesture', async () => {
        const previousTearOut = workspace.tearOutHandlers,
              calls           = [];

        seedConnection('timeline', {windowId: 'tear-pending'});
        workspace.tearOutHandlers = {
            onVesselRetired: data => calls.push(['tear-out', data])
        };

        try {
            await releaseWindow('tear-pending', 'popup:timeline');

            expect(connectionOf('timeline')).toBeNull();
            expect(calls).toEqual([
                ['tear-out', {itemId: 'timeline', windowId: 'tear-pending', windowName: 'tearout-timeline'}]
            ])
        } finally {
            workspace.tearOutHandlers = previousTearOut;
            workspace.nativeWindows.clearConnection(workspace.vesselSourceId, 'popup:timeline')
        }
    });

    test('a successor boundary exit retries retained retirement before opening a fresh vessel', async () => {
        const previousTearOut = workspace.tearOutHandlers,
              calls           = [],
              active          = {itemId: 'timeline', windowName: 'tearout-timeline'},
              data            = {sortZone: {endWindowDrag: () => calls.push('end')}};

        workspace.tearOutHandlers = {
            activeVessel      : active,
            onDockTearOutExit : async value => calls.push(['exit', value]),
            retireActiveVessel: async value => {
                calls.push(['retire', value]);
                return true
            }
        };

        try {
            await expect(workspace.onDockTearOutExit(data)).resolves.toBe(true);
            expect(calls).toEqual([
                ['retire', active],
                ['exit', data]
            ]);

            calls.length = 0;
            workspace.tearOutHandlers.retireActiveVessel = async value => {
                calls.push(['retire', value]);
                return false
            };

            await expect(workspace.onDockTearOutExit(data)).resolves.toBe(false);
            expect(calls).toEqual([['retire', active], 'end'])
        } finally {
            workspace.tearOutHandlers = previousTearOut
        }
    });

    test('tear-out adoption resolves current collaborators after publication settles', async () => {
        const previous = {
                  onWorkspaceDocumentChange: workspace.onWorkspaceDocumentChange,
                  tearOutHandlers          : workspace.tearOutHandlers,
                  nativeWindows            : workspace.nativeWindows
              },
              operation  = {operation: 'detachItem', itemId: 'workbench'},
              vessel     = {workspaceKey: 'popup:workbench'},
              connection = {windowId: 'current-child'},
              calls      = [];
        let release;
        const publication = new Promise(resolve => release = resolve);

        try {
            workspace.onWorkspaceDocumentChange = () => publication;
            workspace.tearOutHandlers = {adoptPane: () => calls.push('stale handler')};
            workspace.nativeWindows = {getConnection: () => ({windowId: 'stale child'})};

            const pending = workspace.onTearOutDocumentChange(workspace.dockModel, operation, vessel);
            expect(calls).toEqual([]);

            workspace.tearOutHandlers = {adoptPane: (...args) => calls.push(args)};
            workspace.nativeWindows = {
                getConnection: (sourceId, workspaceKey) => {
                    expect(sourceId).toBe(workspace.vesselSourceId);
                    expect(workspaceKey).toBe(vessel.workspaceKey);
                    return connection
                }
            };
            release();
            await pending;
            expect(calls).toEqual([['workbench', vessel, connection]])
        } finally {
            release();
            Object.assign(workspace, previous)
        }
    });

    test('tear-out terminal-before-connect adopts only the granted child', async () => {
        const harness = installWindowConnectHarness(workspace),
              pane    = workspace.resolvePane('timeline', initialDocument.items.timeline);
        let tearOutOpen;

        Neo.Main.windowOpen = async data => {
            tearOutOpen = data;
            return true
        };

        try {
            await workspace.nativeWindows.acquire(workspace.vesselSourceId, {
                itemId: 'timeline', proxyRect: {height: 320, width: 480, x: 40, y: 60}
            });

            const operation = {operation: 'detachItem', itemId: 'timeline'},
                  result    = workspace.applyTearOutOperation(operation);

            expect(result.errors).toEqual([]);
            await workspace.onTearOutDocumentChange(result.document, operation);
            await workspace.refreshPromise;

            expect(pane.isDestroyed, 'terminal-first projection preserves the live pane for its late child')
                .toBeFalsy();

            await harness.connect('tear-after-terminal', tearOutOpen.topologyIdentity);

            expect(harness.addedTo('tear-after-terminal')).toEqual([pane]);
            expect(ownerOf('timeline').windowId).toBe('tear-after-terminal')
        } finally {
            harness.restore()
        }
    });

    test('reattachPane falls back to the first tabs node when the remembered home left the tree', async () => {
        // stage a REAL two-document transfer, then remember a home that no longer exists
        workspace.resolvePane('workbench', initialDocument.items.workbench);

        const detached = Operations.transferItem(
            workspace.dockModel,
            DemoBWorkspace.createPopupDocument(),
            {
                itemId: 'workbench', sourceWorkspaceId: 'main', targetWorkspaceId: 'popup',
                target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}
            }
        );

        expect(detached.errors).toEqual([]);
        workspace.dockModel     = detached.sourceDocument;
        workspace.popupDocument = detached.targetDocument;

        workspace.detachedPanes.workbench = {tabsNodeId: 'vanished-tabs', windowId: null};

        const result = await workspace.reattachPane('workbench', {windowAlreadyClosed: true});

        expect(result.reattached).toBe(true);

        const doc  = workspace.getDockZoneDocument();
        const home = Object.keys(doc.nodes).find(id => doc.nodes[id].type === 'tabs' && doc.nodes[id].items.includes('workbench'));

        expect(home, 'the returning pane found a real tabs home').toBeTruthy()
    });

    test('reattachPane closes the stored cross-window vessel name', async () => {
        const vessel = installWindowVessel();

        try {
            workspace.resolvePane('workbench', initialDocument.items.workbench);

            const detached = Operations.transferItem(
                workspace.dockModel,
                DemoBWorkspace.createPopupDocument(),
                {
                    itemId: 'workbench', sourceWorkspaceId: 'main', targetWorkspaceId: 'popup',
                    target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}
                }
            );

            workspace.dockModel     = detached.sourceDocument;
            workspace.popupDocument = detached.targetDocument;
            workspace.detachedPanes.workbench = {
                tabsNodeId: 'workbench-tabs',
                windowId  : 'window-popup',
                windowName: 'demo-b-cross-window'
            };

            expect(await workspace.reattachPane('workbench')).toEqual({errors: [], reattached: true});
            expect(vessel.closeCalls).toEqual([{
                names   : ['demo-b-cross-window'],
                windowId: workspace.windowId
            }])
        } finally {
            vessel.restore()
        }
    });

    test('reattachPane returns a locked popup pane when windowAlreadyClosed is true and fails closed while open', async () => {
        const vessel = installWindowVessel();

        try {
            workspace.resolvePane('workbench', initialDocument.items.workbench);
            expect(await workspace.popOutPane('workbench')).toEqual({detached: true, errors: []});
            await workspace.workspaceSet.commit(DemoBWorkspace.POPUP_WORKSPACE_ID, [
                {operation: 'setItemLocked', itemId: 'workbench', locked: true}
            ]);

            const openAttempt = await workspace.reattachPane('workbench', {windowAlreadyClosed: false});

            expect(openAttempt.reattached).toBe(false);
            expect(openAttempt.errors.join(' ')).toContain('is locked');
            expect(workspace.popupDocument.items.workbench.locked).toBe(true);
            expect(workspace.dockModel.items.workbench).toBeUndefined();
            expect(vessel.closeCount).toBe(0);

            const closedReturn = await workspace.reattachPane('workbench', {windowAlreadyClosed: true});

            expect(closedReturn).toEqual({errors: [], reattached: true});
            expect(workspace.dockModel.items.workbench.locked).toBe(true);
            expect(workspace.popupDocument.items.workbench).toBeUndefined();
            expect(workspace.detachedPanes.workbench).toBeUndefined();
            expect(vessel.closeCount).toBe(0)
        } finally {
            vessel.restore()
        }
    });

    test('a manual cross-window close after transfer returns the live item to main ownership', async () => {
        const pane     = workspace.resolvePane('workbench', initialDocument.items.workbench),
              detached = Operations.transferItem(
                  workspace.dockModel,
                  DemoBWorkspace.createPopupDocument(),
                  {
                      itemId: 'workbench', sourceWorkspaceId: 'main', targetWorkspaceId: 'popup',
                      target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}
                  }
              );

        workspace.dockModel               = detached.sourceDocument;
        workspace.popupDocument           = detached.targetDocument;
        workspace.crossWindowTargetWindowId = 'window-popup';
        workspace.detachedPanes.workbench = {
            tabsNodeId: 'workbench-tabs',
            windowId  : 'window-popup',
            windowName: 'demo-b-cross-window'
        };

        await releaseWindow('window-popup', DemoBWorkspace.POPUP_WORKSPACE_ID);

        expect(workspace.dockModel.items.workbench).toEqual(initialDocument.items.workbench);
        expect(workspace.popupDocument.items.workbench).toBeUndefined();
        expect(workspace.paneCache.workbench).toBe(pane);
        expect(workspace.detachedPanes.workbench).toBeUndefined()
    });

    test('cancelling a proxied tear-out restores its inner slot before the source slot', async () => {
        const vessel = installWindowVessel(),
              pane   = workspace.resolvePane('timeline', initialDocument.items.timeline),
              home   = pane.parent,
              index  = home.items.indexOf(pane),
              moving = Neo.create(Container, {windowId: 'nested-restore-vessel'});

        Neo.apps['nested-restore-vessel'] = {mainView: moving};
        try {
            expect(await workspace.tearOutEmbodiment.stage({itemId: 'timeline', windowId: moving.windowId})).toBe(true);
            expect(workspace.vesselProxyEmbodiment.move({
                draggedItem   : {dockItemId: 'timeline'},
                proxyRect     : {height: 100, width: 200, x: 10, y: 10},
                sourceSortZone: {getDragProxyConfig: () => ({})},
                sourceWindowId: moving.windowId,
                targetWindowId: 'nested-restore-target'
            })).toBe(true);
            expect(await workspace.vesselProxyEmbodiment.whenSettled({itemId: 'timeline'})).toBe(true);

            expect(await workspace.closeTearOutVessel({itemId: 'timeline', windowName: 'tearout-timeline'})).toBe(true);
            // The coordinator's later cancel must have no remaining proxy slot to restore.
            expect(workspace.vesselProxyEmbodiment.restore({itemId: 'timeline'})).toBe(false);
            expect(pane.parent).toBe(home);
            expect(home.items[index]).toBe(pane);
            expect(workspace.tearOutEmbodiment.isStaged('timeline')).toBe(false)
        } finally {
            workspace.vesselProxyEmbodiment.destroy();
            moving.destroy();
            delete Neo.apps['nested-restore-vessel'];
            vessel.restore()
        }
    });

    test('a by-name close reports what the platform answered, a refusal included', async () => {
        for (const closeResult of [false, true]) {
            const vessel = installWindowVessel({closeResult});

            try {
                expect(await workspace.closeTearOutVessel({itemId: 'timeline', windowName: 'tearout-timeline'}),
                    `the platform answered ${closeResult}`).toBe(closeResult);
                expect(vessel.closeCount, 'one close reached the platform').toBe(1)
            } finally {
                vessel.restore()
            }
        }
    });

    test('a popup close during projection settlement cannot strand committed popup ownership', async () => {
        const
            pane     = workspace.resolvePane('workbench', initialDocument.items.workbench),
            detached = Operations.transferItem(
                workspace.dockModel,
                DemoBWorkspace.createPopupDocument(),
                {
                    itemId: 'workbench', sourceWorkspaceId: 'demo-b-main', targetWorkspaceId: 'demo-b-popup',
                    target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}
                }
            );

        let releaseTargetRefresh,
            targetRefreshEntered;

        const
            targetRefreshStarted = new Promise(resolve => targetRefreshEntered = resolve),
            refreshCalls         = [];

        workspace.crossWindowTargetWindowId = 'window-popup';
        workspace.crossWindowGestureContext = {
            frames      : pane.frames,
            mountCount  : pane.mountCount,
            pane,
            sourceNodeId: 'workbench-tabs'
        };
        workspace.crossWindowStats = {localDropFires: 0, remoteDropOutFires: 1, transferCommits: 0};
        workspace.timeout          = async () => {};
        workspace.refreshWorkspace = async (workspaceId, document) => {
            refreshCalls.push({document, workspaceId});

            if (refreshCalls.length === 1) {
                targetRefreshEntered();
                await new Promise(resolve => releaseTargetRefresh = resolve)
            }
        };

        const commit = workspace.commitCrossWindowTransfer({
            descriptor: {
                operation        : 'transferItem',
                sourceWorkspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID,
                targetWorkspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID,
                itemId           : 'workbench',
                target           : {operation: 'addTab', tabsNodeId: 'popup-tabs'}
            },
            sourceDocument   : detached.sourceDocument,
            sourceWorkspaceId: 'demo-b-main',
            targetDocument   : detached.targetDocument,
            targetWorkspaceId: 'demo-b-popup'
        });

        await targetRefreshStarted;

        // Source retirement needs the admitted outcome while target projection is still pending.
        expect(await commit).toBe(true);
        expect(workspace.detachedPanes.workbench.windowId).toBe('window-popup');

        await releaseWindow('window-popup', DemoBWorkspace.POPUP_WORKSPACE_ID);

        expect(workspace.dockModel.items.workbench).toEqual(initialDocument.items.workbench);
        expect(workspace.popupDocument.items.workbench).toBeUndefined();
        expect(workspace.detachedPanes.workbench).toBeUndefined();

        releaseTargetRefresh();
        await commit;
        await workspace.awaitProjectionIdle();

        const lastProjection = new Map(refreshCalls.map(({workspaceId, document}) => [workspaceId, document]));
        expect([...lastProjection.keys()].sort()).toEqual(['demo-b-main', 'demo-b-popup']);
        expect(lastProjection.get('demo-b-main')).toEqual(workspace.dockModel);
        expect(lastProjection.get('demo-b-popup')).toEqual(workspace.popupDocument);
        expect(workspace.dockModel.items.workbench).toEqual(initialDocument.items.workbench);
        expect(workspace.popupDocument.items.workbench).toBeUndefined()
    });

    test('whole-stack return awaits the Group commit and retains the popup participant for undo', async () => {
        const detached = Operations.transferItem(
            workspace.dockModel,
            DemoBWorkspace.createPopupDocument(),
            {
                itemId           : 'workbench',
                sourceWorkspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID,
                targetWorkspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID,
                target           : {operation: 'addTab', tabsNodeId: 'popup-tabs'}
            }
        );

        expect(detached.errors).toEqual([]);

        workspace.dockModel     = detached.sourceDocument;
        workspace.popupDocument = detached.targetDocument;
        workspace.detachedPanes.workbench = {
            tabsNodeId: 'workbench-tabs', windowId: 'window-popup', windowName: 'demo-b-cross-window'
        };

        const descriptor = {
            operation        : 'transferNode',
            nodeId           : WorkspaceDocument.resolveStackRoot(workspace.popupDocument),
            sourceWorkspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID,
            targetWorkspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID,
            target           : {targetNodeId: 'side-tabs', placement: {kind: 'tab-into'}}
        };
        const returned = Operations.transferNode(workspace.popupDocument, workspace.dockModel, descriptor);

        expect(returned.errors).toEqual([]);

        const refreshes = [],
            order       = [],
            vessel      = installWindowVessel({closeError: new Error('platform refused close')});

        try {
            const adoptCommittedTransferPair = workspace.adoptCommittedTransferPair.bind(workspace),
                retireReturnedPopupWorkspace = workspace.retireReturnedPopupWorkspace.bind(workspace),
                windowClose                  = Neo.Main.windowClose;

            workspace.adoptCommittedTransferPair = data => {
                order.push('adopt');
                return adoptCommittedTransferPair(data)
            };
            workspace.retireReturnedPopupWorkspace = () => {
                order.push('retire');
                return retireReturnedPopupWorkspace()
            };
            Neo.Main.windowClose = data => {
                order.push('close');
                return windowClose(data)
            };

            workspace.timeout = async () => {};
            workspace.refreshWorkspace = async (workspaceId, document) => {
                refreshes.push({document, workspaceId})
            };

            let receipt;
            workspace.crossWindowGestureResolve = value => receipt = value;
            const commit = workspace.commitCrossWindowTransfer({
                descriptor,
                sourceDocument   : returned.sourceDocument,
                sourceWorkspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID,
                targetDocument   : returned.targetDocument,
                targetWorkspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID
            });

            expect(workspace.dockModel.items.workbench, 'no publication before the queued commit').toBeUndefined();
            expect(await commit).toBe(true);
            expect(workspace.dockModel.items.workbench).toEqual(initialDocument.items.workbench);
            expect(workspace.popupDocument.items.workbench).toBeUndefined();
            expect(workspace.detachedPanes.workbench).toBeUndefined();

            expect(refreshes.map(entry => entry.workspaceId)).toEqual([
                DemoBWorkspace.MAIN_WORKSPACE_ID,
                DemoBWorkspace.POPUP_WORKSPACE_ID
            ]);
            expect(receipt).toMatchObject({
                applied         : true,
                errors          : [],
                itemIds         : ['workbench'],
                workspaceRetired: true
            });
            expect(order).toEqual(['adopt', 'retire', 'close']);
            expect(vessel.closeCalls).toEqual([{
                names   : ['demo-b-cross-window'],
                windowId: workspace.windowId
            }]);
            expect(workspace.workspaceSet.has(DemoBWorkspace.POPUP_WORKSPACE_ID)).toBe(true);
            expect(workspace.getWorkspaceDocument(DemoBWorkspace.POPUP_WORKSPACE_ID).items).toEqual({});
            expect(TransactionManager.get(hostGroupId).history.count).toBe(1);
            await TransactionManager.undo({groupId: hostGroupId});
            expect(workspace.popupDocument.items.workbench).toEqual(initialDocument.items.workbench);
            expect(workspace.dockModel.items.workbench).toBeUndefined();
            await workspace.awaitProjectionIdle()
        } finally {
            vessel.restore()
        }
    });

    test('the popup group identity reaches the existing preview/candidate pipeline unchanged', () => {
        const popup = DemoBWorkspace.createPopupDocument();

        popup.items.workbench = initialDocument.items.workbench;
        popup.nodes['popup-tabs'].items = ['workbench'];
        popup.nodes['popup-tabs'].activeItemId = 'workbench';
        workspace.popupDocument = popup;

        const renderer   = {dockPreview: null, applyTargetGeometry() {}};
        const indicators = {
            candidateSet: null,
            updatePointer() { return this.candidateSet?.cross?.find(candidate => candidate.position === 'center') ?? null }
        };
        const host = {
            down({ntype}) {
                return ntype === 'dock-preview' ? renderer : indicators
            }
        };
        const geometry = {
            hostRect: {x: 0, y: 0, width: 400, height: 300},
            root    : {nodeId: 'main-root', rect: {x: 0, y: 0, width: 400, height: 300}},
            zones   : [{nodeId: 'side-tabs', rect: {x: 0, y: 0, width: 400, height: 300}, orientation: 'vertical'}]
        };

        workspace.crossWindowHosts.set(DemoBWorkspace.MAIN_WORKSPACE_ID, host);
        workspace.crossWindowGeometry.set(DemoBWorkspace.MAIN_WORKSPACE_ID, geometry);

        const preview = workspace.renderWorkspacePreview(DemoBWorkspace.MAIN_WORKSPACE_ID, {
            draggedItem: {
                dockGroupNodeId      : 'popup-tabs',
                dockItemId           : 'workbench',
                dockSourceWorkspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID
            },
            localX: 200,
            localY: 150
        });

        expect(preview.groupNodeId).toBe('popup-tabs');
        expect(preview.previewId).toContain('preview:group:popup-tabs:');
        expect(indicators.candidateSet.groupNodeId).toBe('popup-tabs');
        expect(renderer.dockPreview).toBe(preview)
    });

    test('main projection opts into the claim while popup projection stays source-disabled', () => {
        const findTabs = (config, nodeId) => {
            if (config?.dockNodeType === 'tabs' && config.dockNodeId === nodeId) return config;

            for (const item of config?.items || []) {
                const found = findTabs(item, nodeId);

                if (found) return found
            }

            return null
        };

        const mainTabs  = findTabs(workspace.projectDockModel(), 'side-tabs'),
              popupTabs = findTabs(workspace.projectDockModel(
                  null,
                  DemoBWorkspace.POPUP_WORKSPACE_ID,
                  DemoBWorkspace.createPopupDocument()
              ), 'popup-tabs');

        expect(mainTabs.headerToolbar.sortZoneConfig.enableVesselConversion).toBe(true);
        expect(popupTabs.headerToolbar.sortZoneConfig.enableVesselConversion).toBe(false)
    });

    test('popup projection alone owns the stack grip', () => {
        const popup    = DemoBWorkspace.createPopupDocument();
        const findTabs = (config, nodeId) => {
            if (config?.dockNodeType === 'tabs' && config.dockNodeId === nodeId) return config;

            for (const item of config?.items || []) {
                const found = findTabs(item, nodeId);

                if (found) return found
            }

            return null
        };

        popup.items.workbench = initialDocument.items.workbench;
        popup.nodes['popup-tabs'].items = ['workbench'];
        popup.nodes['popup-tabs'].activeItemId = 'workbench';
        workspace.popupDocument = popup;

        const popupTabs = findTabs(workspace.projectDockModel(
            null,
            DemoBWorkspace.POPUP_WORKSPACE_ID,
            popup
        ), 'popup-tabs');

        expect(popupTabs.headerToolbar.sortZoneConfig.dockGroupNodeId).toBe('popup-tabs');
        expect(popupTabs.items[0].header.text[1].cls).toEqual(['neo-dock-stack-handle']);

        // The same live pane then projects home item-only: this second projection must restore
        // its source header before the popup config can leak an affordance into main.
        const mainTabs = findTabs(workspace.projectDockModel(), 'workbench-tabs');

        expect(mainTabs.headerToolbar.sortZoneConfig.dockGroupNodeId).toBeNull();
        expect(mainTabs.items[0].header, 'the default label survives while the popup-only grip retires')
            .toEqual({text: 'Workbench'})
    });

    test('cross-window execution drains a cue projection before it opens the popup stage', async () => {
        workspace.resolvePane('workbench', initialDocument.items.workbench);

        let openCount = 0,
            releaseProjection;

        workspace.refreshPromise = new Promise(resolve => releaseProjection = resolve);
        workspace.openCrossWindowStage = async () => {
            openCount++;
            throw new Error('stop after projection readiness gate')
        };

        const running = workspace.executeCrossWindowStep({
            itemId           : 'workbench',
            sourceWorkspaceId: 'demo-b-main',
            targetWorkspaceId: 'demo-b-popup',
            targetNodeId     : 'popup-tabs'
        });

        await Promise.resolve();
        expect(openCount).toBe(0);

        releaseProjection();

        const result = await running;

        expect(openCount).toBe(1);
        expect(result.applied).toBe(false);
        expect(result.errors).toEqual(['stop after projection readiness gate'])
    });

    for (const own of [true, false]) {
        test(`a source probe restores an ${own ? 'own' : 'inherited'} handler without changing its ownership`, () => {
            const calls       = [],
                  draggedItem = {},
                  receipt     = {},
                  original    = function(item) {
                      calls.push({item, scope: this});
                      return receipt
                  },
                  sourceZone = Object.create({onRemoteDropOut: original});

            if (own) sourceZone.onRemoteDropOut = original;
            workspace.crossWindowStats = {remoteDropOutFires: 0};

            const probe = workspace.installCrossWindowSourceProbe(sourceZone);

            expect(sourceZone.onRemoteDropOut(draggedItem)).toBe(receipt);
            expect(calls).toEqual([{item: draggedItem, scope: sourceZone}]);
            expect(workspace.crossWindowStats.remoteDropOutFires).toBe(1);

            workspace.restoreCrossWindowSourceProbe(probe);
            workspace.restoreCrossWindowSourceProbe(probe);

            expect(sourceZone.onRemoteDropOut).toBe(original);
            expect(Object.hasOwn(sourceZone, 'onRemoteDropOut')).toBe(own)
        })
    }

    test('source-probe cleanup preserves a handler installed after the probe', () => {
        const original    = () => 'original',
              replacement = () => 'replacement',
              sourceZone  = Object.create({onRemoteDropOut: original});

        workspace.crossWindowStats = {remoteDropOutFires: 0};
        const probe = workspace.installCrossWindowSourceProbe(sourceZone);

        sourceZone.onRemoteDropOut = replacement;
        workspace.restoreCrossWindowSourceProbe(probe);

        expect(sourceZone.onRemoteDropOut).toBe(replacement);
        expect(Object.hasOwn(sourceZone, 'onRemoteDropOut')).toBe(true);
        expect(sourceZone.onRemoteDropOut()).toBe('replacement');
        expect(workspace.crossWindowStats.remoteDropOutFires).toBe(0)
    });

    test('each source probe binds the host stats for its own gesture', () => {
        const firstStats = {remoteDropOutFires: 0},
              nextStats  = {remoteDropOutFires: 7},
              sourceZone = {onRemoteDropOut: () => 'forwarded'};

        workspace.crossWindowStats = firstStats;
        const firstProbe = workspace.installCrossWindowSourceProbe(sourceZone);

        expect(sourceZone.onRemoteDropOut()).toBe('forwarded');
        workspace.restoreCrossWindowSourceProbe(firstProbe);

        workspace.crossWindowStats = nextStats;
        const nextProbe = workspace.installCrossWindowSourceProbe(sourceZone);

        expect(sourceZone.onRemoteDropOut()).toBe('forwarded');
        expect(nextStats.remoteDropOutFires).toBe(8);
        expect(firstStats.remoteDropOutFires).toBe(1);

        workspace.restoreCrossWindowSourceProbe(nextProbe)
    });

    test('cancelling a cross-window gesture waits for Escape before releasing the mouse', async () => {
        const events     = [],
              sourceZone = {owner: {cls: []}},
              context    = {
                  sourceButtonId: 'cancel-source', sourceWindowId: workspace.windowId,
                  sourceX       : 15, sourceY: 25, sourceScreenX: 115, sourceScreenY: 125, sourceZone
              };
        let releaseEscape;

        workspace.interactionService.dispatch = event => {
            events.push(event);
            return event.type === 'keydown'
                ? new Promise(resolve => releaseEscape = resolve)
                : Promise.resolve(true)
        };

        const running = workspace.cancelCrossWindowGesture(context);

        await Promise.resolve();
        expect(events.map(event => event.type)).toEqual(['keydown']);
        expect(events[0]).toMatchObject({
            id     : context.sourceButtonId, windowId: context.sourceWindowId,
            options: {code: 'Escape', key: 'Escape'}
        });

        releaseEscape(true);

        expect(await running).toEqual({escapeDispatched: true, releaseDispatched: true, settled: true});
        expect(events.map(event => event.type)).toEqual(['keydown', 'mouseup']);
        expect(events[1]).toMatchObject({
            id     : context.sourceButtonId, windowId: context.sourceWindowId,
            options: {button: 0, buttons: 0, clientX: 15, clientY: 25, screenX: 115, screenY: 125}
        })
    });

    test('destroying the host during executor dispatch still restores its installed source probe', async () => {
        const sourceWorkspaceId = DemoBWorkspace.MAIN_WORKSPACE_ID,
              targetWorkspaceId = DemoBWorkspace.POPUP_WORKSPACE_ID,
              original          = () => 'original',
              sourceZone        = {
                  dockItemIds    : ['workbench'], dockWorkspaceId: sourceWorkspaceId,
                  dragCoordinator: {onDragCancel() {}}, onRemoteDropOut: original
              },
              sourceButton = {
                  id        : 'probe-source', windowId: workspace.windowId,
                  getDomRect: async () => [{x: 10, y: 10, width: 100, height: 20}]
              },
              sourceBar  = {sortZone: sourceZone, getTabButtons: () => [sourceButton]},
              sourceTabs = {
                  dockNodeId   : 'workbench-tabs',
                  getTabAtIndex: () => sourceButton, getTabBar: () => sourceBar
              },
              manager     = Neo.manager.Window,
              previousGet = manager.get,
              targetId    = 'probe-target-window';
        let enteredDispatch, rejectDispatch;
        const dispatchEntered = new Promise(resolve => enteredDispatch = resolve);

        workspace.resolvePane('workbench', initialDocument.items.workbench);
        workspace.openCrossWindowStage = async () => {};
        workspace.waitForWorkspaceGeometry = async () => {};
        workspace.positionCrossWindowStage = async () => ({ready: true});
        workspace.crossWindowHosts.set(sourceWorkspaceId, {down: () => sourceTabs});
        workspace.crossWindowGeometry.set(targetWorkspaceId, {
            zones: [{nodeId: 'popup-tabs', rect: {x: 20, y: 20, width: 200, height: 100}}]
        });
        workspace.crossWindowTargetWindowId = targetId;
        workspace.interactionService.simulateEvent = () => {
            enteredDispatch();
            return new Promise((resolve, reject) => rejectDispatch = reject)
        };
        manager.get = windowId => [sourceButton.windowId, targetId].includes(windowId)
            ? {innerRect: {x: 0, y: 0, width: 500, height: 300}}
            : previousGet.call(manager, windowId);

        try {
            const running = workspace.executeCrossWindowStep({
                itemId: 'workbench', sourceWorkspaceId, targetWorkspaceId, targetNodeId: 'popup-tabs'
            });

            await Promise.race([dispatchEntered, running.then(result => {
                throw new Error(`executor settled before source-probe dispatch: ${JSON.stringify(result)}`)
            })]);
            expect(sourceZone.onRemoteDropOut).not.toBe(original);

            workspace.destroy();
            expect(workspace.isDestroyed).toBe(true);
            rejectDispatch(new Error('dispatch interrupted after host destruction'));

            await expect(running).resolves.toMatchObject({
                applied: false, errors: ['dispatch interrupted after host destruction']
            });
            expect(sourceZone.onRemoteDropOut).toBe(original);
            expect(Object.hasOwn(sourceZone, 'onRemoteDropOut')).toBe(true)
        } finally {
            manager.get = previousGet
        }
    });

    test('topology round-trip transfers ownership, reports the missing popup slot, never spawns on restore, and preserves the pane instance', async () => {
        const vessel = installWindowVessel();

        try {
            const pane = workspace.resolvePane('workbench', initialDocument.items.workbench);

            pane.frames = 41;
            expect(workspace.capturePerspective('Focus').saved).toBe(true);

            const popped = await workspace.popOutPane('workbench');

            expect(popped).toEqual({detached: true, errors: []});
            expect(vessel.openCount).toBe(1);
            expect(workspace.dockModel.items.workbench).toBeUndefined();
            expect(workspace.popupDocument.items.workbench).toEqual(initialDocument.items.workbench);
            expect(WorkspaceDocument.validate(workspace.dockModel)).toEqual([]);
            expect(WorkspaceDocument.validate(workspace.popupDocument)).toEqual([]);

            expect(workspace.capturePerspective('Detached', {scope: 'topology'}).saved).toBe(true);

            const detachedLayout = workspace.topologyCollection.topologies['demo-b-detached'];

            expect(detachedLayout.schema).toBe(Persistence.TOPOLOGY_SCHEMA);
            expect(Object.keys(detachedLayout.workspaces)).toEqual(['demo-b-main', 'demo-b-popup', 'demo-b-popup-2']);

            const reattached = await workspace.reattachPane('workbench', {windowAlreadyClosed: true});

            expect(reattached).toEqual({errors: [], reattached: true});
            expect(workspace.dockModel.items.workbench).toEqual(initialDocument.items.workbench);
            expect(workspace.popupDocument.items.workbench).toBeUndefined();
            expect(WorkspaceDocument.validate(workspace.dockModel)).toEqual([]);
            expect(WorkspaceDocument.validate(workspace.popupDocument)).toEqual([]);
            expect(workspace.resolvePane('workbench', initialDocument.items.workbench)).toBe(pane);

            const opensBeforeRestore = vessel.openCount,
                  loaded             = await workspace.loadPerspectiveByName('Detached');

            expect(loaded.loaded).toBe(true);
            expect(loaded.errors).toEqual([]);
            expect(vessel.openCount).toBe(opensBeforeRestore);
            expect(loaded.report.noWindowSpawned).toBe(true);
            expect(loaded.report.unrestored).toEqual([
                {workspaceKey: 'demo-b-popup', itemId: 'workbench', reason: 'no-live-workspace'}
            ]);
            expect(loaded.report.displaced).toEqual([{workspaceKey: 'demo-b-main', itemId: 'workbench'}]);
            expect(workspace.dockModel.items.workbench).toBeUndefined();

            // Let the changed-topology projection fully settle while Workbench has no live
            // render target. This is the exact interval where true-removal retirement used
            // to destroy the instance and the synchronous test immediately restored Focus.
            await workspace.refreshPromise;

            expect(pane.isDestroyed, 'the topology remainder keeps Workbench live').toBeFalsy();
            expect(Boolean(pane.parent?.items?.includes(pane)), 'the live pane is parked outside the old projection')
                .toBe(false);

            const report = workspace.getReference('restore-report-b');

            expect(report.hidden).toBe(false);
            expect(report.html).toContain('no window spawned');
            expect(report.html).toContain('workbench (no-live-workspace)');

            expect((await workspace.loadPerspectiveByName('Focus')).loaded).toBe(true);
            await workspace.refreshPromise;
            expect(workspace.resolvePane('workbench', initialDocument.items.workbench)).toBe(pane);
            expect(pane.frames).toBeGreaterThanOrEqual(41)
        } finally {
            vessel.restore()
        }
    });

    test('invalid topology restore leaves both live documents and active selection untouched', async () => {
        const vessel = installWindowVessel();

        try {
            workspace.resolvePane('workbench', initialDocument.items.workbench);
            expect(await workspace.popOutPane('workbench')).toEqual({detached: true, errors: []});
            expect(workspace.capturePerspective('Detached', {scope: 'topology'}).saved).toBe(true);

            const layout       = WorkspaceDocument.clone(workspace.topologyCollection.topologies['demo-b-detached']),
                  dockBefore   = workspace.dockModel,
                  popupBefore  = workspace.popupDocument,
                  dockSnapshot = JSON.stringify(dockBefore),
                  popSnapshot  = JSON.stringify(popupBefore),
                  activeBefore = workspace.topologyCollection.activeLayoutId;

            layout.workspaces['demo-b-popup'].root = 'ghost-root';

            const restored = await workspace.restoreTopologyPerspective(layout);

            expect(restored.loaded).toBe(false);
            expect(restored.errors.length).toBeGreaterThan(0);
            expect(workspace.dockModel).toBe(dockBefore);
            expect(workspace.popupDocument).toBe(popupBefore);
            expect(JSON.stringify(workspace.dockModel)).toBe(dockSnapshot);
            expect(JSON.stringify(workspace.popupDocument)).toBe(popSnapshot);
            expect(workspace.topologyCollection.activeLayoutId).toBe(activeBefore);
            expect(workspace.getReference('restore-report-b').html).toContain('live documents stayed untouched')
        } finally {
            vessel.restore()
        }
    });

    test('popup-open failure reverses the transfer instead of orphaning worker truth', async () => {
        const vessel = installWindowVessel({openError: new Error('popup denied')});

        try {
            workspace.resolvePane('workbench', initialDocument.items.workbench);

            const before = JSON.stringify(workspace.dockModel),
                  result = await workspace.popOutPane('workbench');

            expect(result.detached).toBe(false);
            expect(result.errors.join(' ')).toContain('popup denied');
            expect(workspace.dockModel).toEqual(JSON.parse(before));
            expect(workspace.popupDocument.items.workbench).toBeUndefined();
            expect(workspace.detachedPanes.workbench).toBeUndefined()
        } finally {
            vessel.restore()
        }
    });

    test('the switcher is BORN from store lifecycle: buttons appear per capture', () => {
        const bar = workspace.getReference('switcher-bar');

        expect(bar.items.length).toBe(1); // the label only, pre-capture

        workspace.capturePerspective('Focus');
        workspace.capturePerspective('Review');

        const labels = bar.items.slice(1).map(item => item.text);

        expect(labels).toEqual(['Focus', 'Review'])
    });

    test('re-capturing a name is the update flow, never a collision dispute', () => {
        expect(workspace.capturePerspective('Focus').saved).toBe(true);

        // mutate + re-capture under the same name (the tour-rerun path)
        const result = workspace.applyDockZoneOperation({
            operation  : 'splitNode', itemId: 'console', targetNodeId: 'side-tabs',
            orientation: 'vertical', edge: 'bottom'
        });
        workspace.dockModel = result.document;

        const recaptured = workspace.capturePerspective('Focus');

        expect(recaptured.saved).toBe(true);
        expect(recaptured.errors).toEqual([]);

        // one button, not two — the store replaced, the switcher rebuilt
        const bar = workspace.getReference('switcher-bar');
        expect(bar.items.slice(1).map(item => item.text)).toEqual(['Focus'])
    });

    test('projection coalescing keeps the latest document and preservation policy atomic', async () => {
        const
            topologyDocument = WorkspaceDocument.clone(initialDocument),
            focusDocument    = WorkspaceDocument.clone(initialDocument),
            calls            = [];

        delete topologyDocument.items.workbench;
        topologyDocument.nodes['workbench-tabs'].items = [];
        topologyDocument.nodes['workbench-tabs'].activeItemId = null;

        workspace.refreshWorkspace = async (workspaceId, document, options) => {
            calls.push({document, options, workspaceId})
        };

        await Promise.all([
            workspace.onWorkspaceDocumentChange(DemoBWorkspace.MAIN_WORKSPACE_ID, topologyDocument, {preserveItemIds: ['workbench']}),
            workspace.onWorkspaceDocumentChange(DemoBWorkspace.MAIN_WORKSPACE_ID, focusDocument)
        ]);
        await workspace.awaitProjectionIdle();

        expect(calls.length).toBeGreaterThan(0);
        for (const call of calls) {
            expect(call.workspaceId).toBe(DemoBWorkspace.MAIN_WORKSPACE_ID);
            if (call.document.items.workbench) {
                expect(call.document).toEqual(focusDocument);
                expect(call.options.preserveItemIds).toEqual([])
            } else {
                expect(call.document).toEqual(topologyDocument);
                expect(call.options.preserveItemIds).toEqual(['workbench'])
            }
        }
        expect(calls.at(-1).document).toEqual(focusDocument);
        expect(TransactionManager.get(hostGroupId).history.count).toBe(2)
    });

    test('a rerun drains the prior projection before resetting and starting replay', async () => {
        let releasePrior,
            order = [];

        const mutated = workspace.applyDockZoneOperation({
            operation  : 'splitNode', itemId: 'timeline', targetNodeId: 'workbench-tabs',
            orientation: 'vertical', edge: 'bottom'
        }).document;

        workspace.dockModel = mutated;
        workspace.tourRunner.log.push({type: 'prior-run'});
        workspace.refreshPromise = new Promise(resolve => {
            releasePrior = () => {
                order.push('prior-settled');
                resolve()
            }
        });
        workspace.refreshWorkspace = async (workspaceId, document) => {
            order.push(`refresh:${workspaceId}`);
            expect(document).toEqual(workspace.getWorkspaceDocument(workspaceId))
        };
        workspace.tourRunner.start = async () => {
            order.push('runner-started');
            return {completed: true, errors: [], log: []}
        };

        const rerun = workspace.startTour();

        await Promise.resolve();

        expect(order).toEqual([]);
        expect(workspace.dockModel).toBe(mutated);

        releasePrior();
        await rerun;

        expect(order).toEqual([
            'prior-settled',
            `refresh:${DemoBWorkspace.MAIN_WORKSPACE_ID}`,
            `refresh:${DemoBWorkspace.POPUP_WORKSPACE_ID}`,
            `refresh:${DemoBWorkspace.POPUP2_WORKSPACE_ID}`,
            'runner-started'
        ]);
        expect(workspace.dockModel).not.toBe(initialDocument);
        expect(workspace.dockModel).toEqual(initialDocument)
    });

    test('tear-out vessel death brings the item HOME at its EXACT stored position', async () => {
        // 'timeline' sits at side-tabs index 1 of ['inspector', 'timeline', 'console'] — the
        // middle slot, so an append-shaped return would betray itself immediately.
        const before = workspace.getDockZoneDocument().nodes['side-tabs'].items;

        expect(before).toEqual(['inspector', 'timeline', 'console']);

        // the detach terminal commits through the seam the projection threads — capture rides it
        const result = workspace.applyTearOutOperation({operation: 'detachItem', itemId: 'timeline'});

        expect(result.errors).toEqual([]);
        // `home` carries the tabs node's OWN position, so the record can rebuild a zone the detach
        // collapsed rather than only find one that survived.
        expect(workspace.tearOutHandlers.peekPlacement('timeline')).toEqual({tabsNodeId: 'side-tabs', index: 1, home: {parentId: 'root', slot: 'right'}});

        await workspace.onWorkspaceDocumentChange('demo-b-main', result.document);
        expect(workspace.getDockZoneDocument().nodes['side-tabs'].items).toEqual(['inspector', 'console']);

        // the vessel dies: the disconnect correlates by windowId and the item returns home
        workspace.recordDockPaneOwner('timeline', {}, {windowName: 'demo-b-tearout-timeline', windowId: 'tear-win-9'});
        await releaseWindow('tear-win-9', 'popup:timeline');

        expect(workspace.getDockZoneDocument().nodes['side-tabs'].items, 'identical order, not append order').toEqual(['inspector', 'timeline', 'console']);
        expect(ownerOf('timeline')).toBeNull();
        expect(workspace.tearOutHandlers.peekPlacement('timeline'), 'the placement record is consumed exact-once').toBeNull();

        // idempotent: a duplicate disconnect for the same window finds nothing and mutates nothing
        const stable = JSON.stringify(workspace.getDockZoneDocument());

        await releaseWindow('tear-win-9', 'popup:timeline');
        expect(JSON.stringify(workspace.getDockZoneDocument())).toBe(stable)
    });

    test('a stored home that left the tree falls back SEMANTICALLY to a surviving tabs node', async () => {
        const detach = workspace.applyTearOutOperation({operation: 'detachItem', itemId: 'timeline'});

        expect(detach.errors).toEqual([]);
        await workspace.onWorkspaceDocumentChange('demo-b-main', detach.document);

        // the remembered home leaves the tree: move the two remaining side-tabs items into the
        // workbench node — the emptied side-tabs collapses out on normalize
        for (const itemId of ['inspector', 'console']) {
            const moved = workspace.applyDockZoneOperation({operation: 'addTab', itemId, tabsNodeId: 'workbench-tabs'});

            expect(moved.errors).toEqual([]);
            await workspace.onWorkspaceDocumentChange('demo-b-main', moved.document)
        }

        expect(workspace.getDockZoneDocument().nodes['side-tabs']).toBeUndefined();

        workspace.recordDockPaneOwner('timeline', {}, {windowName: 'demo-b-tearout-timeline', windowId: 'tear-win-10'});
        await releaseWindow('tear-win-10', 'popup:timeline');

        // semantic recovery: the first surviving tabs node, append — never a resurrected node,
        // never geometry
        const home = workspace.getDockZoneDocument().nodes['workbench-tabs'].items;

        expect(home).toContain('timeline');
        expect(home[home.length - 1]).toBe('timeline')
    });

    test('a refused detach commit deletes its own capture — no stale placement survives', () => {
        const result = workspace.applyTearOutOperation({operation: 'detachItem', itemId: 'ghost-item'});

        expect(result.errors.length).toBeGreaterThan(0);
        expect(workspace.tearOutHandlers.peekPlacement('ghost-item')).toBeNull()
    });

    test('reintegration is idempotent against an item some other flow already re-treed', async () => {
        const detach = workspace.applyTearOutOperation({operation: 'detachItem', itemId: 'timeline'});

        await workspace.onWorkspaceDocumentChange('demo-b-main', detach.document);

        // another flow re-trees the item mid-vessel (preset restore, NL addTab)
        const readd = workspace.applyDockZoneOperation({operation: 'addTab', itemId: 'timeline', tabsNodeId: 'workbench-tabs'});

        await workspace.onWorkspaceDocumentChange('demo-b-main', readd.document);

        workspace.recordDockPaneOwner('timeline', {}, {windowName: 'demo-b-tearout-timeline', windowId: 'tear-win-11'});
        await releaseWindow('tear-win-11', 'popup:timeline');

        // the reintegration finds the item already placed and leaves it EXACTLY there — one
        // occurrence, in the node the other flow chose, placement record still consumed
        const doc = workspace.getDockZoneDocument();

        expect(WorkspaceDocument.findContainingTabsId(doc, 'timeline')).toBe('workbench-tabs');
        expect(doc.nodes['workbench-tabs'].items.filter(id => id === 'timeline')).toHaveLength(1);
        expect(workspace.tearOutHandlers.peekPlacement('timeline')).toBeNull()
    });

    test('resolveDockWorkspaceId answers by host containment, in either window, and fails closed outside', () => {
        // MAIN: a really-projected dock child resolves through the main host's parent chain
        const sideTabs = workspace.getReference('dock-host-b').down({dockNodeId: 'side-tabs'});

        expect(sideTabs, 'the main projection renders the side-tabs container').toBeTruthy();
        expect(workspace.resolveDockWorkspaceId(sideTabs)).toBe(DemoBWorkspace.MAIN_WORKSPACE_ID);

        // POPUP: a child of a registered popup host resolves to the popup workspace
        const popupHost  = Neo.create(Container, {items: []}),
              popupChild = popupHost.add({module: Component});

        workspace.crossWindowHosts.set(DemoBWorkspace.POPUP_WORKSPACE_ID, popupHost);

        expect(workspace.resolveDockWorkspaceId(popupChild)).toBe(DemoBWorkspace.POPUP_WORKSPACE_ID);

        // outside every host: null, never a guess
        const stray = Neo.create(Component, {});

        expect(workspace.resolveDockWorkspaceId(stray)).toBe(null);
        expect(workspace.resolveDockWorkspaceId(null)).toBe(null);

        stray.destroy();
        popupHost.destroy()
    });

    test('resolveFocusedDockItem prefers the dockItemId STAMP and falls back for live panes (#15517)', () => {
        const sideTabs  = workspace.getReference('dock-host-b').down({dockNodeId: 'side-tabs'}),
              toolbar   = sideTabs.down({ntype: 'tab-header-toolbar'}),
              buttons   = toolbar.getTabButtons(),
              sideItems = workspace.getDockZoneDocument().nodes['side-tabs'].items;

        expect(toolbar.getActionItems().length, 'the default action rail is present and excluded from tab identity').toBeGreaterThan(0);

        // DemoB's panes are LIVE instances — the adapter passes them through untouched by design,
        // so their buttons carry NO stamp and keep the positional fallback (the untouched discipline)
        expect(buttons.length).toBe(sideItems.length);
        buttons.forEach(button => expect(button.dockItemId).toBeUndefined());

        // non-1:1 order: move the second header to the front WITHOUT touching the document.
        // A stamped button resolves STRUCTURALLY — the positional slot would mis-map
        const moved = buttons[1];

        moved.dockItemId = 'timeline'; // the stamp, as written by the projection for plain configs
        toolbar.remove(moved, false);
        toolbar.insert(0, moved);

        expect(toolbar.items.indexOf(moved)).toBe(0);

        const focused = workspace.resolveFocusedDockItem({path: [{id: moved.id}]});

        expect(focused.itemId, 'the stamp branch wins over the reordered position').toBe('timeline');
        expect(sideItems[0], '…while the positional slot now names a different item').not.toBe('timeline');
        expect(focused.itemLabel).toBe('Timeline');
        expect(focused.workspaceId).toBe(DemoBWorkspace.MAIN_WORKSPACE_ID)
    });


    test('resolveFocusedDockItem answers popup-origin identity from the POPUP workspace document', () => {
        // stage a real transfer so the popup document owns the workbench item
        const detached = Operations.transferItem(
            workspace.dockModel,
            DemoBWorkspace.createPopupDocument(),
            {
                itemId: 'workbench', sourceWorkspaceId: 'demo-b-main', targetWorkspaceId: 'demo-b-popup',
                target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}
            }
        );

        expect(detached.errors).toEqual([]);
        workspace.dockModel     = detached.sourceDocument;
        workspace.popupDocument = detached.targetDocument;

        // project the popup document into a registered popup host — real tab chrome, real chain
        const popupHost = Neo.create(Container, {items: []});

        workspace.crossWindowHosts.set(DemoBWorkspace.POPUP_WORKSPACE_ID, popupHost);
        popupHost.add(workspace.projectDockModel(null, DemoBWorkspace.POPUP_WORKSPACE_ID));

        const button = popupHost.down({ntype: 'tab-header-button'});

        expect(button, 'the popup projection renders a real tab header').toBeTruthy();

        const focused = workspace.resolveFocusedDockItem({path: [{id: button.id}]});

        expect(focused).toEqual({
            itemId     : 'workbench',
            itemLabel  : 'Workbench',
            workspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID
        });

        popupHost.destroy()
    });

    test('the detach chord is gated to the MAIN workspace — popup-origin detach never opens a vessel', async () => {
        let openCount = 0;

        workspace.openTearOutVessel = async () => (openCount++, null);

        const popupFocus = {itemId: 'workbench', itemLabel: 'Workbench', workspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID},
              mainFocus  = {itemId: 'timeline',  itemLabel: 'Timeline',  workspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID},
              keyDown    = focused => {
                  workspace.resolveFocusedDockItem = () => focused;
                  return workspace.onDockHostKeyDown({
                      component: {windowId: 'win-popup'},
                      ctrlKey  : true, key: 'd', path: [], shiftKey: true
                  })
              };

        await keyDown(popupFocus);
        expect(openCount, 'popup-origin detach is not wired — parity with the pointer arming rule').toBe(0);
        expect(workspace.lastKeyboardOriginWindowId, 'the origin window is recorded from the routing host').toBe('win-popup');

        await keyDown(mainFocus);
        expect(openCount, 'main-origin detach reaches the admission seam').toBe(1)
    });

    test('keyboard command callbacks resolve host policy replaced after construction', async () => {
        const commands      = workspace.keyboardCommands,
              document      = JSON.stringify(workspace.dockModel),
              enumerate     = workspace.enumerateKeyboardTargets.bind(workspace),
              enumerations  = [],
              highlights    = [],
              announcements = [];

        workspace.resolveFocusedDockItem = () => ({
            itemId: 'workbench', itemLabel: 'Workbench', workspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID
        });
        workspace.enumerateKeyboardTargets = request => {
            enumerations.push(request);
            return enumerate(request)
        };
        workspace.setKeyboardTargetHighlight = target => highlights.push(target);
        workspace.announceKeyboardOutcome = outcome => announcements.push(outcome);

        await workspace.onDockHostKeyDown({
            component: {windowId: workspace.windowId}, ctrlKey: true, key: 'm', shiftKey: true
        });

        expect(enumerations).toEqual([{itemId: 'workbench'}]);
        expect(highlights.at(-1)).toMatchObject({
            itemId: 'workbench', label: 'Main window', tabsId: 'side-tabs', workspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID
        });
        expect(announcements.at(-1).message).toContain(DemoBWorkspace.KEYBOARD_CYCLE_INSTRUCTIONS);

        await workspace.onDockHostKeyDown({key: 'Escape'});

        expect(workspace.keyboardCommands).toBe(commands);
        expect(commands.getActiveCycle()).toBeNull();
        expect(highlights.at(-1)).toBeNull();
        expect(announcements.at(-1).terminal).toBe('CANCELLED');
        expect(JSON.stringify(workspace.dockModel)).toBe(document)
    });

    test('focusDockWorkspaceWindow routes DIRECTIONALLY from the recorded command origin', async () => {
        const popupHost = Neo.create(Container, {items: []}),
              verbCalls = [],
              nameCalls = [],
              previous  = Neo.Main.windowFocus;

        popupHost.windowId = 'win-popup';
        workspace.crossWindowHosts.set(DemoBWorkspace.POPUP_WORKSPACE_ID, popupHost);
        workspace.focusNamedWindow = async name => (nameCalls.push(name), true);
        Neo.Main.windowFocus       = async data => (verbCalls.push(data), true);

        try {
            // target === origin window: focus is already there, no verb rides
            workspace.lastKeyboardOriginWindowId = 'win-popup';
            expect(await workspace.focusDockWorkspaceWindow(DemoBWorkspace.POPUP_WORKSPACE_ID)).toBe(true);
            expect(verbCalls).toEqual([]);
            expect(nameCalls).toEqual([]);

            // popup target from the main origin: the opener's named handle
            workspace.lastKeyboardOriginWindowId = workspace.windowId;
            expect(await workspace.focusDockWorkspaceWindow(DemoBWorkspace.POPUP_WORKSPACE_ID)).toBe(true);
            expect(nameCalls).toEqual(['demo-b-cross-window']);

            // MAIN target from a popup origin: the verb routes to the POPUP's main thread,
            // windowName omitted — the opener branch
            workspace.lastKeyboardOriginWindowId = 'win-popup';
            expect(await workspace.focusDockWorkspaceWindow(DemoBWorkspace.MAIN_WORKSPACE_ID)).toBe(true);
            expect(verbCalls).toEqual([{windowId: 'win-popup'}]);

            // unknown / dead target workspace: false, fail-closed
            expect(await workspace.focusDockWorkspaceWindow('demo-b-ghost')).toBe(false)
        } finally {
            Neo.Main.windowFocus = previous;
            popupHost.destroy()
        }
    });

    test('announceKeyboardOutcome carries the same terminal-derived truth into BOTH windows', () => {
        const popupLive = Neo.create(Component, {});

        workspace.kbdLivePopup = popupLive;
        workspace.announceKeyboardOutcome({message: 'Workbench moved to Main window. Focus moved with it.'});

        expect(workspace.getReference('kbd-live-b').text).toBe('Workbench moved to Main window. Focus moved with it.');
        expect(popupLive.text).toBe('Workbench moved to Main window. Focus moved with it.');

        // a destroyed popup region degrades silently — the main region still announces
        popupLive.destroy();
        workspace.announceKeyboardOutcome({message: 'Move cancelled. Workbench stays where it is.'});
        expect(workspace.getReference('kbd-live-b').text).toBe('Move cancelled. Workbench stays where it is.')
    });

    test('the keyboard highlight renders through the SHARED dock-preview consumer as a whole-zone tab-into affordance', async () => {
        const popupHost = Neo.create(Container, {items: [{module: DockPreview}]}),
              geometry  = {
                  hostRect: {x: 100, y: 50, width: 400, height: 300},
                  root    : {nodeId: 'popup-root', rect: {x: 100, y: 50, width: 400, height: 300}},
                  zones   : [{nodeId: 'popup-tabs', rect: {x: 120, y: 60, width: 300, height: 200}, orientation: null}]
              };

        workspace.crossWindowHosts.set(DemoBWorkspace.POPUP_WORKSPACE_ID, popupHost);
        workspace.crossWindowGeometry.set(DemoBWorkspace.POPUP_WORKSPACE_ID, geometry);

        await workspace.setKeyboardTargetHighlight({
            itemId: 'workbench', tabsId: 'popup-tabs', workspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID
        });

        const renderer   = popupHost.down({ntype: 'dock-preview'}),
              affordance = renderer.vdom.cn[0];

        // the payload IS the shared contract — the fail-closed renderer accepted it
        expect(renderer.dockPreview).toMatchObject({
            itemId   : 'workbench',
            placement: {kind: 'tab-into'},
            schema   : 'neo.dock.preview.v1',
            target   : {nodeId: 'popup-tabs'}
        });
        expect(PreviewContract.isValidPreview(renderer.dockPreview)).toBe(true);

        // rendered as the whole-zone band, positioned host-locally (viewport → host conversion)
        expect(affordance.cls).toEqual(expect.arrayContaining([
            'neo-dock-preview-affordance', 'neo-dock-preview-tab', 'neo-dock-preview-tab-into', 'neo-dock-preview-accepted'
        ]));
        expect(affordance.style).toMatchObject({height: '200px', left: '20px', top: '10px', width: '300px'});

        // clear reaches the other window's renderer too
        await workspace.setKeyboardTargetHighlight(null);
        expect(renderer.dockPreview).toBe(null);

        // supersession: a SLOW geometry measure must never paint a stale candidate over a clear
        let releaseMeasure;

        workspace.crossWindowGeometry.delete(DemoBWorkspace.POPUP_WORKSPACE_ID);
        workspace.measureWorkspaceGeometry = () => new Promise(resolve => {
            releaseMeasure = () => resolve(geometry)
        });

        const stalePaint = workspace.setKeyboardTargetHighlight({
            itemId: 'workbench', tabsId: 'popup-tabs', workspaceId: DemoBWorkspace.POPUP_WORKSPACE_ID
        });

        await workspace.setKeyboardTargetHighlight(null);
        releaseMeasure();
        await stalePaint;

        expect(renderer.dockPreview, 'the superseded paint lost against the newer clear').toBe(null);

        popupHost.destroy()
    });

    test('keyboard-transfer candidates carry the item identity the shared preview contract requires', () => {
        const candidates = workspace.enumerateKeyboardTargets({itemId: 'workbench'});

        // main host only: the item sits in workbench-tabs, so side-tabs is the one legal target
        expect(candidates).toEqual([{
            itemId     : 'workbench',
            label      : 'Main window',
            tabsId     : 'side-tabs',
            workspaceId: DemoBWorkspace.MAIN_WORKSPACE_ID
        }])
    });

    test('construct registers three claim targets through the same workspace-set semantics', () => {
        expect(workspace.workspaceSet.ids()).toEqual([
            DemoBWorkspace.MAIN_WORKSPACE_ID,
            DemoBWorkspace.POPUP_WORKSPACE_ID,
            DemoBWorkspace.POPUP2_WORKSPACE_ID
        ]);
        expect(workspace.workspaceSet.getDocument(DemoBWorkspace.POPUP2_WORKSPACE_ID)).toBe(workspace.popup2Document);

        // fail-closed re-registration mirrors popup-1's discipline
        expect(workspace.ensurePopupWorkspaceRegistered(DemoBWorkspace.POPUP2_WORKSPACE_ID)).toBe(true);
        expect(workspace.workspaceSet.getDocument(DemoBWorkspace.POPUP2_WORKSPACE_ID)).toBe(workspace.popup2Document)
    });

    test('learning the Group registers TWO native sources, one per workspace-key shape', () => {
        // This host extends `container.Base` and composes the dock modules itself, so it inherits
        // none of `dashboard.dock.Workspace`'s source registration and must do its own.
        expect(workspace.nativeWindows, 'the Group owns one native lifecycle and this host resolved it').toBeTruthy();

        const vessel = workspace.nativeWindows.sources.get(workspace.vesselSourceId),
              stage  = workspace.nativeWindows.sources.get(workspace.stageSourceId);

        expect(vessel, 'the vessel flows registered a source').toBeTruthy();
        expect(stage, 'the stage flow registered its own').toBeTruthy();
        expect(vessel).not.toBe(stage);

        // The reason there are two rather than one: a source maps an item to exactly ONE key, and
        // this host speaks two shapes. A vessel binds a slot minted for an item inside a workspace;
        // a stage binds the popup workspace itself, so its item id and its key are the same string.
        expect(vessel.effects.keyFor('timeline'), 'a vessel key is minted per item').toBe('popup:timeline');
        expect(stage.effects.keyFor(DemoBWorkspace.POPUP_WORKSPACE_ID), 'a stage key IS the workspace')
            .toBe(DemoBWorkspace.POPUP_WORKSPACE_ID);

        // Control: the two shapes are genuinely different, so a single source could not have served
        // both — without this the arm passes on a host whose flows happened to agree.
        expect(vessel.effects.keyFor(DemoBWorkspace.POPUP_WORKSPACE_ID))
            .not.toBe(stage.effects.keyFor(DemoBWorkspace.POPUP_WORKSPACE_ID));

        // Every source owns its OWN admissions/connections/owners/retirements — the property that
        // makes two sources safe rather than a shared registry with two writers.
        for (const registry of ['admissions', 'connections', 'owners', 'retirements']) {
            expect(vessel[registry], `${registry} is source-scoped`).not.toBe(stage[registry])
        }

        // Destroying this host WITHDRAWS both sources' effects. The Group outlives the view and may
        // still own native windows, so withdrawal deactivates the callbacks without clearing that
        // ownership — the same split `dashboard.dock.Workspace#destroy` makes for its one source.
        expect([vessel.active, stage.active], 'both are live before teardown').toEqual([true, true]);

        // Read back through the OWNER after teardown, never through references captured before it.
        // A captured registry stays truthy once emptied, so an implementation that DELETED both
        // source records would satisfy every assertion made against those captures — the lookup is
        // the only thing that can tell "withdrawn" from "discarded".
        const owner    = workspace.nativeWindows,
              vesselId = workspace.vesselSourceId,
              stageId  = workspace.stageSourceId;

        workspace.destroy();

        const vesselAfter = owner.sources.get(vesselId),
              stageAfter  = owner.sources.get(stageId);

        expect([vesselAfter?.active, stageAfter?.active], 'a destroyed host leaves no live effects on the Group')
            .toEqual([false, false]);

        // Withdrawal is not repossession: the Group KEEPS both records, because it may still own
        // native windows this host no longer projects. Identity, not truthiness — a discarded record
        // resolves to `undefined` here and fails, which is the control the truthiness check lost.
        expect(vesselAfter, 'the vessel record survives its host').toBe(vessel);
        expect(stageAfter, 'the stage record survives its host').toBe(stage)
    });

    test('the second popup stages through the same seams with its own continuation and window name', async () => {
        const harness = installWindowConnectHarness(workspace);
        let stageOpen, stageWindowName;

        workspace.timeout = () => new Promise(() => {});
        workspace.mountCrossWindowTarget = async (app, windowId, workspaceId) => {
            const resolve = workspaceId === DemoBWorkspace.POPUP2_WORKSPACE_ID
                ? workspace.crossWindowStage2Resolve
                : workspace.crossWindowStageResolve;

            resolve?.({hostId: 'workspace-host', windowId, workspaceId})
        };
        Neo.Main.windowOpen = async data => {
            stageOpen       = data;
            stageWindowName = data.windowName;
            await harness.connect('workspace-2-child', data.topologyIdentity);
            return true
        };

        try {
            const receipt = await workspace.openCrossWindowStage(DemoBWorkspace.POPUP2_WORKSPACE_ID);

            expect(receipt).toMatchObject({windowId: 'workspace-2-child', workspaceId: DemoBWorkspace.POPUP2_WORKSPACE_ID});
            expect(stageWindowName).toBe('demo-b-cross-window-2');

            const params = new URL(stageOpen.url, 'https://example.test').searchParams;

            expect(params.get('workspaceId')).toBe('demo-b-popup-2');
            expect([...params.keys()], 'the URL names the workspace; the owner rides the carrier').toEqual(['workspaceId']);
            expect(stageOpen.topologyIdentity).toMatchObject({
                groupId: workspace.topologyGroupId, workspaceKey: DemoBWorkspace.POPUP2_WORKSPACE_ID
            });

            // popup-1's stage continuation is untouched by the popup-2 stage
            expect(workspace.crossWindowStagePromise).toBe(null);
            expect(workspace.crossWindowStageResolve).toBe(null)
        } finally {
            harness.restore()
        }
    });

    test('a second-popup disconnect retires only its own stage; the last popup retires the main participation', () => {
        const participationOf = () => ({destroyed: false, destroy() { this.destroyed = true }}),
              main            = participationOf(),
              popup           = participationOf(),
              popup2          = participationOf();

        workspace.crossWindowTargetWindowId  = 'win-popup-1';
        workspace.crossWindowTarget2WindowId = 'win-popup-2';
        workspace.crossWindowHosts.set(DemoBWorkspace.POPUP_WORKSPACE_ID, {isDestroyed: false});
        workspace.crossWindowHosts.set(DemoBWorkspace.POPUP2_WORKSPACE_ID, {isDestroyed: false});
        workspace.crossWindowParticipations.set(DemoBWorkspace.MAIN_WORKSPACE_ID, main);
        workspace.crossWindowParticipations.set(DemoBWorkspace.POPUP_WORKSPACE_ID, popup);
        workspace.crossWindowParticipations.set(DemoBWorkspace.POPUP2_WORKSPACE_ID, popup2);
        workspace.crossWindowGeometry.set(DemoBWorkspace.MAIN_WORKSPACE_ID, {});
        workspace.crossWindowGeometry.set(DemoBWorkspace.POPUP_WORKSPACE_ID, {});
        workspace.crossWindowGeometry.set(DemoBWorkspace.POPUP2_WORKSPACE_ID, {});
        workspace.kbdLivePopup2 = Neo.create(Component, {});

        // popup-2 leaves: its own stage retires; the staged sibling pair (main + popup-1) survives
        releaseWindow('win-popup-2', DemoBWorkspace.POPUP2_WORKSPACE_ID);

        expect(popup2.destroyed).toBe(true);
        expect(popup.destroyed).toBe(false);
        expect(main.destroyed).toBe(false);
        expect(workspace.crossWindowParticipations.has(DemoBWorkspace.POPUP2_WORKSPACE_ID)).toBe(false);
        expect(workspace.crossWindowParticipations.has(DemoBWorkspace.MAIN_WORKSPACE_ID)).toBe(true);
        expect(workspace.crossWindowTarget2WindowId).toBe(null);
        expect(workspace.crossWindowTargetWindowId).toBe('win-popup-1');
        expect(workspace.kbdLivePopup2).toBe(null);

        // popup-1 leaves: no popup target remains, so the main participation retires with it
        releaseWindow('win-popup-1', DemoBWorkspace.POPUP_WORKSPACE_ID);

        expect(popup.destroyed).toBe(true);
        expect(main.destroyed).toBe(true);
        expect(workspace.crossWindowParticipations.has(DemoBWorkspace.MAIN_WORKSPACE_ID)).toBe(false);
        expect(workspace.crossWindowTargetWindowId).toBe(null)
    });

    test('announceKeyboardOutcome carries the same terminal-derived truth into ALL staged windows', () => {
        const popupLive  = Neo.create(Component, {}),
              popup2Live = Neo.create(Component, {});

        workspace.kbdLivePopup  = popupLive;
        workspace.kbdLivePopup2 = popup2Live;
        workspace.announceKeyboardOutcome({message: 'Workbench moved to Main window. Focus moved with it.'});

        expect(workspace.getReference('kbd-live-b').text).toBe('Workbench moved to Main window. Focus moved with it.');
        expect(popupLive.text).toBe('Workbench moved to Main window. Focus moved with it.');
        expect(popup2Live.text).toBe('Workbench moved to Main window. Focus moved with it.');

        // a destroyed popup-2 region degrades silently — the other regions still announce
        popup2Live.destroy();
        workspace.announceKeyboardOutcome({message: 'Move cancelled. Workbench stays where it is.'});

        expect(workspace.getReference('kbd-live-b').text).toBe('Move cancelled. Workbench stays where it is.');
        expect(popupLive.text).toBe('Move cancelled. Workbench stays where it is.')
    });

    test('destroy tears down the runner, seam, store, and every cached pane', () => {
        const pane                                                      = workspace.resolvePane('workbench', initialDocument.items.workbench);
        const {dockService, perspectiveStore, tourRunner, workspaceSet} = workspace;

        expect(Neo.get(workspaceSet.id)).toBe(workspaceSet);

        workspace.destroy();

        expect(tourRunner.isDestroyed).toBeTruthy();
        expect(dockService.isDestroyed).toBeTruthy();
        expect(perspectiveStore.isDestroyed).toBeTruthy();
        expect(workspaceSet.isDestroyed).toBe(true);
        expect(Neo.get(workspaceSet.id)).toBeFalsy();
        expect(pane.isDestroyed).toBeTruthy();

        workspace = null
    })
});

/**
 * The per-conjunct chrome guard, exercised at the branch the executor consumes.
 *
 * `executeCrossWindowStep` reads the live chrome and hands the READ VALUES here, so the comparison
 * is reachable without a rendered two-window workspace. These arms are what make the split load-
 * bearing: a term that is miswired, renamed, reordered, or collapsed back into one generic receipt
 * reds here rather than surviving to a live run that can only report that something disagreed.
 */
test.describe('describeCrossWindowChromeMismatch', () => {
    const TERMS = ['dockNodeId', 'dockWorkspaceId', 'barItemCount', 'projectedCount', 'projectedItemIds'];

    /**
     * The agreeing observation: every arm below mutates exactly one field of this.
     * @param {Object} [overrides]
     * @returns {Object}
     */
    const observation = (overrides={}) => ({
        observedBarItemCount    : 1,
        observedNodeId          : 'main-tabs',
        observedProjectedItemIds: ['workbench'],
        observedWorkspaceId     : 'demo-b-main',
        sourceItemIds           : ['workbench'],
        sourceNodeId            : 'main-tabs',
        sourceWorkspaceId       : 'demo-b-main',
        ...overrides
    });

    test('agreeing chrome admits, and still reports every term', () => {
        const {chromeMismatch, error, mismatchedTerms} = describeCrossWindowChromeMismatch(observation());

        expect(error).toBeNull();
        expect(mismatchedTerms).toEqual([]);

        // Order is part of the contract: the receipt is read positionally by a human comparing two
        // runs, so a reordering is a regression even though no verdict changes.
        expect(Object.keys(chromeMismatch)).toEqual(TERMS);
        Object.values(chromeMismatch).forEach(term => expect(term.mismatch).toBe(false))
    });

    // One mutation per conjunct. Each names the ONE term it must surface — an implementation that
    // collapses the five into a single receipt fails all five, and one that miswires a term fails
    // exactly that row. `projectedCount` shortens the observation instead of lengthening it: a longer
    // list also trips `projectedItemIds`, which would stop the arm isolating a single term.
    const isolations = [
        ['dockNodeId',       {observedNodeId: 'popup-tabs'}],
        ['dockWorkspaceId',  {observedWorkspaceId: 'demo-b-popup'}],
        ['barItemCount',     {observedBarItemCount: 2}],
        ['projectedCount',   {observedProjectedItemIds: []}],
        ['projectedItemIds', {observedProjectedItemIds: ['other']}]
    ];

    isolations.forEach(([term, override]) => {
        test(`a ${term} disagreement rejects, naming ${term} alone`, () => {
            const {chromeMismatch, error, mismatchedTerms} = describeCrossWindowChromeMismatch(observation(override));

            expect(mismatchedTerms).toEqual([term]);
            expect(chromeMismatch[term].mismatch).toBe(true);

            // The prefix is the part a live run greps for; the suffix is the whole point of the split.
            expect(error).toBe(`source drag chrome does not match the current workspace document: ${term}`)
        })
    });

    test('the receipt survives JSON: absent surfaces keep their actual field as null', () => {
        // Every optional read is undefined at once — the shape a step that aborts before the chrome
        // exists actually produces, and precisely when the diagnostic matters most.
        const {chromeMismatch, mismatchedTerms} = describeCrossWindowChromeMismatch(observation({
            observedBarItemCount    : undefined,
            observedNodeId          : undefined,
            observedProjectedItemIds: undefined,
            observedWorkspaceId     : undefined
        }));

        expect(mismatchedTerms).toEqual(['dockNodeId', 'dockWorkspaceId', 'barItemCount', 'projectedCount']);

        // Non-vacuity: assert the pre-transport shape first, so the round trip below is evidence about
        // SERIALIZATION rather than about the object having been empty all along.
        expect(chromeMismatch.dockNodeId).toEqual({expected: 'main-tabs', actual: null, mismatch: true});

        const roundTripped = JSON.parse(JSON.stringify(chromeMismatch));

        mismatchedTerms.forEach(term => {
            expect(Object.keys(roundTripped[term]).sort()).toEqual(['actual', 'expected', 'mismatch'])
        });

        // The falsifier for the repair: an undefined `actual` is DROPPED by JSON.stringify, so this
        // same assertion against the un-normalized shape finds `actual` missing on all four rows.
        expect(roundTripped.dockNodeId.actual).toBeNull();
        expect(roundTripped.barItemCount.actual).toBeNull()
    })
});

test.describe('DemoB cross-window stage — root edge geometry', () => {
    /**
     * @summary Builds the stage with only the seams `measureGeometry` reaches, plus a host double
     * whose `getDomRect` returns measurable rects.
     * @param {Object} document
     * @returns {Object}
     */
    function stageForDocument(document) {
        const
            host = {
                id         : 'demo-b-host',
                isDestroyed: false,
                windowId   : 'demo-b-window',
                down       : ({dockNodeId}, returnFirstMatch=true) => returnFirstMatch ? {id: `container-${dockNodeId}`} : [],
                getDomRect : ids => Promise.resolve(ids.map(() => ({height: 600, width: 800, x: 0, y: 0})))
            },
            registries = {geometry: new Map(), hosts: new Map([['demo-b', host]]), participations: new Map()};

        return createCrossWindowStage({
            registries,
            getWorkspaceDocument: () => document
        })
    }

    // The v13.2 contract makes a zone entry an OBJECT DESCRIPTOR, so reading `zones.center`
    // directly hands `PreviewProducer.resolveRootEdge` an object where its `typeof nodeId ===
    // 'string'` guard expects an id. The producer then returns null and every root edge chip is
    // dropped with no error, which is why this asserts the TYPE rather than only the value.
    test('the root nodeId published for an edge-zone root is an id, not the zone descriptor', async () => {
        const geometry = await stageForDocument(initialDocument).measureGeometry('demo-b');

        expect(geometry, 'the doubles are sufficient for a measurable geometry').toBeTruthy();

        expect(typeof geometry.root.nodeId, 'the producer id guard only accepts a string').toBe('string');
        expect(geometry.root.nodeId).toBe('workbench-tabs')
    });

    // Non-vacuity: the arm above is only evidence if the fixture actually carries the descriptor
    // shape. A perspective that shipped a bare string would satisfy it without exercising anything.
    test('the fixture this is measured against really does ship the descriptor shape', () => {
        const {nodes} = initialDocument;

        expect(nodes.root.type).toBe('edge-zone');
        expect(nodes.root.zones.center).toEqual({nodeId: 'workbench-tabs'})
    })
});
