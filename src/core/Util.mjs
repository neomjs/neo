/**
 * @summary Static helpers for type checks and for converting strings and styles, aliased onto `Neo` like
 * `Neo.isString()`.
 *
 * `Neo.isNumber()` is `false` for `NaN` and `Infinity`, and `Neo.isObject()` is `true` only for plain objects.
 * @class Neo.core.Util
 */
class Util {
    /**
     * A regex to convert kebab case syntax into camel case
     * @member {RegExp} camelRegEx=/-([a-z])/g
     * @protected
     * @static
     */
    static camelRegEx = /-([a-z])/g
    /**
     * A regex to remove camel case syntax
     * @member {RegExp} decamelRegEx=/([a-z])([A-Z])/g
     * @protected
     * @static
     */
    static decamelRegEx = /([a-z])([A-Z])/g
    /**
     * A regex to match the semicolons between style declarations, skipping the ones inside parentheses
     * @member {RegExp} styleDeclarationRegEx=/;(?=[^\)]*(?:\(|$))/g
     * @protected
     * @static
     */
    static styleDeclarationRegEx = /;(?=[^\)]*(?:\(|$))/g
    /**
     * A regex to split a style declaration at its first colon
     * @member {RegExp} stylePropertyRegEx=/:(.+)/
     * @protected
     * @static
     */
    static stylePropertyRegEx = /:(.+)/
    /**
     * A regex to match camel-cased vendor style keys
     * @member {RegExp} vendorStyleKeyRegEx=/^(webkit|Webkit|Moz|Ms|O)([A-Z].*)$/
     * @protected
     * @static
     */
    static vendorStyleKeyRegEx = /^(webkit|Webkit|Moz|Ms|O)([A-Z].*)$/

    /**
     * @param {Object} scope
     * @param {String[]} values
     */
    static bindMethods(scope, values) {
        values.forEach(value => {
            scope[value] = scope[value].bind(scope)
        })
    }

    /**
     * Transforms a styles string into a styles object using camelcase syntax
     * @param {String} string The styles string to parse
     * @returns {Object} The camelcase styles object
     */
    static createStyleObject(string) {
        let parts;

        // split(';') does fetch semicolons inside brackets
        // -> background-image: "url('data:image/png;base64,...
        return string.split(Util.styleDeclarationRegEx).reduce((obj, el) => {
            // we have to split by the first colon only
            // -> background-image: url('http://example.com/image.png')
            parts = el.split(Util.stylePropertyRegEx).map(function (x) {
                let num = parseFloat(x);

                return x == num ? num : x.trim()
            });

            if (parts[0] !== '') {
                // custom properties (--neo-color-focus-ring) are case-sensitive and keep their name.
                // Vendor-prefixed names (-webkit-line-clamp) keep theirs too: camel-casing drops the
                // leading dash (WebkitLineClamp) and decamel() cannot restore it.
                if (!parts[0].startsWith('-')) {
                    parts[0] = parts[0].replace(Util.camelRegEx, (str, letter) => {
                        return letter.toUpperCase()
                    });
                }

                obj[parts[0]] = parts[1]
            }
            return obj
        }, {})
    }

    /**
     * Converts a styles object which can use camelcase syntax, including camel-cased vendor-prefixed keys, into a styles string
     * @param {Object} styles The styles object
     * @returns {String} The styles string (DOM ready)
     */
    static createStyles(styles) {
        let style = '';

        Object.entries(styles).forEach(([key, value]) => {
            if (value !== undefined && value !== null) {
                // custom properties (--brandTint) are case-sensitive and keep their name
                style += Util.styleKeyToCssProperty(key) + ':' + value + ';'
            }
        });

        return style
    }

    /**
     * Transforms all uppercase characters of a string into -lowercase.
     * Does not touch special characters.
     * @param {String} value The input containing uppercase characters
     * @returns {String} The lowercase output
     */
    static decamel(value) {
        return value.replace(Util.decamelRegEx, '$1-$2').toLowerCase()
    }

    /**
     * Returns true if the passed value is an array
     * @param {Object} value The value to test
     * @returns {Boolean}
     */
    static isArray(value) {
        return Array.isArray(value)
    }

    /**
     * Returns true if the passed value is a boolean
     * @param {Object} value The value to test
     * @returns {Boolean}
     */
    static isBoolean(value) {
        return typeof value === 'boolean'
    }

