import DockWorkspace from '../../../src/dashboard/dock/Workspace.mjs';
import GlobeCanvas   from './GlobeCanvas.mjs';
import QuakeGrid     from './QuakeGrid.mjs';

/**
 * @summary The page's two views of the same earthquakes as a dock workspace: the globe beside the grid, and either
 * pane can be popped out into a browser window of its own and still follows the same provider and store.
 *
 * On a phone the two panes are tabs, so each takes the full width without a tear-out gesture.
 * @class Neo.examples.worker.earthquakes.Workspace
 * @extends Neo.dashboard.dock.Workspace
 */
class Workspace extends DockWorkspace {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.Workspace'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.Workspace',
        /**
         * The desktop split is the first perspective; `compact` names the tabs a phone gets.
         * @member {String} activePerspective='desktop'
         */
        activePerspective: 'desktop',
        /**
         * @member {String[]} cls=['earthquakes-workspace']
         * @reactive
         */
        cls: ['earthquakes-workspace'],
        /**
         * @member {Boolean} compact_=false
         * @reactive
         */
        compact_: false,
        /**
         * @member {Boolean} enableDockTearOutLifecycle=true
         */
        enableDockTearOutLifecycle: true,
        /**
         * @member {String} flipMarkerPrefix='earthquakes-pane-'
         */
        flipMarkerPrefix: 'earthquakes-pane-',
        /**
         * @member {Object} panes
         */
        panes: {
            globe: {module: GlobeCanvas, header: {text: 'Globe'}, closable: false, pinnable: false},
            grid : {module: QuakeGrid,   header: {text: 'Earthquakes'}, closable: false, pinnable: false}
        },
        /**
         * @member {Object} perspectives
         */
        perspectives: {
            compact: {
                center: {items: ['globe', 'grid']}
            },
            desktop: {
                center: {
                    orientation: 'horizontal',
                    sizes      : [0.62, 0.38],
                    children   : [{items: ['globe']}, {items: ['grid']}]
                }
            }
        }
    }

    /**
     * @summary Follows the `compact` config onto the matching perspective, so a phone gets tabs.
     * @param {Boolean} value
     * @protected
     */
    afterSetCompact(value) {
        this.activePerspective = value ? 'compact' : 'desktop'
    }

    /**
     * @summary Publishes the cross-window sort group, so a torn-out pane can be dragged back.
     * @returns {Object}
     */
    getDockProjectionOptions() {
        return {...super.getDockProjectionOptions(), crossWindowSortGroup: 'neo-earthquakes' + (this.compact ? '-compact' : '')}
    }
}

export default Neo.setupClass(Workspace);
