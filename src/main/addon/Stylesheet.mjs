import Base                                             from './Base.mjs';
import DomAccess                                        from '../DomAccess.mjs';
import {getStartTheme, getThemeSheetPath, isThemeClass} from '../../util/Theme.mjs';

/**
 * Logic to work with stylesheets, e.g. apply & switch Neo based themes
 * @class Neo.main.addon.Stylesheet
 * @extends Neo.main.addon.Base
 */
class Stylesheet extends Base {
    /**
     * @member {String} dynamicStyleSheetId='neo-dynamic-stylesheet'
     * @protected
     */
    dynamicStyleSheetId = 'neo-dynamic-stylesheet';
    /**
     * Theme class → text role (`sans`, `display`, `mono`) → face files under `dist/<mode>/`, populated from
     * `resources/theme-map.json`, see {@link #preloadFaces}.
     * @member {Object<String,Object<String,String[]>>|null} fontMap=null
     * @protected
     */
    fontMap = null;
    /**
     * Stylesheet requests still in flight, keyed by resolved URL: a second request for one joins it instead of
     * appending another `<link>`. An entry leaves when its request settles, so a failed sheet can be requested again,
     * and a loaded one is found in `document.styleSheets` from then on.
     * @member {Map<String,Promise<void>>} pendingStyleSheets
     * @protected
     */
    pendingStyleSheets = new Map();
    /**
     * Resolved URLs of the face files this window preloaded, so each is preloaded once.
     * @member {Set<String>} preloadedFaces
     * @protected
     */
    preloadedFaces = new Set();
    /**
     * Theme class → CSS folder list populated from `resources/theme-map.json`.
     * @member {Object<String,String[]>|null} themeMap=null
     * @protected
     */
    themeMap = null;
    /**
     * Theme classes without an entry in `themeMap` that have already been warned about once.
     * @member {Set<String>} unmappedThemes
     * @protected
     */
    unmappedThemes = new Set();

    static config = {
        /**
         * @member {String} className='Neo.main.addon.Stylesheet'
         * @protected
         */
        className: 'Neo.main.addon.Stylesheet',
        /**
         * Remote method access for other workers
         * @member {Object} remote={app: [//...]}
         * @protected
         * @reactive
         */
        remote: {
            app: [
                'addThemeFiles',
                'createStyleSheet',
                'deleteCssRules',
                'insertCssRules',
                'resolveThemeVariables',
                'setCssVariable',
                'setThemeMap',
                'swapStyleSheet'
            ]
        }
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let neoConfig  = Neo.config,
            env        = neoConfig.environment,
            startTheme = getStartTheme(neoConfig),
            faPath;

        if (!neoConfig.useSSR) {
            if (neoConfig.useFontAwesome) {
                if (env === 'development' || env === 'dist/esm') {
                    faPath = neoConfig.basePath + 'node_modules/@fortawesome/fontawesome-free/css/all.min.css'
                } else {
                    faPath = neoConfig.basePath.substring(6) + 'resources/fontawesome-free/css/all.min.css'
                }

                DomAccess.loadStylesheet(faPath)
            }

            if (startTheme) {
                document.body.classList.add(startTheme)
            }
        }
    }

    /**
     * @summary Loads `src`, `theme-base`, and each mapped theme folder's stylesheet for `data.className` once.
     *
     * Loads one file per class per resolved folder. The fan-out is intentional and bundling is not
     * an available alternative: any component tree, at any nesting depth, can be moved from the
     * main window into another one, so a second window's class set is not knowable ahead of time.
     * Pre-bundling would mean shipping every possible combination of those trees — which costs more
     * than it saves and still cannot cover a combination nobody anticipated.
     *
     * File granularity is what makes the delta work instead: a window fetches exactly the classes
     * it ends up rendering, and a single changed class is swapped in every open window without
     * rebuilding anything. The per-class request count is the price of that, deliberately paid.
     * @param {Object} data
     * @param {String} [data.appName]
     * @param {String} data.className
     * @param {String[]} data.folders
     * @param {String[]} [data.themes]
     */
    async addThemeFiles(data) {
        let file      = getThemeSheetPath(data.className),
            promises  = [],
            root      = this.getThemeAssetRoot(),
            available = new Set(data.folders),
            ordered   = ['src', 'theme-base', ...this.resolveThemeFolders(data.themes ?? Neo.config.themes)],
            seen      = new Set();

        for (const folder of ordered) {
            if (available.has(folder) && !seen.has(folder)) {
                seen.add(folder);
                promises.push(this.loadStyleSheet(`${root}css/${folder}/${file}`))
            }
        }

        await Promise.all(promises)
    }

