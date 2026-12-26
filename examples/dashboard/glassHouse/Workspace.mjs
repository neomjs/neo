import Button              from '../../../src/button/Base.mjs';
import Component           from '../../../src/component/Base.mjs';
import Container           from '../../../src/container/Base.mjs';
import DockWorkspace       from '../../../src/dashboard/dock/Workspace.mjs';
import InspectorPane       from './InspectorPane.mjs';
import Label               from '../../../src/component/Label.mjs';
import StreamPane          from './StreamPane.mjs';
import ThemeSwitcher       from '../../../src/button/ThemeSwitcher.mjs';
import WorkspaceController from './WorkspaceController.mjs';

/**
 * @summary Multi-window dockable workspace for The Glass House studio.
 *
 * Hosts three tear-out-capable panes (`Live Surface`, `Possession & Locks`, and `A2UI Stream & Export`)
 * with `enableDockTearOutLifecycle: true`. Popping `Live Surface` out into its own browser window keeps
 * its live component instances and `Neo.state.Provider` on the SharedWorker App Worker, so rival-lab
 * agents continue possessing it across OS windows without remounting.
 *
 * The header and the controller belong to the workspace, not to the page around it: the live session goes on in the
 * other window while the page reloads.
 *
 * @class Neo.examples.dashboard.glassHouse.Workspace
 * @extends Neo.dashboard.dock.Workspace
 */
class Workspace extends DockWorkspace {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.Workspace'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.Workspace',
        /**
         * @member {Neo.controller.Component} controller=WorkspaceController
         * @reactive
         */
        controller: WorkspaceController,
        /**
         * @member {Number} dockShellIndex=1 The header precedes the dock.
         */
        dockShellIndex: 1,
        /**
         * @member {Boolean} enableDockTearOutLifecycle=true
         */
        enableDockTearOutLifecycle: true,
        /**
         * @member {String} initialHash='' The `#session=` hash of the page that opened this studio.
         */
        initialHash: '',
        /**
         * @member {Object} panes
         */
        panes: {
            inspector: {
                closable: false,
                header  : {text: 'Possession & Locks'},
                module  : InspectorPane
            },
            liveCopy: {
                closable: true,
                cls     : ['neo-example-glasshouse-surface-host', 'neo-example-glasshouse-live-copy-host'],
                header  : {text: 'Live Copy (Rehydrated Blueprint)'},
                layout  : {align: 'stretch', ntype: 'vbox'},
                module  : Container
            },
            stream: {
                closable: false,
                header  : {text: 'A2UI Stream & Export'},
                module  : StreamPane
            },
            surface: {
                closable: false,
                cls     : ['neo-example-glasshouse-surface-host'],
                header  : {text: 'Live Surface (A2UI 1.0 + Neo)'},
                layout  : {align: 'stretch', ntype: 'vbox'},
                module  : Container
            }
        },
        /**
         * @member {Object} zones
         */
        zones: {
            center: {
                children   : [{items: ['surface']}, {items: ['inspector', 'stream']}],
                orientation: 'horizontal',
                sizes      : [0.58, 0.42]
            }
        }
    }

    /**
     * Guard ensuring the studio starts on the first projection only, not when a reloaded page takes the workspace back.
     * @member {Boolean} studioStarted=false
     * @protected
     */
    studioStarted = false

    /**
     * @summary Starts the studio once the initial dock projection finishes materializing panes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @returns {Promise|null}
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me      = this,
            promise = super.afterSetMounted(value, oldValue);

        if (value && !me.studioStarted) {
            me.studioStarted = true;
            Promise.resolve(promise).then(() => {
                !me.isDestroyed && me.controller.initStudio(me.initialHash)
            })
        }

        return promise
    }

    /**
     * @summary Publishes the cross-window sort group so torn-out panes can drag back home.
     * @returns {Object}
     */
    getDockProjectionOptions() {
        return {...super.getDockProjectionOptions(), crossWindowSortGroup: 'glass-house-studio'}
    }

    /**
     * @summary Resolves one canonical studio pane even while embodied in a torn-out browser window.
     * @param {String} key Pane key (`surface`, `inspector`, or `stream`)
     * @returns {Neo.component.Base|null}
     */
    getStudioPane(key) {
        let declaration = this.getPaneDeclaration(key);
        return (declaration && Neo.get(declaration.id)) || null
    }

    /**
     * @summary Mounts the studio header above the dock.
     * @protected
     */
    onAfterConstructed() {
        super.onAfterConstructed();

        this.add({
            module: Container,
            cls   : ['neo-example-glasshouse-header'],
            flex  : 'none',
            layout: {align: 'center', ntype: 'hbox', wrap: 'wrap'},
            items : [{
                module: Component,
                cls   : ['neo-example-glasshouse-brand'],
                flex  : 1,
                html  : '<b>The Glass House</b> <span>A2UI 1.0 &times; Neural Link possession. Pop any pane out &mdash; state stays live.</span>'
            }, {
                module   : Button,
                cls      : ['neo-example-glasshouse-play-btn'],
                flex     : 'none',
                handler  : 'onPlayChoreography',
                reference: 'play-btn',
                text     : 'Play Choreography'
            }, {
                module   : Button,
                flex     : 'none',
                handler  : 'onStepNext',
                reference: 'step-btn',
                text     : 'Step 2/6'
            }, {
                module   : Button,
                flex     : 'none',
                handler  : 'onResetSession',
                reference: 'reset-btn',
                text     : 'Reset'
            }, {
                module   : Label,
                cls      : ['neo-example-glasshouse-pill'],
                flex     : 'none',
                reference: 'permanence-pill',
                text     : 'Remounts: 0'
            }, {
                module   : Label,
                cls      : ['neo-example-glasshouse-pill'],
                flex     : 'none',
                reference: 'lock-pill',
                text     : 'Locks: 0'
            }, {
                module: ThemeSwitcher,
                flex  : 'none'
            }]
        })
    }

    /**
     * @summary Links each pane to the studio's controller, so its buttons drive the session from any window.
     * @param {String} itemId
     * @param {Object} item The persisted item record.
     * @returns {Object|Neo.component.Base}
     */
    resolvePane(itemId, item) {
        let pane = super.resolvePane(itemId, item);

        return pane instanceof Component ? pane : {...pane, controller: {parent: this.controller}}
    }
}

export default Neo.setupClass(Workspace);
