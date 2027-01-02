import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'WorkstationWorkspaceTest'
    }
});

import {test, expect}           from '@playwright/test';
import Neo                      from '../../../../../src/Neo.mjs';
import * as core                from '../../../../../src/core/_export.mjs';
import DockLayoutAdapter        from '../../../../../src/dashboard/dock/projection/LayoutAdapter.mjs';
import DockProjectionReconciler from '../../../../../src/dashboard/dock/projection/Reconciler.mjs';
import WorkspaceDocument        from '../../../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import DockWorkspace            from '../../../../../src/dashboard/dock/Workspace.mjs';
import Operations               from '../../../../../src/dashboard/dock/model/Operations.mjs';
import Persistence              from '../../../../../src/dashboard/dock/model/Persistence.mjs';
import DockParticipation        from '../../../../../src/dashboard/dock/window/Participation.mjs';
import NativeVesselTransaction  from '../../../../../src/dashboard/dock/window/NativeVesselTransaction.mjs';
import VesselPark               from '../../../../../src/dashboard/dock/window/VesselPark.mjs';
import '../../../../../src/manager/Instance.mjs';
import TopologyLibrary    from '../../../../../src/dashboard/dock/persistence/TopologyLibrary.mjs';
import TransactionManager from '../../../../../src/manager/Transaction.mjs';
import WindowManager      from '../../../../../src/manager/Window.mjs';
import StateProvider      from '../../../../../src/state/Provider.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import Container          from '../../../../../src/container/Base.mjs';
import Toolbar            from '../../../../../src/toolbar/Base.mjs';
import FeedPane           from '../../../../../apps/workstation/view/FeedPane.mjs';
import ScalePane          from '../../../../../apps/workstation/view/ScalePane.mjs';
import StatusComponent    from '../../../../../apps/workstation/view/StatusComponent.mjs';
import Workspace          from '../../../../../apps/workstation/view/Workspace.mjs';
import TopologyToolbar    from '../../../../../apps/workstation/view/TopologyToolbar.mjs';
import PopupWorkspace     from '../../../../../apps/workstation/view/PopupWorkspace.mjs';
import GestureDriver      from '../../../../../apps/workstation/tour/GestureDriver.mjs';
import TourController     from '../../../../../apps/workstation/view/TourController.mjs';
import DockService        from '../../../../../src/ai/client/DockService.mjs';
import {holdThemeLoads}   from '../../../util/heldThemeLoads.mjs';

import {initialDocument} from '../../../../../apps/workstation/tour/denseWorkstation.mjs';

test('binding a restored vessel supplies its native item identity', async () => {
    const state     = {host: {}, document: {items: {}}}, calls = [],
          workspace = {
              getPopupState       : () => state, mountVesselWorkspace: async () => true,
              resolveTearOutVessel: itemId => itemId === 'metrics' ? {itemId} : null,
              nativeWindows       : {retire: async (_sourceId, vessel) => {calls.push(vessel.itemId); return true}},
              participation       : null
          };

    await Workspace.prototype.registerVesselWorkspaceTarget.call(workspace, {
        app: {mainView: {}}, itemId: 'metrics', windowId: 'rebound-vessel'
    });
    expect(await Workspace.prototype.retireReturnedVessel.call(workspace, 'restored-slot')).toBe(true);
    expect(calls, 'the rebound identity resolves the vessel that must close').toEqual(['metrics'])
});

test('a committed park reuses the acknowledged close while the same empty vessel is still bound', async () => {
    const workspaceId = 'workstation-vessel:metrics',
          state       = {document: {items: {}}, itemId: 'metrics', windowId: 'first'},
          calls       = [],
          receipt     = {sourceWorkspaceId: workspaceId, targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID},
          workspace   = {
              getPopupState          : () => state,
              lastCrossWindowTransfer: receipt,
              nativeWindows          : {retire: async (id, vessel) => {calls.push(vessel.windowId); return true}},
              resolveTearOutVessel   : () => calls.length ? null : {windowId: 'first'},
              workspaceSet           : {getParticipant: () => ({nativeWindow: {windowId: () => state.windowId}})}
          },
          retire = () => Workspace.prototype.retireReturnedVessel.call(workspace, workspaceId),
          park   = Neo.create(VesselPark, {disposeVessel: retire, parkVessel: () => true, reshowVessel: () => true});

    try {
        expect(await park.onConversionIn({itemId: 'metrics', workspaceKey: workspaceId, windowName: 'popup'})).toBe(true);
        expect(await retire()).toBe(true);
        expect(state.closeRequested).toBe(true);
        expect(await park.onGestureTerminal({itemId: 'metrics', outcome: 'committed'})).toBe(true);
        expect(park.parkedVessel).toBeNull();
        expect(calls).toEqual(['first']);
        expect(receipt.phases).toEqual(['close-dispatched', 'close-acknowledged'])
    } finally {
        park.destroy()
    }
});

test('a second binding of the vessel window joins the mount in flight', async () => {
    const mainView = {}, mounts = [], state = {host: {parent: null}, document: {items: {}}};

    const workspace = {
              getPopupState       : () => state,
              mountVesselWorkspace: () => new Promise(resolve => mounts.push(resolve))
          },
          binding   = {app: {mainView}, itemId: 'audit', windowId: 'vessel-window', workspaceKey: 'workstation-vessel:audit'},
          owner     = Workspace.prototype.registerVesselWorkspaceTarget.call(workspace, binding),
          commit    = Workspace.prototype.registerVesselWorkspaceTarget.call(workspace, binding);

    expect(mounts, 'one mount hands the provisional chrome over once').toHaveLength(1);

    state.host.parent = mainView;
    mounts.forEach(land => land(true));

    expect(await owner).toBe(state);
    expect(await commit).toBe(state);
    expect(state.mountInFlight, 'a settled mount leaves no join target behind').toBe(false)
});

test('a superseded refresh leaves its suppressed tab bars to the next one, which restores them and only them', async () => {
    const bar        = cls => ({cls, setSilent({cls}) {this.cls = cls}}),
          plansOf    = (...bars) => new Map(bars.map((tabBar, i) => [`item-${i}`, {tab: {getTabBar: () => tabBar}}])),
          shared     = bar(['neo-toolbar']),
          suppressed = bar(['neo-toolbar', 'neo-no-animation']),
          gone       = bar(['neo-toolbar']),
          host       = {update() {}, promiseUpdate: async () => {}},
          workspace  = {
              animationSuppressedBars: [],
              getDockHost            : () => host,
              timeout                : async () => {},
              waitForOverflowMenu    : async () => {}
          };

    // The first refresh stages over both bars, then a newer commit supersedes it before its presentation
    Workspace.prototype.getReconcileOptions.call(workspace, null, {}).onProjectionStaged({plans: plansOf(shared, suppressed, gone)});
    expect(shared.cls, 'the first refresh suppresses the retained bar').toContain('neo-no-animation');

    // The newer refresh retains the same bar, which still carries the class, and destroys another
    gone.isDestroyed = true;
    Workspace.prototype.getReconcileOptions.call(workspace, null, {}).onProjectionStaged({plans: plansOf(shared, suppressed)});
    await Workspace.prototype.afterRefreshDockWorkspace.call(workspace, {played: null, result: null});

    expect(shared.cls, 'the newer refresh restores the bar the superseded one suppressed').toEqual(['neo-toolbar']);
    expect(suppressed.cls, 'a bar that carried the class before either refresh keeps it').toContain('neo-no-animation');
    expect(gone.cls, 'a destroyed bar is left alone').toContain('neo-no-animation');
    expect(workspace.animationSuppressedBars).toEqual([])
});

test('a mount that parented the host and failed keeps reporting the failure', async () => {
    const mainView = {}, failure = new Error('the committed projection failed'),
          state    = {host: {parent: null}, document: {items: {}}};

    const workspace = {
              getPopupState       : () => state,
              mountVesselWorkspace: async () => {state.host.parent = mainView; throw failure}
          },
          binding   = {app: {mainView}, itemId: 'audit', windowId: 'vessel-window', workspaceKey: 'workstation-vessel:audit'};

    await expect(Workspace.prototype.registerVesselWorkspaceTarget.call(workspace, binding)).rejects.toBe(failure);
    await expect(Workspace.prototype.registerVesselWorkspaceTarget.call(workspace, binding),
        'a parented host is not a completed mount').rejects.toBe(failure)
});

test('an emptied vessel re-opened for its workspace closes through its Group binding', async () => {
    const original  = NativeVesselTransaction.closeWorkspaceWindow, closes = [], retired = [],
          native    = {windowId: () => 'reopened-window'},
          workspace = {
              getPopupState       : () => ({document: {items: {}}, itemId: 'feed'}),
              resolveTearOutVessel: () => null,
              nativeWindows       : {retire: async (_sourceId, vessel) => {retired.push(vessel); return true}},
              workspaceSet        : {getParticipant: () => ({nativeWindow: native})}
          };

    NativeVesselTransaction.closeWorkspaceWindow = async (set, workspaceId) => {closes.push(workspaceId); return true};

    try {
        expect(await Workspace.prototype.retireReturnedVessel.call(workspace, 'workstation-vessel:feed')).toBe(true);
        expect(closes, 'no tear-out record: the Group binding closes the window').toEqual(['workstation-vessel:feed']);
        expect(retired, 'the item-keyed retirement has no record to retire').toEqual([]);

        native.windowId = () => null;
        expect(await Workspace.prototype.retireReturnedVessel.call(workspace, 'workstation-vessel:feed'),
            'neither a record nor a bound window: nothing to close').toBe(false);
        expect(closes).toHaveLength(1)
    } finally {
        NativeVesselTransaction.closeWorkspaceWindow = original
    }
});

test('a restored window opens at its Group hint relative to the opener frame without changing either input', () => {
    const manager     = Neo.manager.Window, originalGet = manager.get,
          reservation = Object.freeze({workspaceKey: 'restored-room', groupId: 'restored-group'}),
          hint        = Object.freeze({dx: 98.35, dy: -21.6, width: 640, height: 400}),
          hints       = Object.freeze({'restored-room': hint}),
          geometry    = Object.freeze({
              outerRect: Object.freeze({x: 270.4, y: 95.4, width: 1600, height: 1000}),
              innerRect: Object.freeze({x: 275.4, y: 162.4, width: 1590, height: 933})
          });
    manager.get = windowId => {expect(windowId).toBe('opener-window'); return geometry};
    try {
        const config = Workspace.prototype.getNativeWindowOpenConfig.call({
            windowId: 'opener-window', theme: 'neo-dark', getPlacementHints: () => hints
        }, reservation);
        expect(Object.fromEntries(config.windowFeatures.split(',').map(part => part.split('='))))
            .toEqual({width: '700', height: '600', left: '369', top: '74'});
        expect(config.topologyIdentity).toBe(reservation);
        expect(config.windowId).toBe('opener-window');
        expect(new URL(config.url, 'https://example.test/workstation/').searchParams.get('workspace')).toBe('restored-room');
        expect(hints['restored-room']).toBe(hint);
        expect(hint).toEqual({dx: 98.35, dy: -21.6, width: 640, height: 400});
        expect(geometry.outerRect).toEqual({x: 270.4, y: 95.4, width: 1600, height: 1000})
    } finally {manager.get = originalGet}
});

test('missing or nonfinite opener geometry and placement hints preserve a size-only window open', () => {
    const manager     = Neo.manager.Window, originalGet = manager.get,
          reservation = {workspaceKey: 'restored-room', groupId: 'restored-group'};
    for (const [geometry, hint] of [
        [undefined, {dx: 10, dy: 20}],
        [{innerRect: {x: 300, y: 400}}, {dx: 10, dy: 20}],
        [{outerRect: {x: NaN, y: 200}}, {dx: 10, dy: 20}],
        [{outerRect: {x: 100, y: Infinity}}, {dx: 10, dy: 20}],
        [{outerRect: {x: 100, y: 200}}, undefined],
        [{outerRect: {x: 100, y: 200}}, {dx: undefined, dy: 20}],
        [{outerRect: {x: 100, y: 200}}, {dx: 10, dy: NaN}],
        [{outerRect: {x: 100, y: 200}}, {dx: -Infinity, dy: 20}]
    ]) {
        manager.get = () => geometry;
        try {
            const config = Workspace.prototype.getNativeWindowOpenConfig.call({
                windowId: 'opener-window', theme: 'neo-dark', getPlacementHints: () => ({'restored-room': hint})
            }, reservation);
            expect(config.windowFeatures).toBe('width=700,height=600');
            expect(config.topologyIdentity).toBe(reservation);
            expect(config.url).toBe('./index.html?workspace=restored-room&theme=neo-dark');
            expect(config.windowName).toMatch(/^workstation-restored-/)
        } finally {manager.get = originalGet}
    }
});

for (const path of ['tear-out record', 'Group binding']) {
    for (const replacementWindowId of [null, 'successor-window']) {
        test(`${path} retirement cannot mark a ${replacementWindowId === null ? 'detached' : 'rebound'} window close-requested`, async () => {
            const original  = NativeVesselTransaction.closeWorkspaceWindow, closing = Promise.withResolvers(), calls = [],
                  state     = {document: {items: {}}, itemId: 'feed', windowId: 'retiring-window', closeRequested: false},
                  vessel    = {itemId: 'feed', windowId: 'retiring-window'},
                  workspace = {
                      id                  : 'retirement-owner', getPopupState: () => state,
                      resolveTearOutVessel: () => path === 'tear-out record' ? vessel : null,
                      nativeWindows       : {retire: (sourceId, value) => {calls.push([sourceId, value]); return closing.promise}},
                      workspaceSet        : {getParticipant: () => ({nativeWindow: {windowId: () => state.windowId}})}
                  };
            NativeVesselTransaction.closeWorkspaceWindow = (set, workspaceId) => {
                calls.push([set, workspaceId]);
                return closing.promise
            };
            try {
                const flight = Workspace.prototype.retireReturnedVessel.call(workspace, 'workstation-vessel:feed');
                expect(calls).toEqual(path === 'tear-out record'
                    ? [['retirement-owner', vessel]] : [[workspace.workspaceSet, 'workstation-vessel:feed']]);
                expect(state.closeRequested).toBe(false);
                state.windowId = replacementWindowId;
                closing.resolve(true);
                expect(await flight).toBe(true);
                expect(state.windowId).toBe(replacementWindowId);
                expect(state.closeRequested).toBe(false)
            } finally {
                closing.resolve(true);
                NativeVesselTransaction.closeWorkspaceWindow = original
            }
        })
    }
}

test('Reset awaits bound popup projections without waiting for a headless owner to remount', async () => {
    const live    = Promise.withResolvers(), headless = Promise.withResolvers();
    let   settled = false;
    const reset   = Workspace.prototype.resetTopology.call({
        getDockTopologyWorkspaces   : () => ({[Workspace.MAIN_WORKSPACE_ID]: initialDocument}),
        commitDockTopologyWorkspaces: async () => ({errors: [], transactionId: 'reset'}),
        getPopupStates              : () => [
            {host: {windowId: 'bound-popup', refreshPromise: live.promise}},
            {host: {windowId: null, refreshPromise: headless.promise}}
        ],
        perspectiveSelection        : {document: () => WorkspaceDocument.clone(initialDocument)}
    }).then(result => {settled = true; return result});

    try {
        await new Promise(setImmediate);
        expect(settled, 'the visible popup must settle first').toBe(false);
        live.resolve();
        await expect.poll(() => settled, {timeout: 300}).toBe(true);
        expect(await reset).toMatchObject({reset: true, errors: []})
    } finally {
        live.resolve();
        headless.resolve();
        await reset
    }
});

test('a second tear-out reuses an emptied vessel through one atomic transfer', async () => {
    const binding     = TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: Workspace.MAIN_WORKSPACE_ID}),
          workspace   = Neo.create(Workspace, {topologyGroupId: binding.groupId, windowId: Neo.config.windowId}),
          workspaceId = Workspace.vesselWorkspaceId('metrics'),
          empty       = WorkspaceDocument.normalizeTree(workspace.createVesselWorkspaceDocument('metrics')),
          state       = workspace.createPopupWorkspace(workspaceId, empty, {committed: true, itemId: 'metrics'});

    workspace.projectDockZoneDocument = state.host.projectDockZoneDocument = async () => {};
    workspace.tearOutHandlers.capturePane = () => true;
    workspace.tearOutHandlers.adoptPane = () => {};

    try {
        await TransactionManager.setHistoryDepth({groupId: binding.groupId, depth: 5});
        const group = TransactionManager.get(workspace.topologyGroupId), before = group.history?.count ?? 0;
        await expect(workspace.onTearOutDocumentChange(null, {operation: 'detachItem', itemId: 'metrics'}, {workspaceKey: workspaceId}))
            .resolves.toBe(true);
        expect(workspace.getPopupState(workspaceId).host).toBe(state.host);
        expect(state.document.nodes[Workspace.vesselTabsNodeId('metrics')].items).toEqual(['metrics']);
        expect(workspace.dockModel.items.metrics).toBeUndefined();
        expect(group.history.count).toBe(before + 1);

        const sourceBefore = structuredClone(workspace.dockModel), targetBefore = structuredClone(state.document);
        await expect(workspace.onTearOutDocumentChange(null, {operation: 'detachItem', itemId: 'commits'}, {workspaceKey: workspaceId}))
            .rejects.toThrow('recorded home');
        expect(workspace.dockModel).toEqual(sourceBefore);
        expect(state.document).toEqual(targetBefore);
        expect(group.history.count, 'a previous committed owner cannot certify a refused new transfer').toBe(before + 1)
    } finally {
        workspace.destroy();
        TransactionManager.retireGroup(binding.groupId)
    }
});

test('the visible tour enters through the product reset: a torn-out pane comes home and one undo returns it', async () => {
    const binding     = TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: Workspace.MAIN_WORKSPACE_ID}),
          workspace   = Neo.create(Workspace, {topologyGroupId: binding.groupId, windowId: Neo.config.windowId}),
          workspaceId = Workspace.vesselWorkspaceId('metrics'),
          empty       = WorkspaceDocument.normalizeTree(workspace.createVesselWorkspaceDocument('metrics')),
          state       = workspace.createPopupWorkspace(workspaceId, empty, {committed: true, itemId: 'metrics'}),
          owners      = () => Object.entries(workspace.getDockTopologyWorkspaces())
              .filter(([, document]) => Object.hasOwn(document?.items ?? {}, 'metrics')).map(([key]) => key),
          host        = {
              cueErrors       : [],
              cuePromise      : Promise.resolve(),
              cueReceipts     : [],
              cueSettlements  : new Map(),
              lastTourReceipt : null,
              progressPromise : Promise.resolve(),
              getStateProvider: () => ({getStore: () => ({batchCount: 0, batchSize: 5, count: 0, intervalMs: 500, maxRecords: 500})}),
              setPipProgress  : async () => {},
              setState        : () => {},
              setTourCaption  : () => {},
              trap            : promise => promise,
              tourRunner      : {running: false, start: async () => ({completed: true, errors: [], log: []})},
              workspace,
              set(values) { Object.assign(this, values) }
          };

    host.getTourRunner = () => host.tourRunner;
    workspace.projectDockZoneDocument = state.host.projectDockZoneDocument = async () => {};
    workspace.tearOutHandlers.capturePane = () => true;
    workspace.tearOutHandlers.adoptPane = () => {};

    try {
        await TransactionManager.setHistoryDepth({groupId: binding.groupId, depth: 5});
        await workspace.onTearOutDocumentChange(null, {operation: 'detachItem', itemId: 'metrics'}, {workspaceKey: workspaceId});
        expect(owners(), 'the pane lives in its vessel before Start').toEqual([workspaceId]);

        const group = TransactionManager.get(binding.groupId), before = group.history.count;

        expect((await TourController.prototype.runVisibleTour.call(host)).completed).toBe(true);
        expect(owners(), 'the entry brings the torn-out pane home, not a second copy').toEqual([Workspace.MAIN_WORKSPACE_ID]);

        const capture = workspace.captureTopology();

        expect(capture.errors).toEqual([]);
        expect(capture.topology).not.toBeNull();
        expect(group.history.count, 'the entry is one history row').toBe(before + 1);

        await TransactionManager.undo({groupId: binding.groupId});
        expect(owners(), 'undo returns the pane to its vessel').toEqual([workspaceId])
    } finally {
        workspace.destroy();
        TransactionManager.retireGroup(binding.groupId)
    }
});

test('an empty vessel cannot target its own tear-out and joins after pane ownership arrives', async () => {
    const binding     = TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: Workspace.MAIN_WORKSPACE_ID}),
          workspace   = Neo.create(Workspace, {topologyGroupId: binding.groupId, windowId: Neo.config.windowId}),
          workspaceId = Workspace.vesselWorkspaceId('metrics'),
          empty       = workspace.createVesselWorkspaceDocument('metrics'),
          state       = workspace.createPopupWorkspace(workspaceId, empty, {committed: true, itemId: 'metrics'}),
          popup       = state.host;

    popup.refreshDockWorkspace = async () => {};

    const project = async document => {
        const previous = popup.dockModel;
        popup.dockModel = document;
        await popup.projectDockCommit({
            captured: {value: previous}, descriptor: {operation: 'transferItem'},
            snapshot: {participants: {[workspaceId]: document}}, workspaceKey: workspaceId
        })
    };

    try {
        Neo.manager.Window.register({id: 'reused-vessel-window', windowId: 'reused-vessel-window', innerRect: {x: 0, y: 0, width: 600, height: 400}});
        popup.windowId = 'reused-vessel-window';
        const target = popup.participation;
        expect(target.target.acceptsRemoteDrag(10, 10), 'an empty retained vessel cannot claim itself').toBe(false);
        const filled = structuredClone(empty), tabsId = Workspace.vesselTabsNodeId('metrics');
        filled.items.metrics = initialDocument.items.metrics;
        filled.nodes[tabsId].items = ['metrics'];
        filled.nodes[tabsId].activeItemId = 'metrics';
        await project(filled);
        expect(target.target.acceptsRemoteDrag(10, 10), 'the populated vessel accepts a peer drop').toBe(true);
        await project(structuredClone(filled));
        expect(popup.participation, 'ordinary commits retain the same target').toBe(target);
        await project(empty);
        expect(target.target.acceptsRemoteDrag(10, 10)).toBe(false);
        expect(popup.participation, 'the visual owner stays alive through the final projection').toBe(target);
        popup.windowId = null;
        expect(target.isDestroyed).toBe(true)
    } finally {
        Neo.manager.Window.unregister('reused-vessel-window');
        workspace.destroy();
        TransactionManager.retireGroup(binding.groupId)
    }
});

test('pointer readiness reads current popup and supplied main visual owners', () => {
    for (const isMain of [false, true]) {
        const workspaceId = isMain ? Workspace.MAIN_WORKSPACE_ID : 'workstation-vessel:metrics',
              preview     = {previewId: 'current-preview'},
              target      = {currentPreview: preview},
              visuals     = {
                  preview   : {dockPreview: preview},
                  indicators: {
                      activeCandidate: {preview}, candidateSet: {itemId: 'audit', cross: [], root: {chips: []}}, cls: []
                  }
              },
              participation = {
                  target,
                  ...(isMain ? {affordances: visuals} : {ownedAffordances: visuals}),
                  resolveAffordances() { throw new Error('a readiness read must not construct visuals') }
              },
              workspace = {
                  participation  : isMain ? participation : null,
                  dragAffordances: visuals,
                  getPopupState  : () => ({host: {participation}})
              },
              sourceZone = {dragCoordinator: {
                  activeTargetZone   : target,
                  pointerClaimArbiter: {claimCount: 1, resolve: () => ({stableId: workspaceId})}
              }},
              read = () => Workspace.prototype.readCrossWindowGestureSnapshot.call(workspace, {
                  sourceZone, targetWorkspaceId: workspaceId
              });

        expect(read()).toMatchObject({
            engaged   : true, ready: true, preview, rendered: preview,
            indicators: {activePreviewId: preview.previewId, itemId: 'audit', visible: true}
        });
        visuals.preview.dockPreview = {previewId: 'stale-preview'};
        expect(read().ready).toBe(false);
        visuals.preview = null;
        expect(read().ready).toBe(false)
    }
});

test('an unready pointer read names the claim surfaces it crossed; a ready read carries none', () => {
    const workspaceId = Workspace.MAIN_WORKSPACE_ID, mainWindowId = 'claim-surfaces-main', vesselWindowId = 'claim-surfaces-vessel',
          preview     = {previewId: 'surfaces-preview'},
          target      = {id: 'main-target', windowId: mainWindowId, currentPreview: preview},
          visuals     = {
              preview   : {dockPreview: preview},
              indicators: {activeCandidate: {preview}, candidateSet: {itemId: 'metrics', cross: [], root: {chips: []}}, cls: []}
          },
          // One claim-pass record per pointer move, as DragCoordinator#recordClaimResolution stamps it: the
          // source zone skipped, main's zone asked and answering differently each pass.
          pass        = (gestureToken, mainCandidate) => ({
              sortGroup : 'dock', sourceOwnershipId: 'group-a', groupSize: 2, outcome: 'no-claim', claimedStableId: null, retiredStableIds: [],
              candidates: [{windowId: vesselWindowId, skipped: 'source-or-excluded'}, {windowId: mainWindowId, stableTargetId: workspaceId, ...mainCandidate}],
              gestureToken
          }),
          passes      = [
              pass('gesture-6', {innerResolved: true, intersects: true, accepts: true}),
              pass('gesture-7', {innerResolved: false, intersects: null, accepts: null}),
              pass('gesture-7', {innerResolved: true, intersects: false, accepts: null}),
              pass('gesture-7', {innerResolved: true, intersects: true, accepts: false}),
              pass('gesture-7', {skipped: 'ownership', ownershipId: 'group-b', released: false})
          ],
          coordinator = {
              activeTargetZone   : null,
              claimTrace         : passes,
              nativeClaimArbiters: new Map(),
              nativeHoverTargets : new Map([['some-native-window', {}]]),
              pointerClaimArbiter: {claimCount: 0, token: 'gesture-7', resolve: () => null}
          },
          sourceZone  = {id: 'vessel-stack-zone', windowId: vesselWindowId, dockGroupNodeId: 'stack', stackDragActive: true, dragProxy: {}, dragCoordinator: coordinator},
          workspace   = {
              constructor    : Workspace,
              id             : 'claim-surfaces-workspace', windowId: mainWindowId,
              participation  : {target, affordances: visuals},
              dragAffordances: visuals,
              nativeWindows  : {
                  ownerEntries      : () => [['workstation-vessel:metrics', {itemId: 'metrics', windowId: 'claim-surfaces-vessel-0', windowName: 'vessel-metrics-1'}]],
                  connectionEntries : () => [['workstation-vessel:commits', {itemId: 'commits'}]],
                  pendingRetirements: () => [{itemId: 'audit', windowName: 'vessel-audit-0'}]
              }
          },
          read = () => Workspace.prototype.readCrossWindowGestureSnapshot.call(workspace, {sourceZone, targetWorkspaceId: workspaceId});

    Neo.manager.Window.register({id: mainWindowId, innerRect: {x: 0, y: 0, width: 1200, height: 800}});
    Neo.manager.Window.register({id: vesselWindowId, innerRect: {x: 1300, y: 60, width: 500, height: 400}});
    try {
        const unready = read();
        expect(unready.ready).toBe(false);
        expect(unready.claimSurfaces).toEqual({
            participation: {affordances: true, targetId: 'main-target', targetWindowId: mainWindowId},
            coordinator  : {
                activeTargetZoneId: null, activeTargetWindowId: null,
                arbiter           : {claimCount: 0, token: 'gesture-7', winnerStableId: null},
                // the live gesture's passes only, the last three, newest last — gesture-6's record stays out
                claimTrace            : passes.slice(2),
                nativeArbiterWindowIds: [], nativeHoverWindowIds: ['some-native-window']
            },
            sourceZone: {dockGroupNodeId: 'stack', dragProxy: true, id: 'vessel-stack-zone', stackDragActive: true, windowId: vesselWindowId},
            windows   : {
                main  : {id: mainWindowId, innerRect: {x: 0, y: 0, width: 1200, height: 800}},
                source: {id: vesselWindowId, innerRect: {x: 1300, y: 60, width: 500, height: 400}}
            },
            owners: {
                connections       : ['commits'],
                owned             : [{itemId: 'metrics', windowId: 'claim-surfaces-vessel-0', windowName: 'vessel-metrics-1'}],
                pendingRetirements: [{itemId: 'audit', windowName: 'vessel-audit-0'}]
            }
        });
        expect(unready.claimSurfaces.coordinator.claimTrace[0], 'the record is a copy, not the ring\'s entry').not.toBe(passes[2]);

        coordinator.activeTargetZone = target;
        coordinator.pointerClaimArbiter = {claimCount: 1, resolve: () => ({stableId: workspaceId})};
        const ready = read();
        expect(ready.ready).toBe(true);
        expect(ready).not.toHaveProperty('claimSurfaces')
    } finally {
        Neo.manager.Window.unregister(mainWindowId);
        Neo.manager.Window.unregister(vesselWindowId)
    }
});

