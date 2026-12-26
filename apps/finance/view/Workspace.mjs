import Component              from '../../../src/component/Base.mjs';
import {isDescriptor}         from '../../../src/core/ConfigSymbols.mjs';
import DockWorkspace          from '../../../src/dashboard/dock/Workspace.mjs';
import GridContainer          from './GridContainer.mjs';
import Instrument             from './Instrument.mjs';
import Label                  from '../../../src/component/Label.mjs';
import Operations             from '../../../src/dashboard/dock/model/Operations.mjs';
import PerspectiveBar         from './PerspectiveBar.mjs';
import SearchField            from '../../../src/form/field/Search.mjs';
import Tape                   from './Tape.mjs';
import ThemeSwitcher          from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar                from '../../../src/toolbar/Base.mjs';
import WorkspaceController    from './WorkspaceController.mjs';
import WorkspaceDocument      from '../../../src/dashboard/dock/model/WorkspaceDocument.mjs';
import WorkspaceStateProvider from './WorkspaceStateProvider.mjs';

/**
 * @summary Arranges the watchlist, price chart and tape around the same live instrument in either trading perspective.
 * @class Finance.view.Workspace
 * @extends Neo.dashboard.dock.Workspace
 */
class Workspace extends DockWorkspace {
    static config = {
        /** @member {String} className='Finance.view.Workspace' */
        className                 : 'Finance.view.Workspace',
        /** @member {String} activePerspective='overview' */
        activePerspective         : 'overview',
        /** @member {String[]} cls */
        cls                       : ['finance-workspace'],
        /** @member {Boolean} compact Compact opening composition and toolbar labels. */
        compact                   : false,
        /** @member {Neo.controller.Component} controller=WorkspaceController */
        controller                : WorkspaceController,
        /** @member {Number} dockShellIndex=2 The desk controls and the perspective toolbar precede the dock. */
        dockShellIndex            : 2,
        /** @member {Boolean} enableDockTearOutLifecycle=true */
        enableDockTearOutLifecycle: true,
        /** @member {Number} flex=1 */
        flex                      : 1,
        /** @member {Object} marketToolbar The desk controls above the perspectives and the dock. */
        marketToolbar: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Toolbar,
                cls   : ['finance-toolbar'],
                flex  : 'none',
                items : [{
                    module: Component,
                    cls   : ['finance-masthead'],
                    html  : '<h1>Market Desk</h1><p>Nasdaq-100 · Simulated quotes</p>'
                }, {
                    module              : SearchField,
                    ariaLabel           : 'Filter watchlist',
                    cls                 : ['finance-search'],
                    clearToOriginalValue: false,
                    listeners           : {change: 'onSearchChange'},
                    placeholderText     : 'Symbol, company or sector',
                    reference           : 'search-field'
                }, {
                    module   : Label,
                    bind     : {text: data => data.statusText},
                    cls      : ['finance-status'],
                    reference: 'status-label'
                }, {
                    bind     : {disabled: data => data.feedRunning},
                    handler  : 'onStartButtonClick',
                    iconCls  : 'fa fa-play',
                    reference: 'start-button',
                    text     : 'Start'
                }, {
                    bind     : {disabled: data => !data.feedRunning},
                    handler  : 'onStopButtonClick',
                    iconCls  : 'fa fa-pause',
                    reference: 'stop-button',
                    text     : 'Stop'
                }, {
                    module  : ThemeSwitcher,
                    showText: false
                }]
            }
        },
        /** @member {Object} panes The three resident tools stay available in every arrangement. */
        panes: {
            watchlist : {module: GridContainer, cls: ['finance-grid'], header: {text: 'Watchlist'}, closable: false},
            instrument: {module: Instrument, cls: ['finance-instrument'], header: {text: 'Instrument'}, closable: false},
            tape      : {module: Tape, cls: ['finance-tape'], header: {text: 'Time & sales'}, closable: false}
        },
        /** @member {Object} perspectives Market scanning favors the list. Research gives the price trace the full height. */
        perspectives: {
            overview: {center: {id: 'overview-columns', orientation: 'horizontal', sizes: [0.46, 0.54], children: [
                {id: 'overview-list', items: ['watchlist']}, {id: 'overview-detail', orientation: 'vertical', sizes: [0.57, 0.43],
                    children: [{id: 'overview-price', items: ['instrument']}, {id: 'overview-prints', items: ['tape']}]}
            ]}},
            research: {center: {id: 'research-columns', orientation: 'horizontal', sizes: [0.68, 0.32], children: [
                {id: 'research-price', items: ['instrument']}, {id: 'research-sidebar', orientation: 'vertical', sizes: [0.48, 0.52],
                    children: [{id: 'research-list', items: ['watchlist']}, {id: 'research-prints', items: ['tape']}]}
            ]}}
        },
        /** @member {Neo.state.Provider} stateProvider=WorkspaceStateProvider The market every pane reads, in any window. */
        stateProvider: WorkspaceStateProvider
    }

    /**
     * @summary The Finance opener delegates to the Engine's SharedWorker-backed vessel.
     * @returns {Boolean}
     */
    get canOpenTearOutVessel() {
        return Neo.config.useSharedWorkers === true
    }

    /**
     * @summary Keeps sortable panes within their originating root, including its native windows.
     * @returns {Object}
     */
    getDockProjectionOptions() {
        return {...super.getDockProjectionOptions(), crossWindowSortGroup: this.id}
    }

    /**
     * @summary Mounts the desk's controls above the dock's projected shell.
     * @protected
     */
    onAfterConstructed() {
        super.onAfterConstructed();
        let me = this;

        me.add([
            Neo.clone(me.marketToolbar, true, true),
            {module: PerspectiveBar, reference: 'perspectiveBar', workspace: me}
        ])
    }

    /**
     * @summary Changes the home of each detached pane with the perspective while its live instance stays in its window.
     * @param {Object}                  [data={}]
     * @param {Object|null}             [data.descriptor=null]
     * @param {Object|null}             [data.document=null]
     * @param {Neo.component.Base|null} [data.source=null]
     * @returns {Promise}
     */
    onDockZoneDocumentChange({descriptor=null, document=null, source=null}={}) {
        let me = this;

        if (descriptor?.operation === 'restorePerspective' || descriptor?.declaredPerspective) {
            let homes  = new Map(),
                target = document;

            for (let id of Object.keys(me.getNativeWindowReturnPlacements())) {
                let home = WorkspaceDocument.captureItemPlacement(target, id);

                if (!home) throw new Error('Return the detached pane before applying this layout.');

                let result = Operations.detachItem(document, {itemId: id});

                if (result.errors.length) throw new Error(result.errors.join(', '));
                homes.set(id, home);
                document = result.document
            }

            homes.forEach((home, id) => me.tearOutHandlers.recordPlacement(id, home))
        }

        return super.onDockZoneDocumentChange({descriptor, document, source})
    }

    /**
     * @summary Keeps a refused native opening actionable from the originating desk.
     * @param {Object} request
     * @returns {Promise<Object|null>}
     */
    async openTearOutVessel(request) {
        let vessel = await super.openTearOutVessel(request);

        if (!vessel && !this.isDestroyed) {
            this.getReference('perspectiveBar').showFeedback('Window unavailable. Allow pop-ups to detach this pane.')
        }

        return vessel
    }

    /**
     * @summary Gives each pane a non-owning market reference and a local binding provider linked to that market.
     * @param {String} id
     * @param {Object} item
     * @returns {Object|Neo.component.Base}
     */
    resolvePane(id, item) {
        let pane = super.resolvePane(id, item);

        if (!this.getPaneDeclaration(id) || Neo.typeOf(pane) === 'NeoInstance') return pane;

        let market = this.stateProvider;
        return {...pane, market, stateProvider: {parent: market}}
    }

    /**
     * @summary Distinguishes two independent desks that pop out the same type of pane.
     * @param {String} itemId
     * @param {String} workspaceKey
     * @returns {String}
     */
    tearOutWindowName(itemId, workspaceKey) {
        return this.id + '-' + super.tearOutWindowName(itemId, workspaceKey)
    }
}

export default Neo.setupClass(Workspace);
