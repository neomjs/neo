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