    /**
     * Use either name for a neo theme (e.g. 'neo-theme-dark.css') or pass a href
     * @param {Object}  data
     * @param {String}  [data.name]
     * @param {String}  [data.id]
     * @param {String}  [data.href]
     * @param {Boolean} [data.removeOnError=false] Removes the `<link>` when its load fails: a browser can keep listing
     * the failed link's empty sheet, which would make its URL look loaded
     * @returns {Promise<void>}
     */
    async createStyleSheet({name, id, href, removeOnError=false}) {
        if (!name && !href) {
            throw new Error('createStyleSheet: you need to either pass a name or a href')
        }

        return new Promise((resolve, reject) => {
            let link = document.createElement('link'),
                env  = Neo.config.environment,
                path = env.startsWith('dist/') ? env : ('dist/' + env),
                url  = href ? href : Neo.config.basePath + path + '/' + name;

            Object.assign(link, {
                href: url,
                rel : 'stylesheet',
                type: 'text/css'
            });

            if (id) {
                link.id = id
            }

            link.addEventListener('error', function() {
                removeOnError && link.remove();
                reject(new Error(`Stylesheet failed to load: ${url}`))
            })
            link.addEventListener('load',  function() {resolve()})

            document.head.appendChild(link)
        })
    }

    /**
     * @param {Object} data
     * @param {Array} data.rules
     * @protected
     */
    deleteCssRules(data) {
        let styleEl    = document.getElementById(this.dynamicStyleSheetId),
            styleSheet = styleEl.sheet,
            {cssRules} = styleSheet,
            i          = 0,
            len        = data.rules.length,
            j, rulesLen;

        for (; i < len; i++) {
            j        = 0;
            rulesLen = cssRules.length;

            for (; j < rulesLen; j++) {
                if (cssRules[j].selectorText === data.rules[i]) {
                    styleSheet.deleteRule(j);
                    break
                }
            }
        }
    }

    /**
     * @summary The page-relative URL of the build's `dist/<mode>/` folder, which holds the theme sheets (`css/`) and
     * the faces they declare (`resources/fonts/`).
     * @returns {String}
     * @protected
     */
    getThemeAssetRoot() {
        let {config} = Neo,
            env      = config.environment;

        return config.basePath.substring(6) +
            (env.startsWith('dist/') ? '' : config.appPath.includes('docs') ? `../dist/${env}/` : `../../dist/${env}/`)
    }

    /**
     * @summary Whether a loaded stylesheet has `href`'s URL, resolved against the document as a `<link>` resolves it.
     *
     * `document.styleSheets` lists absolute URLs, while theme hrefs are relative (`../../dist/development/css/…`,
     * `../../css/…`), so `href` is resolved before the comparison. A sheet still in flight is not listed yet:
     * `loadStyleSheet()` joins those.
     * @param {String} href Relative or absolute
     * @returns {Boolean}
     */
    hasStyleSheet(href) {
        let url = new URL(href, document.baseURI).href;

        for (const sheet of document.styleSheets) {
            if (sheet.href === url || sheet.ownerNode?.getAttribute?.('data-neo-canonical-href') === url) {
                return true
            }

            if (sheet.href?.includes('_neo_reload=')) {
                let canonical = new URL(sheet.href, document.baseURI);
                canonical.searchParams.delete('_neo_reload');

                if (canonical.href === url) {
                    return true
                }
            }
        }

        return false
    }

    /**
     * @param {Object} data
     * @param {Array} data.rules
     * @protected
     */
    insertCssRules(data) {
        let styleEl = document.getElementById(this.dynamicStyleSheetId),
            i       = 0,
            len     = data.rules.length,
            styleSheet;

        if (!styleEl) {
            styleEl = document.createElement('style');

            styleEl.id = this.dynamicStyleSheetId;
            document.head.appendChild(styleEl)
        }

        styleSheet = styleEl.sheet;

        for (; i < len; i++) {
            styleSheet.insertRule(data.rules[i], styleSheet.cssRules.length)
        }
    }

    /**
     * @summary Loads a stylesheet once per resolved URL: a listed sheet resolves at once, a request in flight is joined,
     * and a failed one leaves nothing behind, so the next request appends a fresh `<link>`.
     * @param {String} href Relative or absolute
     * @returns {Promise<void>}
     * @protected
     */
    loadStyleSheet(href) {
        let me      = this,
            url     = new URL(href, document.baseURI).href,
            pending = me.pendingStyleSheets,
            request = pending.get(url);

        if (!request) {
            if (me.hasStyleSheet(url)) {
                return Promise.resolve()
            }

            request = me.createStyleSheet({href, removeOnError: true}).finally(() => pending.delete(url));
            pending.set(url, request)
        }

        return request
    }

