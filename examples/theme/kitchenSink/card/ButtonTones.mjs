import Button from '../../../../src/button/Base.mjs';
import Card   from './Base.mjs';
import Row    from './Row.mjs';

/**
 * @summary Compact 4 tones x 4 existing appearances matrix (`danger`, `warning`, `success`, `info` over
 * `primary`, `secondary`, `ghost`, and `tertiary`).
 * @class Neo.examples.theme.kitchenSink.card.ButtonTones
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class ButtonTonesCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.ButtonTones'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.ButtonTones',
        /**
         * @member {String} category='Actions'
         * @reactive
         */
        category: 'Actions',
        /**
         * @member {String} docsClass='Neo.button.Base'
         * @reactive
         */
        docsClass: 'Neo.button.Base',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Button tones'},
            purpose: {text: 'Semantic status tones across primary, secondary, ghost and tertiary appearances.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Button, size: 'small', text: 'Danger',    tone: 'danger', ui: 'primary'},
                    {module: Button, size: 'small', text: 'Secondary', tone: 'danger', ui: 'secondary'},
                    {module: Button, size: 'small', text: 'Ghost',     tone: 'danger', ui: 'ghost'},
                    {module: Button, size: 'small', text: 'Tertiary',  tone: 'danger', ui: 'tertiary'}
                ]
            }, {
                module: Row,
                items : [
                    {module: Button, size: 'small', text: 'Warning',   tone: 'warning', ui: 'primary'},
                    {module: Button, size: 'small', text: 'Secondary', tone: 'warning', ui: 'secondary'},
                    {module: Button, size: 'small', text: 'Ghost',     tone: 'warning', ui: 'ghost'},
                    {module: Button, size: 'small', text: 'Tertiary',  tone: 'warning', ui: 'tertiary'}
                ]
            }, {
                module: Row,
                items : [
                    {module: Button, size: 'small', text: 'Success',   tone: 'success', ui: 'primary'},
                    {module: Button, size: 'small', text: 'Secondary', tone: 'success', ui: 'secondary'},
                    {module: Button, size: 'small', text: 'Ghost',     tone: 'success', ui: 'ghost'},
                    {module: Button, size: 'small', text: 'Tertiary',  tone: 'success', ui: 'tertiary'}
                ]
            }, {
                module: Row,
                items : [
                    {module: Button, size: 'small', text: 'Info',      tone: 'info', ui: 'primary'},
                    {module: Button, size: 'small', text: 'Secondary', tone: 'info', ui: 'secondary'},
                    {module: Button, size: 'small', text: 'Ghost',     tone: 'info', ui: 'ghost'},
                    {module: Button, size: 'small', text: 'Tertiary',  tone: 'info', ui: 'tertiary'}
                ]
            }]}
        },
        /**
         * @member {String} workbenchUrl='../../button/base/index.html'
         * @reactive
         */
        workbenchUrl: '../../button/base/index.html'
    }
}

export default Neo.setupClass(ButtonTonesCard);