test('native-window readiness reads its own claim and hover instead of the pointer gesture', () => {
    const workspaceId = Workspace.MAIN_WORKSPACE_ID, nativeWindowId = 'native-readiness-popup',
          preview     = {previewId: 'native-current-preview'}, target = {currentPreview: preview},
          coordinator = {
              activeTargetZone   : {}, pointerClaimArbiter: {claimCount: 3, resolve: () => ({stableId: 'other'})},
              nativeClaimArbiters: new Map([[nativeWindowId, {claimCount: 1, resolve: () => ({stableId: workspaceId})}]]),
              nativeHoverTargets : new Map([[nativeWindowId, target]])
          },
          participation = {target, dragCoordinator: null, affordances: {
              preview: {dockPreview: preview}, indicators: {activeCandidate: {preview}, candidateSet: {}, cls: []}
          }},
          workspace = {constructor: Workspace, participation},
          read = id => Workspace.prototype.readCrossWindowGestureSnapshot.call(workspace,
              {nativeWindowId: id, targetWorkspaceId: workspaceId});

    target.dragCoordinator = coordinator;
    expect(read(nativeWindowId)).toMatchObject({claimCount: 1, engaged: true, ready: true});
    expect(read('another-window')).toMatchObject({claimCount: 0, engaged: false, ready: false});
    coordinator.nativeHoverTargets.delete(nativeWindowId);
    expect(read(nativeWindowId)).toMatchObject({claimCount: 1, engaged: false, ready: false})
});

/**
 * @summary Captures object identities for every live logical tab surface in one Workstation shell.
 * @param {Workstation.view.Workspace} workspace
 * @returns {Map<String,Object>}
 */
const readTabChrome = workspace => {
    const
        shell        = workspace.getReference('dock-host').items[0],
        itemIdByPane = new Map(Object.entries(workspace.paneCache).map(([itemId, pane]) => [pane, itemId]));

    return new Map([...DockProjectionReconciler.collectProjectedTabs(shell)].map(([nodeId, tab]) => {
        const
            bar     = tab.getTabBar(),
            body    = tab.getCardContainer(),
            buttons = new Map(body.items.map((pane, index) => [itemIdByPane.get(pane), bar.items[index]]));

        return [nodeId, {
            bar,
            body,
            buttons,
            overflow: bar.getPlugin('tab-overflow'),
            strip   : tab.getTabStrip(),
            tab
        }]
    }))
};

/**
 * @summary Builds one committed bare-owner + incoming-pane vessel pair without render effects.
 * @param {Workstation.view.Workspace} workspace
 * @param {String} [ownerItemId='alerts']
 * @param {String} [incomingItemId='security']
 * @returns {Object}
 */
const stageCommittedVessel = (workspace, ownerItemId='alerts', incomingItemId='security') => {
    const
        workspaceId = Workspace.vesselWorkspaceId(ownerItemId),
        tabsNodeId  = Workspace.vesselTabsNodeId(ownerItemId),
        detached    = Operations.applyOperation(workspace.dockModel, {
            operation: 'detachItem',
            itemId   : ownerItemId
        });

    if (detached.errors.length) throw new Error(detached.errors.join('; '));

    workspace.dockModel = detached.document;

    const
        provisional = workspace.createVesselWorkspaceDocument(ownerItemId),
        incoming    = Operations.transferItem(detached.document, provisional, {
            itemId           : incomingItemId,
            sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
            targetWorkspaceId: workspaceId,
            target           : {operation: 'addTab', tabsNodeId}
        }),
        owner       = Operations.transferItem(incoming.sourceDocument, incoming.targetDocument, {
            itemId           : ownerItemId,
            sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
            targetWorkspaceId: workspaceId,
            target           : {operation: 'addTab', tabsNodeId, index: 0}
        });

    if (incoming.errors.length || owner.errors.length) {
        throw new Error([...incoming.errors, ...owner.errors].join('; '))
    }

    const host = Neo.create(PopupWorkspace, {
        rootWorkspace: workspace, dockModel: provisional, workspaceSet: workspace.workspaceSet,
        workspaceKey : workspaceId, topologyGroupId: workspace.topologyGroupId
    });
    const state = {
        app           : {mainView: {isDestroyed: false, addCls() {}}},
        closeRequested: false,
        committed     : true,
        disconnected  : false,
        get document() { return host.dockModel },
        set document(value) { host.dockModel = value },
        host,
        itemId       : ownerItemId,
        participation: null,
        preview      : null,
        reconciling  : false,
        windowId     : `window-${ownerItemId}`,
        workspaceId
    };

    host.runtimeState = state;
    workspace.workspaceSet.register(workspaceId, {
        ...host.getDockParticipantSeams(workspaceId),
        dispose: () => { if (!host.isDestroyed) host.destroy() }
    });

    if (!workspace.workspaceSet.adoptTransfer({
        sourceDocument   : owner.sourceDocument,
        sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
        targetDocument   : owner.targetDocument,
        targetWorkspaceId: workspaceId
    })) {
        throw new Error('workspace-set refused fixture transfer')
    }

    return {state, tabsNodeId, workspaceId}
};

/**
 * @summary Binds the fixture's host window into a Group the way the app boot does — once the
 * workspace has loaded `Neo.manager.Transaction` — and returns the Group id.
 * @param {Workstation.view.Workspace} workspace
 * @returns {Promise<String>}
 */
const bindHost = async workspace => {
    const manager = await workspace.transactionManagerReady;

    manager.bind({windowId: workspace.windowId, workspaceKey: 'main'});

    return workspace.topologyGroupId
};

/**
 * @summary Releases one vessel's binding the way the manager announces a physical window death.
 * @param {Workstation.view.Workspace} workspace
 * @param {String} windowId
 * @param {String} [itemId='alerts']
 * @returns {Promise<void>}
 */
const releaseVessel = async (workspace, windowId, itemId='alerts') => {
    const groupId      = workspace.topologyGroupId ?? await bindHost(workspace),
          workspaceKey = workspace.tearOutWorkspaceKey(itemId), native = workspace.nativeWindows;
    let data;
    const listener = {release: event => { if (event.windowId === windowId) data = event }, scope: {id: `workstation-release-${windowId}`}};
    if (!TransactionManager.findByWindow(windowId)) {
        TransactionManager.bind({...TransactionManager.reserve({groupId, workspaceKey}), windowId})
    }
    const state = workspace.getPopupState(workspaceKey);
    if (state?.windowId === windowId && state.host) state.host.windowId = windowId;
    TransactionManager.un({release: native.onRelease, scope: native});
    TransactionManager.on(listener);
    try { TransactionManager.release(windowId) } finally {
        TransactionManager.un(listener);
        TransactionManager.on({release: native.onRelease, scope: native})
    }
    await native.onRelease(data)
};

/**
 * @summary Pins the composition choices Workstation itself owns: one provider with two stores,
 * an exact 100k Turbo scale set, a growing capped feed, and stable pane/store identities
 * across a reducer-driven coarse projection. Primitive grid/Canvas stress remains in its
 * existing suites; the browser journey owns rendered continuity.
 */
/**
 * @summary Registers a popup owner for tests of individual native and projection seams.
 * @param {Workstation.view.Workspace} workspace
 * @param {String} workspaceId
 * @param {Object} state
 * @returns {Object}
 */
function registerPopupState(workspace, workspaceId, state) {
    const owner = Neo.create(PopupWorkspace, {
        rootWorkspace: workspace, workspaceSet: workspace.workspaceSet,
        workspaceKey : workspaceId, topologyGroupId: workspace.topologyGroupId,
        dockModel    : state.document ?? workspace.createVesselWorkspaceDocument(state.itemId ?? 'fixture')
    });
    state.workspaceId ??= workspaceId;
    state.host ??= owner;
    owner.runtimeState = state;
    return state
}

