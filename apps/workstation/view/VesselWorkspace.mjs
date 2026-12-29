import DockWorkspace              from '../../../src/dashboard/dock/Workspace.mjs';
import NativeVesselTransaction    from '../../../src/dashboard/dock/window/NativeVesselTransaction.mjs';
import PopupWorkspace             from './PopupWorkspace.mjs';
import WorkstationParticipation   from '../window/Participation.mjs';
import DockDragAffordances        from '../../../src/dashboard/dock/interaction/DragAffordances.mjs';
import DockTabContainer           from '../../../src/dashboard/dock/interaction/TabContainer.mjs';
import Placement                  from '../../../src/dashboard/dock/window/Placement.mjs';
import CrossWindowGestureSnapshot from './CrossWindowGestureSnapshot.mjs';
import WorkspaceDocument          from '../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import Operations                 from '../../../src/dashboard/dock/model/Operations.mjs';
import StateProvider              from '../../../src/state/Provider.mjs';
import TransactionManager         from '../../../src/manager/Transaction.mjs';
import WindowManager              from '../../../src/manager/Window.mjs';
import WorkspaceSet               from '../../../src/dashboard/dock/window/WorkspaceSet.mjs';
import VesselEmbodiment           from '../../../src/dashboard/dock/window/VesselEmbodiment.mjs';
import VesselPark                 from '../../../src/dashboard/dock/window/VesselPark.mjs';
import VesselProxyEmbodiment      from '../../../src/dashboard/dock/window/VesselProxyEmbodiment.mjs';

/**
 * @summary Workstation's Group, popup and native-vessel lifecycle, independent of its pane presentation.
 * The root supplies its document, pane resolver and dock host. This base composes the existing engine
 * owners, preserves panes across window/projection changes, and retires those resources before the
 * root's content cleanup. Group membership remains the only workspace registry.
 * @class Workstation.view.VesselWorkspace
 * @extends Neo.dashboard.dock.Workspace
 */
class VesselWorkspace extends DockWorkspace {

    /**
     * The stable semantic identity of the main workspace document inside the cross-window
     * workspace set — a workspace is one dock-zone document owned by one container; windows are
     * render targets, never state owners.
     * @member {String} MAIN_WORKSPACE_ID='workstation-main'
     * @static
     */
    static MAIN_WORKSPACE_ID = 'workstation-main'

    /**
     * The DragCoordinator sort group every workstation dock zone registers under as a
     * cross-window drag source and target.
     * @member {String} CROSS_WINDOW_SORT_GROUP='workstation-cross-window'
     * @static
     */
    static CROSS_WINDOW_SORT_GROUP = 'workstation-cross-window'

    /**
     * @member {String} VESSEL_WORKSPACE_PREFIX='workstation-vessel:'
     * @static
     */
    static VESSEL_WORKSPACE_PREFIX = 'workstation-vessel:'

    /**
     * @summary Copy shown on the browser-hosted Workstation surface when `Neo.Main.windowOpen` refuses a popup.
     * @member {String} POPUP_REFUSAL_MESSAGE
     * @static
     */
    static POPUP_REFUSAL_MESSAGE = 'The browser could not open this window. Allow pop-ups for this site to use multi-window dragging and pop-out views.'

    /**
     * Returns one vessel's stable semantic workspace identity. Runtime window ids never enter it.
     * @param {String} itemId
     * @returns {String|null}
     * @static
     */
    static vesselWorkspaceId(itemId) {
        return typeof itemId === 'string' && itemId ? `${VesselWorkspace.VESSEL_WORKSPACE_PREFIX}${itemId}` : null
    }

    /**
     * @summary Uses the document's semantic key for native admission too.
     * @param {String} itemId
     * @returns {String}
     */
    tearOutWorkspaceKey(itemId) {
        return VesselWorkspace.vesselWorkspaceId(itemId)
    }

    /**
     * Returns the stable landing-tabs identity for one lazily seeded vessel document.
     * @param {String} itemId
     * @returns {String|null}
     * @static
     */
    static vesselTabsNodeId(itemId) {
        return typeof itemId === 'string' && itemId ? `workstation-vessel-tabs:${itemId}` : null
    }

    static config = {
        /** @member {String} className='Workstation.view.VesselWorkspace' */
        className: 'Workstation.view.VesselWorkspace',
        /**
         * Workstation's saved-home participation, declared as the module the engine façade composes
         * and re-binds; the main target's seams ride {@link #getDockParticipationConfig}.
         * @member {Object} dockParticipation={module: WorkstationParticipation}
         */
        dockParticipation: {module: WorkstationParticipation},
        /** @member {Neo.core.Base[]} mixins=[CrossWindowGestureSnapshot] Window observation stays on the instance. */
        mixins: [CrossWindowGestureSnapshot],
        /** @member {Number} dockHistoryDepth=50 Bounded Group history retained across window releases. */
        dockHistoryDepth: 50,
        /**
         * A torn-out vessel opens at the dragged pane's rendered size; a product that wants one
         * size for every vessel pins `{width, height}` here, in outer window pixels. Either way the
         * engine clamps to the screen and the popup floor (`Placement.resolveVesselSize`).
         * @member {Object|null} tearOutVesselSize=null
         */
        tearOutVesselSize: null,
        /** @member {Boolean} enableDockTearOutLifecycle=true The engine owns native admission and retirement. */
        enableDockTearOutLifecycle: true
    }

    /**
     * Retained tab bars whose CSS entry animation this host suppressed and has not restored yet —
     * added by {@link #getReconcileOptions}'s staging seam, restored and cleared by
     * {@link #afterRefreshDockWorkspace}. A refresh that a newer commit supersedes, or that fails,
     * skips that restore, so its bars stay owned here and the next refresh restores them after its
     * own animation window. A bar that already carried the class is never owned.
     * @member {Neo.toolbar.Base[]} animationSuppressedBars=[]
     * @protected
     */
    animationSuppressedBars = []

    /**
     * Validated cold-boot input. Every keyed semantic document exists before its render host mounts.
     * @member {Object|null} initialTopology=null
     */
    initialTopology = null

    /**
     * @member {{message: String|null, visible: Boolean}} popupRefusalGuidance={message: null, visible: false}
     */
    popupRefusalGuidance = {message: null, visible: false}

    /**
     * The shared drag-affordance gesture controller (producer lifecycle, memoized geometry,
     * release-truth drop, generation guards) — composed at construct, destroyed with the view.
     * @member {Neo.dashboard.dock.interaction.DragAffordances|null} dragAffordances=null
     */
    dragAffordances = null

    /**
     * The transient render embodiment for admitted tear-out vessels (live pane staged into the
     * vessel while a hidden exact-slot placeholder holds the source indices).
     * @member {Neo.dashboard.dock.window.VesselEmbodiment|null} tearOutEmbodiment=null
     */
    tearOutEmbodiment = null

    /**
     * The target-local drag embodiment: a claimed tab drag shows the source's tab-header proxy, and a
     * native title-bar handoff moves the same cached pane from its parked source popup into exactly one
     * target-local DragProxyContainer while a second hidden placeholder reserves the popup's live slot.
     * @member {Neo.dashboard.dock.window.VesselProxyEmbodiment|null} vesselProxyEmbodiment=null
     */
    vesselProxyEmbodiment = null

    /**
     * Park attempts per vessel item id since that vessel last parked. The coordinator retries a
     * refused park; a stalled retry reads live as a rising count with the same `refusedAt`.
     * @member {Object} tearOutParkAttempts={}
     * @protected
     */
    tearOutParkAttempts = {}

    /**
     * The runtime window id of the target a native title-bar drop parks its popup behind — stashed
     * by the suspend seam so the park resolves the exact target. Never persisted workspace state:
     * a window is a render target.
     * @member {String|Number|null} vesselConversionTargetWindowId=null
     * @protected
     */
    vesselConversionTargetWindowId = null

    /**
     * The native title-bar drop's park / restore / dispose authority: the released popup parks
     * behind its target while the drop settles. The generic DragDrop addon has no active
     * pointer-follow session after a dropped popup.
     * @member {Neo.dashboard.dock.window.VesselPark|null} nativeVesselParkHandlers=null
     * @protected
     */
    nativeVesselParkHandlers = null

    /**
     * The engine's re-show owner over this host's inputs, behind the park handlers' `reshowVessel` seam.
     * @member {Neo.dashboard.dock.window.NativeVesselTransaction|null} vesselTransaction=null
     * @protected
     */
    vesselTransaction = null

    /**
     * The worker-owned cross-window workspace registry — `{workspaceId → document accessors}`.
     * @member {Object|null} workspaceSet=null
     * @protected
     */
    workspaceSet = null

    /** @member {Neo.dashboard.dock.window.Placement|null} dockPlacement=null Group-owned relative hints. */
    dockPlacement = null

    /**
     * Most recent cross-window transfer receipt for the film/spec boundary.
     * @member {Object|null} lastCrossWindowTransfer=null
     */
    lastCrossWindowTransfer = null

    /**
     * Most recent exact vessel-close attempt for bounded headed-failure diagnosis. Native handle
     * authority is represented only by presence/match booleans; its secret key never enters this
     * worker-visible receipt.
     * @member {Object|null} lastTearOutClose=null
     */
    lastTearOutClose = null

