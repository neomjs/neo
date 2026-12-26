import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'ConnectionXhrStatusTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Store          from '../../../../../src/data/Store.mjs';
import Xhr            from '../../../../../src/data/connection/Xhr.mjs';

const refusal = {error: 'unsupported sorter: name'},
      rows    = [{id: 1}, {id: 2}];

/**
 * @param {Promise} promise
 * @returns {Promise<Object>} `{resolved}` or `{rejected}`, so one matcher reads both the outcome and its value
 */
const settle = promise => promise.then(resolved => ({resolved}), rejected => ({rejected}));

/**
 * @summary Pins which answers an Xhr read accepts: a 2xx status, or status 0 with a body, which a `file://` read reports.
 *
 * Any other status rejects, as the Fetch connection does, with the response, its `status` and, when the body parses,
 * its `json`. The reads run the real `promiseJson()` and `promiseRequest()`, and a `url` store's real `Store#load`,
 * `Pipeline#read` and connection `read()`. Only the native `XMLHttpRequest` is stubbed.
 */
test.describe('An Xhr read accepts a 2xx answer and rejects an HTTP error status', () => {
    let answer, descriptor, outgoing, stores, xhr;

    /**
     * @param {Object} [config]
     * @returns {Neo.data.Store}
     */
    const create = config => {
        const store = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id', type: 'Integer'}]}, ...config});

        stores.push(store);

        return store
    };

    /**
     * @param {Number} status
     * @param {Object|String} [body=''] Sent JSON-encoded unless it is a string
     * @param {String} [event='load'] The native event that delivers the answer
     */
    const respond = (status, body='', event='load') => {
        answer = {event, response: typeof body === 'string' ? body : JSON.stringify(body), status}
    };

    test.beforeEach(() => {
        descriptor = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
        outgoing   = {headers: {}};
        stores     = [];

        respond(200, rows);

        /** @summary Answers each request with the current answer once the connection has registered its listeners. */
        globalThis.XMLHttpRequest = class AnsweringXhr {
            listeners = {}

            /** @summary Keeps the connection's listeners, so the stub can answer. */
            addEventListener(type, fn) {
                this.listeners[type] = fn
            }

            /** @summary The answer carries no headers the connection reads. */
            getAllResponseHeaders() {
                return ''
            }

            /**
             * @summary Records the request method, URL and asynchronous mode.
             * @param {String} method
             * @param {String} url
             * @param {Boolean} async
             */
            open(method, url, async) {
                outgoing.open = [method, url, async]
            }

            /**
             * @summary Records an outgoing request header.
             * @param {String} name
             * @param {String} value
             */
            setRequestHeader(name, value) {
                outgoing.headers[name] = value
            }

            /**
             * @summary Records the outgoing body and delivers the configured response.
             * @param {Object|String} body
             */
            send(body) {
                outgoing.body = body;

                const {event, ...fields} = answer;

                queueMicrotask(() => {
                    Object.assign(this, {readyState: 4, statusText: '', ...fields});
                    this.listeners[event]({currentTarget: this, target: this, type: event})
                })
            }
        };

        xhr = Neo.create(Xhr, {requests: {}})
    });

    test.afterEach(() => {
        stores.forEach(store => store.destroy());
        xhr.destroy();

        descriptor ? Object.defineProperty(globalThis, 'XMLHttpRequest', descriptor) : delete globalThis.XMLHttpRequest
    });

    for (const helper of ['promiseJson', 'promiseRequest']) {
        test(`${helper}() sends inherited options and settles`, async () => {
            const url  = 'https://example.test/change',
                  opts = Object.assign(Object.create({
                      headers: {'X-Mode': 'inherited'},
                      method : 'POST',
                      url
                  }), {data: 'item=1'});

            const result = await xhr[helper](opts);

            expect(outgoing.open).toEqual(['POST', url, true]);
            expect(outgoing.headers['x-mode']).toBe('inherited');
            expect(outgoing.body).toBe('item=1');
            expect(result.status).toBe(200)
        })
    }

    for (const status of [400, 404, 500]) {
        test(`promiseJson() rejects a ${status} with its status and its parsed body`, async () => {
            respond(status, refusal);

            expect(await settle(xhr.promiseJson({url: '/api/rows'}))).toMatchObject({rejected: {json: refusal, status}})
        });

        test(`a url store's load() rejects a ${status} with its status and its parsed body, and stays unloaded`, async () => {
            respond(status, refusal);

            const store = create({url: '/api/rows'});

            expect(await settle(store.load())).toMatchObject({rejected: {json: refusal, status}});
            expect(store.isLoaded).toBe(false);
            expect(store.isLoading).toBe(false);
            expect(store.count).toBe(0)
        })
    }

    test('a refused body that is not JSON rejects with its status, not with a parse error', async () => {
        const page = '<h1>Internal Server Error</h1>';

        respond(500, page);

        const result = await settle(xhr.promiseJson({url: '/api/rows'}));

        expect(result).toMatchObject({rejected: {response: page, status: 500}});
        expect(result.rejected).not.toHaveProperty('json')
    });

    test('a 2xx answer resolves with its parsed body, as before', async () => {
        for (const status of [200, 201]) {
            respond(status, rows);

            expect(await settle(xhr.promiseJson({url: '/api/rows'}))).toMatchObject({resolved: {json: rows, status}})
        }
    });

    test('an empty 2xx answer resolves with null as its json', async () => {
        for (const status of [200, 201, 204]) {
            respond(status);

            expect(await settle(xhr.promiseJson({url: '/api/rows'}))).toMatchObject({resolved: {json: null, status}})
        }
    });

    test('a url store loads the rows of a 200', async () => {
        const store = create({url: '/api/rows'});

        await store.load();

        expect(store.count).toBe(2);
        expect(store.isLoaded).toBe(true)
    });

    test('a load with status 0 and a body, which a file:// read reports, resolves', async () => {
        respond(0, rows);

        expect(await settle(xhr.promiseJson({url: 'file:///data/rows.json'}))).toMatchObject({resolved: {json: rows, status: 0}});

        const store = create({url: 'file:///data/rows.json'});

        await store.load();

        expect(store.count).toBe(2)
    });

    test('a load with status 0 and no body rejects with that status', async () => {
        respond(0);

        expect(await settle(xhr.promiseJson({url: 'file:///data/empty.json'}))).toMatchObject({rejected: {response: '', status: 0}})
    });

    test('a network failure rejects, as before', async () => {
        respond(0, '', 'error');

        expect(await settle(xhr.promiseJson({url: '/api/rows'}))).toMatchObject({rejected: {status: 0}})
    });

    test('a request that runs out of time rejects with the reason, and is no longer open', async () => {
        respond(0, '', 'timeout');

        for (const helper of ['promiseJson', 'promiseRequest']) {
            expect(await settle(xhr[helper]({url: '/api/rows'}))).toMatchObject({rejected: {status: 0, type: 'timeout'}})
        }

        expect(xhr.requests).toEqual({})
    });

    test('a store whose read runs out of time rejects, and stops loading', async () => {
        respond(0, '', 'timeout');

        const store = create({url: '/api/rows'});

        expect(await settle(store.load())).toMatchObject({rejected: {status: 0, type: 'timeout'}});
        expect(store.isLoading).toBe(false);
        expect(store.isLoaded).toBe(false)
    });

    test('promiseRequest() rejects an HTTP error status with its status and body, and resolves a 2xx', async () => {
        respond(404, 'Not Found');

        expect(await settle(xhr.promiseRequest({url: '/docs/missing.md'}))).toMatchObject({rejected: {response: 'Not Found', status: 404}});

        respond(200, '# Title');

        expect(await settle(xhr.promiseRequest({url: '/docs/title.md'}))).toMatchObject({resolved: {response: '# Title', status: 200}})
    });

    test.describe('teardown during in-flight requests (#24956)', () => {
        let connections, nativeXhrs;

        test.beforeEach(() => {
            connections = [];
            nativeXhrs  = [];

            /** @summary Manual-settlement XHR stub that records aborts and lets tests fire late events. */
            globalThis.XMLHttpRequest = class ControllableXhr {
                aborted   = false
                listeners = {}

                constructor() {
                    nativeXhrs.push(this)
                }

                abort() {
                    this.aborted = true;
                    this.deliver('abort', {status: 0, response: ''})
                }

                addEventListener(type, fn) {
                    this.listeners[type] = fn
                }

                deliver(event, fields={status: 200, response: JSON.stringify(rows)}) {
                    Object.assign(this, {readyState: 4, statusText: '', ...fields});
                    this.listeners[event]?.({currentTarget: this, target: this, type: event})
                }

                getAllResponseHeaders() {
                    return ''
                }

                open(method, url) {
                    this.method = method;
                    this.url    = url
                }

                setRequestHeader() {}

                send() {}
            }
        });

        test.afterEach(() => {
            connections.forEach(connection => !connection.isDestroyed && connection.destroy())
        });

        test('destroy() aborts in-flight promiseJson/promiseRequest, rejects with Neo.isDestroyed, and ignores late events', async () => {
            const conn      = Neo.create(Xhr),
                  callbacks = [];

            connections.push(conn);

            const jsonRead = settle(conn.promiseJson({url: '/docs/a.json'})),
                  rawRead  = settle(conn.promiseRequest({url: '/docs/b.md'}));

            conn.request({url: '/docs/c.json'}, (...args) => callbacks.push(args));

            expect(nativeXhrs).toHaveLength(3);

            conn.destroy();

            expect(nativeXhrs.map(item => item.aborted)).toEqual([true, true, true]);
            expect(await jsonRead).toEqual({rejected: Neo.isDestroyed});
            expect(await rawRead).toEqual({rejected: Neo.isDestroyed});
            expect(callbacks).toEqual([]);

            // Late load/error/abort events after destroy must neither throw nor invoke callbacks
            expect(() => {
                nativeXhrs[0].deliver('load', {status: 200, response: JSON.stringify(rows)});
                nativeXhrs[1].deliver('error', {status: 0, response: ''});
                nativeXhrs[2].deliver('abort', {status: 0, response: ''})
            }).not.toThrow();

            expect(callbacks).toEqual([]);

            // Subsequent calls on a destroyed connection create no new XMLHttpRequest
            expect(conn.request({url: '/docs/after.json'})).toBeNull();
            expect(await settle(conn.promiseJson({url: '/docs/after.json'}))).toEqual({rejected: Neo.isDestroyed});
            expect(await settle(conn.promiseRequest({url: '/docs/after.md'}))).toEqual({rejected: Neo.isDestroyed});
            expect(nativeXhrs).toHaveLength(3)
        });

        test('destroying one Xhr connection aborts only its own requests and leaves sibling connections intact', async () => {
            const connA = Neo.create(Xhr),
                  connB = Neo.create(Xhr);

            connections.push(connA, connB);

            expect(connA.requests).not.toBe(connB.requests);

            const readA = settle(connA.promiseJson({url: '/docs/a.json'})),
                  readB = settle(connB.promiseJson({url: '/docs/b.json'}));

            expect(nativeXhrs).toHaveLength(2);

            connA.destroy();

            expect(nativeXhrs[0].aborted).toBe(true);
            expect(nativeXhrs[1].aborted).toBe(false);
            expect(await readA).toEqual({rejected: Neo.isDestroyed});

            nativeXhrs[1].deliver('load', {status: 200, response: JSON.stringify(rows)});
            expect(await readB).toMatchObject({resolved: {json: rows, status: 200}})
        });

        test('shared {requests: {}} config option isolates sibling registries on destroy while keeping same-owner abort', async () => {
            const options = {requests: {}},
                  connA   = Neo.create(Xhr, {...options}),
                  connB   = Neo.create(Xhr, {...options});

            connections.push(connA, connB);

            expect(connA.requests).not.toBe(options.requests);
            expect(connB.requests).not.toBe(options.requests);
            expect(connA.requests).not.toBe(connB.requests);

            const readB = settle(connB.promiseJson({url: '/docs/b.json'}));

            expect(nativeXhrs).toHaveLength(1);

            connA.destroy();

            expect(nativeXhrs[0].aborted).toBe(false);

            nativeXhrs[0].deliver('load', {status: 200, response: JSON.stringify(rows)});
            expect(await readB).toMatchObject({resolved: {json: rows, status: 200}});
            expect(connB.requests).toEqual({});
            expect(options.requests).toEqual({});

            // Same-owner teardown still aborts B's own held request and suppresses late native events
            const readB2 = settle(connB.promiseJson({url: '/docs/b-2.json'}));

            expect(nativeXhrs).toHaveLength(2);

            connB.destroy();

            expect(nativeXhrs[1].aborted).toBe(true);
            expect(await readB2).toEqual({rejected: Neo.isDestroyed});
            expect(() => {
                nativeXhrs[1].deliver('load', {status: 200, response: JSON.stringify(rows)});
                nativeXhrs[1].deliver('error', {status: 0, response: ''})
            }).not.toThrow()
        })
    })
});
