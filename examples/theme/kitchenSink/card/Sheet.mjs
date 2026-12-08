import Button    from '../../../../src/button/Base.mjs';
import Component from '../../../../src/component/Base.mjs';
import Sheet     from '../../../../src/sheet/Base.mjs';
import Card      from './Base.mjs';
import Row       from './Row.mjs';

/**
 * @summary Shows a bottom sheet with handle, structured summary items, and direct snap-point triggers.
 * @class Neo.examples.theme.kitchenSink.card.Sheet
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class SheetCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Sheet'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Sheet',
        /**
         * @member {String} category='Overlays'
         * @reactive
         */
        category: 'Overlays',
        /**
         * @member {String} docsClass='Neo.sheet.Base'
         * @reactive
         */
        docsClass: 'Neo.sheet.Base',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Sheet'},
            purpose: {text: 'Holds secondary content at the lower edge with drag handle, action list and snap controls.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Button, handler: 'onToggleSheet', iconCls: 'fa-solid fa-arrow-up', text: 'Toggle sheet', ui: 'primary'},
                    {module: Button, handler: 'onSnapSheet',   snapIndex: 0, text: 'Peek (96px)', ui: 'secondary'},
                    {module: Button, handler: 'onSnapSheet',   snapIndex: 1, text: 'Half (40dvh)'}
                ]
            }, {
                module    : Sheet,
                ariaLabel : 'Release checklist',
                hidden    : true,
                reference : 'sheet',
                snapIndex : 1,
                snapPoints: [96, '40dvh'],
                items     : [{
                    module: Component,
                    cls   : ['neo-kitchen-sink-text'],
                    text  : 'Drag the handle to resize between 96px peek and 40dvh expanded sheet height.'
                }, {
                    module: Component,
                    cls   : ['neo-kitchen-sink-text'],
                    text  : '17 palettes verified · 211 roles aligned · zero accessibility contrast regressions.'
                }]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../sheet/base/index.html'
         * @reactive
         */
        workbenchUrl: '../../sheet/base/index.html'
    }
}

export default Neo.setupClass(SheetCard);