    /**
     * Most recent exact-handle park admission receipt.
     *
     * `parked` and `physical` are separate answers, and the pair is the point: `parked: true` says
     * the park was SATISFIED, `physical: false` that it performed no platform effect. A main-window
     * target under a native titlebar is exactly that case — there is nothing to move, so the park
     * succeeds having done nothing. A reader taking `parked` as proof of a platform call would go
     * looking for a move that never happened.
     * @member {Object|null} lastVesselParkReceipt=null
     * @protected
     */
    lastVesselParkReceipt = null

    /**
     * Most recent exact-handle restore admission receipt.
     * @member {Object|null} lastVesselRestoreReceipt=null
     * @protected
     */
    lastVesselRestoreReceipt = null

    /**
     * The provisional chrome each admitted vessel window shows before its document projection, keyed by
     * window id: one dock tab container created by the stage target seam and retired once the pane has
     * left it — when the committed projection mounts its own chrome, or when the window retires.
     * @member {Object} provisionalVesselChromes={}
     * @protected
     */
    provisionalVesselChromes = {}

    /**
     * @summary Registers the root and saved popup documents before the first pane projection.
     * The root calls this once after supplying its initial document and topology library.
     * @protected
     */
    initializeWorkspaceTopology() {
        let me = this;

        me.workspaceSet = Neo.create(WorkspaceSet, {documentModel: WorkspaceDocument, manager: TransactionManager, getGroupId: () => me.topologyGroupId});

        for (const [workspaceId, document] of Object.entries(me.initialTopology?.workspaces ?? {})) {
            if (workspaceId === VesselWorkspace.MAIN_WORKSPACE_ID) continue;
            me.createPopupWorkspace(workspaceId, WorkspaceDocument.clone(document), {committed: true, windowId: null})
        }

        me.registerMainWorkspace();
    }

    /**
     * @summary Starts the window gesture resources once the root's dock host and overlays exist.
     * Pane/store ownership stays with the root; these engine collaborators borrow its live resolver.
     * @protected
     */
    initializeVesselResources() {
        let me = this;

        // The shared gesture controller composes the overlays it just created — the same
        // app-neutral owner Demo-A rides; the flagship adds zero orchestration of its own.
        // Assign plain runtime collaborator fields via Object.assign rather than me.set(...)
        // so runtime-owned instances stay out of Base#passedFields / serialized blueprints.
        Object.assign(me, {
            dragAffordances: Neo.create(DockDragAffordances, {
                host      : me.getReference('dock-host'),
                indicators: me.getReference('drop-indicators'),
                owner     : me,
                preview   : me.getReference('dock-preview')
            }),
            tearOutEmbodiment: Neo.create(VesselEmbodiment, {
                resolvePane: itemId => me.paneCache[itemId]
                    ?? (me.dockModel?.items?.[itemId] && me.resolvePane(itemId, me.dockModel.items[itemId])),
                resolveTarget: windowId => me.resolveVesselStageTarget(windowId)
            }),
            vesselProxyEmbodiment: Neo.create(VesselProxyEmbodiment, {
                resolvePane: itemId => me.paneCache[itemId]
                    ?? (me.dockModel?.items?.[itemId] && me.resolvePane(itemId, me.dockModel.items[itemId])),
                resolveProxyConfig: ({sourceSortZone, targetWindowId}) => {
                    let
                        sourceConfig = sourceSortZone?.getDragProxyConfig?.() ?? {cls: []},
                        targetApp    = Neo.apps[targetWindowId];

                    let cls = [...new Set([
                        ...(sourceConfig.cls || []),
                        'neo-dock-dragproxy',
                        'workstation-vessel-dragproxy'
                    ])];

                    return {
                        ...sourceConfig,
                        appName: targetApp?.name ?? me.appName,
                        cls
                    }
                }
            })
        });

        // The cross-window participation is the engine façade's (docking design record §2.3): it
        // composed one at construction, before the controller and embodiment above existed, so the
        // seams it borrows are re-bound now — the one moment this host's seams change.
        me.syncDockParticipation({recompose: true});

        // A pointer drag never parks (docking design record §2.8.6): another window of the group
        // carries it as a tab-header proxy, and leaving that window opens a fresh vessel. What
        // parks is the native title-bar drop, after the OS released it: behind its target while
        // the drop settles, re-shown as the SAME generation on refusal, disposed only on commit.
        // The re-show is the engine's transaction over this host's inputs. The park stays an
        // override: the native-titlebar paths are product policy (an OS titlebar drag carries no
        // user activation, so a main-window target parks nothing at all) and cannot be expressed as
        // a descriptor input without turning that default into a configuration language.
        me.vesselTransaction = Neo.create(NativeVesselTransaction, {
            ownerWindowId : () => me.windowId,
            publishReceipt: receipt => me.lastVesselRestoreReceipt = receipt,
            resolveVessel : itemId => me.resolveTearOutVessel(itemId),
            targetWindowId: () => me.vesselConversionTargetWindowId
        });

        me.nativeVesselParkHandlers = Neo.create(VesselPark, {
            disposeVessel: ({itemId, workspaceKey}) => me.retireReturnedVessel(workspaceKey ?? me.nativeWindows?.keyOf(me.id, itemId)),
            parkVessel   : vessel => me.parkTearOutVessel(vessel),
            reshowVessel : args => me.vesselTransaction.reshowVessel(args)
        });
    }

    /**
     * @summary Retries an exact retained vessel retirement before admitting a successor tear-out.
     *
     * A strict close refusal keeps the lifecycle owner so recovery remains possible. The next
     * boundary exit must retire that generation before opening another popup; a second refusal
     * ends the newly armed window drag instead of leaving it wedged.
     * @param {Object} data
     * @returns {Promise<Boolean>}
     * @protected
     */
    async onDockTearOutExit(data) {
        let me     = this,
            active = me.tearOutHandlers.activeVessel;

        if (active && !await me.tearOutHandlers.retireActiveVessel(active)) {
            data.sortZone?.endWindowDrag();
            return false
        }

        return Boolean(await me.tearOutHandlers.onDockTearOutExit(data))
    }

    /**
     * @summary The engine's tear-out terminal, after the window that ran the gesture reports a release over its
     * own accepted preview ({@link Neo.dashboard.dock.interaction.DragAffordances#reportTearOut}).
     * @param {Object} data The `dockTearOutTerminal` payload.
     * @param {Neo.dashboard.dock.interaction.DragAffordances|null} affordances That window's preview controller.
     * @returns {Boolean|Promise<Boolean>} The engine terminal's result.
     * @protected
     */
    onDockTearOutTerminal(data, affordances) {
        affordances?.reportTearOut(data);

        return this.tearOutHandlers.onDockTearOutTerminal(data)
    }

    /**
     * @summary Routes header-action pop-out through Workstation's augmented exit policy.
     * @param {Object} data
     * @returns {Promise<Boolean>}
     * @protected
     */
    admitDockPopOut(data) {
        return this.onDockTearOutExit(data)
    }

    /**
     * @summary Publishes this workspace's own document as the `main` participant of its Group.
     *
     * Membership is the Group's, and a workspace has a Group only once its window's binding is
     * accepted — which its app did at registration, before any view of that window constructed, unless
     * a first boot is still awaiting its carrier; {@link #afterSetTopologyGroupId} registers it then.
     * An instance created headless has no window yet and joins nothing; {@link #afterSetWindowId}
     * registers it the moment a container supplies its first real window id.
     * @returns {Boolean} Whether the participant is registered.
     * @protected
     */
    registerMainWorkspace() {
        let me = this, firstRegistration = !me.workspaceSet.has(VesselWorkspace.MAIN_WORKSPACE_ID);

        let registered = me.workspaceSet.register(VesselWorkspace.MAIN_WORKSPACE_ID, me.getDockParticipantSeams('main'));
        if (registered) {
            firstRegistration && TransactionManager.setHistoryDepth({groupId: me.topologyGroupId, depth: me.dockHistoryDepth});
            me.dockPlacement ??= Placement.forGroup({
                groupId: me.topologyGroupId, initialHints: me.initialTopology?.placementHints, mainWorkspaceKey: VesselWorkspace.MAIN_WORKSPACE_ID
            })
        }
        return registered
    }

    /** @summary Returns the Group's current relative hints for topology persistence. @returns {Object} */
    getPlacementHints() {
        return this.dockPlacement?.hints ?? {}
    }

