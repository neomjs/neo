import BoardPane                           from './BoardPane.mjs';
import Container                           from '../../../src/container/Base.mjs';
import DockDropIndicators                  from '../../../src/dashboard/dock/interaction/DropIndicators.mjs';
import DockPreview                         from '../../../src/dashboard/dock/interaction/Preview.mjs';
import DockProjectionReconciler            from '../../../src/dashboard/dock/projection/Reconciler.mjs';
import DockService                         from '../../../src/ai/client/DockService.mjs';
import Feed                                from '../store/Feed.mjs';
import FeedPane                            from './FeedPane.mjs';
import GanttPane                           from './GanttPane.mjs';
import NativeVesselTransaction             from '../../../src/dashboard/dock/window/NativeVesselTransaction.mjs';
import People                              from '../store/People.mjs';
import Persistence                         from '../../../src/dashboard/dock/model/Persistence.mjs';
import PerspectiveLibrary                  from '../../../src/dashboard/dock/persistence/PerspectiveLibrary.mjs';
import PlanLinks                           from '../store/PlanLinks.mjs';
import PlanTasks                           from '../store/PlanTasks.mjs';
import ResidentComponent                   from './ResidentComponent.mjs';
import Scale                               from '../store/Scale.mjs';
import ScalePane                           from './ScalePane.mjs';
import SchedulerPane                       from './SchedulerPane.mjs';
import StateProvider                       from '../../../src/state/Provider.mjs';
import StatusComponent                     from './StatusComponent.mjs';
import TopologyLibrary                     from '../../../src/dashboard/dock/persistence/TopologyLibrary.mjs';
import TopologyToolbar                     from './TopologyToolbar.mjs';
import TourToolbar                         from './TourToolbar.mjs';
import TransactionManager                  from '../../../src/manager/Transaction.mjs';
import VesselWorkspace                     from './VesselWorkspace.mjs';
import WindowManager                       from '../../../src/manager/Window.mjs';
import WorkItems                           from '../store/WorkItems.mjs';
import WorkspaceController                 from './WorkspaceController.mjs';
import WorkspaceDocument                   from '../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import {isDescriptor}                      from '../../../src/core/ConfigSymbols.mjs';
import {initialTourState, initialDocument} from '../tour/denseWorkstation.mjs';
import {planningAxis}                      from './planningCalendar.mjs';
import '../../../src/button/Base.mjs';
import '../../../src/tab/Container.mjs';
import '../../../src/toolbar/Base.mjs';

/**
 * The planning arrangement: the team's board above its schedule, two views of one set of work items. The
 * release plan is the board's neighbour tab, so it too stands above the schedule on the same calendar, and
 * each pane gets the height it needs in one window.
 * @type {Object}
 */
const planningDocument = Object.freeze({
    schema: 'neo.dock.zone.v1',
    root  : 'root',
    items : {
        board    : {title: 'Team board'},
        gantt    : {title: 'Release plan'},
        scheduler: {title: 'Team schedule'}
    },
    nodes: {
        root            : {type: 'edge-zone', zones: {center: {nodeId: 'planning-split'}}},
        'planning-split': {type: 'split', orientation: 'vertical', children: ['plan-tabs', 'schedule-tabs'], sizes: [0.58, 0.42]},
        'plan-tabs'     : {type: 'tabs', items: ['board', 'gantt'], activeItemId: 'board'},
        'schedule-tabs' : {type: 'tabs', items: ['scheduler'], activeItemId: 'scheduler'}
    }
});

/**
 * @summary Workstation: the dense, themed, living-data workstation showcase.
 *
 * The workspace owns one committed `dockZone.v1` document, one root StateProvider and the
 * provider-created Store<Model> instances; the Feed store owns its one producer. Pane instances are cached
 * and parked across coarse dock projections, so split/return/overflow operations preserve
 * the owning grid and store identities. Built-in grid and Sparkline families own pooling,
 * hydration, and OffscreenCanvas registration; this class owns only composition and story.
 *
 * Two arrangements are declared: the shipped operations room and the planning desk, whose panes
 * share the provider's plan stores.
 *
 * @class Workstation.view.Workspace
 * @extends Workstation.view.VesselWorkspace
 */
