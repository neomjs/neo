import {resolveStartTheme} from './Theme.mjs';

/**
 * @module Neo.util.ExampleLink
 * @summary Launch rules shared by the Portal catalog, Docs reader and their generators.
 */

/**
 * @summary A card is available in a mode when it has a cover and an enabled destination.
 * @param {Object} record
 * @param {String} mode
 * @returns {Boolean}
 */
export function publishesExample(record, mode) {
    return !!record?.image && !record.hidden && !record.hiddenIn?.includes(mode) && !!record.urls?.[mode]
}

/**
 * @summary The address a record opens in a build mode: its explicit external link, or its path below `baseUrl`.
 * A path below `baseUrl` carries `theme` as its `?theme=`, replacing a theme the record pins and keeping a hash
 * behind the query, so the example starts in the theme of the catalog that launched it. An external link
 * carries a theme only when its record declares the destination's supported `launchThemes`.
 * @param {Object} record A catalog record or its raw row
 * @param {String} mode A build mode id, e.g. 'dist_prod'
 * @param {Object} [options]
 * @param {String} [options.baseUrl='https://neomjs.com/']
 * @param {String|null} [options.theme=null] The theme the opened example starts in, e.g. 'neo-theme-neo-dark'
 * @returns {String|null} null when the mode cannot open the record
 */
export function getExampleHref(record, mode, {baseUrl='https://neomjs.com/', theme=null}={}) {
    let url = record.urls?.[mode];

    if (!url) {
        return null
    }

    let external          = url.startsWith('http'),
          target          = external ? url : baseUrl + url,
          {launchThemes}  = record,
          hasLaunchThemes = Array.isArray(launchThemes) && launchThemes.length > 0;

    if (!theme || (external && !hasLaunchThemes)) {
        return target
    }

    let hashStart     = target.includes('#') ? target.indexOf('#') : target.length,
          path        = target.slice(0, hashStart),
          queryStart  = path.includes('?') ? path.indexOf('?') : path.length,
          params      = new URLSearchParams(path.slice(queryStart)),
          launchTheme = hasLaunchThemes
              ? resolveStartTheme({themes: launchThemes, url: {search: new URLSearchParams({theme})}})
              : theme;

    params.set('theme', launchTheme);

    return `${path.slice(0, queryStart)}?${params}${target.slice(hashStart)}`
}

/**
 * @summary The family id of the "What's new" group: the first entry of the examples list, whose members the
 * newest release line derives.
 * @type {String}
 */
export const whatsNewFamily = 'new';

/**
 * @summary Published example-group addresses that keep opening their current group page, keyed by the old
 * address. The release page of 3 Dec published `/examples/new-in-preview-01`, so it keeps working.
 * @type {Object<String, String>}
 */
export const exampleFamilyRouteAliases = {
    '/examples/new-in-preview-01': '/examples/new'
};

/**
 * @summary The release line a `since` version belongs to: its major and minor numbers, so `14.3.1` joins
 * `14.3.0` and `14.10.0` ranks above `14.9.0`. A missing or unparsable version has no line.
 * @param {String|null|undefined} version
 * @returns {String|null}
 */
export function exampleReleaseLine(version) {
    if (typeof version !== 'string') return null;

    let parts   = version.split('.'),
          major = parseInt(parts[0], 10),
          minor = parseInt(parts[1], 10);

    return Number.isNaN(major) || Number.isNaN(minor) ? null : `${major}.${minor}`
}

/**
 * @summary Compares two release lines by number.
 * @param {String} a
 * @param {String} b
 * @returns {Number} A negative number when `a` ranks below `b`, a positive one when it ranks above, `0` on a tie
 */
export function compareReleaseLines(a, b) {
    let left    = a.split('.').map(part => parseInt(part, 10) || 0),
          right = b.split('.').map(part => parseInt(part, 10) || 0);

    for (let index = 0; index < Math.max(left.length, right.length); index++) {
        if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) - (right[index] || 0)
    }

    return 0
}

/**
 * @summary The newest release line a catalog carries, or `null` when no record carries a parsable `since`.
 * One rule for the display order, the "What's new" group and the search-index build.
 * @param {Object[]} records
 * @returns {String|null}
 */
export function newestReleaseLine(records) {
    let lines = (records || []).map(record => exampleReleaseLine(record?.since)).filter(Boolean);

    return lines.length ? lines.sort(compareReleaseLines).at(-1) : null
}

/**
 * @summary Lends the records of the newest release line, and the records no release holds yet, to the
 * "What's new" group without altering their home or featured status. No example names the group by hand:
 * `since` already says it. A catalog without any parsable `since` derives no member, so the group keeps
 * only the records that name it and stays with its Gallery Book alone.
 * @param {Object[]} records
 * @returns {Object[]} A new array when a member derives, the given one otherwise
 */
export function withWhatsNewMembership(records) {
    const line = newestReleaseLine(records);

    return line ? records.map(record =>
        (!record.since || exampleReleaseLine(record.since) === line) && !record.alsoIn?.includes(whatsNewFamily)
            ? {...record, alsoIn: [...(record.alsoIn || []), whatsNewFamily]}
            : record)
        : records
}

/**
 * @summary Accept bundled examples and fully qualified HTTPS launches from the catalog.
 * The guide supplies an API key only and cannot set a destination.
 * @param {String} value
 * @returns {Boolean}
 */
export function isExampleUrl(value) {
    if (typeof value !== 'string' || /[\s\\]/.test(value)) return false;
    if (value.startsWith('https://')) {
        const url = URL.parse(value);

        return Boolean(url && !url.username && !url.password)
    }

    return /^(?:dist\/(?:development|esm|production)\/)?examples\/(?:[\w$-]+\/)+index\.html(?:[?#].*)?$/.test(value)
}
