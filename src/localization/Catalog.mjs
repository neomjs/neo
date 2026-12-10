import Base from '../core/Base.mjs';

const
    placeholderRE    = /\{([^{}]+)\}/g,
    rtlLanguages     = new Set(['ar', 'dv', 'fa', 'he', 'iw', 'ku', 'ps', 'sd', 'ug', 'ur', 'yi']),
    validParamNameRE = /^[A-Za-z_$][\w$-]*$/,
    validPluralKeys  = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);

/**
 * @typedef {Object} LocalizationMessageDefinition
 * @property {String} id Stable namespaced message key (e.g. `'neo.grid.searchToolbar.query.placeholder'`).
 * @property {String|Object.<String, String>} default Canonical English template string or plural map.
 * @property {String} context Translator usage note disambiguating domain meaning.
 * @property {String[]} params Named `{param}` placeholders declared or detected in the default template.
 * @property {String|null} owner Owning class name for the message declaration.
 */

/**
 * @summary Singleton localization catalog registry, BCP 47 normalizer, `Intl.PluralRules` selector, and formatter.
 *
 * Implements the shared stateless formatting and Engine catalog storage layer:
 * - Stores control-owned English default declarations with translator context and named `{param}` metadata
 *   for runtime level-6 fallback and searchable manifest export.
 * - Stores bundled Engine translation catalogs keyed by normalized BCP 47 locale tags.
 * - Evaluates target-locale `Intl.PluralRules` with mandatory `other` fallback and validates catalog plural maps.
 * - Interpolates named `{param}` placeholders and emits structured development diagnostics without throwing.
 *
 * @class Neo.localization.Catalog
 * @extends Neo.core.Base
 * @singleton
 */
