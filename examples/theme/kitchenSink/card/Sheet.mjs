import Button    from '../../../../src/button/Base.mjs';
import Component from '../../../../src/component/Base.mjs';
import Sheet     from '../../../../src/sheet/Base.mjs';
import Card      from './Base.mjs';
import Row       from './Row.mjs';

/**
 * @summary Shows a bottom sheet with its handle and snap points; it docks to the window's lower edge.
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
            purpose: {text: 'Holds secondary content at the lower edge: a handle, snap points and its body.'},
            body   : {items: [{
                module: Row,
                items : [{module: Button, handler: 'onToggleSheet', iconCls: 'fa fa-arrow-up', text: 'Toggle sheet'}]
            }, {
                module    : Sheet,
                ariaLabel : 'Places nearby',
                hidden    : true,
                reference : 'sheet',
                snapIndex : 1,
                snapPoints: [96, '40dvh'],
                items     : [{module: Component, cls: ['neo-kitchen-sink-text'], text: 'Thirty places nearby. Drag the handle to resize the sheet.'}]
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
