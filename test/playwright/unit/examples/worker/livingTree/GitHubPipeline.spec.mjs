/**
 * @file test/playwright/unit/examples/worker/livingTree/GitHubPipeline.spec.mjs
 * @summary Verifies chronological GitHub REST fetching, evenly-spaced whole-page sampling, Cache Storage same-day vs
 * later-day `since=` refresh, rate-limit pause/auto-resume, error handling, token memory-only hygiene, and arbitrary
 * repository layout/formula behavior for the Living Tree example.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'LivingTreeGitHubPipelineTest'}});

import {expect, test}   from '@playwright/test';
import Neo              from '../../../../../../src/Neo.mjs';
import * as core        from '../../../../../../src/core/_export.mjs';
import Pipeline         from '../../../../../../src/data/Pipeline.mjs';
import Store            from '../../../../../../src/data/Store.mjs';
import GitHubConnection from '../../../../../../examples/worker/livingTree/data/GitHubConnection.mjs';
import GitHubNormalizer from '../../../../../../examples/worker/livingTree/data/GitHubNormalizer.mjs';
import GitHubParser     from '../../../../../../examples/worker/livingTree/data/GitHubParser.mjs';
import TicketModel      from '../../../../../../examples/worker/livingTree/TicketModel.mjs';
import Tickets          from '../../../../../../examples/worker/livingTree/Tickets.mjs';
import TreeLayout       from '../../../../../../examples/worker/livingTree/canvas/TreeLayout.mjs';
import {openTreeState}  from './fixtures/history.mjs';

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
    })
});