    /**
     * A headless instance joins its Group when a real render target arrives (see
     * {@link #registerMainWorkspace}); the engine's geometry binding runs on the same signal.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me = this;

        value && me.workspaceSet && !me.workspaceSet.has(VesselWorkspace.MAIN_WORKSPACE_ID) && me.registerMainWorkspace()
    }

    /**
     * The Group arrived after construction — a first boot's minted identity, accepted by its carrier —
     * so the main participant registers now (see {@link #registerMainWorkspace}).
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTopologyGroupId(value, oldValue) {
        super.afterSetTopologyGroupId(value, oldValue);

        let me = this;

        value && me.workspaceSet && !me.workspaceSet.has(VesselWorkspace.MAIN_WORKSPACE_ID) && me.registerMainWorkspace()
    }

    /**
     * @summary The drag contract every window of the Group projects onto its tab strips.
     * @description The root owns the vessel lifecycle, so the tear-out machine, its exit and its terminal are
     * always this host's, wherever the gesture runs. The window running it supplies its own boundary, drop
     * previews and identity. A popup that listed only part of this contract got strips that could only resort.
     * @param {Object}   owner The window whose strips project the contract.
     * @param {Function} owner.affordances         `() => DragAffordances|null`, its preview controller.
     * @param {String}   owner.boundaryContainerId The component a tab must leave to tear out.
     * @param {String}   owner.workspaceId         The Group participant whose strips these are.
     * @returns {Object}
     */
    getDockDragContract({affordances, boundaryContainerId, workspaceId}) {
        let me = this;

        return {
            // The engine's tear-out opt-in and its gesture handler bundle come first; this host wraps the
            // exit (retiring a retained vessel first) and the terminal (the window's own release report).
            enableDockTearOut: true,
            ...me.tearOutHandlers.getProjectionCallbacks(),
            // Cross-window participation (§2.3): every projected tab zone registers as a
            // coordinator-visible drag source under one sort group; the workspace id rides the
            // payload for the receiving window's `transferItem` resolution.
            crossWindowSortGroup          : VesselWorkspace.CROSS_WINDOW_SORT_GROUP,
            // Tear-out boundary (§2.8): exiting a source toolbar remains ordinary cross-zone motion;
            // only leaving the window's root enters the vessel outcome machine.
            dockTearOutBoundaryContainerId: boundaryContainerId,
            // A window of the Group that claims the pointer carries the drag as the tab-header proxy,
            // and the vessel riding the hand retires — the projection threads the opt-in.
            enableVesselConversion   : true,
            onDockCrossZoneDragCancel: data => affordances()?.onDragCancel(data),
            onDockCrossZoneDragMove  : data => affordances()?.onDragMove(data),
            onDockCrossZoneDrop      : data => affordances()?.onDrop(data),
            onDockTearOutExit        : data => me.onDockTearOutExit(data),
            onDockTearOutTerminal    : data => me.onDockTearOutTerminal(data, affordances()),
            workspaceId
        }
    }

    /**
     * @summary The workstation's full multi-window projection surface: the Group's drag contract over
     * this window's root and affordances, plus the flagship's own reveal floor. The class threads the
     * reducer, the view-sync and the resolvers onto every projection; this hook contributes
     * everything that is genuinely this host's.
     * @returns {Object}
     */
    getDockProjectionOptions() {
        let me = this;

        return {
            ...super.getDockProjectionOptions(),
            ...me.getDockDragContract({
                affordances        : () => me.dragAffordances,
                boundaryContainerId: me.id,
                workspaceId        : VesselWorkspace.MAIN_WORKSPACE_ID
            }),
            // Dense Workstation panes need more than the engine's compact 25% reveal floor. The
            // committed edge extent still wins whenever it is larger.
            defaultRevealFraction: 0.35
        }
    }

    /**
     * @summary The main target's seams over the engine participation the façade composes: the root's
     * own affordances and proxy embodiment, Workstation's commit paths, and the park handlers behind
     * the native-window suspend / resume / retire hooks. Popup workspaces supply their own two seams.
     * @returns {Object}
     */
    getDockParticipationConfig() {
        let me = this, workspaceId = VesselWorkspace.MAIN_WORKSPACE_ID;

        return {
            affordances           : me.dragAffordances,
            commitLocal           : operation => me.commitLocalWorkspaceOperation(workspaceId, operation),
            commitTransfer        : data => me.commitCrossWindowTransfer(data),
            dragEmbodiment        : me.vesselProxyEmbodiment,
            resolveOwnershipId    : () => me.resolveTopologyGroup() ?? null,
            resumeNativeWindowDrag: itemId => me.nativeVesselParkHandlers.onGestureTerminal({
                itemId,
                outcome: 'rejected'
            }),
            retireNativeWindowDrag: draggedItem => me.nativeVesselParkHandlers.onGestureTerminal({
                itemId : draggedItem?.dockItemId,
                outcome: 'committed'
            }),
            suspendNativeWindowDrag: (itemId, data) => {
                let vessel = me.resolveTearOutVessel(itemId);

                me.vesselConversionTargetWindowId = data?.targetWindowId ?? null;

                return me.nativeVesselParkHandlers.onConversionIn({
                    itemId,
                    sourceRect  : me.resolveVesselRestoreAnchor(itemId),
                    windowName  : vessel?.windowName,
                    workspaceKey: vessel?.workspaceKey
                })
            }
        }
    }

    /**
     * @summary Mounts the already-admitted full Workspace in its matching native generation.
     * @description A late-released tear-out binds its window twice, through the owner change and through the
     * commit itself. The second binding joins the mount in flight, so the provisional chrome is handed over once.
     * @param {Object} data
     * @returns {Promise<Object|null>}
     */
    async registerVesselWorkspaceTarget({app, itemId, windowId, workspaceKey}) {
        let state = this.getPopupState(workspaceKey);
        if (!state?.host || !app?.mainView) return null;
        state.itemId = itemId;
        if (state.windowId === windowId && (state.mountInFlight || state.host.parent === app.mainView)) {
            await state.mountPromise;
            return state
        }
        state.app = app;
        state.windowId = windowId;
        state.renderTarget = app.mainView;
        let mount = state.mountPromise = this.mountVesselWorkspace(state.workspaceId);
        state.mountInFlight = true;
        try {
            await mount
        } finally {
            // The outcome stays on mountPromise: a host that a failed mount parented keeps reporting the failure
            if (state.mountPromise === mount) state.mountInFlight = false
        }
        state.disconnected = false;
        return state
    }

    /**
     * Retires one vessel target's registry and arbitration identities. Window destruction owns the
     * rendered subtree; this method only destroys live refs when the render target still exists.
     * @param {String} workspaceKey The vessel's Group key.
     * @returns {Boolean}
     * @protected
     */
    retireVesselWorkspaceTarget(workspaceKey) {
        let me    = this,
            state = workspaceKey && me.getPopupState(workspaceKey);

        if (!state) return false;

        state.host?.parent?.remove(state.host, false, true);
        if (state.host) state.host.windowId = null;
        me.retireProvisionalVesselChrome(state.windowId);
        state.windowId = state.app = state.renderTarget = null;
        state.disconnected = true;
        state.closeRequested = false;

        return true
    }

    /**
     * @summary Resolves committed document truth through the Group's participant membership.
     * @param {String} workspaceId
     * @returns {Object|null}
     * @protected
     */
    getWorkspaceDocument(workspaceId) {
        return workspaceId === VesselWorkspace.MAIN_WORKSPACE_ID ? this.dockModel : this.workspaceSet.getDocument(workspaceId)
    }

    /**
     * @summary Resolves the Group participant whose catalog owns an item: main, or the popup a drag started in.
     * Main is asked first, because a root with no Group yet still owns its own items.
     * @param {String} itemId
     * @returns {String|null}
     * @protected
     */
    resolveItemWorkspaceId(itemId) {
        let me = this;

        return [VesselWorkspace.MAIN_WORKSPACE_ID, ...(me.workspaceSet?.ids() ?? [])]
            .find(key => Object.hasOwn(me.getWorkspaceDocument(key)?.items ?? {}, itemId)) ?? null
    }

    /**
     * @summary Resolves popup presentation state through its registered Group participant.
     * @param {String} workspaceId
     * @returns {Object|null}
     */
    getPopupState(workspaceId) {
        let id    = TransactionManager.getParticipant(this.topologyGroupId, workspaceId)?.componentId;
        let owner = id && Neo.getComponent(id);
        return owner?.rootWorkspace === this ? owner.runtimeState ?? null : null
    }

    /**
     * @summary Lists the Group's popup owners without retaining another membership registry.
     * @returns {Object[]}
     */
    getPopupStates() {
        return this.workspaceSet?.ids().map(key => this.getPopupState(key)).filter(Boolean) ?? []
    }

    /**
     * @summary Creates the owner of one popup workspace with its runtime state already in place.
     *
     * The state is handed to the owner at creation, so the Group registration the owner performs in
     * its own `construct` — and everything that reacts to that membership, the topology bar included —
     * already resolves the workspace through {@link #getPopupState}. Assigning the state afterwards
     * left a gap in which the membership had changed and the workspace was visible to no reader.
     * @param {String} workspaceId
     * @param {Object} dockModel The workspace's document.
     * @param {Object} fields The state's ownership facts: `committed`, and `itemId` or `windowId` as the site knows them.
     * @returns {Object} The runtime state; its `host` is the new owner.
     */
    createPopupWorkspace(workspaceId, dockModel, fields) {
        let me      = this,
              state = {
                  ...fields, disconnected: true, host: null, workspaceId,
                  get document() { return state.host.dockModel },
                  set document(value) { state.host.dockModel = value }
              };

        state.host = Neo.create(PopupWorkspace, {
            dockModel, flex: 1, rootWorkspace: me, runtimeState: state,
            stateProvider  : {module: StateProvider, parent: me.stateProvider},
            topologyGroupId: me.topologyGroupId, workspaceKey: workspaceId, workspaceSet: me.workspaceSet
        });

        return state
    }

    /**
     * Seeds the empty document of a full popup Workspace before its first atomic pane transfer.
     * @param {String} itemId
     * @returns {Object|null}
     * @protected
     */
    createVesselWorkspaceDocument(itemId) {
        let tabsNodeId = VesselWorkspace.vesselTabsNodeId(itemId);

        // Any participant may hold the item: a tab can tear out of a popup as well as out of main
        if (!tabsNodeId || !this.resolveItemWorkspaceId(itemId)) return null;

        return {
            schema: WorkspaceDocument.SCHEMA,
            root  : `workstation-vessel-root:${itemId}`,
            items : {},
            nodes : {
                [`workstation-vessel-root:${itemId}`]: {type: 'edge-zone', zones: {center: {nodeId: tabsNodeId}}},
                [tabsNodeId]                         : {type: 'tabs', items: [], activeItemId: null}
            }
        }
    }

