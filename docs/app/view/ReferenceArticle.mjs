import Container    from '../../../src/container/Base.mjs';
import ExampleStage from './ExampleStage.mjs';
import HashHistory  from '../../../src/util/HashHistory.mjs';

/**
 * @summary Owns the reading position and the running example of the active reference article.
 * @class Docs.view.ReferenceArticle
 * @extends Neo.container.Base
 */
class ReferenceArticle extends Container {
    static config = {
        /**
         * @member {String} className='Docs.view.ReferenceArticle'
         * @protected
         */
        className: 'Docs.view.ReferenceArticle',
        /**
         * @member {Object|null} layout=null
         */
        layout: null
    }

    #positions = new Map()
    #visit     = null
    stageBody  = {cls: ['stage-body', 'docs-live'], cn: []}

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
     * @summary Destroys the running example, or the one which is still loading.
     */
    clearExample() {
        this.items.length && this.removeAt(0, true, true)
    }

    /**
     * @summary Names the one node which all pages share. An id from its place on the first page could later belong to
     * another node there.
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();
        this.stageBody.id = this.id + '__stage'
    }

    /**
     * @summary Names the one node which all pages share. An id from its place on the first page could later belong to
     * another node there.
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();
        this.previewRoot.id = this.id + '__preview'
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
     * @summary Separates the container's child list from its surrounding article markup.
     * @returns {Object}
     */
    getVdomItemsRoot() {
        return this.stageBody
    }

    /**
     * @summary Mounts an example when this window has the addons and workers it needs. A compiled workspace has no
     * examples at all.
     * @param {Object} [example] An entry of the class record.
     */
    showExample(example) {
        let me     = this,
            config = Neo.windowConfigs?.[me.windowId] || Neo.config;

        if (example?.view && !config.docsUseLiveExamples &&
            (example.needs || []).every(name => config[name] || config.mainThreadAddons.includes(name))) {
            me.add({module: ExampleStage, example, listeners: {exampleError: 'up.onExampleError'}}, true);
            me.updateDepth = -1
        }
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
