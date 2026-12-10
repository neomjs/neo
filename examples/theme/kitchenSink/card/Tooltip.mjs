import Button        from '../../../../src/button/Base.mjs';
import PopoverPlugin from '../../../../src/plugin/Popover.mjs';
import Card          from './Base.mjs';
import Row           from './Row.mjs';

/**
 * @summary Buttons with hover/focus tooltips and an anchored interactive popover.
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
            purpose: {text: 'Explains controls on hover or focus and anchors interactive popovers to buttons.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Button, iconCls: 'fa-solid fa-floppy-disk', text: 'Save', tooltip: 'Saves the active draft'},
                    {module: Button, ariaLabel: 'Share', iconCls: 'fa-solid fa-share-nodes', tooltip: 'Copies a direct share link', ui: 'ghost'},
                    {
                        module : Button,
                        iconCls: 'fa-solid fa-comment-dots',
                        text   : 'Popover',
                        ui     : 'secondary',
                        plugins: [{
                            module: PopoverPlugin,
                            align : 'bc-tc',
                            items : [{
                                ntype  : 'panel',
                                headers: [{dock: 'top', html: 'Anchored popover'}],
                                items  : [{
                                    cls : ['neo-kitchen-sink-popover-copy'],
                                    text: 'Opens above its trigger button and tracks theme switches automatically.'
                                }]
                            }]
                        }]
                    }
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
