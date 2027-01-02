/**
 * @file test/playwright/unit/examples/worker/livingTree/GitHubPipeline.spec.mjs
 * @summary Verifies chronological GitHub REST fetching, evenly-spaced whole-page sampling, Cache Storage same-day vs
 * later-day `since=` refresh, rate-limit pause/auto-resume, error handling, token memory-only hygiene, and arbitrary
 * repository layout/formula behavior for the Living Tree example.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'LivingTreeGitHubPipelineTest'}});

import {expect, test}             from '@playwright/test';
import Neo                        from '../../../../../../src/Neo.mjs';
import * as core                  from '../../../../../../src/core/_export.mjs';
import Pipeline                   from '../../../../../../src/data/Pipeline.mjs';
import Store                      from '../../../../../../src/data/Store.mjs';
import GitHubConnection           from '../../../../../../examples/worker/livingTree/data/GitHubConnection.mjs';
import GitHubNormalizer           from '../../../../../../examples/worker/livingTree/data/GitHubNormalizer.mjs';
import GitHubParser               from '../../../../../../examples/worker/livingTree/data/GitHubParser.mjs';
import TicketModel                from '../../../../../../examples/worker/livingTree/TicketModel.mjs';
import Tickets                    from '../../../../../../examples/worker/livingTree/Tickets.mjs';
import TreeLayout                 from '../../../../../../examples/worker/livingTree/canvas/TreeLayout.mjs';
import {emptyTree, openTreeState} from './fixtures/history.mjs';

const TreeState = await openTreeState();

/**
 * @summary Minimal in-memory CacheStorage implementation matching the browser Cache Storage API for hermetic tests.
 * @returns {{buckets: Map<String, Map<String, String>>, open: Function}}
 */
function createMemoryCacheStorage() {
    const buckets = new Map();

    return {
        buckets,
        async open(name) {
            if (!buckets.has(name)) {
                buckets.set(name, new Map())
            }

            const bucket = buckets.get(name);

            return {
                async match(key) {
                    const body = bucket.get(key);

                    return body ? new Response(body, {headers: {'content-type': 'application/json'}}) : undefined
                },
                async put(key, response) {
                    bucket.set(key, await response.text())
                }
            }
        }
    }
}

/**
 * @summary Builds a raw GitHub REST issue or pull request fixture containing bulky title/body fields to prove stripping.
 * @param {Object} data
 * @returns {Object}
 */
function makeRawIssue({author='alice', closedAt=null, createdAt='2024-01-10T10:00:00Z', isPull=false, mergedAt=null, number=1, state='open', updatedAt=null}) {
    return {
        body      : `Very long body text for #${number} that must never enter cache or records`,
        closed_at : closedAt,
        created_at: createdAt,
        labels    : [{name: 'enhancement'}],
        number,
        ...(isPull ? {pull_request: {merged_at: mergedAt, url: `https://api.github.com/repos/acme/demo/pulls/${number}`}} : {}),
        state,
        title     : `Secret or bulky title #${number} that must be stripped`,
        updated_at: updatedAt || closedAt || createdAt,
        user      : {avatar_url: 'https://avatars.example/u/1', login: author}
    }
}

/**
 * @summary Creates a mock `Response` with GitHub REST headers.
 * @param {Object} data
 * @returns {Response}
 */
function jsonResponse({body, headers={}, status=200}) {
    return new Response(JSON.stringify(body), {
        headers: {'content-type': 'application/json', ...headers},
        status
    })
}