    /**
     * @summary Preloads the faces a theme sets its text in (`sans` and `display` in {@link #fontMap}), each once, so
     * a first paint in that theme need not set fallback text first. `mono` loads on its first use, since a page may
     * set no code, and a preload nothing uses only costs bandwidth.
     * @param {String} theme Theme class
     * @protected
     */
    preloadFaces(theme) {
        let me    = this,
            faces = me.fontMap?.[theme] || {},
            root  = me.getThemeAssetRoot();

        new Set([...(faces.sans || []), ...(faces.display || [])]).forEach(file => {
            let href = new URL(root + file, document.baseURI).href;

            if (!me.preloadedFaces.has(href)) {
                me.preloadedFaces.add(href);

                // A font fetch is a CORS request, so a preload without crossOrigin would not be the one it uses
                document.head.appendChild(Object.assign(document.createElement('link'), {
                    as         : 'font',
                    crossOrigin: 'anonymous',
                    href,
                    rel        : 'preload',
                    type       : 'font/woff2'
                }))
            }
        })
    }

    /**
     * @param {Object} opts
     * @param {String[]} opts.included
     * @param {String[]} opts.excluded
     */
    removeStyleSheets(opts) {
        let i        = 0,
            len      = document.styleSheets.length,
            included = opts.included || [],
            excluded = opts.included || [],
            sheet, removeSheet;

        for (; i < len; i++) {
            sheet = document.styleSheets[i];

            removeSheet = true;

            if (sheet.href) {
                excluded.forEach(name => {
                    if (sheet.href.includes(name)) {
                        removeSheet = false
                    }
                });

                if (removeSheet) {
                    included.forEach(name => {
                        if (!sheet.href.includes(name)) {
                            removeSheet = false
                        }
                    });

                    if (removeSheet) {
                        sheet.ownerNode.parentNode.removeChild(sheet.ownerNode)
                    }
                }
            }
        }
    }

    /**
     * @summary Walks a CSSRuleList (including `@layer` and other grouping blocks) for a rule matching `selectorPattern` that declares `key`.
     * @param {CSSRuleList|Array} cssRules
     * @param {RegExp|null} selectorPattern
     * @param {String} key
     * @param {CSSStyleSheet|CSSGroupingRule} container
     * @returns {{container: (CSSStyleSheet|CSSGroupingRule), rule: CSSStyleRule}|null}
     * @protected
     */
    findCssVariableRule(cssRules, selectorPattern, key, container) {
        let sharedMatch = null;

        for (const rule of cssRules) {
            if (rule.style && (!selectorPattern || selectorPattern.test(rule.selectorText))) {
                if (rule.style.getPropertyValue(key) !== '') {
                    const themeClasses = rule.selectorText
                        ? [...new Set([...rule.selectorText.matchAll(/\.(neo-theme-[a-zA-Z0-9_-]+)/g)].map(m => m[1]).filter(isThemeClass))]
                        : [];

                    if (themeClasses.length <= 1) {
                        return {container, rule}
                    }

                    sharedMatch ??= {container, rule}
                }
            }

            if (rule.cssRules?.length) {
                const nested = this.findCssVariableRule(rule.cssRules, selectorPattern, key, rule);

                if (nested) {
                    if (nested.single !== false) {
                        return nested
                    }

                    sharedMatch ??= nested
                }
            }
        }

        return sharedMatch ? {...sharedMatch, single: false} : null
    }

    /**
     * @summary Resolves theme class names to unique CSS folder names through `themeMap`, logging once per unmapped class.
     * @param {String[]} [themes=Neo.config.themes]
     * @returns {String[]}
     * @protected
     */
    resolveThemeFolders(themes=Neo.config.themes) {
        const folders  = new Set(),
              themeMap = this.themeMap || {};

        for (const theme of themes || []) {
            if (!theme) continue;

            const mapped = themeMap[theme];

            if (Array.isArray(mapped) && mapped.length > 0) {
                mapped.forEach(folder => folders.add(folder))
            } else if (!this.unmappedThemes.has(theme)) {
                this.unmappedThemes.add(theme);
                console.warn(`Neo.main.addon.Stylesheet: theme class "${theme}" has no entry in resources/theme-map.json`)
            }
        }

        return [...folders]
    }

