/**
 * @module Docs.view.experimentRecipe
 * @summary Bounded, data-only recipes for the manifest-backed controls of a live reference example.
 * A recipe identifies its example, not a component instance or an application session.
 */

export const experimentParam = 'experiment';

const maxRecipeLength = 1536,
      maxSettings     = 24,
      unsafeKeys      = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * @param {String} name Config name.
 * @param {*} value A portable literal.
 * @returns {Boolean}
 */
function isPortableEntry(name, value) {
    return typeof name === 'string' && /^[a-zA-Z_$][\w$]*$/.test(name) && !unsafeKeys.has(name) &&
        (typeof value === 'boolean' || Number.isFinite(value) || typeof value === 'string' && value.length <= 120)
}

/**
 * @summary Formats only settings already admitted by the inspector, in deterministic name order.
 * @param {String} classId
 * @param {String} examplePath
 * @param {Array[]} entries Array of `[name, value]` pairs.
 * @returns {String|null}
 */
export function encodeExperiment(classId, examplePath, entries) {
    if (!Array.isArray(entries) || !entries.length || entries.length > maxSettings ||
        !entries.every(entry => Array.isArray(entry) && entry.length === 2 && isPortableEntry(...entry)) ||
        new Set(entries.map(([name]) => name)).size !== entries.length) return null;

    let value = JSON.stringify([1, classId, examplePath, [...entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)]);

    return encodeURIComponent(value).length <= maxRecipeLength ? value : null
}

/**
 * @summary Reads an exact, bounded recipe for this class and example. The inspector must still validate each setting.
 * @param {String} value
 * @param {String} classId
 * @param {String} examplePath
 * @returns {Array[]|null} Null for malformed, ambiguous or mismatched data.
 */
export function decodeExperiment(value, classId, examplePath) {
    if (typeof value !== 'string' || value.length > maxRecipeLength) return null;

    try {
        let data = JSON.parse(value);

        if (!Array.isArray(data) || data.length !== 4 || data[0] !== 1 || data[1] !== classId || data[2] !== examplePath) return null;

        let entries = data[3],
            names   = new Set();

        if (!Array.isArray(entries) || !entries.length || entries.length > maxSettings) return null;

        for (const entry of entries) {
            if (!Array.isArray(entry) || entry.length !== 2 || !isPortableEntry(...entry) || names.has(entry[0])) return null;

            names.add(entry[0])
        }

        return entries
    } catch {
        return null
    }
}

/**
 * @summary Decodes a standalone hash-route token without making malformed URI input a missing-class error.
 * @param {String} token
 * @returns {String}
 */
export function decodeExperimentRoute(token) {
    if (typeof token !== 'string' || token.length > maxRecipeLength * 12) return '';

    try {
        return decodeURIComponent(token)
    } catch {
        return ''
    }
}

/**
 * @summary Makes a same-host class URL for an explicit clipboard action. Do not copy incidental parameters such as
 * operator tokens or unrelated campaign data. Only the reader's existing presentation flags travel with a recipe.
 * @param {String} base Starting document address.
 * @param {String} classHref Host-owned class route.
 * @param {String} search Current route search.
 * @param {String} recipe
 * @returns {String}
 */
export function experimentHref(base, classHref, search, recipe) {
    let url    = new URL(classHref, base),
        params = new URLSearchParams(search);

    url.search = '';

    ['theme', 'protected', 'inherited'].forEach(name => {
        if (params.has(name)) url.searchParams.set(name, params.get(name))
    });

    if (classHref.startsWith('#/')) {
        url.hash = `${classHref}/experiment/${encodeURIComponent(recipe)}`
    } else {
        url.searchParams.set(experimentParam, recipe)
    }

    return url.href
}
