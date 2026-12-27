import GalleryBook         from '../../../src/component/GalleryBook.mjs';
import ComponentController from '../../../src/controller/Component.mjs';
import HashHistory         from '../../../src/util/HashHistory.mjs';

/**
 * @summary Synchronizes the standalone `GalleryBook` showcase with `resources/gallery-books/<edition>/edition.json`,
 * `?edition=`, `?page=`, and `?cover=` pathname query parameters, browser history, and build-appropriate launch links.
 *
 * @class Neo.examples.component.galleryBook.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    /**
     * Default preview edition slug loaded when `?edition=` is omitted.
     * @member {String} defaultEdition='preview-01'
     * @static
     */
    static defaultEdition = 'preview-01'
    /**
     * Editions offered in the header selector menu, ordered newest first.
     * @member {Object[]} editions
     * @static
     */
    static editions = [
        {slug: 'engine-14-3-1', text: 'Neo.mjs 14.3.1'},
        {slug: 'engine-14-3',   text: 'Neo.mjs 14.3'},
        {slug: 'engine-14-2',   text: 'Neo.mjs 14.2'},
        {slug: 'working-light', text: 'Working Light'},
        {slug: 'preview-01',    text: 'Preview 01'}
    ]
    /**
     * Strict slug grammar preventing path traversal in `?edition=` queries.
     * @member {RegExp} editionSlugPattern=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
     * @static
     */
    static editionSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

    static config = {
        /**
         * @member {String} className='Neo.examples.component.galleryBook.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.galleryBook.ViewportController',
        /**
         * @member {Object} routes={default:'onRouteChange'}
         * @reactive
         */
        routes: {
            default: 'onRouteChange'
        }
    }

    /**
     * Slug requested by the most recent route transition.
     * @member {String|null} activeEditionSlug=null
     * @protected
     */
    activeEditionSlug = null
    /**
     * Last `?cover=` value observed from the route or queued to `Neo.Main.editRoute`.
     * @member {String|null} lastRouteCover=null
     * @protected
     */
    lastRouteCover = null
    /**
     * Last `?page=` value observed from the route or queued to `Neo.Main.editRoute`.
     * @member {String|null} lastRoutePage=null
     * @protected
     */
    lastRoutePage = null
    /**
     * Last `?theme=` value observed from the route so shareable chapter links preserve the active theme.
     * @member {String|null} lastRouteTheme=null
     * @protected
     */
    lastRouteTheme = null
    /**
     * Normalized chapter records for the currently loaded edition.
     * @member {Object[]} loadedChapters=[]
     * @protected
     */
    loadedChapters = []
    /**
     * Optional binding preset declared by the loaded edition's `cover.style`, or `null` when omitted/invalid.
     * @member {String|null} loadedEditionCoverStyle=null
     * @protected
     */
    loadedEditionCoverStyle = null
    /**
     * Display label for the currently loaded edition.
     * @member {String|null} loadedEditionLabel=null
     * @protected
     */
    loadedEditionLabel = null
    /**
     * Edition slug currently loaded into the hosted `GalleryBook`.
     * @member {String|null} loadedEditionSlug=null
     * @protected
     */
    loadedEditionSlug = null
    /**
     * Resolved page records for the currently loaded edition.
     * @member {Object[]} loadedPages=[]
     * @protected
     */
    loadedPages = []
    /**
     * Monotonic counter cancelling stale edition fetches when routes change mid-flight.
     * @member {Number} loadGeneration=0
     * @protected
     */
    loadGeneration = 0
    /**
     * Edition slug whose manifest fetch is currently in flight, or `null` when idle.
     * @member {String|null} loadingEditionSlug=null
     * @protected
     */
    loadingEditionSlug = null
    /**
     * FIFO queue of `{cover, page}` writes dispatched via `editRoute` so self-echoes never rewind rapid updates.
     * @member {Object[]} pendingRouteStates=[]
     * @protected
     */
    pendingRouteStates = []
    /**
     * Tracks whether at least one route snapshot has initialized the host.
     * @member {Boolean} routeInitialized=false
     * @protected
     */
    routeInitialized = false
    /**
     * Suppresses `editRoute` feedback while applying incoming route state to `GalleryBook`.
     * @member {Boolean} syncingFromRoute=false
     * @protected
     */
    syncingFromRoute = false

    /**
     * Resolves edition assets and launch links for the active build and binds them to `GalleryBook`.
     * @param {Object}      data
     * @param {Object}      data.edition                  Parsed `edition.json` payload.
     * @param {String}      data.editionUrl               Absolute URL of the fetched `edition.json`.
     * @param {String|null} [data.requestedCoverStyle=null] Target cover style from `?cover=`, or `null` when omitted/invalid.
     * @param {String|null} data.requestedPageId          Target page id from `?page=`, or `null` for the cover.
     * @protected
     */
    applyEdition({edition, editionUrl, requestedCoverStyle=null, requestedPageId}={}) {
        let me           = this,
            book         = me.getReference('book'),
            documentBase = me.getDocumentBase(),
            coverData    = edition?.cover || {},
            rawPages     = Array.isArray(edition?.pages) ? edition.pages : [],
            cover        = {
                alt  : coverData.alt || '',
                image: coverData.image ? new URL(coverData.image, editionUrl).href : null,
                title: coverData.title || edition?.label || 'Gallery Book'
            },
            pages        = rawPages.map(page => ({
                alt      : page.alt || page.title || '',
                caption  : page.caption || '',
                exampleId: page.exampleId || null,
                href     : me.buildPageHref(page, documentBase),
                id       : page.id,
                image    : page.image ? new URL(page.image, editionUrl).href : null,
                linkText : page.linkText || 'Open example',
                theme    : page.theme || null,
                title    : page.title || page.id
            })),
            label        = edition?.label || me.activeEditionSlug || me.constructor.defaultEdition;

        me.set({
            loadedEditionCoverStyle: me.normalizeCoverStyle(coverData.style),
            loadedEditionLabel     : label,
            loadedEditionSlug      : me.activeEditionSlug,
            loadedPages            : pages
        });

        let resolvedCover = me.resolveCoverStyle(requestedCoverStyle),
            routeCover    = resolvedCover === (me.loadedEditionCoverStyle || 'cloth') ? null : resolvedCover,
            chapters      = me.buildEditionChapters(edition?.chapters, routeCover),
            resolvedPage  = me.resolvePageId({chapters, pages, requestedPageId});

        me.loadedChapters = chapters;

        me.applyLoadedEditionState(resolvedCover);

        me.syncBookPage(book, {
            chapters,
            cover,
            coverStyle: resolvedCover,
            pageId    : resolvedPage,
            pages
        })
    }

    /**
     * Restores the ready header and visibility state for the currently loaded edition.
     * @param {String} [coverStyle] Active cover binding preset.
     * @protected
     */
    applyLoadedEditionState(coverStyle) {
        let me          = this,
            slug        = me.loadedEditionSlug,
            label       = me.loadedEditionLabel || slug || me.constructor.defaultEdition,
            buttonLabel = me.constructor.editions.find(item => item.slug === slug)?.text || label,
            count       = me.loadedPages.length;

        me.syncingFromRoute = true;

        try {
            me.getStateProvider().setData({
                coverStyle      : coverStyle || me.resolveCoverStyle(me.lastRouteCover),
                editionLabel    : buttonLabel,
                editionSummary  : `${label} · ${count} themed ${count === 1 ? 'plate' : 'plates'}`,
                editionTitle    : 'Gallery Book',
                failed          : false,
                isDefaultEdition: slug === me.constructor.defaultEdition,
                ready           : true,
                status          : ''
            })
        } finally {
            me.syncingFromRoute = false
        }
    }

    /**
     * Builds a native shareable host URL for a chapter's starting page, preserving `edition`, `cover`, and `theme`.
     * @param {String}      pageId     Target page ID for the chapter start.
     * @param {String|null} coverStyle Active explicit `?cover=` value, or `null` when using the edition default.
     * @returns {String}
     * @protected
     */
    buildChapterHref(pageId, coverStyle = this.lastRouteCover) {
        let me  = this,
            url = new URL(me.getDocumentBase());

        url.search = '';

        if (me.activeEditionSlug) {
            url.searchParams.set('edition', me.activeEditionSlug)
        }

        if (coverStyle) {
            url.searchParams.set('cover', coverStyle)
        }

        if (pageId) {
            url.searchParams.set('page', pageId)
        }

        if (me.lastRouteTheme) {
            url.searchParams.set('theme', me.lastRouteTheme)
        }

        return url.href
    }

    /**
     * Normalizes optional edition chapters and attaches native host destination URLs for share / open-in-new-tab.
     * @param {Object[]|undefined} rawChapters Raw `edition.chapters` array.
     * @param {String|null}        coverStyle  Active explicit `?cover=` value, or `null`.
     * @returns {Object[]}
     * @protected
     */
    buildEditionChapters(rawChapters, coverStyle = this.lastRouteCover) {
        if (!Array.isArray(rawChapters)) {
            return []
        }

        let me = this;

        return rawChapters
            .filter(chapter => chapter && typeof chapter.id === 'string' && chapter.id.trim() &&
                typeof chapter.title === 'string' && chapter.title.trim() &&
                typeof chapter.pageId === 'string' && chapter.pageId.trim())
            .map(chapter => ({
                href    : me.buildChapterHref(chapter.pageId.trim(), coverStyle),
                id      : chapter.id.trim(),
                pageId  : chapter.pageId.trim(),
                subtitle: typeof chapter.subtitle === 'string' && chapter.subtitle.trim() ? chapter.subtitle.trim() : null,
                title   : chapter.title.trim()
            }))
    }

    /**
     * Resolves a page's launch URL against the active build root (`dev`, `dist/development`, `dist/esm`, `dist/production`).
     * @param {Object} page         Raw page record from `edition.json`.
     * @param {String} documentBase Document base URL for the current example page.
     * @returns {String}
     * @protected
     */
    buildPageHref(page, documentBase) {
        if (page?.targetPath) {
            let buildRoot = new URL('../../../', documentBase),
                targetUrl = new URL(page.targetPath, buildRoot);

            if (page.theme) {
                targetUrl.searchParams.set('theme', page.theme)
            }

            return targetUrl.href
        }

        return page?.href || ''
    }

    /**
     * Returns the base URL of the hosted example document.
     * @returns {String}
     * @protected
     */
    getDocumentBase() {
        let config = this.getWindowConfig();

        return config.url?.base || config.url?.href || globalThis.location?.href || 'http://localhost/'
    }

    /**
     * Returns the per-window Neo config when available, falling back to `Neo.config`.
     * @returns {Object}
     * @protected
     */
    getWindowConfig() {
        let {windowId} = this;

        return (windowId != null && Neo.windowConfigs?.[windowId]) || Neo.config
    }

    /**
     * Ensures the host initializes even in standalone unit harnesses without a `worker.App` route push.
     * @returns {Promise<void>}
     */
    async initAsync() {
        await super.initAsync();

        let me = this;

        if (me.isDestroyed || me.isDestroying || !me.component) {
            return
        }

        let windowConfig = me.getWindowConfig();

        me.initEditionSelector();

        if (!me.routeInitialized && !HashHistory.first(me.windowId) && !windowConfig.hash) {
            let search = windowConfig.url?.search || '',
                query  = Object.fromEntries(new URLSearchParams(search));

            await me.onRouteChange({query, search, windowId: me.windowId})
        }
    }

    /**
     * Wires `aria-haspopup`, `aria-expanded`, and initial checked-item sync on the edition selector button.
     * @protected
     */
    initEditionSelector() {
        let me = this;

        if (typeof me.component?.down !== 'function') {
            return
        }

        let button = me.getReference('edition-selector');

        if (!button) {
            return
        }

        button.changeVdomRootKey?.('aria-haspopup', 'menu');
        button.changeVdomRootKey?.('aria-expanded', 'false');

        button.menuListReady?.then(() => {
            if (me.isDestroyed || me.isDestroying || button.isDestroyed || !button.menuList) {
                return
            }

            me.syncEditionMenu(me.activeEditionSlug || me.constructor.defaultEdition);
            me.observeConfig(button.menuList, 'mounted', mounted => {
                !button.isDestroyed && button.changeVdomRootKey?.('aria-expanded', String(Boolean(mounted)))
            })
        })
    }

    /**
     * Fetches and validates the versioned edition manifest for `slug`, guarding against stale responses.
     * @param {Object}      data
     * @param {String|null} [data.requestedCoverStyle=null] Optional `?cover=` binding preset.
     * @param {String|null} data.requestedPageId          Initial or navigated page id.
     * @param {String}      data.slug                     Validated edition slug.
     * @returns {Promise<void>}
     * @protected
     */
    async loadEdition({requestedCoverStyle=null, requestedPageId, slug}={}) {
        let me         = this,
            generation = ++me.loadGeneration,
            provider   = me.getStateProvider(),
            editionUrl = me.resolveEditionUrl(slug, me.getDocumentBase());

        me.set({
            activeEditionSlug : slug,
            lastRouteCover    : requestedCoverStyle ?? null,
            lastRoutePage     : requestedPageId ?? null,
            loadingEditionSlug: slug,
            syncingFromRoute  : true
        });

        try {
            provider.setData({
                coverStyle      : me.lastRouteCover || 'cloth',
                editionSummary  : `Loading ${slug}…`,
                failed          : false,
                isDefaultEdition: slug === me.constructor.defaultEdition,
                ready           : false,
                status          : `Loading edition "${slug}"…`
            })
        } finally {
            me.syncingFromRoute = false
        }

        try {
            let response = await fetch(editionUrl);

            if (me.isDestroyed || me.isDestroying || generation !== me.loadGeneration) {
                return
            }

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`)
            }

            let edition = await response.json();

            if (me.isDestroyed || me.isDestroying || generation !== me.loadGeneration) {
                return
            }

            if (!Array.isArray(edition?.pages)) {
                throw new Error('Edition payload is missing pages')
            }

            me.loadingEditionSlug = null;
            me.applyEdition({
                edition,
                editionUrl,
                requestedCoverStyle: me.lastRouteCover,
                requestedPageId    : me.lastRoutePage
            })
        } catch {
            if (me.isDestroyed || me.isDestroying || generation !== me.loadGeneration) {
                return
            }

            me.set({
                loadedChapters         : [],
                loadedEditionCoverStyle: null,
                loadedEditionLabel     : null,
                loadedEditionSlug      : null,
                loadedPages            : [],
                loadingEditionSlug     : null
            });

            provider.setData({
                editionSummary  : `Edition "${slug}" could not be loaded.`,
                failed          : true,
                isDefaultEdition: slug === me.constructor.defaultEdition,
                ready           : false,
                status          : `Could not load edition "${slug}".`
            })
        }
    }

    /**
     * Validates a `?cover=` query or edition `cover.style` value against `GalleryBook.coverStyles`.
     * @param {String|String[]|null|undefined} value Raw cover style value.
     * @returns {String|null}
     * @protected
     */
    normalizeCoverStyle(value) {
        let raw = this.normalizeQueryParam(value)?.toLowerCase();

        return raw && GalleryBook.coverStyles.includes(raw) ? raw : null
    }

    /**
     * Validates an edition query parameter, returning `null` for malformed or unsafe values.
     * @param {String|String[]|null|undefined} value Raw `edition` query value.
     * @returns {String|null}
     * @protected
     */
    normalizeEditionSlug(value) {
        let me  = this,
            raw = me.normalizeQueryParam(value);

        if (!raw) {
            return me.constructor.defaultEdition
        }

        return me.constructor.editionSlugPattern.test(raw) ? raw : null
    }

    /**
     * Normalizes a parsed query value (`String`, repeated `String[]`, or empty) into a trimmed string or `null`.
     * @param {String|String[]|null|undefined} value Raw query parameter value.
     * @returns {String|null}
     * @protected
     */
    normalizeQueryParam(value) {
        let raw = Array.isArray(value) ? value.at(-1) : value;

        if (typeof raw !== 'string') {
            return null
        }

        let trimmed = raw.trim();

        return trimmed || null
    }

    /**
     * Pushes a settled `GalleryBook` page change into `?page=` via `Neo.Main.editRoute`, preserving `?edition=`, `?cover=`, and `?theme=`.
     * @param {Object}      data        Event payload from `Neo.component.GalleryBook`.
     * @param {String|null} data.pageId Newly settled page id, or `null` for the cover.
     */
    onBookChangePage({pageId}) {
        let me       = this,
            nextPage = pageId || null;

        if (me.syncingFromRoute || nextPage === me.lastRoutePage) {
            return
        }

        me.lastRoutePage = nextPage;
        me.pendingRouteStates.push({cover: me.lastRouteCover, page: nextPage});

        Neo.Main.editRoute({
            page    : nextPage,
            windowId: me.windowId
        })
    }

    /**
     * Applies a selected cover binding preset live and syncs `?cover=` without disturbing `?edition=`, `?page=`, or `?theme=`.
     * @param {Object} data       Change event payload from `Neo.button.Segmented`.
     * @param {String} data.value Selected cover style preset.
     */
    onCoverStyleChange({value}) {
        let me           = this,
            nextStyle    = me.normalizeCoverStyle(value) || 'cloth',
            isLoaded     = Boolean(me.activeEditionSlug && me.loadedEditionSlug === me.activeEditionSlug),
            defaultStyle = me.loadedEditionCoverStyle || 'cloth',
            routeCover   = isLoaded && nextStyle === defaultStyle ? null : nextStyle,
            book         = me.getReference('book');

        if (me.syncingFromRoute) {
            return
        }

        if (book && book.coverStyle !== nextStyle) {
            book.coverStyle = nextStyle
        }

        if (book && me.loadedChapters.length) {
            me.loadedChapters = me.buildEditionChapters(me.loadedChapters, routeCover);
            book.chapters     = me.loadedChapters
        }

        me.getStateProvider().setData({coverStyle: nextStyle});

        if (routeCover === me.lastRouteCover) {
            return
        }

        me.lastRouteCover = routeCover;
        me.pendingRouteStates.push({cover: routeCover, page: me.lastRoutePage});

        Neo.Main.editRoute({
            cover   : routeCover,
            windowId: me.windowId
        })
    }

    /**
     * Navigates to the chosen edition via `Neo.Main.editRoute`, preserving `?theme=` and closing the menu.
     * @param {Object} record Selected `Neo.menu.Model` record whose `id` is the edition slug.
     */
    onEditionSelect(record) {
        let me     = this,
            slug   = record?.id,
            button = me.getReference('edition-selector'),
            menu   = button?.menuList?.getRootMenu?.() || button?.menuList;

        if (!slug) {
            return
        }

        me.syncEditionMenu(slug);

        if (menu) {
            menu.menuFocus = false;
            menu.mounted && menu.unmount()
        }

        if (slug === me.activeEditionSlug) {
            return
        }

        me.pendingRouteStates = [];
        me.lastRoutePage      = null;

        Neo.Main.editRoute({
            edition : slug,
            page    : null,
            windowId: me.windowId
        })
    }

    /**
     * Navigates back to the default `preview-01` edition after an invalid or failed edition request.
     */
    onOpenDefaultEdition() {
        let me = this;

        me.pendingRouteStates = [];
        me.lastRoutePage      = null;

        Neo.Main.editRoute({
            edition : me.constructor.defaultEdition,
            page    : null,
            windowId: me.windowId
        })
    }

    /**
     * Retries loading the currently requested edition after a transient network failure.
     */
    onRetryEdition() {
        let me   = this,
            slug = me.activeEditionSlug || me.constructor.defaultEdition;

        me.loadEdition({
            requestedCoverStyle: me.lastRouteCover,
            requestedPageId    : me.lastRoutePage,
            slug
        })
    }

    /**
     * Applies initial URL parameters and Back/Forward history transitions to the hosted `GalleryBook`.
     * @param {Object} value Route snapshot from `Neo.util.HashHistory`.
     */
    async onRouteChange(value) {
        let me = this;

        if (me.isDestroyed || me.isDestroying || !me.component) {
            return
        }

        let query               = value?.query || {},
            rawEdition          = me.normalizeQueryParam(query.edition),
            slug                = me.normalizeEditionSlug(query.edition),
            routeTheme          = me.normalizeQueryParam(query.theme),
            requestedPageId     = me.normalizeQueryParam(query.page),
            requestedCoverStyle = me.normalizeCoverStyle(query.cover);

        if (!me.routeInitialized || slug !== me.activeEditionSlug || routeTheme !== me.lastRouteTheme) {
            let editionEntry = me.constructor.editions.find(item => item.slug === slug),
                nextState    = {editionSlug: slug, routeTheme};

            if (editionEntry) {
                nextState.editionLabel = editionEntry.text
            }

            me.getStateProvider().setData(nextState);
            me.syncEditionMenu(slug)
        }

        me.lastRouteTheme   = routeTheme;
        me.routeInitialized = true;

        if (!slug) {
            me.loadGeneration++;
            me.set({
                activeEditionSlug      : rawEdition,
                lastRouteCover         : requestedCoverStyle,
                lastRoutePage          : requestedPageId,
                loadedChapters         : [],
                loadedEditionCoverStyle: null,
                loadedEditionLabel     : null,
                loadedEditionSlug      : null,
                loadedPages            : [],
                loadingEditionSlug     : null,
                pendingRouteStates     : []
            });

            me.getStateProvider().setData({
                editionSummary  : 'Unsupported edition identifier.',
                failed          : true,
                isDefaultEdition: false,
                ready           : false,
                status          : 'Edition identifier must use lowercase letters, digits, and hyphens.'
            });
            return
        }

        if (
            me.activeEditionSlug === slug &&
            me.pendingRouteStates.length &&
            me.pendingRouteStates[0].page === requestedPageId &&
            me.pendingRouteStates[0].cover === requestedCoverStyle
        ) {
            me.pendingRouteStates.shift();

            if (!me.pendingRouteStates.length) {
                me.lastRoutePage  = requestedPageId;
                me.lastRouteCover = requestedCoverStyle
            }

            return
        }

        me.set({
            lastRouteCover    : requestedCoverStyle,
            lastRoutePage     : requestedPageId,
            pendingRouteStates: []
        });

        if (me.loadingEditionSlug === slug) {
            let book             = me.getReference('book'),
                provisionalCover = requestedCoverStyle || 'cloth';

            me.syncingFromRoute = true;

            try {
                me.getStateProvider().setData({coverStyle: provisionalCover});

                if (book && book.coverStyle !== provisionalCover) {
                    book.coverStyle = provisionalCover
                }
            } finally {
                me.syncingFromRoute = false
            }

            return
        }

        if (me.loadedEditionSlug !== slug) {
            await me.loadEdition({requestedCoverStyle, requestedPageId, slug});
            return
        }

        me.loadGeneration++;
        me.loadingEditionSlug = null;
        me.activeEditionSlug  = slug;

        let book          = me.getReference('book'),
            resolvedCover = me.resolveCoverStyle(requestedCoverStyle),
            routeCover    = resolvedCover === (me.loadedEditionCoverStyle || 'cloth') ? null : resolvedCover,
            chapters      = me.loadedChapters.length ? me.buildEditionChapters(me.loadedChapters, routeCover) : me.loadedChapters,
            resolvedPage  = me.resolvePageId({chapters, pages: me.loadedPages, requestedPageId});

        me.loadedChapters = chapters;
        me.applyLoadedEditionState(resolvedCover);
        me.syncBookPage(book, {chapters, coverStyle: resolvedCover, pageId: resolvedPage})
    }

    /**
     * Resolves the effective cover binding preset from the URL override, edition default, or `'cloth'`.
     * @param {String|null} requestedCoverStyle Validated `?cover=` value, or `null`.
     * @returns {String}
     * @protected
     */
    resolveCoverStyle(requestedCoverStyle) {
        return requestedCoverStyle || this.loadedEditionCoverStyle || 'cloth'
    }

    /**
     * @summary Finds the edition under the configured resource root. ESM includes its own copy of the books
     * beside the built examples, while its default `basePath` points back to the installation root.
     * @param {String} slug         Validated edition slug.
     * @param {String} documentBase Document base URL for the current example page.
     * @returns {String}
     * @protected
     */
    resolveEditionUrl(slug, documentBase) {
        let config        = this.getWindowConfig(),
            defaultPath   = `${config.basePath || '../../../'}resources/`,
            resourcesPath = config.resourcesPath || defaultPath;

        if (config.environment === 'dist/esm' && resourcesPath === defaultPath) {
            resourcesPath = '../../../resources/'
        }

        return new URL(`${resourcesPath}gallery-books/${slug}/edition.json`, documentBase).href
    }

    /**
     * Resolves an incoming `?page=` value to a valid page id, opening contents id (when chaptered), or `null` (cover).
     * @param {Object}      data
     * @param {Object[]}    [data.chapters=this.loadedChapters] Loaded edition chapter records.
     * @param {Object[]}    data.pages                          Loaded edition page records.
     * @param {String|null} data.requestedPageId                Candidate page id from the URL query.
     * @returns {String|null}
     * @protected
     */
    resolvePageId({chapters=this.loadedChapters, pages, requestedPageId}={}) {
        if (!requestedPageId) {
            return null
        }

        if (pages.some(page => page.id === requestedPageId)) {
            return requestedPageId
        }

        let hasChapters = Array.isArray(chapters) && chapters.some(chapter =>
            chapter?.id && chapter?.title && pages.some(page => page.id === chapter.pageId)
        );

        return hasChapters && requestedPageId === GalleryBook.contentsPageId ? requestedPageId : null
    }

    /**
     * Applies edition, chapter, binding, or page state to `GalleryBook` without triggering a loopback `editRoute` write.
     * @param {Neo.component.GalleryBook|null} book    Hosted `GalleryBook` instance.
     * @param {Object}                         configs Configs to apply (`chapters`, `cover`, `coverStyle`, `pages`, `pageId`).
     * @protected
     */
    syncBookPage(book, configs) {
        let me = this;

        if (!book) {
            return
        }

        me.syncingFromRoute = true;

        try {
            if ('cover' in configs || 'pages' in configs) {
                book.set({
                    chapters  : configs.chapters || [],
                    cover     : configs.cover,
                    coverStyle: configs.coverStyle || 'cloth',
                    pages     : configs.pages,
                    style     : {...book.style, '--neo-gallery-book-chapter-count': String(configs.chapters?.length ?? 0)}
                });

                book.pageId = configs.pageId ?? null
            } else {
                let nextPage = configs.pageId ?? null;

                if ('coverStyle' in configs && book.coverStyle !== configs.coverStyle) {
                    book.coverStyle = configs.coverStyle
                }

                if (book.pageId !== nextPage || book.turn) {
                    book.goToPage(nextPage)
                }

                if ('chapters' in configs && Array.isArray(configs.chapters)) {
                    book.chapters = configs.chapters
                }
            }
        } finally {
            me.syncingFromRoute = false
        }
    }

    /**
     * Keeps the edition selector menu's checked item synchronized with the active edition slug.
     * @param {String|null} slug Active edition slug, or `null` when invalid.
     * @protected
     */
    syncEditionMenu(slug) {
        let me = this;

        if (typeof me.component?.down !== 'function') {
            return
        }

        let store = me.getReference('edition-selector')?.menuList?.store;

        if (!store) {
            return
        }

        store.items.forEach(item => {
            item.checked = item.id === slug
        })
    }
}

export default Neo.setupClass(ViewportController);
