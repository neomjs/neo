#!/usr/bin/env node

import {Command}              from 'commander';
import matter                 from 'gray-matter';
import {marked}               from 'marked';
import {readFile}             from 'node:fs/promises';
import {parse, parseFragment} from 'parse5';
import isEntryModule          from '../../util/isEntryModule.mjs';
import {sanitizeInput}        from '../../util/sanitizer.mjs';
import {
    LLMS_TXT_MAX_BYTES,
    validateLlmsTxtContent,
    validateRobotsTxt,
    validateSitemapIndexXml,
    validateUrlsetXml
} from './verify.mjs';

/**
 * @module buildScripts.docs.seo.verifyLive
 * @summary Post-deploy HTTP verifier and CLI gate for the live `neomjs.com` SEO and agent-discovery surface
 * (`robots.txt`, `sitemap*.xml`, `llms*.txt`, `Googlebot` SSR metadata/JSON-LD/`noindex`, and Markdown twins).
 */

const GOOGLEBOT_USER_AGENT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const GOOGLEBOT_ACCEPT     = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const GOOGLEBOT_HEADERS    = {
    Accept      : GOOGLEBOT_ACCEPT,
    'User-Agent': GOOGLEBOT_USER_AGENT
};
const VERIFIER_USER_AGENT = 'NeoSeoLiveVerifier/1.0';
const PAGES_RAW_ROOT_URL  = 'https://raw.githubusercontent.com/neomjs/pages/main/node_modules/neo.mjs/';
const PORTAL_CONFIG_PATH  = '/apps/portal/neo-config.json';
const RELEASES_INDEX_PATH = '/apps/portal/resources/data/releases.json';
const RELEASE_VERSION_RE  = /^[0-9A-Za-z._-]+$/;
const RELEASE_BLOCK_TAGS  = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'dt', 'dd', 'th', 'td', 'blockquote', 'pre', 'summary']);
const RELEASE_SKIP_TAGS   = new Set(['script', 'style', 'svg']);
const FA_ICON_CLASS_RE    = /^(?:fa|fas|far|fal|fad|fab|fa-[a-z0-9-]+)$/;
const MISSING_SNIPPET_MAX = 80;

/**
 * @summary Extracts the `href` attribute from `<link rel="canonical" ...>` regardless of attribute order.
 * @param {String} [html='']
 * @returns {String|null}
 */
function extractCanonicalHref(html='') {
    for (const [tag] of String(html).matchAll(/<link\b[^>]*>/gi)) {
        if (/\brel\s*=\s*["']canonical["']/i.test(tag)) {
            const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);

            if (hrefMatch) {
                return hrefMatch[1].trim();
            }
        }
    }

    return null;
}

/**
 * @summary Extracts the `content` attribute from `<meta name="<name>" ...>` regardless of attribute order.
 * @param {String} [html='']
 * @param {String} [name='']
 * @returns {String|null}
 */
function extractMetaContent(html='', name='') {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const namePattern = new RegExp(`\\bname\\s*=\\s*["']${escapedName}["']`, 'i');

    for (const [tag] of String(html).matchAll(/<meta\b[^>]*>/gi)) {
        if (namePattern.test(tag)) {
            const contentMatch = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag);

            if (contentMatch) {
                return contentMatch[1].trim();
            }
        }
    }

    return null;
}

/**
 * @summary Checks whether `html` carries a parseable `<script data-schema-name="...">` JSON-LD block.
 * @param {String} [html='']
 * @param {String} [schemaName='']
 * @returns {Boolean}
 */
function hasNamedJsonLd(html='', schemaName='') {
    const escapedName = schemaName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern     = new RegExp(
        `<script\\b[^>]*\\bdata-schema-name\\s*=\\s*["']${escapedName}["'][^>]*>([\\s\\S]*?)<\\/script>`,
        'i'
    );
    const match = pattern.exec(String(html));

    if (!match || !match[1]?.trim()) {
        return false;
    }

    try {
        JSON.parse(match[1].trim());
        return true;
    } catch {
        return false;
    }
}

/**
 * @summary Counts `<h1>` elements in `html` outside HTML comments, `<script>`, and `<style>` raw-text blocks
 * using a single-pass tag scanner without regex HTML sanitization.
 * @param {String} [html='']
 * @returns {Number}
 */
export function countHtmlH1Tags(html='') {
    const lower  = String(html).toLowerCase();
    let count    = 0;
    let index    = 0;
    let rawTag   = null;

    while (index < lower.length) {
        if (rawTag) {
            const closePrefix = `</${rawTag}`;
            const closeStart  = lower.indexOf(closePrefix, index);

            if (closeStart === -1) {
                break;
            }

            const boundaryChar = lower[closeStart + closePrefix.length] || '';

            if (boundaryChar === '>' || boundaryChar === '/' || /\s/.test(boundaryChar)) {
                const closeEnd = lower.indexOf('>', closeStart + closePrefix.length);

                if (closeEnd === -1) {
                    break;
                }

                rawTag = null;
                index  = closeEnd + 1;
            } else {
                index = closeStart + closePrefix.length;
            }
            continue;
        }

        const lt = lower.indexOf('<', index);

        if (lt === -1) {
            break;
        }

        if (lower.startsWith('<!--', lt)) {
            const commentEnd = lower.indexOf('-->', lt + 4);

            if (commentEnd === -1) {
                break;
            }

            index = commentEnd + 3;
            continue;
        }

        let cursor = lt + 1;

        while (cursor < lower.length && /[a-z0-9:-]/.test(lower[cursor])) {
            cursor += 1;
        }

        const tagName      = lower.slice(lt + 1, cursor);
        const boundaryChar = lower[cursor] || '';
        const isBoundary   = boundaryChar === '>' || boundaryChar === '/' || /\s/.test(boundaryChar);

        if (tagName && isBoundary) {
            const tagEnd = lower.indexOf('>', cursor);

            if (tagEnd === -1) {
                break;
            }

            if (tagName === 'h1') {
                count += 1;
            } else if ((tagName === 'script' || tagName === 'style') && lower[tagEnd - 1] !== '/') {
                rawTag = tagName;
            }

            index = tagEnd + 1;
        } else {
            index = lt + 1;
        }
    }

    return count;
}

