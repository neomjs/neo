import LivePreview from '../../../../src/code/LivePreview.mjs';
import Card        from './Base.mjs';

/**
 * The source the editor shows: a button whose text counts its clicks. The executor resolves its imports against
 * `src/code/`.
 * @type {String}
 */
const SOURCE = `import {defineComponent, useConfig} from '../functional/_export.mjs';
import Button                       from '../button/Base.mjs';

export default defineComponent({
    config: {
        className: 'Neo.examples.theme.kitchenSink.Counter'
    },

    createVdom() {
        const [count, setCount] = useConfig(0);

        return {
            cn: [{
                module : Button,
                text   : \`Count: \${count}\`,
                handler: () => setCount(prev => prev + 1)
            }]
        }
    }
});
`;

/**
 * @summary The code editor with its source and preview tabs.
 * @class Neo.examples.theme.kitchenSink.card.Code
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class CodeCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Code'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Code',
        /**
         * @member {String} category='Display'
         * @reactive
         */
        category: 'Display',
        /**
         * @member {String} docsClass='Neo.code.LivePreview'
         * @reactive
         */
        docsClass: 'Neo.code.LivePreview',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Code'},
            purpose: {text: 'Edits and runs Neo.mjs component source with live preview tabs.'},
            body   : {items: [{
                module    : LivePreview,
                activeView: 'source',
                height    : 340,
                language  : 'neomjs',
                value     : SOURCE
            }]}
        },
        /**
         * @member {Boolean} lazy=true
         * @reactive
         */
        lazy: true,
        /**
         * @member {Number} lazyHeight=340
         * @reactive
         */
        lazyHeight: 340,
        /**
         * @member {String} span='2x1'
         * @reactive
         */
        span: '2x1',
        /**
         * @member {String} workbenchUrl='../../code/livePreview/index.html'
         * @reactive
         */
        workbenchUrl: '../../code/livePreview/index.html'
    }
}

export default Neo.setupClass(CodeCard);