    /**
     * @summary Routes a local operation through its registered document owner and Group.
     * @param {String} workspaceId
     * @param {Object} descriptor
     * @returns {Promise<Object>}
     */
    async commitLocalWorkspaceOperation(workspaceId, descriptor) {
        try {
            await this.workspaceSet.commit(workspaceId, [descriptor], {provenance: {origin: 'human'}});
            return {document: this.workspaceSet.getDocument(workspaceId), errors: []}
        } catch (error) {
            return {document: this.workspaceSet.getDocument(workspaceId), errors: [error.message]}
        }
    }

    /**
     * @summary Commits one source/target transfer before projection and native retirement.
     * @param {Object} data The validated transfer descriptor.
     * @returns {Promise<Boolean>}
     */
    async commitCrossWindowTransfer({descriptor, sourceWorkspaceId, targetWorkspaceId} = {}) {
        let me = this;
        if (!descriptor || !me.workspaceSet.has(sourceWorkspaceId) || !me.workspaceSet.has(targetWorkspaceId)) return false;
        // Read before the transfer: afterwards an emptied vessel no longer says which items it held.
        let departing = Object.keys(me.getPopupState(sourceWorkspaceId)?.document?.items ?? {});
        try {
            let committed = await me.workspaceSet.transfer(descriptor, {provenance: {origin: 'human'}});
            let receipt   = me.lastCrossWindowTransfer = {
                applied      : true, descriptor, sourceWorkspaceId, targetWorkspaceId,
                transactionId: committed.transactionId, phases: ['documents-adopted'],
                reconciled   : false, closeRequested: false, topologyExited: false
            };
            let source   = me.getPopupState(sourceWorkspaceId), target = me.getPopupState(targetWorkspaceId);
            let departed = null;
            if (descriptor.operation === 'transferNode' && targetWorkspaceId === VesselWorkspace.MAIN_WORKSPACE_ID
                && source && !Object.keys(source.document.items).length) {
                let viewport = source.app?.mainView;
                if (viewport && !viewport.isDestroyed) {
                    viewport.addCls('workstation-vessel-departing');
                    // The designed exit (Viewport.css): the theme-ground overlay fades in over `--neo-duration-panel`
                    // and holds before the OS close. Awaited through the browser's own Animation API in the
                    // vessel's window once the class has reached its DOM, then held one beat so the opaque ground
                    // is what the window dies on. Presentation never refuses a transfer: a view that cannot
                    // report its update, a main thread without the primitive, a missing or instant animation
                    // all settle at once.
                    departed = Promise.resolve()
                        .then(() => viewport.promiseUpdate?.())
                        .then(() => Neo.main?.DomAccess?.waitForAnimation?.({
                            animationName: 'workstation-vessel-depart', id: viewport.id, windowId: source.windowId
                        }))
                        .then(() => me.timeout(80))
                        .catch(() => null)
                }
            }
            // Main's ADOPTION, not its settled surface: the retire below needs the pane in main's DOM, which
            // the reconcile lands; main's FLIP motion and the chrome settle that afterRefreshDockWorkspace
            // trails are presentation the emptied vessel need not outlive. A cycle that adopted nothing
            // (skipped, superseded, repaired) settles null, and the settled surface stays the gate.
            let adopted = await me.projectionCycle?.adoption;
            await Promise.all([adopted == null ? me.refreshPromise : null, source?.host?.refreshPromise, target?.host?.refreshPromise, departed]);
            receipt.reconciled = true;
            receipt.phases.push('projections-settled');
            if (source && !Object.keys(source.document.items).length) {
                let closed = await me.retireReturnedVessel(sourceWorkspaceId);

                // Home again means main's catalog owns the returned items, so their vessel ownership retires
                // with the vessel. The registry keeps an owner through a release this host retains (the emptied
                // popup Workspace stays registered for a warm reload), and a record left behind receives the
                // NEXT tear-out of the same item as a late binding of THIS adoption: the new vessel opens
                // owned, skips the connect-first stage, and shows nothing.
                if (closed && targetWorkspaceId === VesselWorkspace.MAIN_WORKSPACE_ID &&
                    departing.some(itemId => !Object.hasOwn(source.document.items, itemId))) {
                    me.nativeWindows?.recordOwner(me.id, sourceWorkspaceId, null)
                }
            }
            return true
        } catch (error) {
            me.lastCrossWindowTransfer = {applied: false, errors: [error.message]};
            return false
        }
    }

    /**
     * @summary Mounts the Group's existing popup owner into its current render target.
     * @param {String} workspaceId
     * @returns {Promise<Boolean>}
     * @protected
     */
    async mountVesselWorkspace(workspaceId) {
        let state  = this.getPopupState(workspaceId), host = state?.host;
        let target = state?.renderTarget ?? state?.app?.mainView;
        if (!host || host.isDestroyed || !target || target.isDestroyed) return false;
        let chrome   = this.provisionalVesselChromes[state.windowId],
              body   = chrome && !chrome.isDestroyed ? chrome.getCardContainer() : null,
              moving = chrome?.parent === target && Boolean(body?.items.length);

        // Keep both parents mounted for the reconciler's same-window DOM move. The source overlays
        // the new flex host instead of taking half the viewport while its pane is still staged.
        moving && target.addCls('workstation-vessel-handover');

        try {
            if (moving) {
                await target.promiseUpdate()
            } else {
                this.retireProvisionalVesselChrome(state.windowId, {releasePanes: true})
            }

            host.parent?.remove(host, false, true);
            target.add(host);
            await host.promiseUpdate();

            if (moving) {
                if (!host.refreshPromise) throw new Error(`Popup Workspace ${workspaceId} has no committed projection`);
                await host.refreshPromise;
                if (!this.retireProvisionalVesselChrome(state.windowId)) {
                    throw new Error(`Popup Workspace ${workspaceId} left its pane in provisional chrome`)
                }
            }

            return true
        } catch (error) {
            moving && this.retireProvisionalVesselChrome(state.windowId, {releasePanes: true});
            throw error
        } finally {
            if (moving && !target.isDestroyed) {
                target.removeCls('workstation-vessel-handover');
                await target.promiseUpdate()
            }
        }
    }

    /**
     * @summary Resolves the container a staged pane embodies into before its vessel's terminal.
     * @description The popout host boots an empty viewport whose vbox imposes width alone, so a pane added
     * to it sits at its own height with no chrome — a born vessel that reads as a dark window with a card
     * in it for as long as the gesture holds it. The pane's box belongs to a dock tab container: the
     * provisional one created here carries the pane's header as a real tab and fills the window, and it
     * retires the moment the committed projection mounts its own chrome into the same viewport.
     * @param {String} windowId
     * @returns {Neo.dashboard.dock.interaction.TabContainer|null}
     * @protected
     */
    resolveVesselStageTarget(windowId) {
        let me       = this,
            viewport = Neo.apps[windowId]?.mainView,
            chrome   = me.provisionalVesselChromes[windowId];

        if (!viewport || viewport.isDestroyed) return null;

        if (!chrome || chrome.isDestroyed || chrome.parent !== viewport) {
            // a chrome that lost its viewport is replaced through the one retire path, pane hand-over included
            chrome && me.retireProvisionalVesselChrome(windowId, {releasePanes: true});

            // The projection's own pair: the dock-tabs class and the inline variant are what make a
            // dock tab strip compact, so the chrome a vessel shows before its terminal measures the
            // same as the chrome the committed projection mounts in its place.
            chrome = me.provisionalVesselChromes[windowId] = viewport.add({
                module : DockTabContainer,
                appName: viewport.appName,
                cls    : ['neo-dashboard-dock-tabs', 'workstation-vessel-provisional-chrome'],
                flex   : 1,
                ui     : 'inline',
                windowId
            })
        }

        return chrome
    }

    /**
     * @summary Retires a window's provisional vessel chrome once the pane has left it.
     * @description A chrome that still holds the staged pane stays unless the caller takes the pane
     * over: the embodiment owns that pane's return, and destroying the container would take the live
     * pane with it. The committed projection's mount is the one caller that does take over — it
     * releases the pane detached and re-parents it by identity. The window's own end retires any
     * chrome left behind with everything else it rendered.
     * @param {String|null} windowId
     * @param {Object} [options]
     * @param {Boolean} [options.releasePanes=false] Detach the panes the chrome still holds, keeping them alive
     * @returns {Boolean} true when the chrome was retired
     * @protected
     */
    retireProvisionalVesselChrome(windowId, {releasePanes=false}={}) {
        let me     = this,
            chrome = windowId && me.provisionalVesselChromes[windowId],
            // a tab container's own items are its bar and its body; the staged pane lives in the body
            body   = chrome && !chrome.isDestroyed ? chrome.getCardContainer() : null;

        if (!chrome) return false;

        if (body?.items.length) {
            if (!releasePanes) return false;

            [...body.items].forEach(pane => body.remove(pane, false, true))
        }

        delete me.provisionalVesselChromes[windowId];

        if (!chrome.isDestroyed) {
            chrome.parent ? chrome.parent.remove(chrome, true) : chrome.destroy()
        }

        return true
    }

