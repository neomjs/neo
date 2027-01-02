import Component from '../../../src/component/Base.mjs';
import Neo       from '../../../src/Neo.mjs';
import Viewport  from '../../../src/container/Viewport.mjs';

/**
 * @summary Cross-window drag safety verification harness — verification-only, not a product demo.
 *
 * The dock product example is single-workspace, so it cannot produce the two-window cross-window
 * safety witness. This harness composes the exact `DockCrossWindowParticipation` cross-window scenario
 * (a registered remote target + a real `DockTabSortZone` source in the same `sortGroup`, the REAL
 * `DragCoordinator` + executor) that the unit spec drives in Node — but here it runs in a REAL
 * browser App-Worker, and it runs the FIRST gesture COLD: the source zone is created and dragged
 * without ever awaiting `resolveDragCoordinator` or sleeping, so the drop depends entirely on
 * `construct()` binding the already-instantiated `DragCoordinator` synchronously before the first
 * move. It stamps the outcome (`transferCount` / `dropFires` / `remoteDropCommitted` /
 * `coordinatorWarmed` / `coordinatorWarmAtGesture` / `pass`) onto the `#witness-result` DOM node
 * as data-attributes for an e2e to read via `page.evaluate` — the L3 receipt.
 * The node's text is the whole result, which also records where the transfer is decided: the
 * coordinator's warmth at the first move, its claim decisions, the engaged target and the preview at
 * the release.
 * @class Neo.examples.dashboard.crossWindowWitness.Harness
 * @extends Neo.container.Viewport
 */
