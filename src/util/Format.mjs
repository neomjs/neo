import Base    from '../core/Base.mjs';
import Catalog from '../localization/Catalog.mjs';

/**
 * @summary Turns values into text by name, sharing Intl formatters across components and bindings.
 *
 * A binding calls `Format.format({name: 'currency', value: price, args: ['EUR'], component})`
 * inside its effect. Reading the receiving component's locale there also tracks locale switches.
 * Register custom formats on the application before creating its bindings. Two applications
 * in a shared worker may give the same name different meanings.
 * @class Neo.util.Format
 * @extends Neo.core.Base
 */
class Format extends Base {
    static config = {
        /**
         * @member {String} className='Neo.util.Format'
         * @protected
         */
        className: 'Neo.util.Format'
    }

    /**
     * @member {WeakMap} appFormats Custom names follow the application instance, even when two apps share a name.
     * @protected
     */
    static appFormats = new WeakMap()

    /**
     * @member {Map} cache Shared by Intl family, locale and options, never by component or input value.
     * @protected
     */
    static cache = new Map()

    /**
     * @member {Set} dateFields Fields and styles that replace a named format's defaults.
     * @protected
     */
    static dateFields = new Set([
        'dateStyle', 'day', 'dayPeriod', 'era', 'fractionalSecondDigits', 'hour', 'minute',
        'month', 'second', 'timeStyle', 'timeZoneName', 'weekday', 'year'
    ])

    /**
     * @member {Map} formats Built-in names and their Intl constructors.
     * @protected
     */
    static formats = new Map([
        ['currency',     'NumberFormat'],
        ['date',         'DateTimeFormat'],
        ['dateTime',     'DateTimeFormat'],
        ['list',         'ListFormat'],
        ['number',       'NumberFormat'],
        ['percent',      'NumberFormat'],
        ['plural',       'PluralRules'],
        ['relativeTime', 'RelativeTimeFormat'],
        ['time',         'DateTimeFormat'],
        ['unit',         'NumberFormat']
    ])

    /**
     * @summary Creates an Intl formatter on a cache miss.
     * @param {Object} data Resolved family, locale and options
     * @returns {Object}
     * @protected
     */
    static createFormatter({family, locale, options}) {
        return new Intl[family](locale, options)
    }

    /**
     * @summary Formats a date, timestamp or date string. Explicit fields replace the default styles.
     * @param {Object} data Resolved locale, name, options and input value
     * @returns {String}
     * @protected
     */
    static formatDate({locale, name, options, value}) {
        if (!(value instanceof Date || typeof value === 'string' || typeof value === 'number')) {
            return ''
        }

        let date = value instanceof Date ? value : new Date(value);

        if (!Number.isFinite(date.getTime())) {
            return ''
        }

        if (name !== 'date' && !Object.keys(options).some(key => options[key] !== undefined && this.dateFields.has(key))) {
            options.timeStyle = 'medium';

            if (name === 'dateTime') {
                options.dateStyle = 'short'
            }
        }

        return this.getFormatter({family: 'DateTimeFormat', locale, options}).format(date)
    }

    /**
     * @summary Resolves a format by name. Unknown names throw so the caller can report the binding location.
     *
     * The last argument can be a plain object of Intl options. For currency, unit and relativeTime,
     * pass the currency code or unit first. list accepts an array of strings. plural returns the
     * locale's category for catalogue lookup. Missing or invalid input yields empty text.
     * @param {Object}             data             Format request
     * @param {String}             data.name        Registered name
     * @param {*}                  data.value       Value to display
     * @param {Array}              [data.args]      Positional format arguments
     * @param {Neo.component.Base} [data.component] Receiving component
     * @param {String}             [data.locale]    Explicit locale overriding the component's
     * @returns {String}
     */
    static format({name, value, args=[], component, locale}) {
        let me       = this,
            family   = me.formats.get(name),
            custom   = family ? null : me.appFormats.get(component?.app),
            callback = custom?.get(name);

        if (!family && !callback) {
            let names = [...me.formats.keys(), ...(custom?.keys() ?? [])];

            throw new Error(`Unknown format "${name}". Known formats: ${names.join(', ')}`)
        }

        if (value == null || value === '' || Number.isNaN(value) || value instanceof Date && Number.isNaN(value.getTime())) {
            return ''
        }

        locale = locale == null
            ? component?.getLocaleProvider?.()?.getLocale() ?? Catalog.normalizeLocale(Neo.config.locale) ?? undefined
            : Catalog.normalizeLocale(locale) ?? undefined;

        if (callback) {
            return callback({args, component, locale, name, value})
        }

        let first   = args[0],
            last    = args.at(-1),
            options = Neo.isObject(last) ? {...last} : {};

        if (family === 'DateTimeFormat') {
            return me.formatDate({locale, name, options, value})
        }

        if (name === 'list') {
            if (!Array.isArray(value)) {
                return ''
            }

            for (let item of value) {
                if (typeof item !== 'string') {
                    return ''
                }
            }

            return me.getFormatter({family, locale, options}).format(value)
        }

        let amount = typeof value === 'string' && value.trim() ? Number(value) : value;

        if (typeof amount !== 'bigint' && !Number.isFinite(amount)) {
            return ''
        }

        if (family === 'NumberFormat') {
            if (name !== 'number') {
                options.style = name
            }

            if ((name === 'currency' || name === 'unit') && typeof first === 'string') {
                options[name] = first
            }

            return me.getFormatter({family, locale, options}).format(value)
        }

        amount = Number(amount);

        if (!Number.isFinite(amount)) {
            return ''
        }

        let formatter = me.getFormatter({family, locale, options});

        return name === 'plural' ? formatter.select(amount) : formatter.format(amount, first)
    }

    /**
     * @summary Shares a formatter even when callers supply the same options in a different order.
     * @param {Object} data Intl family, locale and flat options
     * @returns {Object}
     * @protected
     */
    static getFormatter({family, locale, options}) {
        let cache = this.cache,
            keys  = Object.keys(options).sort();

        for (let key of keys) {
            let value = options[key];

            if (value != null && typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value)) {
                throw new TypeError(`Invalid Intl option "${key}"`)
            }
        }

        let key       = `${family}:${locale}:${JSON.stringify(options, keys)}`,
            formatter = cache.get(key);

        if (!formatter) {
            formatter = this.createFormatter({family, locale, options});
            cache.set(key, formatter)
        }

        return formatter
    }

    /**
     * @summary Adds a format for bindings in one application. Built-in and previously registered names are reserved.
     * @param {Object}                     data           Registration
     * @param {Neo.controller.Application} data.app       Receiving components' application
     * @param {String}                     data.name      Identifier used in a binding
     * @param {Function}                   data.formatter Receives the request with its resolved locale and returns text
     */
    static register({app, name, formatter}) {
        let me      = this,
            formats = me.appFormats.get(app);

        if (me.formats.has(name) || formats?.has(name)) {
            throw new Error(`Format "${name}" is already registered`)
        }

        if (typeof name !== 'string' || !/^[a-zA-Z_$][\w$]*$/.test(name) ||
            ['__proto__', 'constructor', 'false', 'globalThis', 'Neo', 'null', 'prototype', 'this', 'true'].includes(name) ||
            typeof formatter !== 'function' ||
            !app || typeof app !== 'object') {
            throw new TypeError('Expected an application, a format identifier and a function')
        }

        if (!formats) {
            me.appFormats.set(app, formats = new Map())
        }

        formats.set(name, formatter)
    }
}

export default Neo.setupClass(Format);
