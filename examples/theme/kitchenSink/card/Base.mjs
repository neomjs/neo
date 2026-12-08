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
         * Tracks whether the card's `body` children have been instantiated.
         * Always `true` immediately for eager cards (`lazy: false`).
         * @member {Boolean} hydrated_=false
         * @reactive
         */
        hydrated_: false,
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
         * When `true`, defers instantiating `body.items` until `hydrate()` is triggered by viewport
         * intersection or an active filter match. Once hydrated, children remain mounted across theme switches.
         * @member {Boolean} lazy_=false
         * @reactive
         */
        lazy_: false,
        /**
         * Reserved `min-height` (px number or CSS length) held on the `body` shell before lazy hydration
         * so scrollbar geometry stays stable.
         * @member {Number|String|null} lazyHeight_=null
         * @reactive
         */
        lazyHeight_: null,
        /**
         * Bento grid span (`'1x1'`, `'1x2'`, `'2x1'`, `'2x2'`).
         * @member {String} span_='1x1'
         * @reactive
         */
        span_: '1x1',
        /**
         * Optional relative URL to a dedicated interactive example workbench for this family.
         * @member {String|null} workbenchUrl_=null
         * @reactive
         */
        workbenchUrl_: null
    }

    /**
     * Held child configs for `body` while a lazy card awaits hydration.
     * @member {Object[]|null} deferredBodyItems=null
     * @protected
     */
    deferredBodyItems = null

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
     * @summary Projects hydration state onto the card root (`data-hydrated` and lazy observer class).
     * @param {Boolean} value
     * @param {Boolean|undefined} oldValue
     * @protected
     */
    afterSetHydrated(value, oldValue) {
        let me = this;

        me.vdom['data-hydrated'] = value ? 'true' : 'false';
        me.toggleCls('neo-kitchen-sink-card-lazy', !value && me.lazy);
        me.update()
    }

    /**
     * @summary Updates the lazy observer class if `lazy` is configured before hydration.
     * @param {Boolean} value
     * @param {Boolean|undefined} oldValue
     * @protected
     */
    afterSetLazy(value, oldValue) {
        this.toggleCls('neo-kitchen-sink-card-lazy', Boolean(value) && !this.hydrated)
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
     * @summary Stashes `body.items` before initial construction when `lazy` is enabled, reserving `lazyHeight`.
     * @protected
     */
    createItems() {
        let me = this;

        if (me.lazy && !me.hydrated && Array.isArray(me.items)) {
            let bodyConfig = me.items.find(item => item?.reference === 'body');

            if (bodyConfig?.items?.length) {
                me.deferredBodyItems = bodyConfig.items;
                bodyConfig.items     = [];

                if (me.lazyHeight) {
                    bodyConfig.style = {
                        ...bodyConfig.style,
                        minHeight: typeof me.lazyHeight === 'number' ? `${me.lazyHeight}px` : me.lazyHeight
                    }
                }
            }
        }

        super.createItems()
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
     * @summary Instantiates deferred `body` children once and keeps them mounted for the session lifetime.
     */
    hydrate() {
        let me = this;

        if (me.hydrated) return;

        let body  = me.getReference('body'),
            items = me.deferredBodyItems;

        me.deferredBodyItems = null;
        me.hydrated          = true;

        if (body) {
            if (me.lazyHeight && body.style?.minHeight) {
                let style = {...body.style};
                delete style.minHeight;
                body.style = style
            }

            if (items?.length) {
                body.add(items)
            }
        }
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
     * @summary Wires card header links, initial hydration status, and category pill click handling once children exist.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me   = this,
            meta = me.getReference('meta');

        if (!me.lazy || !me.deferredBodyItems) {
            me.hydrated = true
        }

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
        let me = this;

        me.category && me.fire('categorySelect', {category: me.category, component: me})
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
