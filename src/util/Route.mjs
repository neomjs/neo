const DISALLOWED_QUERY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * File extensions treated as static assets rather than SPA routes in `'pathname'` mode.
 * @type {Set<String>}
 */
export const STATIC_ASSET_EXTENSIONS = new Set([
    'avif', 'bmp', 'cjs', 'css', 'csv', 'eot', 'gif', 'glb', 'gltf',
    'gz', 'htm', 'html', 'ico', 'jpeg', 'jpg', 'js', 'json', 'jsonl',
    'map', 'md', 'mjs', 'mp3', 'mp4', 'ogg', 'otf', 'pdf', 'png',
    'svg', 'ttf', 'txt', 'wasm', 'wav', 'webm', 'webp', 'woff',
    'woff2', 'xml', 'yaml', 'yml', 'zip'
]);

/**
 * @summary Returns a URL pathname relative to `routerBasePath`, with its trailing `/`, or null for a path outside of it.
 * @param {String} pathname
 * @param {String} routerBasePath
 * @returns {String|null}
 */
function getRawRoutePath(pathname, routerBasePath) {
    const basePath = routerBasePath ? routerBasePath.replace(/\/+$/, '') : '';

    if (basePath && pathname !== basePath && !pathname.startsWith(basePath + '/')) {
        return null
    }

    const rawPath = pathname.substring(basePath.length) || '/';

    return rawPath.startsWith('/') ? rawPath : '/' + rawPath
}

/**
 * @summary Checks whether a URL pathname belongs to the `'pathname'` router rather than a static asset or ignored prefix.
 * Evaluates raw `pathname` (preserving trailing `/`) before any slash canonicalization. A path which an `!` entry names
 * (see {@link isNamedRoutePath}) always belongs to the router.
 * @param {String} [pathname='']
 * @param {String[]} [routerIgnorePaths=[]]
 * @param {String} [routerBasePath='']
 * @returns {Boolean}
 */
export function isManagedRoutePath(pathname='', routerIgnorePaths=[], routerBasePath='') {
    const rawPath = getRawRoutePath(pathname, routerBasePath);

    if (rawPath === null) {
        return false
    }

    if (matchesEntry(rawPath, routerIgnorePaths, true)) {
        return true
    }

    if (rawPath !== '/index.html' && !rawPath.endsWith('/')) {
        const
            lastSegment = rawPath.slice(rawPath.lastIndexOf('/') + 1),
            dotIndex    = lastSegment.lastIndexOf('.');

        if (dotIndex > 0 && STATIC_ASSET_EXTENSIONS.has(lastSegment.slice(dotIndex + 1).toLowerCase())) {
            return false
        }
    }

    return !matchesEntry(rawPath, routerIgnorePaths, false)
}

/**
 * @summary Checks whether an entry of `routerIgnorePaths` which starts with `!` names a URL pathname as a route, also one
 * inside an ignored folder or with the ending of a file.
 * @param {String} [pathname='']
 * @param {String[]} [routerIgnorePaths=[]]
 * @param {String} [routerBasePath='']
 * @returns {Boolean}
 */
export function isNamedRoutePath(pathname='', routerIgnorePaths=[], routerBasePath='') {
    const rawPath = getRawRoutePath(pathname, routerBasePath);

    return rawPath !== null && matchesEntry(rawPath, routerIgnorePaths, true)
}

/**
 * @summary Matches a path with the entries which name routes (a leading `!`), or with all others.
 * @param {String} rawPath
 * @param {String[]} entries Path prefixes, or regular expressions starting with `^`
 * @param {Boolean} isNamed
 * @returns {Boolean}
 */
function matchesEntry(rawPath, entries, isNamed) {
    return Array.isArray(entries) && entries.some(entry => {
        if (typeof entry !== 'string' || entry.startsWith('!') !== isNamed) {
            return false
        }

        const pattern = isNamed ? entry.slice(1) : entry;

        return pattern.startsWith('^') ? new RegExp(pattern).test(rawPath) : pattern !== '' && rawPath.startsWith(pattern)
    })
}

/**
 * @summary Normalizes a managed URL pathname relative to `routerBasePath`, mapping root and `/index.html` to `'/'`.
 * @param {String} [pathname='']
 * @param {String} [routerBasePath='']
 * @returns {String}
 */
export function normalizeRoutePathname(pathname='', routerBasePath='') {
    const basePath = routerBasePath ? routerBasePath.replace(/\/+$/, '') : '';
    let   path     = basePath && (pathname === basePath || pathname.startsWith(basePath + '/')) ?
        pathname.substring(basePath.length) :
        pathname;

    if (!path || path === '/' || path === '/index.html') {
        return '/'
    }

    path = path.startsWith('/') ? path : '/' + path;

    return path.replace(/\/+$/, '') || '/'
}

/**
 * @summary Parses a URL query string via `URLSearchParams`, preserving repeated keys as arrays.
 * @param {String} [search='']
 * @returns {Object}
 */
export function parseQueryParams(search='') {
    if (!search || search === '?') {
        return {}
    }

    const
        params = new URLSearchParams(search.startsWith('?') ? search.substring(1) : search),
        result = {};

    for (const [rawKey, value] of params.entries()) {
        const
            isBracketArray = rawKey.endsWith('[]'),
            key            = isBracketArray ? rawKey.slice(0, -2) : rawKey;

        if (!key || DISALLOWED_QUERY_KEYS.has(key) || DISALLOWED_QUERY_KEYS.has(rawKey)) {
            continue
        }

        if (Object.hasOwn(result, key)) {
            if (Array.isArray(result[key])) {
                result[key].push(value)
            } else {
                result[key] = [result[key], value]
            }
        } else {
            result[key] = isBracketArray ? [value] : value
        }
    }

    return result
}
