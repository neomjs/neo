import Button    from '../../../../src/button/Base.mjs';
import Component from '../../../../src/component/Base.mjs';
import Label     from '../../../../src/component/Label.mjs';
import Accordion from '../../../../src/container/Accordion.mjs';
import Panel     from '../../../../src/container/Panel.mjs';
import Card      from './Base.mjs';

/**
 * @summary A panel with a header, a tool and a footer, beside an accordion with one item open.
 * @class Neo.examples.theme.kitchenSink.card.Container
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class ContainerCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Container'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Container'},
            purpose: {text: 'Frames other components: panels with headers and accordions.'},
            body   : {items: [{
                module : Panel,
                height : 170,
                headers: [{
                    dock : 'top',
                    items: [{module: Label, text: 'Panel'}, '->', {module: Button, ariaLabel: 'Settings', iconCls: 'fa fa-gear', ui: 'ghost'}]
                }, {
                    dock : 'bottom',
                    items: ['->', {module: Button, text: 'Close'}]
                }],
                items: [{module: Component, cls: ['neo-kitchen-sink-text'], text: 'A panel docks headers to its sides.'}]
            }, {
                module          : Accordion,
                height          : 230,
                initialOpen     : [0],
                maxExpandedItems: 1,
                items           : [{
                    iconCls: 'fa fa-truck',
                    title  : 'Shipping',
                    items  : [{module: Component, text: 'Orders ship within two days.'}]
                }, {
                    iconCls: 'fa fa-rotate-left',
                    title  : 'Returns',
                    items  : [{module: Component, text: 'Returns are free for thirty days.'}]
                }]
            }]}
        }
    }
}

export default Neo.setupClass(ContainerCard);