test.describe('Neo.examples.worker.livingTree.data.GitHubConnection & Pipeline', () => {
    let originalFetch;

    test.beforeEach(() => {
        originalFetch = globalThis.fetch
    });

    test.afterEach(() => {
        globalThis.fetch = originalFetch
    });

    test('builds chronological oldest-to-newest URLs and parses Link rel="last"', () => {
        const connection = Neo.create(GitHubConnection);

        try {
            const pageUrl  = connection.buildIssueUrl({name: 'neo', owner: 'neomjs', page: 3}),
                  sinceUrl = connection.buildIssueUrl({name: 'neo', owner: 'neomjs', since: '2026-12-01T00:00:00Z'});

            expect(pageUrl).toBe('https://api.github.com/repos/neomjs/neo/issues?direction=asc&per_page=100&sort=created&state=all&page=3');
            expect(sinceUrl).toBe('https://api.github.com/repos/neomjs/neo/issues?direction=asc&per_page=100&sort=created&state=all&since=2026-12-01T00%3A00%3A00Z');
            expect(GitHubConnection.parseLastPage(
                '<https://api.github.com/repositories/1/issues?page=2>; rel="next", <https://api.github.com/repositories/1/issues?page=240>; rel="last"'
            )).toBe(240);
            expect(GitHubConnection.parseLastPage(null)).toBe(1)
        } finally {
            connection.destroy()
        }
    });

    test('plans evenly-spaced whole pages above budget and computes sampling notice text', () => {
        const under  = GitHubConnection.planPages({budget: 60, lastPage: 45, perPage: 100}),
              over   = GitHubConnection.planPages({budget: 60, lastPage: 240, perPage: 100}),
              authed = GitHubConnection.planPages({budget: 500, lastPage: 240, perPage: 100});

        expect(under.sampled).toBe(false);
        expect(under.pages).toHaveLength(45);
        expect(under.pages[0]).toBe(1);
        expect(under.pages.at(-1)).toBe(45);

        expect(over.sampled).toBe(true);
        expect(over.pages).toHaveLength(60);
        expect(over.pages[0]).toBe(1);
        expect(over.pages.at(-1)).toBe(240);
        expect(over.pages.every((page, idx) => idx === 0 || page > over.pages[idx - 1])).toBe(true);
        expect(over.sampleStep).toBe(4);
        expect(over.estimatedTotal).toBe(24000);
        expect(`every ${TreeState.constructor.ordinal(over.sampleStep)} of ${TreeState.constructor.count(over.estimatedTotal)}`).toBe('every 4th of 24,000');

        expect(authed.sampled).toBe(false);
        expect(authed.pages).toHaveLength(240)
    });

    test('strips issue titles and bodies and maps issue/PR open/closed/merged states', () => {
        const samples = [
            GitHubConnection.toCacheItem(GitHubConnection.compactItem(makeRawIssue({number: 1, state: 'open'}))),
            GitHubConnection.toCacheItem(GitHubConnection.compactItem(makeRawIssue({closedAt: '2024-01-12T00:00:00Z', number: 2, state: 'closed'}))),
            GitHubConnection.toCacheItem(GitHubConnection.compactItem(makeRawIssue({isPull: true, number: 3, state: 'open'}))),
            GitHubConnection.toCacheItem(GitHubConnection.compactItem(makeRawIssue({closedAt: '2024-01-13T00:00:00Z', isPull: true, mergedAt: '2024-01-13T00:00:00Z', number: 4, state: 'closed'}))),
            GitHubConnection.toCacheItem(GitHubConnection.compactItem(makeRawIssue({closedAt: '2024-01-14T00:00:00Z', isPull: true, mergedAt: null, number: 5, state: 'closed'})))
        ];

        expect(samples.map(({k, s}) => `${k}:${s}`)).toEqual(['i:i', 'i:I', 'p:p', 'p:M', 'p:P']);
        for (const item of samples) {
            expect(Object.keys(item).sort()).toEqual(['a', 'c', 'd', 'k', 'n', 's'])
        }
    });

    test('streams chronological pages through Pipeline into Store and caches same-day vs later-day since refresh', async () => {
        const cacheStorage = createMemoryCacheStorage(),
              requests     = [],
              loadCounts   = [],
              progressLog  = [];

        globalThis.fetch = async (url, init) => {
            requests.push({headers: Object.fromEntries(new Headers(init?.headers)), url});
            const parsed = new URL(url);

            if (parsed.searchParams.has('since')) {
                return jsonResponse({
                    body: [
                        makeRawIssue({author: 'alice', closedAt: '2025-02-01T00:00:00Z', createdAt: '2024-01-01T00:00:00Z', number: 1, state: 'closed', updatedAt: '2025-02-01T12:00:00Z'}),
                        makeRawIssue({author: 'carol', createdAt: '2025-02-02T00:00:00Z', isPull: true, number: 3, state: 'open', updatedAt: '2025-02-02T12:00:00Z'})
                    ]
                })
            }

            const page = Number(parsed.searchParams.get('page') || 1);

            if (page === 1) {
                return jsonResponse({
                    body   : [makeRawIssue({author: 'alice', createdAt: '2024-01-01T00:00:00Z', number: 1, state: 'open', updatedAt: '2024-01-01T05:00:00Z'})],
                    headers: {link: '<https://api.github.com/repos/acme/demo/issues?page=2>; rel="last"'}
                })
            }

            return jsonResponse({
                body: [makeRawIssue({author: 'bob', closedAt: '2024-06-05T00:00:00Z', createdAt: '2024-06-01T00:00:00Z', isPull: true, mergedAt: '2024-06-05T00:00:00Z', number: 2, state: 'closed', updatedAt: '2024-06-05T09:00:00Z'})]
            })
        };

        const connection = Neo.create(GitHubConnection, {cacheStorage, perPage: 1}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});

        store.on('load', () => loadCounts.push(store.count));
        store.on('progress', event => progressLog.push(event));

        try {
            // 1. Fresh multi-page chronological fetch
            await store.load({params: {repo: 'acme/demo'}});

            expect(requests.map(r => r.url)).toEqual([
                'https://api.github.com/repos/acme/demo/issues?direction=asc&per_page=1&sort=created&state=all&page=1',
                'https://api.github.com/repos/acme/demo/issues?direction=asc&per_page=1&sort=created&state=all&page=2'
            ]);
            expect(store.count).toBe(2);
            expect(store.items.map(r => r.id)).toEqual([1, 2]);
            expect(loadCounts.at(-1)).toBe(2);

            // Verify Cache Storage has no titles or bodies
            const rawCached = cacheStorage.buckets.get('neo-living-tree-github-v1').get('https://living-tree.cache/v1/repos/acme/demo');

            expect(rawCached).toBeTruthy();
            expect(rawCached).not.toContain('must be stripped');
            expect(rawCached).not.toContain('must never enter cache');

            // 2. Same UTC day reload -> ZERO GitHub API requests
            requests.length = 0;
            await store.load({params: {repo: 'acme/demo'}});

            expect(requests).toHaveLength(0);
            expect(store.count).toBe(2);
            expect(progressLog.some(p => p.fromCache === true)).toBe(true);

            // 3. Simulate a later UTC day -> ONE request carrying `since=`
            const mutated = JSON.parse(rawCached);

            mutated.fetchedDay = '2024-06-10';
            cacheStorage.buckets.get('neo-living-tree-github-v1').set('https://living-tree.cache/v1/repos/acme/demo', JSON.stringify(mutated));

            requests.length = 0;
            await store.load({params: {repo: 'acme/demo'}});

            expect(requests).toHaveLength(1);
            expect(requests[0].url).toContain('since=2024-06-05T09%3A00%3A00Z');
            expect(store.count).toBe(3);
            expect(store.items.map(r => [r.id, r.state])).toEqual([[1, 'I'], [2, 'M'], [3, 'p']])
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('pauses on 403 X-RateLimit-Reset while keeping loaded pages, then automatically resumes', async () => {
        let page2Hits = 0;

        globalThis.fetch = async url => {
            const page = Number(new URL(url).searchParams.get('page') || 1);

            if (page === 1) {
                return jsonResponse({
                    body   : [makeRawIssue({createdAt: '2024-01-01T00:00:00Z', number: 1})],
                    headers: {link: '<https://api.github.com/repos/acme/limited/issues?page=2>; rel="last"'}
                })
            }

            page2Hits++;

            if (page2Hits === 1) {
                const resetSec = Math.ceil((Date.now() + 80) / 1000);

                return jsonResponse({
                    body   : {message: 'API rate limit exceeded'},
                    headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                    status : 403
                })
            }

            return jsonResponse({
                body: [makeRawIssue({createdAt: '2024-03-01T00:00:00Z', number: 2})]
            })
        };

        const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), perPage: 1}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline}),
              phases     = [];

        store.on('progress', event => phases.push({count: store.count, phase: event.phase, resetAt: event.resetAt}));

        try {
            await store.load({params: {repo: 'acme/limited'}});

            expect(page2Hits).toBe(2);
            expect(store.count).toBe(2);

            const limited = phases.find(entry => entry.phase === 'rateLimited');

            expect(limited).toBeTruthy();
            expect(limited.count).toBe(1);
            expect(limited.resetAt).toBeGreaterThan(0);
            expect(phases.some(entry => entry.phase === 'resuming')).toBe(true)
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('keeps personal token strictly in memory: authorizes fetch, never leaks into toJSON, cache, errors, or console', async () => {
        const secret       = 'ghp_UnitTestOnlySecretToken987654',
              cacheStorage = createMemoryCacheStorage(),
              seenHeaders  = [],
              consoleLines = [],
              origConsole  = {error: console.error, info: console.info, log: console.log, warn: console.warn};

        for (const method of Object.keys(origConsole)) {
            console[method] = (...args) => consoleLines.push(args.map(String).join(' '))
        }

        globalThis.fetch = async (url, init) => {
            seenHeaders.push(Object.fromEntries(new Headers(init?.headers)));

            return jsonResponse({
                body: [makeRawIssue({createdAt: '2024-05-01T00:00:00Z', number: 1})]
            })
        };

        const connection = Neo.create(GitHubConnection, {cacheStorage}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});

        try {
            const setResult = await pipeline.execute('setToken', {token: secret});

            expect(setResult).toEqual({hasToken: true});
            expect(JSON.stringify(connection.toJSON())).not.toContain(secret);

            await store.load({params: {repo: 'acme/private-ish'}});

            expect(seenHeaders[0].authorization).toBe(`Bearer ${secret}`);

            const cachedDump = [...cacheStorage.buckets.get('neo-living-tree-github-v1').values()].join('\n');

            expect(cachedDump).not.toContain(secret);
            expect(consoleLines.join('\n')).not.toContain(secret);

            // Clearing the token removes the Authorization header on subsequent requests
            connection.clearToken();
            expect(connection.hasToken()).toBe(false);

            cacheStorage.buckets.clear();
            await store.load({params: {repo: 'acme/private-ish'}});
            expect(seenHeaders[1].authorization).toBeUndefined()
        } finally {
            Object.assign(console, origConsole);
            store.destroy();
            pipeline.destroy()
        }
    });

    test('reports structured errors for 404, 401, offline and empty repositories with actionable messages', async () => {
        const scenarios = [
            ['notFound',     async () => jsonResponse({body: {message: 'Not Found'}, status: 404})],
            ['unauthorized', async () => jsonResponse({body: {message: 'Bad credentials'}, status: 401})],
            ['offline',      async () => {throw new TypeError('Failed to fetch')}],
            ['empty',        async () => jsonResponse({body: []})]
        ];

        for (const [expectedCode, mockFetch] of scenarios) {
            globalThis.fetch = mockFetch;

            const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage()}),
                  pipeline   = Neo.create(Pipeline, {
                      connection,
                      normalizer     : Neo.create(GitHubNormalizer),
                      parser         : Neo.create(GitHubParser),
                      workerExecution: 'app'
                  }),
                  store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline}),
                  errors     = [];

            store.on('progress', event => {
                if (event.phase === 'error') {
                    errors.push(event.error)
                }
            });

            try {
                await store.load({params: {repo: 'acme/broken'}});

                expect(errors).toHaveLength(1);
                expect(errors[0].code).toBe(expectedCode);

                const sentence = TreeState.constructor.formatError({
                    errorCode  : errors[0].code,
                    errorRepo  : errors[0].repo,
                    errorStatus: errors[0].status ?? null
                });

                expect(sentence.length).toBeGreaterThan(20)
            } finally {
                store.destroy();
                pipeline.destroy()
            }
        }
    });

    test('builds valid TreeLayout columns for arbitrary repos including single-day edge cases and deterministic seeds', () => {
        const store = Neo.create(Tickets);

        try {
            store.add([
                {author: 'dependabot[bot]', closed: 0, closedAt: '2025-01-01', createdAt: '2025-01-01', id: 1, kind: 'pull', number: 1, opened: 0, state: 'M', subs: 0},
                {author: 'founder',         closed: null, closedAt: null,      createdAt: '2025-01-01', id: 2, kind: 'issue', number: 2, opened: 0, state: 'i', subs: 0}
            ]);

            const singleDayColumns = store.buildColumns('acme/tiny'),
                  layout           = Neo.create(TreeLayout),
                  scene            = layout.grow(singleDayColumns);

            expect(singleDayColumns.trunk).toEqual(['dependabot[bot]']);
            expect(singleDayColumns.team).toEqual({founder: 'founder'});
            expect(singleDayColumns.seed).toBe(Tickets.hashSeed('acme/tiny'));
            expect(Tickets.hashSeed('acme/tiny')).not.toBe(Tickets.hashSeed('other/repo'));

            expect(scene.positions.findIndex(Number.isNaN)).toBe(-1);
            expect(scene.colors.findIndex(Number.isNaN)).toBe(-1);
            expect(scene.sizes.findIndex(Number.isNaN)).toBe(-1);

            layout.destroy()
        } finally {
            store.destroy()
        }
    });

    test('normalizes repository input slugs and GitHub URLs cleanly', () => {
        expect(TreeState.parseRepoInput('')).toBe('');
        expect(TreeState.parseRepoInput('   ')).toBe('');
        expect(TreeState.parseRepoInput('preactjs/preact')).toBe('preactjs/preact');
        expect(TreeState.parseRepoInput('https://github.com/vuejs/core.git')).toBe('vuejs/core');
        expect(TreeState.parseRepoInput('github.com/sveltejs/svelte/issues')).toBe('sveltejs/svelte');
        expect(TreeState.parseRepoInput('invalid-slug-without-slash')).toBeNull();
        expect(TreeState.parseRepoInput('bad/name?token=123')).toBeNull()
    });

    test('follows cursor-only Link rel="next" without rel="last" and falls back to chronological windows when over budget', async () => {
        const requests = [];

        globalThis.fetch = async url => {
            requests.push(url);
            const parsed = new URL(url);

            if (parsed.searchParams.get('direction') === 'desc') {
                return jsonResponse({
                    body: [makeRawIssue({createdAt: '2026-01-01T00:00:00Z', number: 20})]
                })
            }

            if (parsed.searchParams.get('after') === 'cursor-p2') {
                return jsonResponse({
                    body: [makeRawIssue({createdAt: '2025-06-01T00:00:00Z', number: 2})]
                })
            }

            return jsonResponse({
                body   : [makeRawIssue({createdAt: '2024-01-01T00:00:00Z', number: 1})],
                headers: {link: '<https://api.github.com/repos/acme/cursor/issues?state=all&sort=created&direction=asc&per_page=10&page=2&after=cursor-p2>; rel="next"'}
            })
        };

        const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), perPage: 10}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});

        try {
            await store.load({params: {repo: 'acme/cursor'}});

            expect(store.count).toBe(2);
            expect(requests.some(url => url.includes('after=cursor-p2'))).toBe(true);
            expect(requests.some(url => url.includes('direction=desc'))).toBe(true)
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('follows paginated incremental since= responses before advancing the freshness cursor and recovers incomplete refreshes', async () => {
        const cacheStorage  = createMemoryCacheStorage(),
              cacheKey      = 'https://living-tree.cache/v1/repos/acme/paged-refresh',
              initialCursor = '2024-06-05T09:00:00Z',
              row3Updated   = '2025-02-10T12:00:00Z',
              row103Updated = '2025-02-09T12:00:00Z',
              page1Changes  = Array.from({length: 100}, (_, index) => {
                  const number = index + 3;

                  return makeRawIssue({
                      createdAt: `2025-01-${String((index % 28) + 1).padStart(2, '0')}T08:00:00Z`,
                      number,
                      updatedAt: number === 3 ? row3Updated : '2025-02-01T12:00:00Z'
                  })
              }),
              page2Changes  = [makeRawIssue({
                  createdAt: '2025-02-08T08:00:00Z',
                  number   : 103,
                  updatedAt: row103Updated
              })],
              seedAgedCache = async () => {
                  const cache = await cacheStorage.open('neo-living-tree-github-v1');

                  await cache.put(cacheKey, jsonResponse({
                      body: {
                          complete      : true,
                          estimatedTotal: 2,
                          fetchedDay    : '2024-06-10',
                          fetchedPages  : 1,
                          items         : [
                              {a: 'alice', c: null, d: '2024-01-01', k: 'i', n: 1, s: 'i'},
                              {a: 'bob',   c: null, d: '2024-06-01', k: 'i', n: 2, s: 'i'}
                          ],
                          lastUpdatedAt: initialCursor,
                          repo         : 'acme/paged-refresh',
                          sampled      : false,
                          sampleStep   : 1,
                          totalPages   : 1,
                          version      : 1
                      }
                  }))
              };

        // 1. Paginated incremental refresh within budget follows rel="next" and retains row 103 even though row 3 has a newer updated_at
        await seedAgedCache();
        const requests = [];

        globalThis.fetch = async url => {
            requests.push(url);
            const parsed = new URL(url);

            if (parsed.searchParams.get('after') === 'refresh-p2') {
                return jsonResponse({body: page2Changes})
            }

            if (parsed.searchParams.get('since') === row3Updated) {
                return jsonResponse({body: []})
            }

            return jsonResponse({
                body   : page1Changes,
                headers: {link: '<https://api.github.com/repos/acme/paged-refresh/issues?state=all&sort=created&direction=asc&per_page=100&since=2024-06-05T09%3A00%3A00Z&after=refresh-p2>; rel="next"'}
            })
        };

        let connection = Neo.create(GitHubConnection, {cacheStorage}),
            pipeline   = Neo.create(Pipeline, {
                connection,
                normalizer     : Neo.create(GitHubNormalizer),
                parser         : Neo.create(GitHubParser),
                workerExecution: 'app'
            }),
            store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});

        try {
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(requests).toHaveLength(2);
            expect(store.count).toBe(103);
            expect(store.items.some(row => row.id === 103)).toBe(true);

            const savedAfterFull = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            expect(savedAfterFull.items).toHaveLength(103);
            expect(savedAfterFull.lastUpdatedAt).toBe(row3Updated);
            expect(savedAfterFull.refreshIncomplete).toBe(false);
            expect(savedAfterFull.pendingRefreshUrl).toBeNull();

            // Aging again queries from row3Updated with 1 request and misses nothing because row 103 is already cached
            savedAfterFull.fetchedDay = '2024-06-10';
            cacheStorage.buckets.get('neo-living-tree-github-v1').set(cacheKey, JSON.stringify(savedAfterFull));
            requests.length = 0;

            await store.load({params: {repo: 'acme/paged-refresh'}});
            expect(requests).toHaveLength(1);
            expect(requests[0]).toContain(encodeURIComponent(row3Updated));
            expect(store.count).toBe(103)
        } finally {
            store.destroy();
            pipeline.destroy()
        }

        // 2. Budget-limited incremental refresh preserves the unadvanced cursor, marks refreshIncomplete, and recovers row 103 on next load
        await seedAgedCache();
        requests.length = 0;

        let rejectPendingCursor = false;

        globalThis.fetch = async url => {
            requests.push(url);
            const parsed = new URL(url);

            if (parsed.searchParams.get('after') === 'refresh-p2') {
                if (rejectPendingCursor) {
                    return jsonResponse({body: {message: 'Cursor expired'}, status: 410})
                }

                return jsonResponse({body: page2Changes})
            }

            return jsonResponse({
                body   : page1Changes,
                headers: {link: '<https://api.github.com/repos/acme/paged-refresh/issues?state=all&sort=created&direction=asc&per_page=100&since=2024-06-05T09%3A00%3A00Z&after=refresh-p2>; rel="next"'}
            })
        };

        const progressEvents = [];

        connection = Neo.create(GitHubConnection, {cacheStorage, maxUnauthenticatedPages: 1});
        pipeline   = Neo.create(Pipeline, {
            connection,
            normalizer     : Neo.create(GitHubNormalizer),
            parser         : Neo.create(GitHubParser),
            workerExecution: 'app'
        });
        store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});
        store.on('progress', event => progressEvents.push(event));

        try {
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(requests).toHaveLength(1);
            expect(store.count).toBe(102);

            const doneEvent   = progressEvents.findLast(event => event.phase === 'done'),
                  savedMidway = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            expect(doneEvent.incompleteRefresh).toBe(true);
            expect(savedMidway.lastUpdatedAt).toBe(initialCursor);
            expect(savedMidway.fetchedDay).toBe('2024-06-10');
            expect(savedMidway.refreshIncomplete).toBe(true);
            expect(savedMidway.pendingRefreshUrl).toContain('after=refresh-p2');

            // Next load resumes from pendingRefreshUrl and commits freshness once page 2 completes
            requests.length = 0;
            progressEvents.length = 0;
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(requests).toHaveLength(1);
            expect(requests[0]).toContain('after=refresh-p2');
            expect(store.count).toBe(103);
            expect(store.items.some(row => row.id === 103)).toBe(true);

            const doneRecovered  = progressEvents.findLast(event => event.phase === 'done'),
                  savedRecovered = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            expect(doneRecovered.incompleteRefresh).toBe(false);
            expect(savedRecovered.lastUpdatedAt).toBe(row3Updated);
            expect(savedRecovered.refreshIncomplete).toBe(false);
            expect(savedRecovered.pendingRefreshUrl).toBeNull()
        } finally {
            store.destroy();
            pipeline.destroy()
        }

        // 3. Stale pendingRefreshUrl (410) falls back to the unadvanced since= cursor and still recovers row 103
        await seedAgedCache();
        rejectPendingCursor = true;
        requests.length     = 0;

        connection = Neo.create(GitHubConnection, {cacheStorage, maxUnauthenticatedPages: 1});
        pipeline   = Neo.create(Pipeline, {
            connection,
            normalizer     : Neo.create(GitHubNormalizer),
            parser         : Neo.create(GitHubParser),
            workerExecution: 'app'
        });
        store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});

        try {
            await store.load({params: {repo: 'acme/paged-refresh'}});
            connection.maxUnauthenticatedPages = 4;
            rejectPendingCursor = true;

            // Only reject the first stale-cursor probe; allow the replayed since= continuation
            let staleRejected = false;

            globalThis.fetch = async url => {
                requests.push(url);
                const parsed = new URL(url);

                if (parsed.searchParams.get('after') === 'refresh-p2') {
                    if (!staleRejected) {
                        staleRejected = true;
                        return jsonResponse({body: {message: 'Cursor expired'}, status: 410})
                    }

                    return jsonResponse({body: page2Changes})
                }

                return jsonResponse({
                    body   : page1Changes,
                    headers: {link: '<https://api.github.com/repos/acme/paged-refresh/issues?state=all&sort=created&direction=asc&per_page=100&since=2024-06-05T09%3A00%3A00Z&after=refresh-p2>; rel="next"'}
                })
            };

            requests.length = 0;
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(store.count).toBe(103);
            expect(store.items.some(row => row.id === 103)).toBe(true);
            expect(requests.some(url => url.includes(`since=${encodeURIComponent(initialCursor)}`))).toBe(true)
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('samples bulk-updated 6,100-entry cursor repos across creation years and reports partial coverage honestly when deep pages are unavailable', async () => {
        const originMs      = Date.parse('2019-01-01T12:00:00Z'),
              endMs         = Date.parse('2026-12-01T12:00:00Z'),
              sharedUpdated = '2026-12-15T00:00:00Z',
              totalEntries  = 6100,
              makeEntry     = num => {
                  const ratio     = (num - 1) / (totalEntries - 1),
                        createdAt = new Date(Math.round(originMs + ratio * (endMs - originMs))).toISOString();

                  return makeRawIssue({
                      author   : `dev${num % 6}`,
                      createdAt,
                      number   : num,
                      updatedAt: sharedUpdated
                  })
              },
              makeSlice     = page => {
                  const start = (page - 1) * 100 + 1,
                        end   = Math.min(totalEntries, start + 99),
                        rows  = [];

                  for (let n = start; n <= end; n++) {
                      rows.push(makeEntry(n))
                  }

                  return rows
              };

        // 1. Cursor-only Link header (no rel="last") with page=N support across 6,100 entries sharing one updated_at
        const requests = [];

        globalThis.fetch = async url => {
            requests.push(url);
            const parsed = new URL(url);

            if (parsed.searchParams.get('direction') === 'desc') {
                return jsonResponse({body: [makeEntry(totalEntries)]})
            }

            const page = Number(parsed.searchParams.get('page') || 1),
                  next = page < 61
                      ? `<https://api.github.com/repos/acme/bulk-updated/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-${page + 1}>; rel="next"`
                      : null;

            return jsonResponse({
                body   : makeSlice(page),
                headers: next ? {link: next} : {}
            })
        };

        let connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage()}),
            pipeline   = Neo.create(Pipeline, {
                connection,
                normalizer     : Neo.create(GitHubNormalizer),
                parser         : Neo.create(GitHubParser),
                workerExecution: 'app'
            }),
            store      = Neo.create(Tickets, {pipeline}),
            doneMeta   = null;

        store.on('progress', event => {
            if (event.phase === 'done') {
                doneMeta = event
            }
        });

        try {
            store.activeRepo = 'acme/bulk-updated';
            await store.load({params: {repo: 'acme/bulk-updated'}});

            expect(requests.length).toBeLessThanOrEqual(60);
            expect(store.count).toBe(5900);

            const ids = store.items.map(row => row.id);

            expect(ids[0]).toBe(1);
            expect(ids.some(id => id >= 2900 && id <= 3200)).toBe(true);
            expect(ids.at(-1)).toBe(6100);
            expect(store.items[0].createdAt.startsWith('2019-')).toBe(true);
            expect(store.items.at(-1).createdAt.startsWith('2026-')).toBe(true);

            // Chronological card-to-light order matches columns prefix sum at every sampled index
            let   runningId = 0;
            const colIds    = store.columns.numbers.map(gap => runningId += gap);

            expect(colIds).toEqual(ids);

            expect(doneMeta.coverageMode).toBe('sampled');
            expect(doneMeta.sampled).toBe(true);
            expect(doneMeta.partial).toBe(false);
            expect(doneMeta.coverageStart.startsWith('2019-')).toBe(true);
            expect(doneMeta.coverageEnd.startsWith('2026-')).toBe(true)
        } finally {
            store.destroy();
            pipeline.destroy()
        }

        // 2. Strictly cursor-only endpoint rejecting page=N with 422 falls back to rel="next" cursors and visibly flags partial coverage
        requests.length = 0;
        doneMeta        = null;

        globalThis.fetch = async url => {
            requests.push(url);
            const parsed = new URL(url);

            if (parsed.searchParams.get('direction') === 'desc') {
                return jsonResponse({body: [makeEntry(totalEntries)]})
            }

            const after = parsed.searchParams.get('after');

            if (after) {
                const cursorPage = Number(after.replace('cursor-', ''));

                return jsonResponse({
                    body   : makeSlice(cursorPage),
                    headers: {link: `<https://api.github.com/repos/acme/opaque/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-${cursorPage + 1}>; rel="next"`}
                })
            }

            const page = Number(parsed.searchParams.get('page') || 1);

            if (page > 1) {
                return jsonResponse({body: {message: 'Pagination with the page parameter is not supported for large datasets'}, status: 422})
            }

            return jsonResponse({
                body   : makeSlice(1),
                headers: {link: '<https://api.github.com/repos/acme/opaque/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-2>; rel="next"'}
            })
        };

        connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), maxUnauthenticatedPages: 5});
        pipeline   = Neo.create(Pipeline, {
            connection,
            normalizer     : Neo.create(GitHubNormalizer),
            parser         : Neo.create(GitHubParser),
            workerExecution: 'app'
        });
        store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});
        store.on('progress', event => {
            if (event.phase === 'done') {
                doneMeta = event
            }
        });

        try {
            await store.load({params: {repo: 'acme/opaque'}});

            // 1 (page 1) + 1 (desc probe) + 1 (422 page probe) + 2 (cursor pages 2 & 3) = 5 requests
            expect(requests).toHaveLength(5);
            expect(store.count).toBe(300);
            expect(store.items[0].id).toBe(1);
            expect(store.items.at(-1).id).toBe(300);
            expect(doneMeta.coverageMode).toBe('partial');
            expect(doneMeta.sampled).toBe(false);
            expect(doneMeta.partial).toBe(true);
            expect(doneMeta.estimatedTotal).toBe(6100)
        } finally {
            store.destroy();
            pipeline.destroy()
        }

        // 3. Endpoint ignoring page=N and duplicating page 1 stops early instead of claiming "every 2nd of 6,100"
        requests.length = 0;
        doneMeta        = null;

        globalThis.fetch = async url => {
            requests.push(url);
            const parsed = new URL(url);

            if (parsed.searchParams.get('direction') === 'desc') {
                return jsonResponse({body: [makeEntry(totalEntries)]})
            }

            return jsonResponse({
                body   : makeSlice(1),
                headers: {link: '<https://api.github.com/repos/acme/stuck/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-2>; rel="next"'}
            })
        };

        connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage()});
        pipeline   = Neo.create(Pipeline, {
            connection,
            normalizer     : Neo.create(GitHubNormalizer),
            parser         : Neo.create(GitHubParser),
            workerExecution: 'app'
        });
        store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});
        store.on('progress', event => {
            if (event.phase === 'done') {
                doneMeta = event
            }
        });

        try {
            await store.load({params: {repo: 'acme/stuck'}});

            expect(requests.length).toBeLessThanOrEqual(4);
            expect(store.count).toBe(100);
            expect(doneMeta.coverageMode).toBe('partial');
            expect(doneMeta.sampled).toBe(false);
            expect(doneMeta.partial).toBe(true)
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('publishes the first cursor page before probing size so a rate-limited probe keeps 100 live rows and resumes without duplicates', async () => {
        let probeAttempts = 0;

        globalThis.fetch = async url => {
            const parsed = new URL(url);

            if (parsed.searchParams.get('direction') === 'desc') {
                probeAttempts++;

                if (probeAttempts === 1) {
                    const resetSec = Math.ceil((Date.now() + 80) / 1000);

                    return jsonResponse({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    })
                }

                return jsonResponse({body: [makeRawIssue({createdAt: '2025-05-01T00:00:00Z', number: 105})]})
            }

            if (parsed.searchParams.get('after') === 'cursor-p2') {
                return jsonResponse({
                    body: Array.from({length: 5}, (_, idx) => makeRawIssue({
                        createdAt: `2025-04-0${idx + 1}T00:00:00Z`,
                        number   : 101 + idx
                    }))
                })
            }

            return jsonResponse({
                body   : Array.from({length: 100}, (_, idx) => makeRawIssue({
                    createdAt: `2024-01-${String((idx % 28) + 1).padStart(2, '0')}T00:00:00Z`,
                    number   : idx + 1
                })),
                headers: {link: '<https://api.github.com/repos/acme/probe-limited/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-p2>; rel="next"'}
            })
        };

        const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage()}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline}),
              snapshots  = [];

        store.on('progress', event => snapshots.push({
            loadedCount: event.loadedCount,
            phase      : event.phase,
            storeCount : store.count
        }));

        try {
            await store.load({params: {repo: 'acme/probe-limited'}});

            const limited = snapshots.find(entry => entry.phase === 'rateLimited');

            expect(probeAttempts).toBe(2);
            expect(limited).toBeTruthy();
            expect(limited.storeCount).toBe(100);
            expect(limited.loadedCount).toBe(100);
            expect(store.count).toBe(105);

            const ids = store.items.map(row => row.id);

            expect(new Set(ids).size).toBe(105);
            expect(ids[0]).toBe(1);
            expect(ids.at(-1)).toBe(105)
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('maintains chronological card-to-light order and clears previous date readout when switching to an empty repository', () => {
        const store = Neo.create(Tickets);

        try {
            store.activeRepo = 'acme/order';
            store.add([
                {author: 'carol', closed: null, closedAt: null, createdAt: '2026-03-01', id: 30, kind: 'issue', number: 30, opened: 0, state: 'i', subs: 0},
                {author: 'alice', closed: null, closedAt: null, createdAt: '2024-01-01', id: 10, kind: 'issue', number: 10, opened: 0, state: 'i', subs: 0},
                {author: 'bob',   closed: null, closedAt: null, createdAt: '2025-02-01', id: 20, kind: 'pull',  number: 20, opened: 0, state: 'p', subs: 0}
            ]);

            const columns = store.buildColumns('acme/order');

            expect(store.items.map(row => row.id)).toEqual([10, 20, 30]);

            let running = 0;

            expect(columns.numbers.map(gap => running += gap)).toEqual([10, 20, 30])
        } finally {
            store.destroy()
        }

        // Switching TreeState from a populated repository to an empty one must clear dateText immediately
        try {
            const tickets = TreeState.stores.tickets;

            tickets.activeRepo = 'acme/populated';
            tickets.add([
                {author: 'alice', closed: null, closedAt: null, createdAt: '2024-01-10', id: 1, kind: 'issue', number: 1, opened: 0, state: 'i', subs: 0}
            ]);
            tickets.columns = tickets.buildColumns('acme/populated');
            TreeState.onTicketsLoad();
            TreeState.setData('time', 1);
            expect(TreeState.getData('dateText')).toBe('10 January 2024');

            tickets.set({activeRepo: 'acme/empty', columns: null, isLoaded: false, streamBatches: 0});
            tickets.clear();
            TreeState.setData({asOf: '', count: 0, dateText: '', repo: 'acme/empty', time: 0});
            TreeState.onTicketsProgress({error: {code: 'empty', repo: 'acme/empty'}, phase: 'error'});

            expect(TreeState.getData('dateText')).toBe('');
            expect(TreeState.getData('asOf')).toBe('');
            expect(TreeState.getData('count')).toBe(0);
            expect(TreeState.getData('errorText')).toContain('has no public issues or pull requests yet');

            // Coverage label formulas accurately reflect partial history and incomplete refresh without claiming "every Kth"
            TreeState.setData({
                coverageEnd        : '2020-04-10',
                coverageMode       : 'partial',
                coverageStart      : '2020-01-01',
                estimatedTotal     : 6100,
                isRefreshIncomplete: false,
                loadedCount        : 100,
                sampled            : false,
                sampleStep         : 1
            });
            expect(TreeState.getData('samplingText')).toContain('Partial history: showing 100 of ~6,100 (2020)');
            expect(TreeState.getData('samplingText')).not.toContain('every ');

            TreeState.setData({
                coverageEnd        : '2026-12-01',
                coverageMode       : 'sampled',
                coverageStart      : '2019-01-01',
                estimatedTotal     : 6100,
                isRefreshIncomplete: true,
                loadedCount        : 5900,
                sampled            : true,
                sampleStep         : 1
            });
            expect(TreeState.getData('samplingText')).toContain('Sampled: 5,900 of 6,100 across 2019–2026');
            expect(TreeState.getData('samplingText')).toContain('Incremental refresh paused at the request limit')
        } finally {
            emptyTree(TreeState)
        }
    })
});