    /**
     * @summary Closes an emptied vessel only after the projection its panes moved into has adopted them,
     * main's or a fresh vessel's. Physical disconnect remains the topology-exit terminal. A
     * torn-out vessel closes through its tear-out record; a window re-opened for the workspace
     * (Undo, a perspective) has none and closes through its Group binding, as a Redo does.
     * @param {String} workspaceId
     * @returns {Promise<Boolean>}
     * @protected
     */
    async retireReturnedVessel(workspaceId) {
        let me      = this,
            state   = me.getPopupState(workspaceId),
            vessel  = state && me.resolveTearOutVessel(state.itemId, workspaceId),
            bound   = !vessel && me.workspaceSet?.getParticipant(workspaceId)?.nativeWindow?.windowId(),
            receipt = me.lastCrossWindowTransfer;

        if (!state || Object.keys(state.document?.items || {}).length || !(vessel || bound)) return false;

        // The transfer can finish before pagehide. The committed park then joins that window's accepted close.
        if (state.closeRequested && state.windowId && state.windowId === (vessel?.windowId ?? bound)) return true;

        if (
            receipt?.sourceWorkspaceId === workspaceId &&
            receipt.targetWorkspaceId === VesselWorkspace.MAIN_WORKSPACE_ID
        ) {
            receipt.phases ??= [];
            receipt.phases.push('close-dispatched')
        }

        // Through the engine's retirement, not the platform seam directly: the fence it holds keeps a
        // late bind for the same item cleanup-only while the close is in flight.
        let windowId = state.windowId,
              closed = vessel
            ? await me.nativeWindows.retire(me.id, vessel)
            : await NativeVesselTransaction.closeWorkspaceWindow(me.workspaceSet, workspaceId);

        if (closed) {
            // The retirement can settle after the window already detached. A close request describes
            // only the window still bound to this state, never a later one born for the same workspace.
            if (state.windowId === windowId) state.closeRequested = true;

            if (
                me.lastCrossWindowTransfer?.sourceWorkspaceId === workspaceId &&
                me.lastCrossWindowTransfer.targetWorkspaceId === VesselWorkspace.MAIN_WORKSPACE_ID
            ) {
                me.lastCrossWindowTransfer.closeRequested = true;
                me.lastCrossWindowTransfer.phases ??= [];
                me.lastCrossWindowTransfer.phases.push('close-acknowledged')
            }
        }

        return closed
    }

    /**
     * Chrome that must retire before every re-projection: the active gesture session's geometry
     * and the drag-affordance overlays — a stale geometry promise must never survive a topology
     * change (the controller's generation guards depend on it). Both are absolute overlay
     * bookkeeping, so running after the FLIP first-snapshot cannot alter the captured pane rects.
     * @param {Object} document The committed document this refresh projects.
     * @param {Object} refreshOptions The options {@link #getRefreshOptions} produced for it.
     */
    beforeRefreshDockWorkspace(document, refreshOptions) {
        let me = this;

        me.dragAffordances?.clear()
    }

    /**
     * The reconciler seams this host owns: retained tab bars suppress their CSS entry animation
     * across native reparenting (restored in {@link #afterRefreshDockWorkspace} once the chrome
     * window elapsed), and overflow projections are awaited through the app's four-fact readiness
     * check. Bars an earlier, superseded refresh suppressed stay in the field and are restored with
     * this refresh's own.
     * @param {Object|null} document The committed document this refresh projects.
     * @param {Object} refreshOptions The options {@link #getRefreshOptions} produced for it.
     * @returns {Object}
     */
    getReconcileOptions(document, refreshOptions) {
        let me = this;

        return {
            onProjectionStaged: ({plans}) => {
                // Native reparenting keeps each toolbar DOM node, but CSS animations restart when it
                // re-enters the document. Retained indicators settle immediately; new chrome still enters.
                [...plans.values()].filter(plan => plan.tab).forEach(plan => {
                    let bar = plan.tab.getTabBar();

                    if (!bar.cls.includes('neo-no-animation')) {
                        bar.setSilent({cls: [...bar.cls, 'neo-no-animation']});
                        me.animationSuppressedBars.push(bar)
                    }
                })
            },
            waitForOverflowProjection: plugin => me.waitForOverflowProjection(plugin)
        }
    }

    /**
     * Maps both commit shapes onto the reconciler's fast paths — engine surfaces pass the semantic
     * descriptor, this host's own paths pass their options object. The geometry admission is the
     * ENGINE's now: it derives `geometryOnly` from the operation's declared change class, and so is
     * the item-only admission: an `itemFlags` commit writes one flag on one item, so the engine
     * answers `retainTopology` and this override ADDS to that answer rather than replacing it.
     * Writing either key unconditionally overwrote the engine's `true` with `false`, which is how a
     * lock click here kept taking the staged transaction. What is left is genuinely this host's: an
     * explicit `geometryOnly` on its options-object commits, and `detachItem` / `transferNode`,
     * which carry no change class the engine could read. Either way it is an admission REQUEST for the in-place
     * projection path, never a claim that the topology is stable: the reconciler validates it,
     * falls back to the staged transaction on any structural delta, and `DockFlip` is told the
     * resulting `landedInPlace`, not this request. `detachItem` / `transferNode` admit the
     * stable-topology fast path (a transferNode
     * adoption keeps the structural shell — one tabs node's items grow — and the validator still
     * rejects any transfer that does mutate structure). A commit-scoped `preserveItemIds` parks
     * owner-held panes instead of destroying them (a terminal-first tear-out vessel owns its pane
     * before it connects).
     * @param {Object|null} descriptor The committing surface's identification — a semantic
     *     descriptor or this host's options object.
     * @param {Object|null} source The committing surface, when it identifies itself.
     * @returns {Object}
     */
    getRefreshOptions(descriptor, source) {
        let {geometryOnly = false, operation = null, preserveItemIds} = descriptor || {},
            base = super.getRefreshOptions(descriptor, source);

        return {
            geometryOnly  : geometryOnly === true || base.geometryOnly === true,
            retainTopology: base.retainTopology === true || operation === 'detachItem' || operation === 'transferNode',
            ...(Array.isArray(preserveItemIds) && preserveItemIds.length > 0 ? {preserveItemIds} : {})
        }
    }

    /**
     * The post-projection sequence this host orders behind the motion: the heavy tab bar's
     * overflow-menu readiness, the awaited FLIP play, the chrome-animation window, the suppressed
     * bars' restore, one host update, and the cross-window participation refresh.
     * @param {Object} data
     * @param {Object|null} data.result The reconciler's outcome; `nextShell` carries the live
     *     projection shell on both paths.
     * @param {Promise|null} data.played Settles when the FLIP motion finishes; awaited here
     *     because retained-indicator restore and the participation refresh must trail the motion.
     * @returns {Promise<void>}
     */
    async afterRefreshDockWorkspace({result, played}) {
        let me   = this,
            host = me.getDockHost();

        let heavyOverflow = result?.nextShell?.down({dockNodeId: 'heavy-tabs'})
            ?.getTabBar()?.getPlugin('tab-overflow');

        await me.waitForOverflowMenu(heavyOverflow);

        // Changing only animation-duration keeps the same CSS Animation object. Waiting out the
        // theme's 260ms window before restoring it prevents a delayed replay on retained indicators.
        let chromeAnimationSettle = me.timeout(300);

        await played;
        await chromeAnimationSettle;

        me.animationSuppressedBars.forEach(bar => {
            bar.isDestroyed || bar.setSilent({cls: bar.cls.filter(cls => cls !== 'neo-no-animation')})
        });
        me.animationSuppressedBars = [];

        host.updateDepth = -1;
        host.update();
        await host.promiseUpdate()
    }

    /**
     * Waits for the tab-overflow projection and its asynchronously imported menu surface.
     * `project()` intentionally coalesces while a measurement is in flight, and button menus
     * load after control construction, so readiness requires all four lifecycle facts rather
     * than a screenplay delay.
     * @param {Neo.tab.plugin.Overflow|null} plugin
     * @returns {Promise<Neo.button.Base|null>}
     */
    async waitForOverflowMenu(plugin) {
        if (!plugin) return null;

        for (let attempt = 0; attempt < 100; attempt++) {
            let control = plugin.control;

            if (!plugin.measuring && !plugin.projectQueued
                && control?.mounted && control.menuList) {
                return control
            }

            await this.timeout(0)
        }

        return null
    }

    /**
     * Waits until one coalescing overflow projection has drained its current and queued passes.
     * @param {Neo.tab.plugin.Overflow|null} plugin
     * @returns {Promise<Boolean>}
     */
    async waitForOverflowProjection(plugin) {
        if (!plugin) return false;

        for (let attempt = 0; attempt < 100; attempt++) {
            if (!plugin.measuring && !plugin.projectQueued) return true;

            await this.timeout(0)
        }

        return false
    }