test.describe('Workstation.view.Workspace', () => {
    // The app imports the manager and is admitted at registration, so a Workspace constructs with its
    // window already bound into a Group and registers its participants there. The fixture binds the
    // unit window the same way before every arm, and retires the Group after it.
    test.beforeEach(() => {
        TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: 'main'})
    });

    test.afterEach(() => {
        let bound;

        while ((bound = TransactionManager.findByWindow(Neo.config.windowId))) {
            TransactionManager.retireGroup(bound.groupId)
        }
    });

    test('the Workspace owns and destroys its native park owner', () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const native    = workspace.nativeVesselParkHandlers;

        try {
            expect(native.className).toBe('Neo.dashboard.dock.window.VesselPark')
        } finally {
            workspace.destroy()
        }

        expect(native.isDestroyed).toBe(true)
    });

    test('renderer-rich scale columns carry unique pooling keys', () => {
        const
            dataFields     = ScalePane.config.columns.map(column => column.dataField),
            feedEvent      = FeedPane.config.columns.find(column => column.dataField === 'name'),
            feedState      = FeedPane.config.columns.find(column => column.dataField === 'status'),
            feedSparkline  = FeedPane.config.columns.find(column => column.type === 'sparkline'),
            feedValue      = FeedPane.config.columns.find(column => column.dataField === 'value'),
            scaleSparkline = ScalePane.config.columns.find(column => column.type === 'sparkline');

        expect(new Set(dataFields).size).toBe(dataFields.length);
        expect(ScalePane.config.view.bufferRowRange * ScalePane.config.rowHeight)
            .toBeGreaterThanOrEqual(0.28 * 1440);
        expect(ScalePane.config.rowHeight).toBe(50);
        expect(FeedPane.config.rowHeight).toBe(50);
        expect(scaleSparkline).toMatchObject({width: 160});
        expect(scaleSparkline.flex).toBeUndefined();
        expect(feedSparkline).toMatchObject({width: 160});
        expect(feedSparkline.flex).toBeUndefined();
        expect(ScalePane.config.columnDefaults.cellAlign).toBe('left');
        expect(FeedPane.config.columnDefaults.cellAlign).toBe('left');
        expect(feedEvent).toMatchObject({flex: 2, minWidth: 280});
        expect(feedState).toMatchObject({flex: 1, minWidth: 140});
        expect(feedValue).toMatchObject({flex: 1, minWidth: 120});
        expect(initialDocument.nodes['split-main'].sizes).toEqual([0.6, 0.4])
    });

    test('film cursor retirement awaits physical body-node removal before settling', async () => {
        const
            realApplyDeltas = Neo.applyDeltas,
            workspace       = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            calls           = [],
            cursorDot       = {
                isDestroyed: false,
                vdom       : {id: 'film-cursor-1'},
                windowId   : 'source-window',
                destroy() {
                    calls.push({type: 'destroy'});
                    this.isDestroyed = true
                }
            };
        let resolveRemoval;

        try {
            const removalReceipt = new Promise(resolve => resolveRemoval = resolve);

            Neo.applyDeltas = (windowId, deltas) => {
                calls.push({deltas, type: 'remove-dispatched', windowId});
                return removalReceipt
            };

            let   settled = false;
            const driver  = (await workspace.getController().getTourController()).getGestureDriver(),
                  retirement = driver.retireFilmCursorDot(cursorDot)
                .then(value => {
                    settled = true;
                    return value
                });

            await Promise.resolve();

            expect(calls).toEqual([{
                deltas  : {action: 'removeNode', id: 'film-cursor-1'},
                type    : 'remove-dispatched',
                windowId: 'source-window'
            }, {
                type: 'destroy'
            }]);
            expect(settled, 'replacement creation must stay behind the physical removal receipt').toBe(false);

            resolveRemoval();

            await expect(retirement).resolves.toBe(true);
            await expect(driver.retireFilmCursorDot(cursorDot)).resolves.toBe(false);
            expect(calls).toHaveLength(2)
        } finally {
            Neo.applyDeltas = realApplyDeltas;
            workspace.destroy()
        }
    });

    test('film cursor retirement holds removeNode until a not-yet-mounted dot mounts', async () => {
        const
            realApplyDeltas = Neo.applyDeltas,
            workspace       = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            calls           = [];
        let resolveMount;

        const cursorDot = {
            isDestroyed   : false,
            mounted       : false,
            mountedPromise: new Promise(resolve => resolveMount = resolve),
            vdom          : {id: 'film-cursor-2'},
            windowId      : 'source-window',
            destroy() {
                calls.push({type: 'destroy'});
                this.isDestroyed = true
            }
        };

        try {
            Neo.applyDeltas = (windowId, deltas) => {
                calls.push({deltas, type: 'remove-dispatched', windowId});
                return Promise.resolve()
            };

            const driver     = (await workspace.getController().getTourController()).getGestureDriver(),
                  retirement = driver.retireFilmCursorDot(cursorDot);

            await new Promise(resolve => setTimeout(resolve, 20));

            expect(calls, 'removeNode must not overtake the initial insertNode').toEqual([]);

            cursorDot.mounted = true;
            resolveMount(cursorDot);

            await expect(retirement).resolves.toBe(true);
            expect(calls).toEqual([{
                deltas  : {action: 'removeNode', id: 'film-cursor-2'},
                type    : 'remove-dispatched',
                windowId: 'source-window'
            }, {
                type: 'destroy'
            }]);

            // Another owner destroys a dot while its retirement waits: no delta goes out
            const lateDot = {
                ...cursorDot,
                isDestroyed   : false,
                mounted       : false,
                mountedPromise: new Promise(resolve => resolveMount = resolve),
                vdom          : {id: 'film-cursor-3'}
            };
            const lateRetirement = driver.retireFilmCursorDot(lateDot);

            lateDot.isDestroyed = true;
            resolveMount(lateDot);

            await expect(lateRetirement).resolves.toBe(false);
            expect(calls).toHaveLength(2)
        } finally {
            Neo.applyDeltas = realApplyDeltas;
            workspace.destroy()
        }
    });

    test('non-film mode keeps all six cursor retirement boundaries side-effect free', async () => {
        const
            realApplyDeltas = Neo.applyDeltas,
            workspace       = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            deltaCalls      = [];

        try {
            Neo.applyDeltas = (...args) => {
                deltaCalls.push(args);
                return Promise.resolve()
            };

            const results = [];

            for (let boundary = 0; boundary < 6; boundary++) {
                results.push(await ((await workspace.getController().getTourController()).getGestureDriver()).retireFilmCursorDot(null))
            }

            expect(results).toEqual([false, false, false, false, false, false]);
            expect(deltaCalls, 'showCursor=false must not dispatch a physical mutation').toEqual([])
        } finally {
            Neo.applyDeltas = realApplyDeltas;
            workspace.destroy()
        }
    });

    test('startTour preserves the structured receipt when host refresh settlement rejects', async () => {
        const
            feedStore = {batchCount: 7, batchSize: 5, count: 25, intervalMs: 500, maxRecords: 500},
            failure   = new Error('projection vanished'),
            captions  = [];

        let host;

        host = {
            cueErrors       : [],
            cuePromise      : Promise.resolve(),
            cueReceipts     : [],
            cueSettlements  : new Map(),
            dockModel       : null,
            lastTourReceipt : null,
            progressPromise : Promise.resolve(),
            refreshPromise  : Promise.resolve(),
            getStateProvider: () => ({getStore: () => feedStore}),
            resetTopology   : async () => ({errors: [], reset: true, transactionId: null}),
            setPipProgress  : async () => {},
            setTourCaption  : value => captions.push(value),
            tourRunner      : {
                running: false,
                async start() {
                    host.refreshPromise = Promise.reject(failure);

                    return {
                        completed: false,
                        errors   : ['scene[0] host step settlement failed: projection vanished'],
                        log      : [{sceneIndex: 0, stepIndex: 0, type: 'op'}]
                    }
                }
            }
        };

        host.workspace = host;
        host.constructor = Workspace;
        host.getTourRunner = () => host.tourRunner;
        host.setState = () => {};
        host.trap = promise => promise;
        host.set = values => Object.assign(host, values);
        const receipt = await TourController.prototype.runVisibleTour.call(host);

        expect(receipt).toBe(host.lastTourReceipt);
        expect(receipt.completed).toBe(false);
        expect(receipt.errors).toEqual([
            'scene[0] host step settlement failed: projection vanished'
        ]);
        expect(captions.at(-1)).toContain('Tour stopped')
    });

    test('a refused entry reset starts no runner and stops with the reset\'s errors', async () => {
        const
            feedStore = {batchCount: 0, batchSize: 5, count: 0, intervalMs: 500, maxRecords: 500},
            refusal   = 'the main workspace is not registered',
            captions  = [];

        let starts = 0;

        const host = {
            cueErrors       : [],
            cuePromise      : Promise.resolve(),
            cueReceipts     : [],
            cueSettlements  : new Map(),
            dockModel       : null,
            lastTourReceipt : null,
            progressPromise : Promise.resolve(),
            refreshPromise  : Promise.resolve(),
            getStateProvider: () => ({getStore: () => feedStore}),
            resetTopology   : async () => ({errors: [refusal], reset: false, transactionId: null}),
            setPipProgress  : async () => {},
            setState        : () => {},
            setTourCaption  : value => captions.push(value),
            trap            : promise => promise,
            tourRunner      : {running: false, async start() {starts++; return {completed: true, errors: [], log: []}}},
            set(values) { Object.assign(this, values) }
        };

        host.workspace     = host;
        host.getTourRunner = () => host.tourRunner;

        const receipt = await TourController.prototype.runVisibleTour.call(host);

        expect(starts, 'no screenplay starts from an unreset topology').toBe(0);
        expect(receipt.completed).toBe(false);
        expect(receipt.errors).toEqual([`tour entry reset refused: ${refusal}`]);
        expect(captions.at(-1)).toBe(`Tour stopped — tour entry reset refused: ${refusal}`)
    });

    test('provider-owned stores and cached data panes survive split + return', async () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});

        try {
            const
                provider       = workspace.getStateProvider(),
                scaleStore     = provider.getStore('scale'),
                feedStore      = provider.getStore('feed'),
                scalePane      = workspace.resolvePane('scale', initialDocument.items.scale),
                feedPane       = workspace.resolvePane('feed', initialDocument.items.feed),
                feedBefore     = feedStore.count,
                initialChrome  = readTabChrome(workspace),
                initialNodeIds = [...initialChrome.keys()],
                securityButton = initialChrome.get('heavy-tabs').buttons.get('security');

            expect(new Set(initialNodeIds)).toEqual(new Set([
                'scale-tabs', 'heavy-tabs', 'left-tabs',
                'right-top-tabs', 'right-bottom-tabs', 'bottom-tabs'
            ]));

            expect(scaleStore.className).toBe('Workstation.store.Scale');
            expect(feedStore.className).toBe('Workstation.store.Feed');
            expect(scaleStore.count).toBe(100000);
            expect(scaleStore.autoInitRecords).toBe(false);
            expect(scaleStore.items.slice(0, 20).every(record => record.trend
                .slice(1).every((value, index) => Math.abs(value - record.trend[index]) <= 4)),
                'synthetic Sparkline series stay bounded instead of wrapping across the full plot').toBe(true);
            expect(feedBefore).toBeGreaterThanOrEqual(25);

            feedStore.appendBatch(5);
            expect(feedStore.count).toBeGreaterThanOrEqual(feedBefore + 5);
            expect(feedStore.count).toBeLessThanOrEqual(feedStore.maxRecords);

            feedStore.appendBatch(600);
            expect(feedStore.count).toBe(feedStore.maxRecords);
            expect(feedStore.items[0].id)
                .toBe(`feed-${String(feedStore.sequence).padStart(8, '0')}`);
            expect(feedStore.items.at(-1).id)
                .toBe(`feed-${String(feedStore.sequence - feedStore.maxRecords + 1).padStart(8, '0')}`);
            expect(feedStore.batchSize * 1000 / feedStore.intervalMs).toBe(10);

            let result = workspace.applyDockZoneOperation({
                operation   : 'splitNode',
                itemId      : 'security',
                targetNodeId: 'scale-tabs',
                orientation : 'vertical',
                edge        : 'bottom',
                sizes       : [0.72, 0.28]
            });

            expect(result.errors).toEqual([]);
            await workspace.onDockZoneDocumentChange({document: result.document});
            await workspace.refreshPromise;

            const
                splitChrome   = readTabChrome(workspace),
                temporaryNode = splitChrome.get('tabs-security-0'),
                destroyCounts = new Map();

            expect(splitChrome.size).toBe(initialChrome.size + 1);
            expect(temporaryNode).toBeTruthy();
            expect(temporaryNode.buttons.get('security')).toBe(securityButton);
            expect(temporaryNode.body.items[0]).toBe(workspace.resolvePane('security', initialDocument.items.security));
            expect(splitChrome.get('heavy-tabs').bar.sortZoneConfig.dockItemIds)
                .toEqual(initialDocument.nodes['heavy-tabs'].items.filter(itemId => itemId !== 'security'));

            initialNodeIds.forEach(nodeId => {
                const
                    before = initialChrome.get(nodeId),
                    after  = splitChrome.get(nodeId);

                expect(after.tab, `${nodeId} keeps its tab.Container`).toBe(before.tab);
                expect(after.bar, `${nodeId} keeps its header toolbar`).toBe(before.bar);
                expect(after.body, `${nodeId} keeps its body container`).toBe(before.body);
                expect(after.strip, `${nodeId} keeps its indicator strip`).toBe(before.strip);
                expect(after.overflow, `${nodeId} keeps its Overflow plugin`).toBe(before.overflow);

                before.buttons.forEach((button, itemId) => {
                    itemId !== 'security'
                        && expect(after.buttons.get(itemId), `${itemId} keeps its tab button`).toBe(button)
                })
            });

            [
                temporaryNode.tab,
                temporaryNode.bar,
                temporaryNode.body,
                temporaryNode.strip,
                temporaryNode.overflow
            ].forEach(component => {
                const destroy = component.destroy.bind(component);

                destroyCounts.set(component, 0);
                component.destroy = (...args) => {
                    destroyCounts.set(component, destroyCounts.get(component) + 1);
                    return destroy(...args)
                }
            });

            result = workspace.applyDockZoneOperation({
                operation : 'addTab',
                itemId    : 'security',
                tabsNodeId: 'heavy-tabs'
            });

            expect(result.errors).toEqual([]);
            await workspace.onDockZoneDocumentChange({document: result.document});
            await workspace.refreshPromise;

            const returnedChrome = readTabChrome(workspace);

            expect(returnedChrome.size).toBe(initialChrome.size);
            expect(returnedChrome.has('tabs-security-0')).toBe(false);
            expect(returnedChrome.get('heavy-tabs').buttons.get('security')).toBe(securityButton);
            expect(returnedChrome.get('heavy-tabs').bar.sortZoneConfig.dockItemIds)
                .toEqual(result.document.nodes['heavy-tabs'].items);
            expect(returnedChrome.get('heavy-tabs').tab.activeIndex)
                .toBe(result.document.nodes['heavy-tabs'].items.indexOf('security'));
            expect(securityButton.pressed).toBe(true);
            destroyCounts.forEach(count => expect(count).toBe(1));

            initialNodeIds.forEach(nodeId => {
                const
                    before = initialChrome.get(nodeId),
                    after  = returnedChrome.get(nodeId);

                expect(after.tab).toBe(before.tab);
                expect(after.bar).toBe(before.bar);
                expect(after.body).toBe(before.body);
                expect(after.strip).toBe(before.strip);
                expect(after.overflow).toBe(before.overflow);
                before.buttons.forEach((button, itemId) => {
                    expect(after.buttons.get(itemId), `${itemId} returns with its original tab button`).toBe(button)
                })
            });

            expect(workspace.resolvePane('scale', initialDocument.items.scale)).toBe(scalePane);
            expect(workspace.resolvePane('feed', initialDocument.items.feed)).toBe(feedPane);
            expect(scalePane.store).toBe(scaleStore);
            expect(feedPane.store).toBe(feedStore);
            expect(provider.getStore('scale')).toBe(scaleStore);
            expect(provider.getStore('feed')).toBe(feedStore);
            expect(scalePane.isDestroyed).toBeFalsy();
            expect(feedPane.isDestroyed).toBeFalsy()
        } finally {
            workspace.destroy()
        }
    });

    test('cross-window source projection publishes stable workspace identity and the claim opt-in', async () => {
        const
            originalGetAddon = Neo.currentWorker.getAddon,
            {isSharedWorker} = Neo.currentWorker,
            resizeCalls      = [],
            windowPosition   = {setConfigs: data => resizeCalls.push(data)};
        let workspace;

        try {
            // The Workstation is a SharedWorker app, and the engine loads the addon into the bound window.
            Neo.currentWorker.isSharedWorker = true;
            Neo.currentWorker.getAddon       = async (name, windowId) => name === 'WindowPosition' ? windowPosition : originalGetAddon(name, windowId);
            workspace = Neo.create(Workspace, {});

            const chrome = readTabChrome(workspace);

            // This unit instance has no render target. Geometry begins only when a real container
            // supplies its window id; the focused DockWorkspace first-projection spec owns that
            // positive bind arm. Membership follows the same signal: without a window there is no
            // Group to join, and the main participant registers the moment the window id arrives.
            expect(resizeCalls).toEqual([]);
            expect(workspace.workspaceSet.ids(), 'no window, no Group, no membership yet').toEqual([]);

            workspace.windowId = Neo.config.windowId;

            await expect.poll(() => resizeCalls).toEqual([{observeMovement: true, observeResize: true, windowId: Neo.config.windowId}]);
            expect(workspace.workspaceSet.ids()).toEqual([Workspace.MAIN_WORKSPACE_ID]);
            expect(workspace.workspaceSet.getDocument(Workspace.MAIN_WORKSPACE_ID)).toBe(workspace.dockModel);

            chrome.forEach(({bar}, nodeId) => {
                expect(bar.sortZoneConfig, `${nodeId} joins the one cross-window source group`).toMatchObject({
                    dockWorkspaceId       : Workspace.MAIN_WORKSPACE_ID,
                    enableVesselConversion: true,
                    sortGroup             : Workspace.CROSS_WINDOW_SORT_GROUP
                })
            })
        } finally {
            workspace?.destroy();
            Neo.currentWorker.getAddon       = originalGetAddon;
            Neo.currentWorker.isSharedWorker = isSharedWorker
        }
    });

    test('a terminal restore re-shows the content anchor the native park recorded', async () => {
        const
            workspace          = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalFocus      = Neo.Main.windowNativeFocus,
            originalManagerGet = Neo.manager.Window.get,
            originalMove       = Neo.Main.windowNativeMoveTo,
            moveCalls          = [];

        const
            sourceRoute = {
                capabilities   : {close: true, focus: true, position: true, resize: true},
                nativeHandleKey: 'handle-source',
                ownerWindowId  : workspace.windowId,
                targetWindowId : 'source-window'
            },
            targetRoute = {
                capabilities   : {close: true, focus: true, position: true, resize: true},
                nativeHandleKey: 'handle-target',
                ownerWindowId  : workspace.windowId,
                targetWindowId : 'target-window'
            },
            // Real chrome: each window's content sits 67 px below its frame. The park must record the
            // CONTENT rect, because the re-show takes the window's own chrome off whatever rect it is handed.
            sourceInner = {height: 240, width: 320, x: 796, y: 190},
            sourceOuter = {height: 307, width: 320, x: 796, y: 123},
            records     = new Map([
                [workspace.windowId, {
                    chrome   : {bottom: 0, left: 0, right: 0, top: 67},
                    innerRect: {height: 933, width: 1600, x: 0, y: 67},
                    outerRect: {height: 1000, width: 1600, x: 0, y: 0}
                }],
                ['source-window', {
                    chrome     : {bottom: 0, left: 0, right: 0, top: 67},
                    innerRect  : {...sourceInner},
                    nativeRoute: sourceRoute,
                    outerRect  : {...sourceOuter}
                }],
                ['target-window', {
                    chrome     : {bottom: 0, left: 0, right: 0, top: 67},
                    innerRect  : {height: 480, width: 640, x: 780, y: 107},
                    nativeRoute: targetRoute,
                    outerRect  : {height: 547, width: 640, x: 780, y: 40}
                }]
            ]);

        workspace.nativeWindows.sources.get(workspace.id).connections.set('workstation-vessel:audit', {itemId: 'audit', workspaceKey: 'workstation-vessel:audit',
            nativeRoute: sourceRoute,
            windowId   : 'source-window',
            windowName : 'tearout-audit'
        });
        Neo.manager.Window.get      = id => records.get(id) ?? null;
        Neo.Main.windowNativeFocus  = async () => true;
        Neo.Main.windowNativeMoveTo = async data => {
            moveCalls.push(data);
            return true
        };

        try {
            const seams = workspace.getDockParticipationConfig();

            // The native-titlebar path: the coordinator suspends the source over a popup target.
            await expect(seams.suspendNativeWindowDrag('audit', {targetWindowId: 'target-window'})).resolves.toBe(true);
            expect(workspace.lastVesselParkReceipt).toMatchObject({parked: true});
            expect(workspace.nativeVesselParkHandlers.parkedVessel.preConversionRect, 'the native park records the content rect')
                .toEqual(sourceInner);

            // The refused handoff: the terminal restore hands moveTo the frame the park took the window from.
            await expect(seams.resumeNativeWindowDrag('audit')).resolves.toBe(true);
            expect(workspace.lastVesselRestoreReceipt).toMatchObject({
                frame: {x: sourceOuter.x, y: sourceOuter.y},
                rect : sourceInner
            });
            // Two platform moves: the park put the source frame on the target's frame origin, the
            // restore put it back on its own.
            expect(moveCalls).toHaveLength(2);
            expect(moveCalls[0]).toMatchObject({x: 780, y: 40});
            expect(moveCalls[1]).toEqual({
                nativeHandleKey: 'handle-source',
                targetWindowId : 'source-window',
                windowId       : workspace.windowId,
                x              : sourceOuter.x,
                y              : sourceOuter.y
            })
        } finally {
            Neo.Main.windowNativeFocus  = originalFocus;
            Neo.Main.windowNativeMoveTo = originalMove;
            Neo.manager.Window.get      = originalManagerGet;
            workspace.destroy()
        }
    });

    test('a missing source or owner identity refuses reshow before any native dispatch', async () => {
        const
            originalMove = Neo.Main.windowNativeMoveTo,
            calls        = [];

        // The re-show's one platform call is the route move, so that is the seam this control counts.
        Neo.Main.windowNativeMoveTo = async data => {calls.push(['move', data]); return true};

        /**
         * @summary Runs one reshow with a crafted identity pair and counts the native seam calls.
         * @param {Object} config
         * @param {String|null} [config.entryWindowId='source-window']
         * @param {String|null} [config.hostWindowId] Replaces the host's own id when supplied
         * @returns {Promise<Object>} `{admitted, dispatches}`
         */
        async function attempt(overrides={}) {
            // Keyed rather than defaulted, for the reason this whole test exists: a destructuring
            // default fires on `undefined`, so `{entryWindowId: undefined}` would silently become the
            // valid id and the case would pass while testing nothing.
            const
                entryWindowId = 'entryWindowId' in overrides ? overrides.entryWindowId : 'source-window',
                workspace     = Neo.create(Workspace, {windowId: Neo.config.windowId});

            workspace.nativeWindows.sources.get(workspace.id).connections.set('workstation-vessel:audit', {itemId: 'audit', workspaceKey: 'workstation-vessel:audit',
                nativeRoute: {
                    capabilities   : {close: true, focus: true, position: true, resize: true},
                    nativeHandleKey: 'handle-source',
                    ownerWindowId  : workspace.windowId,
                    targetWindowId : 'source-window'
                },
                windowId  : entryWindowId,
                windowName: 'tearout-audit'
            });

            if ('hostWindowId' in overrides) workspace.windowId = overrides.hostWindowId;

            calls.length = 0;

            const admitted = await workspace.vesselTransaction.reshowVessel({
                itemId    : 'audit',
                rect      : {height: 120, width: 200, x: 420, y: 240},
                windowName: 'tearout-audit'
            });

            return {admitted, dispatches: calls.length}
        }

        try {
            // The positive control proves the probe reaches the dispatch branch at all; without it a
            // zero-dispatch refusal would be indistinguishable from a setup that never got there.
            expect(await attempt()).toMatchObject({admitted: true, dispatches: 1});

            // An erased host identity cannot be shown to own the route. `me.windowId` is read
            // directly rather than through a resolver, so this is the reachable regression.
            // Only `null` is asserted here: Neo's reactive configs IGNORE an `undefined` write, so a
            // host cannot reach that state through the class at all — measured, not assumed. The
            // predicate battery covers `undefined` directly, where it is reachable.
            expect(await attempt({hostWindowId: null})).toMatchObject({admitted: false, dispatches: 0});

            // The entry side is additionally guarded by resolveTearOutVessel, which refuses a
            // connection carrying no windowId before the route is ever read.
            for (const entryWindowId of [null, undefined]) {
                expect(await attempt({entryWindowId})).toMatchObject({admitted: false, dispatches: 0})
            }

            // A present-but-wrong id must still refuse, so the axis is not merely presence-checked.
            expect(await attempt({entryWindowId: 'a-different-window'})).toMatchObject({admitted: false, dispatches: 0})
        } finally {
            Neo.Main.windowNativeMoveTo = originalMove
        }
    });

    test('a terminal restore preserves the requested content origin, and a refused move refuses it', async () => {
        const
            workspace    = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalMove = Neo.Main.windowNativeMoveTo,
            originalGet  = Neo.manager.Window.get,
            calls        = [],
            sourceRoute  = {
                capabilities   : {position: true},
                nativeHandleKey: 'handle-source',
                ownerWindowId  : workspace.windowId,
                targetWindowId : 'source-window'
            };

        workspace.nativeWindows.sources.get(workspace.id).connections.set('workstation-vessel:audit', {itemId: 'audit', workspaceKey: 'workstation-vessel:audit',
            nativeRoute: sourceRoute,
            windowId   : 'source-window',
            windowName : 'tearout-audit'
        });
        let moveAdmitted = true;

        Neo.Main.windowNativeMoveTo = async data => { calls.push(['move', data]); return moveAdmitted };

        try {
            for (const [chrome, expectedFrame] of [
                [{left: 0, top: 0}, {x: 420, y: 240}],
                [{left: 8, top: 67}, {x: 412, y: 173}]
            ]) {
                Neo.manager.Window.get = id => id === 'source-window'
                    ? {chrome}
                    : originalGet.call(Neo.manager.Window, id);
                calls.length = 0;

                await expect(workspace.vesselTransaction.reshowVessel({
                    itemId: 'audit', rect: {x: 420, y: 240}, windowName: 'tearout-audit'
                })).resolves.toBe(true);

                expect(calls.map(([type, {x, y}]) => ({type, x, y}))).toEqual([{type: 'move', ...expectedFrame}])
            }

            moveAdmitted = false;

            await expect(workspace.vesselTransaction.reshowVessel({
                itemId: 'audit', rect: {x: 420, y: 240}, windowName: 'tearout-audit'
            })).resolves.toBe(false);
            expect(workspace.lastVesselRestoreReceipt).toMatchObject({moved: false, refusedAt: 'move'})
        } finally {
            Neo.Main.windowNativeMoveTo = originalMove;
            Neo.manager.Window.get     = originalGet;
            workspace.destroy()
        }
    });

    /**
     * @summary A source popup and a target popup with real chrome, the source registered as the
     * `audit` tear-out and the target as the park target.
     * @param {Object} workspace
     * @param {Object} targetInner The target's content rect; its frame sits 67 px higher.
     * @returns {Map} The `manager.Window` records by window id.
     */
    function registerParkWindows(workspace, targetInner) {
        const route = targetWindowId => ({
            capabilities   : {close: true, focus: true, position: true, resize: true},
            nativeHandleKey: `handle-${targetWindowId}`,
            ownerWindowId  : workspace.windowId,
            targetWindowId
        });

        workspace.nativeWindows.sources.get(workspace.id).connections.set('workstation-vessel:audit', {itemId: 'audit', workspaceKey: 'workstation-vessel:audit',
            nativeRoute: route('source-window'),
            windowId   : 'source-window',
            windowName : 'tearout-audit'
        });
        workspace.vesselConversionTargetWindowId = 'target-window';

        return new Map([
            ['source-window', {
                chrome     : {bottom: 0, left: 0, right: 0, top: 67},
                innerRect  : {height: 479, width: 640, x: 40, y: 127},
                nativeRoute: route('source-window'),
                outerRect  : {height: 546, width: 640, x: 40, y: 60}
            }],
            ['target-window', {
                chrome     : {bottom: 0, left: 0, right: 0, top: 67},
                innerRect  : targetInner,
                nativeRoute: route('target-window'),
                outerRect  : {height: targetInner.height + 67, width: targetInner.width, x: targetInner.x, y: targetInner.y - 67}
            }]
        ])
    }

    test('a native-titlebar refocus refusal never admits the park, regardless of source-restore outcome', async () => {
        const
            workspace          = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalFocus      = Neo.Main.windowNativeFocus,
            originalManagerGet = Neo.manager.Window.get,
            originalMoveTo     = Neo.Main.windowNativeMoveTo,
            // the native-titlebar path hides the vessel behind the target, so the target holds it
            records            = registerParkWindows(workspace, {height: 540, width: 700, x: 800, y: 187}),
            moveCalls          = [];

        let
            focusOutcomes = [],
            moveOutcomes  = [];

        Neo.manager.Window.get      = id => records.get(id) ?? null;
        Neo.Main.windowNativeFocus  = async () => focusOutcomes.shift();
        Neo.Main.windowNativeMoveTo = async data => {
            moveCalls.push(data);
            return moveOutcomes.shift()
        };

        try {
            for (const compensate of [true, false]) {
                focusOutcomes = [true, false];
                moveOutcomes  = [true, compensate];

                await expect(workspace.parkTearOutVessel({
                    itemId: 'audit', windowName: 'tearout-audit'
                })).resolves.toBe(false);
                expect(workspace.lastVesselParkReceipt).toMatchObject({
                    compensated: compensate,
                    focused    : true,
                    parked     : !compensate,
                    refocused  : false
                });
                expect(moveCalls.at(-2), 'parked on the target frame').toMatchObject({x: 800, y: 120});
                expect(moveCalls.at(-1), 'compensated to the source frame').toMatchObject({x: 40, y: 60})
            }
        } finally {
            Neo.Main.windowNativeFocus  = originalFocus;
            Neo.Main.windowNativeMoveTo = originalMoveTo;
            Neo.manager.Window.get      = originalManagerGet;
            workspace.destroy()
        }
    });

    test('a provisional native reservation cannot create a second document owner', async () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});
        try {
            const key = workspace.tearOutWorkspaceKey('alerts');
            expect(key).toBe(Workspace.vesselWorkspaceId('alerts'));
            const state = await workspace.registerVesselWorkspaceTarget({
                app: {mainView: {}}, itemId: 'alerts', windowId: 'provisional-window'
            });
            expect(state).toBeNull();
            expect(workspace.workspaceSet.has(key)).toBe(false);
            expect(workspace.getWorkspaceDocument(key)).toBeNull()
        } finally {
            workspace.destroy()
        }
    });

    test('main participation executes the engine preview and preserves borrowed visuals across refresh', async () => {
        const workspace       = Neo.create(Workspace, {windowId: Neo.config.windowId}),
              originalPreview = DockParticipation.prototype.defaultPreviewFor,
              WindowManager   = Neo.manager.Window,
              originalGet     = WindowManager.get;
        let defaultCalls = 0;

        try {
            await workspace.participationPromise;
            const first       = workspace.participation,
                  affordances = workspace.dragAffordances;

            WindowManager.get = () => ({innerRect: {x: 0, y: 0, width: 1280, height: 720}});
            DockParticipation.prototype.defaultPreviewFor = function(payload) {
                ++defaultCalls;
                return originalPreview.call(this, payload)
            };

            expect(first.previewFor).toBeNull();
            expect(first.clearPreview).toBeNull();
            expect(first.affordances).toBe(affordances);
            first.target.previewFor({draggedItem: {dockItemId: 'queues'}, localX: 50, localY: 50});
            expect(defaultCalls).toBe(1);
            await affordances.ensureGeometry();

            const replacement = await workspace.syncDockParticipation({recompose: true});
            expect(first.isDestroyed).toBe(true);
            expect(replacement).not.toBe(first);
            expect(replacement.affordances).toBe(affordances);
            expect(replacement.ownedAffordances).toBeNull();
            expect(affordances.isDestroyed).not.toBe(true);
            expect(affordances.preview.isDestroyed).not.toBe(true);
            replacement.target.onRemoteDragLeave();
            expect(affordances.preview.dockPreview).toBeNull()
        } finally {
            DockParticipation.prototype.defaultPreviewFor = originalPreview;
            WindowManager.get = originalGet;
            workspace.destroy()
        }
    });

    test('popup participation alone owns and retires its default overlays when rebound', async () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});

        try {
            await workspace.participationPromise;
            const {state, workspaceId} = stageCommittedVessel(workspace),
                  host                 = state.host;

            host.windowId = 'popup-preview-owner';
            const first       = host.participation,
                  affordances = first.resolveAffordances(),
                  preview     = first.ownedPreview,
                  indicators  = first.ownedIndicators;

            expect(first.constructor).toBe(DockParticipation);
            expect(first.previewFor).toBeNull();
            expect(first.clearPreview).toBeNull();
            expect(workspace.participation, 'the root keeps its own participation apart from the popup\'s').not.toBe(first);

            host.syncDockParticipation({recompose: true});
            expect(first.isDestroyed).toBe(true);
            expect(affordances.isDestroyed).toBe(true);
            expect(preview.isDestroyed).toBe(true);
            expect(indicators.isDestroyed).toBe(true);
            expect(host.participation).not.toBe(first);
            expect(host.participation.ownedAffordances).toBeNull();

            const replacement = host.participation;
            host.windowId = null;
            expect(replacement.isDestroyed).toBe(true);
            expect(host.participation).toBeNull()
        } finally {
            workspace.destroy()
        }
    });

    test('remote main previews resolve through the affordance geometry: the full grammar on the pointed zone, the stored-home tab-into off-zone', async () => {
        const
            workspace         = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            sourceWorkspaceId = Workspace.vesselWorkspaceId('queues'),
            hostRect          = {x: 100, y: 80, width: 900, height: 600},
            leftRect          = {x: 160, y: 140, width: 260, height: 260},
            heavyRect         = {x: 520, y: 140, width: 300, height: 300},
            farRect           = {x: 2000, y: 2000, width: 100, height: 100},
            paintedRects      = [],
            measuredIds       = [];

        try {
            await workspace.participationPromise;

            const
                host        = workspace.getReference('dock-host'),
                affordances = workspace.dragAffordances,
                renderer    = affordances.preview,
                zoneId      = nodeId => host.down({dockNodeId: nodeId}).id,
                tabsZoneIds = Object.entries(workspace.dockModel.nodes)
                    .filter(([, node]) => node.type === 'tabs')
                    .map(([nodeId]) => zoneId(nodeId)),
                rects                   = {[host.id]: hostRect, [zoneId('left-tabs')]: leftRect, [zoneId('heavy-tabs')]: heavyRect},
                local                   = rect => ({x: rect.x - hostRect.x, y: rect.y - hostRect.y, width: rect.width, height: rect.height}),
                render                  = (point, sourceWorkspace = sourceWorkspaceId) => workspace.participation.target.previewFor(
                    {
                        draggedItem : {dockItemId: 'queues', dockSourceWorkspaceId: sourceWorkspace},
                        localX      : point.x,
                        localY      : point.y,
                        sourceNodeId: Workspace.vesselTabsNodeId('queues')
                    }
                ),
                WindowManager           = Neo.manager.Window,
                originalGet             = WindowManager.get,
                originalGetDomRect      = host.getDomRect,
                originalApplyTargetRect = renderer.applyTargetGeometry,
                originalWindowId        = workspace.windowId;

            workspace.windowId = 'window-main';
            registerPopupState(workspace, sourceWorkspaceId, {itemId: 'queues'});
            workspace.tearOutHandlers.recordPlacement('queues', {index: 0, tabsNodeId: 'left-tabs'});

            try {
                WindowManager.get = () => ({innerRect: {x: 0, y: 0, width: 1280, height: 720}});
                host.getDomRect = async ids => {
                    measuredIds.push(ids);
                    return ids.map(id => rects[id] ?? farRect)
                };
                renderer.applyTargetGeometry = rect => paintedRects.push(rect);
                await workspace.syncDockParticipation({recompose: true});

                // The first frame warms the SAME once-per-gesture measurement the indicator tier
                // uses — the host plus EVERY projected tabs zone — and hides until it settles.
                expect(render({x: 290, y: 180})).toBeNull();
                expect(measuredIds).toHaveLength(1);
                expect(measuredIds[0][0]).toBe(host.id);
                expect([...measuredIds[0]].sort()).toEqual([host.id, ...tabsZoneIds].sort());

                await affordances.ensureGeometry();

                // Four edges of the stored home resolve against its exact measured rect (its parent is
                // the edge-zone root, so every side is a node-splitting edge).
                const points = {
                    top   : {x: 290, y: 180},
                    right : {x: 419, y: 270},
                    bottom: {x: 290, y: 399},
                    left  : {x: 161, y: 270}
                };

                Object.entries(points).forEach(([edge, point]) => {
                    const preview = render(point);

                    expect(preview.target.nodeId).toBe('left-tabs');
                    expect(preview.placement.kind).toBe(`edge-${edge}`)
                });

                expect(paintedRects).toEqual(Array(4).fill(local(leftRect)));
                expect(measuredIds, 'one measurement serves the whole gesture').toHaveLength(1);

                // The full grammar on ANY pointed zone: heavy-tabs sits in a horizontal split, so its
                // left band is a sibling insertion — the region a native popup's corner selects.
                const split = render({x: 530, y: 320});

                expect(split.target.nodeId).toBe('heavy-tabs');
                expect(split.placement.kind).toBe('split-before');
                expect(paintedRects.at(-1)).toEqual(local(heavyRect));
                expect(renderer.dockPreview?.previewId).toBe(split.previewId);

                const settledGeometry = affordances.geometry;
                expect(render({x: -1, y: -1})).toBeNull();
                expect(renderer.dockPreview).toBeNull();
                expect(affordances.geometry, 'a refused frame must not end the shared geometry session')
                    .toBe(settledGeometry);

                // Off every zone but inside the window: the stored home acquires the drop as a
                // tab-into, painted on the home's exact rect — never on the pointer's empty position.
                workspace.tearOutHandlers.recordPlacement('queues', {index: 1, tabsNodeId: 'right-top-tabs'});

                const offZone = render({x: 450, y: 500}, Workspace.MAIN_WORKSPACE_ID);

                expect(offZone?.target.nodeId, 'a main-origin native popup recovers its saved semantic home off-zone')
                    .toBe('right-top-tabs');
                expect(offZone.placement.kind).toBe('tab-into');
                expect(paintedRects.at(-1)).toEqual(local(farRect));

                // The menu owns its bottom indicator; off-menu inference still selects
                // the pointed zone rather than the stored home.
                expect(render({x: 290, y: 300}, Workspace.MAIN_WORKSPACE_ID)).toMatchObject({
                    placement: {kind: 'edge-bottom'},
                    target   : {nodeId: 'left-tabs'}
                });
                expect(render({x: 290, y: 330}, Workspace.MAIN_WORKSPACE_ID)).toMatchObject({
                    placement: {kind: 'tab-into'},
                    target   : {nodeId: 'left-tabs'}
                });

                // A main-window resize mid-gesture re-measures: the in-flight frame hides stale
                // pixels, the settled one paints again.
                let settleReplacement;

                WindowManager.get = () => ({innerRect: {x: 0, y: 0, width: 1279, height: 720}});
                host.getDomRect = async ids => {
                    measuredIds.push(ids);

                    return new Promise(resolve => settleReplacement = () => resolve(ids.map(id => rects[id] ?? farRect)))
                };

                expect(render(points.top)).toBeNull();
                expect(renderer.dockPreview, 'an in-flight replacement must hide stale pixels').toBeNull();
                expect(measuredIds).toHaveLength(2);

                settleReplacement();
                await affordances.ensureGeometry();

                expect(render(points.top)).toMatchObject({placement: {kind: 'edge-top'}, target: {nodeId: 'left-tabs'}})
            } finally {
                WindowManager.get            = originalGet;
                host.getDomRect              = originalGetDomRect;
                renderer.applyTargetGeometry = originalApplyTargetRect;
                workspace.windowId           = originalWindowId;
                workspace.workspaceSet.unregister(sourceWorkspaceId);
                workspace.tearOutHandlers.forgetPlacement('queues')
            }
        } finally {
            workspace.destroy()
        }
    });

    test('the remote affordance feed never clears the semantic stored-home renderer after it settles (#16309)', async () => {
        const
            workspace         = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            sourceWorkspaceId = Workspace.vesselWorkspaceId('queues'),
            hostRect          = {x: 100, y: 80, width: 900, height: 600},
            targetRect        = {x: 120, y: 120, width: 260, height: 260};

        try {
            await workspace.participationPromise;

            workspace.windowId = 'window-main';
            registerPopupState(workspace, sourceWorkspaceId, {itemId: 'queues'});
            workspace.tearOutHandlers.recordPlacement('queues', {index: 0, tabsNodeId: 'left-tabs'});

            // The façade re-binds its participation on the window identity; a recompose here reads
            // the instance that carries the resources created after construction.
            const participation = await workspace.syncDockParticipation({recompose: true});

            const
                host               = workspace.getReference('dock-host'),
                homeId             = host.down({dockNodeId: 'left-tabs'}).id,
                farRect            = {x: 2000, y: 2000, width: 100, height: 100},
                renderer           = workspace.dragAffordances.preview,
                WindowManager      = Neo.manager.Window,
                originalGet        = WindowManager.get,
                originalGetDomRect = host.getDomRect,
                originalWindowId   = workspace.windowId;

            try {
                WindowManager.get = () => ({innerRect: {x: 0, y: 0, width: 1280, height: 720}});
                host.getDomRect   = async ids => ids.map(id => id === host.id ? hostRect : id === homeId ? targetRect : farRect);

                await workspace.dragAffordances.ensureGeometry();

                // Off-zone but window-admitted: inside the host rect, outside every zone rect —
                // the stored-home fallback must paint the grouped tab-into…
                participation.target.onRemoteDragMove({
                    draggedItem: {
                        dockGroupNodeId      : 'workstation-vessel-tabs:queues',
                        dockItemId           : 'queues',
                        dockSourceWorkspaceId: sourceWorkspaceId
                    },
                    localX      : 700,
                    localY      : 500,
                    sourceNodeId: Workspace.vesselTabsNodeId('queues')
                });

                const semanticPreview = participation.target.currentPreview;

                expect(semanticPreview?.previewId).toBe('preview:group:workstation-vessel-tabs:queues:left-tabs:tab-into');
                expect(renderer.dockPreview?.previewId).toBe(semanticPreview.previewId);

                // …and once the fire-and-forget affordance feed settles, its async tier
                // must not clear or replace a renderer it does not own.
                await new Promise(resolve => setTimeout(resolve, 0));
                await new Promise(resolve => setTimeout(resolve, 0));
                await new Promise(resolve => setTimeout(resolve, 0));

                expect(renderer.dockPreview?.previewId).toBe(semanticPreview.previewId);
                expect(participation.target.currentPreview?.previewId).toBe(renderer.dockPreview.previewId)
            } finally {
                WindowManager.get  = originalGet;
                host.getDomRect    = originalGetDomRect;
                workspace.windowId = originalWindowId;
                workspace.workspaceSet.unregister(sourceWorkspaceId);
                workspace.tearOutHandlers.forgetPlacement('queues')
            }
        } finally {
            workspace.destroy()
        }
    });

    test('pane identity remains readable after the catalog moves into a vessel workspace', () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});

        try {
            const
                alertsIdentity   = workspace.getPaneIdentity('alerts'),
                securityIdentity = workspace.getPaneIdentity('security');

            stageCommittedVessel(workspace);

            expect(workspace.dockModel.items.alerts).toBeUndefined();
            expect(workspace.dockModel.items.security).toBeUndefined();
            expect(workspace.getPaneIdentity('alerts')).toBe(alertsIdentity);
            expect(workspace.getPaneIdentity('security')).toBe(securityIdentity)
        } finally {
            workspace.destroy()
        }
    });

    test('the shell and tab-chrome receipts read the incoming shell while a projection swaps', () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});

        try {
            const
                host     = workspace.getReference('dock-host'),
                incoming = host.items[0],
                receipt  = workspace.getTabChromeIdentity('heavy-tabs');

            expect(workspace.getShellIdentity(), 'a settled host: the committed shell').toBe(incoming.id);
            expect(receipt?.containerId, 'a settled host: the projected tab').toBeTruthy();

            // The staged reconcile's swap: the outgoing shell keeps the shell index, retired and already
            // emptied of its tabs, beside the incoming shell that holds them.
            host.insert(0, {module: Container, cls: ['neo-dashboard-dock-shell-retiring']}, true);

            expect(workspace.getShellIdentity(), 'mid-swap: the incoming shell').toBe(incoming.id);
            expect(workspace.getTabChromeIdentity('heavy-tabs'), 'mid-swap: the same tab, read from the incoming shell').toEqual(receipt)
        } finally {
            workspace.destroy()
        }
    });

    test('native-titlebar source discovery uses the full popup document and stops after Group undo', async () => {
        const
            workspace   = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            itemId      = 'alerts',
            pane        = workspace.paneCache[itemId],
            workspaceId = Workspace.vesselWorkspaceId(itemId),
            groupId     = workspace.topologyGroupId,
            popup       = Neo.create(PopupWorkspace, {
                rootWorkspace: workspace, workspaceSet: workspace.workspaceSet,
                workspaceKey : workspaceId, topologyGroupId: groupId, windowId: null,
                dockModel    : workspace.createVesselWorkspaceDocument(itemId)
            }),
            reservation = TransactionManager.reserve({groupId, workspaceKey: workspaceId});
        let participation;

        try {
            // This arm observes semantic ownership; the headed witness owns pane projection.
            workspace.projectDockZoneDocument = popup.projectDockZoneDocument = async () => {};
            await workspace.workspaceSet.transfer({
                operation        : 'transferItem', itemId, sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
                targetWorkspaceId: workspaceId,
                target           : {operation: 'addTab', tabsNodeId: Workspace.vesselTabsNodeId(itemId)}
            }, {provenance: {origin: 'human'}});
            workspace.nativeWindows.recordOwner(workspace.id, reservation.workspaceKey, {
                itemId, ...reservation, windowId: 'window-alerts', windowName: 'tearout-alerts'
            });
            participation = await workspace.syncDockParticipation({recompose: true});

            expect(workspace.dockModel.items[itemId]).toBeUndefined();
            expect(workspace.workspaceSet.getDocument(workspaceId).items[itemId]).toEqual(initialDocument.items[itemId]);
            const source = participation.target.getNativeWindowDrag('window-alerts');

            expect(source).toMatchObject({
                draggedItem      : pane,
                embodyNativeHover: true,
                sourceWindowId   : 'window-alerts',
                widgetName       : itemId
            });
            expect(source.draggedItem).toBe(pane);
            expect(pane.dockItemId).toBe(itemId);
            expect(pane.dockSourceWorkspaceId).toBe(workspaceId);
            expect(pane.dockSourceOwnershipId, 'the payload carries the root\'s Group as its commit authority').toBe(groupId);
            expect(pane.dockGroupNodeId).toBeUndefined();
            expect(participation.target.getNativeWindowDrag('window-other')).toBeNull();

            await TransactionManager.undo({groupId});
            expect(workspace.dockModel.items[itemId]).toEqual(initialDocument.items[itemId]);
            expect(workspace.workspaceSet.getDocument(workspaceId).items[itemId]).toBeUndefined();
            expect(participation.target.getNativeWindowDrag('window-alerts')).toBeNull()
        } finally {
            popup.destroy();
            workspace.destroy()
        }
    });

    test('a native-titlebar park onto the MAIN window is satisfied without a platform effect — the hold is the gesture', async () => {
        // A drop INTO this main window lands when the dwell completes and retires the popup right after,
        // so there is nothing to park; the focus step could never be granted on this path anyway (no
        // user activation reaches a popup during an OS titlebar drag). The park answers `true` with no
        // focus and no move, so the coordinator proceeds to embodiment and the commit — and the receipt
        // says the park was not physical.
        const
            workspace           = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalManagerGet  = Neo.manager.Window.get,
            originalNativeFocus = Neo.Main.windowNativeFocus,
            originalNativeMove  = Neo.Main.windowNativeMoveTo,
            originalWindowFocus = Neo.Main.windowFocus,
            platformCalls       = [],
            ownerWindowId       = workspace.windowId,
            sourceWindowId      = 'window-alerts',
            sourceRect          = {height: 320, width: 480, x: 420, y: 240},
            targetRect          = {height: 700, width: 1000, x: 30, y: 50};

        try {
            workspace.nativeWindows.recordOwner(workspace.id, 'workstation-vessel:alerts', {itemId: 'alerts',windowId: sourceWindowId, windowName: 'tearout-alerts'});
            workspace.vesselConversionTargetWindowId = ownerWindowId;

            Neo.manager.Window.get = windowId => ({
                [sourceWindowId]: {
                    innerRect  : sourceRect,
                    nativeRoute: {capabilities: {position: true}, nativeHandleKey: 'handle-alerts', ownerWindowId, targetWindowId: sourceWindowId}
                },
                [ownerWindowId]: {innerRect: targetRect, nativeRoute: null}
            })[windowId] ?? null;
            Neo.Main.windowFocus        = async data => { platformCalls.push(['focus', data]); return false };
            Neo.Main.windowNativeFocus  = async data => { platformCalls.push(['nativeFocus', data]); return false };
            Neo.Main.windowNativeMoveTo = async data => { platformCalls.push(['move', data]); return false };

            await expect(workspace.parkTearOutVessel({
                itemId    : 'alerts',
                windowName: 'tearout-alerts'
            }), 'the park is satisfied without asking the platform').resolves.toBe(true);

            expect(platformCalls, 'no focus, no move — nothing was parked').toEqual([]);
            expect(workspace.lastVesselParkReceipt).toMatchObject({parked: true, physical: false});
            expect(workspace.lastVesselParkReceipt.authority.sourceHasHandle, 'the source route is still checked').toBe(true)
        } finally {
            Neo.manager.Window.get      = originalManagerGet;
            Neo.Main.windowFocus        = originalWindowFocus;
            Neo.Main.windowNativeFocus  = originalNativeFocus;
            Neo.Main.windowNativeMoveTo = originalNativeMove;
            workspace.destroy()
        }
    });

    test('native-titlebar parking onto a POPUP target uses the exact native route and compensates', async () => {
        // The physical park path: a popup target is focused through its owner-minted route, the source
        // moves behind it, the refocus decides the outcome. (A main-window target no longer parks
        // physically — the arm above — so this arm targets a popup, where the choreography still runs.)
        const
            workspace           = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalManagerGet  = Neo.manager.Window.get,
            originalNativeFocus = Neo.Main.windowNativeFocus,
            originalNativeMove  = Neo.Main.windowNativeMoveTo,
            originalWindowFocus = Neo.Main.windowFocus,
            focusResults        = [true, true, true, false],
            focusCalls          = [],
            nativeFocusCalls    = [],
            nativeMoveCalls     = [],
            ownerWindowId       = workspace.windowId,
            sourceWindowId      = 'window-alerts',
            targetWindowId      = 'window-target',
            sourceRect          = {height: 320, width: 480, x: 420, y: 240},
            targetRect          = {height: 700, width: 1000, x: 30, y: 50},
            routeFor            = (targetWindowId, capabilities) => ({
                capabilities,
                nativeHandleKey: `handle-${targetWindowId}`,
                ownerWindowId,
                targetWindowId
            });

        try {
            workspace.nativeWindows.recordOwner(workspace.id, 'workstation-vessel:alerts', {itemId: 'alerts',
                windowId  : sourceWindowId,
                windowName: 'tearout-alerts'
            });
            workspace.vesselConversionTargetWindowId = targetWindowId;

            Neo.manager.Window.get = windowId => ({
                [sourceWindowId]: {
                    innerRect  : sourceRect,
                    nativeRoute: routeFor(sourceWindowId, {position: true})
                },
                [targetWindowId]: {
                    innerRect  : targetRect,
                    nativeRoute: routeFor(targetWindowId, {focus: true})
                }
            })[windowId] ?? null;
            Neo.Main.windowFocus = async data => {
                focusCalls.push(data);
                return true
            };
            Neo.Main.windowNativeFocus = async data => {
                nativeFocusCalls.push(data);
                return focusResults.shift()
            };
            Neo.Main.windowNativeMoveTo = async data => {
                nativeMoveCalls.push(data);
                return true
            };

            await expect(workspace.parkTearOutVessel({
                itemId    : 'alerts',
                windowName: 'tearout-alerts'
            })).resolves.toBe(true);

            expect(nativeMoveCalls).toEqual([{
                nativeHandleKey: `handle-${sourceWindowId}`,
                targetWindowId : sourceWindowId,
                windowId       : ownerWindowId,
                windowName     : 'tearout-alerts',
                x              : targetRect.x,
                y              : targetRect.y
            }]);

            const targetFocus = {nativeHandleKey: `handle-${targetWindowId}`, targetWindowId, windowId: ownerWindowId};

            expect(nativeFocusCalls, 'focus then refocus, both through the target\'s owner-minted route').toEqual([targetFocus, targetFocus]);
            expect(focusCalls, 'the opener verb is for a main-window target only').toEqual([]);

            nativeMoveCalls.length = 0;

            // The second park sees its refocus refused: on a popup target the source may still cover
            // the target, so the move is compensated back to the source rect and the park is refused.
            await expect(workspace.parkTearOutVessel({
                itemId    : 'alerts',
                windowName: 'tearout-alerts'
            })).resolves.toBe(false);

            expect(workspace.lastVesselParkReceipt).toMatchObject({focused: true, moved: true, refocused: false, compensated: true, refusedAt: 'refocus'});
            expect(nativeMoveCalls.map(({x, y}) => ({x, y})), 'the park move, then the compensation').toEqual([
                {x: targetRect.x, y: targetRect.y},
                {x: sourceRect.x, y: sourceRect.y}
            ]);
            expect(nativeFocusCalls).toEqual([targetFocus, targetFocus, targetFocus, targetFocus]);
            expect(focusCalls).toEqual([])
        } finally {
            Neo.manager.Window.get      = originalManagerGet;
            Neo.Main.windowNativeFocus  = originalNativeFocus;
            Neo.Main.windowNativeMoveTo = originalNativeMove;
            Neo.Main.windowFocus        = originalWindowFocus;
            workspace.destroy()
        }
    });

    /**
     * The coordinator retries a refused park until the OS releases the popup; a stalled retry must
     * read live as a rising attempt count with the same `refusedAt`, and a park that finally lands
     * (or a main-window park, which is satisfied without a platform effect) resets the count.
     */
    test('a refused park counts its attempts per vessel, and the count resets after a park', async () => {
        const
            workspace           = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalManagerGet  = Neo.manager.Window.get,
            originalNativeFocus = Neo.Main.windowNativeFocus,
            originalNativeMove  = Neo.Main.windowNativeMoveTo,
            originalWindowFocus = Neo.Main.windowFocus,
            focusResults        = [false, true, true, true, true], // the OS still holds the source, then the user lets go
            nativeMoveCalls     = [],
            ownerWindowId       = workspace.windowId,
            sourceWindowId      = 'window-alerts',
            targetWindowId      = 'window-target',
            sourceRect          = {height: 320, width: 480, x: 420, y: 240},
            targetRect          = {height: 700, width: 1000, x: 30, y: 50},
            routeFor            = (targetWindowId, capabilities) => ({
                capabilities,
                nativeHandleKey: `handle-${targetWindowId}`,
                ownerWindowId,
                targetWindowId
            });

        try {
            workspace.nativeWindows.recordOwner(workspace.id, 'workstation-vessel:alerts', {itemId: 'alerts',windowId: sourceWindowId, windowName: 'tearout-alerts'});
            workspace.vesselConversionTargetWindowId = targetWindowId;

            Neo.manager.Window.get = windowId => ({
                [sourceWindowId]: {innerRect: sourceRect, nativeRoute: routeFor(sourceWindowId, {position: true})},
                [targetWindowId]: {innerRect: targetRect, nativeRoute: routeFor(targetWindowId, {focus: true})}
            })[windowId] ?? null;
            Neo.Main.windowFocus        = async () => true;
            Neo.Main.windowNativeFocus  = async () => focusResults.shift();
            Neo.Main.windowNativeMoveTo = async data => {
                nativeMoveCalls.push(data);
                return true
            };

            const park = () => workspace.parkTearOutVessel({itemId: 'alerts', windowName: 'tearout-alerts'});

            // Attempt 1: the OS still holds the source — the owner's focus of the target is refused,
            // the park is refused at the focus, and the receipt counts the attempt.
            await expect(park(), 'refused while the OS holds the window').resolves.toBe(false);
            expect(workspace.lastVesselParkReceipt).toMatchObject({focused: false, parkAttempts: 1, refusedAt: 'focus'});
            expect(nativeMoveCalls, 'nothing moved on a refused focus').toEqual([]);

            // Attempt 2: released — focus, move and refocus are granted; the park lands and the count
            // reads the retry that got it there.
            await expect(park(), 'parks on release').resolves.toBe(true);
            expect(workspace.lastVesselParkReceipt).toMatchObject({focused: true, moved: true, refocused: true, parked: true, parkAttempts: 2});

            // A later park starts a fresh count.
            await expect(park()).resolves.toBe(true);
            expect(workspace.lastVesselParkReceipt.parkAttempts, 'the count resets after a park').toBe(1);

            // A main-window park is satisfied without a platform effect and resets the count as well.
            workspace.tearOutParkAttempts.alerts = 3;
            workspace.vesselConversionTargetWindowId = ownerWindowId;
            Neo.manager.Window.get = windowId => ({
                [sourceWindowId]: {innerRect: sourceRect, nativeRoute: routeFor(sourceWindowId, {position: true})},
                [ownerWindowId] : {innerRect: targetRect, nativeRoute: null}
            })[windowId] ?? null;

            await expect(park()).resolves.toBe(true);
            expect(workspace.lastVesselParkReceipt).toMatchObject({parked: true, physical: false, parkAttempts: 4});
            expect(workspace.tearOutParkAttempts.alerts, 'a satisfied main-window park clears the count').toBeUndefined()
        } finally {
            Neo.manager.Window.get      = originalManagerGet;
            Neo.Main.windowNativeFocus  = originalNativeFocus;
            Neo.Main.windowNativeMoveTo = originalNativeMove;
            Neo.Main.windowFocus        = originalWindowFocus;
            workspace.destroy()
        }
    });

    test('control: a POPUP target still refuses the park when its owner-routed focus is refused', async () => {
        const
            workspace           = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalManagerGet  = Neo.manager.Window.get,
            originalNativeFocus = Neo.Main.windowNativeFocus,
            originalNativeMove  = Neo.Main.windowNativeMoveTo,
            originalWindowFocus = Neo.Main.windowFocus,
            nativeMoveCalls     = [],
            ownerWindowId       = workspace.windowId,
            sourceWindowId      = 'window-alerts',
            targetWindowId      = 'window-target',
            sourceRect          = {height: 320, width: 480, x: 420, y: 240},
            targetRect          = {height: 700, width: 1000, x: 30, y: 50},
            routeFor            = (targetWindowId, capabilities) => ({
                capabilities,
                nativeHandleKey: `handle-${targetWindowId}`,
                ownerWindowId,
                targetWindowId
            });

        try {
            workspace.nativeWindows.recordOwner(workspace.id, 'workstation-vessel:alerts', {itemId: 'alerts',windowId: sourceWindowId, windowName: 'tearout-alerts'});
            workspace.vesselConversionTargetWindowId = targetWindowId;

            Neo.manager.Window.get = windowId => ({
                [sourceWindowId]: {innerRect: sourceRect, nativeRoute: routeFor(sourceWindowId, {position: true})},
                [targetWindowId]: {innerRect: targetRect, nativeRoute: routeFor(targetWindowId, {focus: true})}
            })[windowId] ?? null;
            Neo.Main.windowFocus        = async () => true;
            Neo.Main.windowNativeFocus  = async () => false; // the owner's focus of a window it opened — refused here
            Neo.Main.windowNativeMoveTo = async data => {
                nativeMoveCalls.push(data);
                return true
            };

            await expect(workspace.parkTearOutVessel({
                itemId    : 'alerts',
                windowName: 'tearout-alerts'
            }), 'a popup target keeps the strict focus gate').resolves.toBe(false);

            expect(workspace.lastVesselParkReceipt).toMatchObject({focused: false, refusedAt: 'focus'});
            expect(nativeMoveCalls, 'nothing moved').toEqual([])
        } finally {
            Neo.manager.Window.get      = originalManagerGet;
            Neo.Main.windowNativeFocus  = originalNativeFocus;
            Neo.Main.windowNativeMoveTo = originalNativeMove;
            Neo.Main.windowFocus        = originalWindowFocus;
            workspace.destroy()
        }
    });

    test('the tour observes a fresh popup Group transfer without a root callback receipt', async () => {
        const {default: NativeGestureDriver}   = await import('../../../../../apps/workstation/tour/NativeGestureDriver.mjs');
        const workspace                        = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId, tabsNodeId} = stageCommittedVessel(workspace);
        const driver                           = Neo.create(NativeGestureDriver, {workspace});
        const descriptor                       = {operation: 'transferItem', itemId: 'activity',
            sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID, targetWorkspaceId: workspaceId,
            target           : {operation: 'addTab', tabsNodeId}};
        try {
            state.host.windowId = state.windowId;
            const commit = state.host.participation.resolveCommitTransfer();
            expect(await commit({descriptor, sourceWorkspaceId: descriptor.sourceWorkspaceId,
                targetWorkspaceId: workspaceId})).toBe(true);
            expect(state.document.items.activity).toEqual(initialDocument.items.activity);
            expect(workspace.dockModel.items.activity).toBeUndefined();
            expect(workspace.lastCrossWindowTransfer).toBeNull();
            const expected = {sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID, targetWorkspaceId: workspaceId};
            const receipt  = await driver.waitForCrossWindowTransfer(expected, {attempts: 0});
            expect(receipt).toMatchObject({
                applied: true, reconciled: true, descriptor,
                ...expected
            });
            expect(receipt.transactionId).toBeTruthy();
            workspace.lastCrossWindowTransfer = {...receipt, transactionId: 'stale', closeRequested: true};
            expect(await driver.waitForCrossWindowTransfer(expected, {attempts: 0})).not.toHaveProperty('closeRequested');
            workspace.lastCrossWindowTransfer = {...receipt, closeRequested: true};
            expect(await driver.waitForCrossWindowTransfer(expected, {attempts: 0})).toBe(workspace.lastCrossWindowTransfer);
            await expect(driver.waitForCrossWindowTransfer(expected, {
                attempts: 0, previousTransactionId: receipt.transactionId
            })).resolves.toBeNull();
            await expect(driver.waitForCrossWindowTransfer({...expected, targetWorkspaceId: 'unrelated'}, {
                attempts: 0
            })).resolves.toBeNull()
        } finally {
            driver.destroy();
            state.host.destroy();
            workspace.destroy()
        }
    });

    test('full Workspace transfer compensates refusal and settles both projections before native close', async () => {
        const workspace                        = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId, tabsNodeId} = stageCommittedVessel(workspace);
        const groupId                          = workspace.topologyGroupId, manager = TransactionManager, order = [];
        manager.setHistoryDepth({groupId, depth: 5});
        const participant = manager.getParticipant(groupId, workspaceId), adopt = participant.adopt;
        const initialMain = WorkspaceDocument.clone(workspace.dockModel), initialPopup = WorkspaceDocument.clone(state.document);
        manager.getParticipant(groupId, Workspace.MAIN_WORKSPACE_ID).project = async () => { order.push('main') };
        participant.project = async () => { order.push('popup') };
        workspace.retireReturnedVessel = async () => { order.push('close-refused'); return false };
        const descriptor = {operation: 'transferItem', itemId: 'activity',
            sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID, targetWorkspaceId: workspaceId,
            target           : {operation: 'addTab', tabsNodeId}};
        const request = {descriptor, sourceWorkspaceId: descriptor.sourceWorkspaceId, targetWorkspaceId: workspaceId};
        try {
            participant.adopt = () => { throw new Error('target refused') };
            expect(await workspace.commitCrossWindowTransfer(request)).toBe(false);
            expect(workspace.dockModel).toEqual(initialMain);
            expect(state.document).toEqual(initialPopup);
            expect(manager.get(groupId).history?.count ?? 0).toBe(0);
            expect(order).toEqual([]);
            participant.adopt = adopt;
            expect(await workspace.commitCrossWindowTransfer(request)).toBe(true);
            expect(state.document.items.activity).toEqual(initialDocument.items.activity);
            expect(workspace.dockModel.items.activity).toBeUndefined();
            const returning = {operation: 'transferNode', nodeId: WorkspaceDocument.resolveStackRoot(state.document),
                sourceWorkspaceId: workspaceId, targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
                target           : {targetNodeId: 'heavy-tabs', placement: {kind: 'tab-into'}}};
            order.length = 0;
            expect(await workspace.commitCrossWindowTransfer({descriptor: returning,
                sourceWorkspaceId: workspaceId, targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID})).toBe(true);
            expect(workspace.dockModel.items.activity).toEqual(initialDocument.items.activity);
            expect(Object.keys(state.document.items)).toHaveLength(0);
            expect(manager.get(groupId).history.count).toBe(2);
            expect(order.at(-1)).toBe('close-refused');
            expect(new Set(order.slice(0, -1))).toEqual(new Set(['main', 'popup']));
            expect(workspace.workspaceSet.has(workspaceId)).toBe(true)
        } finally {
            participant.adopt = adopt;
            state.host.destroy();
            workspace.destroy()
        }
    });

    // Chrome can present a pane a transfer just landed in a vessel incomplete while its DOM is complete,
    // so the vessel re-rasters exactly that pane on the first refresh that finds it seated in its window.
    // A drop onto a vessel commits through the engine's default seam, and that projection can settle
    // while the source window still renders the pane, as the film's compose does.
    test('a transfer into a vessel re-rasters the pane it landed, once the pane is seated there', async () => {
        const workspace                        = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId, tabsNodeId} = stageCommittedVessel(workspace);
        const groupId                          = workspace.topologyGroupId, order = [], cached = workspace.paneCache.activity,
              refresh = DockWorkspace.prototype.refreshDockWorkspace;
        TransactionManager.setHistoryDepth({groupId, depth: 5});
        TransactionManager.getParticipant(groupId, Workspace.MAIN_WORKSPACE_ID).project = async () => {};
        DockWorkspace.prototype.refreshDockWorkspace = async function(...args) {
            if (this !== state.host) return refresh.apply(this, args);
            order.push('refreshed')
        };
        const pane = workspace.paneCache.activity = {
            isDestroyed  : false,
            windowId     : 'source-window',
            addCls       : cls => order.push(`add ${cls}`),
            promiseUpdate: async () => { order.push('rendered') },
            removeCls    : cls => order.push(`remove ${cls}`)
        };
        try {
            await workspace.workspaceSet.transfer({operation: 'transferItem', itemId: 'activity',
                sourceWorkspaceId: Workspace.MAIN_WORKSPACE_ID, targetWorkspaceId: workspaceId,
                target           : {operation: 'addTab', tabsNodeId}}, {provenance: {origin: 'human'}});
            await state.host.refreshPromise;
            expect(order, 'the source window still renders the pane').toEqual(['refreshed']);
            pane.windowId = state.host.windowId;
            await state.host.refreshDockWorkspace();
            await expect.poll(() => order.at(-1)).toBe('remove workstation-pane-repaint');
            expect(order, 'only the landed pane, not the vessel\'s residents').toEqual(['refreshed', 'refreshed',
                'add workstation-pane-repaint', 'rendered', 'remove workstation-pane-repaint']);
            await state.host.refreshDockWorkspace();
            expect(order.at(-1), 'once per landing').toBe('refreshed')
        } finally {
            DockWorkspace.prototype.refreshDockWorkspace = refresh;
            workspace.paneCache.activity = cached;
            state.host.destroy();
            workspace.destroy()
        }
    });

    // A failed render rejects the repaint's promise just as a destruction does, but the pane survives it.
    // So does a window that leaves while the frame is pending, which is no failure to report. Its rejections
    // come from the real worker: `removePort` rejects the frame in flight, and `isDeparture` classifies a
    // dead-port answer for a window it saw leave.
    test('a landed pane leaves its repaint layer after a render or a failed render, never after its destruction', async () => {
        const workspace             = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state}               = stageCommittedVessel(workspace);
        const errors                = [], report = console.error, {isDeparture} = Neo.currentWorker;
        const {default: WorkerBase} = await import('../../../../../src/worker/Base.mjs');
        const worker                = {departedWindowIds: new Set(), isWindowDeparted: WorkerBase.prototype.isWindowDeparted, ports: [], promises: {}};
        const stubPane              = render => {
            const pane = {isDestroyed: false, order: []};
            return Object.assign(pane, {
                addCls       : cls => pane.order.push(`add ${cls}`),
                promiseUpdate: () => { pane.order.push('render'); return render(pane) },
                removeCls    : cls => pane.order.push(`remove ${cls}`)
            })
        };
        // the frame waits on the vessel window's port, which the worker retires before it answers
        const inFlight = () => new Promise((resolve, reject) => {
            const port = {id: 'neo-port-vessel', port: {close() {}, onmessage: null}, windowId: 'vessel-window'};
            worker.ports.push(port);
            worker.promises.repaint = {portEntry: port, reject, resolve};
            WorkerBase.prototype.removePort.call(worker, port)
        });
        console.error = message => errors.push(message);
        Neo.currentWorker.isDeparture = (reason, windowId) => WorkerBase.prototype.isDeparture.call(worker, reason, windowId);
        try {
            const rendered  = stubPane(async () => {}),
                  failed    = stubPane(async () => { throw new Error('the flight failed') }),
                  departed  = stubPane(inFlight),
                  deadPort  = stubPane(async () => { throw {code: 'NEO_DEAD_PORT', windowId: 'vessel-window'} }),
                  neverSeen = stubPane(async () => { throw {code: 'NEO_DEAD_PORT', windowId: 'never-connected'} }),
                  // the frame rode an ancestor's flight, and the leaving window's tree destroyed that ancestor
                  carrier   = stubPane(async () => { throw Neo.isDestroyed }),
                  destroyed = stubPane(async pane => { pane.isDestroyed = true; throw new Error('destroyed') });
            for (const pane of [rendered, failed, departed, deadPort, neverSeen, carrier, destroyed]) {
                await state.host.repaintLandedPane(pane)
            }
            const layered = ['add workstation-pane-repaint', 'render', 'remove workstation-pane-repaint'];
            expect(rendered.order).toEqual(layered);
            expect(failed.order, 'a live pane takes the layer off after a failed render').toEqual(layered);
            expect(departed.order, 'a pane whose window left mid-frame takes the layer off as well').toEqual(layered);
            expect(deadPort.order).toEqual(layered);
            expect(neverSeen.order).toEqual(layered);
            expect(carrier.order, 'a live pane whose frame\'s carrier was destroyed takes the layer off').toEqual(layered);
            expect(destroyed.order, 'a destroyed pane is not touched again').toEqual(['add workstation-pane-repaint', 'render']);
            expect(errors, 'a failed render and a dead port the worker never saw leave are reported; departures are not')
                .toEqual(Array(2).fill('PopupWorkspace: the landed pane\'s repaint render failed'))
        } finally {
            Neo.currentWorker.isDeparture = isDeparture;
            console.error = report;
            state.host.destroy();
            workspace.destroy()
        }
    });

    // The registry keeps an item's vessel ownership through a release this host retains, so the
    // emptied vessel's records would otherwise outlive the return and receive the item's next
    // tear-out as a late binding of the old adoption — a vessel that opens owned, unstaged, empty.
    test('a whole-stack return home retires the returned items\' vessel ownership with the vessel', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace);
        const groupId              = workspace.topologyGroupId, manager = TransactionManager;
        manager.setHistoryDepth({groupId, depth: 5});
        manager.getParticipant(groupId, Workspace.MAIN_WORKSPACE_ID).project = async () => {};
        manager.getParticipant(groupId, workspaceId).project                 = async () => {};
        workspace.retireReturnedVessel = async () => true;
        try {
            workspace.nativeWindows.recordOwner(workspace.id, workspaceId, {
                itemId: 'alerts', windowId: state.windowId, windowName: 'tearout-alerts', workspaceKey: workspaceId
            });
            expect(await workspace.commitCrossWindowTransfer({
                descriptor: {operation: 'transferNode', nodeId: WorkspaceDocument.resolveStackRoot(state.document),
                    sourceWorkspaceId: workspaceId, targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
                    target           : {targetNodeId: 'heavy-tabs', placement: {kind: 'tab-into'}}},
                sourceWorkspaceId: workspaceId, targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID
            })).toBe(true);
            expect(Object.keys(state.document.items)).toHaveLength(0);
            expect(workspace.dockModel.items.alerts).toEqual(initialDocument.items.alerts);
            expect(workspace.nativeWindows.getOwner(workspace.id, workspaceId), 'main owns the returned items, so the vessel owns nothing').toBeNull();
            expect(workspace.workspaceSet.has(workspaceId), 'the emptied vessel stays registered for a warm reload').toBe(true)
        } finally {
            state.host.destroy();
            workspace.destroy()
        }
    });

    // A pane staged into the bare popout viewport sits at its own height with no chrome: the vbox
    // imposes width alone, and the vessel's document holds no item before the terminal. The host
    // gives the stage a provisional tab chrome instead, retired once the pane has left it.
    test('a vessel\'s stage target is a provisional tab chrome that fills its window and carries the pane\'s header', async () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const viewport  = Neo.create(Container, {appName: workspace.appName, layout: {ntype: 'vbox', align: 'stretch'}, windowId: 'vessel-window'});
        Neo.apps['vessel-window'] = {mainView: viewport, name: workspace.appName};
        try {
            const target = workspace.resolveVesselStageTarget('vessel-window');
            expect(target?.parent, 'the chrome sits in the vessel\'s viewport').toBe(viewport);
            expect(target.flex, 'the chrome fills the window').toBe(1);
            expect(target.ntype).toBe('tab-container');
            expect(target.ui, 'the chrome is the projection\'s compact inline variant').toBe('inline');
            expect(target.cls, 'the chrome carries the projection\'s dock-tabs class').toContain('neo-dashboard-dock-tabs');
            expect(workspace.resolveVesselStageTarget('vessel-window'), 'one chrome per window').toBe(target);

            expect(await workspace.tearOutEmbodiment.stage({itemId: 'alerts', windowId: 'vessel-window'})).toBe(true);
            const pane = workspace.paneCache.alerts;
            expect(target.getCardContainer().items[0]?.id, 'the pane lives in the chrome\'s body').toBe(pane.id);
            expect(target.getTabButtons()[0]?.text, 'the pane\'s header becomes the tab').toBe(pane.header.text);

            // the chrome outlives a stage that still holds the pane, and retires once the pane has left
            expect(workspace.retireProvisionalVesselChrome('vessel-window')).toBe(false);
            expect(Boolean(target.isDestroyed)).toBe(false);
            expect(workspace.tearOutEmbodiment.restore({itemId: 'alerts', windowId: 'vessel-window'})).toBe(true);
            expect(workspace.retireProvisionalVesselChrome('vessel-window')).toBe(true);
            expect(target.isDestroyed).toBe(true);
            expect(viewport.items).toHaveLength(0);
            expect(workspace.resolveVesselStageTarget('missing-window')).toBeNull()
        } finally {
            delete Neo.apps['vessel-window'];
            viewport.isDestroyed || viewport.destroy();
            workspace.destroy()
        }
    });

    // Replacing a chrome that lost its viewport runs through the same guard as every other retirement:
    // the pane it still holds is handed over detached, never destroyed with the container.
    test('a chrome that lost its viewport is replaced through the retire guard, and the pane it held survives', async () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const viewport  = Neo.create(Container, {appName: workspace.appName, layout: {ntype: 'vbox', align: 'stretch'}, windowId: 'vessel-window'});
        const other     = Neo.create(Container, {appName: workspace.appName, windowId: 'vessel-window'});
        Neo.apps['vessel-window'] = {mainView: viewport, name: workspace.appName};
        try {
            const first = workspace.resolveVesselStageTarget('vessel-window');
            expect(await workspace.tearOutEmbodiment.stage({itemId: 'alerts', windowId: 'vessel-window'})).toBe(true);
            const paneId = workspace.paneCache.alerts.id;

            // another container adopts the chrome while it still holds the pane; the next resolve replaces it
            other.add(first);
            expect(first.parent).toBe(other);
            const second = workspace.resolveVesselStageTarget('vessel-window');

            expect(second).not.toBe(first);
            expect(second.parent).toBe(viewport);
            expect(Boolean(first.isDestroyed), 'the old chrome retired').toBe(true);
            expect(Neo.getComponent(paneId), 'the pane it held survived, detached').toBeTruthy();
            expect(workspace.tearOutEmbodiment.isStaged('alerts'), 'the stage record still owns the pane').toBe(true);
            expect(workspace.tearOutEmbodiment.restore({itemId: 'alerts', windowId: 'vessel-window'}), 'the zero-mutation restore still finds its pane').toBe(true)
        } finally {
            delete Neo.apps['vessel-window'];
            other.isDestroyed || other.destroy();
            viewport.isDestroyed || viewport.destroy();
            workspace.destroy()
        }
    });

    test('mounting the committed projection retires the window\'s provisional chrome', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace);
        const viewport             = Neo.create(Container, {appName: workspace.appName, layout: {ntype: 'vbox', align: 'stretch'}, windowId: state.windowId});
        Neo.apps[state.windowId]   = {mainView: viewport, name: workspace.appName};
        try {
            const chrome = workspace.resolveVesselStageTarget(state.windowId);
            expect(chrome.parent).toBe(viewport);
            state.renderTarget = viewport;
            expect(await workspace.mountVesselWorkspace(workspaceId)).toBe(true);
            expect(state.host.parent, 'the projection owns the viewport').toBe(viewport);
            expect(chrome.isDestroyed, 'the provisional chrome is gone').toBe(true);
            expect(viewport.items).toEqual([state.host])
        } finally {
            delete Neo.apps[state.windowId];
            state.host.destroy();
            viewport.isDestroyed || viewport.destroy();
            workspace.destroy()
        }
    });

    test('a committed popup adopts its staged pane before retiring provisional chrome', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace);
        const viewport             = Neo.create(Container, {appName: workspace.appName,
            layout: {ntype: 'vbox', align: 'stretch'}, windowId: state.windowId});
        Neo.apps[state.windowId] = {mainView: viewport, name: workspace.appName};
        try {
            const chrome = workspace.resolveVesselStageTarget(state.windowId);
            expect(await workspace.tearOutEmbodiment.stage({itemId: 'alerts', windowId: state.windowId})).toBe(true);
            const pane   = workspace.paneCache.alerts,
                  body   = chrome.getCardContainer(),
                  remove = body.remove.bind(body), moves = [];
            body.remove = (...args) => {
                moves.push(args);
                return remove(...args)
            };
            pane.mounted = true;
            state.renderTarget = viewport;
            const add = viewport.add.bind(viewport);
            viewport.add = item => {
                if (item === state.host) {
                    expect(viewport.cls, 'the staged chrome overlays the full-width host').toContain('workstation-vessel-handover');
                    expect(pane.parent, 'the pane stays in its source until the host can adopt it')
                        .toBe(chrome.getCardContainer())
                }
                return add(item)
            };

            const projection = state.host.projectDockZoneDocument(state.document);
            expect(await workspace.mountVesselWorkspace(workspaceId)).toBe(true);
            await projection;

            expect(chrome.isDestroyed).toBe(true);
            expect(moves, 'the reconciler removes the source with mounted state preserved')
                .toContainEqual([pane, false, true, true]);
            expect(pane.mounted, 'the same mounted pane survives its atomic parent move').toBe(true);
            expect(pane.parent.getParents(), 'the committed card body owns the staged pane')
                .toContain(state.host);
            expect(viewport.cls).not.toContain('workstation-vessel-handover');
            expect(viewport.items).toEqual([state.host])
        } finally {
            delete Neo.apps[state.windowId];
            state.host.isDestroyed || state.host.destroy();
            viewport.isDestroyed || viewport.destroy();
            workspace.destroy()
        }
    });

    test('a rejected popup projection releases its staged pane and removes the handover overlay', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace);
        const viewport             = Neo.create(Container, {appName: workspace.appName,
            layout: {ntype: 'vbox', align: 'stretch'}, windowId: state.windowId});
        const projection = Promise.withResolvers();
        Neo.apps[state.windowId] = {mainView: viewport, name: workspace.appName};
        state.renderTarget = viewport;
        state.host.refreshPromise = projection.promise;
        const chrome = workspace.resolveVesselStageTarget(state.windowId);
        let mounting;
        try {
            expect(await workspace.tearOutEmbodiment.stage({itemId: 'alerts', windowId: state.windowId})).toBe(true);
            const pane = workspace.paneCache.alerts;
            mounting = workspace.mountVesselWorkspace(workspaceId);
            const rejection = expect(mounting).rejects.toThrow('projection refused');
            await expect.poll(() => viewport.items.includes(state.host)).toBe(true);
            projection.reject(new Error('projection refused'));
            await rejection;

            expect(chrome.isDestroyed).toBe(true);
            expect(Neo.getComponent(pane.id), 'the staged pane survives compensation').toBe(pane);
            expect(viewport.cls).not.toContain('workstation-vessel-handover')
        } finally {
            projection.resolve();
            await mounting?.catch(() => {});
            delete Neo.apps[state.windowId];
            state.host.isDestroyed || state.host.destroy();
            viewport.isDestroyed || viewport.destroy();
            workspace.destroy()
        }
    });

    test('a return whose vessel refuses to close keeps the vessel ownership it still needs', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace);
        const groupId              = workspace.topologyGroupId, manager = TransactionManager;
        manager.setHistoryDepth({groupId, depth: 5});
        manager.getParticipant(groupId, Workspace.MAIN_WORKSPACE_ID).project = async () => {};
        manager.getParticipant(groupId, workspaceId).project                 = async () => {};
        workspace.retireReturnedVessel = async () => false;
        try {
            workspace.nativeWindows.recordOwner(workspace.id, workspaceId, {
                itemId: 'alerts', windowId: state.windowId, windowName: 'tearout-alerts', workspaceKey: workspaceId
            });
            expect(await workspace.commitCrossWindowTransfer({
                descriptor: {operation: 'transferNode', nodeId: WorkspaceDocument.resolveStackRoot(state.document),
                    sourceWorkspaceId: workspaceId, targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
                    target           : {targetNodeId: 'heavy-tabs', placement: {kind: 'tab-into'}}},
                sourceWorkspaceId: workspaceId, targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID
            })).toBe(true);
            expect(workspace.nativeWindows.getOwner(workspace.id, workspaceId)).toMatchObject({windowName: 'tearout-alerts'})
        } finally {
            state.host.destroy();
            workspace.destroy()
        }
    });

    test('Group membership alone determines whether a popup document can be resolved', () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace);
        try {
            expect(workspace.getWorkspaceDocument(workspaceId)).toEqual(state.document);
            expect(workspace.workspaceSet.unregister(workspaceId)).toBe(true);
            expect(workspace.getWorkspaceDocument(workspaceId)).toBeNull();
            expect(workspace).not.toHaveProperty('vesselWorkspaces')
        } finally {
            state.host.destroy();
            workspace.destroy()
        }
    });

    test('explicit root destruction retires its registered popup owner', () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace);
        const groupId              = workspace.topologyGroupId,
              adapter              = workspace.workspaceSet;
        expect(Neo.get(adapter.id)).toBe(adapter);
        workspace.destroy();
        expect(state.host.isDestroyed).toBe(true);
        expect(adapter.isDestroyed).toBe(true);
        expect(Neo.get(adapter.id)).toBeFalsy();
        expect(TransactionManager.getParticipant(groupId, workspaceId)).toBeNull()
    });

    test('destroying a popup does not destroy the root adapter it borrows', () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId}),
              {state}   = stageCommittedVessel(workspace),
              adapter   = workspace.workspaceSet;
        try {
            expect(state.host.workspaceSet).toBe(adapter);
            state.host.destroy();
            expect(Neo.get(adapter.id)).toBe(adapter);
            expect(adapter.has(Workspace.MAIN_WORKSPACE_ID)).toBe(true)
        } finally {
            workspace.destroy()
        }
    });

    test('Group retirement disposes popup owners before the root is released', () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state}   = stageCommittedVessel(workspace);
        TransactionManager.retireGroup(workspace.topologyGroupId);
        expect(() => workspace.destroy()).not.toThrow();
        expect(state.host.isDestroyed).toBe(true);
        expect(workspace.isDestroyed).toBe(true)
    });

    test('a vessel popup docks at its transferable stack root, never at the window shell', () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state}   = stageCommittedVessel(workspace), popup = state.host;

        try {
            const stackRoot = WorkspaceDocument.resolveStackRoot(state.document),
                  // The projected container for the stack root, as a double: an unrendered popup
                  // projects nothing, and the absent case below is asserted separately.
                  content   = {id: 'stack-content'};

            popup.getDockHost = () => ({down: ({dockNodeId}) => dockNodeId === stackRoot ? content : null});

            const dockable = popup.resolveDockableRoot();

            // A full popup presents a vessel SHELL, so its dockable boundary is the content inside.
            // Wrapping the shell would keep docking and silently stop the stack being transferable:
            // `resolveStackRoot` requires the root to BE an edge-zone, and `window.Participation`
            // admits a whole stack only when that resolution matches the transferred `groupNodeId`.
            expect(stackRoot).toBeTruthy();
            expect(state.document.nodes[state.document.root].type).toBe('edge-zone');
            expect(dockable.nodeId, 'the boundary is the stack root').toBe(stackRoot);
            expect(dockable.nodeId, 'never the shell').not.toBe(state.document.root);
            expect(dockable.component, 'measured on the CONTENT container, not the shell').toBe(content);

            // The absent-component control, and it is the one that matters: with nothing projected
            // for the stack root there is no rect that represents it, so the boundary must be
            // REFUSED rather than substituted with the shell's. Naming the stack while measuring
            // the shell is the exact mismatch this whole change exists to remove — reintroducing
            // it in the fallback would have shipped the defect inside its own fix.
            popup.getDockHost = () => ({down: () => null});

            expect(popup.resolveDockableRoot(), 'no projected container ⇒ no dockable boundary').toBe(null);

            popup.getDockHost = () => ({down: ({dockNodeId}) => dockNodeId === stackRoot ? content : null});

            // And the transfer contract survives the drop itself: a root-edge placement against
            // that boundary is the descriptor `previewToOperation` emits, so committing one must
            // leave the shell standing and the stack still resolvable — otherwise docking would
            // quietly cost the popup its whole-stack admission.
            const docked = Operations.splitNode(state.document, {
                edge : 'bottom', itemId: 'security', orientation: 'vertical',
                sizes: [0.5, 0.5], targetNodeId: dockable.nodeId
            });

            expect(docked.errors).toEqual([]);
            expect(docked.document.root, 'the shell is still the root').toBe(state.document.root);
            expect(WorkspaceDocument.resolveStackRoot(docked.document), 'the stack still resolves')
                .toBe(docked.document.nodes[state.document.root].zones.center.nodeId);

            // A popup whose document is NOT shell-shaped still docks — at its own root, through the
            // inherited arrangement boundary — instead of refusing every root chip.
            popup.dockModel = {
                schema: 'neo.dock.zone.v1', root: 'plain-tabs',
                items : {solo: {reference: 'solo', title: 'Solo'}},
                nodes : {'plain-tabs': {type: 'tabs', items: ['solo'], activeItemId: 'solo'}}
            };

            // Restored so the inherited path measures the popup itself, as it does in production.
            delete popup.getDockHost;

            expect(WorkspaceDocument.resolveStackRoot(popup.dockModel), 'no shell to resolve').toBe(null);
            expect(popup.resolveDockableRoot()).toEqual({component: popup, nodeId: 'plain-tabs'})
        } finally {
            workspace.destroy()
        }
    });

    test('popup native seams supply root context and detach presentation while retaining the document', () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId}),
              {state, workspaceId} = stageCommittedVessel(workspace), document = state.document,
              participant          = workspace.workspaceSet.getParticipant(workspaceId), native = participant.nativeWindow,
              reservation          = {groupId: workspace.topologyGroupId, workspaceKey: workspaceId, generationToken: 'lineage'};
        try {
            workspace.lastCrossWindowTransfer = {sourceWorkspaceId: workspaceId, topologyExited: false};
            expect(native.policy()).toBe('return');
            expect(native.returnTarget()).toBe('main');
            expect(native.ownerWindowId()).toBe(workspace.windowId);
            workspace.tearOutHandlers.recordPlacement('alerts', {tabsNodeId: 'heavy-tabs', index: 2});
            expect(native.placements()).toEqual(workspace.tearOutHandlers.placements);
            expect(native.placements().alerts).toMatchObject({tabsNodeId: 'heavy-tabs', index: 2});
            expect(native.openConfig(reservation)).toMatchObject({topologyIdentity: reservation,
                windowId: workspace.windowId, windowFeatures: 'width=700,height=600'});
            native.detach({windowId: state.windowId});
            expect(state).toMatchObject({disconnected: true, windowId: null, app: null, renderTarget: null});
            expect(state.host.windowId).toBeNull();
            expect(state.document).toBe(document);
            expect(workspace.workspaceSet.getParticipant(workspaceId)).toBe(participant);
            expect(workspace.lastCrossWindowTransfer.topologyExited).toBe(true)
        } finally { workspace.destroy() }
    });

    test('popup return receipts preserve generic cleanup and record the Workstation outcome', () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId}),
              {state, workspaceId} = stageCommittedVessel(workspace), released = [], cleared = [],
              releasePane          = workspace.tearOutHandlers.releasePane, recordOwner = workspace.nativeWindows.recordOwner,
              failure              = {returned: false, workspaceId, itemIds: ['alerts'], errors: ['return refused']},
              success              = {returned: true, workspaceId, itemIds: ['alerts', 'security'], transactionId: 'shared-return'};
        workspace.tearOutHandlers.releasePane = itemId => released.push(itemId);
        workspace.nativeWindows.recordOwner = (...args) => cleared.push(args);
        try {
            workspace.lastCrossWindowTransfer = {sourceWorkspaceId: workspaceId, topologyExited: false};
            state.host.onDockWorkspaceReturn(failure);
            expect(workspace.lastVesselRestoreReceipt).toBe(failure);
            expect(workspace.lastCrossWindowTransfer.topologyExited).toBe(false);
            expect(released).toEqual([]);
            state.host.onDockWorkspaceReturn(success);
            expect(workspace.lastVesselRestoreReceipt).toBe(success);
            expect(workspace.lastCrossWindowTransfer.topologyExited).toBe(true);
            expect(released).toEqual(['alerts', 'security']);
            expect(cleared, 'the returned vessel\'s own record').toEqual([[workspace.id, workspaceId, null]])
        } finally {
            workspace.tearOutHandlers.releasePane = releasePane;
            workspace.nativeWindows.recordOwner = recordOwner;
            workspace.destroy()
        }
    });

    test('window release retains the full Workspace document for warm rebind', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace), owner = state.host;
        const mainBefore           = WorkspaceDocument.clone(workspace.dockModel), popupBefore = WorkspaceDocument.clone(state.document);
        try {
            await releaseVessel(workspace, 'window-alerts');
            expect(workspace.dockModel).toEqual(mainBefore);
            expect(state.document).toEqual(popupBefore);
            expect(workspace.getPopupState(workspaceId).host).toBe(owner);
            expect(Neo.getComponent(owner.id)).toBe(owner);
            expect(owner.isDestroyed).not.toBe(true);
            expect(workspace.workspaceSet.has(workspaceId)).toBe(true);
            expect(state).toMatchObject({disconnected: true, windowId: null, app: null})
        } finally {
            owner.destroy();
            workspace.destroy()
        }
    });

    test('reconnect lease expiry cannot discard the headless owner or its retained cursor', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace), groupId = workspace.topologyGroupId;
        TransactionManager.setHistoryDepth({groupId, depth: 5});
        try {
            await workspace.workspaceSet.commit(workspaceId, [{operation: 'setItemLocked', itemId: 'alerts', locked: true}]);
            const history = TransactionManager.get(groupId).history, row = history.current, owner = state.host;
            await releaseVessel(workspace, 'window-alerts');
            await workspace.nativeWindows.onLeaseExpired({groupId, workspaceKey: workspaceId});
            expect(workspace.workspaceSet.has(workspaceId)).toBe(true);
            expect(state.host).toBe(owner);
            expect(Neo.getComponent(owner.id)).toBe(owner);
            expect(owner.isDestroyed).not.toBe(true);
            expect(history.current).toBe(row);
            expect(history.cursor).toBe(0);
            await TransactionManager.undo({groupId});
            expect(state.document.items.alerts.locked).not.toBe(true)
        } finally {
            state.host.destroy();
            workspace.destroy()
        }
    });

    test('close acknowledgement and unbind retain the semantic owner for history', async () => {
        const
            workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            {state, workspaceId} = stageCommittedVessel(workspace),
            originalClose        = workspace.closeTearOutVessel,
            originalTearOut      = workspace.tearOutHandlers;
        let closedVessel;

        try {
            const
                descriptor = {
                    operation        : 'transferNode',
                    nodeId           : WorkspaceDocument.resolveStackRoot(state.document),
                    sourceWorkspaceId: workspaceId,
                    targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
                    target           : {
                        targetNodeId: 'heavy-tabs',
                        placement   : {kind: 'tab-into'}
                    }
                },
                returned = Operations.transferNode(state.document, workspace.dockModel, descriptor);

            expect(returned.errors).toEqual([]);
            expect(workspace.workspaceSet.adoptTransfer({
                sourceDocument   : returned.sourceDocument,
                sourceWorkspaceId: workspaceId,
                targetDocument   : returned.targetDocument,
                targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID
            })).toBe(true);

            workspace.tearOutHandlers.recordPlacement('alerts', {index: 0, tabsNodeId: 'heavy-tabs'});
            workspace.nativeWindows.recordOwner(workspace.id, 'workstation-vessel:alerts', {itemId: 'alerts',
                generationToken: 'lineage-3',
                windowId       : 'window-alerts',
                windowName     : 'tearout-alerts'
            });
            workspace.lastCrossWindowTransfer = {
                applied          : true,
                closeRequested   : false,
                sourceWorkspaceId: workspaceId,
                targetWorkspaceId: Workspace.MAIN_WORKSPACE_ID,
                topologyExited   : false
            };
            workspace.nativeWindows.sources.get(workspace.id).effects.close = async vessel => {
                closedVessel = vessel;
                return true
            };

            await expect(workspace.retireReturnedVessel(workspaceId)).resolves.toBe(true);

            expect(closedVessel).toMatchObject({
                itemId    : 'alerts',
                windowId  : 'window-alerts',
                windowName: 'tearout-alerts'
            });
            expect(state.closeRequested).toBe(true);
            expect(workspace.getPopupState(workspaceId)).toBe(state);
            expect(workspace.workspaceSet.has(workspaceId)).toBe(true);
            expect(workspace.lastCrossWindowTransfer).toMatchObject({
                closeRequested: true,
                topologyExited: false
            });

            // Only the RETIREMENT is stubbed out — the arm is about recovery, not about the vessel
            // machinery. The pane-handoff half delegates to the real bundle, which is where
            // placement consumption happens: a bare stub would leave the record uneaten and the
            // assertions below would be reading a return that never ran.
            workspace.tearOutHandlers = {
                forgetPlacement       : itemId => originalTearOut.forgetPlacement(itemId),
                // a popup re-projecting on its new window projects the root's drag contract
                getProjectionCallbacks: () => originalTearOut.getProjectionCallbacks(),
                onVesselRetired() {},
                peekPlacement  : itemId => originalTearOut.peekPlacement(itemId),
                reintegrateItem: (itemId, pane) => originalTearOut.reintegrateItem(itemId, pane),
                releasePane    : itemId => originalTearOut.releasePane(itemId)
            };
            await releaseVessel(workspace, 'window-alerts');

            expect(workspace.getPopupState(workspaceId)).toBe(state);
            expect(workspace.workspaceSet.has(workspaceId)).toBe(true);
            expect(state.disconnected).toBe(true);
            expect(workspace.lastCrossWindowTransfer.topologyExited).toBe(true)
        } finally {
            workspace.nativeWindows.sources.get(workspace.id).effects.close = originalClose.bind(workspace);
            workspace.tearOutHandlers = originalTearOut;
            state.host.destroy();
            workspace.destroy()
        }
    });

    test('mounting a popup reuses the Group document owner rather than creating a second host', async () => {
        const workspace            = Neo.create(Workspace, {windowId: Neo.config.windowId});
        const {state, workspaceId} = stageCommittedVessel(workspace), owner = state.host;
        const document             = owner.dockModel, calls = [];
        const target               = {isDestroyed: false, add: host => calls.push(host)};
        owner.promiseUpdate = async () => calls.push('paint');
        state.renderTarget = target;
        try {
            expect(await workspace.mountVesselWorkspace(workspaceId)).toBe(true);
            expect(calls).toEqual([owner, 'paint']);
            expect(workspace.getPopupState(workspaceId).host).toBe(owner);
            expect(owner.dockModel).toBe(document)
        } finally {
            owner.destroy();
            workspace.destroy()
        }
    });

    test('cross-window hit-testing follows live manager.Window dimensions', async () => {
        const
            workspace   = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            workspaceId = Workspace.vesselWorkspaceId('alerts');

        try {
            await workspace.participationPromise;
            workspace.nativeWindows.recordOwner(workspace.id, 'workstation-vessel:alerts', {itemId: 'alerts',windowId: 'window-alerts'});
            const state = registerPopupState(workspace, workspaceId, {
                document: {
                    schema: WorkspaceDocument.SCHEMA, root: 'target-tabs',
                    items : {alerts: initialDocument.items.alerts},
                    nodes : {'target-tabs': {type: 'tabs', items: ['alerts'], activeItemId: 'alerts'}}
                },
                itemId  : 'alerts',
                windowId: 'window-alerts'
            });
            state.host.windowId = state.windowId;

            const
                WindowManager = Neo.manager.Window,
                originalGet   = WindowManager.get;
            let innerRect = {width: 320, height: 240};

            try {
                WindowManager.get = () => ({innerRect});

                expect(state.host.participation.target.hitTest(300, 200)).toBe(true);

                innerRect = {width: 240, height: 160};

                expect(state.host.participation.target.hitTest(300, 200)).toBe(false)
            } finally {
                WindowManager.get = originalGet
            }
        } finally {
            workspace.destroy()
        }
    });

    test('physical vessel death clears both the tear-out and the native park owners', async () => {
        const
            workspace       = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalTearOut = workspace.tearOutHandlers,
            originalRetired = workspace.tearOutHandlers.onVesselRetired,
            originalPark    = workspace.nativeVesselParkHandlers,
            originalProxy   = workspace.vesselProxyEmbodiment,
            calls           = [];

        try {
            workspace.nativeWindows.sources.get(workspace.id).connections.set('workstation-vessel:alerts', {itemId: 'alerts', workspaceKey: 'workstation-vessel:alerts',
                generationToken: 'lineage-3',
                windowId       : 'tear-child',
                windowName     : 'tearout-alerts'
            });
            originalTearOut.onVesselRetired = data => calls.push(['tear-out', data]);
            workspace.nativeVesselParkHandlers = {
                onVesselRetired: data => calls.push(['park', data])
            };
            workspace.vesselProxyEmbodiment = {
                restoreByWindow: windowId => {
                    calls.push(['proxy', windowId]);
                    return true
                }
            };

            await releaseVessel(workspace, 'tear-child');

            expect(workspace.nativeWindows.getConnection(workspace.id, 'workstation-vessel:alerts')).toBeNull();
            expect(calls).toEqual([
                ['proxy', 'tear-child'],
                ['tear-out', {
                    generationToken: 'lineage-3',
                    itemId         : 'alerts',
                    windowId       : 'tear-child',
                    windowName     : 'tearout-alerts',
                    workspaceKey   : 'workstation-vessel:alerts'
                }],
                ['park', {itemId: 'alerts', retirement: true}]
            ])
        } finally {
            originalTearOut.onVesselRetired    = originalRetired;
            workspace.tearOutHandlers          = originalTearOut;
            workspace.nativeVesselParkHandlers = originalPark;
            workspace.vesselProxyEmbodiment    = originalProxy;
            workspace.destroy()
        }
    });

    test('a torn-out vessel opens at the dragged pane\'s outer size, pinned when the host says so, the fallback without a pane', async () => {
        const
            workspace          = Neo.create(Workspace, {theme: 'neo-theme-neo-light', windowId: Neo.config.windowId}),
            originalGetByPath  = Neo.Main.getByPath,
            originalWindowData = Neo.Main.getWindowData,
            originalWindowOpen = Neo.Main.windowOpen,
            calls              = [],
            featuresOf         = call => Object.fromEntries(call.windowFeatures.split(',').map(pair => pair.split('='))),
            sizeOf             = call => {
                const features = featuresOf(call);

                return {height: Number(features.height), width: Number(features.width)}
            };

        Neo.Main.getWindowData = async () => ({
            innerHeight: 700, innerWidth: 1200, outerHeight: 787, outerWidth: 1200,
            screen     : {availHeight: 1080, availLeft: 0, availTop: 0, availWidth: 1920},
            screenLeft : 10, screenTop: 20
        });
        Neo.Main.getByPath   = async () => ({defaultTheme: 'neo-theme-neo-dark', schemes: {'neo-theme-neo-light': 'light'}});
        Neo.Main.windowOpen  = async data => {
            calls.push(data);

            return true
        };

        const identity = itemId => ({generationToken: `lineage-${itemId}`, groupId: 'group-a', workspaceKey: `popup:${itemId}`}),
              proxy    = {height: 36, width: 140, x: 40, y: 60};

        try {
            // the card body the pane filled, measured at arming, not the tab header's proxy
            await workspace.openTearOutVessel({itemId: 'alerts', proxyRect: proxy, sourceRect: {height: 428.6, width: 612.2, x: 700, y: 120}, topologyIdentity: identity('alerts')});

            // no measurement (an older zone, or a hidden card): the helper's fallback, never the
            // tab header's size, which is the defect this seam fixes
            await workspace.openTearOutVessel({itemId: 'alerts', proxyRect: proxy, sourceRect: null, topologyIdentity: identity('alerts')});

            // a pane taller than the usable screen is capped at the screen; main's 87 px of chrome
            // takes nothing off
            await workspace.openTearOutVessel({itemId: 'alerts', proxyRect: proxy, sourceRect: {height: 1400, width: 800, x: 0, y: 0}, topologyIdentity: identity('alerts')});

            // the host's pin wins over the pane
            workspace.tearOutVesselSize = {height: 500, width: 640};
            await workspace.openTearOutVessel({itemId: 'alerts', proxyRect: proxy, sourceRect: {height: 428, width: 612, x: 0, y: 0}, topologyIdentity: identity('alerts')});

            // outer sizes, as `windowOpen` applies them: the pane's footprint, no chrome added
            expect(calls.map(sizeOf)).toEqual([
                {height: 429,  width: 612},
                {height: 360,  width: 480},
                {height: 1080, width: 800},
                {height: 500,  width: 640}
            ]);
            // born at the proxy's position, under the hand, whatever the size
            expect(calls.map(call => featuresOf(call).left)).toEqual(['50', '50', '50', '50']);
            expect(workspace.tearOutVesselDims).toEqual({height: 500, width: 640})
        } finally {
            Neo.Main.getByPath     = originalGetByPath;
            Neo.Main.getWindowData = originalWindowData;
            Neo.Main.windowOpen    = originalWindowOpen;
            workspace.destroy()
        }
    });

    test('a tab torn out of a popup is placed from the popup\'s frame, and main still opens its vessel', async () => {
        const
            workspace          = Neo.create(Workspace, {theme: 'neo-theme-neo-light', windowId: Neo.config.windowId}),
            originalGetByPath  = Neo.Main.getByPath,
            originalWindowData = Neo.Main.getWindowData,
            originalWindowOpen = Neo.Main.windowOpen,
            frames             = {[Neo.config.windowId]: {screenLeft: 10, screenTop: 20}, 'popup-window': {screenLeft: 1070, screenTop: 143}},
            measured           = [],
            calls              = [];

        Neo.Main.getWindowData = async ({windowId}) => {
            measured.push(windowId);

            return {
                innerHeight: 700, innerWidth: 1200, outerHeight: 700, outerWidth: 1200,
                screen     : {availHeight: 1080, availLeft: 0, availTop: 0, availWidth: 1920},
                ...frames[windowId]
            }
        };
        Neo.Main.getByPath  = async () => ({defaultTheme: 'neo-theme-neo-light', schemes: {'neo-theme-neo-light': 'light'}});
        Neo.Main.windowOpen = async data => {
            calls.push(data);

            return true
        };

        try {
            await workspace.openTearOutVessel({
                itemId          : 'audit',
                proxyRect       : {height: 36, width: 140, x: 40, y: 60},
                sortZone        : {windowId: 'popup-window'},
                topologyIdentity: {generationToken: 'lineage-audit', groupId: 'group-a', workspaceKey: 'popup:audit'}
            });

            // the proxy rect is in the popup's client space, so the popup's frame places the vessel
            expect(measured).toEqual(['popup-window']);
            expect(calls[0].windowFeatures).toContain('left=1110');
            expect(calls[0].windowFeatures).toContain('top=203');
            // the opener holds the vessel's handle: main, which outlives every popup
            expect(calls[0].windowId).toBe(Neo.config.windowId)
        } finally {
            Neo.Main.getByPath     = originalGetByPath;
            Neo.Main.getWindowData = originalWindowData;
            Neo.Main.windowOpen    = originalWindowOpen;
            workspace.destroy()
        }
    });

    test('tear-out navigation carries the workspace active theme into each admitted child', async () => {
        const
            workspace          = Neo.create(Workspace, {theme: 'neo-theme-neo-light', windowId: Neo.config.windowId}),
            originalGetByPath  = Neo.Main.getByPath,
            originalWindowData = Neo.Main.getWindowData,
            originalWindowOpen = Neo.Main.windowOpen,
            bootstrapCalls     = [],
            calls              = [];

        Neo.Main.getWindowData = async () => ({
            innerHeight: 700,
            outerHeight: 760,
            screenLeft : 10,
            screenTop  : 20
        });
        Neo.Main.getByPath = async data => {
            bootstrapCalls.push(data);

            return {
                defaultTheme: 'neo-theme-neo-dark',
                schemes     : {
                    'neo-theme-neo-dark' : 'dark',
                    'neo-theme-neo-light': 'light'
                }
            }
        };
        Neo.Main.windowOpen = async data => {
            calls.push(data);

            return true
        };

        // The slot the engine reserved rides `windowOpen` into the vessel's carrier; the URL names the
        // pane and the theme, never the owner.
        const identity = itemId => ({generationToken: `lineage-${itemId}`, groupId: 'group-a', workspaceKey: `popup:${itemId}`});

        try {
            await workspace.openTearOutVessel({
                itemId          : 'alerts',
                proxyRect       : {height: 320, width: 480, x: 40, y: 60},
                topologyIdentity: identity('alerts')
            });

            workspace.theme = 'neo-theme-neo-dark';

            await workspace.openTearOutVessel({
                itemId          : 'security',
                proxyRect       : {height: 320, width: 480, x: 80, y: 100},
                topologyIdentity: identity('security')
            });

            workspace.theme = 'neo-theme-candidate';

            await workspace.openTearOutVessel({
                itemId          : 'memory',
                proxyRect       : {height: 320, width: 480, x: 120, y: 140},
                topologyIdentity: identity('memory')
            });

            expect(calls).toHaveLength(3);
            expect(calls.map(call => new URL(call.url, 'https://example.test').searchParams.get('theme')))
                .toEqual(['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-neo-dark']);
            expect(calls.map(call => [...new URL(call.url, 'https://example.test').searchParams.keys()]), 'content and theme only — no owner in the URL')
                .toEqual([['popout', 'theme'], ['popout', 'theme'], ['popout', 'theme']]);
            expect(calls.map(call => call.topologyIdentity))
                .toEqual([identity('alerts'), identity('security'), identity('memory')]);
            expect(calls.map(call => call.stagedColorScheme))
                .toEqual(['light', 'dark', 'dark']);
            expect(bootstrapCalls).toEqual([
                {path: 'WorkstationBootstrap', windowId: workspace.windowId},
                {path: 'WorkstationBootstrap', windowId: workspace.windowId},
                {path: 'WorkstationBootstrap', windowId: workspace.windowId}
            ])
        } finally {
            Neo.Main.getByPath   = originalGetByPath;
            Neo.Main.getWindowData = originalWindowData;
            Neo.Main.windowOpen    = originalWindowOpen;
            workspace.destroy()
        }
    });

    test('a missing theme bootstrap fails loud before an unthemed tear-out can open', async () => {
        const
            workspace          = Neo.create(Workspace, {theme: 'neo-theme-neo-light', windowId: Neo.config.windowId}),
            originalGetByPath  = Neo.Main.getByPath,
            originalWindowData = Neo.Main.getWindowData,
            originalWindowOpen = Neo.Main.windowOpen,
            windowOpenCalls    = [];

        Neo.Main.getWindowData = async () => ({
            innerHeight: 700,
            outerHeight: 760,
            screenLeft : 10,
            screenTop  : 20
        });
        Neo.Main.getByPath = async () => {
            throw new Error('WorkstationBootstrap unavailable')
        };
        Neo.Main.windowOpen = async data => {
            windowOpenCalls.push(data);
            return true
        };

        try {
            const result = await workspace.openTearOutVessel({
                itemId   : 'alerts',
                proxyRect: {height: 320, width: 480, x: 40, y: 60}
            });

            expect(result).toBeNull();
            expect(windowOpenCalls).toEqual([]);
            expect(workspace.lastVesselOpen).toEqual({
                error     : 'WorkstationBootstrap unavailable',
                itemId    : 'alerts',
                sourceRect: null,
                stage     : 'threw'
            })
        } finally {
            Neo.Main.getByPath    = originalGetByPath;
            Neo.Main.getWindowData = originalWindowData;
            Neo.Main.windowOpen     = originalWindowOpen;
            workspace.destroy()
        }
    });

    test('a retirement presenting a superseded lineage token is refused, and the live vessel survives it', async () => {
        // The control the ticket's author ran against dev: a stale retirement matching item and window
        // name but carrying a superseded generation was refused there and must stay refused here — the
        // reservation's lineage token is the generation now.
        const
            workspace     = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalClose = Neo.Main.windowClose,
            closes        = [];

        Neo.Main.windowClose = async data => {
            closes.push(data);
            return true
        };

        try {
            workspace.nativeWindows.sources.get(workspace.id).connections.set('workstation-vessel:alerts', {itemId: 'alerts', workspaceKey: 'workstation-vessel:alerts',generationToken: 'lineage-2', windowId: 'tear-live', windowName: 'tearout-alerts'});

            await expect(workspace.closeTearOutVessel({generationToken: 'lineage-1', itemId: 'alerts', windowName: 'tearout-alerts'}))
                .resolves.toBe(false);
            expect(workspace.lastTearOutClose).toMatchObject({identity: {lineageMatches: false}, stage: 'identity-refused'});
            expect(workspace.nativeWindows.getConnection(workspace.id, 'workstation-vessel:alerts'), 'the live vessel survives the stale retirement').toMatchObject({windowId: 'tear-live'});
            expect(closes, 'nothing reached the platform').toEqual([]);

            await expect(workspace.closeTearOutVessel({generationToken: 'lineage-2', itemId: 'alerts', windowName: 'tearout-alerts'}))
                .resolves.toBe(true);
            expect(workspace.lastTearOutClose.stage).toBe('acknowledged');
            expect(closes).toEqual([{names: ['tearout-alerts'], windowId: workspace.windowId}])
        } finally {
            Neo.Main.windowClose = originalClose;
            workspace.destroy()
        }
    });

    test('a by-name close reports what the platform answered, a refusal included', async () => {
        const
            workspace     = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalClose = Neo.Main.windowClose,
            vessel        = {itemId: 'alerts', windowName: 'tearout-alerts'};

        try {
            for (const [answer, stage] of [[false, 'platform-refused'], [true, 'acknowledged']]) {
                Neo.Main.windowClose = async () => answer;

                await expect(workspace.closeTearOutVessel(vessel), `the platform answered ${answer}`).resolves.toBe(answer);
                expect(workspace.lastTearOutClose.stage).toBe(stage)
            }

            Neo.Main.windowClose = async () => {throw new Error('no live handle')};

            await expect(workspace.closeTearOutVessel(vessel)).resolves.toBe(false);
            expect(workspace.lastTearOutClose).toMatchObject({error: 'no live handle', stage: 'threw'})
        } finally {
            Neo.Main.windowClose = originalClose;
            workspace.destroy()
        }
    });

    test('the production resolver keeps the main participant through the root\'s release and lease expiry; a never-bound first boot joins when its binding is accepted', async () => {
        // The window is NOT pre-bound: a first boot, whose minted identity the carrier accepts after
        // this instance constructed. Until then there is no Group to join — registration refuses.
        const workspace = Neo.create(Workspace, {windowId: 'workstation-first-boot'}),
              manager   = await workspace.transactionManagerReady;

        try {
            expect(workspace.topologyGroupId).toBeNull();
            expect(workspace.workspaceSet.has(Workspace.MAIN_WORKSPACE_ID), 'never bound: nothing to join').toBe(false);
            expect(workspace.workspaceSet.getDocument(Workspace.MAIN_WORKSPACE_ID)).toBeNull();

            const minted = await manager.admit({topologyIdentity: {}, windowId: 'workstation-first-boot'});

            expect(minted.outcome).toBe('minted');
            expect(workspace.topologyGroupId, 'learned from the accepted binding').toBe(minted.groupId);
            expect(workspace.workspaceSet.has(Workspace.MAIN_WORKSPACE_ID), 'registered when the Group arrived').toBe(true);
            expect(workspace.workspaceSet.getDocument(Workspace.MAIN_WORKSPACE_ID)).toBe(workspace.dockModel);

            // The root window dies and its lease runs out: the live binding is gone, the resolver the
            // WorkspaceSet was built with — `() => me.topologyGroupId` — still reaches the documents.
            manager.reconnectLeaseMs = 20;
            manager.release('workstation-first-boot');

            await expect.poll(() => manager.getBinding(minted.groupId, 'main')).toBeNull();

            expect(manager.findByWindow('workstation-first-boot')).toBeNull();
            expect(workspace.topologyGroupId).toBe(minted.groupId);
            expect(workspace.workspaceSet.ids()).toEqual([Workspace.MAIN_WORKSPACE_ID]);
            expect(workspace.workspaceSet.getDocument(Workspace.MAIN_WORKSPACE_ID), 'the headless document is still the Group\'s').toBe(workspace.dockModel);
            expect(manager.get(minted.groupId), 'the Group outlives its last binding').toBeTruthy()
        } finally {
            manager.reconnectLeaseMs = 20000;
            workspace.destroy();
            workspace.topologyGroupId && manager.retireGroup(workspace.topologyGroupId)
        }
    });

    test('a successor tear-out retries retained retirement before opening a fresh vessel', async () => {
        const
            workspace       = Neo.create(Workspace, {windowId: Neo.config.windowId}),
            originalTearOut = workspace.tearOutHandlers,
            active          = {itemId: 'alerts', windowName: 'tearout-alerts'},
            calls           = [];
        let admitRetirement = true;

        workspace.tearOutHandlers = {
            activeVessel     : active,
            onDockTearOutExit: async data => {
                calls.push(['exit', data]);
                return true
            },
            retireActiveVessel: async data => {
                calls.push(['retire', data]);
                return admitRetirement
            }
        };

        const data = {sortZone: {endWindowDrag: () => calls.push('end')}};

        try {
            await expect(workspace.onDockTearOutExit(data)).resolves.toBe(true);
            expect(calls).toEqual([
                ['retire', active],
                ['exit', data]
            ]);

            calls.length    = 0;
            admitRetirement = false;

            await expect(workspace.onDockTearOutExit(data)).resolves.toBe(false);
            expect(calls).toEqual([
                ['retire', active],
                'end'
            ])
        } finally {
            workspace.tearOutHandlers = originalTearOut;
            workspace.destroy()
        }
    });

    test('previewLanguage maps to the dock-host modifier: initial, live swap, null reset, open values', () => {
        const workspace = Neo.create(Workspace, {previewLanguage: 'signal', windowId: Neo.config.windowId});

        try {
            const host = workspace.getReference('dock-host');

            // initial value: the reactive afterSet fires before the host exists during
            // construction — the construct-time re-apply converges both orders
            expect(host.cls.includes('neo-preview-lang-signal')).toBe(true);

            // live swap: the old modifier leaves, the new one lands — one language at a time
            workspace.previewLanguage = 'blueprint';
            expect(host.cls.includes('neo-preview-lang-signal')).toBe(false);
            expect(host.cls.includes('neo-preview-lang-blueprint')).toBe(true);

            // null reset: back to the default affordance family — no modifier remains
            workspace.previewLanguage = null;
            expect(host.cls.includes('neo-preview-lang-blueprint')).toBe(false);
            expect(host.cls.some(cls => cls.startsWith('neo-preview-lang-'))).toBe(false);

            // the selector is open by design: any candidate name maps to its modifier —
            // unknown values are inert cls tokens, never errors (skin variants opt in via CSS)
            workspace.previewLanguage = 'solid';
            expect(host.cls.includes('neo-preview-lang-solid')).toBe(true)
        } finally {
            workspace.destroy()
        }
    })
});

