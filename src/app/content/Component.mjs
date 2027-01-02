import HeadingTextRenderer          from './HeadingTextRenderer.mjs';
import Markdown                     from '../../component/Markdown.mjs';
import StringUtil                   from '../../util/String.mjs';
import {headingSlug, reserveAnchor} from '../../util/Markdown.mjs';
import {marked}                     from '../../../dist/marked.mjs';

const headingTextRenderer = new HeadingTextRenderer();

/**
 * @summary Reusable Markdown article component with content-record loading, section tracking and optional route rewriting.
 *
 * Extends {@link Neo.component.Markdown} with content-record fetching (`getContentPath`),
 * heading/section observation, optional routed section selection (`routeSections`), and
 * relative `.md` link rewriting onto `contentRoute`. No application route is baked in.
 * Use {@link Neo.component.Markdown} directly when you only need Markdown rendering without
 * content-navigation or routing behavior.
 *
 * Used by Portal's Learn, Blog, Release, and timeline News views as an application example.
 * @class Neo.app.content.Component
 * @extends Neo.component.Markdown
 */
class Component extends Markdown {
    static config = {
        /**
         * @member {String} className='Neo.app.content.Component'
         * @protected
         */
        className: 'Neo.app.content.Component',
        /**
         * @member {String[]} baseCls=['neo-app-content-component','neo-markdown-component']
         * @protected
         */
        baseCls: ['neo-app-content-component', 'neo-markdown-component'],
        /**
         * @member {Object} bind
         */
        bind: {
            record: data => data.currentPageRecord
        },
        /**
         * @member {String[]} contentObserverSelectors Selectors for the article's section records.
         * @protected
         */
        contentObserverSelectors: ['.neo-h1[data-record-id]', '.neo-h2[data-record-id]', '.neo-h3[data-record-id]'],
        /**
         * The route prefix a relative Markdown link is rewritten onto, e.g. `'/learn/'`.
         *
         * Null by default for the same reason issuesUrl is: this generic content base must not bake in
         * an app route. A consuming view declares its own, and while unset no rewriting happens at all.
         * @member {String|null} contentRoute_=null
         * @reactive
         */
        contentRoute_: null,
        // issuesUrl is intentionally NOT defaulted here: this generic content base must not bake in a
        // portal-app route. It inherits Neo.component.Markdown's neutral default
        // (https://github.com/neomjs/neo/issues/); each consuming portal view sets its own cross-link
        // target (e.g. '/news/tickets/') as a per-content-type config.
        /**
         * @member {Object} record_=null
         * @reactive
         */
        record_: null,
        /**
         * @member {Boolean} replaceTicketIds=true
         */
        replaceTicketIds: true,
        /**
         * Gives the article's section records URL anchors and enables routed section selection.
         * @member {Boolean} routeSections=false
         */
        routeSections: false,
        /**
         * Route of this content section's start page, linked from the not-found state.
         * @member {String|null} startRoute=null
         */
        startRoute: null,
        /**
         * @member {String} tag='article'
         * @reactive
         */
        tag: 'article',
        /**
         * @member {Boolean} updateSectionsStore=true
         */
        updateSectionsStore: true
    }

    /**
     * @member {Object[]} headlineData=null
     * @private
     */
    headlineData = null

    /**
     * @member {Number} #contentRequest=0
     * @private
     */
    #contentRequest = 0

    /** @member {Promise|null} #contentRender The current Markdown render. */
    #contentRender = null

    /** @member {Object|null} #renderedRecord The article that has reached the DOM. */
    #renderedRecord = null

    /** @member {Object[]} #renderedSections Section rows awaiting publication with the article. */
    #renderedSections = []

    /** @member {Object|null} #routeSection The route's record and decoded fragment. */
    #routeSection = null

