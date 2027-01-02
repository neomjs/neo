import {getExampleHref, isExampleUrl} from '../../../src/util/ExampleLink.mjs';

/**
 * @module Docs.view.practiceLinks
 * @summary Resolve declared lessons in the order of the reader's inheritance and mixin fold.
 */

const modes = {
    'dist/development': 'dist_dev',
    'dist/esm'        : 'dist_esm',
    'dist/production' : 'dist_prod'
};

/**
 * @summary The fold stamps each declaration in precedence order. A nearer declaration
 * takes priority even when all of its examples are hidden in the current mode.
 * @param {Object} binding Optional descriptor from the class index
 * @returns {Function|null} A lookup scoped to one fold
 */
export function practiceDeclarations(binding) {
    if (binding?.practiceSchemaVersion !== 1 || !Array.isArray(binding.keys)) return null;

    const keys    = new Set(binding.keys),
          nearest = new Map();

    return (member, record) => {
        const name   = member.kind + '/' + member.name,
              family = (member.static ? 'static/' : '') + name,
              key    = record.id + '/' + name;

        if (member.access === 'private') {
            nearest.delete(family)
        } else if (record.isEngineSource && keys.has(key)) {
            nearest.set(family, key)
        }
        return nearest.get(family)
    }
}

/**
 * @summary Verify the optional file against this index before exposing a destination.
 * The file contains link metadata only, never executable code.
 * @param {URL} base Reference output directory
 * @param {Object} binding
 * @returns {Promise<Object|null>}
 */
export async function fetchPractice(base, binding) {
    if (binding?.practiceSchemaVersion !== 1 || !binding.packageVersion ||
        !/^[a-f0-9]{64}$/.test(binding.digest) || !globalThis.crypto?.subtle) return null;

    try {
        const url = new URL('practice.json', base);
        url.searchParams.set('v', binding.digest);
        const response = await fetch(url.href, {mode: 'same-origin', redirect: 'error'});

        if (!response.ok) return null;

        const bytes = await response.arrayBuffer();
        if (bytes.byteLength >= 100_000) return null;

        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') !== binding.digest) return null;

        const data = JSON.parse(new TextDecoder().decode(bytes));
        if (data?.practiceSchemaVersion === binding.practiceSchemaVersion && data.packageVersion === binding.packageVersion) {
            return data.entries ?? null
        }
    } catch {
        // An offline or incompatible lesson cannot disable the API reference.
    }

    return null
}

/**
 * @summary Project one lesson using this window's mount, mode, theme and example availability.
 * @param {Object} reader
 * @param {Object} record
 * @param {Object} [member]
 * @returns {Object[]}
 */
export function renderPractice(reader, record, member) {
    const key    = member ? member.practiceKey : record.id,
          lesson = key && reader.practiceEntries?.[key];

    if (!lesson || !Array.isArray(lesson.guides) || !Array.isArray(lesson.examples)) return [];

    const config   = Neo.windowConfigs?.[reader.windowId] || Neo.config,
          live     = config.docsUseLiveExamples ?? reader.docsRoot.pathname.includes('/node_modules/neo.mjs/'),
          mode     = live ? 'dist_prod' : modes[config.environment] || 'devmode',
          baseUrl  = live ? 'https://neomjs.com/' : new URL('../', reader.docsRoot).href.replace(/dist\/(?:development|esm|production)\/$/, ''),
          theme    = reader.getTheme(),
          separate = {target: '_blank', rel: 'noopener noreferrer'},
          newTab   = !reader.usesPathname || live,
          arrow    = () => ({tag: 'span', 'aria-hidden': 'true', cls: ['fa-solid', 'fa-arrow-up-right-from-square']}),
          links    = [],
          owner    = key.split('/')[0];

    for (const guide of lesson.guides) {
        if (!/^guides(?:\/[\w-]+)+$/.test(guide?.id) || typeof guide.title !== 'string' || !guide.title ||
            typeof guide.anchor !== 'string' || !/^[\p{L}\p{M}\p{N}_-]+$/u.test(guide.anchor)) continue;

        const href = baseUrl + 'learn/' + guide.id + '#' + encodeURIComponent(guide.anchor);

        links.push({
            tag: 'a', cls: ['practice-guide'], href,
            cn : [
                {tag: 'small', text: 'Guide'},
                {tag: 'span', text: guide.title},
                ...(newTab ? [arrow()] : [])
            ],
            id: reader.id + '__guide-' + links.length,
            ...(newTab ? separate : {})
        })
    }

    for (const card of lesson.examples) {
        if (typeof card?.name !== 'string' || !card.name || card.sharedWorkers || !isExampleUrl(card.urls?.[mode])) continue;
        if (!member && record.examples?.some(row => row.path === card.urls.devmode)) continue;
        const href = getExampleHref(card, mode, {baseUrl, theme}),
              cls  = ['practice-demo'];

        if (!card.environments?.includes('Mobile')) cls.push('practice-desktop');
        links.push({tag: 'a', cls, href, ...separate, cn: [
            {tag: 'small', text: 'Demo'},
            {tag: 'span', text: card.name},
            arrow()
        ]})
    }

    if (!links.length) return [];

    return [{
        tag: 'nav', cls: ['practice-links'], 'aria-label': 'In practice',
        cn : [
            {tag: 'strong', text: 'In practice'},
            ...(live ? [{tag: 'small', text: 'Live site'}] : []),
            ...(owner !== record.id ? [{tag: 'small', text: 'From ' + owner}] : []),
            ...links
        ]
    }]
}
