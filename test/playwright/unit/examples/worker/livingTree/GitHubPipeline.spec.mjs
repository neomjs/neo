/**
 * @file test/playwright/unit/examples/worker/livingTree/GitHubPipeline.spec.mjs
 * @summary Verifies dual-cursor GitHub REST fetching, faithful `page > 10` cursor enforcement, Cache Storage same-day vs
 * later-day `since=` refresh, rate-limit pause/auto-resume, cross-origin Link rejection, prototype-safe contributor
 * lookups, repository slug validation, honest mid-load incomplete reporting, cancellation and stale-load guards, and
 * token memory-only hygiene for the Living Tree example.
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

/**
 * @summary Wraps a fetch stand-in to enforce real GitHub REST pagination rules: numeric `page > 10` without a cursor returns 422.
 * @param {Function} handler Async `(url, init, parsedUrl) => Response`
 * @returns {Function}
 */
function withGitHubRules(handler) {
    return async (url, init) => {
        const parsed = new URL(url),
              page   = Number(parsed.searchParams.get('page') || 0),
              cursor = parsed.searchParams.get('after') || parsed.searchParams.get('before');

        if (page > 10 && !cursor) {
            return jsonResponse({
                body  : {message: 'Pagination with the page parameter is not supported for large datasets, please use cursor based pagination'},
                status: 422
            })
        }

        return handler(url, init, parsed)
    }
}

/**
 * @summary Creates a faithful cursor-paginating GitHub REST mock serving ascending and descending `Link: rel="next"` pages.
 * @param {Object}   data
 * @param {String}   [data.apiBase='https://api.github.com'] Base API origin.
 * @param {Object[]} data.items                              Full list of raw issue items in ascending chronological order.
 * @param {String}   data.repo                               Repository slug (`owner/name`).
 * @param {Array}    [data.requests]                         Optional array recording each incoming request.
 * @returns {Function}
 */
function createCursorRepoMock({apiBase='https://api.github.com', items, repo, requests=[]}) {
    return withGitHubRules(async (url, init, parsed) => {
        const direction = parsed.searchParams.get('direction') === 'desc' ? 'desc' : 'asc',
              perPage   = Math.max(1, Number(parsed.searchParams.get('per_page') || 100)),
              after     = parsed.searchParams.get('after'),
              since     = parsed.searchParams.get('since'),
              pageParam = Number(parsed.searchParams.get('page') || 0),
              offset    = after
                  ? Number(after.replace(/^(?:asc|desc)-/, ''))
                  : pageParam > 1
                      ? (pageParam - 1) * perPage
                      : 0,
              source    = since ? items.filter(item => (item.updated_at || item.created_at || '') >= since) : items,
              ordered   = direction === 'desc' ? [...source].reverse() : source,
              slice     = ordered.slice(offset, offset + perPage),
              nextOff   = offset + slice.length,
              headers   = {};

        requests.push({direction, headers: Object.fromEntries(new Headers(init?.headers)), offset, page: pageParam, since, url});

        if (nextOff < ordered.length) {
            const sinceQuery = since ? `&since=${encodeURIComponent(since)}` : '';

            headers.link = `<${apiBase}/repos/${repo}/issues?direction=${direction}&per_page=${perPage}&sort=created&state=all${sinceQuery}&after=${direction}-${nextOff}>; rel="next"`
        }

        return jsonResponse({body: slice, headers})
    })
}

/**
 * @summary Builds a synthetic chronological issue list spanning 2019–2026 for dual-cursor pagination tests.
 * @param {Number} count Total issues to generate.
 * @returns {Object[]}
 */
function createChronologicalIssues(count) {
    const originMs = Date.parse('2019-01-01T12:00:00Z'),
          endMs    = Date.parse('2026-12-01T12:00:00Z'),
          items    = [];

    for (let index = 0; index < count; index++) {
        const number    = index + 1,
              ratio     = count > 1 ? index / (count - 1) : 0,
              createdAt = new Date(Math.round(originMs + ratio * (endMs - originMs))).toISOString();

        items.push(makeRawIssue({
            author   : `dev${number % 6}`,
            createdAt,
            isPull   : number % 3 === 0,
            number,
            state    : number % 4 === 0 ? 'open' : 'closed',
            updatedAt: '2026-12-15T00:00:00Z'
        }))
    }

    return items
}