    /** @member {Set|null} #sectionSlugs Slugs assigned during the current Markdown parse. */
    #sectionSlugs = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            intersect: 'onIntersect',
            scope    : me
        });

        if (me.routeSections && typeof Neo.currentWorker?.on === 'function') {
            Neo.currentWorker.on('fragmentChange', me.onFragmentChange, me)
        }
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value) {
            // Timeline articles sit inside a canvas wrapper that scrolls with the page.
            Neo.main.addon.IntersectionObserver.register({
                callback: 'findActiveContentSection',
                id      : me.id,
                root    : `#${me.up({tag: 'main'})?.id ?? me.parentId}`,
                windowId: me.windowId
            });

            if (me.#renderedRecord) me.observeSections()
        } else if (oldValue) {
            Neo.main.addon.IntersectionObserver.disconnect({id: me.id, windowId: me.windowId})
        }
    }

    /**
     * @summary Loads the selected article and scrolls only while its request remains current.
     * @param {Object} value
     * @param {Object} oldValue
     */
    async afterSetRecord(value, oldValue) {
        let me      = this,
            request = ++me.#contentRequest;

        me.#renderedRecord = null;

        if (value) {
            await me.doFetchContent(value, request);

            if (!me.isCurrentContentRequest(request)) return;

            if (value.isLeaf) {
                await me.#contentRender;

                if (!me.isCurrentContentRequest(request)) return;

                await me.promiseUpdate().catch(error => {
                    if (error !== Neo.isDestroyed) throw error
                });

                if (!me.isCurrentContentRequest(request)) return;

                me.#renderedRecord = value;

                if (me.routeSections && me.updateSectionsStore) {
                    me.getStateProvider().getStore('sections').data = me.#renderedSections
                }

                me.observeSections();

                if (me.routeSections) {
                    me.applyRouteSection();
                    return
                }
            }

            if (oldValue) {
                await me.timeout(50).catch(error => {
                    if (error !== Neo.isDestroyed) throw error
                })
            }

            if (oldValue && me.isCurrentContentRequest(request)) {
                Neo.main.DomAccess.scrollTo({
                    direction: 'top',
                    id       : me.parentId,
                    value    : 0,
                    windowId : me.windowId
                })
            }
        }
    }

    /**
     * @summary Tracks the Markdown render so section observation and routing wait for its DOM update.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {Promise<void>}
     */
    afterSetValue(value, oldValue) {
        return this.#contentRender = super.afterSetValue(value, oldValue)
    }

    /**
     * @summary Reveals a matching heading or returns to the start of the rendered article.
     * @protected
     */
    applyRouteSection() {
        let me       = this,
            section  = me.#routeSection,
            sections = me.updateSectionsStore ? me.getStateProvider().getStore('sections') : null,
            record   = section && section.record === me.#renderedRecord
                ? sections?.find('anchor', section.fragment, true)
                : null;

        if (record) {
            me.fire('routeSection', {record});
            return
        }

        Neo.main.DomAccess.scrollTo({
            behavior: 'instant',
            id      : me.parentId,
            value   : 0,
            windowId: me.windowId
        });
        me.fire('routeSection', {record: sections?.getAt(0) ?? null, scrollToHeading: false})
    }

    /**
     * @summary Unregisters the worker fragment listener and the main-thread section observer on destruction.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.routeSections && typeof Neo.currentWorker?.un === 'function') {
            Neo.currentWorker.un('fragmentChange', me.onFragmentChange, me)
        }

        // Destruction leaves `mounted` untouched, so afterSetMounted() does not disconnect the observer.
        me.mounted && Neo.main.addon.IntersectionObserver?.disconnect?.({id: me.id, windowId: me.windowId});

        super.destroy(...args)
    }

    /**
     * @summary Loads the article body and publishes it only for the current content request.
     * @param {Object} record
     * @param {Number} [request] Request already started by the record change
     * @returns {Promise<void>}
     */
    async doFetchContent(record, request=++this.#contentRequest) {
        let me   = this,
            path = me.getContentPath(record),
            content, data;

        if (record.isLeaf && path) {
            data    = await fetch(path);
            content = await data.text();

            if (!me.isCurrentContentRequest(request)) return;

            me.value = content;
            me.toggleCls('lab', record.name?.startsWith('Lab:'))
        }
    }

    /**
     * @param {Object} record
     * @returns {String|null}
     */
    getContentPath(record) {
        return null
    }

    /**
     * @summary Checks request identity across record changes, including returning to the same record.
     * @param {Number} request
     * @returns {Boolean}
     * @protected
     */
    isCurrentContentRequest(request) {
        return !this.isDestroyed && request === this.#contentRequest
    }

    /**
     * Updates the sections VM store and replaces ## with h2 tags
     * @param {String} content
     * @returns {String}
     */
    modifyMarkdown(content) {
        let me              = this,
            {routeSections} = me,
            result;

        me.headlineData = [];

        if (routeSections) me.#sectionSlugs = new Set();

        result = super.modifyMarkdown(content);

        if (me.updateSectionsStore) {
            if (routeSections) {
                me.#renderedSections = me.headlineData
            } else {
                me.getStateProvider().getStore('sections').data = me.headlineData
            }
        }

        me.headlineData = null;

        if (routeSections) me.#sectionSlugs = null;

        return result
    }

    /**
     * @summary Watches only the headings or timeline entries owned by this article.
     * @protected
     */
    observeSections() {
        let {contentObserverSelectors, id, windowId} = this;

        Neo.main.addon.IntersectionObserver.observe({
            disconnect: true,
            id,
            observe   : contentObserverSelectors.map(selector => `#${id} ${selector}`),
            windowId
        })
    }

    /**
     * @summary Applies same-route `#fragment` updates in `'pathname'` mode without re-fetching the article.
     * @param {Object} data
     */
    onFragmentChange(data) {
        let me           = this,
            targetRecord = me.record || me.#routeSection?.record;

        if (me.routeSections && data?.windowId === me.windowId && targetRecord && (me.mounted || !me.#renderedRecord)) {
            me.setRouteSection(targetRecord, data.fragment)
        }
    }

    /**
     * @summary Creates the rendered heading and its matching contents-panel record.
     * @param {Object} data
     * @param {Number} data.index
     * @param {String} data.tag
     * @param {String} data.text
     * @returns {String}
     */
    onHeadline({index, tag, text}) {
        // Markdown titles can contain inline code, which we don't want to display inside SectionsList.
        let me           = this,
            sideNavTitle = text.replaceAll('`', ''),
            headline     = marked.parseInline(text),
            section      = {id: index, name: sideNavTitle, sourceId: me.id, tag};

        if (me.routeSections) {
            section.anchor = reserveAnchor(headingSlug(text, marked, headingTextRenderer), me.#sectionSlugs)
        }

        me.headlineData.push(section);

        return `<${tag} class="neo-${tag}" data-record-id="${index}">${headline}</${tag}>`
    }

    /**
     * @summary Resolves a relative Markdown target against the current record into a content id.
     *
     * Record ids are slash-separated and mirror the content tree, so the id doubles as the path the
     * link is relative to: from `agentos/NeuralLink`, `../benefits/ArchitectureOverview.md` resolves to
     * `benefits/ArchitectureOverview`. Written out rather than delegated to `path.posix` because this
     * runs in the App worker, where node builtins are unavailable.
     *
     * @param {String} target a relative link target, fragment already stripped
     * @returns {String|null} null when the target climbs out of the content root
     * @protected
     */
    resolveContentId(target) {
        // The record's own id names a file, so its last segment is a sibling, not a directory.
        let segments = this.record.id.split('/').slice(0, -1),
            escaped  = false;

        target.replace(/\.md$/, '').split('/').forEach(part => {
            if (part === '' || part === '.') {
                return
            }

            if (part !== '..') {
                segments.push(part);
                return
            }

            // A `..` with nothing left to pop leaves the content tree — `../../.github/STORY.md` from a
            // top-level guide is a repository path, not a sibling page. Popping an empty array is
            // silent, so the climb has to be tracked: unnoticed, it yields a plausible-looking id
            // that resolves to nothing.
            segments.length ? segments.pop() : escaped = true
        });

        return escaped ? null : segments.join('/')
    }

    /**
     * @summary Rewrites relative Markdown links onto {@link #contentRoute}, leaving every other href alone.
     *
     * A relative `.md` link is correct as authored — it is what a reader following the file on GitHub
     * needs — but resolved by a browser it is relative to the DOCUMENT url, which in a routed app points
     * outside the app entirely. Translating it here means one authored form serves both readers, instead
     * of the author having to choose which one to break.
     *
     * Only relative `.md` targets are touched. Absolute urls, in-page anchors and root-absolute paths are
     * returned untouched, and so are links to source files: no content route exists for those, and
     * inventing one would turn a visibly broken link into a silently wrong destination.
     *
     * @param {String} html
     * @returns {String}
     */
    rewriteLinks(html) {
        let me                       = this,
            {contentRoute, windowId} = me,
            windowConfig             = (windowId != null && Neo.windowConfigs?.[windowId]) || Neo.config,
            isRoute                  = Boolean(contentRoute?.startsWith('#/') || (contentRoute?.startsWith('/') && !contentRoute.startsWith('//'))),
            routePrefix              = isRoute ? StringUtil.toRouteHref(contentRoute, windowId) : contentRoute,
            isInternal;

        if (!routePrefix || !me.record?.id) {
            return html
        }

        isInternal = routePrefix.startsWith('#') ||
            (windowConfig.routerMode === 'pathname' && routePrefix.startsWith('/') && !routePrefix.startsWith('//'));

        // Quote-style agnostic on purpose: this must extract exactly what the build-time guard
        // extracts (`check-relative-links.mjs` HTML_HREF), or one half of the contract validates a
        // link the other half never rewrites. A single-quoted raw-HTML anchor is ordinary authoring
        // — the corpus already contains them — and it would render a href that works in a file tree
        // and 404s in the SPA, which is the exact failure this pair exists to prevent.
        return html.replace(/<a(?=[\t\n\f\r />])(?:"[^"]*"|'[^']*'|[^>"'])*>/gi, openTag => {
            let closeLen  = openTag.endsWith('/>') ? 2 : 1,
                attrsText = openTag.slice(2, openTag.length - closeLen),
                attrRegex = /([^\t\n\f\r "'/>=]+)(?:(\s*=\s*)(?:(")([^"]*)"|(')([^']*)'|([^\t\n\f\r >]*)))?/g,
                hasTarget = false,
                hrefAttr  = null,
                attrMatch, attrEnd, fragment, href, id, name, quote, target, targetAttr, valueStart;

            while ((attrMatch = attrRegex.exec(attrsText)) !== null) {
                name = attrMatch[1].toLowerCase();

                if (name === 'target') {
                    hasTarget = true
                } else if (name === 'href' && !hrefAttr && (attrMatch[3] || attrMatch[5])) {
                    quote      = attrMatch[3] || attrMatch[5];
                    href       = attrMatch[3] ? attrMatch[4] : attrMatch[6];
                    valueStart = 2 + attrMatch.index + attrMatch[1].length + attrMatch[2].length + 1;
                    attrEnd    = 2 + attrMatch.index + attrMatch[0].length;

                    hrefAttr = {attrEnd, href, quote, valueStart}
                }
            }

            if (!hrefAttr) {
                return openTag
            }

            ({attrEnd, href, quote, valueStart} = hrefAttr);

            // Case-insensitive because URI schemes are (RFC 3986 §3.1), and a browser follows
            // `HTTPS://…` exactly like `https://…`. A case-sensitive test rewrote
            // `HTTPS://example.com/docs/Foo.md` into `#/learn/…`, corrupting an absolute URL — and
            // the build guard failed on the same href in the opposite direction, calling a live URL
            // a dead repository path. The rule is pinned against the guard's `EXTERNAL_TARGET` in
            // test/playwright/unit/app/content/LinkPredicateParity.spec.mjs; change both or neither.
            if (/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(href) || !/\.md($|#)/i.test(href)) {
                return openTag
            }

            [target, fragment] = href.split('#');
            id                 = me.resolveContentId(target);

            // A target outside the content root has no id to route to. Leaving the relative href
            // untouched keeps it correct for a file-tree reader and visibly unresolved here, which
            // beats routing it to an id that does not exist.
            if (id === null) {
                return openTag
            }

            targetAttr = isInternal || hasTarget ? '' : ` target=${quote}_blank${quote}`;

            return `${openTag.slice(0, valueStart)}${routePrefix}${id}${fragment ? `#${fragment}` : ''}${quote}${targetAttr}${openTag.slice(attrEnd)}`
        })
    }

    /**
     * @summary Replaces the article with a not-found state for an id the loaded tree does not hold.
     * @param {String} recordId
     */
    setNotFound(recordId) {
        let me       = this,
            route    = me.startRoute ? StringUtil.toRouteHref(me.startRoute, me.windowId) : null,
            id       = me.escapeHtml(recordId),
            sentence = route
                ? `No page exists for <code>${id}</code>; <a href="${me.escapeHtml(route)}">go to the start page</a>.`
                : `No page exists for <code>${id}</code>.`,
            sections = me.updateSectionsStore ? me.getStateProvider?.()?.getStore('sections') : null;

        me.#contentRequest++;
        me.#renderedRecord = null;
        me.#routeSection  = null;

        me.destroyComponents();
        me.value = null;

        if (sections) {
            sections.data = []
        }

        me.set({html: `<h1 class="neo-h1">Page not found</h1><p>${sentence}</p>`});
        me.fire('routeSection', {record: null, scrollToHeading: false})
    }

    /**
     * @summary Applies the routed fragment or resets the reading position within the current article.
     * @param {Object} record
     * @param {String} [fragment]
     */
    setRouteSection(record, fragment) {
        let me = this;

        if (fragment) {
            try {
                fragment = decodeURIComponent(fragment)
            } catch {
                fragment = null
            }
        }

        me.#routeSection = fragment ? {record, fragment} : null;

        if (record && record === me.#renderedRecord) me.applyRouteSection()
    }
}

/**
 * Fires after routed content selects a section, falls back to its first section, or handles missing content.
 * @event routeSection
 * @param {Object} data
 * @param {Object|null} data.record The selected section record, or null when none is available
 * @param {Boolean} [data.scrollToHeading] Present as `false` when no fragment-matched heading should scroll;
 * omitted for a matched fragment
 */

export default Neo.setupClass(Component);
