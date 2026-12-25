import Component   from './Base.mjs';
import HighlightJs from '../util/HighlightJs.mjs';
import IdGenerator from '../core/IdGenerator.mjs';
import StringUtil  from '../util/String.mjs';
import {marked}    from '../../dist/marked.mjs';

const
    htmlEntities           = {
        '&amp;' : '&',
        '&quot;': '"',
        '&#39;' : "'",
        '&lt;'  : '<',
        '&gt;'  : '>'
    },
    htmlEscapeMap          = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    },
    regexEditionSlug       = /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    regexFrontMatter       = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/,
    regexGalleryBookMarker = /<!--\s*neo-gallery-book:([^><\n]*)-->\s*(<p>\s*)?(<div class="neo-markdown-image-wrapper"><a(?=[\t\n\f\r />])(?:"[^"]*"|'[^']*'|[^>"'])*>\s*<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>\s*<\/a><\/div>)/gi,
    regexHtmlEntity        = /&(?:amp|quot|#39|lt|gt);/g,
    regexHtmlEscape        = /[&<>"']/g,
    regexLabClose          = /<!--\s*\/lab\s*-->/g,
    regexLabOpen           = /<!--\s*lab\s*-->/g,
    regexLivePreview       = /(?<!\\)```(javascript|html|css|json|mermaid)\s+live-preview\s*\n([\s\S]*?)\n\s*```/g,
    regexMermaid           = /(?<!\\)```mermaid\s*\n([\s\S]*?)\n\s*```/g,
    regexNeoComponent      = /(?<!\\)```json\s+neo-component\s*\n([\s\S]*?)\n\s*```/g,
    regexNewLines          = /^\n+|\n+$/g,
    regexCodeBlock         = /(?<!\\)(`{3,})(\w*)(?:[^\n]*)?\n([\s\S]*?)\n\s*\1/g,
    regexInlineCode        = /`([^`]+)`/g,
    regexLink              = /\[[^[\]\n]*(?:\[[^[\]\n]*\]\([^)\n]*\)[^[\]\n]*)?\]\([^)\n]*\)/g,
    regexTicketId          = /(^|[\s(])#(\d+)\b/g;

/**
 * @summary A specialized component for rendering Markdown content.
 *
 * This component provides a declarative way to display Markdown within a Neo.mjs application.
 * It encapsulates the rendering logic and styling, ensuring consistency across different views.
 *
 * **Key Architectural Features:**
 * - **Reactive Content**: Updates automatically when the `value` config changes.
 * - **Multi-Pass Compilation**: Uses a sophisticated pipeline to extract, process, and re-inject dynamic content (components, live previews, gallery books).
 * - **Lazy Loading**: Dynamically imports heavy dependencies (like Mermaid, LivePreview, and GalleryBook) only when needed, optimizing initial bundle size.
 * - **Targeted Updates**: Efficiently propagates theme changes to embedded components without re-parsing the entire markdown document.
 * - **Lifecycle Management**: Handles the destruction of embedded components when this component is destroyed.
 *
 * **Illustrated Edition Authoring (GitHub + Neo Markdown):**
 * Place a validated edition-slug comment immediately above an ordinary linked cover, followed by an ordinary text link.
 * GitHub strips the HTML comment and renders both native links; Neo Markdown preserves the linked cover until
 * `resources/gallery-books/<edition>/edition.json` and `Neo.component.GalleryBook` are ready, then upgrades in place.
 *
 * @example
 * ```markdown
 * <!-- neo-gallery-book: preview-01 -->
 *
 * [![Theme studies](https://raw.githubusercontent.com/neomjs/neo/dev/resources/gallery-books/preview-01/images/cover.jpg)](https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01)
 *
 * [Open the illustrated release](https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01)
 * ```
 *
 * @class Neo.component.Markdown
 * @extends Neo.component.Base
 */
class Markdown extends Component {
    /**
     * YAML frontmatter keys (`robots`, `seoDescription`, `seoTitle`) consumed exclusively by the build-time
     * SEO/head pipeline (`seoJson.mjs`, `Portal.service.Seo`) rather than rendered as visible metadata rows
     * inside the document body.
     * @member {Set<String>} headOnlyFrontMatterKeys
     * @protected
     * @static
     */
    static headOnlyFrontMatterKeys = new Set(['robots', 'seoDescription', 'seoTitle'])

    static config = {
        /**
         * @member {String} className='Neo.component.Markdown'
         * @protected
         */
        className: 'Neo.component.Markdown',
        /**
         * @member {String} ntype='markdown'
         * @protected
         */
        ntype: 'markdown',
        /**
         * Highlighted code wears the sheets of the two classes which write its markup.
         * @member {String[]} additionalThemeFiles=['Neo.util.HighlightJs','Neo.util.HighlightJsLineNumbers']
         */
        additionalThemeFiles: ['Neo.util.HighlightJs', 'Neo.util.HighlightJsLineNumbers'],
        /**
         * @member {String[]} baseCls=['neo-markdown-component']
         * @protected
         */
        baseCls: ['neo-markdown-component'],
        /**
         * The base URL for issue tracking. Used when replaceTicketIds is true.
         * @member {String} issuesUrl='https://github.com/neomjs/neo/issues/'
         */
        issuesUrl: 'https://github.com/neomjs/neo/issues/',
        /**
         * True to parse and render YAML frontmatter (metadata) at the top of the content.
         * Useful for displaying file metadata like title, date, or tags.
         * @member {Boolean} renderFrontmatter=true
         */
        renderFrontmatter: true,
        /**
         * True to automatically replace hash-prefixed ticket numbers with clickable links.
         * @member {Boolean} replaceTicketIds=false
         */
        replaceTicketIds: false,
        /**
         * True to wrap the rendered frontmatter table in a collapsible <details> tag.
         * This keeps the metadata accessible but unobtrusive, collapsed by default.
         * @member {Boolean} useFrontmatterDetails=true
         */
        useFrontmatterDetails: true,
        /**
         * @member {String|null} value_=null
         * @reactive
         */
        value_: null,
        /**
         * @member {String|null} windowUrl=null
         */
        windowUrl: null
    }

    /**
     * @member {Neo.component.Base[]} activeComponents=[]
     */
    activeComponents = []

    /**
     * Maps mounted embedded child instances to their preserved static fallback element IDs.
     * @member {Map} #componentFallbacks
     * @private
     */
    #componentFallbacks = new Map()

    /**
     * Maps embedded child instances with a pending or theme-deferred `initVnode(true)` call to its promise.
     * @member {Map} #mountingComponents
     * @private
     */
    #mountingComponents = new Map()

    /**
     * Mount requests since the running mount pass started, 0 while no pass runs
     * @member {Number} #mountRequests=0
     * @private
     */
    #mountRequests = 0

    /**
     * @member {Number} #renderId=0
     * @private
     */
    #renderId = 0

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        this.updateComponentState(value)
    }

    /**
     * Triggered after the theme config got changed.
     *
     * **Optimization:**
     * Instead of triggering a full re-render (which would re-parse the markdown and destroy/recreate all components),
     * this method performs a **Targeted Component Update**. It iterates over all active embedded components
     * (like LivePreviews or Mermaid diagrams) and applies the inherited theme.
     *
     * This ensures smooth transitions and maintains the state of components that support dynamic theming.
     *
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);
        this.activeComponents.forEach(component => {
            if (component.applyParentTheme) {
                component.applyParentTheme(value)
            } else {
                component.theme = value
            }
        })
    }

    /**
     * @summary Invalidates earlier renders and rebuilds the content for the current value.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    async afterSetValue(value, oldValue) {
        let me       = this,
            renderId = ++me.#renderId,
            code;

        if (!value || !me.isCurrentRender(renderId)) return;

        code = me.modifyMarkdown(value);

        if (!me.isCurrentRender(renderId)) return;

        me.destroyComponents();
        await me.render({code}, renderId)
    }

    /**
     * Triggered after the windowId config got changed.
     * Re-renders Markdown HTML only when the new window resolves internal `#/` or `/` ticket or content links
     * to a different href target (`routerMode` or `routerBasePath` change), preserving live embedded
     * components across same-config window moves and initial `windowId` assignment.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    async afterSetWindowId(value, oldValue) {
        let me = this;

        super.afterSetWindowId(value, oldValue);
        me.activeComponents.forEach(component => component.windowId = value);

        if (value != null && me.value) {
            let isInternalRoute = url => Boolean(url?.startsWith('#/') || (url?.startsWith('/') && !url.startsWith('//'))),
                issuesChanged   = me.replaceTicketIds && isInternalRoute(me.issuesUrl) &&
                    StringUtil.toRouteHref(me.issuesUrl, oldValue) !== StringUtil.toRouteHref(me.issuesUrl, value),
                contentChanged  = isInternalRoute(me.contentRoute) &&
                    StringUtil.toRouteHref(me.contentRoute, oldValue) !== StringUtil.toRouteHref(me.contentRoute, value);

            if (issuesChanged || contentChanged) {
                await me.afterSetValue(me.value, me.value)
            }
        }
    }

    /**
     * Triggered before the value config gets changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetValue(value, oldValue) {
        if (value) {
            let lower = value.trim().toLowerCase();

            if (lower.startsWith('<!doctype html>') || lower.startsWith('<html')) {
                console.error('Markdown component received an HTML document instead of markdown content. This usually indicates a 404 or server error.', this.id);
                return oldValue
            }
        }

        return value
    }

    /**
     * @summary Creates a child and adopts it only while its render still owns the content.
     * The child renders nothing yet: its placeholder lives in this component's HTML, so `mountComponents()` renders
     * and inserts it in one step once that HTML is in the document. A vnode built earlier would mark the child's own
     * children mounted while nothing of them is in the DOM.
     * @param {Object}      data
     * @param {Object}      data.config
     * @param {String|null} [data.fallbackId=null] Optional fallback wrapper ID removed after the child mounts.
     * @param {Number}      data.renderId
     * @protected
     */
    createRenderComponent({config, fallbackId=null, renderId}) {
        let me = this;

        if (!me.isCurrentRender(renderId)) return;

        let component = Neo.create({...config, autoInitVnode: false, autoMount: false});

        if (me.isCurrentRender(renderId)) {
            me.activeComponents.push(component);

            if (fallbackId) {
                me.#componentFallbacks.set(component, {fallbackId, renderId})
            }

            me.mounted && me.mountComponents()
        } else {
            component.destroy()
        }
    }

    /**
     * @summary Decodes common HTML entities emitted inside parsed attribute values in a single pass
     * so already-escaped sequences such as `&amp;quot;` are never double-unescaped.
     * @param {String} value
     * @returns {String}
     * @protected
     */
    decodeHtmlAttribute(value) {
        return value.replace(regexHtmlEntity, entity => htmlEntities[entity])
    }

    /**
     * Destroy all created child instances
     * @param {...*} args
     */
    destroy(...args) {
        this.destroyComponents();
        super.destroy(...args)
    }

    /**
     * @summary Releases the current embedded components before running their teardown hooks.
     */
    destroyComponents() {
        let me                 = this,
            {activeComponents} = me;

        me.activeComponents = [];
        me.#componentFallbacks.clear();
        me.#mountingComponents.clear();
        activeComponents.forEach(component => component.destroy())
    }

    /**
     * @summary Lazily imports `Neo.component.GalleryBook`, loads unique trusted editions, and upgrades each
     * marked host independently only while `renderId` remains current.
     * @param {Object} data
     * @param {Object} data.baseConfigs
     * @param {Object} data.galleryBooks
     * @param {Number} data.renderId
     * @returns {Promise<void>}
     * @protected
     */
    async enhanceGalleryBooks({baseConfigs, galleryBooks, renderId}) {
        let me      = this,
            entries = Object.entries(galleryBooks);

        if (!entries.length || !me.isCurrentRender(renderId)) return;

        let entriesBySlug = new Map();

        for (let [parentId, entry] of entries) {
            let group = entriesBySlug.get(entry.edition);

            if (!group) {
                group = [];
                entriesBySlug.set(entry.edition, group)
            }

            group.push([parentId, entry])
        }

        let modulePromise = import('./GalleryBook.mjs').catch(() => null);

        await Promise.all([...entriesBySlug.entries()].map(async ([slug, slugEntries]) => {
            let [moduleResult, data] = await Promise.all([
                modulePromise,
                me.loadGalleryBookEdition(slug)
            ]);

            if (!me.isCurrentRender(renderId) || !moduleResult?.default || !data) {
                return
            }

            let GalleryBookClass = moduleResult.default;

            for (let [parentId, {fallbackId, standaloneHref}] of slugEntries) {
                if (!me.isCurrentRender(renderId)) {
                    return
                }

                me.createRenderComponent({
                    config: {
                        ...baseConfigs,
                        ...(data.chapters?.length ? {chapters: data.chapters.map(chapter => ({...chapter}))} : {}),
                        cover         : {...data.cover},
                        ...(data.coverStyle ? {coverStyle: data.coverStyle} : {}),
                        enableFullscreen: true,
                        module          : GalleryBookClass,
                        pages           : data.pages.map(page => ({...page})),
                        parentId,
                        standaloneHref  : standaloneHref || null
                    },
                    fallbackId,
                    renderId
                })
            }
        }))
    }

    /**
     * @summary Escapes the five standard HTML entities (`&`, `<`, `>`, `"`, `'`) so static code fallbacks
     * render safely in SSR HTML and browsers while keeping JS `$` and `\` tokens verbatim.
     * @param {String} value
     * @returns {String}
     * @protected
     */
    escapeHtml(value) {
        return String(value ?? '').replace(regexHtmlEscape, char => htmlEscapeMap[char])
    }

    /**
     * @summary Extracts the decoded `href` value from the leading anchor tag in an HTML fragment.
     * @param {String} html
     * @returns {String|null}
     * @protected
     */
    extractAnchorHref(html) {
        let openTag = html.match(/<a(?=[\t\n\f\r />])(?:"[^"]*"|'[^']*'|[^>"'])*>/i)?.[0];

        if (!openTag) return null;

        let attrRegex = /([^\t\n\f\r "'/>=]+)(?:(\s*=\s*)(?:(")([^"]*)"|(')([^']*)'|([^\t\n\f\r >]*)))?/g,
            attrsText = openTag.slice(2, openTag.endsWith('/>') ? -2 : -1),
            match;

        while ((match = attrRegex.exec(attrsText)) !== null) {
            if (match[1].toLowerCase() === 'href') {
                let raw = match[3] ? match[4] : (match[5] ? match[6] : match[7]);
                return raw != null ? this.decodeHtmlAttribute(raw) : null
            }
        }

        return null
    }

    /**
     * @param {*} value
     * @returns {String}
     */
    formatFrontMatterValue(value) {
        if (Array.isArray(value)) {
            return value.join(', ')
        }

        if (typeof value === 'boolean') {
            return `<i class="fa-solid fa-${value ? 'check' : 'xmark'}"></i>`
        }

        if (typeof value === 'string') {
            // ISO Date
            if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
                return new Date(value).toLocaleString()
            }

            // URL
            if (/^https?:\/\//.test(value)) {
                return `<a href="${value}" target="_blank">${value}</a>`
            }
        }

        return value
    }

    /**
     * @summary Converts parsed YAML frontmatter entries into a metadata HTML table, excluding head-only SEO keys.
     *
     * Filters out keys listed in `headOnlyFrontMatterKeys` (`seoTitle`, `seoDescription`, `robots`) so documents
     * carrying build-time `<head>` metadata do not leak SEO fields or render an empty `<details>` widget in the
     * visible Markdown body. Returns `''` when no displayable entries remain.
     * @param {Object} data
     * @returns {String}
     */
    frontMatterToHtml(data) {
        let me       = this,
            headOnly = me.constructor.headOnlyFrontMatterKeys,
            entries  = Object.entries(data || {}).filter(([key]) => !headOnly.has(key));

        if (!entries.length) {
            return ''
        }

        let html = '<table class="neo-frontmatter-table"><tbody>';

        entries.forEach(([key, value]) => {
            html += `<tr><td>${key}</td><td>${me.formatFrontMatterValue(value)}</td></tr>`
        });

        html += '</tbody></table>';

        if (me.useFrontmatterDetails) {
            return `<details><summary>Frontmatter</summary>${html}</details>`
        }

        return html
    }

    /**
     * @summary Injects HTML-escaped `<pre><code>` fallback markup into each `live-preview` host placeholder
     * after `marked.parse()` so SSR snapshots and JS-off readers receive the example source verbatim.
     * @param {String} html
     * @param {Object} map
     * @returns {String}
     * @protected
     */
    injectLivePreviewFallbacks(html, map) {
        let me = this;

        Object.entries(map).forEach(([key, {code, language}]) => {
            let escapedCode = me.escapeHtml(code.replace(regexNewLines, '')),
                fallbackId  = `${key}-fallback`,
                lang        = me.escapeHtml(language || 'javascript'),
                placeholder = `<div class="neo-markdown-live-preview" id="${key}"></div>`,
                markup      = `<div class="neo-markdown-live-preview" id="${key}"><pre class="neo-live-preview-fallback" id="${fallbackId}"><code class="language-${lang}">${escapedCode}</code></pre></div>`;

            html = html.replace(placeholder, () => markup)
        });

        return html
    }

    /**
     * @summary Replaces `<!-- lab -->` / `<!-- /lab -->` comments with `<div class="lab">` wrappers.
     * @param {String} inputString
     * @returns {String}
     */
    insertLabDivs(inputString) {
        inputString = inputString.replace(regexLabOpen, '<div class="lab">');
        inputString = inputString.replace(regexLabClose, '</div>');
        return inputString
    }

    /**
     * @summary Checks whether a render can still write to the component.
     * @param {Number} renderId
     * @returns {Boolean}
     * @protected
     */
    isCurrentRender(renderId) {
        let me = this;

        return renderId === me.#renderId && !me.isDestroying && !me.isDestroyed
    }

    /**
     * @summary Fetches and validates a trusted local gallery-book edition manifest.
     * Returns `null` on invalid slugs, non-OK responses, malformed JSON, mismatched IDs, or empty page lists so the
     * preserved fallback linked cover remains active.
     * @param {String} slug
     * @returns {Promise<Object|null>}
     * @protected
     */
    async loadGalleryBookEdition(slug) {
        let me = this;

        if (!regexEditionSlug.test(slug) || typeof fetch !== 'function') {
            return null
        }

        let editionUrl = me.resolveGalleryBookEditionUrl(slug);

        try {
            let response = await fetch(editionUrl);

            if (!response?.ok) {
                return null
            }

            let raw = await response.json();

            if (!raw || raw.id !== slug || !Array.isArray(raw.pages) || !raw.pages.length) {
                return null
            }

            let editionDir   = editionUrl.slice(0, editionUrl.lastIndexOf('/') + 1),
                resolveAsset = asset => {
                    if (!asset) return null;

                    try {
                        return new URL(asset, editionUrl).href
                    } catch {
                        return /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(asset) ? asset : `${editionDir}${asset}`
                    }
                },
                cover        = raw.cover ? {
                    alt  : raw.cover.alt || '',
                    image: resolveAsset(raw.cover.image),
                    title: raw.cover.title || raw.label || slug
                } : {
                    title: raw.label || slug
                },
                coverStyle   = typeof raw.cover?.style === 'string' ? raw.cover.style.trim() : null,
                chapters     = Array.isArray(raw.chapters)
                    ? raw.chapters
                        .filter(chapter => chapter && typeof chapter.id === 'string' && chapter.id.trim() &&
                            typeof chapter.title === 'string' && chapter.title.trim() &&
                            typeof chapter.pageId === 'string' && chapter.pageId.trim())
                        .map(chapter => ({
                            ...(typeof chapter.href === 'string' && chapter.href.trim() ? {href: chapter.href.trim()} : {}),
                            id    : chapter.id.trim(),
                            pageId: chapter.pageId.trim(),
                            ...(typeof chapter.subtitle === 'string' && chapter.subtitle.trim() ? {subtitle: chapter.subtitle.trim()} : {}),
                            title : chapter.title.trim()
                        }))
                    : [],
                pages        = raw.pages
                    .filter(page => page && typeof page.id === 'string' && page.id)
                    .map(page => ({
                        alt     : page.alt || page.title || '',
                        caption : page.caption || '',
                        href    : me.resolveGalleryBookPageHref(page),
                        id      : page.id,
                        image   : resolveAsset(page.image),
                        linkText: page.linkText || 'Open example',
                        title   : page.title || page.id
                    }));

            return pages.length ? {chapters, cover, coverStyle, id: raw.id, label: raw.label || slug, pages} : null
        } catch {
            return null
        }
    }

    /**
     * Modifies the markdown content before rendering.
     * Default implementation parses headlines to add specific classes.
     * @param {String} content
     * @returns {String}
     */
    modifyMarkdown(content) {
        let me = this;

        if (regexFrontMatter.test(content)) {
            content = content.replace(regexFrontMatter, (match, frontmatter) => {
                if (!me.renderFrontmatter) {
                    return ''
                }

                try {
                    let html = me.frontMatterToHtml(me.parseFrontMatter(frontmatter));
                    return html ? html + '\n' : ''
                } catch (e) {
                    console.error('Error parsing FrontMatter', e);
                    return match
                }
            })
        }

        // Ticket replacement logic with code block protection
        if (me.replaceTicketIds) {
            let placeholders     = [],
                placeholderIndex = 0;

            // 1. Protect fenced code blocks
            content = content.replace(regexCodeBlock, match => {
                let token = `__NEO_CODE_BLOCK_${placeholderIndex++}__`;
                placeholders.push({token, value: match});
                return token
            });

            // 2. Protect inline code blocks
            content = content.replace(regexInlineCode, match => {
                let token = `__NEO_INLINE_CODE_${placeholderIndex++}__`;
                placeholders.push({token, value: match});
                return token
            });

            // 3. Protect Markdown links: an id in a link's text or URL belongs to that link
            content = content.replace(regexLink, match => {
                let token = `__NEO_LINK_${placeholderIndex++}__`;
                placeholders.push({token, value: match});
                return token
            });

            // 4. Perform ticket replacement
            let {windowId}   = me,
                windowConfig = (windowId != null && Neo.windowConfigs?.[windowId]) || Neo.config;

            content = content.replace(regexTicketId, (match, prefix, id) => {
                let isRoute    = Boolean(me.issuesUrl?.startsWith('#/') || (me.issuesUrl?.startsWith('/') && !me.issuesUrl.startsWith('//'))),
                    issuesUrl  = isRoute ? StringUtil.toRouteHref(me.issuesUrl, windowId) : me.issuesUrl,
                    isInternal = issuesUrl.startsWith('#') || (windowConfig.routerMode === 'pathname' && issuesUrl.startsWith('/') && !issuesUrl.startsWith('//')),
                    url        = issuesUrl + id,
                    target     = isInternal ? '' : ' target="_blank"';

                return `${prefix}<a href="${url}"${target}>#${id}</a>`
            });

            // 5. Restore protected blocks, newest token first: a link's token can hold an inline-code
            // token (`[`name`](url)`), so the link must be back in the content before its code is.
            // The replacement is a FUNCTION, not the string itself. A string replacement gives the
            // restored code special meaning: `$&`, `` $` ``, `$'` and `$n` are substitution patterns,
            // so a guide authoring the inline code `` `$` `` restores as "insert everything before
            // the match" and splices the whole preceding document back in. A function replacement is
            // returned verbatim, which is the only thing this loop ever meant.
            placeholders.reverse().forEach(item => {
                content = content.replace(item.token, () => item.value)
            })
        }

        let rows          = content.split('\n'),
            i             = 0,
            len           = rows.length,
            headlineIndex = 1,
            row, tag;

        for (; i < len; i++) {
            row = rows[i];
            tag = null;

            if (row.startsWith('#') && row.charAt(1) !== '#') {
                row = row.substring(1).trim();
                tag = 'h1'
            } else if (row.startsWith('##') && row.charAt(2) !== '#') {
                row = row.substring(2).trim();
                tag = 'h2'
            } else if (row.startsWith('###') && row.charAt(3) !== '#') {
                row = row.substring(3).trim();
                tag = 'h3'
            }

            if (tag) {
                rows[i] = me.onHeadline({index: headlineIndex, tag, text: row});
                headlineIndex++;

                // If the next line is not empty, add one
                if (rows[i + 1] && rows[i + 1] !== '') {
                    rows.splice(i + 1, 0, '');
                    len++;
                    i++
                }
            }
        }

        return rows.join('\n')
    }

    /**
     * @summary Inserts the unmounted embedded components once this component's own HTML, which holds their
     * placeholders, is in the document. The pass flushes this component's update first: an update requested while it
     * was out of the document can settle at the remount before its HTML is sent. A request arriving during the wait,
     * such as a newer render's child, makes the pass flush again, because the flight it waited on can predate that
     * render's HTML. One pass runs at a time and mounts every component active when it lands, so no child receives
     * two inserts.
     * @returns {Promise<void>}
     * @protected
     */
    async mountComponents() {
        let me = this;

        // A running pass flushes again for this request before it mounts
        if (me.#mountRequests++ > 0) return;

        try {
            let requests;

            do {
                requests = me.#mountRequests;
                await me.promiseUpdate()
            } while (requests !== me.#mountRequests)
        } catch (error) {
            if (error === Neo.isDestroyed) return;
            throw error
        } finally {
            me.#mountRequests = 0
        }

        if (!me.mounted) return;

        me.activeComponents.forEach(component => {
            if (!component.mounted && !component.isVnodeInitializing && !me.#mountingComponents.has(component)) {
                let fallback = me.#componentFallbacks.get(component),
                    promise  = component.initVnode(true);

                if (promise?.then) {
                    me.#mountingComponents.set(component, promise);

                    promise.then(() => {
                        if (fallback && me.isCurrentRender(fallback.renderId) && me.mounted && component.mounted && me.windowId != null) {
                            Neo.applyDeltas(me.windowId, {action: 'removeNode', id: fallback.fallbackId})
                        }
                    }).catch(error => {
                        if (error !== Neo.isDestroyed) throw error
                    }).finally(() => {
                        if (me.#mountingComponents.get(component) === promise) {
                            me.#mountingComponents.delete(component)
                        }
                    })
                }
            }
        })
    }

    /**
     * @summary Formats one parsed Markdown heading tag.
     * @param {Object} data
     * @param {Number} data.index
     * @param {String} data.tag
     * @param {String} data.text
     * @returns {String}
     */
    onHeadline({index, tag, text}) {
        return `<${tag} class="neo-${tag}">${marked.parseInline(text)}</${tag}>`
    }

    /**
     * @param {String} text
     * @returns {Object}
     */
    parseFrontMatter(text) {
        let data  = {},
            lines = text.trim().split('\n'),
            currentKey;

        lines.forEach(line => {
            let trimLine = line.trim();

            if (!trimLine || trimLine.startsWith('#')) return; // Skip empty or comments

            // Array item
            if (trimLine.startsWith('- ')) {
                if (currentKey) {
                    if (!Array.isArray(data[currentKey])) {
                        data[currentKey] = []
                    }
                    data[currentKey].push(this.parseValue(trimLine.substring(2)))
                }
                return
            }

            // Key-Value
            let match = trimLine.match(/^([\w\d_-]+):\s*(.*)$/);
            if (match) {
                currentKey       = match[1];
                data[currentKey] = this.parseValue(match[2])
            }
        });

        return data
    }

    /**
     * @param {String} value
     * @returns {Boolean|Number|String|null}
     */
    parseValue(value) {
        value = value.trim();

        if (value === 'true')  return true;
        if (value === 'false') return false;
        if (value === 'null')  return null;

        if (!isNaN(Number(value)) && value !== '') return Number(value);

        if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) {
            return value.slice(1, -1)
        }

        return value
    }

    /**
     * @summary Identifies explicitly marked linked covers (`<!-- neo-gallery-book: <slug> -->`) for progressive enhancement.
     * Preserves the parsed, link-rewritten cover anchor inside a fallback slot while recording validated slugs for
     * asynchronous upgrade. Invalid or non-slug directives leave the linked cover untouched and load nothing.
     * @param {String} html Post-parsed, link-rewritten, image-wrapped HTML.
     * @param {Object} map Host-ID map populated with `{edition, fallbackId, standaloneHref}` entries.
     * @returns {String}
     * @protected
     */
    processGalleryBookBlocks(html, map) {
        return html.replace(regexGalleryBookMarker, (match, rawSlug, pOpen, wrapperHtml) => {
            let slug = rawSlug.trim();

            if (!regexEditionSlug.test(slug)) {
                return `${pOpen || ''}${wrapperHtml}`
            }

            let hostId         = IdGenerator.getId('markdown-gallery-book'),
                fallbackId     = `${hostId}-fallback`,
                standaloneHref = this.extractAnchorHref(wrapperHtml);

            map[hostId] = {edition: slug, fallbackId, standaloneHref};

            return `<div class="neo-markdown-gallery-book" id="${hostId}"><div class="neo-markdown-gallery-book-fallback" id="${fallbackId}">${wrapperHtml}</div></div>${pOpen || ''}`
        })
    }

    /**
     * @summary Extracts editable fences before ordinary Markdown/Mermaid rendering, emitting a block host
     * placeholder that receives an HTML-escaped `<pre><code>` fallback after `marked.parse()`. Mermaid fences
     * carry their explicit language to LivePreview; the existing code fences retain Neo execution.
     * @param {String} contentString
     * @param {Object} map
     * @returns {String}
     */
    processLivePreviewBlocks(contentString, map) {
        return contentString.replace(regexLivePreview, (match, language, code) => {
            let key = IdGenerator.getId('pre-live-preview');
            map[key] = {code, language};
            return `<div class="neo-markdown-live-preview" id="${key}"></div>`
        })
    }

    /**
     * @param {String} contentString
     * @param {Object} map
     * @returns {String}
     */
    processMermaidBlocks(contentString, map) {
        return contentString.replace(regexMermaid, (match, code) => {
            let key = IdGenerator.getId('mermaid');
            map[key] = code;
            return `<div class="neo-mermaid" id="${key}"></div>`
        })
    }

    /**
     * @param {String} contentString
     * @param {Object} map
     * @returns {String}
     */
    processNeoComponentsBlocks(contentString, map) {
        return contentString.replace(regexNeoComponent, (match, code) => {
            try {
                let key = IdGenerator.getId('learn-content-component');
                map[key] = JSON.parse(code);
                return `<div id="${key}"></div>`
            } catch (e) {
                console.warn('Failed to parse neo-component block, returning original code.', e);
                return match
            }
        })
    }

    /**
     * @param {String} contentString
     * @param {String} windowId
     * @returns {Promise<String>}
     */
    async processReadonlyCodeBlocks(contentString, windowId) {
        let replacementPromises = [],
            count               = 0,
            replacements, updatedContent;

        updatedContent = contentString.replace(regexCodeBlock, (match, backticks, language, code) => {
            let token = `__NEO-READONLY-TOKEN-${++count}__`,
                lang  = (!language || language.trim() === '' || language === 'text') ? 'plaintext' : language;

            // Remove the backslash escape from special blocks so they display correctly
            code = code.replace(/\\```/g, '```');

            replacementPromises.push(
                HighlightJs.highlight(code, lang, windowId)
                    .catch(err => {
                        console.warn(`Highlighting failed for language '${lang}', falling back to plaintext.`, err);
                        return HighlightJs.highlight(code, 'plaintext', windowId)
                    })
                    .then(highlightedHtml => ({
                        after: `<pre data-${lang} class="hljs" id="pre-readonly-${IdGenerator.getId()}">${highlightedHtml.replace(regexNewLines, '')}</pre>`,
                        token
                    }))
            );
            return token
        });

        replacements = await Promise.all(replacementPromises);

        // Same reason as the ticket-restore loop above: highlighted HTML is arbitrary text, and a
        // string replacement would read `$&`, `` $` ``, `$'` or `$n` inside it as substitution
        // patterns rather than as content. Nothing here has ever wanted that.
        replacements.forEach(replacement => {
            updatedContent = updatedContent.replace(replacement.token, () => replacement.after)
        });

        return updatedContent
    }

    /**
     * @summary Orchestrates extraction, parsing and component injection for Markdown content.
     *
     * This method implements a **multi-pass compilation strategy** to overcome the limitations of standard Markdown parsers
     * when dealing with dynamic content and asynchronous operations:
     *
     * 1.  **Extraction Pass**: It first scans the raw markdown to extract `neo-component`, `mermaid`, and `live-preview` blocks.
     *     These are replaced with placeholder DIVs to protect them from the markdown parser.
     * 2.  **Highlighting Pass**: It asynchronously processes `readonly` code blocks using HighlightJS.
     * 3.  **Parsing Pass**: The transformed content is converted to HTML using `marked.parse`.
     * 4.  **Injection Pass**: It iterates over the extracted component maps (`neoComponents`, `neoDivs`, `mermaidDivs`) and instantiates
     *     the actual Neo.mjs components into the placeholders.
     *
     * **Lazy Loading Optimization:**
     * Heavy dependencies like the `Mermaid` wrapper and `LivePreview` editor are imported dynamically via `await import()`
     * only when their respective blocks are detected. This minimizes the initial bundle size.
     *
     * @param {Object} data
     * @param {String} data.code
     * @param {Number} [renderId] Identity reserved by the value change, or allocated for a direct call.
     * @returns {Promise<Object>}
     */
    async render({code}, renderId = ++this.#renderId) {
        let me = this;

        if (!me.isCurrentRender(renderId)) return {};

        let {windowId}    = me,
            content       = code,
            galleryBooks  = {},
            neoComponents = {},
            neoDivs       = {},
            mermaidDivs   = {},
            baseConfigs   = {
                appName        : me.appName,
                parentComponent: me.parentComponent,
                theme          : me.theme,
                windowId
            },
            html;

        // Process custom Neo.mjs component blocks (synchronous)
        content = me.processNeoComponentsBlocks(content, neoComponents);

        // Process custom Live Preview blocks (synchronous)
        content = me.processLivePreviewBlocks(content, neoDivs);

        // Process Mermaid blocks (synchronous)
        content = me.processMermaidBlocks(content, mermaidDivs);

        // Process custom Readonly Code blocks (asynchronous due to HighlightJS)
        // This will replace the markdown fenced block with the highlighted HTML <pre> tag.
        content = await me.processReadonlyCodeBlocks(content, baseConfigs.windowId);

        if (!me.isCurrentRender(renderId)) return {};

        // Parse the (now modified) markdown content into HTML
        // This content string now contains standard markdown PLUS the HTML divs/pres we injected.

        // Remove the backslash escape from special blocks so marked.js treats them as normal markdown blocks
        content = content.replace(/\\```/g, '```');

        html = marked.parse(content);

        html = me.wrapMarkdownTables(html);

        html = me.rewriteLinks(html);

        html = me.wrapMarkdownImages(html);

        // Insert lab divs (these are markdown comments, so process on the final HTML)
        html = me.insertLabDivs(html);

        html = me.processGalleryBookBlocks(html, galleryBooks);

        html = me.injectLivePreviewFallbacks(html, neoDivs);

        if (!me.isCurrentRender(renderId)) return {};

        await me.set({html});

        if (!me.isCurrentRender(renderId)) return {};

        await me.timeout(10).catch(error => {
            if (error !== Neo.isDestroyed) throw error
        });

        if (!me.isCurrentRender(renderId)) return {};

        for (let [parentId, config] of Object.entries(neoComponents)) {
            me.createRenderComponent({
                config: {
                    ...baseConfigs,
                    className: 'Neo.component.Base',
                    parentId,
                    ...config
                },
                renderId
            })
        }

        if (me.isCurrentRender(renderId) && Object.keys(neoDivs).length > 0) {
            let moduleResult = await import('../code/LivePreview.mjs').catch(() => null);

            if (!me.isCurrentRender(renderId)) return {};

            if (moduleResult?.default) {
                let LivePreviewClass = moduleResult.default;

                Object.keys(neoDivs).forEach(key => {
                    let config = {
                        ...baseConfigs,
                        language: neoDivs[key].language === 'mermaid' ? 'mermaid' : 'neomjs',
                        module  : LivePreviewClass,
                        parentId: key,
                        value   : neoDivs[key].code
                    };

                    if (me.windowUrl) {
                        config.windowUrl = me.windowUrl
                    }

                    me.createRenderComponent({
                        config,
                        fallbackId: `${key}-fallback`,
                        renderId
                    })
                })
            }
        }

        if (me.isCurrentRender(renderId) && Object.keys(mermaidDivs).length > 0) {
            let {default: MermaidClass} = await import('./wrapper/Mermaid.mjs');

            if (!me.isCurrentRender(renderId)) return {};

            Object.keys(mermaidDivs).forEach(key => {
                me.createRenderComponent({
                    config: {
                        ...baseConfigs,
                        module  : MermaidClass,
                        parentId: key,
                        theme   : me.theme,
                        value   : mermaidDivs[key]
                    },
                    renderId
                })
            })
        }

        if (me.isCurrentRender(renderId) && Object.keys(galleryBooks).length > 0) {
            await me.enhanceGalleryBooks({baseConfigs, galleryBooks, renderId})
        }

        return {}
    }

    /**
     * @summary Resolves a validated gallery-book edition slug to its trusted local `edition.json` URL.
     * @param {String} slug
     * @returns {String}
     * @protected
     */
    resolveGalleryBookEditionUrl(slug) {
        let me            = this,
            windowConfig  = (me.windowId != null && Neo.windowConfigs?.[me.windowId]) || Neo.config,
            resourcesPath = windowConfig.resourcesPath || Neo.config.resourcesPath ||
                `${windowConfig.basePath || Neo.config.basePath || ''}resources/`,
            prefix        = resourcesPath.endsWith('/') ? resourcesPath : `${resourcesPath}/`,
            relativePath  = `${prefix}gallery-books/${slug}/edition.json`,
            base          = windowConfig.url?.base || windowConfig.url?.href ||
                globalThis.document?.baseURI || globalThis.location?.href;

        if (!base) {
            return relativePath
        }

        try {
            return new URL(relativePath, base).href
        } catch {
            return relativePath
        }
    }

    /**
     * @summary Resolves an edition page's launch URL against the active build root, falling back to its public `href`.
     * @param {Object} page
     * @returns {String|null}
     * @protected
     */
    resolveGalleryBookPageHref(page) {
        if (!page) return null;

        let {href, targetPath, theme} = page;

        if (typeof targetPath !== 'string' || !targetPath || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(targetPath)) {
            return href || null
        }

        let windowConfig = (this.windowId != null && Neo.windowConfigs?.[this.windowId]) || Neo.config,
            docBase      = windowConfig.url?.base || windowConfig.url?.href ||
                globalThis.document?.baseURI || globalThis.location?.href;

        if (!docBase) {
            return href || null
        }

        try {
            let appPath  = windowConfig.appPath || Neo.config.appPath,
                appDepth = typeof appPath === 'string' && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(appPath)
                    ? Math.max(0, appPath.split('/').filter(Boolean).length - 1)
                    : null,
                rootPrefix = appDepth != null
                    ? (appDepth ? '../'.repeat(appDepth) : './')
                    : (windowConfig.basePath || Neo.config.basePath || './'),
                rootUrl    = new URL(rootPrefix, docBase),
                targetUrl  = new URL(targetPath, rootUrl);

            if (theme) {
                targetUrl.searchParams.set('theme', theme)
            }

            return targetUrl.href
        } catch {
            return href || null
        }
    }

    /**
     * @summary Hook for rewriting rendered anchor hrefs before the html is set. Identity by default.
     *
     * Markdown content can outlive the surface that renders it: the same file is read on GitHub, where a
     * relative path is the correct link, and inside an app, where only that app knows how to turn the
     * path into something navigable. This seam lets a subclass supply that translation without the
     * author having to pick one consumer and break the other.
     *
     * Deliberately positioned after `marked.parse`, alongside the table and image post-processing, so it
     * operates on the parser's OUTPUT. Rewriting the markdown instead would mean re-deciding what counts
     * as a link, and a second opinion on that eventually disagrees with the renderer.
     *
     * @param {String} html Rendered Markdown HTML.
     * @returns {String}
     */
    rewriteLinks(html) {
        return html
    }

    /**
     * @summary Mounts the tracked components with this component, or cancels in-flight mounts and marks them
     * unmounted when it leaves the document.
     * @param {Boolean} mounted
     */
    updateComponentState(mounted) {
        let me = this;

        if (mounted) {
            me.mountComponents()
        } else {
            me.#mountingComponents.clear();
            me.activeComponents.forEach(component => {
                component.cancelInitVnode?.();
                component.mounted = false
            })
        }
    }

    /**
     * @summary Wraps Markdown images in a scroll container without splitting linked-image anchors.
     * Wrapping `<img>` inside `<p><a>...</a></p>` with a block `<div>` causes HTML5 parsers to auto-close `<p>`
     * and clone `<a>`, leaving an extra empty focusable anchor before the image. Wrapping sole-image anchors
     * outside `<a>` and unwrapping sole-image `<p>` blocks keeps keyboard navigation to one anchor per image.
     * @param {String} html Rendered Markdown HTML.
     * @returns {String}
     * @protected
     */
    wrapMarkdownImages(html) {
        let wrapped = html.replace(
                /(<a(?=[\t\n\f\r />])(?:"[^"]*"|'[^']*'|[^>"'])*>\s*<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>\s*<\/a>)|(<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>)/gi,
                (match, linkedImage, image) => `<div class="neo-markdown-image-wrapper">${linkedImage || image}</div>`
            ),
            divOpen  = '<div class="neo-markdown-image-wrapper">',
            divClose = '</div>',
            out      = '',
            cursor   = 0;

        while (cursor < wrapped.length) {
            let pStart = wrapped.indexOf('<p>', cursor);

            if (pStart === -1) {
                out += wrapped.slice(cursor);
                break
            }

            let pEnd = wrapped.indexOf('</p>', pStart + 3);

            if (pEnd === -1) {
                out += wrapped.slice(cursor);
                break
            }

            let inner   = wrapped.slice(pStart + 3, pEnd),
                trimmed = inner.trim();

            if (!inner.includes('<p>') && trimmed.startsWith(divOpen) && trimmed.endsWith(divClose)) {
                let pos   = 0,
                    valid = true;

                while (pos < trimmed.length) {
                    while (pos < trimmed.length && /\s/.test(trimmed[pos])) pos++;
                    if (pos >= trimmed.length) break;

                    if (!trimmed.startsWith(divOpen, pos)) {
                        valid = false;
                        break
                    }

                    let closeIdx = trimmed.indexOf(divClose, pos + divOpen.length);

                    if (closeIdx === -1 || trimmed.slice(pos + divOpen.length, closeIdx).includes('<div')) {
                        valid = false;
                        break
                    }

                    pos = closeIdx + divClose.length
                }

                if (valid) {
                    out   += wrapped.slice(cursor, pStart) + trimmed;
                    cursor = pEnd + 4;
                    continue
                }
            }

            out   += wrapped.slice(cursor, pStart + 3);
            cursor = pStart + 3
        }

        return out
    }

    /**
     * @summary Wraps Markdown-generated tables in a scroll container while preserving manual frontmatter tables.
     *
     * Mirrors the image-wrapper post-processing step: the rendered content keeps native table layout, while
     * overflow is scoped to the table region instead of the surrounding Markdown body.
     * @param {String} html Rendered Markdown HTML.
     * @returns {String}
     */
    wrapMarkdownTables(html) {
        // Marked-generated tables do not nest, keeping this post-process scoped and deterministic.
        return html.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/g, (match, attrs, body) => {
            if (/\bclass=["'][^"']*\bneo-frontmatter-table\b/.test(attrs)) {
                return match
            }

            return `<div class="neo-markdown-table-wrapper"><table${attrs}>${body}</table></div>`
        })
    }
}

export default Neo.setupClass(Markdown);