/**
 * @summary Executes a single non-redirect-following HTTP GET probe and normalizes status, headers, and body.
 * @param {String} url
 * @param {Object} options
 * @param {Function} options.fetchFn
 * @param {Object<String, String>} [options.headers={}]
 * @param {Number} options.timeoutMs
 * @returns {Promise<{body: String, contentType: String, error: (String|null), lastModified: String, status: (Number|null), vary: String, xRobotsTag: String}>}
 */
async function probeUrl(url, {fetchFn, headers={}, timeoutMs}) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer      = controller && Number.isFinite(timeoutMs) && timeoutMs > 0
        ? setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs)
        : null;

    if (timer?.unref) {
        timer.unref();
    }

    try {
        const response = await fetchFn(url, {
            headers,
            redirect: 'manual',
            ...(controller && {signal: controller.signal})
        });
        const body = await response.text();

        return {
            body,
            contentType : response.headers.get('content-type') || '',
            error       : null,
            lastModified: response.headers.get('last-modified') || '',
            status      : response.status,
            vary        : response.headers.get('vary') || '',
            xRobotsTag  : response.headers.get('x-robots-tag') || ''
        };
    } catch (error) {
        return {
            body        : '',
            contentType : '',
            error       : error?.message || String(error),
            lastModified: '',
            status      : null,
            vary        : '',
            xRobotsTag  : ''
        };
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
}

/**
 * @summary Parses an HTTP `Last-Modified` header into an ISO-8601 UTC timestamp without milliseconds.
 * @param {String} [headerValue='']
 * @returns {String|null}
 */
