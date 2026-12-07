import Container     from '../../../src/container/Base.mjs';
import DockWorkspace from '../../../src/dashboard/dock/Workspace.mjs';
import InspectorPane from './InspectorPane.mjs';
import StreamPane    from './StreamPane.mjs';

/**
 * @summary Multi-window dockable workspace for The Glass House studio.
 *
 * Hosts three tear-out-capable panes (`Live Surface`, `Possession & Locks`, and `A2UI Stream & Export`)
 * with `enableDockTearOutLifecycle: true`. Popping `Live Surface` out into its own browser window keeps
 * its live component instances and `Neo.state.Provider` on the SharedWorker App Worker, so rival-lab
 * agents continue possessing it across OS windows without remounting.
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
         * @member {Boolean} enableDockTearOutLifecycle=true
         */
        enableDockTearOutLifecycle: true,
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
     * Guard ensuring `studioReady` fires once on initial workspace projection.
     * @member {Boolean} studioReadyFired=false
     * @protected
     */
    studioReadyFired = false

    /**
     * @summary Fires `studioReady` once the initial dock projection finishes materializing panes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @returns {Promise|null}
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me      = this,
            promise = super.afterSetMounted(value, oldValue);

        if (value && !me.studioReadyFired) {
            me.studioReadyFired = true;
            Promise.resolve(promise).then(() => {
                !me.isDestroyed && me.fire('studioReady', {workspace: me})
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
        const declaration = this.getPaneDeclaration(key);
        return (declaration && Neo.get(declaration.id)) || null
    }
}

export default Neo.setupClass(Workspace);
