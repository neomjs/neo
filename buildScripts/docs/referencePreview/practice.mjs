import {createHash} from 'node:crypto';
import {marked}     from 'marked';

/**
 * @module buildScripts/docs/referencePreview/practice
 * @summary Validates explicit lessons against the Engine declarations that own them.
 */

const modes = ['devmode', 'dist_dev', 'dist_esm', 'dist_prod'];

/**
 * @summary Accept bundled examples and fully qualified HTTPS launches from the catalog.
 * The guide supplies an API key only and cannot set a destination.
 * @param {String} value
 * @returns {Boolean}
 */
function isExampleUrl(value) {
    if (typeof value !== 'string' || /[\s\\]/.test(value)) return false;
    if (value.startsWith('https://')) {
        const url = URL.parse(value);

        return Boolean(url && !url.username && !url.password)
    }

    return /^(?:dist\/(?:development|esm|production)\/)?examples\/(?:[\w$-]+\/)+index\.html(?:[?#].*)?$/.test(value)
}

/**
 * @summary Pair top-level lesson comments with their heading. A numeric slug suffix
 * depends on document order, so only a unique base slug can identify a passage.
 * @param {Object} guide Learn leaf with its Markdown
 * @param {Function} slugOf Unsuffixed anchor used by the article
 * @returns {Object[]}
 */
export function readPassages({id, markdown}, slugOf) {
    if (!markdown.includes('neo-api')) return [];

    const counts   = new Map(),
          passages = [];
    let heading;

    for (const token of marked.lexer(markdown)) {
        if (token.type === 'space') continue;

        if (token.type === 'heading' && token.depth <= 3 && token.raw.startsWith('#')) {
            const anchor = slugOf(token.text);

            counts.set(anchor, (counts.get(anchor) || 0) + 1);
            heading = {anchor, title: token.text};
            continue
        }

        if (token.type === 'html' && /^<!--\s*neo-api\b/.test(token.raw.trim())) {
            const match = /^<!--\s*neo-api:\s*([^\s<>]+)\s*-->$/.exec(token.raw.trim());

            if (!match || !heading?.anchor) {
                throw new Error(id + ': expected one neo-api comment immediately below a heading')
            }

            passages.push({...heading, api: match[1]})
        }
        heading = null
    }

    for (const {anchor, api} of passages) {
        if (counts.get(anchor) !== 1) {
            throw new Error(id + ': ambiguous heading #' + anchor + ' for ' + api)
        }
    }

    return passages
}

/**
 * @summary Validate only the declared keys. The reader resolves inherited lessons
 * through its fold, so each connection is stored just once, at its declaration.
 * @param {Map} catalog Resolved class records
 * @param {String} api Canonical class ID or class/kind/name
 * @param {String} source Guide or example identifier for diagnostics
 */
function checkApi(catalog, api, source) {
    const [id, kind, name] = typeof api === 'string' ? api.split('/') : [],
          record           = catalog.get(id);

    if (!record?.isEngineSource || record.root !== 'src') {
        throw new Error(source + ': unknown Engine API ' + api)
    }
    if (api === id) return;

    const matches = record.ownMembers.filter(item => item.kind === kind && item.name === name);

    if (!kind || !name || api !== [id, kind, name].join('/') || !matches.length || matches[0].access === 'private') {
        throw new Error(source + ': missing or private declaration ' + api)
    }
    if (matches.length > 1) {
        throw new Error(source + ': ambiguous declaration ' + api + ' (' +
            matches.map(item => item.static ? 'static' : 'instance').join(', ') + ')')
    }
}

/**
 * @summary Build a code-free sidecar. Retain the empty entry of a suppressed lesson
 * so an override cannot accidentally reveal a more distant recommendation.
 * @param {Object} options
 * @param {Map} options.catalog
 * @param {Object[]} options.guides Learn leaves with resolved IDs and heading passages
 * @param {Object[]} options.cards Catalog records in display order
 * @param {String} options.packageVersion Installed Engine version
 * @param {Function} options.publishes Catalog publication predicate
 * @returns {Object} Serialized UTF-8 data, the index binding, and omissions for the build log
 */
export function compilePractice({catalog, guides, cards, packageVersion, publishes}) {
    const entries = new Map(),
          seen    = new Set(),
          omitted = [];

    function declare(api, origin) {
        checkApi(catalog, api, origin);

        const key = JSON.stringify([api, origin]);

        if (seen.has(key)) throw new Error(origin + ': duplicate lesson for ' + api);

        seen.add(key);
        if (!entries.has(api)) entries.set(api, {guides: [], examples: []});
        return entries.get(api)
    }

    for (const {id, hidden, passages} of guides) {
        for (const {anchor, title, api} of passages) {
            if (!/^guides(?:\/[\w-]+)+$/.test(id) || !anchor || !title) {
                throw new Error(id + ': invalid guide destination for ' + api)
            }
            const source = id + '#' + anchor,
                  entry  = declare(api, source);

            if (hidden) {
                omitted.push(source);
                continue
            }

            entry.guides.push({id, anchor, title})
        }
    }

    for (const card of cards) {
        if (card.teaches === undefined) continue;
        if (!card.id || !card.name || !Array.isArray(card.teaches) || !card.teaches.length) {
            throw new Error(card.id + ': expected APIs in teaches')
        }

        const urls = {};
        for (const mode of modes) {
            if (publishes(card, mode)) {
                const url = card.urls[mode];

                if (!isExampleUrl(url)) {
                    throw new Error(card.id + ': invalid ' + mode + ' lesson URL')
                }
                urls[mode] = url
            } else {
                omitted.push(card.id + '/' + mode)
            }
        }

        const {id, name, environments, launchThemes, sharedWorkers} = card;
        for (const api of card.teaches) {
            const entry = declare(api, id);

            if (Object.keys(urls).length) {
                entry.examples.push({id, name, environments, launchThemes, sharedWorkers, urls})
            }
        }
    }

    if (!entries.size) return null;
    if (!packageVersion) throw new Error('Missing Engine version for practice.json');

    const data  = JSON.stringify({practiceSchemaVersion: 1, packageVersion, entries: Object.fromEntries(entries)}),
          bytes = Buffer.byteLength(data, 'utf8');

    if (bytes >= 100_000) throw new Error('practice.json exceeds its 100 KB budget: ' + bytes);

    return {data, bytes, omitted, digest: createHash('sha256').update(data).digest('hex')}
}
