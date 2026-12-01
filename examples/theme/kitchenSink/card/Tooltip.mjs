import Button from '../../../../src/button/Base.mjs';
import Card   from './Base.mjs';
import Row    from './Row.mjs';

/**
 * @summary Buttons with tooltips that show on hover or focus.
 * @class Neo.examples.theme.kitchenSink.card.Tooltip
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class TooltipCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Tooltip'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Tooltip',
        /**
         * @member {String} category='Overlays'
         * @reactive
         */
        category: 'Overlays',
        /**
         * @member {String} docsClass='Neo.tooltip.Base'
         * @reactive
         */
        docsClass: 'Neo.tooltip.Base',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Tooltip'},
            purpose: {text: 'Explains a control on hover or focus: hover or tab to a button.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Button, iconCls: 'fa fa-floppy-disk', text: 'Save', tooltip: 'Saves the draft'},
                    {module: Button, ariaLabel: 'Share', iconCls: 'fa fa-share-nodes', tooltip: 'Shares a link to this page', ui: 'ghost'}
                ]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../tooltip/index.html'
         * @reactive
         */
        workbenchUrl: '../../tooltip/index.html'
    }
}

export default Neo.setupClass(TooltipCard);