class Catalog extends Base {
    static config = {
        /**
         * @member {String} className='Neo.localization.Catalog'
         * @protected
         */
        className: 'Neo.localization.Catalog',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Registered control/owner default definitions keyed by stable message id.
     * @member {Map.<String, LocalizationMessageDefinition>} #definitions
     * @private
     */
    #definitions = new Map()
    /**
     * Bundled Engine catalogs keyed by normalized BCP 47 locale tag.
     * @member {Map.<String, Object.<String, String|Object>>} #engineCatalogs
     * @private
     */
    #engineCatalogs = new Map()
    /**
     * Cached `Intl.PluralRules` instances keyed by normalized BCP 47 locale tag.
     * @member {Map.<String, Intl.PluralRules>} #pluralRulesCache
     * @private
     */
    #pluralRulesCache = new Map()

    /**
     * Removes all registered Engine translation catalogs. Primarily useful for isolated test teardown.
     */
    clearEngineCatalogs() {
        this.#engineCatalogs.clear()
    }

    /**
     * Unwraps a message declaration object (`{default, context, params}`) into its raw string or plural map value.
     * @param {*} entry Raw catalog entry or message definition object
     * @returns {String|Object|undefined}
     * @protected
     */
    extractEntryValue(entry) {
        if (Neo.isObject(entry) && Object.hasOwn(entry, 'default')) {
            return entry.default
        }

        return entry
    }

    /**
     * Extracts unique valid named `{param}` placeholder identifiers from a string or plural map.
     * @param {String|Object} template String template or plural map
     * @returns {String[]}
     * @protected
     */
    extractParamNames(template) {
        let names   = new Set(),
            samples = typeof template === 'string'
                ? [template]
                : Neo.isObject(template) ? Object.values(template) : [],
            i       = 0,
            len     = samples.length,
            match, sample;

        for (; i < len; i++) {
            sample = samples[i];

            if (typeof sample !== 'string') {
                continue
            }

            placeholderRE.lastIndex = 0;

            while ((match = placeholderRE.exec(sample)) !== null) {
                validParamNameRE.test(match[1]) && names.add(match[1])
            }
        }

        return [...names]
    }

    /**
     * Formats a key without a provider instance using explicit override, registered Engine catalog, or owner default.
     * @param {String}                key                       Message identifier
     * @param {Object}                [options={}]              Resolution and formatting options
     * @param {Number}                [options.count]           Optional explicit plural count
     * @param {String|Object}         [options.default]         Inline fallback default template or plural map
     * @param {function(Object):void} [options.diagnosticHandler] Optional diagnostic callback
     * @param {String}                [options.fallback]        Safe fallback string when key is missing
     * @param {String}                [options.locale]          Active BCP 47 locale tag
     * @param {String|Object}         [options.override]        Explicit instance override for this key
     * @param {Object|null}           [options.overrides]       Explicit instance override map
     * @param {String|null}           [options.owner=null]      Owning class or component context
     * @param {Object|null}           [options.ownerDefaults]   Owner class default map
     * @param {Object|null}           [options.params=null]     Named interpolation parameters
     * @returns {String}
     */
    format(key, options={}) {
        let me             = this,
            exactLocale    = me.normalizeLocale(options.locale) || me.normalizeLocale(Neo.config.locale) || 'en',
            baseLocale     = me.getBaseLocale(exactLocale),
            resolvedLocale = exactLocale,
            value;

        if (options.override !== undefined) {
            value = options.override
        } else if (options.overrides && Object.hasOwn(options.overrides, key) && options.overrides[key] !== undefined) {
            value = options.overrides[key]
        } else {
            let engineExact = me.getEngineCatalog(exactLocale),
                engineBase  = baseLocale ? me.getEngineCatalog(baseLocale) : null;

            if (engineExact && Object.hasOwn(engineExact, key) && engineExact[key] !== undefined) {
                value = engineExact[key]
            } else if (engineBase && Object.hasOwn(engineBase, key) && engineBase[key] !== undefined) {
                value          = engineBase[key];
                resolvedLocale = baseLocale
            } else if (options.default !== undefined) {
                value          = options.default;
                resolvedLocale = 'en'
            } else if (options.ownerDefaults && Object.hasOwn(options.ownerDefaults, key) && options.ownerDefaults[key] !== undefined) {
                value          = options.ownerDefaults[key];
                resolvedLocale = 'en'
            } else {
                let def = me.getDefinition(key);

                if (def) {
                    value          = def.default;
                    resolvedLocale = 'en'
                }
            }
        }

        if (value === undefined) {
            me.warn({
                code   : 'I18N_MISSING_KEY',
                key,
                locale : exactLocale,
                message: `Missing localization key "${key}" for locale "${exactLocale}".`,
                owner  : options.owner ?? null
            }, {diagnosticHandler: options.diagnosticHandler});

            return options.fallback ?? String(key)
        }

        return me.formatValue({
            ...options,
            key,
            locale  : resolvedLocale,
            rawValue: value
        })
    }

    /**
     * Formats a resolved message value (string template or plural map) using target-locale `Intl.PluralRules`
     * and named `{param}` interpolation, never throwing on invalid counts or missing placeholders.
     * @param {Object}                [data={}]                Formatting options
     * @param {Number}                [data.count]             Explicit numeric count for plural selection
     * @param {function(Object):void} [data.diagnosticHandler] Optional diagnostic callback
     * @param {String}                data.key                 Message identifier for diagnostics
     * @param {String}                [data.locale='en']       Target BCP 47 locale for `Intl.PluralRules`
     * @param {String|null}           [data.owner=null]        Owning class or component context
     * @param {Object|null}           [data.params=null]       Named interpolation parameters
     * @param {String|Object}         data.rawValue            Resolved string template or plural map
     * @param {Set.<String>|null}     [data.warnedSet=null]    Optional per-provider warning deduplication set
     * @returns {String}
     */
    formatValue(data={}) {
        let {count, diagnosticHandler, key, locale='en', owner=null, params=null, rawValue, warnedSet=null} = data;

        let me       = this,
            value    = me.extractEntryValue(rawValue),
            norm     = me.normalizeLocale(locale) || 'en',
            template = value;

        if (Neo.isObject(value)) {
            template = me.selectPluralForm({
                count,
                diagnosticHandler,
                key,
                locale   : norm,
                owner    : owner ?? null,
                params   : params ?? null,
                pluralMap: value,
                warnedSet: warnedSet ?? null
            })
        }

        if (typeof template !== 'string') {
            return template == null ? String(key) : String(template)
        }

        return me.interpolate({
            diagnosticHandler,
            key,
            locale   : norm,
            owner    : owner ?? null,
            params   : params ?? null,
            template,
            warnedSet: warnedSet ?? null
        })
    }

    /**
     * Extracts the base language subtag from a BCP 47 locale tag, or `null` if the tag is already a base language.
     * @param {String|null} locale BCP 47 locale tag (e.g. `'de-AT'`)
     * @returns {String|null}
     */
    getBaseLocale(locale) {
        let normalized = this.normalizeLocale(locale),
            dashIndex;

        if (!normalized) {
            return null
        }

        dashIndex = normalized.indexOf('-');

        return dashIndex > 0 ? normalized.slice(0, dashIndex).toLowerCase() : null
    }

    /**
     * Returns the registered default message definition for `key`, or `null` if unregistered.
     * @param {String} key Message identifier
     * @returns {LocalizationMessageDefinition|null}
     */
    getDefinition(key) {
        return this.#definitions.get(key) || null
    }

    /**
     * Returns the registered Engine catalog dictionary for a normalized locale, or `null`.
     * @param {String|null} locale BCP 47 locale tag
     * @returns {Object.<String, String|Object>|null}
     */
    getEngineCatalog(locale) {
        let normalized = this.normalizeLocale(locale);

        return normalized ? (this.#engineCatalogs.get(normalized) || null) : null
    }

    /**
     * Returns a sorted, cloned array of all registered default message definitions for manifest discovery.
     * @returns {LocalizationMessageDefinition[]}
     */
    getManifest() {
        return [...this.#definitions.values()]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map(entry => ({
                ...entry,
                default: Neo.isObject(entry.default) ? {...entry.default} : entry.default,
                params : [...entry.params]
            }))
    }

