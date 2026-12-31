import {test, expect} from '@playwright/test';
import {execFile}     from 'node:child_process';
import fs             from 'node:fs/promises';
import http           from 'node:http';
import os             from 'node:os';
import path           from 'node:path';
import {promisify}    from 'node:util';
import verifyLiveSeoSurface, {
    countHtmlH1Tags,
    formatReleaseClockLine,
    readReleaseClocks
} from '../../../../../../buildScripts/docs/seo/verifyLive.mjs';

const execFileAsync = promisify(execFile);
const CLI_PATH      = path.resolve(process.cwd(), 'buildScripts/docs/seo/verifyLive.mjs');

/**
 * @summary Verifies live HTTP SEO and agent-discovery surface probing against a local `node:http` fixture server.
 */
test.describe('buildScripts/docs/seo/verifyLive.mjs (#20999)', () => {
    let baseUrl, server, state;

    /**
     * @returns {Object}
     */
    function createDefaultState() {
        return {
            archiveNoindexHeader      : true,
            canonicalOrigin           : null,
            includeArchiveInIndex     : false,
            includeDiscussionsInIndex : true,
            includeNeoRouteJsonLd     : true,
            includeRobotsContentSignal: true,
            llmsExtraLine             : null,
            markdownTwinsEnabled      : true,
            robotsContentSignalLine   : 'Content-Signal: search=yes, ai-input=yes'
        };
    }

    test.beforeEach(async () => {
        state  = createDefaultState();
        server = http.createServer((req, res) => {
            const url           = new URL(req.url, baseUrl);
            const origin        = state.canonicalOrigin || baseUrl;
            const accept        = String(req.headers.accept || '');
            const wantsMarkdown = accept.includes('text/markdown');

            if (url.pathname === '/robots.txt') {
                const lines = [
                    'User-agent: *',
                    'Allow: /',
                    ...(state.includeRobotsContentSignal
                        ? [state.robotsContentSignalLine]
                        : []),
                    '',
                    `Sitemap: ${origin}/sitemap.xml`
                ];
                res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8'});
                res.end(`${lines.join('\n')}\n`);
                return;
            }

            if (url.pathname === '/sitemap.xml') {
                const entries = [
                    `  <sitemap><loc>${origin}/sitemap-core.xml</loc></sitemap>`,
                    ...(state.includeDiscussionsInIndex
                        ? [`  <sitemap><loc>${origin}/sitemap-discussions.xml</loc></sitemap>`]
                        : []),
                    ...(state.includeArchiveInIndex
                        ? [`  <sitemap><loc>${origin}/sitemap-archive.xml</loc></sitemap>`]
                        : [])
                ];
                res.writeHead(200, {'Content-Type': 'application/xml; charset=utf-8'});
                res.end([
                    '<?xml version="1.0" encoding="UTF-8"?>',
                    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
                    ...entries,
                    '</sitemapindex>'
                ].join('\n'));
                return;
            }

            if (url.pathname === '/sitemap-core.xml') {
                res.writeHead(200, {'Content-Type': 'application/xml; charset=utf-8'});
                res.end([
                    '<?xml version="1.0" encoding="UTF-8"?>',
                    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
                    `  <url><loc>${origin}/</loc></url>`,
                    `  <url><loc>${origin}/learn/benefits/Introduction</loc></url>`,
                    '</urlset>'
                ].join('\n'));
                return;
            }

            if (url.pathname === '/sitemap-discussions.xml') {
                res.writeHead(200, {'Content-Type': 'application/xml; charset=utf-8'});
                res.end([
                    '<?xml version="1.0" encoding="UTF-8"?>',
                    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
                    `  <url><loc>${origin}/news/discussions/19733</loc></url>`,
                    '</urlset>'
                ].join('\n'));
                return;
            }

            if (url.pathname === '/llms.txt') {
                res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8'});
                res.end([
                    '# Neo.mjs: An Agent Institution',
                    '',
                    `- [Introduction](${origin}/raw/learn/benefits/Introduction.md)`,
                    ...(state.llmsExtraLine ? [state.llmsExtraLine] : []),
                    '',
                    '## Optional',
                    `- [Full Atlas](${origin}/llms-full.txt)`,
                    `- [Complete Corpus](${origin}/llms-all.txt)`
                ].join('\n'));
                return;
            }

            if (url.pathname === '/llms-full.txt') {
                res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8'});
                res.end('# Neo.mjs: Full Documentation Atlas\n\nPersistent AI maintainers.\n');
                return;
            }

            if (url.pathname === '/') {
                res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
                res.end([
                    '<!DOCTYPE html>',
                    '<html><head>',
                    '<title>Neo.mjs - An Agent Institution</title>',
                    '<meta name="description" content="Persistent AI maintainers and multi-threaded UI engine.">',
                    `<link rel="canonical" href="${origin}/">`,
                    '<script type="application/ld+json" data-schema-name="neo-organism">',
                    '{"@context":"https://schema.org","@type":"WebSite","name":"Neo.mjs"}',
                    '</script>',
                    '</head><body><h1>Neo.mjs</h1></body></html>'
                ].join('\n'));
                return;
            }

            if (url.pathname === '/learn/benefits/Introduction.md') {
                if (!state.markdownTwinsEnabled) {
                    res.writeHead(302, {
                        'Content-Type': 'text/html; charset=utf-8',
                        Location      : '/#/learn/benefits/Introduction'
                    });
                    res.end('<!DOCTYPE html><html><body>Redirecting</body></html>');
                    return;
                }

                res.writeHead(200, {
                    'Content-Type': 'text/markdown; charset=utf-8',
                    Vary          : 'Accept'
                });
                res.end('# What Is Neo.mjs?\n\nPersistent AI maintainers and multi-threaded UI runtime.\n');
                return;
            }

            if (url.pathname === '/learn/benefits/Introduction') {
                if (wantsMarkdown) {
                    if (!state.markdownTwinsEnabled) {
                        res.writeHead(302, {
                            'Content-Type': 'text/html; charset=utf-8',
                            Location      : '/#/learn/benefits/Introduction'
                        });
                        res.end('<!DOCTYPE html><html><body>Redirecting</body></html>');
                        return;
                    }

                    res.writeHead(200, {
                        'Content-Type': 'text/markdown; charset=utf-8',
                        Vary          : 'Accept'
                    });
                    res.end('# What Is Neo.mjs?\n\nPersistent AI maintainers and multi-threaded UI runtime.\n');
                    return;
                }

                res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
                res.end([
                    '<!DOCTYPE html>',
                    '<html><head>',
                    '<title>What Is Neo.mjs? | Neo.mjs</title>',
                    '<meta name="description" content="Persistent AI maintainers and multi-threaded UI runtime.">',
                    `<link rel="canonical" href="${origin}/learn/benefits/Introduction">`,
                    ...(state.includeNeoRouteJsonLd
                        ? [
                            '<script type="application/ld+json" data-schema-name="neo-route">',
                            '{"@context":"https://schema.org","@type":"TechArticle","headline":"What Is Neo.mjs?"}',
                            '</script>'
                        ]
                        : []),
                    '</head><body><h1>What Is Neo.mjs?</h1></body></html>'
                ].join('\n'));
                return;
            }

            if (url.pathname === '/news/tickets/20671') {
                const robotsHeader = state.archiveNoindexHeader
                    ? {'X-Robots-Tag': 'noindex, follow'}
                    : {};

                if (wantsMarkdown) {
                    if (!state.markdownTwinsEnabled) {
                        res.writeHead(200, {
                            'Content-Type': 'text/html; charset=utf-8',
                            ...robotsHeader
                        });
                        res.end('<!DOCTYPE html><html><body>SPA fallback</body></html>');
                        return;
                    }

                    res.writeHead(200, {
                        'Content-Type': 'text/markdown; charset=utf-8',
                        Vary          : 'Accept',
                        ...robotsHeader
                    });
                    res.end('# Ticket #20671\n\nGooglebot & Agent Discovery epic.\n');
                    return;
                }

                res.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8',
                    ...robotsHeader
                });
                res.end('<!DOCTYPE html><html><head><title>Ticket #20671 | Neo.mjs</title></head><body><h1>Ticket #20671</h1></body></html>');
                return;
            }

            res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
            res.end('Not Found');
        });

        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        baseUrl       = `http://127.0.0.1:${address.port}`;
    });

    test.afterEach(async () => {
        if (server) {
            await new Promise(resolve => server.close(resolve));
        }
    });

    test('passes when robots.txt, sitemaps, llms*.txt, Googlebot SSR, and Markdown twins all conform', async () => {
        const result = await verifyLiveSeoSurface({
            baseUrl,
            requireMarkdownTwins: true
        });

        expect(result.passed).toBe(true);
        expect(result.baseUrl).toBe(baseUrl);
        expect(result.checks).toHaveLength(12);
        expect(result.checks.every(check => check.passed)).toBe(true);

        state.canonicalOrigin = 'https://neomjs.com';
        const stagingResult = await verifyLiveSeoSurface({
            baseUrl,
            expectedCanonicalOrigin: 'https://neomjs.com',
            requireMarkdownTwins   : true
        });
        expect(stagingResult.passed).toBe(true);
        expect(stagingResult.expectedOrigin).toBe('https://neomjs.com');
    });

    test('fails closed on missing Content-Signal, sitemap/llms.txt leaks, missing JSON-LD/noindex, and missing Markdown twins', async () => {
        // (a) robots.txt missing Content-Signal or carrying unapproved ai-train=yes
        state = {...createDefaultState(), includeRobotsContentSignal: false};
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[robots\.txt\][\s\S]*Content-Signal/);

        state = {
            ...createDefaultState(),
            robotsContentSignalLine: 'Content-Signal: search=yes, ai-input=yes, ai-train=yes'
        };
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[robots\.txt\][\s\S]*Content-Signal: search=yes, ai-input=yes"/);

        // (b) sitemap.xml leaks sitemap-archive.xml or omits sitemap-discussions.xml; llms.txt leaks discussion archive URLs
        state = {...createDefaultState(), includeArchiveInIndex: true};
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[sitemap\.xml\][\s\S]*sitemap-archive\.xml/);

        state = {...createDefaultState(), includeDiscussionsInIndex: false};
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[sitemap\.xml\][\s\S]*sitemap-discussions\.xml/);

        state = {...createDefaultState(), llmsExtraLine: `- [Discussion #19733](${baseUrl}/news/discussions/19733)`};
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[llms\.txt\][\s\S]*discussion archive URLs/);

        state = {...createDefaultState(), llmsExtraLine: `- [Discussion #19733](${baseUrl}/raw/news/discussions/19733.md)`};
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[llms\.txt\][\s\S]*discussion archive URLs/);

        // (c) Googlebot deep route lacks neo-route JSON-LD or archive ticket lacks X-Robots-Tag: noindex
        state = {...createDefaultState(), includeNeoRouteJsonLd: false};
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[googlebot-learn\][\s\S]*neo-route/);

        state = {...createDefaultState(), archiveNoindexHeader: false};
        await expect(verifyLiveSeoSurface({baseUrl})).rejects.toThrow(/\[googlebot-archive-ticket\][\s\S]*noindex/);

        // (d) Accept: text/markdown returns 302 / text/html when requireMarkdownTwins: true, while succeeding when false
        state = {...createDefaultState(), markdownTwinsEnabled: false};
        await expect(verifyLiveSeoSurface({baseUrl, requireMarkdownTwins: true}))
            .rejects.toThrow(/\[markdown-accept-learn\][\s\S]*(?:302|text\/markdown)/);

        const withoutTwins = await verifyLiveSeoSurface({
            baseUrl,
            requireMarkdownTwins: false
        });
        expect(withoutTwins.passed).toBe(true);
        expect(withoutTwins.checks).toHaveLength(9);
        expect(withoutTwins.checks.every(check => check.passed)).toBe(true);
    });

    test('executes standalone CLI flags (--base-url, --expected-origin, --skip-markdown-twins, --json) and exits 1 on failure', async () => {
        state = {
            ...createDefaultState(),
            canonicalOrigin     : 'https://neomjs.com',
            markdownTwinsEnabled: false
        };

        const {stdout} = await execFileAsync(process.execPath, [
            CLI_PATH,
            '--base-url', baseUrl,
            '--expected-origin', 'https://neomjs.com',
            '--skip-markdown-twins',
            '--json'
        ]);
        const report = JSON.parse(stdout);
        expect(report.passed).toBe(true);
        expect(report.expectedOrigin).toBe('https://neomjs.com');
        expect(report.checks).toHaveLength(9);

        await expect(execFileAsync(process.execPath, [
            CLI_PATH,
            '--base-url', baseUrl,
            '--expected-origin', 'https://neomjs.com',
            '--json'
        ])).rejects.toMatchObject({code: 1});
    });

    test('counts <h1> elements accurately while ignoring HTML comments, <script>, and <style> blocks', () => {
        const html = [
            '<!-- <h1>Commented out heading</h1> -->',
            '<script type="module">const tpl = "<h1>Fake heading</h1>";</script >',
            '<style>/* <h1>Fake style heading</h1> */</style>',
            '<main><h1 class="hero-title">Real Heading</h1><h2>Subheading</h2></main>'
        ].join('\n');

        expect(countHtmlH1Tags(html)).toBe(1);
        expect(countHtmlH1Tags('<h1>One</h1><h1>Two</h1>')).toBe(2);
        expect(countHtmlH1Tags('<div>No heading</div>')).toBe(0);
    });
});

