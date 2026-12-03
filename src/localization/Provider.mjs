import Base           from '../core/Base.mjs';
import Catalog        from './Catalog.mjs';
import EffectManager  from '../core/EffectManager.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

const validDirValues = new Set(['auto', 'ltr', 'rtl']);

/**
 * @typedef {Object} LocalizationResolution
 * @property {String|Object} value Resolved raw message template, plural map, or missing-key fallback.
 * @property {'override'|'app-exact'|'app-base'|'engine-exact'|'engine-base'|'default'|'missing'} source Resolution tier.
 * @property {String} locale Requested active BCP 47 locale tag.
 * @property {String} resolvedLocale Effective BCP 47 locale tag used for pluralization.
 * @property {String} key Requested message identifier.
 */

/**
 * @summary Concrete app- and subtree-scoped reactive locale owner with six-level fallback and `Set<Component>` registry.
 *
 * Implements the concrete reactive locale provider contract:
 * - Owns the active `locale`, optional explicit `dir`, and app-supplied plain-dictionary `catalogs` for a
 *   component subtree without ever mutating global `Neo.config.locale` or unowned `document.documentElement`.
 * - Supports multi-window companion sharing through hierarchical `parent` linking (`{parent: primary.getLocaleProvider()}`)
 *   while keeping sibling apps (even sharing one `appName` inside a SharedWorker) completely isolated.
 * - Maintains a per-provider `Set<Component>` of participating components with automatic `destroy()` cleanup
 *   and batched reactive notification via `EffectManager.pause()` / `EffectManager.resume()`.
 * - Resolves messages through the exact six-level chain:
 *   `explicit instance override > app exact > app base > Engine exact > Engine base > owning class default`.
 *
 * @class Neo.localization.Provider
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class Provider extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.localization.Provider'
         * @protected
         */
        className: 'Neo.localization.Provider',
        /**
         * @member {String} ntype='locale-provider'
         * @protected
         */
        ntype: 'locale-provider',
        /**
         * App-supplied plain-dictionary catalogs keyed by BCP 47 locale tag (e.g. `{en: {...}, de: {...}, 'de-AT': {...}}`).
         * @member {Object} catalogs_={[isDescriptor]:true,clone:'deep',merge:'deep',value:{}}
         * @reactive
         */
        catalogs_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {}
        },
        /**
         * Owning component when instantiated through `component.localeProvider`.
         * @member {Neo.component.Base|null} component=null
         * @protected
         */
        component: null,
        /**
         * Optional callback receiving structured localization diagnostics in both development and production.
         * @member {Function|null} diagnosticHandler=null
         */
        diagnosticHandler: null,
        /**
         * Optional text direction policy for the owning view (`null` = unset/inherit from host,
         * `'ltr'` / `'rtl'` = explicit preserved direction, `'auto'` = opt-in locale-derived direction).
         * @member {String|null} dir_=null
         * @reactive
         */
        dir_: null,
        /**
         * Active BCP 47 locale tag for this provider subtree. When `null`, inherits from `parent`,
         * or falls back to initial `Neo.config.locale` / `'en'` without mutating global config.
         * @member {String|null} locale_=null
         * @reactive
         */
        locale_: null,
        /**
         * Optional parent locale provider for explicit multi-window companion sharing or scoped overrides.
         * @member {Neo.localization.Provider|null} parent_=null
         * @reactive
         */
        parent_: null,
        /**
         * Window identifier mirrored from the owning component.
         * @member {String|Number|null} windowId=null
         */
        windowId: null
    }

    /**
     * Per-component teardown observer cleanups keyed by component instance.
     * @member {Map.<Neo.component.Abstract, Function>} #componentCleanups
     * @private
     */
    #componentCleanups = new Map()
    /**
     * Participating localized components owned by this provider.
     * @member {Set.<Neo.component.Abstract>} #components
     * @private
     */
    #components = new Set()
    /**
     * Normalized catalog map keyed by canonical BCP 47 locale tag.
     * @member {Map.<String, Object.<String, String|Object>>} #normalizedCatalogs
     * @private
     */
    #normalizedCatalogs = new Map()
    /**
     * Unsubscribe hooks attached to the current `parent` provider.
     * @member {Function[]} #parentCleanups=[]
     * @private
     */
    #parentCleanups = []
    /**
     * Last direction value applied by this provider onto `this.component`, used so unset/reset
     * never clobbers an explicit `dir` managed independently by the view.
     * @member {String|null} #providerAppliedDir=null
     * @private
     */
    #providerAppliedDir = null
    /**
     * Per-locale diagnostic deduplication set cleared whenever locale or catalogs change.
     * @member {Set.<String>} #warnedDiagnostics
     * @private
     */
    #warnedDiagnostics = new Set()

    /**
     * Merges additional messages into the app catalog for `locale` and notifies registered components.
     * @param {String}                         locale   BCP 47 locale tag
     * @param {Object.<String, String|Object>} messages Plain message dictionary to merge
     */
    addMessages(locale, messages) {
        let me         = this,
            normalized = Catalog.normalizeLocale(locale);

        if (!normalized || !Neo.isObject(messages)) {
            return
        }

        let current = me.#normalizedCatalogs.get(normalized) || {},
            merged  = {...current, ...messages};

        me.#normalizedCatalogs.set(normalized, merged);
        me._catalogs = {...(me._catalogs || {}), [normalized]: merged};

        me.notifyComponents({reason: 'catalogs'})
    }

    /**
     * Triggered after the catalogs config got changed.
     * @param {Object|null} value    New catalogs map
     * @param {Object|null} oldValue Previous catalogs map
     * @protected
     */
    afterSetCatalogs(value, oldValue) {
        let me = this;

        me.#normalizedCatalogs.clear();

        if (Neo.isObject(value)) {
            Object.entries(value).forEach(([locale, messages]) => {
                let normalized = Catalog.normalizeLocale(locale);

                if (normalized && Neo.isObject(messages)) {
                    let existing = me.#normalizedCatalogs.get(normalized) || {};
                    me.#normalizedCatalogs.set(normalized, {...existing, ...messages})
                }
            })
        }

        if (oldValue !== undefined) {
            me.notifyComponents({reason: 'catalogs'})
        }
    }

    /**
     * Triggered after the dir config got changed.
     * @param {String|null} value    New direction policy
     * @param {String|null} oldValue Previous direction policy
     * @protected
     */
    afterSetDir(value, oldValue) {
        if (oldValue !== undefined) {
            this.notifyComponents({reason: 'dir'})
        }
    }

    /**
     * Triggered after the locale config got changed.
     * @param {String|null} value    New active locale
     * @param {String|null} oldValue Previous active locale
     * @protected
     */
    afterSetLocale(value, oldValue) {
        if (oldValue !== undefined) {
            this.notifyComponents({
                oldLocale: oldValue,
                reason   : 'locale'
            })
        }
    }

    /**
     * Triggered after the parent config got changed. Subscribes to parent changes so companion
     * providers stay synchronized and detach cleanly on destroy.
     * @param {Neo.localization.Provider|null} value    New parent provider
     * @param {Neo.localization.Provider|null} oldValue Previous parent provider
     * @protected
     */
    afterSetParent(value, oldValue) {
        let me = this;

        me.detachParentListeners();

        if (value && !value.isDestroyed) {
            let onParentChange = data => {
                    if (!me.isDestroyed) {
                        me.notifyComponents({
                            oldLocale: data?.oldLocale,
                            reason   : data?.reason || 'parent'
                        })
                    }
                },
                stopDestroyWatch = me.observeConfig(value, 'isDestroying', isDestroying => {
                    if (isDestroying && !me.isDestroyed && me.parent === value) {
                        me.detachParentListeners()
                    }
                });

            value.on('change', onParentChange, me);

            me.#parentCleanups.push(
                () => value.un?.('change', onParentChange, me),
                stopDestroyWatch
            )
        }

        if (oldValue !== undefined) {
            me.notifyComponents({reason: 'parent'})
        }
    }

    /**
     * Validates the dir config (`null`, `'ltr'`, `'rtl'`, or `'auto'`).
     * @param {String|null} value    Incoming direction value
     * @param {String|null} oldValue Previous direction value
     * @returns {String|null|undefined}
     * @protected
     */
    beforeSetDir(value, oldValue) {
        if (value === null || value === undefined || value === '') {
            return null
        }

        if (typeof value === 'string') {
            let normalized = value.trim().toLowerCase();

            if (validDirValues.has(normalized)) {
                return normalized
            }
        }

        return undefined
    }

    /**
     * Normalizes incoming BCP 47 locale tags before committing `locale_`.
     * @param {String|null} value    Incoming locale tag
     * @param {String|null} oldValue Previous locale tag
     * @returns {String|null}
     * @protected
     */
    beforeSetLocale(value, oldValue) {
        if (value === null || value === undefined || value === '') {
            return null
        }

        return Catalog.normalizeLocale(value)
    }

    /**
     * Tears down all parent subscriptions and component registry entries.
     */
    destroy() {
        let me = this;

        me.detachParentListeners();

        me.#componentCleanups.forEach(cleanup => cleanup());
        me.#componentCleanups.clear();
        me.#components.clear();
        me.#normalizedCatalogs.clear();
        me.#warnedDiagnostics.clear();
        me.component = null;

        super.destroy()
    }

    /**
     * Detaches all event and destruction listeners registered on the parent provider.
     * @protected
     */
    detachParentListeners() {
        let me = this;

        me.#parentCleanups.forEach(cleanup => cleanup());
        me.#parentCleanups.length = 0
    }

    /**
     * Emits a structured diagnostic routed through this provider's deduplication set and optional handler.
     * @param {Object} diagnostic Structured diagnostic payload
     * @protected
     */
    emitDiagnostic(diagnostic) {
        let me      = this,
            handler = me.diagnosticHandler || me.parent?.diagnosticHandler;

        Catalog.warn(diagnostic, handler, me.#warnedDiagnostics)
    }

    /**
     * Resolves and formats `key` through the six-level fallback chain, `Intl.PluralRules`, and `{param}` interpolation.
     * @param {String}        key                     Message identifier
     * @param {Object}        [options={}]            Resolution and formatting options
     * @param {Number}        [options.count]         Explicit plural count
     * @param {String|Object} [options.default]       Inline fallback default
     * @param {String}        [options.fallback]      Safe fallback string when missing
     * @param {String|Object} [options.override]      Explicit instance override for this key
     * @param {Object|null}   [options.overrides]     Explicit instance override map
     * @param {String|null}   [options.owner=null]    Owning class or component context
     * @param {Object|null}   [options.ownerDefaults] Owning class default map
     * @param {Object|null}   [options.params=null]   Named interpolation parameters
     * @returns {String}
     */
    format(key, options={}) {
        let me         = this,
            resolution = me.resolveMessage(key, options),
            handler    = options.diagnosticHandler || me.diagnosticHandler || me.parent?.diagnosticHandler;

        if (resolution.source === 'missing') {
            return String(resolution.value)
        }

        return Catalog.formatValue(key, resolution.value, {
            count            : options.count,
            diagnosticHandler: handler,
            locale           : resolution.resolvedLocale,
            owner            : options.owner ?? null,
            params           : options.params ?? null,
            warnedSet        : me.#warnedDiagnostics
        })
    }

    /**
     * Returns the count of currently registered participating components.
     * @returns {Number}
     */
    getComponentCount() {
        return this.#components.size
    }

    /**
     * Returns a shallow array snapshot of currently registered participating components.
     * @returns {Neo.component.Abstract[]}
     */
    getComponents() {
        return [...this.#components]
    }

    /**
     * Returns the merged app catalog for an exact normalized locale walking `parent` providers up to the root.
     * @param {String|null} locale BCP 47 locale tag
     * @returns {Object.<String, String|Object>|null}
     */
    getEffectiveCatalog(locale) {
        let me         = this,
            normalized = Catalog.normalizeLocale(locale),
            parentCat, ownCat;

        if (!normalized) {
            return null
        }

        parentCat = me.parent && !me.parent.isDestroyed ? me.parent.getEffectiveCatalog(normalized) : null;
        ownCat    = me.#normalizedCatalogs.get(normalized) || null;

        if (parentCat && ownCat) {
            return {...parentCat, ...ownCat}
        }

        return ownCat || parentCat
    }

    /**
     * Resolves the effective direction policy for this provider (`'ltr'`, `'rtl'`, or `null` when unset/inheriting).
     * @returns {'ltr'|'rtl'|null}
     */
    getEffectiveDir() {
        let me  = this,
            dir = me.dir;

        if (dir === null && me.parent && !me.parent.isDestroyed) {
            return me.parent.getEffectiveDir()
        }

        if (dir === 'auto') {
            return Catalog.resolveLocaleDir(me.getLocale())
        }

        return dir
    }

    /**
     * Returns the effective normalized BCP 47 locale tag for this provider subtree.
     * Never mutates global `Neo.config.locale`.
     * @returns {String}
     */
    getLocale() {
        let me = this;

        if (me.locale) {
            return me.locale
        }

        if (me.parent && !me.parent.isDestroyed) {
            return me.parent.getLocale()
        }

        return Catalog.normalizeLocale(Neo.config.locale) || 'en'
    }

    /**
     * Returns this provider's own normalized app catalog for `locale` without walking `parent`.
     * @param {String} locale Normalized BCP 47 locale tag
     * @returns {Object.<String, String|Object>|null}
     * @protected
     */
    getOwnCatalog(locale) {
        return this.#normalizedCatalogs.get(locale) || null
    }

    /**
     * Looks up `key` in the app catalog hierarchy (`this` → `parent` chain) for one exact normalized locale tag.
     * @param {String} locale Normalized BCP 47 locale tag
     * @param {String} key    Message identifier
     * @returns {{found: Boolean, value: *}}
     * @protected
     */
    lookupAppCatalogKey(locale, key) {
        let cursor = this,
            seen   = new Set(),
            cat;

        while (cursor && !cursor.isDestroyed && !seen.has(cursor)) {
            seen.add(cursor);
            cat = cursor.getOwnCatalog(locale);

            if (cat && Object.hasOwn(cat, key) && cat[key] !== undefined) {
                return {found: true, value: cat[key]}
            }

            cursor = cursor.parent
        }

        return {found: false, value: undefined}
    }

    /**
     * Batches owning-view `lang`/`dir` synchronization, registered component re-resolution, and observable events
     * inside `EffectManager.pause()` / `EffectManager.resume()`.
     * @param {Object} [changeInfo={}] Metadata describing the triggering change
     * @param {String} [changeInfo.oldLocale] Prior locale tag when triggered by a locale change
     * @param {String} [changeInfo.reason='locale'] Trigger source (`'locale'`, `'catalogs'`, `'dir'`, `'parent'`)
     * @protected
     */
    notifyComponents(changeInfo={}) {
        let me         = this,
            locale     = me.getLocale(),
            dir        = me.getEffectiveDir(),
            reason     = changeInfo.reason || 'locale',
            components = [...me.#components],
            payload    = {
                dir,
                locale,
                oldLocale: changeInfo.oldLocale,
                provider : me,
                reason
            },
            i           = 0,
            len         = components.length,
            component;

        me.#warnedDiagnostics.clear();

        EffectManager.pause();

        try {
            me.syncComponentLocaleAttributes();

            for (; i < len; i++) {
                component = components[i];

                if (!component || component.isDestroyed) {
                    me.unregisterComponent(component);
                    continue
                }

                if (component.windowId && Neo.currentWorker?.isWindowDeparted?.(component.windowId)) {
                    continue
                }

                component.onLocaleChange?.(payload)
            }

            me.fire('change', payload);

            if (reason === 'locale' || reason === 'parent') {
                me.fire('localeChange', payload)
            }
        } finally {
            EffectManager.resume()
        }
    }

    /**
     * Synchronizes initial `lang`/`dir` attributes on the owning component after construction completes.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.syncComponentLocaleAttributes()
    }

    /**
     * Registers a participating component in this provider's `Set<Component>` and attaches automatic
     * cleanup on component destruction.
     * @param {Neo.component.Abstract} component Participating component instance
     */
    registerComponent(component) {
        let me = this;

        if (!component || component.isDestroyed || me.isDestroyed || me.#components.has(component)) {
            return
        }

        me.#components.add(component);

        let cleanup = component.observeConfig?.(component, 'isDestroying', isDestroying => {
            if (isDestroying) {
                me.unregisterComponent(component)
            }
        });

        cleanup && me.#componentCleanups.set(component, cleanup)
    }

    /**
     * Resolves `key` through the deterministic six-level fallback chain:
     * 1. Explicit component/instance override
     * 2. App catalog — exact normalized BCP 47 tag
     * 3. App catalog — base language subtag
     * 4. Engine catalog — exact normalized BCP 47 tag
     * 5. Engine catalog — base language subtag
     * 6. Owning class English default
     *
     * Never throws on a missing key; emits a structured development warning and returns a safe fallback.
     * @param {String}        key                     Message identifier
     * @param {Object}        [options={}]            Resolution options
     * @param {String|Object} [options.default]       Inline owning-class default
     * @param {function(Object):void} [options.diagnosticHandler] Optional diagnostic callback
     * @param {String}        [options.fallback]      Safe string returned when missing
     * @param {String|Object} [options.override]      Explicit per-call override
     * @param {Object|null}   [options.overrides]     Explicit component override map
     * @param {String|null}   [options.owner=null]    Owning class or component context
     * @param {Object|null}   [options.ownerDefaults] Owning class default map
     * @returns {LocalizationResolution}
     */
    resolveMessage(key, options={}) {
        let me          = this,
            exactLocale = me.getLocale(),
            baseLocale  = Catalog.getBaseLocale(exactLocale),
            handler     = options.diagnosticHandler || me.diagnosticHandler || me.parent?.diagnosticHandler,
            appExact, appBase, engineExact, engineBase, def;

        // Level 1: explicit instance override
        if (options.override !== undefined) {
            return {key, locale: exactLocale, resolvedLocale: exactLocale, source: 'override', value: options.override}
        }

        if (options.overrides && Object.hasOwn(options.overrides, key) && options.overrides[key] !== undefined) {
            return {key, locale: exactLocale, resolvedLocale: exactLocale, source: 'override', value: options.overrides[key]}
        }

        // Level 2: app catalog — exact BCP 47 tag
        appExact = me.lookupAppCatalogKey(exactLocale, key);

        if (appExact.found) {
            return {key, locale: exactLocale, resolvedLocale: exactLocale, source: 'app-exact', value: appExact.value}
        }

        // Level 3: app catalog — base language subtag
        if (baseLocale) {
            appBase = me.lookupAppCatalogKey(baseLocale, key);

            if (appBase.found) {
                return {key, locale: exactLocale, resolvedLocale: baseLocale, source: 'app-base', value: appBase.value}
            }
        }

        // Level 4: Engine catalog — exact BCP 47 tag
        engineExact = Catalog.getEngineCatalog(exactLocale);

        if (engineExact && Object.hasOwn(engineExact, key) && engineExact[key] !== undefined) {
            return {key, locale: exactLocale, resolvedLocale: exactLocale, source: 'engine-exact', value: engineExact[key]}
        }

        // Level 5: Engine catalog — base language subtag
        if (baseLocale) {
            engineBase = Catalog.getEngineCatalog(baseLocale);

            if (engineBase && Object.hasOwn(engineBase, key) && engineBase[key] !== undefined) {
                return {key, locale: exactLocale, resolvedLocale: baseLocale, source: 'engine-base', value: engineBase[key]}
            }
        }

        // Level 6: owning class English default
        if (options.default !== undefined) {
            return {key, locale: exactLocale, resolvedLocale: 'en', source: 'default', value: options.default}
        }

        if (options.ownerDefaults && Object.hasOwn(options.ownerDefaults, key) && options.ownerDefaults[key] !== undefined) {
            return {key, locale: exactLocale, resolvedLocale: 'en', source: 'default', value: options.ownerDefaults[key]}
        }

        def = Catalog.getDefinition(key);

        if (def) {
            return {key, locale: exactLocale, resolvedLocale: 'en', source: 'default', value: def.default}
        }

        Catalog.warn({
            code   : 'I18N_MISSING_KEY',
            key,
            locale : exactLocale,
            message: `Missing localization key "${key}" for locale "${exactLocale}".`,
            owner  : options.owner ?? null
        }, handler, me.#warnedDiagnostics);

        return {
            key,
            locale        : exactLocale,
            resolvedLocale: exactLocale,
            source        : 'missing',
            value         : options.fallback ?? String(key)
        }
    }

    /**
     * Replaces the app catalog dictionary for `locale` and notifies registered components.
     * @param {String}                         locale   BCP 47 locale tag
     * @param {Object.<String, String|Object>} messages Plain message dictionary
     */
    setCatalog(locale, messages) {
        let me         = this,
            normalized = Catalog.normalizeLocale(locale);

        if (!normalized || !Neo.isObject(messages)) {
            return
        }

        let copy = {...messages};

        me.#normalizedCatalogs.set(normalized, copy);
        me._catalogs = {...(me._catalogs || {}), [normalized]: copy};

        me.notifyComponents({reason: 'catalogs'})
    }

    /**
     * Reflects active `lang` on the owning component root and applies `dir` only when explicitly
     * configured on the provider and not owned independently by the view. Never touches `document.documentElement`.
     * @protected
     */
    syncComponentLocaleAttributes() {
        let me          = this,
            {component} = me;

        if (!component || component.isDestroyed) {
            return
        }

        let locale       = me.getLocale(),
            effectiveDir = me.getEffectiveDir(),
            updates      = {};

        if (component.lang !== locale) {
            updates.lang = locale
        }

        if (effectiveDir) {
            let currentDir     = component.dir ?? component.vdom?.dir ?? null,
                hasExternalDir = Boolean(currentDir) && currentDir !== me.#providerAppliedDir;

            if (!hasExternalDir && currentDir !== effectiveDir) {
                me.#providerAppliedDir = effectiveDir;
                updates.dir            = effectiveDir
            }
        } else if (me.#providerAppliedDir !== null) {
            if (component.dir === me.#providerAppliedDir) {
                updates.dir = null
            }

            me.#providerAppliedDir = null
        }

        if (Object.keys(updates).length > 0) {
            if (component.isConstructed) {
                component.set(updates)
            } else {
                component.setSilent(updates)
            }
        }
    }

    /**
     * Convenience shorthand for translating `key` with optional parameters and resolution options.
     * @param {String} key               Message identifier
     * @param {Object} [paramsOrOptions] Named `{param}` values (or options object when `options` is omitted and keys match option fields)
     * @param {Object} [options]         Explicit resolution options (`count`, `default`, `overrides`, `owner`, `ownerDefaults`)
     * @returns {String}
     */
    t(key, paramsOrOptions, options) {
        if (options !== undefined) {
            return this.format(key, {...options, params: paramsOrOptions})
        }

        if (Neo.isObject(paramsOrOptions) && (
            Object.hasOwn(paramsOrOptions, 'params') ||
            Object.hasOwn(paramsOrOptions, 'default') ||
            Object.hasOwn(paramsOrOptions, 'override') ||
            Object.hasOwn(paramsOrOptions, 'overrides') ||
            Object.hasOwn(paramsOrOptions, 'ownerDefaults') ||
            Object.hasOwn(paramsOrOptions, 'fallback')
        )) {
            return this.format(key, paramsOrOptions)
        }

        return this.format(key, {params: paramsOrOptions ?? null})
    }

    /**
     * Serializes the provider into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            component     : me.component?.id ?? null,
            componentCount: me.#components.size,
            dir           : me.getEffectiveDir(),
            locale        : me.getLocale(),
            parent        : me.parent?.id ?? null,
            windowId      : me.windowId
        }
    }

    /**
     * Removes a component from this provider's `Set<Component>` and runs its cleanup hook.
     * @param {Neo.component.Abstract} component Component instance to unregister
     */
    unregisterComponent(component) {
        let me = this;

        if (!component) {
            return
        }

        me.#components.delete(component);

        let cleanup = me.#componentCleanups.get(component);

        if (cleanup) {
            me.#componentCleanups.delete(component);
            cleanup()
        }
    }
}

export default Neo.setupClass(Provider);