    /**
     * Returns the CLDR plural categories supported by `Intl.PluralRules` for `locale`.
     * @param {String|null} locale BCP 47 locale tag
     * @returns {String[]}
     */
    getPluralCategories(locale) {
        let rules = this.getPluralRules(locale);

        return [...rules.resolvedOptions().pluralCategories]
    }

    /**
     * Returns a cached `Intl.PluralRules` instance for `locale`, falling back to `'en'` when invalid.
     * @param {String|null} locale BCP 47 locale tag
     * @returns {Intl.PluralRules}
     * @protected
     */
    getPluralRules(locale) {
        let me         = this,
            normalized = me.normalizeLocale(locale) || 'en',
            rules      = me.#pluralRulesCache.get(normalized);

        if (!rules) {
            try {
                rules = new Intl.PluralRules(normalized)
            } catch {
                rules = new Intl.PluralRules('en')
            }

            me.#pluralRulesCache.set(normalized, rules)
        }

        return rules
    }

    /**
     * Interpolates named `{param}` placeholders into `template`. Unbound or positional tokens emit
     * structured development diagnostics and remain intact rather than throwing.
     * @param {Object}                [data={}]                Interpolation options
     * @param {function(Object):void} [data.diagnosticHandler] Optional diagnostic callback
     * @param {String}                [data.key]               Message key for diagnostics
     * @param {String}                [data.locale='en']       Active locale for diagnostics
     * @param {String|null}           [data.owner=null]        Owning class or component context
     * @param {Object|null}           [data.params=null]       Named placeholder values
     * @param {String}                data.template            Template string containing `{param}` placeholders
     * @param {Set.<String>|null}     [data.warnedSet=null]    Optional warning deduplication set
     * @returns {String}
     */
    interpolate(data={}) {
        let {diagnosticHandler, key, locale='en', owner=null, params=null, template, warnedSet=null} = data;

        if (!template || !template.includes('{')) {
            return template
        }

        let me = this;

        return template.replace(placeholderRE, (fullMatch, rawName) => {
            if (!validParamNameRE.test(rawName)) {
                me.warn({
                    code   : 'I18N_POSITIONAL_PARAM',
                    key    : key ?? null,
                    locale : locale ?? 'en',
                    message: `Invalid or positional placeholder "${fullMatch}" in key "${key ?? ''}"; use named {param} tokens.`,
                    owner  : owner ?? null,
                    param  : rawName
                }, {diagnosticHandler, warnedSet});

                return fullMatch
            }

            if (params && Object.hasOwn(params, rawName) && params[rawName] !== undefined && params[rawName] !== null) {
                return String(params[rawName])
            }

            me.warn({
                code   : 'I18N_MISSING_PARAM',
                key    : key ?? null,
                locale : locale ?? 'en',
                message: `Missing placeholder parameter "${rawName}" for key "${key ?? ''}" in locale "${locale ?? 'en'}".`,
                owner  : owner ?? null,
                param  : rawName
            }, {diagnosticHandler, warnedSet});

            return fullMatch
        })
    }