/**
 * Builds the minimal host surface `onTourBeat` consumes, with a scripted `executeCue`.
 * @param {Object} cueResult Receipt the scripted executor resolves.
 * @returns {Object}
 */
function createCueHost(cueResult) {
    return {
        captions      : [],
        cueErrors     : [],
        cuePromise    : Promise.resolve(),
        cueReceipts   : [],
        cueSettlements: new Map(),
        executeCue() {
            return Promise.resolve(cueResult)
        },
        setTourCaption(text) {
            this.captions.push(text)
        }
    }
}

test.describe('cue settlement truth-binding (prototype-call)', () => {
    const beat = {cue: {type: 'cross-zone-showcase'}, sceneIndex: 0, stepIndex: 0};

    test('an un-applied, error-free, non-cancel receipt fails the settlement and retains its forensics', async () => {
        const host = createCueHost({applied: false, errors: []});

        TourController.prototype.onTourBeat.call(host, beat);
        // the settlement resolves to the failure, so the step boundary can fail closed on it
        await expect(host.cueSettlements.get('0:0')).resolves.toEqual({cueFailed: 'cross-zone-showcase: terminal effect did not apply'});

        expect(host.cueErrors).toEqual(['cross-zone-showcase: terminal effect did not apply']);
        expect(host.cueReceipts, 'the forensic receipt is retained alongside the failure')
            .toHaveLength(1);
        expect(host.captions.at(-1)).toContain('Surface cue failed')
    });

    test('a receipt carrying errors fails the settlement with those errors', async () => {
        const host = createCueHost({applied: true, errors: ['zone unreachable', 'no candidate']});

        TourController.prototype.onTourBeat.call(host, beat);
        await expect(host.cueSettlements.get('0:0')).resolves.toEqual({cueFailed: 'cross-zone-showcase: zone unreachable; no candidate'});

        expect(host.cueErrors).toEqual(['cross-zone-showcase: zone unreachable; no candidate']);
        expect(host.cueReceipts).toHaveLength(1)
    });

    test('a cancel terminal settles legitimately un-applied only with its zero-mutation proof', async () => {
        const host = createCueHost({applied: false, cancelled: true, errors: [], proof: {documentsUnchanged: true}});

        TourController.prototype.onTourBeat.call(host, beat);
        await expect(host.cueSettlements.get('0:0')).resolves.toMatchObject({applied: false, cancelled: true});

        expect(host.cueErrors).toEqual([]);
        expect(host.cueReceipts).toHaveLength(1);

        // a cancel that cannot show the document unchanged is a failure, not a pass
        const unproven = createCueHost({applied: false, cancelled: true, errors: []});

        TourController.prototype.onTourBeat.call(unproven, beat);
        await expect(unproven.cueSettlements.get('0:0')).resolves.toEqual({cueFailed: 'cross-zone-showcase: un-applied terminal did not prove the document unchanged'});
        expect(unproven.cueErrors).toEqual(['cross-zone-showcase: un-applied terminal did not prove the document unchanged']);
        expect(unproven.cueReceipts, 'the unproven receipt stays as forensics').toHaveLength(1)
    });

    test('a failed cue fails the step boundary before the runner may begin the next beat', async () => {
        const host = createCueHost({applied: false, errors: ['vessel did not open']});

        host.workspace = {refreshPromise: Promise.resolve()};
        TourController.prototype.onTourBeat.call(host, beat);

        await expect(TourController.prototype.settleTourStep.call(host, {sceneIndex: 0, stepIndex: 0}))
            .rejects.toThrow('cross-zone-showcase: vessel did not open');
        // a beat without a cue, or with a settled one, still passes the boundary
        await expect(TourController.prototype.settleTourStep.call(host, {sceneIndex: 0, stepIndex: 1})).resolves.toBeUndefined()
    });

    test('a healthy applied receipt settles clean', async () => {
        const host = createCueHost({applied: true, beatLog: [], errors: []});

        TourController.prototype.onTourBeat.call(host, beat);
        await host.cueSettlements.get('0:0');

        expect(host.cueErrors).toEqual([]);
        expect(host.cueReceipts).toHaveLength(1)
    });
});

