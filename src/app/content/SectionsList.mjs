import List from '../../list/Base.mjs';

/**
 * @summary Section heading navigation list that smoothly scrolls active article headings into view.
 * @class Neo.app.content.SectionsList
 * @extends Neo.list.Base
 */
class SectionsList extends List {
    static config = {
        /**
         * @member {String} className='Neo.app.content.SectionsList'
         * @protected
         */
        className: 'Neo.app.content.SectionsList',
        /**
         * @member {Object} bind
         */
        bind: {
            store: 'stores.sections'
        },
        /**
         * @member {String[]} cls=['neo-app-content-sections-list','neo-app-content-tree-list']
         * @reactive
         */
        cls: ['neo-app-content-sections-list', 'neo-app-content-tree-list']
    }

    /**
     * Internal flag to indicate that node.scrollIntoView() is running with an animation
     * @member {Boolean} isAnimating=false
     */
    isAnimating = false

    /** @member {Number} #scrollRequest Identifies the current section jump. */
    #scrollRequest = 0

    /**
     * @param {Object} record
     * @param {Number} index
     * @returns {Object|Object[]|String} Either a config object to assign to the item, a vdom cn array or a string.
     */
    createItemContent(record, index) {
        let content = [];

        if (record.image) {
            content.push({tag: 'img', src: record.image, cls: ['neo-list-icon', 'avatar']})
        } else if (record.iconCls) {
            // A full Font Awesome class string (e.g. a `fa-brands fa-github` bot glyph) rendered as an
            // avatar-sized icon — lets a record supply a no-network glyph instead of an `image` URL.
            content.push({tag: 'i', cls: ['neo-list-icon', 'avatar', ...record.iconCls.split(' ')]})
        } else if (record.icon) {
            content.push({tag: 'i', cls: ['neo-list-icon', 'fa-solid', record.icon]})
        }

        content.push({tag: 'span', text: record[this.displayField]});

        return {
            cls: `neo-${record.tag}`,
            cn : content
        }
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.on('itemClick', me.onSelectionChange, me)
    }

    /**
     * @summary Aligns anchored headings immediately so scroll anchoring can preserve them during later reflow.
     * @param {Object} data
     * @param {Object} data.record
     */
    async onSelectionChange({record}) {
        if (record) {
            let me       = this,
                request  = ++me.#scrollRequest,
                behavior = typeof record.anchor === 'string' ? 'instant' : 'smooth',
                heading  = `[data-record-id='${record.id}']`,
                selector = record.sourceId ? `#${record.sourceId} ${heading}` : heading;

            me.isAnimating = true;

            me.fire('pageListSelect', {record});

            try {
                await Neo.main.DomAccess.scrollIntoView({behavior, querySelector: selector, windowId: me.windowId});

                if (behavior === 'smooth') await me.timeout(200)
            } catch (error) {
                if (error !== Neo.isDestroyed) throw error
            } finally {
                if (request === me.#scrollRequest) me.isAnimating = false
            }
        }
    }

    /**
     *
     */
    onStoreLoad() {
        super.onStoreLoad();

        this.getStateProvider().data.countSections = this.store.getCount()
    }
}

/**
 * Fires when a section list item with a record is selected, before its heading scrolls into view.
 * @event pageListSelect
 * @param {Object} data
 * @param {Object} data.record The selected section record
 */

export default Neo.setupClass(SectionsList);