function parseLastModified(headerValue='') {
    if (!headerValue) {
        return null;
    }

    const ms = Date.parse(headerValue);

    return Number.isNaN(ms) ? null : new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * @summary Computes whole minutes elapsed between `changedAt` and `lastModified`, or `null` when either is missing/invalid.
 * @param {String|null} lastModified
 * @param {String|Number|Date|null} [changedAt=null]
 * @returns {Number|null}
 */
function computeMinutesAfterChange(lastModified, changedAt=null) {
    if (!lastModified || changedAt === null || changedAt === undefined || changedAt === '') {
        return null;
    }

    const observedMs = Date.parse(lastModified);
    const changedMs  = typeof changedAt === 'number'
        ? (Number.isFinite(changedAt) ? changedAt : NaN)
        : changedAt instanceof Date
            ? changedAt.getTime()
            : Date.parse(String(changedAt));

    if (Number.isNaN(observedMs) || Number.isNaN(changedMs)) {
        return null;
    }

    return Math.round((observedMs - changedMs) / 60_000);
}

/**
 * @summary Collapses runs of whitespace and trims a string.
 * @param {String} [value='']
 * @returns {String}
 */
function normalizeText(value='') {
    return String(value).replace(/\s+/g, ' ').trim();
}

/**
 * @summary Truncates a mismatch snippet to a single readable line.
 * @param {String} [value='']
 * @returns {String}
 */
function truncateSnippet(value='') {
    const clean = normalizeText(value);

    return clean.length > MISSING_SNIPPET_MAX
        ? `${clean.slice(0, MISSING_SNIPPET_MAX - 1)}…`
        : clean;
}

/**
 * @summary Normalizes CRLF line endings and trailing whitespace for exact Markdown comparison.
 * @param {String} [text='']
 * @returns {String}
 */
function normalizeMarkdown(text='') {
    return String(text).replace(/\r\n/g, '\n').trimEnd();
}

/**
 * @summary Normalizes an `href` so Portal SSR `/dist/production/` rewrites on `expectedOrigin` compare equal.
 * @param {String} [href='']
 * @param {String} [expectedOrigin='https://neomjs.com']
 * @returns {String}
 */
function normalizeHref(href='', expectedOrigin='https://neomjs.com') {
    const trimmed = String(href).trim();
    const origin  = expectedOrigin.replace(/\/+$/, '');

    if (trimmed.startsWith(`${origin}/dist/production/`)) {
        return `/${trimmed.slice(`${origin}/dist/production/`.length)}`;
    }

    if (trimmed.startsWith(`${origin}/`)) {
        return trimmed.slice(origin.length);
    }

    return trimmed;
}

/**
 * @summary Validates a relative path from Portal config or `releases.json` against path traversal.
 * @param {String} [relPath='']
 * @param {Object} [options={}]
 * @param {Boolean} [options.requireMarkdown=false]
 * @returns {Boolean}
 */
function isSafeRelativePath(relPath='', {requireMarkdown=false}={}) {
    if (typeof relPath !== 'string' || !relPath || relPath.startsWith('/') || relPath.includes('\\')) {
        return false;
    }

    if (requireMarkdown && !relPath.endsWith('.md')) {
        return false;
    }

    const segments = relPath.replace(/\/+$/, '').split('/');

    return segments.length > 0 && segments.every(segment => segment && segment !== '.' && segment !== '..');
}

/**
 * @summary Detects decorative icon `<i>` elements (e.g. FontAwesome or `aria-hidden="true"`) while preserving
 * visible italic prose and links.
 * @param {Object} node
 * @returns {Boolean}
 */
function isDecorativeIcon(node) {
    if (node?.tagName !== 'i') {
        return false;
    }

    const ariaHidden = node.attrs?.find(attr => attr.name === 'aria-hidden')?.value;
    const classAttr  = node.attrs?.find(attr => attr.name === 'class')?.value || '';
    const classes    = classAttr.trim().split(/\s+/).filter(Boolean);

    return ariaHidden === 'true' || (classes.length > 0 && classes.every(cls => FA_ICON_CLASS_RE.test(cls)));
}

/**
 * @summary Returns plain text inside a `parse5` node, skipping comments, raw/SVG tags, and decorative icons.
 * @param {Object} node
 * @returns {String}
 */
function collectNodeText(node) {
    if (!node || node.nodeName === '#comment' || RELEASE_SKIP_TAGS.has(node.tagName) || isDecorativeIcon(node)) {
        return '';
    }

    if (node.nodeName === '#text') {
        return node.value || '';
    }

    return (node.childNodes || []).map(collectNodeText).join('');
}

/**
 * @summary Finds the first element matching `tagName` in a `parse5` AST.
 * @param {Object} node
 * @param {String} tagName
 * @returns {Object|null}
 */
function findElement(node, tagName) {
    if (!node) {
        return null;
    }

    if (node.tagName === tagName) {
        return node;
    }

    for (const child of node.childNodes || []) {
        const match = findElement(child, tagName);

        if (match) {
            return match;
        }
    }

    return null;
}

/**
 * @summary Finds decoded `<meta name="<name>" content="...">` text via `parse5`.
 * @param {Object} node
 * @param {String} name
 * @returns {String|null}
 */
function findMetaContent(node, name) {
    if (!node) {
        return null;
    }

    if (node.tagName === 'meta') {
        const nameAttr    = node.attrs?.find(attr => attr.name === 'name')?.value || '';
        const contentAttr = node.attrs?.find(attr => attr.name === 'content')?.value;

        if (nameAttr.toLowerCase() === name.toLowerCase() && contentAttr !== undefined) {
            return normalizeText(contentAttr);
        }
    }

    for (const child of node.childNodes || []) {
        const match = findMetaContent(child, name);

        if (match !== null) {
            return match;
        }
    }

    return null;
}

/**
 * @summary Detects the SSR-synthesized `<details><summary>Frontmatter</summary>...</details>` metadata block.
 * @param {Object} node
 * @returns {Boolean}
 */
function isFrontmatterDetails(node) {
    if (node?.tagName !== 'details') {
        return false;
    }

    const summary = (node.childNodes || []).find(child => child.tagName === 'summary');

    return Boolean(summary && normalizeText(collectNodeText(summary)).toLowerCase() === 'frontmatter');
}

/**
 * @summary Checks whether a `parse5` node contains any nested block-level release-note tag.
 * @param {Object} node
 * @returns {Boolean}
 */
function hasChildBlock(node) {
    return (node.childNodes || []).some(child => RELEASE_BLOCK_TAGS.has(child.tagName) || (child.tagName && hasChildBlock(child)));
}

/**
 * @summary Collects normalized `<a href>` destinations in document order within a `parse5` subtree.
 * @param {Object} node
 * @param {String} expectedOrigin
 * @param {String[]} [out=[]]
 * @returns {String[]}
 */
function collectNodeLinks(node, expectedOrigin, out=[]) {
    if (!node || RELEASE_SKIP_TAGS.has(node.tagName) || isDecorativeIcon(node)) {
        return out;
    }

    if (node.tagName === 'a') {
        const href = node.attrs?.find(attr => attr.name === 'href')?.value;

        if (href) {
            out.push(normalizeHref(href, expectedOrigin));
        }
    }

    for (const child of node.childNodes || []) {
        collectNodeLinks(child, expectedOrigin, out);
    }

    return out;
}

/**
 * @summary Extracts ordered semantic units (block text and link destinations) from a `parse5` AST subtree.
 * @param {Object} root
 * @param {String} expectedOrigin
 * @returns {Array<{tag: String, text: String}>}
 */
function extractReleaseContentUnits(root, expectedOrigin) {
    const units = [];

    const walk = node => {
        if (!node || node.nodeName === '#comment' || RELEASE_SKIP_TAGS.has(node.tagName) || isDecorativeIcon(node) || isFrontmatterDetails(node)) {
            return;
        }

        if (RELEASE_BLOCK_TAGS.has(node.tagName)) {
            if (!hasChildBlock(node)) {
                const text = normalizeText(collectNodeText(node));

                if (text) {
                    units.push({tag: node.tagName, text});
                }
                for (const href of collectNodeLinks(node, expectedOrigin)) {
                    units.push({tag: 'a', text: href});
                }
                return;
            }

            let inlineBuf       = '';
            const pendingLinks  = [];
            const flushInline   = () => {
                const text = normalizeText(inlineBuf);

                if (text) {
                    units.push({tag: node.tagName, text});
                }
                inlineBuf = '';
                for (const href of pendingLinks.splice(0)) {
                    units.push({tag: 'a', text: href});
                }
            };

            for (const child of node.childNodes || []) {
                if (RELEASE_BLOCK_TAGS.has(child.tagName) || (child.tagName && hasChildBlock(child))) {
                    flushInline();
                    walk(child);
                } else {
                    inlineBuf += collectNodeText(child);
                    collectNodeLinks(child, expectedOrigin, pendingLinks);
                }
            }
            flushInline();
            return;
        }

        // Preserve standalone links outside block wrappers (e.g. gallery-book fallback cards)
        if (node.tagName === 'a') {
            const href = node.attrs?.find(attr => attr.name === 'href')?.value;

            if (href) {
                units.push({tag: 'a', text: normalizeHref(href, expectedOrigin)});
            }
            return;
        }

        for (const child of node.childNodes || []) {
            walk(child);
        }
    };

    walk(root);

    return units;
}

/**
 * @summary Compares expected release-note Markdown against the live Markdown served to people.
 * @param {String} expectedMarkdown
 * @param {String} actualMarkdown
 * @returns {{missing: (String|null), state: String}}
 */
function comparePeopleMarkdown(expectedMarkdown, actualMarkdown) {
    const expected = normalizeMarkdown(expectedMarkdown);
    const actual   = normalizeMarkdown(actualMarkdown);

    if (expected === actual) {
        return {missing: null, state: 'current'};
    }

    const expectedLines = expected.split('\n');
    const actualLines   = actual.split('\n');
    const actualSet     = new Set(actualLines.map(line => line.trim()).filter(Boolean));
    const missingLine   = expectedLines.find(line => {
        const trimmed = line.trim();
        return trimmed && !actualSet.has(trimmed);
    });

    if (missingLine) {
        return {missing: truncateSnippet(missingLine), state: 'old'};
    }

    const firstDiff = expectedLines.find((line, index) => line !== actualLines[index]);

    return {
        missing: firstDiff ? truncateSnippet(firstDiff) : null,
        state  : 'old'
    };
}

/**
 * @summary Compares expected release-note Markdown (frontmatter + rendered `<article>` units in order)
 * against the Googlebot SSR HTML document.
 * @param {String} expectedMarkdown
 * @param {String} actualHtml
 * @param {String} expectedOrigin
 * @returns {{missing: (String|null), state: String}}
 */
function compareCrawlerHtml(expectedMarkdown, actualHtml, expectedOrigin) {
    const document = parse(String(actualHtml));
    const article  = findElement(document, 'article');

    if (!article) {
        return {missing: null, state: 'unknown'};
    }

    let content, data;

    try {
        ({content, data} = matter(String(expectedMarkdown)));
    } catch {
        return {missing: null, state: 'unknown'};
    }

    if (typeof data?.name === 'string' && data.name.trim()) {
        const headNode    = findElement(document, 'head') || document;
        const titleNode   = findElement(headNode, 'title');
        const actualTitle = titleNode ? normalizeText(collectNodeText(titleNode)) : '';
        const wantedTitle = normalizeText(data.name);

        if (actualTitle !== wantedTitle) {
            return {missing: truncateSnippet(wantedTitle), state: 'old'};
        }
    }

    if (typeof data?.description === 'string' && data.description.trim()) {
        const actualDesc = findMetaContent(document, 'description') || '';
        const wantedDesc = normalizeText(data.description);

        if (actualDesc !== wantedDesc) {
            return {missing: truncateSnippet(wantedDesc), state: 'old'};
        }
    }

    const expectedUnits = extractReleaseContentUnits(parseFragment(marked.parse(content)), expectedOrigin);
    const actualUnits   = extractReleaseContentUnits(article, expectedOrigin);

    const isExactMatch = expectedUnits.length === actualUnits.length &&
        expectedUnits.every((unit, index) => unit.tag === actualUnits[index].tag && unit.text === actualUnits[index].text);

    if (isExactMatch) {
        return {missing: null, state: 'current'};
    }

    const actualKeys  = new Set(actualUnits.map(unit => `${unit.tag}|${unit.text}`));
    const missingUnit = expectedUnits.find(unit => !actualKeys.has(`${unit.tag}|${unit.text}`));

    if (missingUnit) {
        return {missing: truncateSnippet(missingUnit.text), state: 'old'};
    }

    const firstDiff = expectedUnits.find((unit, index) => {
        const actual = actualUnits[index];
        return !actual || unit.tag !== actual.tag || unit.text !== actual.text;
    });

    return {
        missing: firstDiff ? truncateSnippet(firstDiff.text) : null,
        state  : 'old'
    };
}

/**
 * @summary Formats one release-clock entry (`people` or `crawlers`) for human-readable CLI output.
 * @param {String} label
 * @param {{lastModified: (String|null), minutesAfterChange: (Number|null), missing: (String|null), state: String}} entry
 * @returns {String}
 */
export function formatReleaseClockLine(label, entry) {
    const parts = [`${label.padEnd(10)}${entry.state.padEnd(7)}`];

    if (entry.lastModified) {
        const prefix = entry.state === 'current' ? 'since ' : 'from  ';
        parts.push(`${prefix}${entry.lastModified}`);
    }

    if (entry.minutesAfterChange !== null && entry.minutesAfterChange !== undefined) {
        const sign    = entry.minutesAfterChange < 0 ? '-' : '';
        const abs     = Math.abs(entry.minutesAfterChange);
        const hours   = Math.floor(abs / 60);
        const minutes = abs % 60;
        parts.push(`(${sign}${hours} h ${minutes} min after the change)`);
    }

    if (entry.missing) {
        parts.push(`(lacks "${entry.missing}")`);
    }

    return parts.join('   ').trimEnd();
}

/**
 * @summary Builds a normalized clock record with optional `Last-Modified` and elapsed minutes.
 * @param {String} state
 * @param {String|null} lastModified
 * @param {String|Number|Date|null} changedAt
 * @param {String|null} [missing=null]
 * @returns {{lastModified: (String|null), minutesAfterChange: (Number|null), missing: (String|null), state: String}}
 */
function buildClockEntry(state, lastModified, changedAt, missing=null) {
    return {
        lastModified,
        minutesAfterChange: computeMinutesAfterChange(lastModified, changedAt),
        missing,
        state
    };
}

/**
 * @summary Resolves a release note's repository-relative Markdown path from an origin's own
 * `neo-config.json` and `releases.json`, keeping invalid responses distinct from absence.
 * @param {String} originBaseUrl Base URL with trailing slash (deployed site or Pages `main` raw root).
 * @param {String} cleanVersion Version without leading `v`.
 * @param {Object} options
 * @param {Function} options.fetchFn
 * @param {Object<String, String>} options.headers
 * @param {Number} options.timeoutMs
 * @returns {Promise<{path: (String|null), state: String}>}
 */
async function resolveReleasePath(originBaseUrl, cleanVersion, {fetchFn, headers, timeoutMs}) {
    const resolveFromOrigin = routePath => new URL(routePath.replace(/^\/+/, ''), originBaseUrl).toString();
    const [configProbe, releasesProbe] = await Promise.all([
        probeUrl(resolveFromOrigin(PORTAL_CONFIG_PATH),  {fetchFn, headers, timeoutMs}),
        probeUrl(resolveFromOrigin(RELEASES_INDEX_PATH), {fetchFn, headers, timeoutMs})
    ]);

    let releaseNotesBasePath = null;

    if (!configProbe.error && configProbe.status === 200) {
        try {
            const portalConfig = JSON.parse(configProbe.body);
            const rawBasePath  = typeof portalConfig?.releaseNotesBasePath === 'string'
                ? portalConfig.releaseNotesBasePath.trim().replace(/\/?$/, '/')
                : '';

            if (isSafeRelativePath(rawBasePath)) {
                releaseNotesBasePath = rawBasePath;
            }
        } catch {
            releaseNotesBasePath = null;
        }
    }

    if (releasesProbe.error) {
        return {path: null, state: 'unknown'};
    }

    if (releasesProbe.status === 404 || releasesProbe.status === 410) {
        return {path: null, state: 'missing'};
    }

    if (releasesProbe.status !== 200) {
        return {path: null, state: 'unknown'};
    }

    let entries;

    try {
        entries = JSON.parse(releasesProbe.body);
    } catch {
        return {path: null, state: 'unknown'};
    }

    if (!Array.isArray(entries)) {
        return {path: null, state: 'unknown'};
    }

    const match = entries.find(entry => String(entry?.id || '').trim().replace(/^v/, '') === cleanVersion);

    if (!match) {
        return {path: null, state: 'missing'};
    }

    if (!releaseNotesBasePath || !isSafeRelativePath(match.path, {requireMarkdown: true})) {
        return {path: null, state: 'unknown'};
    }

    return {
        path : `${releaseNotesBasePath}${match.path}`,
        state: 'ok'
    };
}

/**
 * @summary Observes whether people (raw release-note Markdown) and crawlers (Googlebot SSR HTML)
 * are serving the expected release note, keeping `unknown` (request/parse failures) distinct from `old`.
 * @param {Object} [options={}]
 * @param {String} options.version Release version (with or without leading `v`, e.g. `'14.3.0'`).
 * @param {String} [options.baseUrl='https://neomjs.com'] Origin serving the site and crawler SSR pages.
 * @param {String|null} [options.wanted=null] Expected release-note Markdown; when omitted, resolved and fetched from `neomjs/pages` `main`.
 * @param {Function} [options.fetchFn=globalThis.fetch] Fetch implementation (injectable for offline tests).
 * @param {Number} [options.timeoutMs=15000] Per-request timeout in milliseconds.
 * @param {String|Number|Date|null} [options.changedAt=null] Optional change timestamp (ISO string, `Date`, or epoch ms) for computing `minutesAfterChange`.
 * @returns {Promise<{crawlers: {lastModified: (String|null), minutesAfterChange: (Number|null), missing: (String|null), state: String}, people: {lastModified: (String|null), minutesAfterChange: (Number|null), missing: (String|null), state: String}}>}
 */
export async function readReleaseClocks(options={}) {
    const {
        baseUrl   = 'https://neomjs.com',
        changedAt = null,
        fetchFn   = globalThis.fetch,
        timeoutMs = 15000,
        version,
        wanted    = null
    } = options;

    const cleanVersion = String(version || '').trim().replace(/^v/, '');

    if (!cleanVersion || !RELEASE_VERSION_RE.test(cleanVersion)) {
        throw new Error(`readReleaseClocks requires a valid release version string, received "${version}".`);
    }

    if (!baseUrl || typeof baseUrl !== 'string') {
        throw new Error('readReleaseClocks requires a non-empty baseUrl string.');
    }

    if (typeof fetchFn !== 'function') {
        throw new Error('readReleaseClocks requires a fetchFn implementation.');
    }

    const normalizedBaseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const expectedOrigin    = new URL(normalizedBaseUrl).origin;
    const resolveTargetUrl  = routePath => new URL(routePath.replace(/^\/+/, ''), normalizedBaseUrl).toString();
    const verifierHeaders   = {'User-Agent': VERIFIER_USER_AGENT};
    const needsPagesWanted  = wanted === null || wanted === undefined;

    const [liveResolution, pagesResolution, crawlerProbe] = await Promise.all([
        resolveReleasePath(normalizedBaseUrl, cleanVersion, {fetchFn, headers: verifierHeaders, timeoutMs}),
        needsPagesWanted
            ? resolveReleasePath(PAGES_RAW_ROOT_URL, cleanVersion, {fetchFn, headers: verifierHeaders, timeoutMs})
            : Promise.resolve(null),
        probeUrl(resolveTargetUrl(`/news/releases/${cleanVersion}`), {fetchFn, headers: GOOGLEBOT_HEADERS, timeoutMs})
    ]);

    let expectedMarkdown = needsPagesWanted ? null : String(wanted);

    const [peopleProbe, wantedProbe] = await Promise.all([
        liveResolution.path
            ? probeUrl(resolveTargetUrl(`/${liveResolution.path}`), {fetchFn, headers: verifierHeaders, timeoutMs})
            : Promise.resolve(null),
        needsPagesWanted && pagesResolution?.path
            ? probeUrl(`${PAGES_RAW_ROOT_URL}${pagesResolution.path}`, {fetchFn, headers: verifierHeaders, timeoutMs})
            : Promise.resolve(null)
    ]);

    if (needsPagesWanted && wantedProbe && !wantedProbe.error && wantedProbe.status === 200) {
        expectedMarkdown = wantedProbe.body;
    }

    let people;

    if (!peopleProbe) {
        people = buildClockEntry(liveResolution.state, null, changedAt);
    } else {
        const lastModified = parseLastModified(peopleProbe.lastModified);
        const isHtmlShell  = /text\/html/i.test(peopleProbe.contentType) && /^\s*<!doctype\s+html/i.test(peopleProbe.body);

        if (peopleProbe.error) {
            people = buildClockEntry('unknown', null, changedAt);
        } else if (peopleProbe.status === 404 || peopleProbe.status === 410 || (peopleProbe.status === 200 && isHtmlShell)) {
            people = buildClockEntry('missing', lastModified, changedAt);
        } else if (peopleProbe.status !== 200 || expectedMarkdown === null) {
            people = buildClockEntry('unknown', lastModified, changedAt);
        } else {
            const diff = comparePeopleMarkdown(expectedMarkdown, peopleProbe.body);
            people     = buildClockEntry(diff.state, lastModified, changedAt, diff.missing);
        }
    }

    let crawlers;
    const crawlerLastModified = parseLastModified(crawlerProbe.lastModified);

    if (crawlerProbe.error) {
        crawlers = buildClockEntry('unknown', null, changedAt);
    } else if (crawlerProbe.status === 404 || crawlerProbe.status === 410) {
        crawlers = buildClockEntry('missing', crawlerLastModified, changedAt);
    } else if (crawlerProbe.status !== 200 || !/text\/html/i.test(crawlerProbe.contentType) || expectedMarkdown === null) {
        crawlers = buildClockEntry('unknown', crawlerLastModified, changedAt);
    } else {
        const diff = compareCrawlerHtml(expectedMarkdown, crawlerProbe.body, expectedOrigin);
        crawlers   = buildClockEntry(diff.state, crawlerLastModified, changedAt, diff.missing);
    }

    return {crawlers, people};
}

/**
 * @summary Probes a live Neo.mjs origin across `robots.txt`, `sitemap*.xml`, `llms*.txt`, `Googlebot` SSR
 * routes, and Markdown twins, throwing a consolidated `Error` when any check fails.
 * @param {Object} [options={}]
 * @param {String} [options.baseUrl='https://neomjs.com']
 * @param {String|null} [options.expectedCanonicalOrigin=null]
 * @param {String|null} [options.expectedOrigin=null]
 * @param {Function} [options.fetchFn=globalThis.fetch]
 * @param {Boolean} [options.requireMarkdownTwins=true]
 * @param {String} [options.sampleArchiveTicketRoute='/news/tickets/20671']
 * @param {String} [options.sampleLearnRoute='/learn/benefits/Introduction']
 * @param {Number} [options.timeoutMs=15000]
 * @returns {Promise<{baseUrl: String, checks: Array<{errors: String[], id: String, passed: Boolean, status: (Number|null), url: String}>, expectedOrigin: String, passed: Boolean}>}
 */
export async function verifyLiveSeoSurface(options={}) {
    const {
        baseUrl                  = 'https://neomjs.com',
        expectedCanonicalOrigin  = options.expectedOrigin || null,
        fetchFn                  = globalThis.fetch,
        requireMarkdownTwins     = true,
        sampleArchiveTicketRoute = '/news/tickets/20671',
        sampleLearnRoute         = '/learn/benefits/Introduction',
        timeoutMs                = 15000
    } = options;

    if (!baseUrl || typeof baseUrl !== 'string') {
        throw new Error('verifyLiveSeoSurface requires a non-empty baseUrl string.');
    }

    if (typeof fetchFn !== 'function') {
        throw new Error('verifyLiveSeoSurface requires a fetchFn implementation.');
    }

    const normalizedBaseUrl  = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const expectedOrigin     = new URL(expectedCanonicalOrigin || normalizedBaseUrl).origin;
    const learnRoute         = sampleLearnRoute.startsWith('/') ? sampleLearnRoute : `/${sampleLearnRoute}`;
    const archiveTicketRoute = sampleArchiveTicketRoute.startsWith('/') ? sampleArchiveTicketRoute : `/${sampleArchiveTicketRoute}`;
    const resolveTargetUrl   = routePath => routePath === '/'
        ? new URL('/', normalizedBaseUrl).toString()
        : new URL(routePath.replace(/^\/+/, ''), normalizedBaseUrl).toString();

    const runCheck = async (id, url, headers, evaluateFn) => {
        const probe  = await probeUrl(url, {fetchFn, headers, timeoutMs});
        const errors = [];

        if (probe.error) {
            errors.push(`request failed (${probe.error})`);
        } else {
            if (probe.status !== 200) {
                errors.push(`expected HTTP 200, received ${probe.status}`);
            }
            evaluateFn(probe, errors);
        }

        return {
            errors,
            id,
            passed: errors.length === 0,
            status: probe.status,
            url
        };
    };

    const googlebotHeaders = GOOGLEBOT_HEADERS;

    const checkPromises = [
        runCheck('robots.txt', resolveTargetUrl('/robots.txt'), {'User-Agent': VERIFIER_USER_AGENT}, (probe, errors) => {
            errors.push(...validateRobotsTxt(probe.body, {baseUrl: normalizedBaseUrl, expectedOrigin}));
        }),

        runCheck('sitemap.xml', resolveTargetUrl('/sitemap.xml'), {'User-Agent': VERIFIER_USER_AGENT}, (probe, errors) => {
            errors.push(...validateSitemapIndexXml(probe.body, {baseUrl: expectedOrigin}));
        }),

        runCheck('sitemap-core.xml', resolveTargetUrl('/sitemap-core.xml'), {'User-Agent': VERIFIER_USER_AGENT}, (probe, errors) => {
            errors.push(...validateUrlsetXml(probe.body, 'sitemap-core.xml'));
        }),

        runCheck('sitemap-discussions.xml', resolveTargetUrl('/sitemap-discussions.xml'), {'User-Agent': VERIFIER_USER_AGENT}, (probe, errors) => {
            errors.push(...validateUrlsetXml(probe.body, 'sitemap-discussions.xml'));
        }),

        runCheck('llms.txt', resolveTargetUrl('/llms.txt'), {'User-Agent': VERIFIER_USER_AGENT}, (probe, errors) => {
            errors.push(...validateLlmsTxtContent(probe.body, {maxBytes: LLMS_TXT_MAX_BYTES, requireAtlasLinks: true}));
        }),

        runCheck('llms-full.txt', resolveTargetUrl('/llms-full.txt'), {'User-Agent': VERIFIER_USER_AGENT}, (probe, errors) => {
            if (!probe.body.trim()) {
                errors.push('llms-full.txt body is empty');
            }
        }),

        runCheck('googlebot-home', resolveTargetUrl('/'), googlebotHeaders, (probe, errors) => {
            const canonical = extractCanonicalHref(probe.body);
            const h1Count   = countHtmlH1Tags(probe.body);

            if (!/text\/html/i.test(probe.contentType)) {
                errors.push(`expected content-type text/html, received "${probe.contentType}"`);
            }
            if (canonical !== `${expectedOrigin}/`) {
                errors.push(`expected canonical "${expectedOrigin}/", received "${canonical}"`);
            }
            if (!hasNamedJsonLd(probe.body, 'neo-organism')) {
                errors.push('missing valid data-schema-name="neo-organism" JSON-LD');
            }
            if (h1Count > 1) {
                errors.push(`expected <= 1 <h1> tag, found ${h1Count}`);
            }
        }),

        runCheck('googlebot-learn', resolveTargetUrl(learnRoute), googlebotHeaders, (probe, errors) => {
            const title       = /<title>([\s\S]*?)<\/title>/i.exec(probe.body)?.[1]?.replace(/\s+/g, ' ')?.trim() || '';
            const description = extractMetaContent(probe.body, 'description') || '';
            const canonical   = extractCanonicalHref(probe.body);

            if (!/text\/html/i.test(probe.contentType)) {
                errors.push(`expected content-type text/html, received "${probe.contentType}"`);
            }
            if (!title || title === 'Neo.mjs') {
                errors.push(`expected route-specific <title>, received "${title}"`);
            }
            if (!description) {
                errors.push('missing non-empty <meta name="description">');
            }
            if (canonical !== `${expectedOrigin}${learnRoute}`) {
                errors.push(`expected canonical "${expectedOrigin}${learnRoute}", received "${canonical}"`);
            }
            if (!hasNamedJsonLd(probe.body, 'neo-route')) {
                errors.push('missing valid data-schema-name="neo-route" JSON-LD');
            }
        }),

        runCheck('googlebot-archive-ticket', resolveTargetUrl(archiveTicketRoute), googlebotHeaders, (probe, errors) => {
            if (!/\bnoindex\b/i.test(probe.xRobotsTag)) {
                errors.push(`expected X-Robots-Tag header to include noindex, received "${probe.xRobotsTag}"`);
            }
        })
    ];

    if (requireMarkdownTwins !== false) {
        checkPromises.push(
            runCheck(
                'markdown-accept-learn',
                resolveTargetUrl(learnRoute),
                {Accept: 'text/markdown, text/html;q=0.8', 'User-Agent': VERIFIER_USER_AGENT},
                (probe, errors) => {
                    if (!/text\/markdown/i.test(probe.contentType)) {
                        errors.push(`expected content-type text/markdown, received "${probe.contentType}"`);
                    }
                    if (!/\baccept\b/i.test(probe.vary)) {
                        errors.push(`expected Vary header to include Accept, received "${probe.vary}"`);
                    }
                    if (!probe.body.trim() || /^\s*<!doctype\s+html/i.test(probe.body)) {
                        errors.push('expected non-HTML Markdown body');
                    }
                }
            ),

            runCheck(
                'markdown-dotmd-learn',
                resolveTargetUrl(`${learnRoute}.md`),
                {'User-Agent': VERIFIER_USER_AGENT},
                (probe, errors) => {
                    if (!/text\/markdown/i.test(probe.contentType)) {
                        errors.push(`expected content-type text/markdown, received "${probe.contentType}"`);
                    }
                    if (!/\baccept\b/i.test(probe.vary)) {
                        errors.push(`expected Vary header to include Accept, received "${probe.vary}"`);
                    }
                    if (!probe.body.trim() || /^\s*<!doctype\s+html/i.test(probe.body)) {
                        errors.push('expected non-HTML Markdown body');
                    }
                }
            ),

            runCheck(
                'markdown-accept-archive-ticket',
                resolveTargetUrl(archiveTicketRoute),
                {Accept: 'text/markdown', 'User-Agent': VERIFIER_USER_AGENT},
                (probe, errors) => {
                    if (!/text\/markdown/i.test(probe.contentType)) {
                        errors.push(`expected content-type text/markdown, received "${probe.contentType}"`);
                    }
                    if (!/\bnoindex\b/i.test(probe.xRobotsTag)) {
                        errors.push(`expected X-Robots-Tag header to include noindex, received "${probe.xRobotsTag}"`);
                    }
                }
            )
        );
    }

    const checks       = await Promise.all(checkPromises);
    const failedChecks = checks.filter(check => !check.passed);

    if (failedChecks.length > 0) {
        const error = new Error(
            `Live SEO verification failed (${failedChecks.length}/${checks.length} checks failed):\n` +
            failedChecks.map(check => `- [${check.id}] ${check.url}: ${check.errors.join('; ')}`).join('\n')
        );
        error.baseUrl        = baseUrl;
        error.checks         = checks;
        error.expectedOrigin = expectedOrigin;
        throw error;
    }

    return {
        baseUrl,
        checks,
        expectedOrigin,
        passed: true
    };
}

/**
 * @summary CLI entrypoint for probing a live or staging Neo.mjs origin.
 * @returns {Promise<void>}
 */
async function runCli() {
    const program = new Command();

    program
        .name('verify-live-seo')
        .description('Verifies live robots.txt, sitemaps, llms*.txt, Googlebot SSR metadata, and Markdown twins.')
        .option('--base-url <url>',        'Origin to probe (default: https://neomjs.com)', sanitizeInput)
        .option('--expected-origin <url>', 'Expected canonical origin when probing staging/local ports', sanitizeInput)
        .option('--release <version>',     'Report freshness clocks for people and crawlers for a release version', sanitizeInput)
        .option('--wanted-file <path>',    'Local release-note Markdown file to compare against (with --release)', sanitizeInput)
        .option('--skip-markdown-twins',   'Skip Accept: text/markdown and .md twin checks', false)
        .option('--json',                  'Emit JSON check report', false);

    program.parse(process.argv);

    const opts                 = program.opts();
    const baseUrl              = opts.baseUrl || 'https://neomjs.com';
    const requireMarkdownTwins = !opts.skipMarkdownTwins;

    if (opts.release) {
        try {
            const wanted = opts.wantedFile ? await readFile(opts.wantedFile, 'utf8') : null;
            const clocks = await readReleaseClocks({baseUrl, version: opts.release, wanted});

            if (opts.json) {
                console.log(JSON.stringify(clocks, null, 2));
            } else {
                console.log(formatReleaseClockLine('people',   clocks.people));
                console.log(formatReleaseClockLine('crawlers', clocks.crawlers));
            }

            if (clocks.people.state !== 'current' || clocks.crawlers.state !== 'current') {
                process.exitCode = 1;
            }
        } catch (error) {
            if (opts.json) {
                console.log(JSON.stringify({error: error.message || String(error)}, null, 2));
            } else {
                console.error(error.message || error);
            }
            process.exitCode = 1;
        }
        return;
    }

    try {
        const result = await verifyLiveSeoSurface({
            baseUrl,
            expectedCanonicalOrigin: opts.expectedOrigin || null,
            requireMarkdownTwins
        });

        if (opts.json) {
            console.log(JSON.stringify(result, null, 2));
        } else {
            console.log(
                `Live SEO verification passed: baseUrl=${result.baseUrl}, ` +
                `checks=${result.checks.length}/${result.checks.length} green`
            );
        }
    } catch (error) {
        if (opts.json) {
            console.log(JSON.stringify({
                baseUrl,
                checks: error.checks || [],
                error : error.message,
                passed: false
            }, null, 2));
        } else {
            console.error(error.message || error);
        }
        process.exitCode = 1;
    }
}

if (isEntryModule(import.meta.url)) {
    runCli();
}

export default verifyLiveSeoSurface;