    /**
     * @summary Opens one theme-correct vessel window for a mid-gesture boundary exit.
     *
     * Reuses the workstation viewport's `?popout=` pure-pane-host mode. The vessel carries the slot the
     * engine reserved in this workspace's Group through `Main.windowOpen`; which pane it shows is
     * content and stays in the URL, whom it belongs to is identity and never does. The bound child
     * immediately carries the same live pane through {@link Neo.dashboard.dock.window.VesselEmbodiment};
     * it owns no workspace document. Fail-closed per the admission contract: `windowOpen` returns
     * a BOOLEAN (a blocked popup never throws), and any falsy/throwing acquisition returns `null`
     * so the gesture degrades to its in-window fallback. The theme bootstrap is part of that
     * acquisition rather than optional presentation: an unavailable authority reaches the outer
     * diagnostic boundary and prevents an unthemed child from opening.
     * The vessel opens at the size the dragged pane showed at: `sourceRect`, the card body the
     * sort zone measured at drag arming (the tab header's drag proxy is no measure of the widget;
     * without a measurement the helper's fallback applies, never the header's size), clamped by
     * {@link Neo.dashboard.dock.window.Placement.resolveVesselSize}; `tearOutVesselSize` pins one
     * size instead. That size is the window's OUTER size, applied as the total extent by
     * `Main.windowOpen`: the popup's frame takes over the pane's footprint on screen, and its body
     * is smaller by the window chrome on purpose. A popup larger than the widget it replaces is the
     * unwanted outcome, so no chrome is added to keep the content area. It is born at the proxy's
     * position, under the hand: the proxy rect is in the client space of the window the gesture runs
     * in, which is a popup for a tab leaving one. This window still opens it, as it opens every vessel,
     * so the vessel's handle and lifetime stay with the root.
     * @param {Object} request
     * @param {String} request.itemId
     * @param {Object} request.proxyRect
     * @param {Neo.dashboard.dock.interaction.TabSortZone} [request.sortZone] The zone running the gesture.
     * @param {Object|null} [request.sourceRect] The card body the pane filled, from the exit payload.
     * @param {Object} request.topologyIdentity The reserved slot, written into the vessel's carrier.
     * @returns {Promise<{popupHeight: Number, popupWidth: Number, windowName: String}|null>}
     * @protected
     */
    async openTearOutVessel({itemId, proxyRect, sortZone, sourceRect=null, topologyIdentity}) {
        let me         = this,
            {windowId} = me,
            windowName = me.tearOutWindowName(itemId, topologyIdentity?.workspaceKey);

        // Diagnostic trail for the birth gate: absence has three distinct layers (admission
        // refused / platform refused the window / window granted but never bound), and the
        // failure diag must name which one this gesture died in.
        me.lastVesselOpen = {itemId, sourceRect, stage: 'invoked'};

        try {
            let [winData, bootstrap] = await Promise.all([
                    Neo.Main.getWindowData({windowId: sortZone?.windowId ?? windowId}),
                    Neo.Main.getByPath({path: 'WorkstationBootstrap', windowId})
                ]),
                schemes       = bootstrap?.schemes || {},
                selectedTheme = Object.hasOwn(schemes, me.theme)
                    ? me.theme
                    : bootstrap?.defaultTheme || me.theme,
                // the outer size, which `windowOpen` applies as the window's total extent
                {height, width} = Placement.resolveVesselSize({
                    pinned: me.tearOutVesselSize,
                    screen: winData.screen,
                    sourceRect
                }),
                left = Math.round((proxyRect?.x ?? 120) + winData.screenLeft),
                top  = Math.round((proxyRect?.y ?? 120) + (winData.outerHeight - winData.innerHeight) + winData.screenTop);

            let opened = await Neo.Main.windowOpen({
                nativeCapabilities: {close: true, position: true, resize: true},
                stagedColorScheme : schemes[selectedTheme],
                topologyIdentity,
                url               : `./index.html?popout=${itemId}&theme=${encodeURIComponent(selectedTheme)}`,
                windowFeatures    : `height=${height},left=${left},top=${top},width=${width}`,
                windowId,
                windowName
            });

            me.lastVesselOpen.stage = opened === false ? 'windowOpen-false' : 'granted';

            if (opened === false) {
                me.isBrowserPopupHost(bootstrap, winData) && me.setPopupRefusalGuidance(true);
                return null
            }

            me.setPopupRefusalGuidance(false);
            me.tearOutVesselDims = {height, width};

            return {popupHeight: height, popupWidth: width, windowName}
        } catch (error) {
            me.lastVesselOpen.stage = 'threw';
            me.lastVesselOpen.error = String(error?.message || error);
            return null
        }
    }

    /**
     * @summary True only when a refused `windowOpen` comes from a browser-hosted surface rather than an Electron shell.
     * @param {Object|null} bootstrap
     * @param {Object|null} [winData=null]
     * @returns {Boolean}
     * @protected
     */
    isBrowserPopupHost(bootstrap, winData=null) {
        return !(
            bootstrap?.shell === true ||
            bootstrap?.shell === 'electron' ||
            Boolean(bootstrap?.neoShell) ||
            Boolean(winData?.neoShell) ||
            /\bElectron\//i.test(bootstrap?.userAgent ?? winData?.userAgent ?? '')
        )
    }

    /**
     * @summary Publishes or clears the non-modal browser popup-refusal guidance on the host provider.
     * @param {Boolean} visible
     */
    setPopupRefusalGuidance(visible) {
        let active    = Boolean(visible),
              message = active ? this.constructor.POPUP_REFUSAL_MESSAGE : null;

        this.popupRefusalGuidance = {message, visible: active};
        this.getStateProvider?.()?.setData?.({popupGuidance: {message, visible: active}})
    }

    /**
     * The tear-out retirement seam: closes a vessel the gesture no longer needs (re-entry, cancel, or a
     * refused model commit) through the engine's shared close. The Group's native retirement holds the
     * retirement fence and clears the ownership records around this call. This host's part is the
     * `lastTearOutClose` receipt the tour and the Neural Link read.
     * @param {Object} vessel
     * @param {String} [vessel.generationToken] The reservation's lineage token.
     * @param {String} vessel.itemId
     * @param {Object} [vessel.nativeRoute] Exact opener-minted physical route when available.
     * @param {String} vessel.windowName
     * @returns {Promise<Boolean>}
     * @protected
     */
    async closeTearOutVessel(vessel) {
        let me = this;

        return NativeVesselTransaction.closeVessel({
            embodiment    : me.tearOutEmbodiment,
            nativeWindows : me.nativeWindows,
            ownerWindowId : me.windowId,
            publishReceipt: receipt => me.lastTearOutClose = receipt,
            sourceId      : me.id,
            sourceOwns    : itemId => {
                let owner = me.resolveItemWorkspaceId(itemId);

                // Laid out by the gesture's source, main or a popup, until a committed transfer moves it into its vessel
                return owner !== null && owner !== vessel.workspaceKey &&
                    WorkspaceDocument.findContainingTabsId(me.getWorkspaceDocument(owner), itemId) !== null
            },
            windowNameFor : (itemId, workspaceKey) => me.tearOutWindowName(itemId, workspaceKey)
        }, vessel)
    }

    /**
     * @summary Names a vessel's window `tearout-<itemId>`, plus the suffix its Group key was minted with.
     * @param {String} itemId
     * @param {String} [workspaceKey] The vessel's Group key.
     * @returns {String}
     * @protected
     */
    tearOutWindowName(itemId, workspaceKey) {
        return `tearout-${itemId}${this.tearOutKeySuffix(itemId, workspaceKey)}`
    }

    /**
     * @summary The Group key of an item's newest tear-out vessel, or null.
     * @param {String} itemId
     * @returns {String|null}
     */
    tearOutVesselKey(itemId) {
        return this.nativeWindows?.keyOf(this.id, itemId) ?? null
    }

    /**
     * @summary Resolves the exact live vessel identity for one torn item, connect- or commit-side.
     * @param {String} itemId
     * @param {String} [workspaceKey] The vessel's Group key; without it the item's newest vessel answers.
     * @returns {Object|null}
     * @protected
     */
    resolveTearOutVessel(itemId, workspaceKey=this.nativeWindows?.keyOf(this.id, itemId)) {
        let entry = this.nativeWindows?.getConnection(this.id, workspaceKey) ?? this.nativeWindows?.getOwner(this.id, workspaceKey);

        if (!entry?.windowId) return null;

        return {
            ...entry,
            itemId,
            nativeRoute: entry.nativeRoute ?? Neo.manager?.Window?.get(entry.windowId)?.nativeRoute ?? null,
            windowName : entry.windowName ?? this.tearOutWindowName(itemId, workspaceKey)
        }
    }