test.describe('Neo.examples.worker.livingTree.data.GitHubConnection & Pipeline', () => {
    let originalFetch;

    test.beforeEach(() => {
        originalFetch = globalThis.fetch
    });

    test.afterEach(() => {
        globalThis.fetch = originalFetch
    });

    test('builds chronological URLs, parses Link rel="next", and enforces faithful 422 page > 10 stand-in', async () => {
        const connection = Neo.create(GitHubConnection),
              mockFetch  = createCursorRepoMock({items: createChronologicalIssues(5), repo: 'neomjs/neo'});

        try {
            const ascUrl   = connection.buildIssueUrl({direction: 'asc', name: 'neo', owner: 'neomjs'}),
                  descUrl  = connection.buildIssueUrl({direction: 'desc', name: 'neo', owner: 'neomjs'}),
                  sinceUrl = connection.buildIssueUrl({name: 'neo', owner: 'neomjs', since: '2026-12-01T00:00:00Z'});

            expect(ascUrl).toBe('https://api.github.com/repos/neomjs/neo/issues?direction=asc&per_page=100&sort=created&state=all');
            expect(descUrl).toBe('https://api.github.com/repos/neomjs/neo/issues?direction=desc&per_page=100&sort=created&state=all');
            expect(sinceUrl).toBe('https://api.github.com/repos/neomjs/neo/issues?direction=asc&per_page=100&sort=created&state=all&since=2026-12-01T00%3A00%3A00Z');
            expect(GitHubConnection.parseNextUrl(
                '<https://api.github.com/repositories/1/issues?after=cursor-2>; rel="next"'
            )).toBe('https://api.github.com/repositories/1/issues?after=cursor-2');
            expect(GitHubConnection.parseNextUrl(null)).toBeNull();

            // Verify our GitHub stand-in faithfully rejects numeric page > 10 without cursor
            const refused = await mockFetch('https://api.github.com/repos/neomjs/neo/issues?direction=asc&per_page=100&sort=created&state=all&page=11'),
                  body    = await refused.json();

            expect(refused.status).toBe(422);
            expect(body.message).toContain('please use cursor based pagination')
        } finally {
            connection.destroy()
        }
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

    test('streams dual-cursor pages through Pipeline into Store and caches same-day vs later-day since refresh', async () => {
        const cacheStorage = createMemoryCacheStorage(),
              requests     = [],
              loadCounts   = [],
              progressLog  = [],
              baseItems    = [
                  makeRawIssue({author: 'alice', createdAt: '2024-01-01T00:00:00Z', number: 1, state: 'open', updatedAt: '2024-01-01T05:00:00Z'}),
                  makeRawIssue({author: 'bob', closedAt: '2024-06-05T00:00:00Z', createdAt: '2024-06-01T00:00:00Z', isPull: true, mergedAt: '2024-06-05T00:00:00Z', number: 2, state: 'closed', updatedAt: '2024-06-05T09:00:00Z'})
              ],
              cursorMock   = createCursorRepoMock({items: baseItems, repo: 'acme/demo', requests});

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            if (parsed.searchParams.has('since')) {
                requests.push({url});

                return jsonResponse({
                    body: [
                        makeRawIssue({author: 'alice', closedAt: '2025-02-01T00:00:00Z', createdAt: '2024-01-01T00:00:00Z', number: 1, state: 'closed', updatedAt: '2025-02-01T12:00:00Z'}),
                        makeRawIssue({author: 'carol', createdAt: '2025-02-02T00:00:00Z', isPull: true, number: 3, state: 'open', updatedAt: '2025-02-02T12:00:00Z'})
                    ]
                })
            }

            return cursorMock(url, init)
        });

        const connection = Neo.create(GitHubConnection, {cacheStorage, perPage: 1}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Tickets, {activeRepo: 'acme/demo', pipeline});

        store.on('load', () => loadCounts.push(store.count));
        store.on('progress', event => progressLog.push(event));

        try {
            // 1. Fresh multi-page dual-cursor fetch records `since` as the moment of the very first request
            const firstRequestAt = '2026-06-05T09:00:00.000Z';

            connection.nowIso = () => firstRequestAt;
            await store.load({params: {repo: 'acme/demo'}});

            expect(store.count).toBe(2);
            expect(store.items.map(r => r.id).sort((a, b) => a - b)).toEqual([1, 2]);
            expect(loadCounts.at(-1)).toBe(2);
            expect(requests.every(r => !r.page || r.page <= 10)).toBe(true);

            // Verify Cache Storage has no titles or bodies and saved `since` from the very first request
            const rawCached = cacheStorage.buckets.get('neo-living-tree-github-v1').get('https://living-tree.cache/v1/repos/acme/demo');

            expect(rawCached).toBeTruthy();
            expect(rawCached).not.toContain('must be stripped');
            expect(rawCached).not.toContain('must never enter cache');
            expect(JSON.parse(rawCached).since).toBe(firstRequestAt);

            // 2. Same UTC day reload -> ZERO GitHub API requests
            requests.length = 0;
            await store.load({params: {repo: 'acme/demo'}});

            expect(requests).toHaveLength(0);
            expect(store.count).toBe(2);
            expect(progressLog.some(p => p.fromCache === true)).toBe(true);

            // 3. Simulate a later UTC day -> ONE request carrying `since=<firstRequestAt - 1h>` (clock-skew overlap)
            const mutated = JSON.parse(rawCached);

            mutated.fetchedDay = '2024-06-10';
            cacheStorage.buckets.get('neo-living-tree-github-v1').set('https://living-tree.cache/v1/repos/acme/demo', JSON.stringify(mutated));

            requests.length = 0;
            await store.load({params: {repo: 'acme/demo'}});

            expect(requests).toHaveLength(1);
            expect(requests[0].url).toContain(`since=${encodeURIComponent(GitHubConnection.shiftIso(firstRequestAt, -3600000))}`);
            expect(store.count).toBe(3);
            expect(store.items.map(r => [r.id, r.state])).toEqual([[1, 'I'], [2, 'M'], [3, 'p']])
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('alternates asc and desc Link cursors until they meet, dedupes overlap, and handles large partial loads + token resume without page > 10', async () => {
        // 1. Medium 1,550-issue repo (16 pages > GitHub's 10-page numeric wall) meets cleanly in the middle
        const mediumItems    = createChronologicalIssues(1550),
              mediumRequests = [];

        globalThis.fetch = createCursorRepoMock({items: mediumItems, repo: 'acme/medium', requests: mediumRequests});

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
            store.activeRepo = 'acme/medium';
            await store.load({params: {repo: 'acme/medium'}});

            expect(mediumRequests).toHaveLength(16);
            expect(mediumRequests.every(r => r.page === 0)).toBe(true);
            expect(mediumRequests.slice(0, 6).map(r => r.direction)).toEqual(['asc', 'desc', 'asc', 'desc', 'asc', 'desc']);

            const ids = store.items.map(row => row.id);

            expect(store.count).toBe(1550);
            expect(new Set(ids).size).toBe(1550);
            expect(ids[0]).toBe(1);
            expect(ids.at(-1)).toBe(1550);

            let runningId = 0;

            expect(store.columns.numbers.map(gap => runningId += gap)).toEqual(ids);
            expect(doneMeta.coverageMode).toBe('full');
            expect(doneMeta.partial).toBe(false)
        } finally {
            store.destroy();
            pipeline.destroy()
        }

        // 2. Large 11,700-issue repo stops cleanly at 60 requests (first 3,000 + last 3,000), caches partial, then resumes middle with a token
        const largeItems    = createChronologicalIssues(11700),
              largeRequests = [],
              cacheStorage  = createMemoryCacheStorage();

        globalThis.fetch = createCursorRepoMock({items: largeItems, repo: 'acme/large', requests: largeRequests});

        connection = Neo.create(GitHubConnection, {cacheStorage});
        pipeline   = Neo.create(Pipeline, {
            connection,
            normalizer     : Neo.create(GitHubNormalizer),
            parser         : Neo.create(GitHubParser),
            workerExecution: 'app'
        });
        store      = Neo.create(Tickets, {pipeline});
        doneMeta   = null;
        store.on('progress', event => {
            if (event.phase === 'done') {
                doneMeta = event
            }
        });

        try {
            store.activeRepo = 'acme/large';
            await store.load({params: {repo: 'acme/large'}});

            expect(largeRequests).toHaveLength(60);
            expect(largeRequests.every(r => r.page === 0)).toBe(true);
            expect(largeRequests.filter(r => r.direction === 'asc')).toHaveLength(30);
            expect(largeRequests.filter(r => r.direction === 'desc')).toHaveLength(30);

            expect(store.count).toBe(6000);
            expect(store.items[0].id).toBe(1);
            expect(store.items[2999].id).toBe(3000);
            expect(store.items[3000].id).toBe(8701);
            expect(store.items.at(-1).id).toBe(11700);
            expect(doneMeta.coverageMode).toBe('partial');
            expect(doneMeta.partial).toBe(true);
            expect(doneMeta.ascCount).toBe(3000);
            expect(doneMeta.descCount).toBe(3000);

            // Verify honest dual-cursor partial coverage formula
            TreeState.setData({
                ascCount           : doneMeta.ascCount,
                coverageEnd        : doneMeta.coverageEnd,
                coverageMode       : doneMeta.coverageMode,
                coverageStart      : doneMeta.coverageStart,
                descCount          : doneMeta.descCount,
                errorCode          : null,
                isRefreshIncomplete: false,
                loadedCount        : doneMeta.loadedCount
            });
            expect(TreeState.getData('samplingText')).toContain('Partial history: 6,000 loaded — first 3,000 and last 3,000 (2019–2026)');
            expect(TreeState.getData('samplingText')).toContain('middle is not loaded yet');
            expect(TreeState.getData('samplingText')).not.toContain('every ');

            // Same-day revisit without a token makes 0 requests and keeps partial status
            largeRequests.length = 0;
            doneMeta             = null;
            await store.load({params: {repo: 'acme/large'}});
            expect(largeRequests).toHaveLength(0);
            expect(store.count).toBe(6000);
            expect(doneMeta.partial).toBe(true);

            // Adding a token resumes from the saved asc/desc cursors to fill ONLY the middle (~58 cursor requests + 1 trailing since= refresh)
            await pipeline.execute('setToken', {token: 'ghp_ResumeMiddleToken123'});
            largeRequests.length = 0;
            doneMeta             = null;
            await store.load({params: {repo: 'acme/large'}});

            const cursorReqs  = largeRequests.filter(r => !r.since),
                  refreshReqs = largeRequests.filter(r => Boolean(r.since));

            expect(cursorReqs.length).toBeLessThanOrEqual(58);
            expect(refreshReqs).toHaveLength(1);
            expect(largeRequests.every(r => r.page === 0)).toBe(true);
            expect(store.count).toBe(11700);
            expect(new Set(store.items.map(row => row.id)).size).toBe(11700);
            expect(doneMeta.coverageMode).toBe('full');
            expect(doneMeta.partial).toBe(false)
        } finally {
            emptyTree(TreeState);
            store.destroy();
            pipeline.destroy()
        }
    });

    test('pauses on 403 X-RateLimit-Reset while keeping loaded pages from both ends, then automatically resumes without duplicates', async () => {
        const items    = createChronologicalIssues(250),
              baseMock = createCursorRepoMock({items, repo: 'acme/limited'}),
              requests = [];
        let   descHits = 0,
              asc2Hits = 0;

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            requests.push(url);
            const direction = parsed.searchParams.get('direction'),
                  after     = parsed.searchParams.get('after');

            // Rate-limit the initial desc request after asc page 1 is already live
            if (direction === 'desc' && !after) {
                descHits++;

                if (descHits === 1) {
                    const resetSec = Math.ceil((Date.now() + 80) / 1000);

                    return jsonResponse({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    })
                }
            }

            // Rate-limit asc page 2 after both ends already contributed 100 lights each
            if (direction === 'asc' && after === 'asc-100') {
                asc2Hits++;

                if (asc2Hits === 1) {
                    const resetSec = Math.ceil((Date.now() + 80) / 1000);

                    return jsonResponse({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    })
                }
            }

            return baseMock(url, init)
        });

        const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), minRateLimitWaitMs: 50}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline}),
              snapshots  = [];

        store.on('progress', event => snapshots.push({
            ascCount   : event.ascCount,
            descCount  : event.descCount,
            loadedCount: event.loadedCount,
            phase      : event.phase,
            resetAt    : event.resetAt,
            storeCount : store.count
        }));

        try {
            await store.load({params: {repo: 'acme/limited'}});

            const pauses = snapshots.filter(entry => entry.phase === 'rateLimited');

            expect(descHits).toBe(2);
            expect(asc2Hits).toBe(2);
            expect(pauses).toHaveLength(2);
            expect(pauses[0].storeCount).toBe(100);
            expect(pauses[0].resetAt).toBeGreaterThan(0);
            expect(pauses[1].storeCount).toBe(200);
            expect(pauses[1].ascCount).toBe(100);
            expect(pauses[1].descCount).toBe(100);
            expect(snapshots.some(entry => entry.phase === 'resuming')).toBe(true);

            const ids = store.items.map(row => row.id);

            expect(store.count).toBe(250);
            expect(new Set(ids).size).toBe(250)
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

        globalThis.fetch = withGitHubRules(async (url, init) => {
            seenHeaders.push(Object.fromEntries(new Headers(init?.headers)));

            return jsonResponse({
                body: [makeRawIssue({createdAt: '2024-05-01T00:00:00Z', number: 1})]
            })
        });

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

    test('refuses cross-origin Link rel="next" hops and never sends Authorization to another origin', async () => {
        const secret       = 'ghp_MustNeverLeakToEvilOrigin42',
              evilRequests = [],
              apiRequests  = [],
              cacheStorage = createMemoryCacheStorage();

        globalThis.fetch = withGitHubRules(async (url, init) => {
            const parsed = new URL(url);

            if (parsed.origin !== 'https://api.github.com') {
                evilRequests.push({headers: Object.fromEntries(new Headers(init?.headers)), url});
                return jsonResponse({body: []})
            }

            apiRequests.push({headers: Object.fromEntries(new Headers(init?.headers)), url});

            return jsonResponse({
                body   : [
                    makeRawIssue({createdAt: '2024-01-01T00:00:00Z', number: 1}),
                    makeRawIssue({createdAt: '2024-01-02T00:00:00Z', number: 2})
                ],
                headers: {link: '<https://evil.example/next?after=steal>; rel="next"'}
            })
        });

        const connection = Neo.create(GitHubConnection, {cacheStorage}),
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
            await pipeline.execute('setToken', {token: secret});
            await store.load({params: {repo: 'acme/cross-origin'}});

            // Evil host never received a request or Authorization header
            expect(evilRequests).toHaveLength(0);
            expect(apiRequests).toHaveLength(1);
            expect(apiRequests[0].headers.authorization).toBe(`Bearer ${secret}`);

            // Page 1 rows remain visible, crossOrigin error is emitted, and incomplete response is NOT cached
            expect(store.count).toBe(2);
            expect(errors).toHaveLength(1);
            expect(errors[0].code).toBe('crossOrigin');
            expect(errors[0].loadedCount).toBe(2);
            expect(cacheStorage.buckets.get('neo-living-tree-github-v1')?.size ?? 0).toBe(0);

            // Protocol-relative and different-port origins are also rejected before fetch
            expect(connection.parseSafeNextUrl('<//evil.example/next>; rel="next"')).toEqual({refused: true, url: null});
            expect(connection.parseSafeNextUrl('<http://api.github.com/next>; rel="next"')).toEqual({refused: true, url: null});
            expect(connection.parseSafeNextUrl('<https://api.github.com/repositories/1/issues?after=ok>; rel="next"')).toEqual({
                refused: false,
                url    : 'https://api.github.com/repositories/1/issues?after=ok'
            });

            await expect(connection.fetchPage({
                name : 'cross-origin',
                owner: 'acme',
                url  : 'https://evil.example/direct'
            })).rejects.toMatchObject({code: 'crossOrigin'});
            expect(evilRequests).toHaveLength(0)
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('renders prototype-property contributor logins (constructor, toString, valueOf, __proto__) without Object.prototype pollution', () => {
        const store  = Neo.create(Tickets),
              layout = Neo.create(TreeLayout);

        try {
            // 1. Direct plain-object `team: {}` lookup in TreeLayout must never hit Object.prototype
            const plainTeamHistory = {
                asOf   : '2025-02-01',
                authors: ['founder', 'constructor', 'toString', 'valueOf', '__proto__'],
                by     : [0, 1, 2, 3, 4],
                days   : [0, 10, 10, 10, 10],
                files  : {},
                first  : '2025-01-01',
                fork   : '2025-01-05',
                marks  : 'iiiii',
                numbers: [1, 1, 1, 1, 1],
                open   : [-1, -1, -1, -1, -1],
                subs   : {},
                team   : {},
                trunk  : []
            };

            const plainScene = layout.grow(plainTeamHistory);

            expect(plainScene.labels.texts).toEqual(['Community']);
            expect(plainScene.labels.texts.every(text => typeof text === 'string' && !text.includes('native code'))).toBe(true);

            // 2. Full Tickets#buildColumns -> TreeLayout#grow pipeline with prototype-property logins
            store.add([
                {author: 'founder',     closed: null, closedAt: null, createdAt: '2025-01-01', id: 1, kind: 'issue', number: 1, opened: 0, state: 'i', subs: 0},
                {author: 'constructor', closed: null, closedAt: null, createdAt: '2025-01-10', id: 2, kind: 'issue', number: 2, opened: 9, state: 'i', subs: 0},
                {author: 'toString',    closed: null, closedAt: null, createdAt: '2025-01-12', id: 3, kind: 'issue', number: 3, opened: 11, state: 'i', subs: 0},
                {author: 'valueOf',     closed: null, closedAt: null, createdAt: '2025-01-14', id: 4, kind: 'issue', number: 4, opened: 13, state: 'i', subs: 0},
                {author: '__proto__',   closed: null, closedAt: null, createdAt: '2025-01-16', id: 5, kind: 'issue', number: 5, opened: 15, state: 'i', subs: 0}
            ]);

            const columns = store.buildColumns('acme/proto-logins'),
                  scene   = layout.grow(columns);

            expect(columns.team instanceof Map).toBe(true);
            expect(columns.team.get('constructor')).toBe('constructor');
            expect(columns.team.get('toString')).toBe('toString');
            expect(columns.team.get('valueOf')).toBe('valueOf');
            expect(columns.team.get('__proto__')).toBe('__proto__');

            expect(scene.labels.texts.sort()).toEqual(['__proto__', 'constructor', 'toString', 'valueOf']);
            expect(scene.labels.texts.every(text => typeof text === 'string' && !text.includes('function '))).toBe(true);
            expect(scene.positions.findIndex(Number.isNaN)).toBe(-1);

            // 3. TreeState#describe on bundled (non-custom) columns also stays prototype-safe
            const tickets = TreeState.stores.tickets;

            tickets.columns = {...plainTeamHistory, repo: null};
            tickets.add([
                {author: 'constructor', closed: null, id: 1, opened: 0, state: 'i', subs: 0},
                {author: 'toString',    closed: null, id: 2, opened: 1, state: 'i', subs: 0},
                {author: 'valueOf',     closed: null, id: 3, opened: 2, state: 'i', subs: 0}
            ]);

            expect(TreeState.describe(0).openedText).toBe('Opened by constructor on 1 January 2025');
            expect(TreeState.describe(1).openedText).toBe('Opened by toString on 2 January 2025');
            expect(TreeState.describe(2).openedText).toBe('Opened by valueOf on 3 January 2025')
        } finally {
            emptyTree(TreeState);
            layout.destroy();
            store.destroy()
        }
    });

    test('rejects path traversal and malformed repository slugs while normalizing GitHub HTTPS, query, hash, and SSH inputs', async () => {
        // Accepted and normalized forms
        expect(TreeState.parseRepoInput('')).toBe('');
        expect(TreeState.parseRepoInput('   ')).toBe('');
        expect(TreeState.parseRepoInput('preactjs/preact')).toBe('preactjs/preact');
        expect(TreeState.parseRepoInput('https://github.com/vuejs/core.git')).toBe('vuejs/core');
        expect(TreeState.parseRepoInput('github.com/sveltejs/svelte/issues')).toBe('sveltejs/svelte');
        expect(TreeState.parseRepoInput('https://github.com/acme/small?tab=readme')).toBe('acme/small');
        expect(TreeState.parseRepoInput('https://github.com/acme/small#readme')).toBe('acme/small');
        expect(TreeState.parseRepoInput('https://github.com/acme/small/?tab=readme#install')).toBe('acme/small');
        expect(TreeState.parseRepoInput('git@github.com:acme/small.git')).toBe('acme/small');
        expect(TreeState.parseRepoInput('ssh://git@github.com/acme/small.git')).toBe('acme/small');

        // Rejected path traversal and invalid owner/repo inputs
        const rejected = [
            '../..',
            './foo',
            'acme/..',
            'acme/.',
            'acme/...git',
            'acme/.git',
            '../issues',
            'https://github.com/../..',
            'https://github.com/acme/..',
            '-bad/repo',
            'bad-/repo',
            `${'a'.repeat(40)}/repo`,
            `acme/${'a'.repeat(101)}`,
            'acme//small',
            'invalid-slug-without-slash',
            'bad/name?token=123',
            'https://evil.example/acme/small'
        ];

        for (const bad of rejected) {
            expect(TreeState.parseRepoInput(bad), `TreeState.parseRepoInput(${bad})`).toBeNull();
            expect(GitHubConnection.isValidRepoSlug(bad), `GitHubConnection.isValidRepoSlug(${bad})`).toBe(false)
        }

        // Connection-level guard also rejects traversal with zero network requests
        const fetched    = [],
              connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage()}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              }),
              store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline}),
              errors     = [];

        globalThis.fetch = async url => {
            fetched.push(url);
            return jsonResponse({body: []})
        };
        store.on('progress', event => {
            if (event.phase === 'error') {
                errors.push(event.error)
            }
        });

        try {
            await store.load({params: {repo: '../..'}});

            expect(fetched).toHaveLength(0);
            expect(errors).toHaveLength(1);
            expect(errors[0].code).toBe('invalidRepo')
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });

    test('preserves page 1 lights on mid-load failure with incomplete status and never fabricates totals from highest issue number', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline;

        // 1. Mid-load network failure on page 2 keeps page 1's 100 lights and visibly reports incomplete stop
        const cacheStorage = createMemoryCacheStorage();

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            if (parsed.searchParams.get('direction') === 'desc') {
                throw new TypeError('Network dropped mid-load')
            }

            return jsonResponse({
                body   : createChronologicalIssues(100),
                headers: {link: '<https://api.github.com/repos/acme/mid-fail/issues?direction=asc&per_page=100&sort=created&state=all&after=asc-100>; rel="next"'}
            })
        });

        let connection = Neo.create(GitHubConnection, {cacheStorage}),
            pipeline   = Neo.create(Pipeline, {
                connection,
                normalizer     : Neo.create(GitHubNormalizer),
                parser         : Neo.create(GitHubParser),
                workerExecution: 'app'
            });

        tickets.githubPipeline = pipeline;

        try {
            await TreeState.openRepo('acme/mid-fail', {force: true});

            expect(tickets.count).toBe(100);
            expect(TreeState.getData('count')).toBe(100);
            expect(TreeState.getData('isIncomplete')).toBe(true);
            expect(TreeState.getData('coverageMode')).toBe('partial');
            expect(TreeState.getData('isLoadingRepo')).toBe(false);
            expect(TreeState.getData('errorText')).toContain('100 loaded — stopped early');
            expect(TreeState.getData('errorText')).toContain('remaining items were not loaded');
            expect(TreeState.getData('hintText')).not.toContain('The history ends on');

            // Rule 1: mid-load interruption saves partial snapshot + cursors instead of discarding fetched pages
            const pausedRaw = cacheStorage.buckets.get('neo-living-tree-github-v1')?.get('https://living-tree.cache/v1/repos/acme/mid-fail'),
                  paused    = pausedRaw ? JSON.parse(pausedRaw) : null;

            expect(paused?.partial).toBe(true);
            expect(paused?.items).toHaveLength(100);
            expect(paused?.pendingAscUrl).toContain('after=asc-100');
            expect(paused?.descStarted).toBe(false);
            expect(paused?.since).toBeTruthy()
        } finally {
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }

        // 2. Sparse issue numbering (20 real issues numbered up to 3,700 due to discussions) never fabricates "of 37" or "of 3,700"
        const sparseItems = Array.from({length: 20}, (_, index) => makeRawIssue({
            createdAt: `2025-01-${String(index + 1).padStart(2, '0')}T12:00:00Z`,
            number   : index === 19 ? 3700 : (index + 1) * 10
        }));

        globalThis.fetch = createCursorRepoMock({items: sparseItems, repo: 'acme/sparse'});

        connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), perPage: 10});
        pipeline   = Neo.create(Pipeline, {
            connection,
            normalizer     : Neo.create(GitHubNormalizer),
            parser         : Neo.create(GitHubParser),
            workerExecution: 'app'
        });

        const observedProgress = [];

        tickets.githubPipeline = pipeline;

        const listenerId = tickets.on('progress', () => {
            const text = TreeState.getData('progressText');

            if (text) {
                observedProgress.push(text)
            }
        });

        try {
            await TreeState.openRepo('acme/sparse', {force: true});

            expect(tickets.count).toBe(20);
            expect(TreeState.getData('count')).toBe(20);
            expect(TreeState.getData('coverageMode')).toBe('full');
            expect(TreeState.getData('isIncomplete')).toBe(false);
            expect(TreeState.getData('progressText')).toBe('');
            expect(observedProgress.length).toBeGreaterThan(0);

            for (const text of observedProgress) {
                expect(text).not.toMatch(/\bof\s+\d/i);
                expect(text).not.toContain('37');
                expect(text).not.toContain('3,700')
            }

            expect(observedProgress.some(text => text.includes('10 loaded'))).toBe(true)
        } finally {
            tickets.un('progress', listenerId);
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('aborts an in-flight repository load when switching to a new repository', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline,
              slowSignals      = [],
              slowRequests     = [];
        let   releaseSlowPage2,
              slowPage2Started;
        const slowPage2Gate    = new Promise(resolve => {releaseSlowPage2 = resolve}),
              slowPage2Reached = new Promise(resolve => {slowPage2Started = resolve});

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            if (parsed.pathname.includes('/acme/slow/')) {
                slowRequests.push(url);
                slowSignals.push(init?.signal);

                if (parsed.searchParams.get('direction') === 'desc') {
                    slowPage2Started();

                    await new Promise((resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {once: true});
                        slowPage2Gate.then(resolve)
                    });

                    return jsonResponse({body: [makeRawIssue({createdAt: '2025-05-01T00:00:00Z', number: 2})]})
                }

                return jsonResponse({
                    body   : [makeRawIssue({createdAt: '2025-01-01T00:00:00Z', number: 1})],
                    headers: {link: '<https://api.github.com/repos/acme/slow/issues?direction=asc&per_page=100&sort=created&state=all&after=asc-1>; rel="next"'}
                })
            }

            return jsonResponse({
                body: [makeRawIssue({createdAt: '2026-01-01T00:00:00Z', number: 77})]
            })
        });

        const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), minRateLimitWaitMs: 50}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        tickets.githubPipeline = pipeline;

        try {
            const firstLoad = TreeState.openRepo('acme/slow', {force: true});

            await slowPage2Reached;
            expect(slowSignals.at(-1)?.aborted).toBe(false);

            const secondLoad = TreeState.openRepo('acme/fast', {force: true});

            await secondLoad;
            releaseSlowPage2();
            await firstLoad;

            expect(slowSignals.at(-1)?.aborted).toBe(true);
            expect(slowRequests).toHaveLength(2);
            expect(TreeState.getData('repo')).toBe('acme/fast');
            expect(TreeState.getData('isLoadingRepo')).toBe(false);
            expect(tickets.items.map(row => row.id)).toEqual([77])
        } finally {
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('prevents late-resolving rows and events from a previous repository from landing in the new tree', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline;
        let   releaseLateFetch,
              lateFetchStarted;
        const lateFetchGate    = new Promise(resolve => {releaseLateFetch = resolve}),
              lateFetchReached = new Promise(resolve => {lateFetchStarted = resolve});

        // Simulate a fetch that ignores AbortSignal and resolves late after the new repository finishes
        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            if (parsed.pathname.includes('/acme/old/')) {
                if (parsed.searchParams.get('direction') === 'desc') {
                    lateFetchStarted();
                    await lateFetchGate;

                    return jsonResponse({
                        body: [
                            makeRawIssue({createdAt: '2024-06-01T00:00:00Z', number: 101}),
                            makeRawIssue({createdAt: '2024-06-02T00:00:00Z', number: 102})
                        ]
                    })
                }

                return jsonResponse({
                    body   : [makeRawIssue({createdAt: '2024-01-01T00:00:00Z', number: 100})],
                    headers: {link: '<https://api.github.com/repos/acme/old/issues?direction=asc&per_page=100&sort=created&state=all&after=asc-1>; rel="next"'}
                })
            }

            return jsonResponse({
                body: [
                    makeRawIssue({createdAt: '2026-02-01T00:00:00Z', number: 501}),
                    makeRawIssue({createdAt: '2026-02-02T00:00:00Z', number: 502})
                ]
            })
        });

        const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), minRateLimitWaitMs: 50}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        tickets.githubPipeline = pipeline;

        try {
            const oldLoad = TreeState.openRepo('acme/old', {force: true});

            await lateFetchReached;
            const oldLoadId = tickets.activeLoadId;

            await TreeState.openRepo('acme/new', {force: true});
            expect(tickets.items.map(row => row.id)).toEqual([501, 502]);

            // 1. Late-resolving fetch from acme/old must be discarded
            releaseLateFetch();
            await oldLoad;

            expect(tickets.items.map(row => row.id)).toEqual([501, 502]);
            expect(TreeState.getData('repo')).toBe('acme/new');
            expect(TreeState.getData('errorCode')).toBeNull();
            expect(TreeState.getData('isLoadingRepo')).toBe(false);

            // 2. Even an already-queued Data Worker row batch or stale progress event from acme/old is dropped by Tickets/TreeState
            tickets.addLoadedItems([{
                _loadId  : oldLoadId,
                _repo    : 'acme/old',
                author   : 'intruder',
                closed   : null,
                closedAt : null,
                createdAt: '2024-03-01',
                id       : 999,
                kind     : 'issue',
                number   : 999,
                opened   : 0,
                state    : 'i',
                subs     : 0
            }], true);

            TreeState.onTicketsProgress({error: {code: 'offline', loadId: oldLoadId, repo: 'acme/old'}, loadId: oldLoadId, phase: 'error', repo: 'acme/old'});
            TreeState.onTicketsProgress({loadId: oldLoadId, phase: 'aborted', repo: 'acme/old'});

            expect(tickets.items.map(row => row.id)).toEqual([501, 502]);
            expect(TreeState.getData('errorCode')).toBeNull();
            expect(TreeState.getData('repo')).toBe('acme/new');

            // 3. Stale GitHub rows arriving after returning to bundled Neo.mjs (activeRepo: null) are also dropped
            tickets.activeRepo = null;
            tickets.activeLoadId++;
            tickets.addLoadedItems([{
                _loadId  : oldLoadId,
                _repo    : 'acme/old',
                author   : 'intruder',
                closed   : null,
                closedAt : null,
                createdAt: '2024-03-01',
                id       : 1000,
                kind     : 'issue',
                number   : 1000,
                opened   : 0,
                state    : 'i',
                subs     : 0
            }], true);

            expect(tickets.items.some(row => row.id === 1000)).toBe(false)
        } finally {
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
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
            globalThis.fetch = withGitHubRules(mockFetch);

            const connection = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage(), minRateLimitWaitMs: 50}),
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
            expect(singleDayColumns.team).toEqual(new Map([['founder', 'founder']]));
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
                          ascCount    : 2,
                          complete    : true,
                          coverageMode: 'full',
                          descCount   : 0,
                          fetchedDay  : '2024-06-10',
                          fetchedPages: 1,
                          items       : [
                              {a: 'alice', c: null, d: '2024-01-01', k: 'i', n: 1, s: 'i'},
                              {a: 'bob',   c: null, d: '2024-06-01', k: 'i', n: 2, s: 'i'}
                          ],
                          lastUpdatedAt: initialCursor,
                          partial      : false,
                          repo         : 'acme/paged-refresh',
                          version      : 2
                      }
                  }))
              };

        // 1. Paginated incremental refresh within budget follows rel="next", retains row 103, and advances `since` to refresh start
        await seedAgedCache();
        const requests             = [],
              refreshStartIso      = '2026-03-01T10:00:00.000Z',
              refreshStartSkewIso  = GitHubConnection.shiftIso(refreshStartIso, -3600000),
              initialCursorSkewIso = GitHubConnection.shiftIso(initialCursor, -3600000);

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            requests.push(url);

            if (parsed.searchParams.get('after') === 'refresh-p2') {
                return jsonResponse({body: page2Changes})
            }

            if (parsed.searchParams.get('since') === refreshStartSkewIso) {
                return jsonResponse({body: []})
            }

            return jsonResponse({
                body   : page1Changes,
                headers: {link: '<https://api.github.com/repos/acme/paged-refresh/issues?state=all&sort=created&direction=asc&per_page=100&since=2024-06-05T08%3A00%3A00.000Z&after=refresh-p2>; rel="next"'}
            })
        });

        let connection = Neo.create(GitHubConnection, {cacheStorage}),
            pipeline   = Neo.create(Pipeline, {
                connection,
                normalizer     : Neo.create(GitHubNormalizer),
                parser         : Neo.create(GitHubParser),
                workerExecution: 'app'
            }),
            store      = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});

        connection.nowIso = () => refreshStartIso;

        try {
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(requests).toHaveLength(2);
            expect(store.count).toBe(103);
            expect(store.items.some(row => row.id === 103)).toBe(true);

            const savedAfterFull = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            expect(savedAfterFull.items).toHaveLength(103);
            expect(savedAfterFull.since).toBe(refreshStartIso);
            expect(savedAfterFull.refreshIncomplete).toBe(false);
            expect(savedAfterFull.pendingRefreshUrl).toBeNull();

            // Aging again queries from refreshStartIso - 1h with 1 request and misses nothing because row 103 is already cached
            savedAfterFull.fetchedDay = '2024-06-10';
            cacheStorage.buckets.get('neo-living-tree-github-v1').set(cacheKey, JSON.stringify(savedAfterFull));
            requests.length = 0;

            await store.load({params: {repo: 'acme/paged-refresh'}});
            expect(requests).toHaveLength(1);
            expect(requests[0]).toContain(encodeURIComponent(refreshStartSkewIso));
            expect(store.count).toBe(103)
        } finally {
            store.destroy();
            pipeline.destroy()
        }

        // 2. Budget-limited incremental refresh preserves the unadvanced cursor, marks refreshIncomplete, and recovers row 103 on next load
        await seedAgedCache();
        requests.length = 0;

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            requests.push(url);

            if (parsed.searchParams.get('after') === 'refresh-p2') {
                return jsonResponse({body: page2Changes})
            }

            return jsonResponse({
                body   : page1Changes,
                headers: {link: '<https://api.github.com/repos/acme/paged-refresh/issues?state=all&sort=created&direction=asc&per_page=100&since=2024-06-05T09%3A00%3A00Z&after=refresh-p2>; rel="next"'}
            })
        });

        const progressEvents = [];

        connection        = Neo.create(GitHubConnection, {cacheStorage, maxUnauthenticatedPages: 1});
        connection.nowIso = () => refreshStartIso;
        pipeline          = Neo.create(Pipeline, {
            connection,
            normalizer     : Neo.create(GitHubNormalizer),
            parser         : Neo.create(GitHubParser),
            workerExecution: 'app'
        });
        store             = Neo.create(Store, {autoInitRecords: false, model: TicketModel, pipeline});
        store.on('progress', event => progressEvents.push(event));

        try {
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(requests).toHaveLength(1);
            expect(store.count).toBe(102);

            const doneEvent   = progressEvents.findLast(event => event.phase === 'done'),
                  savedMidway = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            expect(doneEvent.incompleteRefresh).toBe(true);
            expect(savedMidway.since).toBe(initialCursor);
            expect(savedMidway.pendingSinceAt).toBe(refreshStartIso);
            expect(savedMidway.fetchedDay).toBe('2024-06-10');
            expect(savedMidway.refreshIncomplete).toBe(true);
            expect(savedMidway.pendingRefreshUrl).toContain('after=refresh-p2');

            // Next load resumes from pendingRefreshUrl and commits refreshStartIso once page 2 completes
            requests.length       = 0;
            progressEvents.length = 0;
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(requests).toHaveLength(1);
            expect(requests[0]).toContain('after=refresh-p2');
            expect(store.count).toBe(103);
            expect(store.items.some(row => row.id === 103)).toBe(true);

            const doneRecovered  = progressEvents.findLast(event => event.phase === 'done'),
                  savedRecovered = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            expect(doneRecovered.incompleteRefresh).toBe(false);
            expect(savedRecovered.since).toBe(refreshStartIso);
            expect(savedRecovered.refreshIncomplete).toBe(false);
            expect(savedRecovered.pendingRefreshUrl).toBeNull()
        } finally {
            store.destroy();
            pipeline.destroy()
        }

        // 3. Stale pendingRefreshUrl (410) falls back to the unadvanced since= cursor and still recovers row 103
        await seedAgedCache();
        requests.length = 0;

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

            let staleRejected = false;

            globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
                requests.push(url);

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
            });

            requests.length = 0;
            await store.load({params: {repo: 'acme/paged-refresh'}});

            expect(store.count).toBe(103);
            expect(store.items.some(row => row.id === 103)).toBe(true);
            expect(requests.some(url => url.includes(`since=${encodeURIComponent(initialCursorSkewIso)}`))).toBe(true)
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

            // Honest partial history & incomplete refresh formulas
            TreeState.setData({
                ascCount           : 100,
                coverageEnd        : '2020-04-10',
                coverageMode       : 'partial',
                coverageStart      : '2020-01-01',
                descCount          : 0,
                errorCode          : null,
                isRefreshIncomplete: false,
                loadedCount        : 100
            });
            expect(TreeState.getData('samplingText')).toContain('Partial history: 100 loaded (2020) — remaining items not loaded');
            expect(TreeState.getData('samplingText')).not.toContain('every ');

            TreeState.setData({
                ascCount           : 3000,
                coverageEnd        : '2026-12-01',
                coverageMode       : 'partial',
                coverageStart      : '2019-01-01',
                descCount          : 3000,
                errorCode          : null,
                isRefreshIncomplete: true,
                loadedCount        : 6000
            });
            expect(TreeState.getData('samplingText')).toContain('Partial history: 6,000 loaded — first 3,000 and last 3,000 (2019–2026)');
            expect(TreeState.getData('samplingText')).toContain('Incremental refresh paused at the request limit')
        } finally {
            emptyTree(TreeState)
        }
    });

    test('saves a rate-limit pause to Cache Storage and continues with a valid token without clearing the stage or re-requesting fetched pages', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline,
              cacheStorage     = createMemoryCacheStorage(),
              items            = createChronologicalIssues(600),
              requests         = [],
              baseMock         = createCursorRepoMock({items, repo: 'acme/pause-right', requests}),
              t0               = '2027-01-01T10:00:00.000Z',
              t1               = '2027-01-01T10:05:00.000Z';
        let   unauthHits = 0,
              resolvePaused;
        const pausedReached = new Promise(resolve => {resolvePaused = resolve});

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            const auth = new Headers(init?.headers).get('authorization');

            if (!auth) {
                unauthHits++;

                if (unauthHits === 5) {
                    const resetSec = Math.ceil((Date.now() + 3600000) / 1000);

                    return jsonResponse({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    })
                }
            }

            return baseMock(url, init)
        });

        let   nowValue   = t0;
        const connection = Neo.create(GitHubConnection, {cacheStorage}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        connection.nowIso        = () => nowValue;
        tickets.githubPipeline   = pipeline;

        const progressId = tickets.on('progress', event => {
            if (event.phase === 'rateLimited') {
                resolvePaused()
            }
        });

        let minStageCount   = Infinity,
            repochangeCount = 0;

        const trackCount = () => {
                  if (tickets.count < minStageCount) {
                      minStageCount = tickets.count
                  }
              },
              countId    = tickets.on('load', trackCount),
              repoId     = TreeState.on('repochange', () => {repochangeCount++});

        try {
            const firstLoad = TreeState.openRepo('acme/pause-right', {force: true});

            await pausedReached;

            // Rule 1: paused snapshot is already written to Cache Storage before rateLimited fires
            const cachedRaw = cacheStorage.buckets.get('neo-living-tree-github-v1')?.get('https://living-tree.cache/v1/repos/acme/pause-right'),
                  cached    = cachedRaw ? JSON.parse(cachedRaw) : null;

            expect(tickets.count).toBe(400);
            expect(TreeState.getData('count')).toBe(400);
            expect(TreeState.getData('isRateLimited')).toBe(true);
            expect(cached?.partial).toBe(true);
            expect(cached?.items).toHaveLength(400);
            expect(cached?.ascCount).toBe(200);
            expect(cached?.descCount).toBe(200);
            expect(cached?.pendingAscUrl).toContain('after=asc-200');
            expect(cached?.pendingDescUrl).toContain('after=desc-200');
            expect(cached?.since).toBe(t0);

            // Reset stage trackers right before entering a valid token
            minStageCount   = tickets.count;
            repochangeCount = 0;
            requests.length = 0;
            nowValue        = t1;

            // Rule 2: entering a valid token keeps all 400 lights on stage and fetches ONLY the middle + trailing since=
            await TreeState.setToken('ghp_ValidContinueToken123');
            await firstLoad;

            expect(minStageCount).toBe(400);
            expect(repochangeCount).toBe(0);
            expect(tickets.count).toBe(600);
            expect(new Set(tickets.items.map(row => row.id)).size).toBe(600);
            expect(TreeState.getData('coverageMode')).toBe('full');
            expect(TreeState.getData('isRateLimited')).toBe(false);

            const cursorReqs  = requests.filter(r => !r.since),
                  refreshReqs = requests.filter(r => Boolean(r.since));

            // Pages 1..4 (offset 0 and offset 100 on asc/desc) were NEVER re-requested
            expect(cursorReqs.every(r => r.offset >= 200)).toBe(true);
            expect(cursorReqs.length).toBeLessThanOrEqual(3);
            expect(refreshReqs).toHaveLength(1);
            expect(refreshReqs[0].since).toBe(GitHubConnection.shiftIso(t0, -3600000))
        } finally {
            tickets.un('progress', progressId);
            tickets.un('load', countId);
            TreeState.un('repochange', repoId);
            await TreeState.setToken(null);
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('keeps the paused tree intact on a wrong token, Clear, reopening after Neo.mjs, and applying a valid token to a complete tree', async () => {
        const tickets             = TreeState.stores.tickets,
              originalPipeline    = tickets.githubPipeline,
              originalLoadBundled = tickets.loadBundled,
              cacheStorage        = createMemoryCacheStorage(),
              items               = createChronologicalIssues(600),
              requests            = [],
              baseMock            = createCursorRepoMock({items, repo: 'acme/pause-wrong', requests});
        let   unauthHits = 0,
              resolvePaused;
        const pausedReached = new Promise(resolve => {resolvePaused = resolve});

        globalThis.fetch = withGitHubRules(async (url, init) => {
            const auth = new Headers(init?.headers).get('authorization');

            if (auth === 'Bearer ghp_MistypedWrongToken') {
                requests.push({auth, url});
                return jsonResponse({body: {message: 'Bad credentials'}, status: 401})
            }

            if (!auth) {
                unauthHits++;

                if (unauthHits === 5) {
                    const resetSec = Math.ceil((Date.now() + 3600000) / 1000);

                    return jsonResponse({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    })
                }
            }

            return baseMock(url, init)
        });

        const connection = Neo.create(GitHubConnection, {cacheStorage}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        tickets.githubPipeline = pipeline;
        tickets.loadBundled    = async () => {
            tickets.activeRepo = null;
            tickets.isLoaded   = true;
            return []
        };

        const progressId = tickets.on('progress', event => {
            if (event.phase === 'rateLimited') {
                resolvePaused()
            }
        });

        let minStageCount   = Infinity,
            repochangeCount = 0;

        const countId = tickets.on('load', () => {
                  if (tickets.count < minStageCount) {
                      minStageCount = tickets.count
                  }
              }),
              repoId  = TreeState.on('repochange', () => {repochangeCount++});

        try {
            const firstLoad = TreeState.openRepo('acme/pause-wrong', {force: true});

            await pausedReached;
            expect(tickets.count).toBe(400);

            // 1. Entering a wrong/refused token leaves the 400-light tree intact and reports token refusal
            minStageCount   = tickets.count;
            repochangeCount = 0;
            requests.length = 0;

            await TreeState.setToken('ghp_MistypedWrongToken');
            await firstLoad;

            expect(minStageCount).toBe(400);
            expect(repochangeCount).toBe(0);
            expect(tickets.count).toBe(400);
            expect(TreeState.getData('count')).toBe(400);
            expect(TreeState.getData('errorCode')).toBe('unauthorized');
            expect(TreeState.getData('isIncomplete')).toBe(true);
            expect(TreeState.getData('errorText')).toContain('400 loaded');
            expect(TreeState.getData('errorText')).toContain('GitHub rejected that token');

            // 2. Pressing Clear drops the token without clearing the 400 lights or making any API request
            requests.length = 0;
            await TreeState.setToken(null);

            expect(requests).toHaveLength(0);
            expect(tickets.count).toBe(400);
            expect(TreeState.getData('count')).toBe(400);
            expect(TreeState.getData('hasToken')).toBe(false);
            expect(TreeState.getData('errorCode')).toBeNull();
            expect(TreeState.getData('coverageMode')).toBe('partial');
            expect(TreeState.getData('samplingText')).toContain('Partial history: 400 loaded — first 200 and last 200');

            // 3. Switching back to Neo.mjs and reopening restores the 400-light paused tree from Cache Storage with 0 requests
            await TreeState.openRepo(null);
            expect(TreeState.getData('repo')).toBeNull();

            requests.length = 0;
            await TreeState.openRepo('acme/pause-wrong');

            expect(requests).toHaveLength(0);
            expect(tickets.count).toBe(400);
            expect(TreeState.getData('count')).toBe(400);
            expect(TreeState.getData('fromCache')).toBe(true);
            expect(TreeState.getData('coverageMode')).toBe('partial');

            // 4. Completing with a valid token reaches 600 lights, and entering another valid token on a complete tree does 0 requests
            await TreeState.setToken('ghp_GoodToken');
            expect(tickets.count).toBe(600);
            expect(TreeState.getData('coverageMode')).toBe('full');

            requests.length = 0;
            minStageCount   = tickets.count;
            repochangeCount = 0;

            await TreeState.setToken('ghp_SecondValidToken');

            expect(requests).toHaveLength(0);
            expect(minStageCount).toBe(600);
            expect(repochangeCount).toBe(0);
            expect(tickets.count).toBe(600);
            expect(TreeState.getData('hasToken')).toBe(true)
        } finally {
            tickets.un('progress', progressId);
            tickets.un('load', countId);
            TreeState.un('repochange', repoId);
            tickets.loadBundled = originalLoadBundled;
            await TreeState.setToken(null);
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('captures since at the very first request and discovers issues filed between the first half and a next-day continuation', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline,
              cacheStorage     = createMemoryCacheStorage(),
              t0               = '2026-07-01T10:00:00.000Z',
              t1               = '2026-07-02T14:00:00.000Z',
              items            = createChronologicalIssues(600).map(item => ({...item, updated_at: '2025-12-15T00:00:00Z'})),
              requests         = [],
              baseMock         = createCursorRepoMock({items, repo: 'acme/between-halves', requests});

        globalThis.fetch = baseMock;

        let   nowIsoValue = t0,
              utcDayValue = '2026-07-01';
        const connection = Neo.create(GitHubConnection, {cacheStorage, maxUnauthenticatedPages: 4}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        connection.nowIso        = () => nowIsoValue;
        connection.currentUtcDay = () => utcDayValue;
        tickets.githubPipeline   = pipeline;

        try {
            // Day 1 at T0: unauthenticated budget pauses after 400 lights (first 200 + last 200)
            await TreeState.openRepo('acme/between-halves', {force: true});

            expect(tickets.count).toBe(400);
            expect(TreeState.getData('coverageMode')).toBe('partial');

            const cacheKey     = 'https://living-tree.cache/v1/repos/acme/between-halves',
                  pausedRecord = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            // Rule 3: `since` is T0 (moment of the very first request), NOT the newest item's updated_at (2025-12-15)
            expect(pausedRecord.firstRequestAt).toBe(t0);
            expect(pausedRecord.since).toBe(t0);

            // Between T0 and T1: two brand-new entries are filed and the earliest entry is closed
            items[0] = {...items[0], closed_at: '2026-07-02T09:00:00Z', state: 'closed', updated_at: '2026-07-02T09:00:00Z'};
            items.push(
                makeRawIssue({author: 'grace', createdAt: '2026-07-01T18:00:00Z', number: 601, state: 'open', updatedAt: '2026-07-01T18:00:00Z'}),
                makeRawIssue({author: 'ada', createdAt: '2026-07-02T08:30:00Z', isPull: true, number: 602, state: 'open', updatedAt: '2026-07-02T08:30:00Z'})
            );

            // Day 2 at T1: continue with a token -> bridges middle AND runs trailing ?since=T0 refresh
            nowIsoValue     = t1;
            utcDayValue     = '2026-07-02';
            requests.length = 0;

            await TreeState.setToken('ghp_NextDayContinueToken');

            const refreshReq = requests.find(r => Boolean(r.since));

            expect(refreshReq?.since).toBe(GitHubConnection.shiftIso(t0, -3600000));
            expect(tickets.count).toBe(602);
            expect(tickets.items.some(row => row.id === 601)).toBe(true);
            expect(tickets.items.some(row => row.id === 602)).toBe(true);
            expect(tickets.items.find(row => row.id === 1)?.state).toBe('I');
            expect(TreeState.getData('coverageMode')).toBe('full');

            const finalRecord = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            expect(finalRecord.partial).toBe(false);
            expect(finalRecord.refreshIncomplete).toBe(false);
            expect(finalRecord.items).toHaveLength(602);
            expect(finalRecord.firstRequestAt).toBe(t0);
            expect(finalRecord.since).toBe(t1);
            expect(finalRecord.fetchedDay).toBe('2026-07-02')
        } finally {
            await TreeState.setToken(null);
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('omits colliding slider year labels across a missing middle and restores them once the middle loads', () => {
        const tickets = TreeState.stores.tickets;

        try {
            // 1. Direct filterMarks check for identical, tight, and clustered normalized track positions
            expect(TreeState.constructor.filterMarks([
                {label: '2015', value: 0.05},
                {label: '2017', value: 0.20},
                {label: '2019', value: 0.36},
                {label: '2021', value: 0.50},
                {label: '2023', value: 0.50},
                {label: '2025', value: 0.80}
            ])).toEqual([
                {label: '2015', value: 0.05},
                {label: '2017', value: 0.20},
                {label: '2019', value: 0.36},
                {label: '2021', value: 0.50},
                {label: '2025', value: 0.80}
            ]);

            expect(TreeState.constructor.filterMarks([
                {label: '2019', value: 0.45},
                {label: '2021', value: 0.50},
                {label: '2023', value: 0.52},
                {label: '2025', value: 0.55}
            ])).toEqual([
                {label: '2019', value: 0.45},
                {label: '2025', value: 0.55}
            ]);

            // 2. Paused axios-like span: 2014–2020 (first half) + 2023–2026 (second half), missing 2021–2022 middle
            const makeSpanRows = (startYear, endYear, startId, count) => {
                const startMs = Date.UTC(startYear, 0, 10),
                      endMs   = Date.UTC(endYear, 11, 20);

                return Array.from({length: count}, (_, i) => {
                    const iso = new Date(Math.round(startMs + (i / (count - 1)) * (endMs - startMs))).toISOString().slice(0, 10);

                    return {author: 'alice', closed: null, closedAt: null, createdAt: iso, id: startId + i, kind: 'issue', number: startId + i, opened: 0, state: 'i', subs: 0}
                })
            };

            tickets.activeRepo = 'axios/axios';
            tickets.add([
                ...makeSpanRows(2014, 2020, 1, 200),
                ...makeSpanRows(2023, 2026, 5001, 200)
            ]);
            tickets.columns = tickets.buildColumns('axios/axios');
            TreeState.onTicketsLoad();

            const pausedMarks  = TreeState.getData('marks'),
                  pausedLabels = pausedMarks.map(m => m.label);

            expect(pausedLabels).toContain('2021');
            expect(pausedLabels).not.toContain('2023');

            for (let i = 1; i < pausedMarks.length; i++) {
                expect(pausedMarks[i].value - pausedMarks[i - 1].value).toBeGreaterThanOrEqual(TreeState.constructor.minMarkGap)
            }

            // 3. Once the missing 2021–2022 middle arrives, 2023 separates cleanly and reappears
            tickets.add(makeSpanRows(2021, 2022, 2001, 200));
            tickets.columns = tickets.buildColumns('axios/axios');
            TreeState.onTicketsLoad();

            const fullMarks  = TreeState.getData('marks'),
                  fullLabels = fullMarks.map(m => m.label);

            expect(fullLabels).toContain('2021');
            expect(fullLabels).toContain('2023');

            for (let i = 1; i < fullMarks.length; i++) {
                expect(fullMarks[i].value - fullMarks[i - 1].value).toBeGreaterThanOrEqual(TreeState.constructor.minMarkGap)
            }
        } finally {
            emptyTree(TreeState)
        }
    });

    test('overnight comment on a middle issue does not trick asc cursor into stopping early when resuming partial history', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline,
              cacheStorage     = createMemoryCacheStorage(),
              t0               = '2026-08-01T10:00:00.000Z',
              t1               = '2026-08-02T10:00:00.000Z',
              items            = createChronologicalIssues(600).map(item => ({...item, updated_at: '2025-12-01T00:00:00Z'})),
              requests         = [],
              baseMock         = createCursorRepoMock({items, repo: 'acme/overnight-middle', requests});

        globalThis.fetch = baseMock;

        let   nowIsoValue = t0,
              utcDayValue = '2026-08-01';
        const connection = Neo.create(GitHubConnection, {cacheStorage, maxUnauthenticatedPages: 4}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        connection.nowIso        = () => nowIsoValue;
        connection.currentUtcDay = () => utcDayValue;
        tickets.githubPipeline   = pipeline;

        try {
            // Day 1: partial load stops at 400 of 600 (first 200 + last 200; middle 201..400 unloaded)
            await TreeState.openRepo('acme/overnight-middle', {force: true});
            expect(tickets.count).toBe(400);
            expect(TreeState.getData('coverageMode')).toBe('partial');

            // Overnight: someone comments on entry 250 in the unloaded middle
            items[249] = {...items[249], updated_at: '2026-08-02T03:00:00Z'};

            // Day 2: revisiting runs incremental since= refresh -> entry 250 lands in sorted cache between asc and desc
            nowIsoValue = t1;
            utcDayValue = '2026-08-02';
            emptyTree(TreeState);

            await TreeState.openRepo('acme/overnight-middle');
            expect(tickets.count).toBe(401);
            expect(TreeState.getData('coverageMode')).toBe('partial');
            expect(tickets.items.some(row => row.id === 250)).toBe(true);

            // Day 2 "Load remaining" (force: true): asc cursor walks past entry 250 without mistaking it for descSeen -> all 600 load
            await TreeState.openRepo('acme/overnight-middle', {force: true, preserveStage: true});

            expect(tickets.count).toBe(600);
            expect(new Set(tickets.items.map(row => row.id)).size).toBe(600);
            expect(TreeState.getData('coverageMode')).toBe('full')
        } finally {
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('shows cached rows before day-2 refresh hits the network, and Try again / token repeat only the refresh for a complete tree', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline,
              cacheStorage     = createMemoryCacheStorage(),
              t0               = '2026-09-01T10:00:00.000Z',
              t1               = '2026-09-02T10:00:00.000Z',
              items            = createChronologicalIssues(400).map(item => ({...item, updated_at: '2025-12-01T00:00:00Z'})),
              requests         = [],
              baseMock         = createCursorRepoMock({items, repo: 'acme/complete-cache', requests});

        let mode = 'online';

        globalThis.fetch = withGitHubRules(async (url, init, parsed) => {
            if (mode === 'offline') {
                requests.push({direction: parsed.searchParams.get('direction'), since: parsed.searchParams.get('since'), url});
                throw new TypeError('Failed to fetch')
            }

            if (mode === 'rateLimited') {
                requests.push({direction: parsed.searchParams.get('direction'), since: parsed.searchParams.get('since'), url});
                return jsonResponse({
                    body   : {message: 'API rate limit exceeded'},
                    headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil((Date.now() + 3600000) / 1000))},
                    status : 403
                })
            }

            return baseMock(url, init)
        });

        let   nowIsoValue = t0,
              utcDayValue = '2026-09-01';
        const connection = Neo.create(GitHubConnection, {cacheStorage, maxUnauthenticatedPages: 2}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        connection.nowIso        = () => nowIsoValue;
        connection.currentUtcDay = () => utcDayValue;
        tickets.githubPipeline   = pipeline;

        try {
            // Day 1 with token: complete tree of 400 rows cached
            await TreeState.setToken('ghp_Day1CompleteToken');
            await TreeState.openRepo('acme/complete-cache', {force: true});
            expect(tickets.count).toBe(400);
            expect(TreeState.getData('coverageMode')).toBe('full');

            // Clear token and simulate Day 2 offline: cached 400 rows MUST stand on stage before network fails
            await TreeState.setToken(null);
            emptyTree(TreeState);
            nowIsoValue     = t1;
            utcDayValue     = '2026-09-02';
            mode            = 'offline';
            requests.length = 0;

            await TreeState.openRepo('acme/complete-cache');
            expect(tickets.count).toBe(400);
            expect(TreeState.getData('errorCode')).toBe('offline');
            expect(requests).toHaveLength(1);
            expect(requests[0].since).toBeTruthy();

            // Clicking "Try again" when back online (still unauthenticated with budget=2!) repeats ONLY the since= refresh,
            // never reloads from page 1 and never truncates the 400-row complete cache to 200 rows.
            items.push(makeRawIssue({author: 'ada', createdAt: '2026-09-02T08:00:00Z', number: 401, state: 'open', updatedAt: '2026-09-02T08:00:00Z'}));
            mode            = 'online';
            requests.length = 0;

            await TreeState.openRepo('acme/complete-cache', {force: true, preserveStage: true});
            expect(requests).toHaveLength(1);
            expect(requests[0].since).toBeTruthy();
            expect(tickets.count).toBe(401);
            expect(TreeState.getData('coverageMode')).toBe('full');

            // Day 3 rate-limited on since= -> all 401 cached rows stand on stage; entering a token repeats ONLY since=, never full reload
            const cacheKey = 'https://living-tree.cache/v1/repos/acme/complete-cache',
                  raw      = JSON.parse(cacheStorage.buckets.get('neo-living-tree-github-v1').get(cacheKey));

            raw.fetchedDay = '2026-09-02';
            cacheStorage.buckets.get('neo-living-tree-github-v1').set(cacheKey, JSON.stringify(raw));

            emptyTree(TreeState);
            utcDayValue     = '2026-09-03';
            nowIsoValue     = '2026-09-03T10:00:00.000Z';
            mode            = 'rateLimited';
            requests.length = 0;

            let resolveLimited;
            const limitedPromise = new Promise(resolve => {resolveLimited = resolve}),
                  pid            = tickets.on('progress', event => {if (event.phase === 'rateLimited') resolveLimited()});

            try {
                const pendingOpen = TreeState.openRepo('acme/complete-cache');

                await limitedPromise;
                expect(tickets.count).toBe(401);
                expect(TreeState.getData('isRateLimited')).toBe(true);
                expect(TreeState.getData('coverageMode')).toBe('full');

                mode            = 'online';
                requests.length = 0;
                await TreeState.setToken('ghp_Day3RefreshOnlyToken');
                await pendingOpen;

                expect(requests).toHaveLength(1);
                expect(requests[0].since).toBeTruthy();
                expect(tickets.count).toBe(401);
                expect(TreeState.getData('coverageMode')).toBe('full')
            } finally {
                tickets.un('progress', pid)
            }
        } finally {
            await TreeState.setToken(null);
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('enforces at least a 60-second cooldown after a rate-limit refusal when local clock is ahead or refusals repeat', async () => {
        const connection   = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage()}),
              pastResetSec = Math.floor((Date.now() - 600_000) / 1000),
              beforeMs     = Date.now(),
              resolvedAt   = connection.resolveResetAt({reset: pastResetSec}, beforeMs);

        // 1. Past x-ratelimit-reset (fast local clock) clamps to at least +60s immediately
        expect(resolvedAt).toBeGreaterThanOrEqual(beforeMs + 60_000);

        // 2. streamRequest passes that >= 60s target to waitUntil and pauses instead of tight-looping
        let fetchCalls     = 0,
            observedWaitMs = 0;

        globalThis.fetch = withGitHubRules(async () => {
            fetchCalls++;

            return jsonResponse({
                body   : {message: 'API rate limit exceeded'},
                headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(pastResetSec)},
                status : 403
            })
        });

        connection.waitUntil = timestampMs => {
            observedWaitMs = timestampMs - Date.now();
            return Promise.reject(new DOMException('Aborted', 'AbortError'))
        };

        try {
            const gen = connection.streamRequest({
                loadId       : 1,
                name         : 'skew',
                owner        : 'acme',
                progressState: connection.createProgress({loadId: 1, repo: 'acme/skew'}),
                signal       : new AbortController().signal
            });

            const chunks = [];

            for await (const chunk of gen) {
                chunks.push(chunk)
            }

            expect(fetchCalls).toBe(1);
            expect(observedWaitMs).toBeGreaterThanOrEqual(59_000);
            expect(chunks.some(c => c.type === 'progress' && c.progress?.phase === 'rateLimited')).toBe(true);

            // 3. Two consecutive refusals with a near-future reset (2s away) enforce >= 60s between the two refused requests
            const conn2      = Neo.create(GitHubConnection, {cacheStorage: createMemoryCacheStorage()}),
                  waitDelays = [];
            let hits2 = 0;

            globalThis.fetch = withGitHubRules(async () => {
                hits2++;
                return jsonResponse({
                    body   : {message: 'API rate limit exceeded'},
                    headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil((Date.now() + 2000) / 1000))},
                    status : 403
                })
            });

            conn2.waitUntil = timestampMs => {
                waitDelays.push(timestampMs - Date.now());
                if (waitDelays.length >= 2) {
                    return Promise.reject(new DOMException('Aborted', 'AbortError'))
                }
                return Promise.resolve()
            };

            try {
                for await (const _ of conn2.streamRequest({
                    loadId       : 2,
                    name         : 'repeat',
                    owner        : 'acme',
                    progressState: conn2.createProgress({loadId: 2, repo: 'acme/repeat'}),
                    signal       : new AbortController().signal
                })) {
                    // consume chunks
                }

                expect(hits2).toBe(2);
                expect(waitDelays).toHaveLength(2);
                expect(waitDelays[1]).toBeGreaterThanOrEqual(59_000)
            } finally {
                conn2.destroy()
            }
        } finally {
            connection.destroy()
        }
    });

    test('subtracts one hour from since= so an issue filed during a 10-minute fast visitor clock window is not missed', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline,
              cacheStorage     = createMemoryCacheStorage(),
              // Real UTC is 10:00:00Z, visitor's clock is 10 minutes fast (10:10:00Z)
              fastClockDay1    = '2026-10-01T10:10:00.000Z',
              fastClockDay2    = '2026-10-02T10:10:00.000Z',
              items            = [
                  makeRawIssue({author: 'alice', createdAt: '2026-09-20T00:00:00Z', number: 1, state: 'open', updatedAt: '2026-09-20T00:00:00Z'})
              ],
              requests         = [],
              baseMock         = createCursorRepoMock({items, repo: 'acme/fast-clock', requests});

        globalThis.fetch = baseMock;

        let   nowIsoValue = fastClockDay1,
              utcDayValue = '2026-10-01';
        const connection = Neo.create(GitHubConnection, {cacheStorage}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        connection.nowIso        = () => nowIsoValue;
        connection.currentUtcDay = () => utcDayValue;
        tickets.githubPipeline   = pipeline;

        try {
            await TreeState.openRepo('acme/fast-clock', {force: true});
            expect(tickets.count).toBe(1);

            // Filed at real UTC 10:05:00Z — 5 minutes BEFORE visitor's fast clock recorded 10:10:00Z
            items.push(makeRawIssue({author: 'bob', createdAt: '2026-10-01T10:05:00Z', number: 2, state: 'open', updatedAt: '2026-10-01T10:05:00Z'}));

            emptyTree(TreeState);
            nowIsoValue     = fastClockDay2;
            utcDayValue     = '2026-10-02';
            requests.length = 0;

            await TreeState.openRepo('acme/fast-clock');

            expect(requests).toHaveLength(1);
            expect(requests[0].since).toBe('2026-10-01T09:10:00.000Z');
            expect(tickets.count).toBe(2);
            expect(tickets.items.some(row => row.id === 2)).toBe(true)
        } finally {
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    });

    test('keeps coverageMode full and shows refresh-failed copy when a complete tree refreshes offline or hits HTTP 502 the next day', async () => {
        const tickets          = TreeState.stores.tickets,
              originalPipeline = tickets.githubPipeline,
              cacheStorage     = createMemoryCacheStorage(),
              items            = [
                  makeRawIssue({author: 'alice', createdAt: '2026-09-20T00:00:00Z', number: 1, state: 'open', updatedAt: '2026-09-20T00:00:00Z'}),
                  makeRawIssue({author: 'bob',   createdAt: '2026-09-21T00:00:00Z', number: 2, state: 'closed', updatedAt: '2026-09-21T00:00:00Z'})
              ];

        let utcDayValue = '2026-10-01';

        const connection = Neo.create(GitHubConnection, {cacheStorage}),
              pipeline   = Neo.create(Pipeline, {
                  connection,
                  normalizer     : Neo.create(GitHubNormalizer),
                  parser         : Neo.create(GitHubParser),
                  workerExecution: 'app'
              });

        connection.currentUtcDay = () => utcDayValue;
        connection.nowIso        = () => `${utcDayValue}T12:00:00.000Z`;
        tickets.githubPipeline   = pipeline;

        try {
            globalThis.fetch = createCursorRepoMock({items, repo: 'acme/full-offline'});
            await TreeState.openRepo('acme/full-offline', {force: true});

            expect(tickets.count).toBe(2);
            expect(TreeState.getData('coverageMode')).toBe('full');
            expect(TreeState.getData('isIncomplete')).toBe(false);

            // Next day, offline network error on incremental refresh
            emptyTree(TreeState);
            utcDayValue      = '2026-10-02';
            globalThis.fetch = withGitHubRules(async () => {
                throw new TypeError('Network unreachable')
            });

            await TreeState.openRepo('acme/full-offline');

            expect(tickets.count).toBe(2);
            expect(TreeState.getData('coverageMode')).toBe('full');
            expect(TreeState.getData('isIncomplete')).toBe(false);
            expect(TreeState.getData('errorText')).toBe("Couldn't check for updates. Showing the tree as it was last loaded.");
            expect(TreeState.getData('errorText')).not.toContain('stopped early');
            expect(TreeState.getData('errorText')).not.toContain('remaining items were not loaded');

            // Next day, HTTP 502 on incremental refresh
            emptyTree(TreeState);
            globalThis.fetch = withGitHubRules(async () => jsonResponse({body: {message: 'Bad Gateway'}, status: 502}));

            await TreeState.openRepo('acme/full-offline');

            expect(tickets.count).toBe(2);
            expect(TreeState.getData('coverageMode')).toBe('full');
            expect(TreeState.getData('isIncomplete')).toBe(false);
            expect(TreeState.getData('errorText')).toBe("Couldn't check for updates. Showing the tree as it was last loaded.")
        } finally {
            emptyTree(TreeState);
            pipeline.destroy();
            tickets.githubPipeline = originalPipeline
        }
    })
});