    /**
     * Returns true if the passed value is not undefined
     * @param {Object} value The value to test
     * @returns {Boolean}
     */
    static isDefined(value) {
        return typeof value !== 'undefined'
    }

    /**
     * Returns true if the passed value is an empty Array, Object or String
     * @param {Array|Object|String} value The value to test
     * @returns {Boolean}
     */
    static isEmpty(value) {
        // intentional == to catch null and undefined
        if (value == null) {
            return true
        }

        if (Array.isArray(value)) {
            return value.length === 0
        }

        if (value instanceof Date) {
            return false
        }

        if (Util.isObject(value)) {
            return Object.keys(value).length === 0
        }

        if (Util.isString(value)) {
            return value === ''
        }

        return false
    }

    /**
     * Returns true if the passed value is a function
     * @param {Function} value The value to test
     * @returns {Boolean}
     */
    static isFunction(value) {
        return typeof value === 'function'
    }

    /**
     * Returns true if the passed value is a number. Returns false for non-finite numbers
     * @param {Number} value The value to test
     * @returns {Boolean}
     */
    static isNumber(value){
        return typeof value === 'number' && isFinite(value)
    }

    /**
     * Returns true if the passed value is an object
     * @param {Object} value The value to test
     * @returns {Boolean}
     */
    static isObject(value) {
        return value?.constructor?.name === 'Object'
    }

    /**
     * Returns true if the passed value is a promise.
     * We are intentionally not checking for `value instanceof Promise`,
     * to support any "thenable" objects for flexibility.
     * @param {Object} value The value to test
     * @returns {Boolean}
     */
    static isPromise(value) {
        return typeof value?.then === 'function'
    }

    /**
     * Returns true if the passed value is a neo data record
     * @param {Object} value The value to test
     * @returns {Boolean}
     */
    static isRecord(value) {
        return value?.constructor?.name === 'Record'
    }

    /**
     * Returns true if the passed value is a string
     * @param {String} value The value to test
     * @returns {Boolean}
     */
    static isString(value) {
        return typeof value === 'string'
    }

    /**
     * Converts a snake_case string into camelCase.
     * @param {String} value The snake_case string.
     * @returns {String} The camelCase string.
     */
    static snakeToCamel(value) {
        return value.replace(/(_\w)/g, m => m[1].toUpperCase());
    }

    /**
     * @summary Converts a style key to a CSS property name
     * Converts a style object key to its CSS property name.
     * Camel-cased vendor-prefixed keys receive their vendor dash; dashed and custom properties stay unchanged.
     * @param {String} key The style object key
     * @returns {String} The CSS property name
     */
    static styleKeyToCssProperty(key) {
        let match;

        if (key.startsWith('-')) {
            return key
        }

        match = Util.vendorStyleKeyRegEx.exec(key);

        if (match) {
            return '-' + match[1].toLowerCase() + '-' + Util.decamel(match[2])
        }

        return Util.decamel(key)
    }

    /**
     * Converts any iterable (strings, numeric indices and a length property) into a true array
     * @param {Object|String} iterable
     * @param {Number}        [start=0]             start index
     * @param {Number}        [end=iterable.length] end index
     * @returns {Array}
     */
    static toArray(iterable, start, end) {
        let len;

        if (!iterable || !(len = iterable.length)) {
            return []
        }

        if (typeof iterable === 'string') {
            return iterable.split('')
        }

        return Array.prototype.slice.call(iterable, start || 0, end || len)
    }
}

let RegisteredUtil = Neo.gatekeep(Util, 'Neo.core.Util');

// aliases
Neo.applyFromNs(Neo, RegisteredUtil, {
    bindMethods          : 'bindMethods',
    createStyleObject    : 'createStyleObject',
    createStyles         : 'createStyles',
    decamel              : 'decamel',
    isArray              : 'isArray',
    isBoolean            : 'isBoolean',
    isDefined            : 'isDefined',
    isEmpty              : 'isEmpty',
    isFunction           : 'isFunction',
    isNumber             : 'isNumber',
    isObject             : 'isObject',
    isPromise            : 'isPromise',
    isRecord             : 'isRecord',
    isString             : 'isString',
    snakeToCamel         : 'snakeToCamel',
    styleKeyToCssProperty: 'styleKeyToCssProperty',
    toArray              : 'toArray'
}, true);

export default RegisteredUtil;