    /**
     * Parks a native title-bar drop's popup behind its target while the drop settles, which keeps the
     * REAL OS window alive: a refusal re-shows the same exact generation, and only a commit disposes it.
     * The OS has released the drag here, so focus is granted: the focus / move / refocus chain hides
     * the vessel behind the target, and a refocus refusal compensates to the source rect. To the MAIN
     * window nothing is parked at all — the hold is the gesture: the transfer lands when the dwell
     * completes and the popup retires right after, so the park answers satisfied with no platform
     * effect (the platform never grants a popup an opener focus without a user activation, and an OS
     * titlebar drag carries none).
     * @param {Object} vessel
     * @param {String} vessel.itemId
     * @param {String} vessel.windowName
     * @returns {Promise<Boolean>}
     * @protected
     */
    async parkTearOutVessel({itemId, windowName, workspaceKey}) {
        let me           = this,
            entry        = workspaceKey ? me.resolveTearOutVessel(itemId, workspaceKey) : me.resolveTearOutVessel(itemId),
            route        = entry?.nativeRoute,
            sourceWindow = Neo.manager?.Window?.get(entry?.windowId),
            targetWindow = Neo.manager?.Window?.get(me.vesselConversionTargetWindowId),
            targetRoute  = targetWindow?.nativeRoute,
            targetIsMain = me.vesselConversionTargetWindowId === me.windowId,
            // The size check and the authority check speak published inner-window geometry (a child
            // omitting outerRect never rejects an authorized live vessel); the park POSITION is a
            // frame origin: `moveTo` places the source frame on the target's frame origin behind it.
            sourceRect   = sourceWindow?.innerRect,
            sourceOuter  = sourceWindow?.outerRect ?? sourceRect,
            targetRect   = targetWindow?.innerRect,
            targetOuter  = targetWindow?.outerRect ?? targetRect;

        let
            sourceArgs   = {ownerWindowId: me.windowId, route, targetWindowId: entry?.windowId ?? null},
            targetArgs   = {ownerWindowId: me.windowId, route: targetRoute, targetWindowId: me.vesselConversionTargetWindowId ?? null},
            sourcePos    = WindowManager.resolveNativeRoute({...sourceArgs, capability: 'position'}),
            sourceResize = WindowManager.resolveNativeRoute({...sourceArgs, capability: 'resize'}),
            targetFocus  = WindowManager.resolveNativeRoute({...targetArgs, capability: 'focus'});

        me.lastVesselParkReceipt = {
            // One definition of the authority block, shared with the other consumer and with the
            // default transaction. A hand-written copy here is how the two receipts drifted: nine
            // of ten keys agreed and the tenth was silently absent from the sibling.
            authority  : NativeVesselTransaction.describeAuthority({sourcePos, sourceResize, targetFocus}, entry?.windowName === windowName),
            sourceInner: sourceRect && {
                height: sourceRect.height, width: sourceRect.width, x: sourceRect.x, y: sourceRect.y
            },
            sourceOuter: sourceOuter && {
                height: sourceOuter.height, width: sourceOuter.width, x: sourceOuter.x, y: sourceOuter.y
            },
            targetInner: targetRect && {
                height: targetRect.height, width: targetRect.width, x: targetRect.x, y: targetRect.y
            },
            targetOuter: targetOuter && {
                height: targetOuter.height, width: targetOuter.width, x: targetOuter.x, y: targetOuter.y
            }
        };
        me.lastVesselRestoreReceipt = null;

        me.lastVesselParkReceipt.parkAttempts = me.tearOutParkAttempts[itemId] = (me.tearOutParkAttempts[itemId] ?? 0) + 1;

        if (
            !sourcePos.granted || (!targetIsMain && !targetFocus.granted) ||
            entry.windowName !== windowName || !sourceRect || !sourceOuter || !targetRect ||
            sourceRect.width > targetRect.width || sourceRect.height > targetRect.height
        ) {
            me.lastVesselParkReceipt.reason = 'native route or live park geometry refused';
            return false
        }

        // The hold is the gesture for a native-titlebar drop INTO this main window: the transfer lands
        // when the dwell completes and the popup is retired right after, so there is nothing to park —
        // and the park's focus step could never be granted on this path anyway (no user activation
        // reaches a popup during an OS titlebar drag, so a popup asking its opener to take focus is
        // declined for as long as the user holds, and after). The strict park is answered as satisfied
        // with no physical effect; the receipt says so, the attempt counter resets as after a park, and
        // the park bookkeeping around this call runs exactly as for a parked vessel. Popup targets
        // keep the physical park below.
        if (targetIsMain) {
            delete me.tearOutParkAttempts[itemId];
            me.lastVesselParkReceipt.parked   = true;
            me.lastVesselParkReceipt.physical = false;
            me.lastVesselParkReceipt.reason   = 'main-window target: nothing to park, the popup retires after the commit';
            return true
        }

        // The owner focuses a popup target through the handle it minted; a main-window target
        // returned satisfied above.
        let focusTarget = () => Neo.Main.windowNativeFocus({
            nativeHandleKey: targetRoute.nativeHandleKey,
            targetWindowId : targetRoute.targetWindowId,
            windowId       : me.windowId
        });

        try {
            let focused = await focusTarget() === true;

            me.lastVesselParkReceipt.focused = focused;

            if (!focused) {
                // The owner focuses a window it opened, which the platform grants once the OS
                // releases the dragged source. The coordinator retries the park.
                me.lastVesselParkReceipt.refusedAt = 'focus';
                return false
            }

            let moved = await Neo.Main.windowNativeMoveTo({
                nativeHandleKey: route.nativeHandleKey,
                targetWindowId : route.targetWindowId,
                windowId       : me.windowId,
                windowName,
                x              : targetOuter.x,
                y              : targetOuter.y
            }) === true;

            me.lastVesselParkReceipt.moved = moved;

            if (!moved) {
                me.lastVesselParkReceipt.refusedAt = 'move';
                return false
            }

            let refocused = await focusTarget() === true;

            me.lastVesselParkReceipt.refocused = refocused;

            if (!refocused) {
                let restoreData = {
                    nativeHandleKey: route.nativeHandleKey,
                    targetWindowId : route.targetWindowId,
                    windowId       : me.windowId,
                    windowName,
                    x              : sourceOuter.x,
                    y              : sourceOuter.y
                };
                let compensated = await Neo.Main.windowNativeMoveTo(restoreData) === true;

                me.lastVesselParkReceipt.compensated = compensated;
                me.lastVesselParkReceipt.parked      = !compensated;
                me.lastVesselParkReceipt.refusedAt   = 'refocus';

                // Recovery ownership and visual admission are separate: if target refocus failed,
                // the real source may still cover the target. Never publish park-ready on that
                // frame, even when exact source restoration also needs a later retry.
                return false
            }

            delete me.tearOutParkAttempts[itemId];
            me.lastVesselParkReceipt.parked = true;

            return true
        } catch (error) {
            me.lastVesselParkReceipt.error  = String(error?.message || error);
            me.lastVesselParkReceipt.reason = 'platform effect threw';
            return false
        }
    }

    /**
     * @summary Resolves the CONTENT rect the park records as its restore anchor. The re-show converts
     * the rect it is handed into a frame origin by taking the window's own chrome off it — so the
     * anchor must be the content rect, or the window re-shows one chrome too high. A child publishing
     * no inner rect records its outer one: chrome-less, the two coincide.
     * @param {String|null} itemId
     * @returns {Object|null}
     * @protected
     */
    resolveVesselRestoreAnchor(itemId) {
        let windowId = this.resolveTearOutVessel(itemId)?.windowId,
            record   = windowId && Neo.manager?.Window?.get(windowId),
            rect     = record?.innerRect ?? record?.outerRect;

        return rect && {height: rect.height, width: rect.width, x: rect.x, y: rect.y}
    }

    /**
     * @summary Checks a detach against the participant that owns the item. A tab can tear out of a popup,
     * whose items main's document does not hold; main records a home only for its own items, since a
     * vessel's pane returns into main.
     * @param {Object} descriptor
     * @returns {{document:Object,errors:String[]}|null}
     * @protected
     */
    applyTearOutOperation(descriptor) {
        let me = this, owner = me.resolveItemWorkspaceId(descriptor?.itemId);

        return owner && owner !== VesselWorkspace.MAIN_WORKSPACE_ID
            ? me.getPopupState(owner).host.applyDockZoneOperation(descriptor)
            : super.applyTearOutOperation(descriptor)
    }

    /**
     * @summary Admits a full popup Workspace and transfers its pane through one Group transaction, out of
     * main or out of the popup the tab tore out of. A popup that transfer empties retires.
     * @param {Object} document Pure reducer result; source truth is re-read at the queue head.
     * @param {Object} operation
     * @param {Object} vessel Reserved semantic slot and native generation.
     * @returns {Promise<Boolean>}
     */
    async onTearOutDocumentChange(document, operation, vessel) {
        let me = this, itemId = operation?.itemId;
        if (operation?.operation !== 'detachItem') {
            await me.onDockZoneDocumentChange({descriptor: operation, document});
            return true
        }
        let workspaceId       = vessel.workspaceKey;
        let sourceWorkspaceId = me.resolveItemWorkspaceId(itemId);
        let existing          = me.getPopupState(workspaceId);
        let state             = existing, committed = false;
        try {
            if (!me.tearOutHandlers.capturePane(itemId)) throw new Error(`No live pane for ${itemId}`);
            if (!state) {
                state = me.createPopupWorkspace(workspaceId, me.createVesselWorkspaceDocument(itemId), {committed: false, itemId})
            }
            await me.workspaceSet.transfer({
                operation        : 'transferItem', itemId, sourceWorkspaceId,
                targetWorkspaceId: workspaceId,
                target           : {
                    operation: 'restoreTab', tabsNodeId: VesselWorkspace.vesselTabsNodeId(itemId),
                    home     : {parentId: state.document.root, slot: 'center'}
                }
            }, {provenance: {origin: 'human'}});
            state.committed = committed = true;
            me.tearOutHandlers.adoptPane(itemId, vessel, me.nativeWindows?.getConnection(me.id, workspaceId) || null);
            let source = sourceWorkspaceId !== VesselWorkspace.MAIN_WORKSPACE_ID && me.getPopupState(sourceWorkspaceId);
            if (source) {
                // Before the vessel mounts, so the vessel's own outcome cannot keep an emptied popup open. The
                // retirement reads the popup's projected document, which the transfer's projection lands first.
                await source.host?.refreshPromise;
                await me.retireReturnedVessel(sourceWorkspaceId)
            }
            let connection = me.nativeWindows?.getOwner(me.id, workspaceId);
            if (connection?.windowId) await me.registerVesselWorkspaceTarget({
                app: Neo.apps[connection.windowId], itemId, windowId: connection.windowId, workspaceKey: workspaceId
            });
            return true
        } catch (error) {
            me.lastCrossWindowTransfer = {applied: committed, errors: [error?.message ?? String(error)]};
            if (!existing && !committed) {
                try {
                    me.workspaceSet.unregister(workspaceId);
                    state?.host?.destroy()
                } catch (cleanupError) {
                    me.lastCrossWindowTransfer.errors.push(`cleanup: ${cleanupError?.message ?? String(cleanupError)}`)
                }
            }
            if (committed) return true;
            throw error
        }
    }