/**
 * @summary Runs the actual playback owner's probe against a borrowed workspace service fixture.
 * The fixture also answers the refresh queue's supersession, which every queued projection takes.
 * @param {Object} workspace
 * @param {...*} args
 * @returns {Promise<Object>}
 */
async function runTourProbe(workspace, ...args) {
    const service = Neo.create(DockService);
    workspace.dockService = service;
    workspace.getProjectionAbort ??= () => new AbortController();
    try {
        return await TourController.prototype.runSpecTour.call({
            workspace, specRunners: new Set(), trap: promise => promise
        }, ...args)
    } finally {
        expect(Neo.get(service.id), 'the playback probe must retain its borrowed service').toBe(service);
        service.destroy()
    }
}

test.describe('replay probe transaction (prototype-call)', () => {
    test('a rejecting entry projection still restores the displaced document under restoreDocument', async () => {
        const
            liveDocument = {nodes: {marker: 'live'}},
            refreshCalls = [],
            host         = {
                dockModel     : liveDocument,
                id            : 'fake-workspace',
                isDestroyed   : false,
                refreshPromise: Promise.resolve(),
                refreshDockWorkspace(tabInsertDescriptor, document, options) {
                    refreshCalls.push(options ?? {});

                    return refreshCalls.length === 1
                        ? Promise.reject(new Error('entry projection rejected'))
                        : Promise.resolve()
                }
            };

        await expect(
            runTourProbe(host, null, {restoreDocument: true}),
            'the transaction error propagates'
        ).rejects.toThrow('entry projection rejected');

        expect(host.dockModel, 'the exact displaced document is restored').toBe(liveDocument);
        expect(refreshCalls, 'entry projection + restore projection both ran').toHaveLength(2)
    });

    test('a successful replay surfaces a rejecting restore projection instead of swallowing it', async () => {
        const
            liveDocument = {nodes: {marker: 'live'}},
            refreshCalls = [],
            host         = {
                dockModel     : liveDocument,
                id            : 'fake-workspace',
                isDestroyed   : false,
                refreshPromise: Promise.resolve(),
                refreshDockWorkspace(tabInsertDescriptor, document, options) {
                    refreshCalls.push(options ?? {});

                    // entry projection succeeds; the restore projection rejects
                    return refreshCalls.length === 1
                        ? Promise.resolve()
                        : Promise.reject(new Error('restore projection rejected'))
                }
            },
            script = {
                schema: 'neo.tour.script.v1',
                id    : 'clean-pause',
                title : 'clean pause',
                scenes: [{id: 's1', title: 'pause', steps: [{type: 'pause', ms: 1}]}]
            };

        await expect(
            runTourProbe(host, script, {restoreDocument: true}),
            'a probe may not report success over an un-projected surface'
        ).rejects.toThrow('restore projection rejected');

        expect(host.dockModel, 'the displaced document is still restored').toBe(liveDocument);
        expect(refreshCalls).toHaveLength(2)
    });

    test('a structured runner failure returns intact — a rejecting restore projection may not replace it', async () => {
        const
            liveDocument = {nodes: {marker: 'live'}},
            refreshCalls = [],
            host         = {
                dockModel     : liveDocument,
                id            : 'fake-workspace-unregistered',
                isDestroyed   : false,
                refreshPromise: Promise.resolve(),
                refreshDockWorkspace(tabInsertDescriptor, document, options) {
                    refreshCalls.push(options ?? {});

                    return refreshCalls.length === 1
                        ? Promise.resolve()
                        : Promise.reject(new Error('restore projection rejected'))
                }
            },
            // The unregistered holder id makes every dock-service step fail STRUCTURALLY:
            // the runner reports {completed:false, errors:[...]} without throwing.
            script = {
                schema: 'neo.tour.script.v1',
                id    : 'structured-failure',
                title : 'structured failure',
                scenes: [{
                    id   : 's1',
                    title: 'assert',
                    steps: [{type: 'topology-assert', expect: [{path: 'nodes.missing.items', equals: ['x']}]}]
                }]
            };

        const result = await runTourProbe(host, script, {restoreDocument: true});

        expect(result.completed, 'the structured failure reaches the caller').toBe(false);
        expect(
            result.errors.some(error => !error.includes('restore projection failed')),
            'the runner forensics survive the restore'
        ).toBe(true);
        expect(
            result.errors.some(error => error.includes('restore projection failed: restore projection rejected')),
            'the suppressed restore failure is recorded on the structured result'
        ).toBe(true);
        expect(host.dockModel, 'the displaced document is still restored').toBe(liveDocument);
        expect(refreshCalls, 'the rejecting restore projection ran and was recorded').toHaveLength(2)
    });

    test('the entry projection requests validated in-place admission; the restore stays full', async () => {
        const
            // A REAL same-topology document, not the `{nodes: {marker: 'live'}}` stub the sibling
            // cases use. The entry flag is now DERIVED from a topology compare of this document
            // against the one being reset into place, so the stub would fail the diff's shape gate
            // and the derivation would fail closed — turning this assertion into a statement about
            // an unparseable fixture rather than about same-topology admission.
            liveDocument = WorkspaceDocument.clone(initialDocument),
            refreshCalls = [],
            host         = {
                dockModel     : liveDocument,
                id            : 'fake-workspace',
                isDestroyed   : false,
                refreshPromise: Promise.resolve(),
                refreshDockWorkspace(tabInsertDescriptor, document, options) {
                    refreshCalls.push(options ?? {});

                    return Promise.resolve()
                }
            },
            script = {
                schema: 'neo.tour.script.v1',
                id    : 'clean-pause',
                title : 'clean pause',
                scenes: [{id: 's1', title: 'pause', steps: [{type: 'pause', ms: 1}]}]
            };

        await runTourProbe(host, script, {restoreDocument: true});

        // Entry declares admission to the validated in-place path (reconcileStableTopology
        // null-falls-back to the staged transaction on any topology delta — the fallback
        // contract is pinned in DockProjectionReconciler.spec.mjs). The staged shell swap's
        // cleared-body intermediate frame must never ride the same-topology entry.
        expect(refreshCalls[0], 'the entry projection requests geometry-only admission')
            .toEqual({geometryOnly: true});

        // The restore transition can genuinely change topology (the replay edited the
        // workspace); it stays on the full staged path with no admission declared.
        expect(refreshCalls[1], 'the restore projection stays full').toEqual({});
        expect(host.dockModel, 'the displaced document is restored').toBe(liveDocument)
    });

    test('a rejecting entry projection leaves the driver default without a restore', async () => {
        const
            liveDocument = {nodes: {marker: 'live'}},
            refreshCalls = [],
            host         = {
                dockModel     : liveDocument,
                id            : 'fake-workspace',
                isDestroyed   : false,
                refreshPromise: Promise.resolve(),
                refreshDockWorkspace(tabInsertDescriptor, document, options) {
                    refreshCalls.push(options ?? {});

                    return Promise.reject(new Error('entry projection rejected'))
                }
            };

        await expect(
            runTourProbe(host, null)
        ).rejects.toThrow('entry projection rejected');

        expect(host.dockModel, 'the driver contract keeps the baseline (no silent restore)')
            .not.toBe(liveDocument);
        expect(refreshCalls).toHaveLength(1)
    });
});