class Harness extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.crossWindowWitness.Harness'
         * @protected
         */
        className: 'Neo.examples.dashboard.crossWindowWitness.Harness',
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : Component,
            id       : 'witness-result',
            reference: 'result',
            vdom     : {'data-status': 'running', style: {font: '16px monospace', padding: '20px', whiteSpace: 'pre-wrap'}, text: 'running the #15065 cross-window witness…'}
        }],
        /**
         * @member {Object} layout={ntype:'fit'}
         */
        layout: {ntype: 'fit'}
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.runWitness().catch(error => this.report({pass: false, error: error?.message || String(error), stack: error?.stack}))
    }

    /**
     * Stamps the witness outcome onto the `#witness-result` DOM node as data-attributes an e2e reads.
     * @param {Object} results
     */
    report(results) {
        let el = this.getReference('result');

        // top-level property so an e2e reads it via the Neural Link (`findInstances`) without
        // depending on the mainView being mounted
        this.witnessResult = results;

        el.vdom['data-status']                      = 'done';
        el.vdom['data-pass']                        = String(results.pass === true);
        el.vdom['data-transfer-count']              = String(results.transferCount ?? '');
        el.vdom['data-drop-fires']                  = String(results.dropFires ?? '');
        el.vdom['data-remote-committed']            = String(results.remoteDropCommitted ?? '');
        el.vdom['data-coordinator-warmed']          = String(results.coordinatorWarmed ?? '');
        el.vdom['data-coordinator-warm-at-gesture'] = String(results.coordinatorWarmAtGesture ?? '');
        el.vdom['data-foreign-previews']            = String(results.foreignPreviews ?? '');
        el.vdom['data-foreign-transfers']           = String(results.foreignTransfers ?? '');
        el.vdom['data-foreign-proxy-hidden']        = String(results.foreignProxyHidden ?? '');
        el.vdom['data-foreign-docs-intact']         = String(results.foreignDocsIntact ?? '');
        el.vdom.text                                = JSON.stringify(results, null, 2);
        el.update()
    }

    /**
     * Runs the cross-window transfer COLD (no `resolveDragCoordinator` await) and reports the result.
     */
    async runWitness() {
        let me              = this,
            Rectangle       = (await import('../../../src/util/Rectangle.mjs')).default,
            WindowManager   = (await import('../../../src/manager/Window.mjs')).default,
            Participation   = (await import('../../../src/dashboard/dock/window/Participation.mjs')).default,
            DockTabSortZone = (await import('../../../src/dashboard/dock/interaction/TabSortZone.mjs')).default,
            // read-only: the coordinator's decisions go into the result. Participation's static imports
            // loaded this module already, so reading it warms nothing the cold gesture depends on
            DragCoordinator = (await import('../../../src/manager/DragCoordinator.mjs')).default,
            sourceDoc       = () => ({
                schema: 'neo.dock.zone.v1', root: 'root',
                items : {strategy: {title: 'Strategy'}, terminal: {title: 'Terminal'}},
                nodes : {root: {type: 'edge-zone', zones: {center: {nodeId: 'main-tabs'}, right: {nodeId: 'side-tabs'}}}, 'main-tabs': {type: 'tabs', items: ['strategy'], activeItemId: 'strategy'}, 'side-tabs': {type: 'tabs', items: ['terminal'], activeItemId: 'terminal'}}
            }),
            targetDoc       = () => ({
                schema: 'neo.dock.zone.v1', root: 'root',
                items : {alpha: {title: 'Alpha'}},
                nodes : {root: {type: 'edge-zone', zones: {center: {nodeId: 'main-tabs'}}}, 'main-tabs': {type: 'tabs', items: ['alpha'], activeItemId: 'alpha'}}
            }),
            transfers       = [],
            fires           = [],
            participation, sourceParticipation, foreign, foreignDocs, foreignSnap, foreignParticipations, zone,
            coordinatorWarmAtGesture, traceStart, foreignProxyHidden, engagedTarget, previewAtRelease, claims,
            dropFires, foreignDocsIntact, foreignUntouched, results;

        WindowManager.register({id: 'cw-win-a', innerRect: new Rectangle(0, 0, 800, 600),    outerRect: new Rectangle(0, 0, 800, 600)});
        WindowManager.register({id: 'cw-win-b', innerRect: new Rectangle(1000, 0, 800, 600), outerRect: new Rectangle(1000, 0, 800, 600)});

        // registered remote target in window B — no dragCoordinator injected → the REAL singleton
        participation = Neo.create(Participation, {
            commitLocal       : () => { throw new Error('a remote drop must never ride the local seam') },
            commitTransfer    : published => transfers.push(published),
            getDocument       : () => targetDoc(),
            getForeignDocument: workspaceId => workspaceId === 'A' ? sourceDoc() : null,
            hitTest           : () => true,
            previewFor        : payload => ({itemId: payload.draggedItem.dockItemId, placement: {kind: 'tab-into'}}),
            previewToOperation: preview => ({operation: 'addTab', itemId: preview.itemId, tabsNodeId: 'main-tabs'}),
            resolveOwnershipId: () => 'cw-group',
            sortGroup         : 'cw-witness',
            windowId          : 'cw-win-b',
            workspaceId       : 'B'
        });

        // window A's own registered surface: the source zone below drags under ITS ownership (docking design record §2.3),
        // exactly as a dock window's header drags under the participation its workspace registered
        sourceParticipation = Neo.create(Participation, {
            getDocument       : () => sourceDoc(),
            resolveOwnershipId: () => 'cw-group',
            sortGroup         : 'cw-witness',
            windowId          : 'cw-win-a',
            workspaceId       : 'A'
        });

        // A SECOND root on the same heap, with the same bare workspace ids 'A' and 'B' but its own commit
        // authority. Its windows sit below root A's; the gesture crosses its popup before it reaches the
        // real target, and nothing here may preview, stage or commit (docking design record §2.3).
        foreign     = {previews: 0, transfers: 0, localCommits: 0};
        foreignDocs = {A: sourceDoc(), B: targetDoc()};
        foreignSnap = JSON.stringify(foreignDocs);

        WindowManager.register({id: 'cw-root-b-main',  innerRect: new Rectangle(0, 700, 800, 600),    outerRect: new Rectangle(0, 700, 800, 600)});
        WindowManager.register({id: 'cw-root-b-popup', innerRect: new Rectangle(1000, 700, 800, 600), outerRect: new Rectangle(1000, 700, 800, 600)});

        foreignParticipations = [['A', 'cw-root-b-main'], ['B', 'cw-root-b-popup']].map(([workspaceId, windowId]) => Neo.create(Participation, {
            commitLocal       : () => { foreign.localCommits++; return null },
            commitTransfer    : () => { foreign.transfers++; return true },
            getDocument       : () => foreignDocs[workspaceId],
            getForeignDocument: id => foreignDocs[id] ?? null,
            hitTest           : () => true,
            previewFor        : payload => { foreign.previews++; return {itemId: payload.draggedItem.dockItemId, placement: {kind: 'tab-into'}} },
            previewToOperation: preview => ({operation: 'addTab', itemId: preview.itemId, tabsNodeId: 'main-tabs'}),
            resolveOwnershipId: () => 'cw-group-b',
            sortGroup         : 'cw-witness',
            windowId,
            workspaceId
        }));

        // COLD source zone in window A — construct() kicks off the coordinator preload; we NEVER await it
        zone = Neo.create(DockTabSortZone, {
            dockItemIds     : ['terminal'],
            dockSourceNodeId: 'side-tabs',
            dockWorkspaceId : 'A',
            owner           : {addDomListeners: () => {}, cls: [], dragResortable: false, items: [], on: () => {}, removeCls: () => {}, removeDomListeners: () => {}, style: {}, un: () => {}, up: () => ({fire: (name, data) => fires.push([name, data])})},
            sortGroup       : 'cw-witness',
            windowId        : 'cw-win-a'
        });

        zone.dragComponent = {id: 'tab-proxy', dockItemId: 'terminal', dockSourceOwnershipId: 'cw-group', dockSourceWorkspaceId: 'A'};
        zone.dragProxy     = {destroy: () => {}, hidden: false, id: 'tab-proxy'};
        zone.startIndex    = 0;

        // Read immediately after construct() — zero awaits, zero fixed sleep — so the witness
        // proves synchronous coordinator binding before the first move. The witness is its App
        // Worker's only gesture, so the claim decisions from here on are this gesture's.
        coordinatorWarmAtGesture = !!zone.dragCoordinator;
        traceStart               = DragCoordinator.claimTrace.length;

        // ONE gesture: first over the other root's popup (same bare id 'B', another authority — must
        // preview nothing and hide no proxy), then over root A's own target, where it commits once.
        await zone.onDragMove({clientX: 60, clientY: 20, offsetX: 8, offsetY: 8, proxyRect: {width: 120, height: 32}, screenX: 1400, screenY: 1000});

        foreignProxyHidden = zone.dragProxy.hidden === true;

        await zone.onDragMove({clientX: 60, clientY: 20, offsetX: 8, offsetY: 8, proxyRect: {width: 120, height: 32}, screenX: 1400, screenY: 300});

        engagedTarget    = DragCoordinator.activeTargetZone?.windowId ?? null;
        previewAtRelease = participation.target?.currentPreview != null;

        await zone.processDragEnd({clientX: 60, clientY: 20});

        claims = DragCoordinator.claimTrace.slice(traceStart).map(({candidates, claimedStableId, outcome}) => ({
            outcome,
            claimedStableId,
            candidates: candidates.map(({accepts, intersects, skipped, windowId}) =>
                skipped ? `${windowId} skipped: ${skipped}` : `${windowId} intersects: ${intersects}, accepts: ${accepts}`)
        }));

        dropFires         = fires.filter(([name]) => name === 'dockCrossZoneDrop').length;
        foreignDocsIntact = JSON.stringify(foreignDocs) === foreignSnap;
        foreignUntouched  = foreign.previews === 0 && foreign.transfers === 0 && foreign.localCommits === 0 && !foreignProxyHidden && foreignDocsIntact;
        results           = {
            transferCount      : transfers.length,
            dropFires,
            remoteDropCommitted: zone.remoteDropCommitted,
            coordinatorWarmed  : coordinatorWarmAtGesture,
            foreignPreviews    : foreign.previews,
            foreignTransfers   : foreign.transfers + foreign.localCommits,
            foreignProxyHidden,
            foreignDocsIntact,
            coordinatorWarmAtGesture,
            engagedTarget,
            previewAtRelease,
            claims,
            pass               : transfers.length === 1 && dropFires === 0 && zone.remoteDropCommitted === false && coordinatorWarmAtGesture && foreignUntouched
        };

        participation.destroy();
        sourceParticipation.destroy();
        foreignParticipations.forEach(foreignParticipation => foreignParticipation.destroy());
        WindowManager.unregister(WindowManager.get('cw-root-b-main'));
        WindowManager.unregister(WindowManager.get('cw-root-b-popup'));
        zone.dragProxy = null;
        zone.destroy();
        WindowManager.unregister(WindowManager.get('cw-win-a'));
        WindowManager.unregister(WindowManager.get('cw-win-b'));

        me.report(results)
    }
}

export default Neo.setupClass(Harness);
