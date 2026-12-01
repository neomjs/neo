import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';

/**
 * @summary One component family on the kitchen sink: its name, category pill, API/workbench links, purpose and live components.
 *
 * A family card fills the keyed children through `items`, which merges deeply: the `heading` and `purpose`
 * texts and the `body` items. `span_`, `category_`, `docsClass_` and `workbenchUrl_` project card layout and
 * header affordances reactively while preserving plain `h2` text for filtering and assertions.
 *
 * @class Neo.examples.theme.kitchenSink.card.Base
 * @extends Neo.container.Base
 */
class Card extends Container {
    /**
     * Valid bento grid spans on the desktop 3-column stage.
     * @member {String[]} spans=['1x1','1x2','2x1','2x2']
     * @protected
     * @static
     */
    static spans = ['1x1', '1x2', '2x1', '2x2']

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Base'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Base',
        /**
         * Category label shown as a clickable filter pill in the card header.
         * @member {String|null} category_=null
         * @reactive
         */
        category_: null,
        /**
         * @member {String[]} cls=['neo-kitchen-sink-card']
         * @reactive
         */
        cls: ['neo-kitchen-sink-card'],
        /**
         * Neo API class name (e.g. `'Neo.grid.Container'`) linked from the card title.
         * @member {String|null} docsClass_=null
         * @reactive
         */
        docsClass_: null,
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                heading: {module: Component, cls: ['neo-kitchen-sink-card-heading'], tag: 'h2', weight: 10},
                meta   : {
                    module: Component,
                    cls   : ['neo-kitchen-sink-card-meta'],
                    weight: 15,
                    vdom  : {
                        cn: [{
                            tag      : 'button',
                            cls      : ['neo-kitchen-sink-card-category'],
                            removeDom: true,
                            type     : 'button'
                        }, {
                            tag      : 'a',
                            cls      : ['neo-kitchen-sink-card-workbench'],
                            rel      : 'noopener',
                            removeDom: true,
                            target   : '_blank',
                            cn       : [{
                                tag          : 'i',
                                'aria-hidden': 'true',
                                cls          : ['fa-solid', 'fa-arrow-up-right-from-square']
                            }]
                        }]
                    }
                },
                purpose: {module: Component, cls: ['neo-kitchen-sink-card-purpose'], tag: 'p', weight: 20},
                body   : {module: Container, cls: ['neo-kitchen-sink-card-body'], layout: 'base', weight: 30}
            }
        },
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Bento grid span (`'1x1'`, `'1x2'`, `'2x1'`, `'2x2'`).
         * @member {String} span_='1x1'
         * @reactive
         */
        span_: '1x1',
        /**
         * True spans the card across its whole row, kept for backwards compatibility.
         * @member {Boolean} wide_=false
         * @reactive
         */
        wide_: false,
        /**
         * Optional relative URL to a dedicated interactive example workbench for this family.
         * @member {String|null} workbenchUrl_=null
         * @reactive
         */
        workbenchUrl_: null
    }

    /**
     * @summary Syncs the card header's category pill when `category` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetCategory(value, oldValue) {
        this.isConstructed && this.syncHeaderMeta()
    }

    /**
     * @summary Syncs the card title's API Docs link when `docsClass` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetDocsClass(value, oldValue) {
        this.isConstructed && this.syncHeadingLink()
    }

    /**
     * @summary Applies the bento span modifier class on the card root.
     * @param {String} value
     * @param {String|undefined} oldValue
     * @protected
     */
    afterSetSpan(value, oldValue) {
        this.removeAddCls(
            oldValue ? `neo-kitchen-sink-card-span-${oldValue}` : null,
            value    ? `neo-kitchen-sink-card-span-${value}`    : null
        )
    }

    /**
     * @summary Spans a wide card across its row.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetWide(value, oldValue) {
        this.toggleCls('neo-kitchen-sink-card-wide', value)
    }

    /**
     * @summary Syncs the card header's workbench deep link when `workbenchUrl` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWorkbenchUrl(value, oldValue) {
        this.isConstructed && this.syncHeaderMeta()
    }

    /**
     * @summary Restricts `span` to supported bento sizes.
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetSpan(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'span')
    }

    /**
     * @summary Returns the card's plain title text regardless of whether it wraps an API Docs anchor.
     * @returns {String}
     */
    getHeadingText() {
        let heading = this.getReference('heading');

        return heading?.text || heading?.vdom?.cn?.[0]?.text || ''
    }

    /**
     * @summary Tells the viewport's filter whether the card's heading, purpose or category contains the query.
     * @param {String} query The visitor's text in lower case
     * @returns {Boolean}
     */
    matches(query) {
        let me      = this,
            heading = me.getHeadingText().toLowerCase(),
            purpose = (me.getReference('purpose')?.text || '').toLowerCase(),
            cat     = (me.category || '').toLowerCase();

        return heading.includes(query) || purpose.includes(query) || cat.includes(query)
    }

    /**
     * @summary Wires card header links and category pill click handling once children exist.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me   = this,
            meta = me.getReference('meta');

        me.syncHeadingLink();
        me.syncHeaderMeta();

        meta?.addDomListeners({
            click   : me.onMetaClick,
            delegate: '.neo-kitchen-sink-card-category',
            scope   : me
        })
    }

    /**
     * @summary Emits `categorySelect` so the viewport toggles filtering by this card's category.
     * @protected
     */
    onMetaClick() {
        this.category && this.fire('categorySelect', {category: this.category, component: this})
    }

    /**
     * @summary Projects `category` and `workbenchUrl` onto the header metadata nodes.
     * @protected
     */
    syncHeaderMeta() {
        let me   = this,
            meta = me.getReference('meta');

        if (!meta) return;

        let [categoryNode, workbenchNode] = meta.vdom.cn,
            title                         = me.getHeadingText();

        if (me.category) {
            delete categoryNode.removeDom;
            categoryNode.text          = me.category;
            categoryNode['aria-label'] = `Filter by ${me.category}`;
            categoryNode['data-category'] = me.category
        } else {
            categoryNode.removeDom = true
        }

        if (me.workbenchUrl) {
            delete workbenchNode.removeDom;
            workbenchNode.href          = me.workbenchUrl;
            workbenchNode.title         = `Open ${title} workbench`;
            workbenchNode['aria-label'] = `Open ${title} workbench`
        } else {
            workbenchNode.removeDom = true
        }

        meta.update()
    }

    /**
     * @summary Wraps the card's `h2` text in an API Docs link when `docsClass` is configured.
     * @protected
     */
    syncHeadingLink() {
        let me      = this,
            heading = me.getReference('heading');

        if (!heading || !me.docsClass) return;

        let title = me.getHeadingText();

        delete heading.vdom.text;
        heading.vdom.cn = [{
            tag   : 'a',
            cls   : ['neo-kitchen-sink-card-docs-link'],
            href  : `../../../docs/index.html#/viewClass/${me.docsClass}`,
            rel   : 'noopener',
            target: '_blank',
            text  : title,
            title : `${me.docsClass} API docs`
        }];
        heading.update()
    }
}

export default Neo.setupClass(Card);