test.describe('cross-zone dwell candidate re-verification (prototype-call)', () => {
    // Drives `executeCrossZoneShowcaseStep` to its first dwell with a fake host, then applies
    // `onDwell` to the indicators when the dwell-length timeout fires — covering both mid-dwell
    // loss modes: expiry (the candidate is gone) and preemption (a different candidate is live).
    const runDwellScenario = async onDwell => {
        const
            dwellDelay = 600,
            events     = [],
            timeouts   = [],
            indicators = {
                candidateSet: {
                    zone : {nodeId: 'zone-a'},
                    cross: [{preview: {placement: {kind: 'before'}, previewId: 'preview-a', target: {nodeId: 'zone-a'}}}]
                },
                activeCandidate     : {preview: {placement: {kind: 'before'}, previewId: 'preview-a', target: {nodeId: 'zone-a'}}},
                getCandidateHitPoint: () => ({x: 360, y: 360})
            },
            button = {
                id        : 'fake-tab-button',
                windowId  : 'fake-cross-zone-window',
                getDomRect: async () => [{height: 20, width: 40, x: 100, y: 100}]
            },
            sortZone = {enableProxyToPopup: true, isDestroyed: false},
            host     = {
                dockModel      : {nodes: {'source-tabs': {items: ['item-1'], type: 'tabs'}}},
                id             : 'fake-workspace-cross-zone',
                isDestroyed    : false,
                refreshPromise : Promise.resolve(),
                dragAffordances: {
                    indicators,
                    ensureGeometry: async () => ({zones: [
                        {nodeId: 'zone-a', rect: {height: 100, width: 100, x: 300, y: 300}},
                        {nodeId: 'zone-b', rect: {height: 100, width: 100, x: 500, y: 500}}
                    ]})
                },
                interactionService: {
                    simulateEvent(payload) {
                        events.push(...payload.events);

                        return Promise.resolve()
                    }
                },
                getReference: () => ({down: () => ({getTabAtIndex: () => button, getTabBar: () => ({sortZone})})}),
                timeout(ms) {
                    timeouts.push(ms);

                    if (ms >= dwellDelay) {
                        onDwell(indicators)
                    }

                    return Promise.resolve()
                },
                cancelTearOutGesture   : async () => ({}),
                retireFilmCursorDot    : async () => {},
                waitFor                : core.Base.prototype.waitFor,
                waitForTearOutDragArmed: async () => true
            },
            step = {
                itemId      : 'item-1',
                sourceNodeId: 'source-tabs',
                dwells      : [
                    {placementKind: 'before', targetNodeId: 'zone-a'},
                    {placementKind: 'after',  targetNodeId: 'zone-b'}
                ]
            };

        // Dynamic import AFTER setup() — the manager singleton touches `Neo.currentWorker` at
        // construct time, so a static import would run before the test env wires the worker and
        // poison the whole file's module load (same reason the production method imports it lazily).
        const {default: WindowManager} = await import('../../../../../src/manager/Window.mjs');

        WindowManager.register({id: 'fake-cross-zone-window', innerRect: {height: 800, width: 1200, x: 0, y: 0}, windowId: 'fake-cross-zone-window'});

        try {
            const driver = Neo.create(GestureDriver, {workspace: host});
            host.getDockHost = host.getReference;
            driver.timeout = host.timeout;
            driver.waitForTearOutDragArmed = host.waitForTearOutDragArmed;
            driver.retireFilmCursorDot = host.retireFilmCursorDot;
            driver.cancelTearOutGesture = async run => {run.pointer = null; return {}};
            driver.interactionService.simulateEvent = host.interactionService.simulateEvent;
            driver.interactionService.dispatch = async () => true;
            try {
                return await driver.executeCrossZoneShowcaseStep(step, {dwellDelay})
            } finally {
                driver.destroy()
            }
        } finally {
            WindowManager.unregister('fake-cross-zone-window')
        }
    };

    test('an active candidate lost during the dwell fails the step with a gate-named executor error', async () => {
        // Expiry mode: a human-pause dwell outlives the gesture claim's arbitration TTL and the
        // candidate is gone when the dwell elapses. The unguarded read threw an unattributed
        // TypeError from inside the executor; the guard converts it into a gate-named receipt.
        const result = await runDwellScenario(indicators => {
            indicators.activeCandidate = null
        });

        expect(result.applied, 'the step fails closed').toBe(false);
        expect(
            result.errors[0],
            'the loss surfaces as a gate-named executor receipt, not an unattributed null-read'
        ).toMatch(/active candidate 'preview-a' lost during the 600ms dwell — gate=dwell-reverify active=null dwell=1\/2/);
    });

    test('an active candidate swapped during the dwell fails the step instead of adopting the wrong preview', async () => {
        // Preemption mode: a different (truthy) candidate takes over mid-dwell. A presence-only
        // guard would silently adopt the swap — the final preview, beat log, and committed
        // operation would all name a candidate this gesture never verified.
        const result = await runDwellScenario(indicators => {
            indicators.activeCandidate = {preview: {placement: {kind: 'after'}, previewId: 'preview-b', target: {nodeId: 'zone-b'}}}
        });

        expect(result.applied, 'the step fails closed').toBe(false);
        expect(
            result.errors[0],
            'the swap surfaces as the same gate-named receipt, with the live candidate named'
        ).toMatch(/active candidate 'preview-a' lost during the 600ms dwell — gate=dwell-reverify active=preview-b dwell=1\/2/);
    });
});

