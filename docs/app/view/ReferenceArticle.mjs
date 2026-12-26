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
         * A page appears together with its stage, so the sheets of the stage and its layout load ahead.
         * @member {String[]} additionalThemeFiles=['Docs.view.ExampleStage','Neo.layout.Fit']
         */
        additionalThemeFiles: ['Docs.view.ExampleStage', 'Neo.layout.Fit'],
        /**
         * @member {Object[]} domListeners
         */
        domListeners: [{
            click   : 'onOpenGuide',
            delegate: '.practice-guide'
        }],
        /**
         * @member {Object|null} layout=null
         */
        layout: null
    }

    #positions = new Map()
    #visit     = null
    stageBody  = {cls: ['stage-body', 'docs-live'], cn: []}

    /**
     * @summary Return focus to the activated guide link when the Portal remounts this visit.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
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
            positions.set(previous.historyKey, {
                route: previous.route,
                top  : previous.isRestoring ? previous.top : me.getVdomRoot().scrollTop ?? 0
            });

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
     * @summary Only following a guide in this window creates a return destination.
     * @param {Object} data
     * @protected
     */
    onOpenGuide({altKey, ctrlKey, metaKey, shiftKey, target}) {
        if (this.#visit && !target.target && !altKey && !ctrlKey && !metaKey && !shiftKey) {
            this.#visit.guideId = target.id
        }
    }

    /**
     * @summary Mounts an example when this window has the addons and workers it needs. A compiled workspace has no
     * examples at all.
     * @param {Object} [example] An entry of the class record.
     * @param {Object} [config]  What the stage knows about the class of the page.
     */
    showExample(example, config) {
        let me           = this,
            windowConfig = Neo.windowConfigs?.[me.windowId] || Neo.config;

        if (example?.view && !windowConfig.docsUseLiveExamples &&
            (example.needs || []).every(name => windowConfig[name] || windowConfig.mainThreadAddons.includes(name))) {
            me.add({
                ...config,
                module   : ExampleStage,
                example,
                listeners: {exampleChange: 'up.onExampleChange', exampleError: 'up.onExampleError'}
            }, true);

            me.updateDepth = -1
        }
    }

    /**
     * @summary Restore only after the new article has its full height, ignoring superseded visits. While the article
     * grows, the browser reports positions of its own, which are not the reader's.
     * @returns {Promise<void>}
     */
    async updatePage() {
        let me        = this,
            visit     = me.#visit,
            isCurrent = () => !me.isDestroyed && me.#visit === visit;

        visit.isRestoring = true;

        try {
            await me.promiseUpdate();

            if (isCurrent()) {
                await Neo.main.DomAccess.scrollTo({id: me.id, value: visit.top, windowId: me.windowId});

                if (isCurrent()) {
                    me.getVdomRoot().scrollTop = visit.top
                }
            }
        } finally {
            visit.isRestoring = false
        }
    }
}

export default Neo.setupClass(ReferenceArticle);
