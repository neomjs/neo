import Controller from '../../../../../src/controller/Component.mjs';

/**
 * @summary Controller of the pulls view handling route, scroll and sidenav interactions.
 * @class Portal.view.news.pulls.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends Controller {
    static config = {
        /**
         * @member {String} className='Portal.view.news.pulls.MainContainerController'
         * @protected
         */
        className: 'Portal.view.news.pulls.MainContainerController',
        /**
         * @member {Object} routes
         */
        routes: {
            '/news/pulls'          : 'onRouteDefault',
            '/news/pulls/{*itemId}': 'onRouteItem'
        }
    }

    /**
     * Memoized promise for the build-emitted id→chunk map (see getIdMap()).
     * @member {Promise<Object|null>|undefined} idMapPromise
     * @protected
     */
    idMapPromise = undefined

    /**
     * @param {String} item
     */
    navigateTo(item) {
        Neo.Main.setRoute({
            value   : `/news/pulls/${item}`,
            windowId: this.component.windowId
        })
    }

    /**
     * @param {Object} data
     */
    onIntersect(data) {
        let panel    = this.getReference('page-sections-container'),
            list     = panel.list,
            recordId = data.data.recordId,
            record;

        if (recordId && !list.isAnimating) {
            record = list.store.get(recordId);

            if (record) {
                list.selectionModel.select(record)
            }
        }
    }

    /**
     * @param {Object} data
     */
    onNextPageButtonClick(data) {
        this.navigateTo(this.getStateProvider().getData('nextPageRecord').id)
    }

    /**
     * @param {Object} data
     */
    onPageSectionsToggleButtonClick(data) {
        this.getReference('page-sections-container').toggleCls('neo-expanded')
    }

    /**
     * @param {Object} data
     */
    onPreviousPageButtonClick(data) {
        this.navigateTo(this.getStateProvider().getData('previousPageRecord').id)
    }

    /**
     * @summary Resolves the default-route id under lazy load.
     *
     * The chunked store loads only the group + chunk-folder skeleton; leaf records arrive on folder
     * expansion. Expands the first chunk folder (`childrenUrl`) and returns its first leaf, so the
     * default `#/news/pulls` route lands on a real PR instead of an unloaded id. Mirrors the
     * discussions controller's lazy-aware resolution.
     * @returns {Promise<String|null>}
     */
    async getDefaultRouteId() {
        let tree   = this.getReference('tree'),
            store  = this.getStateProvider().getStore('tree'),
            folder = store.items.find(record => !record.isLeaf && record.childrenUrl),
            record;

        if (!folder) {
            return store.items.find(item => item.isLeaf)?.id || null
        }

        await tree.onFolderItemClick(folder);

        this.getStateProvider().data.countPages = store.getCount();

        record = store.items.find(item => item.parentId === folder.id && item.isLeaf);

        return record?.id || null
    }

    /**
     * Lazily fetches and memoizes the build-emitted id→chunk map for this content type.
     * The map lets a deep link resolve its containing chunk folder directly instead of
     * scanning folders sequentially; a missing or unreachable map degrades to null and
     * callers fall back to the legacy folder scan.
     * @returns {Promise<Object|null>}
     */
    getIdMap() {
        let me = this;

        if (me.idMapPromise === undefined) {
            let tree = me.getReference('tree');

            me.idMapPromise = fetch(`${tree.lazyChildUrlPrefix}pulls/idMap.json`)
                .then(response => response.ok ? response.json() : null)
                .catch(() => null)
        }

        return me.idMapPromise
    }

    /**
     * @summary Lazy-aware record resolution for deep-links.
     *
     * Probes the store for `itemId`; if absent (its chunk is not loaded yet), resolves the containing
     * chunk via the build-emitted id map (one targeted load), falling back to expanding unloaded chunk
     * folders (`childrenUrl` + `!isChildrenLoaded`) one at a time until the record's chunk loads. This
     * is what makes a bare-id deep-link (`#/news/pulls/<number>`) resolve under the chunked store.
     * @param {String} itemId
     * @returns {Promise<Object|null>}
     */
    async ensureRecordLoaded(itemId) {
        let me     = this,
            tree   = me.getReference('tree'),
            store  = me.getStateProvider().getStore('tree'),
            record = store.get(itemId),
            folders, i, len;

        if (record) {
            return record
        }

        // Deterministic single-chunk resolution: the build-emitted id map names the chunk
        // folder containing the item, so one targeted load replaces the sequential scan.
        let
            idMap  = await me.getIdMap(),
            folder = idMap?.[itemId] && store.get(idMap[itemId]);

        if (folder) {
            await tree.onFolderItemClick(folder);

            record = store.get(itemId);

            if (record) {
                me.getStateProvider().data.countPages = store.getCount();
                return record
            }
        }

        folders = store.items.filter(record => !record.isLeaf && record.childrenUrl && !record.isChildrenLoaded);

        for (i = 0, len = folders.length; i < len; i++) {
            await tree.onFolderItemClick(folders[i]);

            record = store.get(itemId);

            if (record) {
                me.getStateProvider().data.countPages = store.getCount();
                return record
            }
        }

        return null
    }

    /**
     * @param {Object} data
     */
    async onRouteDefault(data) {
        let me    = this,
            store = me.getStateProvider().getStore('tree');

        let navigate = async () => {
            let id = await me.getDefaultRouteId();

            if (id) {
                me.navigateTo(id)
            }
        };

        if (store.getCount() > 0) {
            await navigate()
        } else {
            store.on({
                load : navigate,
                delay: 10,
                once : true
            })
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.itemId
     * @param {Object} value
     * @param {Object} oldValue
     */
    async onRouteItem({itemId}, value, oldValue) {
        let me            = this,
            stateProvider = me.getStateProvider(),
            store         = stateProvider.getStore('tree'),
            tree          = me.getReference('tree');

        // Ensure the tree has the correct route prefix for this controller context
        if (tree.routePrefix !== '/news/pulls') {
            tree.routePrefix = '/news/pulls'
        }

        let select = async () => {
            let record = await me.ensureRecordLoaded(itemId);

            if (!record) {
                return
            }

            stateProvider.data.currentPageRecord = record;

            if (!oldValue?.hashString?.startsWith('/news/pulls')) {
                await tree.expandAndScrollToItem(itemId)
            } else {
                tree.expandParents(itemId)
            }
        };

        if (store.getCount() > 0) {
            await select()
        } else {
            store.on({
                load : select,
                delay: 10,
                once : true
            })
        }
    }

    /**
     * @param {Object} data
     */
    onSideNavToggleButtonClick(data) {
        this.getReference('sidenav-container').toggleCls('neo-expanded')
    }
}

export default Neo.setupClass(MainContainerController);
