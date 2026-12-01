import Component from '../../../../src/component/Base.mjs';
import Container from '../../../../src/container/Base.mjs';
import Dashboard from '../../../../src/dashboard/Container.mjs';
import Card      from './Base.mjs';

/**
 * @summary A sortable dashboard of three tiles; its theme paints the drag proxy and the drop placeholder.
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
            purpose: {text: 'Arranges tiles by drag: drag a tile to see the proxy and the drop placeholder.'},
            body   : {items: [{
                module: Container,
                height: 180,
                layout: 'fit',
                items : [{
                    module      : Dashboard,
                    itemDefaults: {module: Component, cls: ['neo-kitchen-sink-tile']},
                    items       : [{text: 'Revenue'}, {text: 'Orders'}, {text: 'Returns'}]
                }]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../dashboard/sortable/index.html'
         * @reactive
         */
        workbenchUrl: '../../dashboard/sortable/index.html'
    }
}

export default Neo.setupClass(DashboardCard);
