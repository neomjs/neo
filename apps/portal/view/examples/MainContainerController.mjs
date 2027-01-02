import Component                      from '../../../../src/controller/Component.mjs';
import Example                        from '../../model/Example.mjs';
import {releaseLines, whatsNewFamily} from '../../../../src/util/ExampleLink.mjs';
import HashHistory                    from '../../../../src/util/HashHistory.mjs';
import StringUtil                     from '../../../../src/util/String.mjs';

/**
 * @summary Routes the overview and the group pages, publishes the groups of the selected build, and shares one build
 * selection. The route is the one writer of the open group: no view writes the hash. The side nav's keys ask, and this
 * controller writes the route a walk rests on and moves focus between the side nav and the cards.
 * @class Portal.view.examples.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends Component {
    /**
     * LocalStorage key persisting the visitor's chosen device-environment filter across sessions.
     * @member {String} environmentStorageKey='portalExamplesEnvironmentFilter'
     * @static
     */
    static environmentStorageKey = 'portalExamplesEnvironmentFilter'

    static config = {
        /**
         * @member {String} className='Portal.view.examples.MainContainerController'
         * @protected
         */
        className: 'Portal.view.examples.MainContainerController',
        /**
         * @member {Object} routes
         */
        routes: {
            '/examples'         : 'onExamplesRoute',
            '/examples/{itemId}': 'onExamplesRoute'
        }
    }

    /**
     * The route whose page takes focus into its cards once the route shows it: ArrowRight on a side nav link whose page
     * is not open yet.
     * @member {String|null} cardsRoute=null
     */
    cardsRoute = null
    /**
     * Shares the in-flight catalog read across concurrent routes.
     * @member {Promise|null} catalogLoadPromise=null
     */
    catalogLoadPromise = null
    /**
     * Precedence owner of the active device-environment filter: `'default' | 'storage' | 'url' | 'user'`.
     * @member {String} environmentFilterSource='default'
     */
    environmentFilterSource = 'default'
    /**
     * Routes requested by the side nav (`walk` or `enterCards`) still awaiting settlement.
     * @member {String[]} indexRoutes=[]
     */
    indexRoutes = []
    /**
     * The group the route names, or null for the overview. A group that does not publish in the selected build shows
     * the overview, and its page while it publishes again.
     * @member {String|null} openFamily=null
     */
    openFamily = null
    /**
     * Serializes route settlement after the catalog load.
     * @member {Number} routeGeneration=0
     */
    routeGeneration = 0
    /**
     * Keeps a late clipboard reply from replacing feedback for a newer search or copy.
     * @member {Number} shareGeneration=0
     */
    shareGeneration = 0

    /**
     * @summary Announces the post-filter example count visible in the active Examples view (Find results, open group page, or Overview) in the hoisted polite live region after a user-initiated filter change.
     * @param {String} value Active device-environment filter id
     * @protected
     */
    announceEnvironmentFilter(value) {
        let me     = this,
            view   = me.component,
            status = view.down({reference: 'environment-status'}),
            terms, text;

        if (!status) {
            return
        }

        terms = Example.tokenizeSearchText(view.findQuery);

        if (terms.length > 0) {
            let groupTitles = Object.fromEntries(view.familyDefinitions.map(definition => [definition.family, definition.title])),
                published   = view.getCatalogStore().items.filter(record =>
                    Example.publishes(record, view.catalogMode) && Example.matchesEnvironment(record, value)
                ),
                totalMatches = published.filter(record => Example.matchesQuery(record, terms, groupTitles)).length,
                noun         = totalMatches === 1 ? 'example' : 'examples';

            text = value === 'phone'   ? `Showing ${totalMatches} matching phone-ready ${noun}`
                 : value === 'desktop' ? `Showing ${totalMatches} matching desktop-only ${noun}`
                 : `Showing ${totalMatches} matching ${noun}`
        } else {
            let activeGroup = me.openFamily ? view.getGroupStore().get(me.openFamily) : null,
                count       = activeGroup
                    ? activeGroup.count + activeGroup.crossCount
                    : (me.getStateProvider().getData('filteredCount') ?? 0),
                noun        = count === 1 ? 'example' : 'examples',
                scope       = activeGroup?.title ? ` in ${activeGroup.title}` : '';

            text = value === 'phone'   ? `Showing ${count} phone-ready ${noun}${scope}`
                 : value === 'desktop' ? `Showing ${count} desktop-only ${noun}${scope}`
                 : `Showing all ${count} ${noun}${scope}`
        }

        if (status.vdom.text !== text) {
            status.vdom.text = text;
            status.update()
        }
    }

    /**
     * @summary Filters published catalog entries across titles, captions, component, group titles and `keywords`,
     * updates `GroupIndex` per-group match counts, and renders grouped matches in `SearchResults` without changing URL history.
     * @param {String} query
     */
    applyFindQuery(query) {
        let me            = this,
            view          = me.component,
            terms         = Example.tokenizeSearchText(query),
            searchResults = view.getSearchResults(),
            stage         = view.getStage(),
            catalogMode, environmentFilter, familyDefinitions, featuredMatches, groupTitles, matchCounts, matched, published, resultGroups;

        me.shareGeneration++;
        searchResults.setShareFeedback();

        if (terms.length === 0) {
            searchResults.clearResults();
            me.getStateProvider().setData({featuredMatches: null, matchCounts: null});
            me.showOpenGroup();
            return
        }

        ({catalogMode, environmentFilter, familyDefinitions} = view);
        groupTitles     = Object.fromEntries(familyDefinitions.map(definition => [definition.family, definition.title]));
        published       = view.getCatalogStore().items.filter(record =>
            Example.publishes(record, catalogMode) && Example.matchesEnvironment(record, environmentFilter)
        );
        matched         = published.filter(record => Example.matchesQuery(record, terms, groupTitles));
        featuredMatches = matched.filter(record => record.featured).length;
        matchCounts     = new Map();
        resultGroups    = [];

        view.getGroupStore().forEach(group => {
            let home  = matched.filter(record => record.family === group.family).length,
                cross = matched.filter(record => record.alsoIn?.includes(group.family)).length;

            matchCounts.set(group.family, {
                home,
                cross,
                total: home + cross
            })
        });

        familyDefinitions.forEach(definition => {
            let records = matched.filter(record => record.family === definition.family);

            if (records.length > 0) {
                resultGroups.push({definition, records})
            }
        });

        me.getStateProvider().setData({featuredMatches, matchCounts});
        searchResults.showResults({
            query       : query.trim(),
            groups      : resultGroups,
            totalMatches: matched.length,
            catalogMode
        });

        view.getGroupIndex().activeFamily = null;
        view.getSheet().activeFamily      = null;
        stage.layout.activeIndex          = stage.indexOf(searchResults)
    }

    /**
     * @summary Clears the shared find query and per-group match counts, optionally returning focus out of the find field.
     * @param {Object} [opts={}]
     * @param {Boolean} [opts.restoreFocus=false]
     * @param {String|null} [opts.sourceFieldId=null]
     */
    clearFind({restoreFocus=false, sourceFieldId=null}={}) {
        let me = this;

        me.getStateProvider().setData({
            featuredMatches: null,
            findQuery      : '',
            matchCounts    : null
        });

        restoreFocus && me.component.restoreFocusAfterFind(sourceFieldId)
    }

    /**
     * @summary Hands focus to the cards of the page the stage shows: its selected card, or else its first in reading
     * order. A page without a card leaves focus where it is.
     * @returns {Promise<void>}
     */
    async focusCards() {
        let page = this.component.getActivePage();

        // A page the route has just shown paints before a card can take focus
        await page.promiseUpdate();

        if (!page.isDestroyed) {
            let lists = page.getLists().filter(list => list.selectionModel.getNavigableRecords().length);

            (lists.find(list => list.selectionModel.hasSelection()) || lists[0])?.selectionModel.enter()
        }
    }

    /**
     * @returns {String} The route of the open page: its group's route, or `/examples`
     */
    getOpenRoute() {
        let {openFamily} = this;

        return openFamily && this.component.familyDefinitions.find(definition => definition.family === openFamily)?.route || '/examples'
    }

    /**
     * @summary The lists of the page that holds a list, in reading order: the nearest ancestor with `getLists()`, a group
     * page or the search results. A list outside such a page has no siblings.
     * @param {String} listId
     * @returns {Portal.view.examples.List[]}
     */
    getPageLists(listId) {
        let page = Neo.getComponent(listId)?.parent;

        while (page && !page.getLists) {
            page = page.parent
        }

        return page ? page.getLists() : []
    }

    /**
     * @summary Clears active filtering when clicking the SearchResults Clear button.
     */
    onClearFind() {
        this.clearFind({restoreFocus: true})
    }

    /**
     * @summary Publishes the groups once the canonical catalog has loaded, and again on every later load,
     * and restores any persisted environment filter if no higher-priority source already claimed it.
     */
    onComponentConstructed() {
        let me    = this,
            store = me.component.getCatalogStore();

        store.on('load', me.publishGroups, me);
        store.getCount() && me.publishGroups();
        me.onViewportSizeChange(me.component.viewportSize);
        me.restoreEnvironmentFilter()
    }

    /**
     * @summary Copies the current filter as a per-window Examples link without navigating.
     * @returns {Promise<void>}
     */
    async onCopySearchLink() {
        let me         = this,
            view       = me.component,
            {windowId} = view,
            config     = Neo.windowConfigs?.[windowId] || Neo.config,
            entry      = HashHistory.first(windowId),
            route      = entry?.hashString || me.getOpenRoute(),
            url        = new URL(StringUtil.toRouteHref(route, windowId), config.url.href),
            routeMode  = view.buildModes.find(mode => `/examples/${mode.id}` === route)?.id || view.buildModes[0].id,
            generation = ++me.shareGeneration,
            copied     = false,
            text;

        url.search = config.routerMode === 'pathname' ? entry?.search || '' : config.url.search || '';
        url.searchParams.set('find', view.findQuery);
        url.searchParams.delete('catalogMode');

        if (view.catalogMode !== routeMode) {
            url.searchParams.set('catalogMode', view.catalogMode)
        }

        if (view.environmentFilter !== 'all') {
            url.searchParams.set('env', view.environmentFilter)
        } else {
            url.searchParams.delete('env')
        }

        text = url.href;

        try {
            copied = await Neo.main.DomAccess.writeClipboardText({text, windowId}) === true
        } catch {
            // A closed or unavailable Main window does not confirm a write.
        }

        if (!me.isDestroyed && generation === me.shareGeneration) {
            view.getSearchResults().setShareFeedback(copied ? 'Copied' : 'Copy this link manually', copied ? '' : text)
        }
    }

    /**
     * @summary Restores an Examples route and its saved filter before loading the catalog. Old build routes, unknown
     * groups and groups without a card in the selected build use the overview underneath the filter.
     * @param {Object} [params={}]
     * @param {Object} [entry={}] Window route entry with its raw page query.
     */
    async onExamplesRoute(params={}, entry={}) {
        let me         = this,
            view       = me.component,
            generation = ++me.routeGeneration,
            legacyMode = view.buildModes.find(mode => mode.id === params.itemId),
            store      = view.getCatalogStore(),
            search     = new URLSearchParams(entry.search || ''),
            findQuery  = search.get('find'),
            envParam   = search.get('env'),
            shareMode  = findQuery === null ? null : view.buildModes.find(mode => mode.id === search.get('catalogMode')),
            mode       = shareMode || legacyMode || (findQuery !== null ? view.buildModes[0] : null),
            // A published group address keeps opening its current group page; the alias maps it to the live route.
            route      = !legacyMode && params.itemId ? view.exampleFamilyRouteAliases['/examples/' + params.itemId] || '/examples/' + params.itemId : null,
            nextData   = {findQuery: findQuery ?? '', ...(mode ? {catalogMode: mode.id} : {})},
            fromIndex, indexPosition;

        if (Example.environmentFilters.includes(envParam)) {
            me.environmentFilterSource = 'url';
            nextData.environmentFilter = envParam
        } else if (findQuery !== null) {
            me.environmentFilterSource = 'url';
            nextData.environmentFilter = 'all'
        }

        me.openFamily = route && view.familyDefinitions.find(definition => definition.route === route)?.family || null;
        me.shareGeneration++;
        view.getSearchResults().setShareFeedback();
        me.getStateProvider().setData(nextData);

        if (!store.isLoaded) {
            me.catalogLoadPromise ||= store.load().finally(() => {me.catalogLoadPromise = null});
            await me.catalogLoadPromise
        }
        if (me.isDestroyed || generation !== me.routeGeneration) return;

        indexPosition = me.indexRoutes.indexOf(me.getOpenRoute());
        fromIndex     = indexPosition !== -1;

        if (fromIndex) {
            me.indexRoutes.splice(0, indexPosition + 1)
        } else {
            me.indexRoutes.length = 0
        }

        if (Example.tokenizeSearchText(view.findQuery).length === 0) {
            me.showOpenGroup(fromIndex)
        }
    }

    /**
     * @summary Updates shared `findQuery` state as the visitor types without modifying browser history.
     * @param {Object} data
     */
    onFindFieldChange(data) {
        this.getStateProvider().setData({findQuery: data.value || ''})
    }

    /**
     * @summary ArrowRight on a side nav link moves focus into the cards of its page, and opens the page first when the
     * walk has not opened it yet. Under a filter the stage shows the matches, and they take focus.
     * @param {Object}  data
     * @param {Boolean} data.replace True during a walk: opening the page replaces the walk's history entry
     * @param {String}  data.route
     */
    onIndexEnterCards({replace, route}) {
        let me = this;

        if (me.component.findQuery || route === me.getOpenRoute()) {
            me.focusCards()
        } else {
            me.cardsRoute = route;
            me.openRoute(route, replace)
        }
    }

    /**
     * @summary A side nav walk opens the group it rests on, as a click on its link would. Its first step adds one history
     * entry and its later steps replace it, so Back returns to where the walk started.
     * @param {Object}  data
     * @param {Boolean} data.replace
     * @param {String}  data.route
     */
    onIndexWalk({replace, route}) {
        this.openRoute(route, replace)
    }

    /**
     * @summary ArrowDown past a list's last row, or ArrowUp past its first, enters the page's next list with cards in
     * that direction, on the row facing the leaving card. At the outer edge of the page the card keeps its place.
     * @param {Object} data
     * @param {Number} data.direction `1` down, `-1` up
     * @param {Number} data.left The leaving card's left edge
     * @param {Number} data.right The leaving card's right edge
     * @param {String} data.source The leaving list's id
     * @returns {Promise<void>}
     */
    async onListLeaveRow({direction, left, right, source}) {
        let lists = this.getPageLists(source).filter(list => list.selectionModel.getNavigableRecords().length),
            index = lists.findIndex(list => list.id === source);

        index !== -1 && await lists[index + direction]?.selectionModel.enterRow(direction, {left, right})
    }

    /**
     * @summary ArrowLeft on a list's first card returns focus to the side nav's current link while the side nav shows,
     * and the card keeps its selection for ArrowRight to come back to. Without the side nav (phones) focus stays.
     * @returns {Promise<void>}
     */
    async onListLeaveStart() {
        let view  = this.component,
            index = view.getGroupIndex();

        if (index?.mounted) {
            let rect = await Neo.main.DomAccess.getBoundingClientRect({id: index.id, windowId: view.windowId});

            rect?.width && !index.isDestroyed && index.focusTabStop()
        }
    }

    /**
     * @summary Keeps one selected card on a page: a selection in one of its lists, by key or by pointer, clears the
     * others.
     * @param {Object} data
     * @param {String} data.source The selecting list's id
     */
    onListSelect({source}) {
        this.getPageLists(source).forEach(list => {
            list.id !== source && list.selectionModel.hasSelection() && list.selectionModel.deselectAll()
        })
    }

    /**
     * @summary Updates every page and the overview through the section's shared build state.
     * @param {Object} record Selected native menu record.
     */
    onSelectBuild(record) {
        if (this.component.buildModes.some(mode => mode.id === record.id)) {
            this.getStateProvider().setData({catalogMode: record.id})
        }
    }

    /**
     * @summary Applies a device-environment selection from the desktop segmented radiogroup.
     * @param {Object} data Button click payload
     */
    onSelectEnvironment(data) {
        this.setEnvironmentFilter({announce: true, source: 'user', value: data.component.environmentValue})
    }

    /**
     * @summary Applies a device-environment selection from the phone dropdown menu.
     * @param {Object} record Selected menu item record
     */
    onSelectEnvironmentMenu(record) {
        this.setEnvironmentFilter({announce: true, source: 'user', value: record.id})
    }

    /**
     * @summary Resets the device-environment filter to `'all'` from a zero-match group empty state.
     */
    onShowAllEnvironments() {
        this.setEnvironmentFilter({announce: true, source: 'user', value: 'all'})
    }

    /**
     * @summary Applies the responsive viewport default (`'phone'` on `'x-small'`, `'all'` otherwise) while no
     * explicit storage, URL, or user choice owns the device filter.
     * @param {String|null} size
     */
    onViewportSizeChange(size) {
        if (size && this.environmentFilterSource === 'default') {
            this.getStateProvider().setData({
                environmentFilter: size === 'x-small' ? 'phone' : 'all'
            })
        }
    }

    /**
     * @summary Writes a route the side nav asks for, and the route handler opens its page. Asking for the open page under
     * a filter exits the filter, as following its link does.
     * @param {String}  route
     * @param {Boolean} [replace=false] True to replace the current history entry instead of adding one
     */
    openRoute(route, replace=false) {
        let me   = this,
            view = me.component;

        if (route !== me.getOpenRoute()) {
            me.indexRoutes.push(route);
            Neo.Main.setRoute({replace, value: route, windowId: view.windowId})
        } else if (view.findQuery) {
            me.clearFind()
        }
    }

    /**
     * @summary Counts what each group publishes in the selected build, writes the groups that publish to the groups
     * store, and gives each of them a page.
     *
     * `count` holds a group's home records, so every example counts once and the counts add up to the overview's
     * headline. The records other groups lend it through `alsoIn` show on its page and count as `crossCount`; the list
     * and the page show the sum of both. A group with neither gets no entry and no page. `hiddenTileCount` holds the tiles
     * the device filter leaves out, which the page names. "What's new" also gets the newest `releaseLine` of the whole
     * catalog, the one its members derive from, and `hasUnreleased` while a published member has no `since`. Runs on
     * each catalog load, build and filter selection.
     */
    publishGroups() {
        let me                                                  = this,
            view                                                = me.component,
            {catalogMode, environmentFilter, familyDefinitions} = view,
            stage                                               = view.getStage(),
            published                                           = view.getCatalogStore().items.filter(record => Example.publishes(record, catalogMode)),
            filtered                                            = published.filter(record => Example.matchesEnvironment(record, environmentFilter)),
            groupStore                                          = view.getGroupStore(),
            groups                                              = [];

        familyDefinitions.forEach(definition => {
            let {family}       = definition,
                homePublished  = published.filter(record => record.family === family),
                crossPublished = published.filter(record => record.alsoIn?.includes(family));

            if (homePublished.length + crossPublished.length > 0) {
                let home      = homePublished.filter(record => Example.matchesEnvironment(record, environmentFilter)),
                    cross     = crossPublished.filter(record => Example.matchesEnvironment(record, environmentFilter)),
                    tiles     = [...homePublished, ...crossPublished].filter(record => record.kind === 'component'),
                    tileCount = tiles.filter(record => Example.matchesEnvironment(record, environmentFilter)).length;

                groups.push({
                    ...definition,
                    count          : home.length,
                    crossCount     : cross.length,
                    hiddenTileCount: tiles.length - tileCount,
                    tileCount,
                    ...(family === whatsNewFamily && {
                        hasUnreleased: [...homePublished, ...crossPublished].some(record => !record.since),
                        releaseLine  : releaseLines(view.getCatalogStore().items).at(-1)
                    })
                })
            }
        });

        groupStore.data = groups;
        me.getStateProvider().setData({
            featuredCount : filtered.filter(record => record.featured).length,
            filteredCount : filtered.length,
            publishedCount: published.length
        });

        view.getGroupPages().forEach(page => {
            let group = groupStore.get(page.family);

            group ? page.group = group : stage.remove(page)
        });

        groupStore.forEach(group => {
            view.getGroupPage(group.family) || stage.add(view.createGroupPage(group))
        });

        if (Example.tokenizeSearchText(view.findQuery).length > 0) {
            me.applyFindQuery(view.findQuery)
        } else {
            me.showOpenGroup()
        }
    }

    /**
     * @summary Reads any saved device-environment preference from LocalStorage without overriding URL or user choices.
     * @returns {Promise<void>}
     */
    async restoreEnvironmentFilter() {
        let me = this;

        try {
            let result = await Neo.main.addon.LocalStorage?.readLocalStorageItem?.({
                    key     : MainContainerController.environmentStorageKey,
                    windowId: me.component.windowId
                }),
                value  = result?.value;

            if (!me.isDestroyed && me.environmentFilterSource === 'default' && Example.environmentFilters.includes(value)) {
                me.setEnvironmentFilter({source: 'storage', value})
            }
        } catch {
            // LocalStorage addon is unavailable in unit-test or mainless contexts.
        }
    }

    /**
     * @summary Sets the active device-environment filter, records its precedence source, persists user selections,
     * and optionally announces the resulting count.
     * @param {Object}  data
     * @param {Boolean} [data.announce=false]
     * @param {String}  data.source
     * @param {String}  data.value
     */
    setEnvironmentFilter({announce=false, source, value}={}) {
        let me   = this,
            view = me.component;

        if (!Example.environmentFilters.includes(value)) {
            return
        }

        me.environmentFilterSource = source;
        me.getStateProvider().setData({environmentFilter: value});

        if (source === 'user') {
            try {
                Neo.main.addon.LocalStorage?.updateLocalStorageItem?.({
                    key     : MainContainerController.environmentStorageKey,
                    value,
                    windowId: view.windowId
                })
            } catch {
                // Ignore storage write errors in contexts without LocalStorage addon.
            }
        }

        if (announce) {
            me.announceEnvironmentFilter(value)
        }
    }

    /**
     * @summary Shows the open group's page in the stage, or `"Start here"` (`Overview`), and syncs hoisted navigation.
     * A page that ArrowRight asked for before it opened takes focus into its cards; an external or history route
     * realigns a focused side-nav link to the new Tab stop.
     * @param {Boolean} [fromIndex=true] False when the route was not initiated by the side nav
     */
    showOpenGroup(fromIndex=true) {
        let me    = this,
            view  = me.component,
            stage = view.getStage(),
            page  = me.openFamily && view.getGroupPage(me.openFamily);

        view.sheetOpen = false;
        view.syncNavigation(page?.group || null);
        stage.layout.activeIndex = page ? stage.indexOf(page) : 0;

        if (me.cardsRoute) {
            me.cardsRoute === me.getOpenRoute() && me.focusCards();
            me.cardsRoute = null
        } else if (!fromIndex) {
            view.getGroupIndex().syncFocus()
        }
    }
}

export default Neo.setupClass(MainContainerController);
