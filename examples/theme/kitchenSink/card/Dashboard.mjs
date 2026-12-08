import Component      from '../../../../src/component/Base.mjs';
import Sparkline      from '../../../../src/component/Sparkline.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Dashboard      from '../../../../src/dashboard/Container.mjs';
import DashboardPanel from '../../../../src/dashboard/Panel.mjs';
import Card           from './Base.mjs';

const KPI_TILES = [
    {delta: '+12.4%', positive: true,  title: 'Revenue',      value: '$142.8k', values: [94, 102, 108, 105, 118, 124, 131, 136, 143]},
    {delta: '+6.8%',  positive: true,  title: 'Active Users', value: '18.4k',   values: [14, 15, 14.8, 15.6, 16.2, 16.9, 17.5, 18.0, 18.4]},
    {delta: '-31.0%', positive: true,  title: 'Error Rate',   value: '0.14%',   values: [0.34, 0.30, 0.28, 0.25, 0.22, 0.19, 0.17, 0.15, 0.14]}
];

/**
 * @summary A sortable dashboard of draggable KPI panels with headers, metric deltas, and live sparklines.
 * @class Neo.examples.theme.kitchenSink.card.Dashboard
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class DashboardCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Dashboard'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Dashboard',
        /**
         * @member {String} category='Layout'
         * @reactive
         */
        category: 'Layout',
        /**
         * @member {String} docsClass='Neo.dashboard.Container'
         * @reactive
         */
        docsClass: 'Neo.dashboard.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Dashboard'},
            purpose: {text: 'Arranges draggable KPI panels with headers, metric deltas and live sparklines.'},
            body   : {items: [{
                module: Container,
                height: 210,
                layout: 'fit',
                items : [{
                    module           : Dashboard,
                    cls              : ['neo-kitchen-sink-dashboard'],
                    detachToNewWindow: false,
                    layout           : {ntype: 'hbox', align: 'stretch'},
                    items            : KPI_TILES.map(kpi => ({
                        module         : DashboardPanel,
                        cls            : ['neo-kitchen-sink-kpi-panel'],
                        flex           : 1,
                        containerConfig: {
                            cls   : ['neo-kitchen-sink-kpi-body'],
                            layout: {ntype: 'vbox', align: 'stretch'}
                        },
                        headers: [{
                            cls  : ['neo-draggable', 'neo-kitchen-sink-kpi-header'],
                            dock : 'top',
                            items: [{
                                module: Component,
                                cls   : ['neo-kitchen-sink-kpi-grip', 'fa-solid', 'fa-grip-vertical'],
                                tag   : 'span'
                            }, {
                                ntype: 'label',
                                text : kpi.title
                            }]
                        }],
                        items: [{
                            module: Component,
                            cls   : ['neo-kitchen-sink-kpi-headline'],
                            flex  : 'none',
                            vdom  : {
                                cn: [
                                    {tag: 'strong', cls: ['neo-kitchen-sink-kpi-value'], text: kpi.value},
                                    {tag: 'span',   cls: ['neo-kitchen-sink-kpi-delta'], text: kpi.delta}
                                ]
                            }
                        }, {
                            module      : Sparkline,
                            domListeners: [],
                            flex        : 1,
                            usePulse    : false,
                            values      : kpi.values
                        }]
                    }))
                }]
            }]}
        },
        /**
         * @member {String} span='2x1'
         * @reactive
         */
        span: '2x1',
        /**
         * @member {String} workbenchUrl='../../dashboard/sortable/index.html'
         * @reactive
         */
        workbenchUrl: '../../dashboard/sortable/index.html'
    }
}

export default Neo.setupClass(DashboardCard);