    /**
     * Canonicalizes a BCP 47 locale string (accepting underscore separators). Returns `null` for `'default'`,
     * empty values, or malformed tags without throwing.
     * @param {String|null} locale Raw locale tag
     * @returns {String|null}
     */
    normalizeLocale(locale) {
        if (typeof locale !== 'string') {
            return null
        }

        let trimmed = locale.trim();

        if (!trimmed || trimmed.toLowerCase() === 'default') {
            return null
        }

        try {
            return Intl.getCanonicalLocales(trimmed.replace(/_/g, '-'))[0] || null
        } catch {
            return null
        }
    }

    /**
     * Registers canonical English default message declarations and translator context metadata.
     * @param {Object.<String, String|Object>} entries Map of message ids to templates, plural maps, or `{default, context, params}` objects
     * @param {String|null}                    [owner=null] Owning class name
     */
    registerDefaults(entries, owner=null) {
        if (!Neo.isObject(entries)) {
            return
        }

        let me = this;

        Object.entries(entries).forEach(([id, entry]) => {
            let isMeta   = Neo.isObject(entry) && Object.hasOwn(entry, 'default'),
                defValue = isMeta ? entry.default : entry,
                context  = isMeta && typeof entry.context === 'string' ? entry.context : '',
                params   = isMeta && Array.isArray(entry.params) ? [...entry.params] : me.extractParamNames(defValue),
                recOwner = isMeta && entry.owner ? entry.owner : owner;

            me.#definitions.set(id, {
                context,
                default: Neo.isObject(defValue) ? {...defValue} : defValue,
                id,
                owner  : recOwner ?? null,
                params
            })
        })
    }

    /**
     * Registers or merges a bundled Engine translation dictionary for a BCP 47 locale tag.
     * @param {String}                         locale   BCP 47 locale tag (e.g. `'de'`, `'de-AT'`)
     * @param {Object.<String, String|Object>} messages Plain message dictionary
     */
    registerEngineCatalog(locale, messages) {
        let me         = this,
            normalized = me.normalizeLocale(locale),
            existing;

        if (!normalized || !Neo.isObject(messages)) {
            return
        }

        existing = me.#engineCatalogs.get(normalized) || {};
        me.#engineCatalogs.set(normalized, {...existing, ...messages})
    }

    /**
     * Resolves the natural writing direction (`'ltr'` or `'rtl'`) for a BCP 47 locale tag.
     * Used only when a provider explicitly opts into `dir: 'auto'`.
     * @param {String|null} locale BCP 47 locale tag
     * @returns {'ltr'|'rtl'}
     */
    resolveLocaleDir(locale) {
        let me         = this,
            normalized = me.normalizeLocale(locale) || 'en',
            base       = me.getBaseLocale(normalized) || normalized.toLowerCase();

        try {
            let intlLocale = new Intl.Locale(normalized),
                textInfo   = typeof intlLocale.getTextInfo === 'function' ? intlLocale.getTextInfo() : intlLocale.textInfo;

            if (textInfo?.direction === 'rtl' || textInfo?.direction === 'ltr') {
                return textInfo.direction
            }
        } catch {
            // Fall back to base-language RTL set below.
        }

        return rtlLanguages.has(base) ? 'rtl' : 'ltr'
    }

    /**
     * Selects a template from a CLDR plural map using `Intl.PluralRules(locale).select(count)` with
     * mandatory `other` fallback and structured development warnings on invalid counts or missing `other`.
     * @param {Object}                  [data={}]                Plural-selection options
     * @param {Number|undefined}        [data.count]             Explicit count (falls back to `data.params.count`)
     * @param {function(Object):void}   [data.diagnosticHandler] Optional diagnostic callback
     * @param {String}                  [data.key]               Message key for diagnostics
     * @param {String}                  data.locale              Target BCP 47 locale tag
     * @param {String|null}             [data.owner=null]        Owning class or component context
     * @param {Object|null}             [data.params=null]       Parameter map providing fallback `count`
     * @param {Object.<String, String>} data.pluralMap           Map of CLDR plural categories to templates
     * @param {Set.<String>|null}       [data.warnedSet=null]    Optional warning deduplication set
     * @returns {String}
     * @protected
     */
    selectPluralForm(data={}) {
        let {count, diagnosticHandler, key, locale, owner=null, params=null, pluralMap, warnedSet=null} = data;

        let me           = this,
            numericCount = count !== undefined ? count : params?.count,
            hasOther     = Object.hasOwn(pluralMap, 'other'),
            fallbackForm = hasOther ? pluralMap.other : (Object.values(pluralMap).find(v => typeof v === 'string') ?? ''),
            category;

        if (!hasOther) {
            me.warn({
                code   : 'I18N_PLURAL_MISSING_OTHER',
                key    : key ?? null,
                locale,
                message: `Plural map for key "${key ?? ''}" in locale "${locale}" is missing required "other" fallback.`,
                owner  : owner ?? null
            }, {diagnosticHandler, warnedSet})
        }

        if (typeof numericCount !== 'number' || !Number.isFinite(numericCount)) {
            me.warn({
                code   : 'I18N_PLURAL_INVALID_COUNT',
                count  : numericCount,
                key    : key ?? null,
                locale,
                message: `Plural key "${key ?? ''}" in locale "${locale}" requires a finite numeric count.`,
                owner  : owner ?? null
            }, {diagnosticHandler, warnedSet});

            return fallbackForm
        }

        category = me.getPluralRules(locale).select(numericCount);

        return Object.hasOwn(pluralMap, category) ? pluralMap[category] : fallbackForm
    }

    /**
     * Removes previously registered default definitions by key.
     * @param {String[]} keys Message identifiers to remove
     */
    unregisterDefaults(keys) {
        if (!Array.isArray(keys)) {
            return
        }

        let me = this;

        keys.forEach(key => me.#definitions.delete(key))
    }

    /**
     * Validates a locale's plain message dictionary against the target locale's `Intl.PluralRules`
     * `pluralCategories` and checks that every plural map supplies the mandatory `other` fallback.
     * @param {String}                         locale   Target BCP 47 locale tag
     * @param {Object.<String, String|Object>} messages Message dictionary to validate
     * @returns {{valid: Boolean, locale: String, expectedCategories: String[], issues: Object[]}}
     */
    validateCatalog(locale, messages) {
        let me                 = this,
            resolvedLocale     = me.normalizeLocale(locale) || 'en',
            expectedCategories = me.getPluralCategories(resolvedLocale),
            expectedSet        = new Set(expectedCategories),
            issues             = [];

        if (Neo.isObject(messages)) {
            Object.entries(messages).forEach(([key, rawEntry]) => {
                let value = me.extractEntryValue(rawEntry);

                if (!Neo.isObject(value)) {
                    return
                }

                let keys              = Object.keys(value),
                    invalidCategories = keys.filter(cat => !validPluralKeys.has(cat) || !expectedSet.has(cat));

                if (!Object.hasOwn(value, 'other')) {
                    issues.push({
                        code   : 'I18N_PLURAL_MISSING_OTHER',
                        expectedCategories,
                        key,
                        locale : resolvedLocale,
                        message: `Plural map "${key}" for "${resolvedLocale}" is missing mandatory "other" fallback.`
                    })
                }

                if (invalidCategories.length > 0) {
                    issues.push({
                        code   : 'I18N_PLURAL_INVALID_CATEGORY',
                        expectedCategories,
                        invalidCategories,
                        key,
                        locale : resolvedLocale,
                        message: `Plural map "${key}" for "${resolvedLocale}" contains unsupported categories: ${invalidCategories.join(', ')}.`
                    })
                }
            })
        }

        return {
            expectedCategories,
            issues,
            locale: resolvedLocale,
            valid : issues.length === 0
        }
    }

    /**
     * Emits a structured localization diagnostic. Console warnings fire only in development
     * (`Neo.config.environment === 'development'`), while an explicit `diagnosticHandler` runs in any environment.
     * @param {Object}                diagnostic                  Structured diagnostic payload
     * @param {Object}                [options={}]                Diagnostic routing options
     * @param {function(Object):void} [options.diagnosticHandler] Optional opt-in callback
     * @param {Set.<String>|null}     [options.warnedSet=null]    Optional per-provider deduplication set
     * @protected
     */
    warn(diagnostic, options={}) {
        let {diagnosticHandler, warnedSet=null} = options;

        let dedupeKey = `${diagnostic.code || ''}|${diagnostic.locale || ''}|${diagnostic.key || ''}|${diagnostic.param || ''}|${diagnostic.nodeId || ''}`;

        if (warnedSet) {
            if (warnedSet.has(dedupeKey)) {
                return
            }

            warnedSet.add(dedupeKey)
        }

        diagnosticHandler?.(diagnostic);

        if (Neo.config.environment === 'development') {
            console.warn('[Neo.localization]', diagnostic)
        }
    }
}

export default Neo.setupClass(Catalog);