/**
 * @summary Verifies `readReleaseClocks()` and `--release <version>` CLI freshness reporting for people and crawlers.
 */
test.describe('buildScripts/docs/seo/verifyLive.mjs readReleaseClocks (#25495)', () => {
    const ORIGIN       = 'https://neomjs.com';
    const NOTES_BASE   = 'resources/content/release-notes/';
    const RELEASE_PATH = 'chunk-2/v14.3.0.md';
    const CONFIG_URL   = `${ORIGIN}/apps/portal/neo-config.json`;
    const RELEASES_URL = `${ORIGIN}/apps/portal/resources/data/releases.json`;
    const PEOPLE_URL   = `${ORIGIN}/${NOTES_BASE}${RELEASE_PATH}`;
    const CRAWLER_URL  = `${ORIGIN}/news/releases/14.3.0`;
    const PEOPLE_LM    = 'Tue, 29 Dec 2026 07:16:27 GMT';
    const CRAWLER_LM   = 'Sat, 26 Dec 2026 21:02:52 GMT';

    const makeNote = ({
        credit    = 'Thanks to @alice.',
        desc      = 'A short release summary.',
        extraH2   = '',
        headings  = ['## Highlights', '## Fixes'],
        linkHref  = 'https://neomjs.com/dist/production/examples/grid/bigData/index.html',
        paragraph = 'Updated runtime paragraph.',
        title     = 'Neo.mjs v14.3.0 Release Notes'
    }={}) => [
        '---',
        `tagName: "14.3.0"`,
        `name: "${title}"`,
        `description: "${desc}"`,
        'publishedAt: "2026-12-26T02:55:13Z"',
        '---',
        `# ${title}`,
        '',
        headings[0],
        '',
        `${paragraph} See [the grid](${linkHref}).`,
        '',
        ...(extraH2 ? [`## ${extraH2}`, '', 'Extra section body.', ''] : []),
        headings[1],
        '',
        credit,
        ''
    ].join('\n');

    const makeCrawlerHtml = ({
        credit      = 'Thanks to @alice.',
        desc        = 'A short release summary.',
        extraH2     = '',
        headings    = ['Highlights', 'Fixes'],
        includeArt  = true,
        linkHref    = '/examples/grid/bigData/index.html',
        paragraph   = 'Updated runtime paragraph.',
        title       = 'Neo.mjs v14.3.0 Release Notes'
    }={}) => {
        const body = includeArt
            ? [
                '<article class="neo-markdown-component" id="neo-markdown-1">',
                '<details><summary>Frontmatter</summary><table class="neo-frontmatter-table"><tbody><tr><td>tagName</td><td>14.3.0</td></tr></tbody></table></details>',
                `<h1 class="neo-h1" data-record-id="1">${title}</h1>`,
                `<h2 class="neo-h2" data-record-id="2">${headings[0]}</h2>`,
                `<p>${paragraph} See <a href="${linkHref}">the grid</a>.</p>`,
                ...(extraH2 ? [`<h2 class="neo-h2" data-record-id="3">${extraH2}</h2><p>Extra section body.</p>`] : []),
                `<h2 class="neo-h2" data-record-id="4">${headings[1]}</h2>`,
                `<p>${credit}</p>`,
                '</article>'
            ].join('\n')
            : '<main><div>SPA shell without rendered article</div></main>';

        return `<!DOCTYPE html><html><head><title>${title}</title><meta name="description" content="${desc}"></head><body>${body}</body></html>`;
    };

    const makeResponse = (body, {contentType='text/plain; charset=utf-8', lastModified=null, status=200}={}) => {
        const headers = new Headers({'content-type': contentType});
        if (lastModified) {
            headers.set('last-modified', lastModified);
        }
        return new Response(body, {headers, status});
    };

    const makeFetch = routes => async (url, init) => {
        if (url === CONFIG_URL && !(CONFIG_URL in routes)) {
            return makeResponse(JSON.stringify({releaseNotesBasePath: NOTES_BASE}), {
                contentType: 'application/json; charset=utf-8'
            });
        }
        const handler = routes[url];
        if (!handler) {
            return makeResponse('Not Found', {status: 404});
        }
        return typeof handler === 'function' ? handler(url, init) : handler;
    };

    const releasesJson = () => makeResponse(JSON.stringify([{id: '14.3.0', path: RELEASE_PATH}]), {
        contentType: 'application/json; charset=utf-8'
    });

    test('reports both current with Last-Modified timestamps and minutesAfterChange', async () => {
        const wanted = makeNote();
        const result = await readReleaseClocks({
            baseUrl  : ORIGIN,
            changedAt: '2026-12-29T07:04:27Z',
            fetchFn  : makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(wanted, {contentType: 'text/markdown; charset=utf-8', lastModified: PEOPLE_LM}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8', lastModified: 'Tue, 29 Dec 2026 07:19:27 GMT'})
            }),
            version: '14.3.0',
            wanted
        });

        expect(result).toEqual({
            people: {
                lastModified      : '2026-12-29T07:16:27Z',
                minutesAfterChange: 12,
                missing           : null,
                state             : 'current'
            },
            crawlers: {
                lastModified      : '2026-12-29T07:19:27Z',
                minutesAfterChange: 15,
                missing           : null,
                state             : 'current'
            }
        });
        expect(formatReleaseClockLine('people', result.people))
            .toBe('people    current   since 2026-12-29T07:16:27Z   (0 h 12 min after the change)');
    });

    test('reports people current and crawlers old naming the first missing heading', async () => {
        const wanted = makeNote({extraH2: 'Three new chapters'});
        const result = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(wanted, {contentType: 'text/markdown; charset=utf-8', lastModified: PEOPLE_LM}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8', lastModified: CRAWLER_LM})
            }),
            version: 'v14.3.0',
            wanted
        });

        expect(result.people.state).toBe('current');
        expect(result.crawlers).toEqual({
            lastModified      : '2026-12-26T21:02:52Z',
            minutesAfterChange: null,
            missing           : 'Three new chapters',
            state             : 'old'
        });
        expect(formatReleaseClockLine('crawlers', result.crawlers))
            .toBe('crawlers  old       from  2026-12-26T21:02:52Z   (lacks "Three new chapters")');
    });

    test('flags stale crawler content even when title, description, and headings are identical', async () => {
        const revised = makeNote({
            credit   : 'Thanks to @bob and @alice.',
            paragraph: 'Corrected paragraph after release.'
        });
        const staleHtml = makeCrawlerHtml({
            credit   : 'Thanks to @alice.',
            paragraph: 'Original paragraph before correction.'
        });

        // Prose/credit change under identical headings (even with a newer Last-Modified)
        const proseResult = await readReleaseClocks({
            baseUrl  : ORIGIN,
            changedAt: '2026-12-29T07:00:00Z',
            fetchFn  : makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(revised, {contentType: 'text/markdown; charset=utf-8', lastModified: PEOPLE_LM}),
                [CRAWLER_URL] : makeResponse(staleHtml, {contentType: 'text/html; charset=utf-8', lastModified: 'Wed, 30 Dec 2026 09:00:00 GMT'})
            }),
            version: '14.3.0',
            wanted : revised
        });
        expect(proseResult.crawlers.state).toBe('old');
        expect(proseResult.crawlers.missing).toContain('Corrected paragraph after release.');

        // Changed link destination under identical visible text
        const changedLink = makeNote({linkHref: 'https://neomjs.com/examples/grid/bigData/new.html'});
        const linkResult  = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(changedLink, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted : changedLink
        });
        expect(linkResult.crawlers.state).toBe('old');
        expect(linkResult.crawlers.missing).toBe('/examples/grid/bigData/new.html');

        // Reordered sections with the exact same heading set
        const reordered = makeNote({headings: ['## Fixes', '## Highlights']});
        const orderRes  = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(reordered, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted : reordered
        });
        expect(orderRes.crawlers.state).toBe('old');
        expect(orderRes.crawlers.missing).toBe('Fixes');
    });

    test('matches headings containing inline code, links, and ampersands', async () => {
        const wanted = [
            '---',
            'tagName: "14.3.0"',
            'name: "Neo.mjs v14.3.0 Release Notes"',
            '---',
            '# Neo.mjs v14.3.0 Release Notes',
            '',
            '## Using `Neo.Base` & [Stores](https://neomjs.com/docs)',
            '',
            'Body text.'
        ].join('\n');

        const crawlerHtml = [
            '<!DOCTYPE html><html><head><title>Neo.mjs v14.3.0 Release Notes</title></head><body>',
            '<article>',
            '<h1 class="neo-h1">Neo.mjs v14.3.0 Release Notes</h1>',
            '<h2 class="neo-h2">Using <code>Neo.Base</code> &amp; <a href="/docs">Stores</a></h2>',
            '<p>Body text.</p>',
            '</article></body></html>'
        ].join('\n');

        const result = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(wanted, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(crawlerHtml, {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted
        });

        expect(result.people).toEqual({
            lastModified      : null,
            minutesAfterChange: null,
            missing           : null,
            state             : 'current'
        });
        expect(result.crawlers).toEqual({
            lastModified      : null,
            minutesAfterChange: null,
            missing           : null,
            state             : 'current'
        });
        expect(formatReleaseClockLine('people', result.people)).toBe('people    current');
    });

    test('distinguishes missing (404 / SPA fallback) from unknown (timeout / missing article)', async () => {
        const wanted = makeNote();

        const missingRes = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse('<!DOCTYPE html><html><body>SPA fallback</body></html>', {contentType: 'text/html; charset=utf-8', status: 200}),
                [CRAWLER_URL] : makeResponse('Not Found', {contentType: 'text/plain; charset=utf-8', status: 404})
            }),
            version: '14.3.0',
            wanted
        });
        expect(missingRes.people.state).toBe('missing');
        expect(missingRes.crawlers.state).toBe('missing');

        const timeoutRes = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: async () => {
                throw new Error('The operation was aborted due to timeout');
            },
            version: '14.3.0',
            wanted
        });
        expect(timeoutRes.people.state).toBe('unknown');
        expect(timeoutRes.crawlers.state).toBe('unknown');
        expect(timeoutRes.people.state).not.toBe('old');
        expect(timeoutRes.crawlers.state).not.toBe('old');

        const noArticleRes = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(wanted, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml({includeArt: false}), {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted
        });
        expect(noArticleRes.people.state).toBe('current');
        expect(noArticleRes.crawlers.state).toBe('unknown');

        await expect(readReleaseClocks({baseUrl: ORIGIN, fetchFn: makeFetch({}), version: '../secret', wanted}))
            .rejects.toThrow(/valid release version/);
    });

    test('runs --release CLI against a local HTTP server with --wanted-file and --json', async () => {
        const wanted      = makeNote({linkHref: '/examples/grid/bigData/index.html'});
        const staleHtml   = makeCrawlerHtml({paragraph: 'Stale paragraph.'});
        let   crawlerBody = makeCrawlerHtml();
        const tmpDir      = await fs.mkdtemp(path.join(os.tmpdir(), 'neo-release-clocks-'));
        const wantedFile  = path.join(tmpDir, 'v14.3.0.md');
        await fs.writeFile(wantedFile, wanted, 'utf8');

        const server = http.createServer((req, res) => {
            if (req.url === '/apps/portal/neo-config.json') {
                res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
                res.end(JSON.stringify({releaseNotesBasePath: NOTES_BASE}));
                return;
            }
            if (req.url === '/apps/portal/resources/data/releases.json') {
                res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
                res.end(JSON.stringify([{id: '14.3.0', path: RELEASE_PATH}]));
                return;
            }
            if (req.url === `/${NOTES_BASE}${RELEASE_PATH}`) {
                res.writeHead(200, {'Content-Type': 'text/markdown; charset=utf-8', 'Last-Modified': PEOPLE_LM});
                res.end(wanted);
                return;
            }
            if (req.url === '/news/releases/14.3.0') {
                res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Last-Modified': CRAWLER_LM});
                res.end(crawlerBody);
                return;
            }
            res.writeHead(404);
            res.end('Not Found');
        });

        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const localBase = `http://127.0.0.1:${server.address().port}`;

        try {
            const {stdout: okOut} = await execFileAsync(process.execPath, [
                CLI_PATH,
                '--base-url', localBase,
                '--release', '14.3.0',
                '--wanted-file', wantedFile
            ]);
            expect(okOut.trim().split('\n')).toEqual([
                'people    current   since 2026-12-29T07:16:27Z',
                'crawlers  current   since 2026-12-26T21:02:52Z'
            ]);

            crawlerBody = staleHtml;
            let failedErr;
            try {
                await execFileAsync(process.execPath, [
                    CLI_PATH,
                    '--base-url', localBase,
                    '--release', '14.3.0',
                    '--wanted-file', wantedFile,
                    '--json'
                ]);
            } catch (error) {
                failedErr = error;
            }
            expect(failedErr?.code).toBe(1);
            const report = JSON.parse(failedErr.stdout);
            expect(report.people.state).toBe('current');
            expect(report.crawlers.state).toBe('old');
            expect(report.crawlers.missing).toContain('Updated runtime paragraph.');
        } finally {
            await new Promise(resolve => server.close(resolve));
            await fs.rm(tmpDir, {force: true, recursive: true});
        }
    });

    test('resolves wanted release from Pages main independently of a stale or lagging live index (RA-1)', async () => {
        const PAGES_ROOT       = 'https://raw.githubusercontent.com/neomjs/pages/main/node_modules/neo.mjs/';
        const PAGES_CONFIG_URL = `${PAGES_ROOT}apps/portal/neo-config.json`;
        const PAGES_INDEX_URL  = `${PAGES_ROOT}apps/portal/resources/data/releases.json`;
        const OLD_CHUNK_PATH   = 'chunk-2/v14.3.0.md';
        const NEW_CHUNK_PATH   = 'chunk-3/v14.3.0.md';
        const oldNote          = makeNote({paragraph: 'Old paragraph in chunk 2.'});
        const newNote          = makeNote({paragraph: 'Corrected paragraph in chunk 3.'});
        const pagesConfig      = () => makeResponse(JSON.stringify({releaseNotesBasePath: NOTES_BASE}), {contentType: 'application/json; charset=utf-8'});
        const pagesIndex       = () => makeResponse(JSON.stringify([{id: '14.3.0', path: NEW_CHUNK_PATH}]), {contentType: 'application/json; charset=utf-8'});
        const requestedUrls    = [];

        const staleIndexFetch = async (url, init) => {
            requestedUrls.push(url);
            return makeFetch({
                [RELEASES_URL]                                 : makeResponse(JSON.stringify([{id: '14.3.0', path: OLD_CHUNK_PATH}]), {contentType: 'application/json; charset=utf-8'}),
                [`${ORIGIN}/${NOTES_BASE}${OLD_CHUNK_PATH}`]   : makeResponse(oldNote, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL]                                  : makeResponse(makeCrawlerHtml({paragraph: 'Old paragraph in chunk 2.'}), {contentType: 'text/html; charset=utf-8'}),
                [PAGES_CONFIG_URL]                             : pagesConfig,
                [PAGES_INDEX_URL]                              : pagesIndex,
                [`${PAGES_ROOT}${NOTES_BASE}${NEW_CHUNK_PATH}`]: makeResponse(newNote, {contentType: 'text/markdown; charset=utf-8'})
            })(url, init);
        };

        const staleResult = await readReleaseClocks({baseUrl: ORIGIN, fetchFn: staleIndexFetch, version: '14.3.0'});
        expect(requestedUrls).toContain(`${PAGES_ROOT}${NOTES_BASE}${NEW_CHUNK_PATH}`);
        expect(staleResult.people.state).toBe('old');
        expect(staleResult.crawlers.state).toBe('old');

        const missingLiveRes = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]                                 : makeResponse('[]', {contentType: 'application/json; charset=utf-8'}),
                [CRAWLER_URL]                                  : makeResponse(makeCrawlerHtml({paragraph: 'Corrected paragraph in chunk 3.'}), {contentType: 'text/html; charset=utf-8'}),
                [PAGES_CONFIG_URL]                             : pagesConfig,
                [PAGES_INDEX_URL]                              : pagesIndex,
                [`${PAGES_ROOT}${NOTES_BASE}${NEW_CHUNK_PATH}`]: makeResponse(newNote, {contentType: 'text/markdown; charset=utf-8'})
            }),
            version: '14.3.0'
        });
        expect(missingLiveRes.people.state).toBe('missing');
        expect(missingLiveRes.crawlers.state).toBe('current');
    });

    test('preserves visible italic text and links while skipping decorative icons (RA-2)', async () => {
        const wanted = [
            '---',
            'tagName: "14.3.0"',
            'name: "Neo.mjs v14.3.0 Release Notes"',
            '---',
            '# Neo.mjs v14.3.0 Release Notes',
            '',
            '## Read <i>Current</i>',
            '',
            'Details with <i><a href="/new-target">italic link</a></i>.'
        ].join('\n');

        const staleItalicHtml = [
            '<!DOCTYPE html><html><head><title>Neo.mjs v14.3.0 Release Notes</title></head><body><article>',
            '<h1>Neo.mjs v14.3.0 Release Notes</h1>',
            '<h2>Read <i>Old</i></h2>',
            '<p>Details with <i><a href="/old-target">italic link</a></i>.</p>',
            '</article></body></html>'
        ].join('\n');

        const staleResult = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(wanted, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(staleItalicHtml, {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted
        });
        expect(staleResult.crawlers.state).toBe('old');
        expect(staleResult.crawlers.missing).toBe('Read Current');

        const matchingWithIconHtml = [
            '<!DOCTYPE html><html><head><title>Neo.mjs v14.3.0 Release Notes</title></head><body><article>',
            '<h1>Neo.mjs v14.3.0 Release Notes</h1>',
            '<h2>Read <i>Current</i> <i class="fa-solid fa-star"></i></h2>',
            '<p>Details with <i><a href="/new-target">italic link</a></i>.<i aria-hidden="true">!</i></p>',
            '</article></body></html>'
        ].join('\n');

        const iconResult = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(wanted, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(matchingWithIconHtml, {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted
        });
        expect(iconResult.crawlers.state).toBe('current');
    });

    test('keeps invalid index shape and malformed frontmatter distinct from missing (RA-3)', async () => {
        const wanted = makeNote();

        const badShapeRes = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: makeResponse('{}', {contentType: 'application/json; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted
        });
        expect(badShapeRes.people.state).toBe('unknown');

        const emptyArrayRes = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: makeResponse('[]', {contentType: 'application/json; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted
        });
        expect(emptyArrayRes.people.state).toBe('missing');

        const badFrontmatter = '---\nname: [x\n---\n# Neo.mjs v14.3.0 Release Notes\n';
        const badFmRes       = await readReleaseClocks({
            baseUrl: ORIGIN,
            fetchFn: makeFetch({
                [RELEASES_URL]: releasesJson(),
                [PEOPLE_URL]  : makeResponse(badFrontmatter, {contentType: 'text/markdown; charset=utf-8'}),
                [CRAWLER_URL] : makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8'})
            }),
            version: '14.3.0',
            wanted : badFrontmatter
        });
        expect(badFmRes.people.state).toBe('current');
        expect(badFmRes.crawlers.state).toBe('unknown');
    });

    test('computes minutesAfterChange for ISO string, Date, and numeric epoch ms changedAt (RA-4)', async () => {
        const wanted  = makeNote();
        const iso     = '2026-12-29T07:04:27Z';
        const epochMs = Date.parse(iso);
        const fetchFn = makeFetch({
            [RELEASES_URL]: () => releasesJson(),
            [PEOPLE_URL]  : () => makeResponse(wanted, {contentType: 'text/markdown; charset=utf-8', lastModified: PEOPLE_LM}),
            [CRAWLER_URL] : () => makeResponse(makeCrawlerHtml(), {contentType: 'text/html; charset=utf-8', lastModified: PEOPLE_LM})
        });

        for (const changedAt of [iso, new Date(epochMs), epochMs]) {
            const res = await readReleaseClocks({baseUrl: ORIGIN, changedAt, fetchFn, version: '14.3.0', wanted});
            expect(res.people.minutesAfterChange).toBe(12);
            expect(res.crawlers.minutesAfterChange).toBe(12);
        }

        const nanRes = await readReleaseClocks({baseUrl: ORIGIN, changedAt: Number.NaN, fetchFn, version: '14.3.0', wanted});
        expect(nanRes.people.minutesAfterChange).toBeNull();
    });
});
