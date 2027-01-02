import {createHash}                                 from 'node:crypto';
import fs                                           from 'fs-extra';
import path                                         from 'node:path';
import {marked}                                     from 'marked';
import {headingSlug, reserveAnchor}                 from '../../../src/util/Markdown.mjs';
import {isExampleUrl, publishesExample}             from '../../../src/util/ExampleLink.mjs';
import {EXAMPLES_DIR, readExampleCatalog}           from '../../util/exampleCatalog.mjs';
import {isRedirectMarkdown, resolveLearnTreeLeaves} from '../seo/seoJson.mjs';

/**
 * @module buildScripts/docs/referencePreview/practice
 * @summary Validates explicit lessons against the Engine declarations that own them.
 */

/** @summary Mirror the article's exclusion of markup and images without booting the App Worker. */
class GuideText extends marked.TextRenderer {
    /** @returns {String} No heading text for HTML tags. */
    html() {return ''}

    /** @returns {String} No heading text for inline images. */
    image() {return ''}
}

const modes    = ['devmode', 'dist_dev', 'dist_esm', 'dist_prod'],
      headings = new GuideText();

/**
 * @summary Check old guide addresses against the same tree as the article. The
 * declaration moves with its heading. Only its new address enters the lookup.
 * @param {Object[]} leaves Guide leaves including redirects
 * @returns {Map} Final guide IDs and the sections targeted by their aliases
 */
function redirectSections(leaves) {
    const records = new Map(leaves.map(leaf => [leaf.id, leaf])),
          targets = new Map();

    for (const source of leaves) {
        if (!source.node.route) continue;

        const seen  = new Set();
        let   guide = source, anchor;

        while (guide.node.route) {
            if (seen.has(guide.id)) throw new Error(source.id + ': guide redirect cycle at ' + guide.id);
            seen.add(guide.id);
            const route = guide.node.route,
                  match = /^\/learn\/(guides(?:\/[\w-]+)+)(?:#([^#/?]+))?$/.exec(route);

            guide = match && records.get(match[1]);
            if (!guide || guide.hidden) throw new Error(source.id + ': invalid guide redirect ' + route);
            if (anchor && anchor !== match[2]) throw new Error(source.id + ': redirect loses #' + anchor);
            anchor = match[2]
        }

        if (!targets.has(guide.id)) targets.set(guide.id, []);
        if (anchor) targets.get(guide.id).push({from: source.id, anchor: decodeURIComponent(anchor)})
    }

    return targets
}

/**
 * @summary Read both declaration sources from the same Engine as the API, even when
 * the current working directory is a consumer with its own guides and package version.
 * @param {String} root Engine package directory
 * @param {Map} catalog
 * @returns {Promise<Object|null>}
 */
export async function buildPractice(root, catalog) {
    const tree     = path.join(root, 'learn/tree.json'),
          examples = path.join(root, EXAMPLES_DIR);

    if (!await fs.pathExists(tree) && !await fs.pathExists(path.join(examples, 'index.json'))) return null;

    const [leaves, {records}, {version}] = await Promise.all([
              resolveLearnTreeLeaves({root, includeRedirects: true}),
              readExampleCatalog(examples),
              fs.readJson(path.join(root, 'package.json'))
          ]),
          articles = leaves.filter(leaf => leaf.id.startsWith('guides/')),
          targets = redirectSections(articles),
          guides = await Promise.all(articles.filter(leaf => !leaf.node.route).map(async leaf => {
              const markdown = await fs.readFile(leaf.filePath, 'utf8'),
                    passages = readPassages({id: leaf.id, markdown, aliases: targets.get(leaf.id)});

              if ((passages.length || targets.has(leaf.id)) && isRedirectMarkdown(markdown)) {
                  throw new Error(leaf.id + ': move the lesson to the destination guide')
              }

              return {id: leaf.id, hidden: leaf.hidden, passages}
          }));

    return compilePractice({catalog, guides, cards: records, packageVersion: version})
}

/**
 * @summary Pair top-level lesson comments with their heading. A numeric slug suffix
 * depends on document order, so only a unique base slug can identify a passage.
 * @param {Object} guide Learn leaf with its Markdown
 * @returns {Object[]}
 */
export function readPassages({id, markdown, aliases = []}) {
    if (!aliases.length && !markdown.includes('neo-api')) return [];

    const allocated = new Set(),
          unique    = new Set(),
          passages  = [];
    let heading;

    const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');

    for (const token of marked.lexer(body)) {
        if (token.type === 'space') continue;

        // Markdown.modifyMarkdown calls onHeadline even for rows inside fences.
        // Only a real heading can own a passage, but every such row takes a slug.
        const real = token.type === 'heading' && /^#{1,3}(?:[ \t]|\n|$)/.test(token.raw);

        for (const row of token.raw.split('\n')) {
            const prefix = /^#{1,3}(?!#)/.exec(row);

            if (!prefix) continue;

            const anchor = headingSlug(row.slice(prefix[0].length).trim(), marked, headings),
                  route  = reserveAnchor(anchor, allocated);

            if (real) {
                if (route === anchor) unique.add(anchor);
                else unique.delete(anchor);
                heading = {anchor, title: token.text}
            }
        }

        if (real) continue;

        if (token.type === 'html' && /^<!--\s*neo-api\b/.test(token.raw.trim())) {
            const match = /^<!--\s*neo-api:\s*([^\s<>]+)\s*-->$/.exec(token.raw.trim());

            if (!match || !heading?.anchor) {
                throw new Error(id + ': expected one neo-api comment immediately below a heading')
            }

            passages.push({...heading, api: match[1]})
        }
        heading = null
    }

    for (const {anchor, from} of aliases) {
        if (!unique.has(anchor)) throw new Error(from + ': missing or ambiguous section ' + id + '#' + anchor)
    }

    for (const {anchor, api} of passages) {
        if (!unique.has(anchor)) {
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
 * @returns {Object} Serialized UTF-8 data, the index binding, and omissions for the build log
 */
export function compilePractice({catalog, guides, cards, packageVersion}) {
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
            if (publishesExample(card, mode)) {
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

    const header = {practiceSchemaVersion: 1, packageVersion},
          data   = JSON.stringify({...header, entries: Object.fromEntries(entries)}),
          bytes  = Buffer.byteLength(data, 'utf8');

    if (bytes >= 100_000) throw new Error('practice.json exceeds its 100 KB budget: ' + bytes);

    return {data, bytes, omitted, binding: {...header, keys: [...entries.keys()], digest: createHash('sha256').update(data).digest('hex')}}
}