test.describe('refreshDockWorkspace — DockFlip is told the OUTCOME, not the request', () => {
    /**
     * @summary Drives one refresh with a stubbed reconciler outcome and captures DockFlip's options.
     *
     * The contract under test is a seam, not a predicate: `geometryOnly` is an admission REQUEST
     * that `reconcileProjection` validates and may abandon for the staged shell swap. `DockFlip.play`
     * declares something stronger — "no topology swap can be pending" — so it must receive the
     * reconciler's reported `landedInPlace`. Forwarding the request is how a reset across a diverged
     * layout used to declare stable topology over a swap that had already happened.
     * @param {Object}  options
     * @param {Boolean} options.requested Value the caller passes as `geometryOnly`
     * @param {Boolean} options.landedInPlace Outcome the reconciler reports
     * @returns {Promise<Object|null>} The options DockFlip received, or null if it was never called
     */
    async function captureFlipOptions({requested, landedInPlace}) {
        const
            originalReconcile = DockProjectionReconciler.reconcileProjection,
            originalAddon     = Neo.main?.addon,
            workspace         = Neo.create(Workspace, {appName: 'WorkstationWorkspaceTest', windowId: Neo.config.windowId});

        let flipOptions = null;

        Neo.main       = Neo.main || {};
        Neo.main.addon = {...(originalAddon || {}), DockFlip: {play: async options => {flipOptions = options}}};

        DockProjectionReconciler.reconcileProjection = async () => ({
            currentTabs    : new Map(),
            landedInPlace,
            nextShell      : workspace.getReference('dock-host')?.items?.[0],
            overflowPlugins: [],
            plans          : []
        });

        try {
            await workspace.refreshDockWorkspace({geometryOnly: requested})
        } catch (error) {/* the stubbed projection short-circuits the rest of the refresh */}
        finally {
            DockProjectionReconciler.reconcileProjection = originalReconcile;
            Neo.main.addon                               = originalAddon;
            workspace.destroy()
        }

        return flipOptions
    }

    test('a staged fallback is NOT reported to DockFlip as geometry-only, even when requested', async () => {
        // The defect this replaces: the caller asked for in-place admission, the reconciler fell
        // back to the staged shell swap, and DockFlip was still told the topology was stable.
        const options = await captureFlipOptions({requested: true, landedInPlace: false});

        expect(options, 'DockFlip must actually have been reached — a null capture proves nothing').not.toBeNull();
        expect(options.geometryOnly, 'the request must not survive a staged fallback').toBe(false)
    });

    test('an in-place landing IS reported to DockFlip as geometry-only', async () => {
        // The other direction, so the fix cannot be the trivially safe "always false" — which would
        // cost every same-topology reset the staged shell swap's cleared-body frame on camera.
        const options = await captureFlipOptions({requested: true, landedInPlace: true});

        expect(options, 'DockFlip must actually have been reached — a null capture proves nothing').not.toBeNull();
        expect(options.geometryOnly, 'a proven in-place landing keeps its admission').toBe(true)
    })
});

test.describe('Workspace — the theme toggle reveals from the pointer (#18125)', () => {
    /**
     * Runs `toggleWorkspaceTheme` against a stubbed engine, capturing the theme as it stood at the
     * moment the transition was requested. That snapshot is the whole point: the reveal only shows a
     * difference if the flip lands INSIDE the transition's capture window, i.e. after this call.
     * @param {Object} config {data, startResult, startingTheme}
     * @returns {Promise<Object>} {calls, themeAtCall, themeAfter, threw}
     */
    async function toggleWithStubbedTransition({data, startResult = true, reject = false, startingTheme = 'neo-theme-neo-light'} = {}) {
        const
            originalDomAccess = Neo.main.DomAccess,
            domAccess         = originalDomAccess ?? Neo.ns('Neo.main.DomAccess', true),
            originalStart     = domAccess.startViewTransition,
            calls             = [];

        let workspace, themeAtCall = null, themeAfter = null, threw = null;

        domAccess.startViewTransition = async payload => {
            calls.push(payload);
            themeAtCall = workspace.theme;

            if (reject) {
                throw new Error('remote round trip rejected')
            }

            return startResult
        };

        try {
            workspace = Neo.create(Workspace, {theme: startingTheme, windowId: Neo.config.windowId});

            try {
                themeAfter = await workspace.toggleWorkspaceTheme(data)
            } catch (error) {
                threw = error
            }

            return {calls, themeAtCall, themeAfter, threw}
        } finally {
            originalStart
                ? domAccess.startViewTransition = originalStart
                : delete domAccess.startViewTransition;

            workspace?.destroy()
        }
    }

    test('the flip lands inside the capture window, not before the transition starts', async () => {
        const {calls, themeAtCall, themeAfter} = await toggleWithStubbedTransition({
            data: {clientX: 120, clientY: 40}
        });

        expect(calls, 'the engine transition must actually have been requested').toHaveLength(1);

        // The discriminating assertion. Flipping first would leave the transition capturing the
        // already-dark DOM as both states — a reveal playing over no visible difference, which no
        // end-state check can tell apart from a working one.
        expect(themeAtCall, 'the OLD theme must still be applied when the transition is requested')
            .toBe('neo-theme-neo-light');

        expect(themeAfter, 'and the new theme is applied once the window is open').toBe('neo-theme-neo-dark')
    });

    test('the pointer and window reach the engine, which owns the reveal geometry', async () => {
        const {calls} = await toggleWithStubbedTransition({data: {clientX: 120, clientY: 40}});

        expect(calls[0].reveal, 'raw coordinates travel; no radius is computed in the app')
            .toEqual({x: 120, y: 40});

        expect(calls[0].delay, 'the caller declares its own capture window').toBe(100);
        expect(calls[0]).toHaveProperty('windowId')
    });

    test('a browser without the View Transition API still flips the theme', async () => {
        const {themeAfter, threw} = await toggleWithStubbedTransition({startResult: false});

        expect(threw, 'a false return is the documented no-API answer, not a failure').toBeNull();

        // The reveal is decorative: today's instant flip is the floor this change must not regress.
        expect(themeAfter, 'the theme flips whether or not the transition ran').toBe('neo-theme-neo-dark')
    });

    test('a rejected remote round trip still flips the theme', async () => {
        // The engine resolves rather than rejects, but this is a REMOTE method and the transport can
        // fail for reasons the callee never sees. Before this method awaited anything it was
        // infallible; without the guard a rejected round trip would skip the flip and leave the
        // button doing nothing — a worse outcome than the animation it was meant to protect.
        const {themeAfter, threw} = await toggleWithStubbedTransition({reject: true});

        expect(threw, 'a decorative reveal must never take the flip down with it').toBeNull();
        expect(themeAfter, 'the theme flips even when the transition never happened').toBe('neo-theme-neo-dark')
    });

    test('a toggle with no event neither throws nor invents a reveal origin', async () => {
        const {calls, themeAfter, threw} = await toggleWithStubbedTransition({data: undefined});

        expect(threw, 'a missing event must not reach the engine as a crash').toBeNull();

        // Undefined coordinates are how `createRevealAnimation` is told there is no origin — it
        // returns null and the transition runs as the browser's default cross-fade. Passing a
        // made-up origin here would paint a circle from a place the user never clicked.
        expect(calls[0].reveal, 'no origin is fabricated').toEqual({x: undefined, y: undefined});

        expect(themeAfter, 'and the flip still happens').toBe('neo-theme-neo-dark')
    });

    for (const fails of [false, true]) {
        test(fails
            ? 'a failed load of the other scheme flips nothing and starts no transition'
            : 'the other scheme loads into the window before the transition starts', async () => {
            const held      = holdThemeLoads(['neo-theme-neo-light']),
                  domAccess = Neo.main.DomAccess ?? Neo.ns('Neo.main.DomAccess', true),
                  original  = domAccess.startViewTransition,
                  calls     = [];

            let workspace;

            domAccess.startViewTransition = async payload => {calls.push(payload); return true};

            try {
                workspace = Neo.create(Workspace, {theme: 'neo-theme-neo-light', windowId: Neo.config.windowId});

                const toggling = workspace.toggleWorkspaceTheme({clientX: 120, clientY: 40});

                await new Promise(resolve => setTimeout(resolve));

                expect(held.loads.map(load => load.theme), 'the toggle loads the other scheme').toEqual(['neo-theme-neo-dark']);
                expect(calls, 'and starts no transition while it loads').toEqual([]);

                fails ? held.loads[0].fail(new Error('sheet unreachable')) : held.loads[0].finish();

                const theme = fails ? 'neo-theme-neo-light' : 'neo-theme-neo-dark';

                expect(await toggling).toBe(theme);
                expect(calls).toHaveLength(fails ? 0 : 1);
                expect(workspace.theme).toBe(theme)
            } finally {
                original ? domAccess.startViewTransition = original : delete domAccess.startViewTransition;
                workspace?.destroy();
                held.release()
            }
        })
    }

    test('a theme the Tour selects while the reveal captures wins: the toggle flips neither the workspace nor its vessel', async () => {
        const dark           = 'neo-theme-neo-dark',
              held           = holdThemeLoads([dark, 'neo-theme-neo-light']),
              domAccess      = Neo.main.DomAccess ?? Neo.ns('Neo.main.DomAccess', true),
              original       = domAccess.startViewTransition,
              originalByName = Neo.appsByName;

        let capture, vessel, workspace;

        domAccess.startViewTransition = () => new Promise(resolve => {capture = resolve});

        try {
            workspace      = Neo.create(Workspace, {appName: 'WorkstationWorkspaceTest', theme: dark, windowId: Neo.config.windowId});
            vessel         = Neo.create(Container, {theme: dark, windowId: `${Neo.config.windowId}-vessel`});
            Neo.appsByName = {...originalByName, [workspace.appName]: [{mainView: vessel}]};

            const toggling = workspace.toggleWorkspaceTheme({clientX: 120, clientY: 40});

            held.loads[0].finish();
            await new Promise(resolve => setTimeout(resolve));

            held.loads[1].finish(); // the vessel's own sheets
            await new Promise(resolve => setTimeout(resolve));

            expect(typeof capture, 'the reveal holds the toggle').toBe('function');

            await TourController.prototype.executeCue.call({workspace}, {type: 'theme', theme: dark});
            capture(true);

            expect(await toggling).toBe(dark);
            expect([workspace.theme, vessel.theme]).toEqual([dark, dark])
        } finally {
            Neo.appsByName = originalByName;
            original ? domAccess.startViewTransition = original : delete domAccess.startViewTransition;
            vessel?.destroy();
            workspace?.destroy();
            held.release()
        }
    });
});

test.describe('Workspace — the theme toggle sends one wave through every window (#24715)', () => {
    const light = 'neo-theme-neo-light', dark = 'neo-theme-neo-dark';

    /**
     * @summary Toggles a workspace with one vessel per name, each a window the engine knows the place of.
     * @param {String[]} names The vessels
     * @param {Function} run `({held, reveals, toggling, vessels, workspace}) => Promise`, with the workspace's own sheets still loading
     * @returns {Promise<void>}
     */
    async function withVessels(names, run) {
        const held           = holdThemeLoads([light]),
              original       = WindowManager.startReveal,
              originalByName = Neo.appsByName,
              reveals        = [],
              vessels        = {};

        let workspace;

        WindowManager.startReveal = async data => {
            reveals.push({...data, worn: [workspace.theme, ...Object.values(vessels).map(vessel => vessel.theme)]});
            return true
        };

        try {
            workspace = Neo.create(Workspace, {appName: 'WorkstationWorkspaceTest', theme: light, windowId: Neo.config.windowId});
            names.forEach(name => vessels[name] = Neo.create(Container, {theme: light, windowId: name}));
            Neo.appsByName = {...originalByName, [workspace.appName]: Object.values(vessels).map(mainView => ({mainView}))};

            await run({held, reveals, toggling: workspace.toggleWorkspaceTheme({clientX: 120, clientY: 40}), vessels, workspace})
        } finally {
            Neo.appsByName            = originalByName;
            WindowManager.startReveal = original;
            Object.values(vessels).forEach(vessel => vessel.destroy());
            workspace?.destroy();
            held.release()
        }
    }

    const tick = () => new Promise(resolve => setTimeout(resolve));

    test('every vessel loads the other scheme first, then all of them take part, still in the old theme', async () => {
        await withVessels(['vessel-a', 'vessel-b'], async ({held, reveals, toggling, vessels, workspace}) => {
            held.loads[0].finish();
            await tick();

            expect(held.loads.slice(1).map(({theme, windowId}) => [windowId, theme])).toEqual([['vessel-a', dark], ['vessel-b', dark]]);
            expect(reveals, 'no wave while a vessel cannot paint the theme').toEqual([]);

            held.loads[1].finish();
            held.loads[2].finish();

            expect(await toggling).toBe(dark);
            expect(reveals).toEqual([{
                delay    : 100,
                windowId : workspace.windowId,
                windowIds: ['vessel-a', 'vessel-b'],
                worn     : [light, light, light],
                x        : 120,
                y        : 40
            }]);
            expect(Object.values(vessels).map(vessel => vessel.theme)).toEqual([dark, dark])
        })
    });

    test('a vessel whose sheets hang or fail is left out of the wave and takes the theme once it can', async () => {
        await withVessels(['hangs', 'fails', 'ready'], async ({held, reveals, toggling, vessels}) => {
            held.loads[0].finish();
            await tick();

            const [hangs, fails, ready] = held.loads.slice(1);

            fails.fail(new Error('sheet unreachable'));
            ready.finish();

            expect(await toggling).toBe(dark);
            expect(reveals[0].windowIds).toEqual(['ready']);
            expect([vessels.ready.theme, vessels.hangs.theme]).toEqual([dark, light]);

            // The engine loads for a theme that is written before its sheets are in, and commits it then
            held.loads.filter(({windowId}) => windowId === 'hangs').forEach(load => load.finish());
            await tick();
            expect(vessels.hangs.theme).toBe(dark)
        })
    })
});

test.describe('getRefreshOptions — the geometry admission is the ENGINE\'s, not a list this host keeps', () => {
    /**
     * @summary Reads this host's refresh options, optionally with the engine's default neutered.
     *
     * The host used to hand-list `['resizeEdgeZone', 'resizeSplit']` — a verbatim restatement of
     * `Operations.operationChangeClass`, which is why a consumer that did not know to write the
     * same list got the full staged transaction on every drag-resize. The VALUES below are
     * unchanged; only their source moved, and an arm that asserts values alone cannot tell the
     * difference. Neutering the engine can: a private list survives it, delegation does not.
     * @param {Object|null} descriptor
     * @param {Boolean} [neuterEngine=false] Make the engine's default contribute nothing
     * @returns {Object}
     */
    function refreshOptionsFor(descriptor, neuterEngine=false) {
        const
            enginePrototype = DockWorkspace.prototype,
            original        = enginePrototype.getRefreshOptions,
            workspace       = Neo.create(Workspace, {appName: 'WorkstationWorkspaceTest', windowId: Neo.config.windowId});

        neuterEngine && (enginePrototype.getRefreshOptions = () => ({}));

        try {
            return workspace.getRefreshOptions(descriptor, null)
        } finally {
            enginePrototype.getRefreshOptions = original;
            workspace.destroy()
        }
    }

    test('a resize still admits the in-place path, and it now comes from the change class', () => {
        expect(refreshOptionsFor({operation: 'resizeSplit'}),
            'a split boundary move is unchanged for this host')
            .toEqual({geometryOnly: true, retainTopology: false});

        expect(refreshOptionsFor({operation: 'resizeEdgeZone'}),
            'and so is an edge-zone extent')
            .toEqual({geometryOnly: true, retainTopology: false});

        // The discriminating half. With the engine contributing nothing, a host that still kept
        // its own operation list would answer `true` here.
        expect(refreshOptionsFor({operation: 'resizeSplit'}, true),
            'with the engine neutered the host has no geometry answer of its own')
            .toEqual({geometryOnly: false, retainTopology: false})
    });

    test('the two jobs that are genuinely this host\'s survive the delegation', () => {
        // This host's own paths commit with an options object rather than a semantic descriptor,
        // so an explicit `geometryOnly` carries no operation the engine could classify. It must
        // still be honoured — with the engine neutered, to prove the host answers it alone.
        expect(refreshOptionsFor({geometryOnly: true}, true),
            'an explicit request on an options-object commit is the host\'s to answer')
            .toEqual({geometryOnly: true, retainTopology: false});

        expect(refreshOptionsFor({operation: 'detachItem'}),
            'the stable-topology mapping is untouched by this change')
            .toEqual({geometryOnly: false, retainTopology: true});

        expect(refreshOptionsFor({operation: 'moveItem', preserveItemIds: ['editor']}),
            'and a commit-scoped park still rides along')
            .toEqual({geometryOnly: false, retainTopology: false, preserveItemIds: ['editor']})
    });

    /**
     * The other half of the same delegation. `retainTopology` was the last key this override still
     * wrote unconditionally, so the engine's `itemFlags` answer — one boolean on one item, node tree
     * byte-identical — was overwritten with `false`, and a lock click in this host took the full
     * staged transaction that every other host had already stopped taking.
     *
     * The admission is a REQUEST, not a claim: the reconciler validates it and falls back to the
     * staged path on any structural delta, which is what keeps a railed item honest rather than a
     * pre-check in this method.
     */
    test('an itemFlags commit inherits the engine\'s in-place admission instead of being overwritten', () => {
        expect(refreshOptionsFor({operation: 'setItemLocked', itemId: 'metrics', locked: true}),
            'a lock writes one flag on one item, so the engine admits the item-only path and the host must not veto it')
            .toEqual({geometryOnly: false, retainTopology: true});

        // The discriminating half, mirroring the geometry arm above: with the engine contributing
        // nothing, a host still carrying its own operation list would answer `true` from that list.
        expect(refreshOptionsFor({operation: 'setItemLocked', itemId: 'metrics', locked: true}, true),
            'with the engine neutered the host has no itemFlags answer of its own')
            .toEqual({geometryOnly: false, retainTopology: false});

        expect(refreshOptionsFor({operation: 'detachItem'}, true),
            'the two operations that ARE this host\'s still answer without the engine')
            .toEqual({geometryOnly: false, retainTopology: true});

        expect(refreshOptionsFor({operation: 'transferNode'}, true),
            'both of them, not just the first')
            .toEqual({geometryOnly: false, retainTopology: true})
    })
});

test.describe('Workstation topology bar — Reset, Undo and Redo', () => {
    let liveBar;
    test.afterEach(() => { liveBar?.destroy(); liveBar = null });
    test('the topology bar carries undo and redo as bound actions that dispatch to the Group and own no history logic', () => {
        // The toolbar borrows the command owner; its history reads stay on the Group.
        const host = {topologyGroupId: 'topology-bar-group'},
              bar  = liveBar = Neo.create(TopologyToolbar, {workspace: host,
                  stateProvider: {data: {dock: {perspective: {modified: false}}}}}),
              actions    = Object.fromEntries((bar.actions || []).map(action => [action.action, action])),
              dispatched = [];

        expect(Object.keys(actions).sort()).toEqual(['redo', 'undo']);

        // Exercise the materialized class, including the inherited action buttons.
        expect(bar.reference).toBe('topology-toolbar');

        expect(bar.items.filter(item => item.ntype === 'button').map(item => item.text))
            .toEqual(['Reset to default', 'Undo', 'Redo']);

        expect(bar.getAction('undo'), 'Undo is materialized by the toolbar').toBeTruthy();
        expect(bar.getAction('redo'), 'Redo is materialized by the toolbar').toBeTruthy();

        // Persistent, not focus-gated: an undo control that appears only once the bar holds focus is
        // undiscoverable exactly when a user reaches for it.
        expect(actions.undo.showOnFocus).toBe(false);
        expect(actions.redo.showOnFocus).toBe(false);

        // Enablement reads the Group's own leaf where it lives. `getData` resolves to that leaf's
        // `core.Config`, so a binding effect running this formatter registers it and re-runs when it
        // changes — no copy is held here, so there is no second publication path that could go stale
        // when `setHistoryDepth` publishes without a commit.
        const group = TransactionManager.bind({windowId: 'topology-bar-window', workspaceKey: 'main'});

        host.topologyGroupId = group.groupId;

        expect(actions.undo.bind.disabled(), 'an empty history disables Undo').toBe(true);
        expect(actions.redo.bind.disabled()).toBe(true);

        TransactionManager.getProvider(group.groupId).setData({canRedo: true, canUndo: true});

        expect(actions.undo.bind.disabled(), 'the Group\'s own leaf enables it').toBe(false);
        expect(actions.redo.bind.disabled()).toBe(false);

        // Fails closed on the SAME expression rather than through a separate teardown path.
        TransactionManager.retireGroup(group.groupId);
        expect(actions.undo.bind.disabled(), 'a retired Group reads disabled').toBe(true);

        host.topologyGroupId = 'topology-bar-group';

        const originals = {redo: TransactionManager.redo, undo: TransactionManager.undo};

        TransactionManager.redo = data => {dispatched.push(['redo', data]); return Promise.resolve()};
        TransactionManager.undo = data => {dispatched.push(['undo', data]); return Promise.resolve()};

        try {
            actions.undo.handler();
            actions.redo.handler()
        } finally {
            Object.assign(TransactionManager, originals)
        }

        // The whole of the consumer's contribution: the Group id and the command name.
        expect(dispatched).toEqual([
            ['undo', {groupId: 'topology-bar-group'}],
            ['redo', {groupId: 'topology-bar-group'}]
        ])
    });

    test('the history controls carry the steps they can still take, in both directions (#18558)', async () => {
        // Real history rather than a hand-published cursor. The badge exists to be trustworthy, and
        // a formula checked against numbers this arm invented could only confirm the model it was
        // written from — here `historyCursor` and `historyLength` are the engine's. Depth is
        // manager-wide and read when the Group is created, so it is raised around this one.
        const restoreDepth = TransactionManager.historyDepth;

        TransactionManager.historyDepth = 5;

        const group = TransactionManager.bind({windowId: 'topology-badge-window', workspaceKey: 'main'}),
              owned = {value: {kind: 'initial'}, generation: 1, revision: 0},
              // The production method on the minimal host it actually reads: the Group id is the
              // whole of what the factory and the formatter need, and a constructed Workspace would
              // bind a Group of its own and set the depth this arm is controlling.
              host  = {topologyGroupId: group.groupId};

        TransactionManager.registerParticipant({groupId: group.groupId, workspaceKey: 'main', participant: {
            domain    : 'dock',
            capture   : () => ({...owned, value: structuredClone(owned.value)}),
            prepare   : input => input,
            adopt     : value => {owned.value = structuredClone(value); owned.revision++},
            compensate: captured => Object.assign(owned, captured, {value: structuredClone(captured.value)})
        }});

        // A materialised toolbar, not the declaration: the count has to survive `toolbar.Base`
        // turning `actions` into buttons and the binding effect running the formatter. Calling the
        // formatter off the config object would exercise the arithmetic and none of the wiring.
        // Reset reads the inherited perspective leaf; history reads the Group provider directly.
        const bar = Neo.create(TopologyToolbar, {
                  workspace    : host,
                  stateProvider: {data: {dock: {perspective: {modified: false}}}}
              }),
              undo = bar.getAction('undo'),
              redo = bar.getAction('redo'),
              // Read it where a user does: the badge is a vdom node the button hides rather than
              // drops, so "no steps" has to mean an absent node and never the string '0'.
              read    = () => [undo, redo].map(button => [
                  button.badgeText, button.badgeNode.removeDom === true, button.disabled
              ]),
              command = (method, kind) => TransactionManager[method]({
                  groupId: group.groupId, cause: `spec-${method}`, provenance: {origin: 'unit'},
                  ...(kind ? {descriptor: {kind}, changes: [{workspaceKey: 'main', input: {kind}}]} : {})
              });

        try {
            expect(read(), 'an empty history shows no depth either way')
                .toEqual([[null, true, true], [null, true, true]]);

            await command('write', 'a');
            await command('write', 'b');

            expect(read(), 'two steps behind the cursor, none ahead')
                .toEqual([['2', false, false], [null, true, true]]);

            await command('undo');

            // Off-by-one is what this state catches: `cursor` is 0 here, so a formula reading it
            // raw reports null where the count is 1. Swapped and mirrored formulas are NOT caught
            // here — all three read `['1', '1']` — they are caught by the asymmetric states above
            // and below, where one direction has a count and the other has none. The mutation
            // receipt says so: mirroring redo onto undo reds at "two steps behind the cursor".
            expect(read(), 'one step each way')
                .toEqual([['1', false, false], ['1', false, false]]);

            await command('undo');

            expect(read(), 'nothing behind the cursor, two ahead')
                .toEqual([[null, true, true], ['2', false, false]]);

            await command('redo');

            expect(read(), 'redo walks the cursor back up')
                .toEqual([['1', false, false], ['1', false, false]]);

            // Fails closed on the same read as `disabled`. Asked through the helper, because a
            // retired Group's provider publishes nothing for a binding effect to re-run on — and
            // the formatter returning a number proves the `null` comes from the missing provider
            // rather than from the arithmetic.
            TransactionManager.retireGroup(group.groupId);

            expect(bar.historyStepBadge(() => 99), 'a retired Group has no depth to show').toBe(null)
        } finally {
            bar.destroy();
            TransactionManager.retireGroup(group.groupId);
            TransactionManager.historyDepth = restoreDepth
        }
    })
});


test.describe('Workstation topology bar reads the engine perspective leaf (#18612)', () => {
    test('a pin-state change enables Reset, and undo disables it', async () => {
        // `pinned` is committed item state, so a pin flip alone leaves the shipped arrangement.
        const MAIN      = Workspace.MAIN_WORKSPACE_ID,
              binding   = TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: MAIN}),
              workspace = Neo.create(Workspace, {topologyGroupId: binding.groupId, windowId: Neo.config.windowId});

        TransactionManager.setHistoryDepth({groupId: binding.groupId, depth: 5});

        try {
            const bar   = workspace.getController().getReference('topology-toolbar'),
                  reset = bar.items.find(item => item.text === 'Reset to default');

            expect(reset.disabled, 'the shipped arrangement has nothing to reset').toBe(true);

            await workspace.workspaceSet.commit(MAIN, [{operation: 'setItemPinned', itemId: 'commits', pinned: false}]);
            await workspace.refreshPromise;

            expect(workspace.getState('dock.perspective').modified, 'the engine sees the pin flip').toBe(true);
            expect(reset.disabled, 'the bar follows the committed departure').toBe(false);

            await TransactionManager.undo({groupId: binding.groupId});
            await workspace.refreshPromise;

            expect(reset.disabled, 'undo returns the shipped arrangement').toBe(true)
        } finally {
            workspace.destroy();
            TransactionManager.retireGroup(binding.groupId)
        }
    })
});