class Workspace extends VesselWorkspace {
    static config = {
        /**
         * @member {String} className='Workstation.view.Workspace'
         * @protected
         */
        className: 'Workstation.view.Workspace',
        /**
         * @member {String} activePerspective='shipped'
         */
        activePerspective: 'shipped',
        /**
         * @member {String[]} additionalThemeFiles
         */
        additionalThemeFiles: [
            'Workstation.view.Viewport',
            'Neo.dashboard.Container',
            'Workstation.view.Workspace'
        ],
        /**
         * The labels the arrangement switch and the command palette give the declared arrangements,
         * keyed by perspective name. A subclass that declares its own arrangement in {@link #perspectives}
         * adds `{<name>: {iconCls, text}}` here. The map merges shallowly, so the engine's two stay.
         * A declared arrangement without a label gets no button and no command.
         * @member {Object} arrangementLabels
         */
        arrangementLabels: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                planning: {iconCls: 'fa fa-calendar-days', text: 'Planning'},
                shipped : {iconCls: 'fa fa-gauge-high',    text: 'Operations'}
            }
        },
        /**
         * @member {String[]} cls
         */
        cls: ['workstation-workspace'],
        /**
         * @member {Neo.controller.Component} controller
         */
        controller: WorkspaceController,
        /**
         * The projection mounts into the dock-host child built in `construct` — the preview
         * renderer and drop indicators live beside the projected shell as persistent siblings.
         * @member {String|null} dockHostReference='dock-host'
         */
        dockHostReference: 'dock-host',
        /**
         * @member {Object} domListeners
         */
        domListeners: {keyup: 'onCommandsShortcut'},
        /**
         * @member {String} flipMarkerPrefix='workstation-pane-'
         */
        flipMarkerPrefix: 'workstation-pane-',
        /**
         * @member {Object} layout
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * The declared arrangements: `construct` keeps supplying the saved main document, so
         * `dock.perspective.modified` reads live-versus-declared while a torn-out pane stays owned by
         * its vessel. A cold boot without a saved main document starts from `shipped`, and
         * {@link #resetTopology} restores the active one, so a subclass declares its own here.
         * @member {Object} perspectives
         */
        perspectives: {shipped: initialDocument, planning: planningDocument},
        /**
         * The preview design-language switch (the design-exploration selector): the value maps to a
         * `neo-preview-lang-<value>` modifier cls on the dock host, so skin variants swap live — on
         * the workspace config, from a tour script, or from the console — without touching behavior.
         * `null` renders the default affordance family.
         * @member {String|null} previewLanguage_=null
         * @reactive
         */
        previewLanguage_: null,
        /**
         * The one root provider owns every store; cached panes receive these exact instances, in any
         * window. The planning panes share `workItems`, the record store both the schedule and the board show.
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                popupGuidance: {message: null, visible: false},
                tour         : initialTourState
            },
            stores: {
                feed     : {module: Feed},
                people   : {module: People},
                planLinks: {module: PlanLinks},
                planTasks: {module: PlanTasks},
                scale    : {module: Scale},
                workItems: {module: WorkItems}
            }
        },
        /**
         * The class `construct` builds the controls row's status readout from. An app that extends the
         * Workstation names its own readout class here, through a `Workstation.view.Workspace` subclass or
         * the workspace config object: `statusModule: MyStatusComponent`.
         * @member {Class} statusModule=StatusComponent
         */
        statusModule: StatusComponent,
        /**
         * @member {Object} vdom
         */
        vdom: {'aria-keyshortcuts': 'Alt+Shift+K'}
    }

    /**
     * @summary A valid document for a workspace that owns no panes.
     *
     * @description The empty **edge-root** shape, not an emptied tree. Detaching a workspace's last
     * pane prunes its final tabs node and leaves `root` pointing at a node that no longer exists, so
     * the result is refused; an edge zone with no zones validates and projects as an empty container.
     * Established by @neo-gpt-emmy's counterexample after I had reported the pruned shape as proof
     * that no valid empty document existed.
     * @returns {Object}
     */
    static createEmptyWorkspaceDocument() {
        return {schema: 'neo.dock.zone.v1', root: 'root', items: {}, nodes: {root: {type: 'edge-zone', zones: {}}}}
    }

    /**
     * @summary Whether two trends draw the same normalised sparkline: same length and same deltas.
     * @param {Number[]} [a]
     * @param {Number[]} [b]
     * @returns {Boolean}
     */
    static sameSparklineShape(a, b) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.length > 1
            && a.every((value, index) => index === 0 || value - a[index - 1] === b[index] - b[index - 1])
    }

    /**
     * @member {Neo.ai.client.DockService|null} dockService=null
     */
    dockService = null
    /**
     * @member {Object} paneCache={}
     * @protected
     */
    paneCache = {}
    /**
     * The named-layout home for the Neural Link perspective trio — the client DockService
     * resolves `holder.perspectiveStore`, so instantiating it here activates capture (stored),
     * list, and restore for this one Workspace. Restore rides the store's fail-closed
     * `loadPerspective` plus this view's `onDockZoneDocumentChange`
     * commit seam — the same path `execute_dock_operation` commits through.
     * @member {Neo.dashboard.dock.persistence.PerspectiveLibrary|null} perspectiveStore=null
     */
    perspectiveStore = null
    /**
     * Identifies the latest theme selection, so a toggle still loading or revealing commits only while it is current.
     * @member {Number} themeRequest=0
     * @protected
     */
    themeRequest = 0
    /**
     * One Group's durable keyed records, independent of the single-Workspace perspective library.
     * @member {Neo.dashboard.dock.persistence.TopologyLibrary|null} topologyLibrary=null
     */
    topologyLibrary = null

    /**
     * @summary The topology collection belongs to the Group library, including writes from DockService.
     * @returns {Object|null}
     */
    get topologyCollection() {
        return this.topologyLibrary?.collection ?? null
    }

    /**
     * @summary Routes a validated collection adoption through its one owner.
     * @param {Object} value
     */
    set topologyCollection(value) {
        this.topologyLibrary.collection = value
    }

    /**
     * @summary Creates all cold semantic owners before constructing their presentation.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Object.assign(me, {
            dockModel       : WorkspaceDocument.clone(me.initialTopology?.workspaces[Workspace.MAIN_WORKSPACE_ID] ?? me.perspectives.shipped),
            dockService     : Neo.create(DockService, {}),
            perspectiveStore: Neo.create(PerspectiveLibrary, {declaredPerspectives: () => me.declaredPerspectives()})
        });
        me.topologyLibrary ??= Neo.create(TopologyLibrary, {
            collection          : Persistence.createTopologyCollection([], {activeLayoutId: null}).collection,
            declaredPerspectives: me.declaredPerspectives.bind(me)
        });
        // A saved record may equal the shipped perspective but never take its name, whoever built the library.
        me.topologyLibrary.declaredPerspectives ??= me.declaredPerspectives.bind(me);
        me.initializeWorkspaceTopology();

        me.getStateProvider().getStore('feed').appendBatch(25);

        me.add([{module: TourToolbar}, {
            module: Container,
            cls   : ['workstation-controls'],
            flex  : 'none',
            items : [{module: me.statusModule, flex: 1}, {module: TopologyToolbar, workspace: me}],
            layout: {ntype: 'flexbox', align: 'center', direction: 'row', wrap: 'wrap'}
        }, {
            module: Container,
            cls   : ['workstation-dock-host', 'neo-dashboard', 'neo-dashboard-dock-query-host'],
            flex  : 1,
            // The projection child is index 0 and the ONLY child the shared reconciler stages;
            // the preview renderer + indicator menu are PERSISTENT siblings (absolute overlays
            // via the skin) — object permanence across every re-projection.
            items: [me.projectDockModel(), {
                module   : DockPreview,
                reference: 'dock-preview'
            }, {
                module   : DockDropIndicators,
                reference: 'drop-indicators'
            }, {
                bind     : {
                    hidden: data => !data.popupGuidance.visible,
                    text  : data => data.popupGuidance.message || ''
                },
                cls      : ['workstation-popup-guidance'],
                hidden   : true,
                ntype    : 'component',
                reference: 'popup-guidance',
                role     : 'status'
            }],
            layout   : {ntype: 'fit'},
            reference: 'dock-host'
        }]);

        me.initializeVesselResources();

        // The reactive afterSet fires before the dock host exists during construction —
        // re-apply the active language now that the host is live (both orders converge).
        me.previewLanguage && me.afterSetPreviewLanguage(me.previewLanguage, null);

        me.syncThemeToggle(me.theme);
        me.getStateProvider().getStore('feed').start()
    }

    /**
     * @summary Swaps the preview design-language modifier cls on the dock host.
     * Fires before the host exists during construction — the construct-time add path re-applies the
     * active value once the host is live, so both orders resolve to the same cls state.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetPreviewLanguage(value, oldValue) {
        let host = this.getReference('dock-host');

        if (host) {
            oldValue && host.removeCls(`neo-preview-lang-${oldValue}`);
            value    && host.addCls(`neo-preview-lang-${value}`)
        }
    }

    /**
     * @summary Lets the Group library own the reconnect lease and durable disposal of this root.
     * @returns {Boolean}
     */
    attachTopologyLibrary() {
        let me = this;

        return me.topologyLibrary.attachGroup({
            capture: () => me.captureTopology(),
            dispose: () => me.destroy(),
            groupId: me.topologyGroupId,
            manager: TransactionManager
        })
    }

    /**
     * @summary Captures the full keyed composition under its explicit active layout identity.
     * The record's declared origin is the accepted-write identity, never the collection's pointer.
     * @param {String} [layoutId] Defaults to the collection's save pointer, or the new-root name `default`.
     * @returns {Object} The finite topology producer receipt.
     */
    captureTopology(layoutId=this.topologyCollection?.activeLayoutId ?? 'default') {
        let me       = this,
            selected = me.topologyCollection?.topologies?.[layoutId];

        return Persistence.captureTopologyPerspective(me.getDockTopologyWorkspaces(), {
            layoutId,
            metadata      : {...selected?.metadata, ...me.perspectiveProvenance()},
            placementHints: me.getPlacementHints(),
            title         : selected?.title ?? layoutId,
            ...(selected && Object.hasOwn(selected, 'revision') && {revision: selected.revision}),
            ...(selected && Object.hasOwn(selected, 'perspectiveName') && {perspectiveName: selected.perspectiveName})
        })
    }

    /**
     * @summary Commits the documents of another declared arrangement together with its name, as one Group row.
     *
     * @description The engine's perspective selection owns the name as a Group participant and adopts it
     * from the write that names it. Writing the documents and the name together keeps the switch a single
     * history row, and the descriptor names both sides of it, so undo projects the previous arrangement
     * by name as well as by document.
     * @param {Object} workspaces One document per registered workspace key
     * @param {String} name The declared arrangement the write switches to
     * @returns {Promise<Object>} `{errors, transactionId}`; a rolled-back write names its cause in `errors`
     * @protected
     */
    async commitArrangement(workspaces, name) {
        let me        = this,
            selection = me.perspectiveSelection;

        try {
            await selection.attachGroup();

            let result = await TransactionManager.write({
                cause  : 'perspective',
                changes: [
                    ...Object.entries(workspaces).map(([workspaceKey, input]) => ({workspaceKey, input})),
                    me.perspectiveOriginChange({declaredPerspective: name})
                ],
                descriptor: {operation: 'restorePerspective', workspaceKey: selection.workspaceKey(), before: selection.committedName, after: name},
                groupId   : me.topologyGroupId,
                provenance: {origin: 'human'}
            });

            return {errors: [], transactionId: result.transactionId}
        } catch (error) {
            return {errors: [`arrangement commit rolled back: ${error.message}`]}
        }
    }

    /**
     * @summary Applies the model-owned presentation shared by cached and fresh panes.
     * @param {Object} data
     * @param {Object} data.item
     * @param {String} data.itemId
     * @param {Neo.component.Base} data.pane
     * @returns {Neo.component.Base}
     * @protected
     */
    configurePane({item, itemId, pane}) {
        // The adapter can decorate plain configs, but this showcase deliberately returns LIVE
        // instances. Carry the canonical tab header on the instance itself so tab.Container and
        // Neo.tab.plugin.Overflow receive a meaningful title.
        pane.header = {text: this.getPaneHeaderText(itemId, item)};
        pane.addCls(`workstation-pane-${itemId}`);

        return pane
    }

    /**
     * @summary Creates one view; data panes borrow the provider's stores, and the planning panes share
     * the planning calendar of the day their plan was seeded from.
     * @param {String} itemId
     * @param {Object} item
     * @returns {Neo.component.Base}
     * @protected
     */
    createPane(itemId, item) {
        let provider = this.getStateProvider();

        if (itemId === 'scale') return Neo.create(ScalePane, {store: provider.getStore('scale')});
        if (itemId === 'feed') return Neo.create(FeedPane, {store: provider.getStore('feed')});
        if (itemId === 'board') return Neo.create(BoardPane, {people: provider.getStore('people'), store: provider.getStore('workItems')});

        if (itemId === 'scheduler') {
            let workItems = provider.getStore('workItems');

            return Neo.create(SchedulerPane, {
                ...planningAxis(workItems.baseDate),
                eventStore: workItems,
                store     : provider.getStore('people')
            })
        }

        if (itemId === 'gantt') {
            let tasks = provider.getStore('planTasks');

            return Neo.create(GanttPane, {
                ...planningAxis(tasks.baseDate),
                dependencyStore: provider.getStore('planLinks'),
                store          : tasks
            })
        }

        return Neo.create(ResidentComponent, {itemId, title: item?.title ?? itemId})
    }

    /**
     * @summary Releases content owned by this composition after vessel resources have retired.
     * The provider's own teardown destroys its created stores; passed-in stores remain borrowed.
     * @protected
     */
    destroyWorkspaceContent() {
        let me = this;

        me.dockService?.destroy();
        me.perspectiveStore?.destroy();
        me.topologyLibrary?.destroy();
        Object.values(me.paneCache).forEach(pane => pane?.isDestroyed || pane?.destroy?.());
        me.paneCache = {}
    }

    /**
     * @summary Returns the model-owned tab label used by both staged projection shells and live panes.
     * The shared resolver keeps a placeholder-built tab bar structurally identical to the one
     * a live pane would have produced, including natural widths for the overflow plugin.
     * @param {String} itemId
     * @param {Object} item
     * @returns {String}
     */
    getPaneHeaderText(itemId, item) {
        return {
            audit    : 'Audit',
            commits  : 'Commits',
            graph    : 'Graph',
            inspector: 'Inspector',
            metrics  : 'Metrics',
            queues   : 'Queues',
            scale    : '100k Matrix'
        }[itemId] ?? item?.title ?? itemId
    }

    /**
     * @summary Returns one cached pane identity for Neural Link continuity receipts.
     * @param {String} itemId
     * @returns {String|null}
     */
    getPaneIdentity(itemId) {
        let me   = this,
            pane = me.paneCache[itemId],
            item = me.dockModel.items[itemId];

        if (pane && !pane.isDestroyed) return pane.id;

        if (!item) {
            for (let state of me.getPopupStates()) {
                item = state.document?.items?.[itemId];

                if (item) break
            }
        }

        return item ? me.resolvePane(itemId, item).id : null
    }

    /**
     * @summary The live projection shell's instance id: during a staged projection's visibility swap,
     * the incoming shell's ({@link Neo.dashboard.dock.projection.Reconciler#liveShell}).
     *
     * The discriminator between the reconciler's stable-topology fast path (shell retained) and the
     * staged full path (shell replaced). Pane instances AND their DOM survive either path; only the
     * shell identity flips.
     * @returns {String|null}
     */
    getShellIdentity() {
        return DockProjectionReconciler.liveShell(this.getDockHost(), this.dockShellIndex)?.id ?? null
    }

    /**
     * @summary Returns a serializable identity receipt for one live logical tab surface. During a staged
     * projection's visibility swap it reads the incoming shell, which by then holds the projected tabs.
     * @param {String} nodeId
     * @returns {Object|null}
     */
    getTabChromeIdentity(nodeId) {
        let me    = this,
            shell = DockProjectionReconciler.liveShell(me.getDockHost(), me.dockShellIndex),
            tab   = DockProjectionReconciler.collectProjectedTabs(shell).get(nodeId);

        if (!tab) return null;

        let bar     = tab.getTabBar(),
            body    = tab.getCardContainer(),
            plugin  = bar.getPlugin('tab-overflow'),
            buttons = {};

        Object.entries(me.paneCache).forEach(([itemId, pane]) => {
            let index = body.items.indexOf(pane);

            index > -1 && (buttons[itemId] = bar.items[index]?.id || null)
        });

        return {
            bodyId           : body.id,
            buttons,
            containerId      : tab.id,
            headerId         : bar.id,
            overflowControlId: plugin?.control?.id || null,
            overflowPluginId : plugin?.id || null,
            stripId          : tab.getTabStrip().id
        }
    }

    /**
     * @summary The main views of this app's other render targets, one for each open vessel.
     * @returns {Neo.component.Base[]}
     */
    getThemeTargets() {
        return (Neo.appsByName?.[this.appName] || []).map(app => app?.mainView).filter(view => view && view !== this)
    }

    /**
     * @summary The declared arrangements that have a label, in declaration order: what the arrangement
     * switch and the command palette offer.
     * @returns {Object[]} One `{iconCls, name, text}` per labelled arrangement
     */
    labelledArrangements() {
        let labels = this.arrangementLabels ?? {};

        return this.declaredPerspectives().filter(name => labels[name]).map(name => ({name, ...labels[name]}))
    }

    /**
     * @summary Loads a theme into the app's other windows, for a reveal that crosses all of them.
     *
     * This window has its sheets by now, so they come from the browser's cache. A window that still needs longer than
     * 300 ms is left out: it takes the theme once its own sheets are in ({@link #setWorkspaceTheme}).
     * @param {String} theme
     * @returns {Promise<String[]>} The ids of the windows that can paint the theme
     */
    async loadThemeIntoTargets(theme) {
        let me    = this,
            ready = [],
            loads = me.getThemeTargets().map(view => view.loadTheme(theme).then(loaded => {
                loaded && ready.push(view.windowId)
            }, () => {
                // The failure leaves that window its theme, and `setWorkspaceTheme()` tries again
            }));

        await Promise.race([Promise.all(loads), me.timeout(300)]);

        return ready
    }

    /**
     * @summary Hands the arrangement switch its arrangements: the perspectives are declared only now.
     * @protected
     */
    onAfterConstructed() {
        super.onAfterConstructed();

        this.down({reference: 'tour-bar'}).arrangements = this.labelledArrangements()
    }

    /**
     * @summary Assigns a new trend array to a registered visible scale record and refreshes the
     * viewport pool. Coarse dock projection preserves cached pane identities, while a resized
     * viewport pool can allocate new Canvas cells whose registration settles asynchronously;
     * the bounded wait observes that lifecycle fact instead of guessing with a screenplay delay.
     * @param {String|null} [componentId=null] Optional exact visible Sparkline identity.
     * @returns {Promise<Object|Boolean>}
     */
    async pulseScaleSparkline(componentId=null) {
        let me   = this,
            pane = me.paneCache.scale,
            sparkline,
            record;

        for (let attempt = 0; attempt < 40; attempt++) {
            if (componentId) {
                sparkline = Neo.getComponent(componentId)
            } else {
                sparkline = pane?.body?.items.flatMap(row => Object.values(row.components || {}))
                    .find(candidate => candidate.offscreenRegistered && candidate.record)
            }

            record = sparkline?.record;

            if (record && sparkline.offscreenRegistered) break;

            await me.timeout(50)
        }

        if (!record || !sparkline?.offscreenRegistered) return false;

        let previous = record.trend,
            sequence = me.getStateProvider().getStore('feed').sequence,
            trend;

        // The seed (`store/Scale.mjs`) and this pulse draw their deltas from one family of nine
        // cyclic patterns, and the sparkline normalises its values, so a picture is its deltas: a
        // pulse whose pattern equals the record's current one repaints the identical picture and
        // a Canvas receipt reads "unchanged" while the values did change. Advance the pattern
        // until the deltas differ — the nine shifts are distinct twelve-point windows, so at most
        // one of them can match.
        for (let offset = 0; offset < 9; offset++) {
            let signal = previous.at(-1) ?? 50;

            trend = Array.from({length: 12}, (_, point) => {
                signal = Math.max(8, Math.min(92, signal + ((sequence + offset + point * 5) % 9) - 4));
                return signal
            });

            if (!Workspace.sameSparklineShape(previous, trend)) break
        }

        record.trend = trend;
        pane?.repaintCells();

        return {componentId: sparkline.id, recordId: record.id, values: [...record.trend]}
    }

    /**
     * @summary Adopts only the exact replacement committed by the base recreate transaction.
     * @param {String} itemId
     * @param {Neo.component.Base} livePane
     * @param {Object} [options]
     * @returns {{errors:String[],pane:?Neo.component.Base}|null}
     * @protected
     */
    recreateDockPane(itemId, livePane, options) {
        let result = super.recreateDockPane(itemId, livePane, options);

        if (result?.pane && result.errors.length === 0) {
            this.paneCache[itemId] = result.pane
        }

        return result
    }

    /**
     * @summary Returns the workspace to a declared arrangement, by default the one it is in, in one undoable commit.
     *
     * @description The arrangement's captured document is committed for `main`, and every other
     * workspace gives back the panes it lists, or on a switch all of them — in the SAME write. Both
     * halves matter:
     *
     * - **Give the panes back, do not just restore main.** A pane torn into a window is still listed
     *   by the declared document, so restoring that document beside an untouched popup would leave it
     *   owned twice — an invalid topology `Persistence` refuses to capture, making a reset that
     *   reports success unpersistable.
     * - **A workspace left with nothing becomes the empty edge-root, not a pruned tree.** Detaching
     *   a workspace's last pane prunes its final tabs node and leaves `root` dangling; replacing the
     *   document with `{root: 'root', items: {}, nodes: {root: {type: 'edge-zone', zones: {}}}}`
     *   validates and projects as an empty container.
     *
     * **Every participant is retained, and that is what makes the reset undoable.** Unregistering
     * one would happen outside the transaction, so `undo` could not restore it: the commit would
     * roll back to a document whose panes lived in a workspace that no longer exists, and the torn-out
     * pane would end up owned by nobody. Keeping every key in the write keeps the whole reset inside
     * the one history row that reverses it.
     *
     * Committing through the Group rather than assigning `dockModel` is what makes the result
     * durable: a direct field write fires no commit event, so the auto-save never runs and the old
     * topology returns on the next reload. `WorkspaceSet.write` appends, so this is one ordinary
     * history row — which is why it needs no confirmation ceremony.
     *
     * Not `startBlankRoot()`: that admits `{topologyIdentity: {}}` for the load-failure path, and
     * blank is not default.
     *
     * Naming another arrangement switches to it, and every window then gives back every pane: one the
     * next arrangement does not list belongs to the arrangement being left, which lists it in main again
     * when the viewer returns, so its window can never dock it into the wrong one. The same write carries
     * the arrangement's name ({@link #commitArrangement}), so undo restores both and a save records it.
     *
     * **A window the write empties closes** once the projections have landed its panes, as an undo or
     * redo closes one ({@link Neo.dashboard.dock.window.NativeVesselTransaction#closeWorkspaceWindow}),
     * so no window is left on screen blank; undo fills its workspace again and the replay re-opens a window.
     * @param {String} [name] A declared perspective; defaults to the active one
     * @returns {Promise<{errors: String[], reset: Boolean, transactionId: String|null}>}
     */
    async resetTopology(name) {
        let me         = this,
            workspaces = me.getDockTopologyWorkspaces();

        // Not a defensive guard: with no main workspace registered there is no entry for the declared
        // document to replace, so the commit would ADD a key and be refused for naming something
        // unregistered. Refusing here names the actual cause instead of the seam's generic shape.
        if (!Object.hasOwn(workspaces, Workspace.MAIN_WORKSPACE_ID)) {
            return {errors: ['the main workspace is not registered'], reset: false, transactionId: null}
        }

        let active   = me.perspectiveSelection.committedName,
            declared = me.perspectiveSelection.document(name ??= active);

        if (!declared) return {errors: [`"${name}" is not a declared arrangement`], reset: false, transactionId: null};

        let listed    = new Set(Object.keys(declared.items ?? {})),
            switching = name !== active,
            next      = {[Workspace.MAIN_WORKSPACE_ID]: declared},
            emptied   = [],
            refusals  = [];

        for (let [workspaceKey, document] of Object.entries(workspaces)) {
            if (workspaceKey === Workspace.MAIN_WORKSPACE_ID) continue;

            let owned   = Object.keys(document?.items ?? {}),
                reclaim = switching ? owned : owned.filter(itemId => listed.has(itemId));

            if (!reclaim.length) {
                next[workspaceKey] = document;
                continue
            }

            if (reclaim.length === owned.length) {
                next[workspaceKey] = Workspace.createEmptyWorkspaceDocument();
                emptied.push(workspaceKey);
                continue
            }

            // Partial reclaim: the same two steps `Operations.transferItem` performs on its source
            // side, then through the shared fail-closed commit so the result is normalized and
            // validated rather than assumed well-formed.
            let working = WorkspaceDocument.clone(document);

            reclaim.forEach(itemId => {
                WorkspaceDocument.detachFromTabs(working, itemId);
                delete working.items[itemId]
            });

            let result = WorkspaceDocument.commit(document, working);

            result.errors.length ? refusals.push(...result.errors) : next[workspaceKey] = result.document
        }

        // A workspace that cannot give a declared pane back is a refusal, not something to commit
        // around: committing the rest would restore main while leaving the duplicate in place.
        if (refusals.length) return {errors: refusals, reset: false, transactionId: null};

        let {errors, transactionId} = switching
            ? await me.commitArrangement(next, name)
            : await me.commitDockTopologyWorkspaces(next, {name: 'default', provenance: {origin: 'human'}});

        if (errors.length) return {errors, reset: false, transactionId: transactionId ?? null};

        // Bound participants settle their own projections. Headless owners retain the committed
        // document, but their rendering waits for a future mount and cannot gate this reset.
        await Promise.all([
            me.refreshPromise,
            ...me.getPopupStates().filter(state => state.host?.windowId != null).map(state => state.host.refreshPromise)
        ].map(promise => Promise.resolve(promise).catch(() => {})));

        // Only then does a window this write emptied close, its panes landed, through its Group binding as an
        // undo's does. Its vessel's ownership retires with it, as after a transfer home, so the item's next
        // tear-out takes this workspace again rather than minting another beside it.
        await Promise.all(emptied.map(async workspaceKey => {
            if (await NativeVesselTransaction.closeWorkspaceWindow(me.workspaceSet, workspaceKey)) {
                me.nativeWindows?.recordOwner(me.id, workspaceKey, null)
            }
        }));

        return {errors, reset: true, transactionId: transactionId ?? null}
    }

    /**
     * @summary Creates a replacement without publishing it to the live pane cache.
     * @param {String} itemId
     * @param {Object} item
     * @returns {Neo.component.Base}
     */
    resolveFreshPane(itemId, item) {
        let me = this;

        return me.configurePane({item, itemId, pane: me.createPane(itemId, item)})
    }

    /**
     * @summary Returns the one live pane instance for an item id.
     * @param {String} itemId
     * @param {Object} item
     * @returns {Neo.component.Base}
     */
    resolvePane(itemId, item) {
        let me    = this,
            cache = me.paneCache,
            pane  = cache[itemId];

        if (!pane || pane.isDestroyed) {
            pane = cache[itemId] = me.createPane(itemId, item)
        }

        return me.configurePane({item, itemId, pane})
    }

    /**
     * @summary Saves a named multi-workspace composition and waits for durable acknowledgement.
     *
     * A command on the component, beside the state it reads — the keyed documents, the placement
     * hints, the library and the Group — and the address the Neural Link already uses.
     * @param {String} [layoutId]
     * @returns {Promise<Object>}
     */
    async saveTopology(layoutId) {
        let me    = this,
            group = TransactionManager.get(me.topologyGroupId);

        if (!group || me.isDestroyed) return {persisted: false, current: false, errors: ['workspace is no longer open']};

        let {queue} = group;

        await queue;

        if (TransactionManager.get(group.id) !== group || group.queue !== queue) {
            return {persisted: false, current: false, errors: ['workspace changed while waiting to save']}
        }

        let {topology, errors} = me.captureTopology(layoutId);

        if (errors.length) return {persisted: false, errors};

        let saved = me.topologyLibrary.save(topology, {activate: true, replace: true});

        if (saved.errors.length) return {persisted: false, errors: saved.errors};

        let result  = await me.topologyLibrary.persist(),
            current = me.captureTopology(topology.layoutId);

        return {
            ...result,
            current: result.current && group.queue === queue && !current.errors.length &&
                JSON.stringify(current.topology) === JSON.stringify(topology)
        }
    }

    /**
     * @summary Applies the theme to every render target of this app, not only to the workspace.
     *
     * A theme in Neo is a CSS class an ancestor carries, and `afterSetTheme` writes it onto the
     * component it was set on — so setting it here reaches this window's subtree and nothing else.
     * A tear-out vessel is a SECOND document driven by the same App Worker, whose only theme
     * carrier is the class the Stylesheet addon puts on its `body` at boot. Nothing propagates a
     * later flip across documents, so an open vessel stayed on the theme it was born with while
     * the workspace beside it changed.
     *
     * Fanning reaches the viewport because that is where this app's token bridge lives, so a vessel
     * restyles from its own theme class rather than inheriting a stale one from its boot-time body.
     * Retained panes following the previous app theme also follow the change: a rebuilt projection can
     * keep their old inherited config below a new unthemed parent. Different pane scopes stay their own.
     *
     * `Neo.appsByName[appName]` rather than `Neo.apps`: the worker-global registry is keyed by
     * window and can carry more than one app name (`controller/Application.mjs` indexes both), so
     * iterating it would let a Workstation toggle retheme an unrelated co-hosted app. The
     * name-keyed registry is the same set restricted to this app's own render targets — one window
     * today, one per open vessel tomorrow.
     *
     * Every selection, the Tour's included, supersedes a toggle still loading or revealing ({@link #toggleWorkspaceTheme}).
     * @param {String} theme
     * @returns {String}
     */
    setWorkspaceTheme(theme) {
        let me            = this,
            previousTheme = me.theme;

        me.themeRequest++;
        me.theme = theme;
        me.syncThemeToggle(theme);

        Object.values(me.paneCache).forEach(pane => {
            if (!pane.isDestroyed && (!pane.theme || pane.theme === previousTheme)) {
                pane.theme = theme
            }
        });

        me.getThemeTargets().forEach(view => {
            view.theme !== theme && (view.theme = theme)
        });

        return theme
    }

    /**
     * @summary Keeps the one theme control phrased as the available action. A theme's scheme is its name's suffix.
     * @param {String} theme
     */
    syncThemeToggle(theme) {
        let button  = this.getReference('theme-toggle'),
            isLight = theme?.endsWith('-light');

        if (button) {
            button.iconCls = isLight ? 'fa fa-moon' : 'fa fa-sun';
            button.text    = isLight ? 'Dark mode' : 'Light mode'
        }
    }

    /**
     * @summary Flips the workspace theme, revealed from the pointer where the browser supports it, in one wave through
     * this window and every vessel.
     *
     * The flip happens AFTER the awaited call, deliberately: `Neo.manager.Window#startReveal()` resolves once
     * the browser has captured the old state, and `delay` is the time this method has to mutate the DOM
     * before the new state is captured. Flipping first would let the transition capture the
     * already-changed DOM as both states and the reveal would play over no visible difference.
     *
     * The reveal is decorative, and that holds for every way it can fail: no View Transition API
     * returns false, a failed reveal is caught inside the engine, and a rejected remote round trip
     * is caught here. The flip runs in all three cases, so a browser or a transport that cannot
     * deliver the animation still behaves exactly as before.
     *
     * Raw pointer coordinates go to the engine rather than a radius computed here: where each window lies and how a
     * pseudo-element resolves a length stay decisions of the engine instead of gaining a copy per app.
     *
     * The other scheme loads into this window before the transition starts (`loadTheme`), as
     * `Neo.button.ThemeSwitcher`'s choice does: a load inside the delay would race the capture. The vessels follow
     * ({@link #loadThemeIntoTargets}). A toggle that a later selection superseded while it loaded or revealed, or a failed
     * load in this window, flips nothing.
     * @param {Object} [data] The click event. Absent coordinates yield NO circular reveal:
     * `createRevealAnimation()` returns null, the transition still runs as the browser's default
     * cross-fade, and the flip is unaffected. Nothing here throws on a missing event
     * @returns {Promise<String>} The newly applied theme: the worn theme's other scheme, or the worn theme when
     * the toggle flipped nothing.
     */
    async toggleWorkspaceTheme(data) {
        let me      = this,
            request = ++me.themeRequest,
            {theme} = me,
            next    = theme.endsWith('-light') ? theme.replace(/-light$/, '-dark') : theme.replace(/-dark$/, '-light'),
            loaded  = false;

        try {
            loaded = await me.loadTheme(next)
        } catch {
            // The failure leaves the worn theme, and toggling again retries it
        }

        if (!loaded || me.isDestroyed) return me.theme;

        try {
            await WindowManager.startReveal({
                delay    : 100,
                windowId : me.windowId,
                windowIds: await me.loadThemeIntoTargets(next),
                x        : data?.clientX,
                y        : data?.clientY
            })
        } catch {
            // The decorative promise kept. The engine resolves rather than rejects — no API returns
            // false, a failed reveal is caught inside — but it calls a REMOTE method, and the transport
            // can reject for reasons the callee never sees. Without this, a rejected round trip would
            // skip the flip entirely and leave the button doing nothing at all, which is a worse
            // outcome than the missing animation it was supposed to guard.
        }

        return me.isDestroyed || me.themeRequest !== request ? me.theme : me.setWorkspaceTheme(next)
    }
}

export default Neo.setupClass(Workspace);