    /**
     * @summary Resolves CSS custom properties on a DOM node into canvas-ready values in one style pass.
     *
     * Color properties (`colors`) are evaluated through hidden child probes inside `node`, so the browser resolves
     * `var()`, `light-dark()` against `node`'s live `color-scheme`, `color-mix()`, and `@scope` rules into concrete
     * `<color>` strings usable inside an `OffscreenCanvas` worker. Non-color properties (`values`) are read directly
     * via `getPropertyValue()`. Unset or empty variables are omitted so callers retain their defaults.
     *
     * @param {Object}   data
     * @param {String[]} [data.colors=[]] Custom property names whose values resolve as CSS `<color>` strings
     * @param {String}   data.id          DOM element id whose computed theme scope owns the variables
     * @param {String[]} [data.values=[]] Custom property names returned as trimmed raw strings
     * @returns {{colors: Object<String,String>, values: Object<String,String>}}
     */
    resolveThemeVariables({colors=[], id, values=[]}) {
        let node   = DomAccess.getElement(id),
            result = {colors: {}, values: {}};

        if (!node) {
            return result
        }

        let computed = window.getComputedStyle(node),
            probes   = [];

        for (const name of values) {
            const raw = computed.getPropertyValue(name).trim();

            if (raw) {
                result.values[name] = raw
            }
        }

        if (colors.length > 0) {
            const holder = document.createElement('span');

            holder.style.display = 'none';

            for (const name of colors) {
                if (computed.getPropertyValue(name).trim()) {
                    const probe = document.createElement('span');

                    probe.style.color = `var(${name})`;
                    holder.appendChild(probe);
                    probes.push([name, probe])
                }
            }

            if (probes.length > 0) {
                node.appendChild(holder);

                for (const [name, probe] of probes) {
                    const resolved = window.getComputedStyle(probe).color;

                    if (resolved) {
                        result.colors[name] = resolved
                    }
                }

                holder.remove()
            }
        }

        return result
    }

    /**
     * @summary Updates a CSS custom property on the rule mapped to `data.theme`, walking into `@layer` blocks and skipping `<style>` sheets.
     * @param {Object} data
     * @param {String[]} [data.folders] Resolved folders for `data.theme`
     * @param {String} data.key
     * @param {String} [data.priority] optionally pass 'important'
     * @param {String} data.theme Theme class name (e.g. 'neo-theme-neo-dark')
     * @param {String} data.value
     * @returns {Boolean}
     */
    setCssVariable(data) {
        let {key, theme} = data,
            folders      = data.folders ?? (theme ? this.resolveThemeFolders([theme]) : []);

        if (!folders?.length) {
            return false
        }

        if (!key.startsWith('--')) {
            key = '--' + key
        }

        const escapedTheme    = theme ? theme.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null,
              selectorPattern = escapedTheme ? new RegExp(`\\.${escapedTheme}(?![a-zA-Z0-9_-])`) : null;

        for (const sheet of document.styleSheets) {
            if (!sheet.href || !folders.some(folder => sheet.href.includes(`/css/${folder}/`))) {
                continue
            }

            const match = this.findCssVariableRule(sheet.cssRules, selectorPattern, key, sheet);

            if (match) {
                if (match.single === false && theme) {
                    const exactSelector = `.${theme}`,
                          siblings      = match.container.cssRules;

                    let targetRule = null;

                    for (let i = siblings.length - 1; i >= 0; i--) {
                        const candidate = siblings[i];

                        if (candidate === match.rule) break;

                        if (candidate.style && candidate.selectorText?.trim() === exactSelector) {
                            targetRule = candidate;
                            break
                        }
                    }

                    if (!targetRule && typeof match.container.insertRule === 'function') {
                        const prioritySuffix = data.priority === 'important' ? ' !important' : '',
                              index          = match.container.insertRule(
                                  `${exactSelector} { ${key}: ${data.value}${prioritySuffix}; }`,
                                  siblings.length
                              );

                        targetRule = siblings[index];

                        if (targetRule) {
                            return true
                        }
                    }

                    if (targetRule) {
                        targetRule.style.setProperty(key, data.value, data.priority);
                        return true
                    }
                }

                match.rule.style.setProperty(key, data.value, data.priority);
                return true
            }
        }

        return false
    }

    /**
     * @summary Stores the `class → folders` and `class → faces` sections from `resources/theme-map.json` on this
     * window's Stylesheet addon, and preloads the faces of the theme the window paints first: `startTheme`, else the
     * first of `themes`, as `construct()` stamps it on the body.
     * @param {Object} data
     * @param {Object<String,Object<String,String[]>>} [data.fonts]
     * @param {Object<String,String[]>}                data.themes
     */
    setThemeMap({fonts, themes}) {
        let me    = this,
            theme = getStartTheme(Neo.config);

        me.fontMap  = fonts  || {};
        me.themeMap = themes || {};

        theme && me.preloadFaces(theme)
    }

    /**
     * @param {Object} data
     * @param {String} data.href
     * @param {String} data.id
     */
    swapStyleSheet(data) {
        document.getElementById(data.id).setAttribute('href', data.href)
    }
}

export default Neo.setupClass(Stylesheet);
