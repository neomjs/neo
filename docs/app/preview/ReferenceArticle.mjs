import Container   from '../../../src/container/Base.mjs';
import HashHistory from '../../../src/util/HashHistory.mjs';

/**
 * @summary Editable source owned by the reader. A catalog path is only a link.
 * @type {String}
 */
const BUTTON_SOURCE = `import Button from '../button/Base.mjs';
import Container from '../container/Base.mjs';

const label = 'Add item';
let count = 0;

class ButtonDemo extends Container {
    static config = {
        className: 'Docs.demo.Button',
        cls      : ['button-demo'],
        flex     : 1,
        layout   : {ntype: 'vbox', align: 'center', pack: 'center'},
        items    : [{
            module : Button,
            ui     : 'primary',
            iconCls: 'fa-solid fa-plus',
            text   : label + ' (0)',
            handler({component}) {
                component.text = label + ' (' + ++count + ')'
            }
        }]
    }
}

export default Neo.setupClass(ButtonDemo);`;

/**
 * @summary Owns the reading position and optional editor of the active reference article.
 * @class Docs.preview.ReferenceArticle
 * @extends Neo.container.Base
 */
class ReferenceArticle extends Container {
    static config = {
        /**
         * @member {String} className='Docs.preview.ReferenceArticle'
         * @protected
         */
        className: 'Docs.preview.ReferenceArticle',
        /**
         * @member {Object[]} domListeners
         */
        domListeners: [{
            click   : 'onToggleExample',
            delegate: '.try-example'
        }, {
            delegate: '.practice-guide',
            focusin : 'onGuideFocus'
        }],
        /**
         * @member {Object|null} layout=null
         */
        layout: null
    }

    #positions = new Map()
    #visit = null
    previewAction = null
    previewRoot   = {cls: ['example-preview'], cn: []}

    /**
     * @summary Return keyboard focus to the guide link after the Portal remounts this card.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me    = this,
            visit = me.#visit;

        if (value && visit?.guideId && !me.isDestroyed) {
            me.focus({id: visit.guideId, preventScroll: true});
            delete visit.guideId
        }
    }

    /**
     * @summary Notifies the owning reader whenever a vnode update settles on the article subtree.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        super.afterVnodeSync(deltas);
        this.fire('vnodeSync', {deltas})
    }

    /**
     * @summary Invalidates an outstanding import and releases the editor before replacing its article.
     */
    clearExample() {
        let me = this;

        me.previewAction = null;
        me.items.length && me.removeAt(0, true, true)
    }

    /**
     * @summary Save the outgoing article's captured scroll offset by browser entry. A fresh visit
     * starts at zero, even when its URL has been read before. A filter edit keeps the current visit.
     * @param {String} route Class, member or status being rendered.
     * @param {String|null} [historyKey] Browser history slot, or null when unavailable.
     * @returns {Boolean} Whether the reader changed pages.
     */
    enterPage(route, historyKey=this.#visit?.historyKey) {
        let me        = this,
            previous  = me.#visit,
            positions = me.#positions,
            saved     = positions.get(historyKey);

        if (previous?.route === route && previous.historyKey === historyKey) return false;

        positions.delete(historyKey);
        if (previous?.historyKey && previous.historyKey !== historyKey) {
            positions.set(previous.historyKey, {route: previous.route, top: me.getVdomRoot().scrollTop ?? 0});
            if (positions.size > HashHistory.maxItems) positions.delete(positions.keys().next().value)
        }

        let top = saved?.route === route ? saved.top : 0;

        me.#visit = {route, historyKey, top};
        me.getVdomRoot().scrollTop = top;
        return true
    }

    /**
     * @summary Binds the bundled Button sample only in a host that provides the editor.
     * @param {Object} record Current class manifest.
     * @returns {Object|null}
     */
    exampleAction(record) {
        let config = Neo.windowConfigs?.[this.windowId] || Neo.config;

        if (record.id !== 'Neo.button.Base' || !record.isEngineSource ||
            !record.examples?.some(entry => entry?.path === 'examples/button/base/index.html') ||
            !config.mainThreadAddons?.includes('MonacoEditor')) return null;

        return this.previewAction ||= {
            tag            : 'button',
            type           : 'button',
            cls            : ['try-example'],
            'aria-expanded': 'false',
            text           : 'Try it here'
        }
    }

    /**
     * @summary Separates the container's child list from its surrounding article markup.
     * @returns {Object}
     */
    getVdomItemsRoot() {
        return this.previewRoot
    }

    /**
     * @summary Remember the actual passage link within this visit only.
     * @param {Object} data
     * @protected
     */
    onGuideFocus({target}) {
        if (this.#visit) this.#visit.guideId = target.id
    }

    /**
     * @summary Loads LivePreview on the first click and drops late imports after navigation or teardown.
     * @returns {Promise<void>}
     */
    async onToggleExample() {
        let me              = this,
            {previewAction} = me;

        if (!previewAction || previewAction.disabled) return;

        if (me.items.length) {
            previewAction.text             = 'Try it here';
            previewAction['aria-expanded'] = 'false';
            me.removeAt(0);
            return
        }

        previewAction.disabled = true;
        previewAction.text     = 'Loading…';
        me.update();

        let module = await import('../../../src/code/LivePreview.mjs').catch(() => null);

        if (me.isDestroyed || me.previewAction !== previewAction) return;

        previewAction.disabled = false;
        if (!module) {
            previewAction.text = 'Retry example';
            me.update();
            return
        }

        previewAction.text             = 'Close example';
        previewAction['aria-expanded'] = 'true';
        me.add({module: module.default, activeView: 'preview', value: BUTTON_SOURCE})
    }

    /**
     * @summary Restore only after the new article has its full height, ignoring superseded visits.
     * @returns {Promise<void>}
     */
    async updatePage() {
        let me    = this,
            visit = me.#visit;

        await me.promiseUpdate();

        if (!me.isDestroyed && me.#visit === visit) {
            await Neo.main.DomAccess.scrollTo({id: me.id, value: visit.top, windowId: me.windowId})
        }
    }
}

export default Neo.setupClass(ReferenceArticle);
