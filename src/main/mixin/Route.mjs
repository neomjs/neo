import Base                                                           from '../../core/Base.mjs';
import {isManagedRoutePath, normalizeRoutePathname, parseQueryParams} from '../../util/Route.mjs';

/**
 * @summary Handles address-bar routing, hash/pathname transitions, and query parsing for `Neo.main.DomEvents`.
 * @class Neo.main.mixin.Route
 * @extends Neo.core.Base
 * @singleton
 */
class Route extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.mixin.Route'
         * @protected
         */
        className: 'Neo.main.mixin.Route'
    }

    /**
     * @summary Reads raw page search only while the corresponding hash history entry is active.
     * @returns {String}
     * @protected
     */
    getHashEntrySearch() {
        let entry = globalThis.history?.state?.neoHashSearchEntry;

        return entry && entry === location.href ? location.search.substring(1) : ''
    }

    /**
     * @summary The current route: the hash in `'hash'` mode. In `'pathname'` mode, the path after
     * `Neo.config.routerBasePath`, with the root normalized to `'/'`. The page's search stays out of the route in
     * both modes, so a campaign query leaves a controller's route match alone.
     * @returns {String}
     */
    getRoute() {
        let {routerBasePath, routerMode} = Neo.config;

        if (routerMode !== 'pathname') {
            return location.hash.substring(1)
        }

        return normalizeRoutePathname(location.pathname, routerBasePath)
    }

    /**
     * @summary The current route in the shape a worker receives as `Neo.config.hash`.
     * @param {Number|String} windowId
     * @returns {Object|null} null without a route
     */
    getRouteConfig(windowId) {
        let hashString = this.getRoute();

        return hashString ? this.getRouteEntry(hashString, windowId) : null
    }

    /**
     * @summary Builds the route payload at boot and on navigation. When available, `historyKey`
     * carries `navigation.currentEntry.key` to distinguish visits to the same URL without writing `history.state`.
     * @param {String} hashString
     * @param {Number|String} windowId
     * @returns {Object}
     * @protected
     */
    getRouteEntry(hashString, windowId) {
        let me         = this,
            historyKey = globalThis.window?.navigation?.currentEntry?.key,
            entry      = {hashString, ...(historyKey ? {historyKey} : {}), windowId};

        if (Neo.config.routerMode !== 'pathname') {
            let search = me.getHashEntrySearch();

            return {
                ...entry,
                hash: me.parseHash(hashString),
                ...(search ? {search} : {})
            }
        }

        let fragment = location.hash?.length > 1 ? location.hash.substring(1) : undefined,
            search   = location.search?.startsWith('?') ? location.search.substring(1) : (location.search || ''),
            query    = parseQueryParams(search);

        return {
            ...entry,
            ...(fragment ? {fragment} : {}),
            hash: me.parseQueryValues(query),
            query,
            search
        }
    }

    /**
     * @summary Returns the deduplication key (`pathname + '?' + search`) for `'pathname'` mode transitions.
     * @returns {String}
     */
    getRouteKey() {
        let search = location.search?.startsWith('?') ? location.search.substring(1) : (location.search || '');

        return `${this.getRoute()}?${search}`
    }

    /**
     * @summary Intercepts unmodified primary clicks on internal links in `'pathname'` mode (and `#...` links in
     * `'hash'` mode when `<base href>` differs from `location.pathname`, as under `spaRoot`) so routes move without
     * reloading the document or workers, while preserving modified clicks, `target`, `download`, static assets, and
     * `Neo.config.routerIgnorePaths`. For managed anchors, the anchor's `href` is the route.
     * @param {MouseEvent} event
     * @returns {Boolean} true when the click was handled and its default browser navigation must be prevented
     */
    handlePathnameLinkClick(event) {
        if (
            event.defaultPrevented ||
            (event.button ?? 0) !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        ) {
            return false
        }

        let me      = this,
            isPath  = Neo.config.routerMode === 'pathname',
            path    = event.composedPath ? event.composedPath() : me.getPathFromElement(event.target),
            anchor  = path.find(node => node?.tagName === 'A' && node.hasAttribute('href')),
            rawHref = anchor?.getAttribute('href'),
            rel, target, url;

        if (!anchor || !rawHref || anchor.hasAttribute('download')) {
            return false
        }

        if (!isPath && !rawHref.startsWith('#')) {
            return false
        }

        target = anchor.getAttribute('target') || anchor.target;
        rel    = anchor.getAttribute('rel');

        if (target && target.toLowerCase() !== '_self' || rel && /\bexternal\b/i.test(rel)) {
            return false
        }

        if (isPath && rawHref.startsWith('#/')) {
            me.setRoute(rawHref);
            return true
        }

        let {origin} = location,
            base     = document.baseURI || `${origin}${location.pathname}${location.search}`;

        try {
            url = new URL(anchor.href || rawHref, base)
        } catch {
            return false
        }

        if (rawHref.startsWith('#')) {
            if (url.pathname !== location.pathname || url.search !== location.search) {
                if (rawHref.length > 1 && location.hash !== rawHref) {
                    location.hash = rawHref
                }

                if (rawHref.length > 1 && !rawHref.startsWith('#/')) {
                    try {
                        document.getElementById(decodeURIComponent(rawHref.substring(1)))?.scrollIntoView()
                    } catch {
                        // Malformed URI component in fragment stays non-fatal
                    }
                }

                return true
            }

            return false
        }

        if (url.protocol !== 'http:' && url.protocol !== 'https:' || url.origin !== origin) {
            return false
        }

        if (!me.isManagedRoutePath(url.pathname)) {
            return false
        }

        let routePath = normalizeRoutePathname(url.pathname, Neo.config.routerBasePath);

        me.setRoute(routePath + url.search + url.hash);
        return true
    }

    /**
     * @summary Checks whether a same-origin URL pathname belongs to the `'pathname'` router rather than a static file
     * or an excluded prefix/pattern in `Neo.config.routerIgnorePaths`.
     * @param {String} pathname
     * @returns {Boolean}
     */
    isManagedRoutePath(pathname) {
        let {routerBasePath = '', routerIgnorePaths = []} = Neo.config;

        return isManagedRoutePath(pathname, routerIgnorePaths, routerBasePath)
    }

    /**
     * @summary Forwards a hash change to the App worker. In `'pathname'` mode a `#/…` link or bookmark upgrades
     * into the path first, while in-page `#fragment` transitions forward `fragment` (or its removal) on the route.
     */
    onHashChange() {
        let me = this;

        if (Neo.config.routerMode === 'pathname') {
            me.upgradeHashRoute()
        } else {
            me.recordHashSearchEntry()
        }

        me.sendRoute()
    }

    /**
     * @summary Parses `&`-delimited hash tokens into typed values and `key[]` arrays, skipping malformed URI entries.
     * @param {String} str
     * @returns {Object}
     */
    parseHash(str) {
        if (str === '') {
            return {}
        }

        let pieces = str.split('&'),
            data   = {},
            eqIndex, i, key, value;

        for (i = 0; i < pieces.length; i++) {
            eqIndex = pieces[i].indexOf('=');

            try {
                if (eqIndex === -1) {
                    key   = decodeURIComponent(pieces[i]);
                    value = ''
                } else {
                    key   = decodeURIComponent(pieces[i].slice(0, eqIndex));
                    value = decodeURIComponent(pieces[i].slice(eqIndex + 1))
                }
            } catch {
                continue
            }

            if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
                continue
            }

            if (key.indexOf('[]') !== -1) {
                key = key.substring(0, key.indexOf('[]'));

                if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
                    continue
                }

                if (typeof data[key] === 'undefined') {
                    data[key] = [];
                }

                data[key].push(this.parseValue(value))
            } else {
                data[key] = this.parseValue(value)
            }
        }

        return data
    }

    /**
     * @summary Converts parsed query string entries into typed scalar or array values matching `parseHash`.
     * @param {Object} query
     * @returns {Object}
     * @protected
     */
    parseQueryValues(query) {
        let result = {};

        for (const [key, value] of Object.entries(query)) {
            result[key] = Array.isArray(value)
                ? value.map(item => this.parseValue(item))
                : this.parseValue(value)
        }

        return result
    }

    /**
     * used by parseHash to convert tokens into boolean or number types if needed
     * @param {String} value
     * @returns {Boolean|Number|String}
     * @protected
     */
    parseValue(value) {
        if (value == parseInt(value)) {
            value = parseInt(value)
        } else if (value === 'false') {
            value = false
        } else if (value === 'true') {
            value = true
        }

        return value
    }

    /**
     * @summary Associates a hash document's search with its entry. Native hash links retain the document search,
     * so their new entries carry an empty association even after reload.
     * @param {Boolean} [boot=false]
     * @protected
     */
    recordHashSearchEntry(boot=false) {
        let {history, location} = globalThis,
            state               = history?.state;

        if (location?.search && location.hash?.startsWith('#/') &&
            (state === null || Neo.isObject(state) && !Object.hasOwn(state, 'neoHashSearchEntry'))) {
            try {
                history.replaceState({...state, neoHashSearchEntry: boot ? location.href : null}, '')
            } catch {
                // Restricted history must not prevent routing the current document.
            }
        }
    }

    /**
     * @summary Adopts the `<base href>` path as `Neo.config.routerBasePath` when `'pathname'` mode runs under that
     * sub-path without an explicit `routerBasePath` override in `neo-config.json`.
     * @returns {String}
     */
    resolveRouterBasePath() {
        let {config} = Neo;

        if (config.routerMode !== 'pathname' || config.routerBasePath || Neo.hasExplicitRouterBasePath) {
            return config.routerBasePath || ''
        }

        let baseHref = globalThis.document?.querySelector?.('base[href]')?.getAttribute('href');

        if (!baseHref || !globalThis.location) {
            return ''
        }

        try {
            let basePathname = new URL(baseHref, location.href || `${location.origin}${location.pathname}`).pathname.replace(/\/+$/, '');

            if (basePathname && (location.pathname === basePathname || location.pathname.startsWith(basePathname + '/'))) {
                config.routerBasePath = basePathname
            }
        } catch {
            // Malformed base href leaves routerBasePath unchanged
        }

        return config.routerBasePath || ''
    }

    /**
     * @summary Sends the current route to the App worker. In `'pathname'` mode, deduplicates routes on
     * `pathname + '?' + search` and emits `fragmentChange` when only `#fragment` changes on the same route.
     */
    sendRoute() {
        let me         = this,
            {Manager}  = Neo.worker,
            hashString = me.getRoute();

        if (Neo.config.routerMode === 'pathname') {
            let currentFragment = location.hash?.length > 1 ? location.hash.substring(1) : '',
                fragment        = currentFragment || undefined,
                routeKey        = me.getRouteKey();

            if (routeKey === me.lastRoute) {
                if (currentFragment !== me.lastFragment) {
                    me.lastFragment = currentFragment;

                    Manager.sendMessage('app', {
                        action: 'fragmentChange',
                        data  : {
                            appNames: Manager.appNames,
                            ...(fragment ? {fragment} : {}),
                            hashString,
                            windowId: Manager.windowId
                        }
                    })
                }
                return
            }

            me.lastRoute    = routeKey;
            me.lastFragment = currentFragment
        }

        Manager.sendMessage('app', {
            action: 'hashChange',
            data  : {appNames: Manager.appNames, ...me.getRouteEntry(hashString, Manager.windowId)}
        })
    }

    /**
     * @summary Moves the route. `'hash'` mode assigns or replaces the hash; `'pathname'` mode pushes or replaces the path.
     * @param {String} route
     * @param {Boolean} [replace=false]
     */
    setRoute(route, replace=false) {
        let me = this;

        if (Neo.config.routerMode !== 'pathname') {
            if (replace) {
                let
                    cleanHash = route ? `#${route.replace(/^#/, '')}` : '',
                    nextUrl   = `${location.pathname}${location.search}${cleanHash}`;

                if (`${location.pathname}${location.search}${location.hash}` !== nextUrl) {
                    let state = history.state;

                    history.replaceState(state?.neoHashSearchEntry ? {...state, neoHashSearchEntry: null} : state, '', nextUrl);
                    me.recordHashSearchEntry();
                    me.sendRoute()
                }
                return
            }

            location.hash = route;
            return
        }

        let [, path = '', query = '', anchor = ''] = route.replace(/^#/, '').match(/^([^?#]*)(?:\?([^#]*))?(#.*)?$/) || [],
            currentAnchor = location.hash?.length > 1 ? location.hash : '',
            currentSearch = location.search && location.search !== '?' ? location.search : '',
            currentKey, nextKey, nextUrl;

        // 'home' and '/home' are one route, and '' and '/' the root: one history entry each
        path       = ('/' + path.replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
        currentKey = me.getRoute() + currentSearch + currentAnchor;
        nextKey    = path + (query ? `?${query}` : '') + (anchor.length > 1 ? anchor : '');
        nextUrl    = Neo.config.routerBasePath + nextKey;

        if (nextKey !== currentKey) {
            history[replace ? 'replaceState' : 'pushState'](replace ? history.state : null, '', nextUrl);
            me.sendRoute()
        }
    }

    /**
     * @summary In `'pathname'` mode, moves a `#/…` route (a hash-mode link or bookmark) into the path, replacing the
     * current history entry. The URL is composed in order: the route's path, its query and the page's search, then
     * the route's own anchor (`#/learn/Intro#section`) as the fragment.
     * @param {Boolean} [keepSearch=false] true keeps the page's search, as a bookmark from hash mode carries it;
     * a link names a whole route
     * @returns {Boolean} true if the hash was a route
     */
    upgradeHashRoute(keepSearch=false) {
        let {hash, search} = location,
            [, route, query = '', anchor = ''] = hash.match(/^#(\/[^?#]*)(?:\?([^#]*))?(#.*)?$/) || [];

        if (Neo.config.routerMode !== 'pathname' || !route) {
            return false
        }

        route = route.replace(/\/+$/, '') || '/';
        query = [query, keepSearch ? search.substring(1) : ''].filter(Boolean).join('&');

        history.replaceState(history.state, '', Neo.config.routerBasePath + route + (query && `?${query}`) + anchor);
        return true
    }
}

export default Neo.setupClass(Route);