test.describe('Workstation reset to the shipped arrangement (#18553)', () => {
    const MAIN = Workspace.MAIN_WORKSPACE_ID;

    /**
     * The engine's published departure from `shipped`, read once this host's projection settles.
     * @param {Neo.dashboard.dock.Workspace} workspace
     * @returns {Promise<Boolean>}
     */
    const departed = async workspace => {
        await workspace.refreshPromise;
        return workspace.getState('dock.perspective').modified
    };

    // `WorkspaceSet.write` refuses without a bound Group, and reset is a Group write by design — so
    // the binding is a precondition of the arm, not scaffolding around it.
    test.beforeEach(() => {
        TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: 'main'})
    });

    test.afterEach(() => {
        let bound;
        while ((bound = TransactionManager.findByWindow(Neo.config.windowId))) {
            TransactionManager.retireGroup(bound.groupId)
        }
    });

    test('reset restores the shipped document through the Group, and undo reaches past it', async () => {
        const workspace = Neo.create(Workspace, {windowId: Neo.config.windowId}),
              groupId   = workspace.topologyGroupId;

        TransactionManager.setHistoryDepth({groupId, depth: 5});

        try {
            // A REAL committed mutation rather than a hand-fed document: reset has to undo what the
            // Group actually holds, and a fixture built from my own reconstruction could only
            // confirm that reconstruction.
            await workspace.workspaceSet.commit(MAIN, [
                {operation: 'resizeSplit', splitNodeId: 'split-main', sizes: [0.25, 0.75]}
            ]);

            expect(await departed(workspace), 'departed after one committed operation').toBe(true);

            const result = await workspace.resetTopology();

            expect(result.errors, 'the reset commit is accepted').toEqual([]);
            expect(result.reset).toBe(true);

            // The Group mints the transactionId. Its presence is what separates this from
            // `TourController`'s `workspace.dockModel = …` assignment, which fires no commit event —
            // so `TopologyLibrary`'s `commit: data => this.persistCurrent()` never runs and the OLD
            // topology stays in IndexedDB to return on the next reload. That is AC-5's failure mode
            // sitting in this repo as the nearest copyable precedent.
            expect(typeof result.transactionId, 'it went through the Group, not a field write').toBe('string');

            expect(workspace.getDockTopologyWorkspaces()[MAIN].nodes['split-main'].sizes,
                'the shipped sizes are back').toEqual([0.6, 0.4]);
            expect(await departed(workspace), 'and the perspective departure clears').toBe(false);

            // AC-4's mechanism, MEASURED rather than argued. `WorkspaceSet.write` defaults to
            // `cursorAction: 'append'` and `commitDockTopologyWorkspaces` does not override it, so a
            // reset lands as one ordinary history row and undo reverses it exactly as it reverses a
            // dragged splitter. That is why this control carries no confirmation ceremony: the
            // AC's stated rationale — "an undo control that no longer reaches past it" — does not
            // hold for this shape, and a dialog would guard nothing.
            await TransactionManager.undo({groupId});

            expect(workspace.getDockTopologyWorkspaces()[MAIN].nodes['split-main'].sizes,
                'undo reaches past the reset and returns the arrangement it replaced').toEqual([0.25, 0.75]);
            expect(await departed(workspace),
                'the perspective follows undo because it is a comparison, not a flag').toBe(true)
        } finally {
            workspace.destroy()
        }
    });

    test('a second workspace survives the reset', async () => {
        // The popup carries its OWN small document rather than a clone of the shipped one: item ids
        // are unique across the whole keyed topology, so cloning `initialDocument` into a second key
        // is refused by the engine — and rightly, since a torn-out pane MOVES rather than copies.
        const workspace = Neo.create(Workspace, {
            initialTopology: {workspaces: {
                [MAIN]   : WorkspaceDocument.clone(initialDocument),
                'popup-a': {
                    schema: 'neo.dock.zone.v1', root: 'popup-tabs',
                    items : {'popup-pane': {reference: 'popup-pane'}},
                    nodes : {'popup-tabs': {type: 'tabs', items: ['popup-pane'], activeItemId: 'popup-pane'}}
                }
            }},
            windowId: Neo.config.windowId
        });

        try {
            await workspace.workspaceSet.commit(MAIN, [
                {operation: 'resizeSplit', splitNodeId: 'split-main', sizes: [0.25, 0.75]}
            ]);

            expect(workspace.workspaceSet.has('popup-a')).toBe(true);
            expect(await departed(workspace), 'and main departed').toBe(true);

            const result = await workspace.resetTopology();

            expect(result.errors, 'the commit is accepted').toEqual([]);

            // Every participant is RETAINED. Unregistering one would happen outside the transaction,
            // so undo could not restore it — see the transferred-pane arm, which is where that
            // actually bites.
            expect(workspace.workspaceSet.has('popup-a'), 'the extra participant survives').toBe(true);

            expect(await departed(workspace), 'main is back at the shipped arrangement').toBe(false)
        } finally {
            workspace.destroy()
        }
    });

    test('the reset re-seeds the persisted record, so it cannot come back on the next reload', async () => {
        // AC-5, and the whole reason reset commits through the Group. Persistence is commit-driven —
        // `TopologyLibrary.attachGroup` registers `commit: data => this.persistCurrent()` — so a
        // reset that wrote `dockModel` directly would fire no commit, leave the OLD topology in
        // storage, and hand it back on the next reload. Asserted against a real attached library
        // with a spy adapter rather than inferred from the commit path.
        const writes  = [],
              library = Neo.create(TopologyLibrary, {persistenceAdapter: {
                  read : async () => null,
                  write: topology => {writes.push(topology); return Promise.resolve(true)}
              }}),
              workspace = Neo.create(Workspace, {topologyLibrary: library, windowId: Neo.config.windowId});

        try {
            expect(workspace.attachTopologyLibrary(), 'the library is attached to the Group').toBe(true);

            await workspace.workspaceSet.commit(MAIN, [
                {operation: 'resizeSplit', splitNodeId: 'split-main', sizes: [0.25, 0.75]}
            ]);

            const writesBeforeReset = writes.length;

            expect(writesBeforeReset, 'the ordinary commit already persisted').toBeGreaterThan(0);

            await workspace.resetTopology();

            expect(writes.length, 'the reset persisted too — it is not a silent live-only change')
                .toBeGreaterThan(writesBeforeReset);
            expect(library.resolve().topology.workspaces[MAIN].nodes['split-main'].sizes,
                're-seeded with the shipped arrangement, not left holding the old one').toEqual([0.6, 0.4])
        } finally {
            workspace.destroy();
            library.destroy()
        }
    });

    test('a pane TRANSFERRED out of the shipped arrangement does not come back owned twice', async () => {
        // @neo-gpt-emmy's review finding, and the arm my own fixture could not produce. The other
        // multi-key arm gives the popup a NEW item (`popup-pane`), which no shipped document ever
        // owned — so it proves the keyed-count branch and is structurally incapable of catching
        // duplication. The hard shape is a pane that MOVED: `initialDocument` still lists it, so
        // restoring the whole document beside a popup that now holds it makes it owned twice,
        // `Persistence` refuses the capture, and the reset reports success while being unpersistable.
        const moved = Operations.transferItem(
            WorkspaceDocument.clone(initialDocument),
            {schema: 'neo.dock.zone.v1', root: 'popup-tabs', items: {}, nodes: {'popup-tabs': {type: 'tabs', items: [], activeItemId: null}}},
            {itemId: 'queues', sourceWorkspaceId: MAIN, targetWorkspaceId: 'popup-a',
             target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}}
        );

        expect(moved.errors, 'the transfer fixture must itself commit').toEqual([]);

        const writes  = [],
              library = Neo.create(TopologyLibrary, {persistenceAdapter: {
                  read : async () => null,
                  write: topology => {writes.push(topology); return Promise.resolve(true)}
              }}),
              workspace = Neo.create(Workspace, {
                  initialTopology: {workspaces: {[MAIN]: moved.sourceDocument, 'popup-a': moved.targetDocument}},
                  topologyLibrary: library,
                  windowId       : Neo.config.windowId
              });

        try {
            expect(workspace.attachTopologyLibrary(), 'the library is attached').toBe(true);
            TransactionManager.setHistoryDepth({groupId: workspace.topologyGroupId, depth: 5});

            const writesBefore = writes.length;
            const result       = await workspace.resetTopology();

            expect(result.errors, 'the reset commit is accepted').toEqual([]);

            // The assertion that fails before the fix: `queues` must have exactly ONE owner across
            // the whole keyed topology, whatever reset decided to do about the standing window.
            const owners = Object.entries(workspace.getDockTopologyWorkspaces())
                .filter(([, document]) => Object.hasOwn(document?.items ?? {}, 'queues'))
                .map(([key]) => key);

            expect(owners, 'exactly one workspace owns the transferred pane after a reset').toHaveLength(1);

            // …and the consequence that makes it more than a purity check: an invalid keyed topology
            // cannot be captured, so a reset reporting success would silently never persist.
            const captured = Persistence.captureTopologyPerspective(workspace.getDockTopologyWorkspaces());

            expect(captured.errors, 'the reset result is persistable').toEqual([]);

            // Persistable is not persisted, and undo is the other half of the reset contract. Both
            // asserted here rather than inherited from the single-window arm, because the defect
            // this arm exists for was invisible to exactly that inheritance.
            expect(writes.length, 'the reset actually reached storage').toBeGreaterThan(writesBefore);
            expect(library.resolve().topology.workspaces[MAIN].items.queues, 'the pane is home in the stored record').toBeTruthy();

            await TransactionManager.undo({groupId: workspace.topologyGroupId});

            expect(await departed(workspace), 'undo reaches past the reset here too').toBe(true);

            // THE arm my first repair lacked, and the reason it shipped a worse defect than the one
            // it fixed. Retiring the popup happened OUTSIDE the transaction, so undo rolled main back
            // to a document whose pane lived in a workspace that no longer existed: `queues` ended up
            // owned by NOBODY. Asserting "modified === true" passed straight through that.
            const afterUndo = Object.entries(workspace.getDockTopologyWorkspaces())
                .filter(([, document]) => Object.hasOwn(document?.items ?? {}, 'queues'))
                .map(([key]) => key);

            expect(afterUndo, 'undo puts the transferred pane back in its window, not nowhere').toEqual(['popup-a'])
        } finally {
            workspace.destroy();
            library.destroy()
        }
    });

    test('reset waits for every bound participant host projection, not only the root one', async () => {
        // @neo-opus-vega's real-popup witness: documents correct at every step, the LIVE pane one
        // write behind and in the window its document had just left. Each host publishes its own
        // refresh, so awaiting only `me.refreshPromise` returns while the popup is still stale.
        //
        // Instrumented as a THENABLE rather than by timing. A first version asserted that reset had
        // not resolved yet, which cannot distinguish "waiting for the host" from "waiting for the
        // Group commit" — it passed with the await removed. This observes the dependency itself.
        const workspace = Neo.create(Workspace, {
            initialTopology: {workspaces: {
                [MAIN]   : WorkspaceDocument.clone(initialDocument),
                'popup-a': {
                    schema: 'neo.dock.zone.v1', root: 'popup-tabs',
                    items : {'popup-pane': {reference: 'popup-pane'}},
                    nodes : {'popup-tabs': {type: 'tabs', items: ['popup-pane'], activeItemId: 'popup-pane'}}
                }
            }},
            windowId: Neo.config.windowId
        });

        try {
            const host = workspace.getPopupStates().find(state => state.workspaceId === 'popup-a')?.host;

            expect(host, 'the fixture really registered a popup host').toBeTruthy();
            host.setSilent({windowId: workspace.windowId});

            let awaited = false;

            const settled = Promise.resolve();

            // `Promise.resolve(thenable)` calls `.then`, so this records whether the reset adopted
            // the host's refresh at all — a fact, not a race.
            host.refreshPromise = {then: (...args) => {awaited = true; return settled.then(...args)}};

            const result = await workspace.resetTopology();

            expect(result.errors, 'the reset itself succeeds').toEqual([]);
            expect(awaited, 'the popup host projection was awaited, not skipped').toBe(true)
        } finally {
            workspace.destroy()
        }
    });

    test('a reclaimed pane comes home to THIS window, not only to this window\'s document', async () => {
        // This arm passed the first time it ran, before any repair existed — it pins a property that
        // already held, and it is recorded as such so nobody reads it as a receipt for a fix.
        //
        // It was written to red on a prediction of mine: that a reclaim across a window boundary had
        // no carrier for the live pane, tear-out having `capturePane`/`adoptPane` and a cross-window
        // drag the drag proxy. It passed instead, because `Container.base#add` sets `{parentId,
        // windowId}` on the moved item and forces `mounted = false` across a window boundary, so the
        // commit's own projection brings the component home unaided.
        //
        // A real-window poll later confirmed the same thing end to end — the same instance home in
        // the destination at +360 ms, the document having moved at +32 ms. So the green here was
        // never a boundary around a defect elsewhere; it was the answer. The lesson worth keeping
        // beside the arm: a single snapshot taken after the document settles cannot distinguish a
        // lost pane from one still in transit, and the assertion that can is embodiment — the
        // `windowId` flip plus the destination DOM — never the document.
        const VESSEL = 'vessel-window',
              moved  = Operations.transferItem(
                  WorkspaceDocument.clone(initialDocument),
                  {schema: 'neo.dock.zone.v1', root: 'popup-tabs', items: {}, nodes: {'popup-tabs': {type: 'tabs', items: [], activeItemId: null}}},
                  {itemId: 'queues', sourceWorkspaceId: MAIN, targetWorkspaceId: 'popup-a',
                   target: {operation: 'addTab', tabsNodeId: 'popup-tabs'}}
              );

        expect(moved.errors, 'the transfer fixture must itself commit').toEqual([]);

        const previousApp = Neo.apps[VESSEL],
              vesselMain  = Neo.create(Container, {windowId: VESSEL}),
              workspace   = Neo.create(Workspace, {
                  initialTopology: {workspaces: {[MAIN]: moved.sourceDocument, 'popup-a': moved.targetDocument}},
                  windowId       : Neo.config.windowId
              });

        Neo.apps[VESSEL] = {mainView: vesselMain};

        try {
            TransactionManager.setHistoryDepth({groupId: workspace.topologyGroupId, depth: 5});

            // The hard shape needs BOTH halves. A live pane embodied in a registered foreign window
            // is only half of it: without a popup host owning that document there is one projection,
            // and a single projection carries the pane home through `Container.add` on its own. The
            // witness had two — the vessel's host projects the same item — so the fixture registers
            // the host as well, or it measures a state the real app never reaches.
            const state = registerPopupState(workspace, 'popup-a', {
                document: moved.targetDocument, itemId: 'queues', windowId: VESSEL
            });

            expect(state.host, 'the fixture really registered a competing popup host').toBeTruthy();

            const pane = workspace.resolvePane('queues', initialDocument.items.queues);

            vesselMain.add(pane);

            expect(vesselMain.items, 'the fixture really embodied the pane in the vessel window').toContain(pane);
            expect(pane.windowId, 'and the pane really belongs to that window').toBe(VESSEL);

            const result = await workspace.resetTopology();

            expect(result.errors, 'the reset commit is accepted').toEqual([]);
            expect(workspace.getDockTopologyWorkspaces()[MAIN].items.queues, 'the document reclaimed it').toBeTruthy();

            // The two facts the document tier cannot carry. `not.toContain` alone would also pass on
            // a pane that was DESTROYED rather than moved, which is the opposite of coming home — so
            // liveness is asserted first and the window claim is about a component that still exists.
            expect(pane.isDestroyed, 'the pane came home alive, it was not replaced').toBeFalsy();
            expect(vesselMain.items, 'the live pane left the vessel window').not.toContain(pane);
            expect(pane.windowId, 'the live pane belongs to the window its document now names').toBe(Neo.config.windowId)
        } finally {
            workspace.destroy();
            vesselMain.destroy();
            previousApp === undefined ? delete Neo.apps[VESSEL] : Neo.apps[VESSEL] = previousApp
        }
    });

    test('reset names its own refusal when no main workspace is registered', async () => {
        // Not a defensive guard. With no main entry to replace, the commit would ADD a key and be
        // refused by the seam for naming something unregistered — so refusing here reports the
        // actual cause instead of the seam's generic shape.
        const result = await Workspace.prototype.resetTopology.call({
            getDockTopologyWorkspaces: () => ({'popup-a': WorkspaceDocument.clone(initialDocument)})
        });

        expect(result).toEqual({errors: ['the main workspace is not registered'], reset: false, transactionId: null})
    })
});

test.describe('Workstation rail reveal extent', () => {
    test('a railed pane resolves its owning edge extent, not the fail-soft null', () => {
        expect(initialDocument.items.graph.autoHidden,     'graph is railed in the shipped document').toBe(true);
        expect(initialDocument.items.inspector.autoHidden, 'inspector is railed too').toBe(true);

        // Railing is derived at projection time, so the committed document still lists each railed
        // pane in its tabs node, and the resolver answers the owning edge, never a nested split share.
        expect(DockLayoutAdapter.resolveRevealExtent(initialDocument, 'graph'),     'the left edge').toBeCloseTo(0.11);
        expect(DockLayoutAdapter.resolveRevealExtent(initialDocument, 'inspector'), 'the bottom edge').toBeCloseTo(0.17)
    })
});

test.describe('a released vessel retires its native park (prototype-call)', () => {
    // A titlebar drop parks its vessel, and the coordinator's committed terminal disposes the park. A
    // return that closes the vessel when main adopts releases the window first, which clears that
    // terminal's candidate: the release has to retire the park, or the next titlebar drop is refused.
    const parked = itemId => {
        const park = Neo.create(VesselPark, {disposeVessel: () => true, parkVessel: () => true, reshowVessel: () => true});

        expect(park.onConversionIn({itemId, windowName: `tearout-${itemId}`, workspaceKey: `workstation-vessel:${itemId}`})).toBe(true);
        return park
    };

    test('the release of the parked vessel\'s window retires the park, so the next titlebar drop parks', () => {
        const park = parked('commits');

        Workspace.prototype.retireReleasedPark.call({nativeVesselParkHandlers: park, resolveTearOutVessel: () => null},
            {windowId: 'commits-window', workspaceKey: 'workstation-vessel:commits'});

        expect(park.parkedVessel).toBeNull();
        expect(park.onConversionIn({itemId: 'alerts', windowName: 'tearout-alerts'}), 'the second vessel parks').toBe(true)
    });

    test('a vessel matched by its window id retires too, and another window\'s release leaves the park alone', () => {
        const park = parked('metrics'),
              host = {nativeVesselParkHandlers: park, resolveTearOutVessel: itemId => ({itemId, windowId: 'metrics-window'})};

        Workspace.prototype.retireReleasedPark.call(host, {windowId: 'feed-window', workspaceKey: 'workstation-vessel:feed'});
        expect(park.parkedVessel?.itemId, 'an unrelated release').toBe('metrics');

        Workspace.prototype.retireReleasedPark.call(host, {windowId: 'metrics-window', workspaceKey: 'workstation-vessel:stack'});
        expect(park.parkedVessel).toBeNull()
    })
});

test.describe('Workstation statusModule seam (#20264)', () => {
    class CustomStatus extends Component {
        static config = {
            className: 'Test.Workstation.StatusModule.CustomStatus',
            reference: 'status-bar'
        }
    }
    CustomStatus = Neo.setupClass(CustomStatus);

    class SubWorkspace extends Workspace {
        static config = {
            className   : 'Test.Workstation.StatusModule.SubWorkspace',
            statusModule: CustomStatus
        }
    }
    SubWorkspace = Neo.setupClass(SubWorkspace);

    test('statusModule defaults to StatusComponent and a subclass or config naming its own module gets that class in the controls row', () => {
        expect(Workspace.prototype.statusModule).toBe(StatusComponent);

        const defaultWorkspace = Neo.create(Workspace, {windowId: Neo.config.windowId}),
              subWorkspace     = Neo.create(SubWorkspace, {windowId: Neo.config.windowId}),
              configWorkspace  = Neo.create(Workspace, {statusModule: CustomStatus, windowId: Neo.config.windowId});

        try {
            expect(defaultWorkspace.items[1].items[0]).toBeInstanceOf(StatusComponent);
            expect(subWorkspace.items[1].items[0]).toBeInstanceOf(CustomStatus);
            expect(configWorkspace.items[1].items[0]).toBeInstanceOf(CustomStatus)
        } finally {
            defaultWorkspace.destroy();
            subWorkspace.destroy();
            configWorkspace.destroy()
        }
    })
});

test.describe('Workstation refused popup open guidance (#19537)', () => {
    test.beforeEach(() => {
        TransactionManager.bind({windowId: Neo.config.windowId, workspaceKey: 'main'})
    });

    test.afterEach(() => {
        let bound;

        while ((bound = TransactionManager.findByWindow(Neo.config.windowId))) {
            TransactionManager.retireGroup(bound.groupId)
        }
    });

    const windowMetrics = () => ({
        innerHeight: 700,
        innerWidth : 1200,
        outerHeight: 760,
        outerWidth : 1200,
        screen     : {availHeight: 1080, availLeft: 0, availTop: 0, availWidth: 1920},
        screenLeft : 10,
        screenTop  : 20
    });

    const browserBootstrap = () => ({
        defaultTheme: 'neo-theme-neo-dark',
        schemes     : {
            'neo-theme-neo-dark' : 'dark',
            'neo-theme-neo-light': 'light'
        },
        shell: false
    });

    test('refused drag tear-out and explicit pop-out show non-modal guidance without mutating the document, deduplicate repeated refusals, and clear on a subsequent granted open', async () => {
        const
            workspace          = Neo.create(Workspace, {theme: 'neo-theme-neo-dark', windowId: Neo.config.windowId}),
            originalGetByPath  = Neo.Main.getByPath,
            originalWindowData = Neo.Main.getWindowData,
            originalWindowOpen = Neo.Main.windowOpen,
            snapshotBefore     = WorkspaceDocument.clone(workspace.dockModel),
            dragEvents         = [],
            sortZone           = {
                endWindowDrag  : () => dragEvents.push('end'),
                startWindowDrag: () => dragEvents.push('start'),
                windowId       : workspace.windowId
            };
        let allowOpen = false;

        Neo.Main.getWindowData = async () => windowMetrics();
        Neo.Main.getByPath     = async () => browserBootstrap();
        Neo.Main.windowOpen    = async () => allowOpen;

        try {
            const
                guidance = workspace.getReference('popup-guidance'),
                host     = workspace.getReference('dock-host'),
                provider = workspace.getStateProvider(),
                chrome   = readTabChrome(workspace),
                heavyTab = chrome.get('heavy-tabs').tab;

            expect(guidance.hidden).toBe(true);
            expect(guidance.floating).toBe(false);
            expect(guidance.role).toBe('status');
            expect(workspace.popupRefusalGuidance).toEqual({message: null, visible: false});

            const dragAdmitted = await workspace.onDockTearOutExit({
                itemId    : 'alerts',
                proxyRect : {height: 36, width: 140, x: 40, y: 60},
                sortZone,
                sourceRect: {height: 320, width: 480, x: 40, y: 60}
            });

            expect(dragAdmitted).toBe(false);
            expect(workspace.lastVesselOpen).toMatchObject({itemId: 'alerts', stage: 'windowOpen-false'});
            expect(dragEvents).toEqual(['end']);
            expect(workspace.tearOutHandlers.activeVessel).toBeNull();
            expect(workspace.dockModel).toEqual(snapshotBefore);
            expect(workspace.getPopupStates()).toEqual([]);
            expect(workspace.popupRefusalGuidance).toEqual({
                message: Workspace.POPUP_REFUSAL_MESSAGE,
                visible: true
            });
            expect(provider.getData('popupGuidance')).toEqual({
                message: Workspace.POPUP_REFUSAL_MESSAGE,
                visible: true
            });
            expect(guidance.hidden).toBe(false);
            expect(guidance.text).toBe(Workspace.POPUP_REFUSAL_MESSAGE);

            const popOutResult = await workspace.onDockHeaderAction({
                action      : 'pop-out',
                dockNodeId  : 'heavy-tabs',
                tabContainer: heavyTab
            });

            expect(popOutResult).toEqual({
                document: snapshotBefore,
                errors  : ['Dock pop-out was refused by the host vessel seam']
            });
            expect(workspace.dockModel).toEqual(snapshotBefore);
            expect(host.items.filter(item => item.reference === 'popup-guidance')).toHaveLength(1);
            expect(guidance.hidden).toBe(false);
            expect(guidance.text).toBe(Workspace.POPUP_REFUSAL_MESSAGE);

            workspace.revealRailItem('graph');
            const railResult = await workspace.popOutRailItem('graph');

            expect(railResult).toEqual({
                document: snapshotBefore,
                errors  : ['Dock pop-out was refused by the host vessel seam']
            });
            expect(workspace.findDockRail('graph').revealMachine.revealedItemId).toBe('graph');

            allowOpen = true;
            dragEvents.length = 0;

            const retryAdmitted = await workspace.onDockTearOutExit({
                itemId    : 'alerts',
                proxyRect : {height: 36, width: 140, x: 40, y: 60},
                sortZone,
                sourceRect: {height: 320, width: 480, x: 40, y: 60}
            });

            expect(retryAdmitted).toBe(true);
            expect(workspace.lastVesselOpen).toMatchObject({itemId: 'alerts', stage: 'granted'});
            expect(dragEvents).toEqual(['start']);
            expect(workspace.popupRefusalGuidance).toEqual({message: null, visible: false});
            expect(provider.getData('popupGuidance')).toEqual({message: null, visible: false});
            expect(guidance.hidden).toBe(true);
            expect(guidance.text).toBe('')
        } finally {
            Neo.Main.getByPath     = originalGetByPath;
            Neo.Main.getWindowData = originalWindowData;
            Neo.Main.windowOpen    = originalWindowOpen;
            workspace.destroy()
        }
    });

    test('Electron shells, thrown errors, stale generations, and close refusals never emit browser popup-setting guidance or query window-management', async () => {
        const
            workspace          = Neo.create(Workspace, {theme: 'neo-theme-neo-dark', windowId: Neo.config.windowId}),
            originalGetByPath  = Neo.Main.getByPath,
            originalWindowData = Neo.Main.getWindowData,
            originalWindowOpen = Neo.Main.windowOpen,
            originalClose      = Neo.Main.windowClose,
            getByPathCalls     = [];
        let bootstrapReply = browserBootstrap(),
            winDataReply   = windowMetrics(),
            openBehavior   = () => false;

        Neo.Main.getWindowData = async () => winDataReply;
        Neo.Main.getByPath     = async data => {
            getByPathCalls.push(data.path);
            return bootstrapReply()
        };
        Neo.Main.windowOpen    = async () => openBehavior();
        Neo.Main.windowClose   = async () => false;

        try {
            const guidance = workspace.getReference('popup-guidance');

            for (const shellBootstrap of [
                () => ({...browserBootstrap(), shell: true}),
                () => ({...browserBootstrap(), shell: 'electron'}),
                () => ({...browserBootstrap(), neoShell: {}}),
                () => ({...browserBootstrap(), userAgent: 'Mozilla/5.0 Electron/35.1.0'})
            ]) {
                bootstrapReply = shellBootstrap;

                const opened = await workspace.openTearOutVessel({
                    itemId   : 'alerts',
                    proxyRect: {height: 320, width: 480, x: 40, y: 60}
                });

                expect(opened).toBeNull();
                expect(workspace.lastVesselOpen.stage).toBe('windowOpen-false');
                expect(workspace.popupRefusalGuidance).toEqual({message: null, visible: false});
                expect(guidance.hidden).toBe(true)
            }

            bootstrapReply = () => {
                throw new Error('WorkstationBootstrap unavailable')
            };

            expect(await workspace.openTearOutVessel({
                itemId   : 'alerts',
                proxyRect: {height: 320, width: 480, x: 40, y: 60}
            })).toBeNull();
            expect(workspace.lastVesselOpen.stage).toBe('threw');
            expect(workspace.popupRefusalGuidance).toEqual({message: null, visible: false});
            expect(guidance.hidden).toBe(true);

            workspace.nativeWindows.sources.get(workspace.id).connections.set('workstation-vessel:alerts', {
                generationToken: 'lineage-2',
                itemId         : 'alerts',
                windowId       : 'tear-live',
                windowName     : 'tearout-alerts',
                workspaceKey   : 'workstation-vessel:alerts'
            });

            await expect(workspace.closeTearOutVessel({
                generationToken: 'lineage-1',
                itemId         : 'alerts',
                windowName     : 'tearout-alerts'
            })).resolves.toBe(false);
            expect(workspace.lastTearOutClose.stage).toBe('identity-refused');
            expect(guidance.hidden).toBe(true);

            await expect(workspace.closeTearOutVessel({
                generationToken: 'lineage-2',
                itemId         : 'alerts',
                windowName     : 'tearout-alerts'
            })).resolves.toBe(false);
            expect(workspace.lastTearOutClose.stage).toBe('platform-refused');
            expect(guidance.hidden).toBe(true);

            expect(getByPathCalls.every(path => path === 'WorkstationBootstrap')).toBe(true)
        } finally {
            Neo.Main.getByPath     = originalGetByPath;
            Neo.Main.getWindowData = originalWindowData;
            Neo.Main.windowOpen    = originalWindowOpen;
            Neo.Main.windowClose   = originalClose;
            workspace.destroy()
        }
    })
});