    /**
     * @summary Resolves a retained pane after it leaves the root's projection.
     * @param {String} itemId
     * @returns {Neo.component.Base|null}
     */
    resolveLivePane(itemId) {
        let pane = this.paneCache[itemId];
        return pane && !pane.isDestroyed ? pane : super.resolveLivePane(itemId)
    }

    /**
     * @summary Records pane ownership and mounts its admitted Workspace when already bound.
     * @param {String} itemId
     * @param {Object|null} entry
     * @param {Object|null} [connection=null] The connection the engine adopted, when the vessel had already bound.
     * @param {Boolean} [isMerge=false]
     * @protected
     */
    afterNativeOwnerChange(itemId, entry, connection=null, isMerge=false) {
        let me = this;

        connection && me.registerVesselWorkspaceTarget({
            app         : Neo.apps[connection.windowId],
            itemId,
            windowId    : connection.windowId,
            workspaceKey: connection.workspaceKey
        }).catch(error => {
            me.lastCrossWindowTransfer = {applied: false, errors: [error.message]}
        })
    }

    /**
     * @summary Semantic recovery that never resurrects a node.
     *
     * The stored `{tabsNodeId, index}` pair captured at the detach terminal is the placement truth,
     * and recovery is SEMANTIC, never geometric: a stored home that left the tree falls back to the
     * first surviving tabs node and appends. The engine's default answers with `restoreTab`, which
     * re-mints the remembered parent/slot — the exact position back, but a node the user watched
     * collapse comes back with it. This app's contract is the other one.
     * @param {Object} document
     * @param {String} itemId
     * @param {Object|null} placement
     * @returns {Object|null}
     * @protected
     */
    resolveDockReturnDescriptor(document, itemId, placement) {
        return Operations.appendingReturnDescriptor(document, itemId, placement)
    }

    /**
     * @summary Reparents a live pane, leaving admitted Workspace projection to its owner.
     * @param {Neo.component.Base|null} pane
     * @param {Object} target Native window binding.
     * @param {String} itemId
     * @returns {Boolean}
     * @protected
     */
    reparentDockPane(pane, target={}, itemId) {
        let me         = this,
            {windowId} = target;

        // Answered by IDENTITY, not by the component the engine resolved: a pane the connect-first
        // order already staged into the vessel stays where it is, and the exact-slot placeholder
        // retires with the promotion instead of the pane moving twice.
        if (me.tearOutEmbodiment.isStaged(itemId)) {
            return me.tearOutEmbodiment.promote({itemId, windowId}) !== false
        }

        if (me.getPopupState(target.workspaceKey)?.host) return true;
        return super.reparentDockPane(me.paneCache[itemId] || pane, target, itemId)
    }

    /**
     * A vessel bound its reserved slot: the engine recorded the connection (pre-terminal) or moved the
     * committed pane into it (terminal-first). Pre-terminal, the SAME live pane embodies into the
     * vessel right away while a hidden exact-slot placeholder keeps the source tab/card indices
     * coherent — model truth stays untouched until the terminal. Terminal-first, the vessel becomes a
     * dock target. The instance moves trees; nothing is recreated.
     * @param {Object} context
     * @param {Neo.controller.Application} context.app
     * @param {Object} context.connection
     * @param {String} context.itemId
     * @param {String} context.windowId
     * @protected
     */
    async afterTearOutWindowConnect({app, connection, itemId, windowId}) {
        let me             = this,
            {workspaceKey} = connection;

        if (me.nativeWindows?.getOwner(me.id, workspaceKey)?.windowId === windowId) {
            await me.registerVesselWorkspaceTarget({app, itemId, windowId, workspaceKey});
            return
        }

        let staged = await me.tearOutEmbodiment.stage({itemId, windowId});

        // A re-entry, cancel or physical death may retire the vessel while the cross-window render
        // transaction is still painting; the connection this stage began for is then gone, and a dead
        // generation must never publish itself. A terminal landing meanwhile promoted the stage.
        if (
            staged && (me.isDestroyed || (
                me.nativeWindows?.getConnection(me.id, workspaceKey) !== connection && me.nativeWindows?.getOwner(me.id, workspaceKey)?.windowId !== windowId
            ))
        ) {
            me.tearOutEmbodiment.restore({itemId, windowId})
        }
    }

    /**
     * @summary Clears Workstation's gesture presentation before shared native-release handling.
     * @param {Object} data Group and retiring window generation.
     * @returns {Promise<Object|Boolean>}
     */
    async onNativeWindowRelease(data) {
        let me = this, {windowId} = data;
        if (me.isDestroyed || data.groupId !== me.topologyGroupId) return;
        if (windowId) {
            Neo.manager.DragCoordinator?.clearNativeWindowDropCandidate(windowId, {restoreSource: false});
            Neo.manager.DragCoordinator?.endNativeGesture(windowId);
            me.vesselProxyEmbodiment.restoreByWindow(windowId);
            me.retireReleasedPark(data)
        }
        return super.onNativeWindowRelease(data)
    }

    /**
     * @summary A released vessel takes its native park with it. The coordinator's committed terminal
     * disposes a park, and the candidate this release cleared never reaches it, so a slot left behind
     * would refuse every later titlebar drop.
     * @param {Object} data
     * @param {String} data.windowId
     * @param {String} [data.workspaceKey]
     * @protected
     */
    retireReleasedPark({windowId, workspaceKey}) {
        let park     = this.nativeVesselParkHandlers,
              vessel = park?.transition?.vessel ?? park?.parkedVessel,
              itemId = vessel?.itemId;

        if (itemId && (workspaceKey === vessel.workspaceKey || this.resolveTearOutVessel(itemId, vessel.workspaceKey)?.windowId === windowId)) {
            park.onVesselRetired({itemId, retirement: true})
        }
    }

    /**
     * @summary Supplies the restored Workstation page at its Group-owned relative frame position.
     * @param {Object} reservation The shared manager's reserved workspace identity.
     * @returns {Object}
     */
    getNativeWindowOpenConfig(reservation) {
        let params     = new URLSearchParams({workspace: reservation.workspaceKey, theme: this.theme}),
              hint     = this.getPlacementHints()[reservation.workspaceKey],
              frame    = WindowManager.get(this.windowId)?.outerRect,
              placed   = [frame?.x, frame?.y, hint?.dx, hint?.dy].every(Number.isFinite),
              position = placed ? `,left=${Math.round(frame.x + hint.dx)},top=${Math.round(frame.y + hint.dy)}` : '';
        return {topologyIdentity: reservation, url: `./index.html?${params}`, windowFeatures: `width=700,height=600${position}`,
            windowId: this.windowId, windowName: `workstation-restored-${crypto.randomUUID()}`}
    }

    /**
     * @summary Records the shared return outcome after generic pane ownership cleanup.
     * @param {Object} receipt
     * @returns {void}
     */
    onDockWorkspaceReturn(receipt) {
        super.onDockWorkspaceReturn(receipt);
        this.lastVesselRestoreReceipt = receipt;
        if (receipt.returned && this.lastCrossWindowTransfer?.sourceWorkspaceId === receipt.workspaceId) {
            this.lastCrossWindowTransfer.topologyExited = true
        }
    }

    /**
     * The engine cleared a vessel's ownership records — on its release, its lease running out, or a
     * refused recovery — and brought a committed item home. The native park and, unless the
     * workspace survives headless, the vessel target retire with it.
     * @param {Object} data
     * @param {String} data.itemId
     * @param {String} data.workspaceKey The released vessel's Group key.
     * @param {Boolean} [data.recovered=true] `false` when the vessel's workspace stays registered headless.
     * @protected
     */
    afterTearOutWindowDisconnect({itemId, recovered=true, workspaceKey}) {
        let me = this;

        me.nativeVesselParkHandlers.onVesselRetired({itemId, retirement: true});
        recovered && me.retireVesselWorkspaceTarget(workspaceKey)
    }

    /**
     * @summary Releases root-owned services and pane content after window resources have retired.
     * The concrete Workspace supplies this one cleanup hook; engine teardown follows it.
     * @protected
     */
    destroyWorkspaceContent() {}

    /** @summary Retires window resources before root content and the engine view tree. @param {...*} args */
    destroy(...args) {
        let me = this;

        me.getPopupStates().forEach(state => state.host?.destroy());
        me.workspaceSet?.destroy();
        me.dragAffordances?.destroy();
        me.nativeVesselParkHandlers?.destroy();
        me.vesselTransaction?.destroy();
        me.vesselProxyEmbodiment?.destroy();
        me.tearOutEmbodiment?.destroy();
        Object.keys(me.provisionalVesselChromes).forEach(windowId => me.retireProvisionalVesselChrome(windowId));

        me.destroyWorkspaceContent();
        super.destroy(...args)
    }
}

export default Neo.setupClass(VesselWorkspace);
