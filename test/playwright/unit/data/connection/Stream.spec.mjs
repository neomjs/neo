import {setup} from '../../../setup.mjs';

const appName = 'ConnectionStreamTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}      from '@playwright/test';
import {getEventListeners} from 'node:events';
import {createServer}      from 'node:http';
import {gzipSync}          from 'node:zlib';
import Neo                 from '../../../../../src/Neo.mjs';
import * as core           from '../../../../../src/core/_export.mjs';
import Stream              from '../../../../../src/data/connection/Stream.mjs';

/**
 * @summary Tests for Neo.data.connection.Stream
 */
test.describe('Neo.data.connection.Stream', () => {
    let connection;

    test.beforeEach(() => {
        connection = Neo.create(Stream, {});
    });

    test.afterEach(() => {
        connection.abort();
        connection.destroy()
    });

    test('read() should perform a fetch and return a stream', async () => {
        const originalFetch = globalThis.fetch;

        globalThis.fetch = async (url) => {
            return {
                ok     : true,
                status : 200,
                headers: {
                    get: (name) => name === 'content-length' ? '123' : null
                },
                body: new ReadableStream()
            };
        };

        const result = await connection.read({url: 'http://test.com/data.jsonl'});

        expect(result.stream).toBeDefined();
        expect(result.total).toBe(123);
        expect(result.response.ok).toBe(true);

        globalThis.fetch = originalFetch;
    });

    test('read() should throw on HTTP error', async () => {
         const originalFetch = globalThis.fetch;

         globalThis.fetch = async () => ({ ok: false, status: 404 });

         await expect(connection.read({url: 'http://test.com/404'})).rejects.toThrow('HTTP error! status: 404');

         globalThis.fetch = originalFetch;
    });

    test('opt-in refusal capture preserves detail while ordinary reads never touch the body', async () => {
        const originalFetch    = globalThis.fetch;
        let   bodyReads        = 0;
        const ordinaryResponse = {
            ok     : false,
            status : 404,
            headers: new Headers(),
            get body() {
                bodyReads++;
                return new ReadableStream()
            }
        };

        try {
            globalThis.fetch = async () => ordinaryResponse;
            await expect(connection.read({url: 'http://test.com/404'})).rejects.toThrow('HTTP error! status: 404');
            expect(bodyReads).toBe(0);

            connection.captureErrorBody = true;
            globalThis.fetch = async () => new Response('Model missing. Choose another.', {
                status : 404,
                headers: {'Content-Type': 'text/plain'}
            });

            const error = await connection.read({url: 'http://test.com/404'}).then(() => null, error => error);
            expect(error.status).toBe(404);
            expect(error.contentType).toBe('text/plain');
            expect(error.body).toBe('Model missing. Choose another.')
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('opt-in refusal capture accepts the byte limit and bounds one byte over it', async () => {
        const originalFetch = globalThis.fetch;
        connection.captureErrorBody = true;

        try {
            for (const [size, expectedLength] of [[4096, 4096], [4097, 0]]) {
                globalThis.fetch = async () => new Response('x'.repeat(size), {
                    status : 404,
                    headers: {'Content-Type': 'text/plain'}
                });

                const error = await connection.read({url: 'http://test.com/404'}).then(() => null, error => error);
                expect(error.status).toBe(404);
                expect(error.body.length).toBeLessThanOrEqual(4096);
                expect(error.body).toHaveLength(expectedLength)
            }
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('opt-in refusal byte limit cancels a continuing multi-chunk reader without Content-Length', async () => {
        const originalFetch = globalThis.fetch,
              headers       = new Headers({'Content-Type': 'text/plain'});
        let cancelCount = 0, requestSignal;
        connection.captureErrorBody = true;

        globalThis.fetch = async (url, {signal}) => {
            requestSignal = signal;
            return new Response(new ReadableStream({
                start(controller) {
                    const encoder = new TextEncoder();
                    controller.enqueue(encoder.encode('x'.repeat(2048)));
                    controller.enqueue(encoder.encode('x'.repeat(2048)));
                    controller.enqueue(encoder.encode('x'))
                },
                cancel() {
                    cancelCount++
                }
            }), {status: 404, headers})
        };

        try {
            const error = await connection.read({url: 'http://test.com/404'}).then(() => null, error => error);
            expect(error.status).toBe(404);
            expect(error.body).toBe('');
            expect(cancelCount).toBe(1);
            expect(requestSignal.aborted).toBe(false);
            expect(headers.has('content-length')).toBe(false);
            expect(connection.abortControllers.size).toBe(0)
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('opt-in refusal deadline cancels only the body reader', async () => {
        const originalFetch = globalThis.fetch;
        let   cancelCount   = 0, requestSignal;
        connection.captureErrorBody = true;

        globalThis.fetch = async (url, {signal}) => {
            requestSignal = signal;
            return new Response(new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('partial'))
                },
                cancel() {
                    cancelCount++
                }
            }), {status: 404, headers: {'Content-Type': 'text/plain'}})
        };

        try {
            const error = await connection.read({url: 'http://test.com/404'}).then(() => null, error => error);
            expect(error.status).toBe(404);
            expect(cancelCount).toBe(1);
            expect(requestSignal.aborted).toBe(false);
            expect(connection.abortControllers.size).toBe(0)
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('opt-in refusal keeps an independent reader AbortError silent', async () => {
        const originalFetch = globalThis.fetch;
        connection.captureErrorBody = true;

        globalThis.fetch = async () => ({
            ok     : false,
            status : 404,
            headers: new Headers(),
            body   : {
                getReader() {
                    return {
                        read() {
                            return Promise.reject(new DOMException('Independent cancellation', 'AbortError'))
                        },
                        cancel() {
                            return Promise.resolve()
                        },
                        releaseLock() {}
                    }
                }
            }
        });

        try {
            expect(await connection.read({url: 'http://test.com/404'})).toEqual({aborted: true});
            expect(connection.abortControllers.size).toBe(0)
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('deadline reader cancellation keeps the status error when cancel rejects with AbortError', async () => {
        const originalFetch = globalThis.fetch;
        let   cancelCount   = 0, rejectRead, requestSignal;
        connection.captureErrorBody = true;

        globalThis.fetch = async (url, {signal}) => {
            requestSignal = signal;
            return {
                ok     : false,
                status : 404,
                headers: new Headers({'Content-Type': 'text/plain'}),
                body   : {
                    getReader() {
                        return {
                            read() {
                                return new Promise((resolve, reject) => {rejectRead = reject})
                            },
                            cancel() {
                                cancelCount++;
                                rejectRead?.(new DOMException('Deadline cancellation', 'AbortError'));
                                return Promise.resolve()
                            },
                            releaseLock() {}
                        }
                    }
                }
            }
        };

        try {
            const error = await connection.read({url: 'http://test.com/404'}).then(() => null, error => error);
            expect(error.status).toBe(404);
            expect(error.message).toBe('HTTP error! status: 404');
            expect(cancelCount).toBe(1);
            expect(requestSignal.aborted).toBe(false);
            expect(connection.abortControllers.size).toBe(0)
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('caller cancellation of a refused read leaves a concurrent successful stream readable', async () => {
        const originalFetch = globalThis.fetch,
              external      = new AbortController();
        let failedSignal, successSignal;
        connection.captureErrorBody = true;

        globalThis.fetch = async (url, {signal}) => {
            if (url.endsWith('/refusal')) {
                failedSignal = signal;
                return new Response(new ReadableStream({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode('partial'))
                    }
                }), {status: 404, headers: {'Content-Type': 'text/plain'}})
            }

            successSignal = signal;
            return new Response('success', {status: 200})
        };

        try {
            const failed = connection.read({url: 'http://test.com/refusal', signal: external.signal});
            failed.catch(() => {});
            const successful = await connection.read({url: 'http://test.com/success'});

            await new Promise(resolve => setTimeout(resolve, 20));
            external.abort();

            expect(await failed).toEqual({aborted: true});
            expect(await new Response(successful.stream).text()).toBe('success');
            expect(failedSignal.aborted).toBe(true);
            expect(successSignal.aborted).toBe(false);
            expect(connection.abortControllers.size).toBe(0)
        } finally {
            external.abort();
            globalThis.fetch = originalFetch
        }
    });

    for (const action of ['abort', 'destroy']) {
        test(`opt-in refusal connection ${action}() during a pending body read is silent`, async () => {
            let   cancelCount   = 0, markReading, rejectRead, requestSignal;
            const originalFetch = globalThis.fetch,
                  reading       = new Promise(resolve => {markReading = resolve});
            connection.captureErrorBody = true;

            globalThis.fetch = async (url, {signal}) => {
                requestSignal = signal;
                return {
                    ok     : false,
                    status : 404,
                    headers: new Headers({'Content-Type': 'text/plain'}),
                    body   : {
                        getReader() {
                            return {
                                read() {
                                    markReading();
                                    return new Promise((resolve, reject) => {rejectRead = reject})
                                },
                                cancel() {
                                    cancelCount++;
                                    rejectRead?.(new DOMException('Connection cancellation', 'AbortError'));
                                    return Promise.resolve()
                                },
                                releaseLock() {}
                            }
                        }
                    }
                }
            };

            try {
                const controllers = connection.abortControllers,
                      pending     = connection.read({url: 'http://test.com/404'}),
                      outcome     = pending.then(value => ({value}), error => ({error}));

                await reading;
                if (action === 'abort') {
                    connection.abort()
                } else {
                    connection.destroy()
                }

                expect(await outcome).toEqual({value: {aborted: true}});
                expect(cancelCount).toBe(1);
                expect(requestSignal.aborted).toBe(true);
                expect(controllers.size).toBe(0);
                if (action === 'abort') {
                    expect(connection.abortControllers.size).toBe(0)
                } else {
                    expect(connection.isDestroyed).toBe(true)
                }
            } finally {
                globalThis.fetch = originalFetch
            }
        });
    }

    test('abort() should abort the fetch request', async () => {
         const originalFetch = globalThis.fetch;
         let abortSignal;

         globalThis.fetch = async (url, options) => {
             abortSignal = options.signal;
             return new Promise((resolve, reject) => {
                 setTimeout(() => {
                     if (abortSignal.aborted) {
                         const err = new Error('AbortError');
                         err.name = 'AbortError';
                         reject(err);
                     } else {
                         resolve({ ok: true, body: new ReadableStream() });
                     }
                 }, 50);
             });
         };

         const promise = connection.read({url: 'http://test.com/data.jsonl'});
         connection.abort();

         const result = await promise;

         expect(result.aborted).toBe(true);

         globalThis.fetch = originalFetch;
    });

    test('read() sends per-read request options and prepares JSON', async () => {
        const originalFetch = globalThis.fetch;
        let request;

        globalThis.fetch = async (url, options) => {
            request = {url, ...options};
            return {ok: true, headers: new Headers(), body: new ReadableStream({start: c => c.close()})}
        };

        try {
            connection.url = 'https://example.com/default';
            await connection.read({
                url : 'https://example.com/stream', method: 'POST',
                body: {prompt: 'hello'}, headers: {'CONTENT-TYPE': 'application/custom'}
            });

            expect(request.url).toBe('https://example.com/stream');
            expect(request.method).toBe('POST');
            expect(request.body).toBe('{"prompt":"hello"}');
            expect(new Headers(request.headers).get('content-type')).toBe('application/custom')
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('read() rejects a GET body before fetching', async () => {
        const originalFetch = globalThis.fetch;
        let   fetched       = false;

        globalThis.fetch = async () => { fetched = true };

        try {
            await expect(connection.read({url: 'https://example.com', body: {a: 1}}))
                .rejects.toThrow('connection.Stream');
            expect(fetched).toBe(false)
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('read() cancels individual requests independently and abort() cancels all', async () => {
        const originalFetch = globalThis.fetch;
        const signals       = [], external = new AbortController();

        globalThis.fetch = async (url, {signal}) => {
            signals.push(signal);
            return new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {once: true})
            })
        };

        try {
            const first  = connection.read({url: 'https://example.com/1', signal: external.signal}),
                  second = connection.read({url: 'https://example.com/2'});

            external.abort();
            expect(await first).toEqual({aborted: true});
            expect(signals[1].aborted).toBe(false);
            connection.abort();
            expect(await second).toEqual({aborted: true})
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('read() prepares JSON bodies and preserves native body types without mutating headers', async () => {
        const originalFetch = globalThis.fetch,
              headers       = new Headers({'X-Test': 'original'}),
              bodies        = [[1, 2], Object.assign(Object.create(null), {value: 1}),
                  {constructor: 'a field'}, 'text', new FormData(), new Blob(['bytes'])];
        let request;

        globalThis.fetch = async (url, options) => {
            request = options;
            return {ok: true, headers: new Headers(), body: new ReadableStream({start: c => c.close()})}
        };

        try {
            connection.method = 'POST';

            for (const [index, body] of bodies.entries()) {
                await connection.read({url: 'https://example.com', body, headers});
                expect(request.method).toBe('POST');
                expect(request.body).toBe(index < 3 ? JSON.stringify(body) : body);
                expect(new Headers(request.headers).get('content-type')).toBe(index < 3 ? 'application/json' : null)
            }

            expect([...headers]).toEqual([['x-test', 'original']])
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('read() handles a pre-aborted signal and custom abort reasons while awaiting headers', async () => {
        const originalFetch = globalThis.fetch;

        globalThis.fetch = async (url, {signal}) => {
            if (signal.aborted) {
                throw signal.reason
            }

            return new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), {once: true})
            })
        };

        try {
            const preAborted = new AbortController(), pending = new AbortController();
            preAborted.abort(new Error('already cancelled'));
            expect(await connection.read({url: 'https://example.com', signal: preAborted.signal})).toEqual({aborted: true});

            const result = connection.read({url: 'https://example.com', signal: pending.signal});
            pending.abort(new Error('cancelled by caller'));
            expect(await result).toEqual({aborted: true});
            expect(connection.abortControllers.size).toBe(0)
        } finally {
            globalThis.fetch = originalFetch
        }
    });

    test('JSON preparation keeps default content types and serializable request headers', () => {
        const headers = new Headers({'CONTENT-TYPE': 'application/custom'}), body = {value: 1};

        expect(connection.prepareBody({body, headers, defaultHeaders: {'Content-Type': 'application/default'}})).toEqual({
            body: '{"value":1}', headers: {'content-type': 'application/custom'}
        });
        expect(connection.prepareBody({body, defaultHeaders: {'Content-Type': 'application/default'}})).toEqual({
            body: '{"value":1}', headers: {}
        });
        expect([...headers]).toEqual([['content-type', 'application/custom']])
    });

    test.describe('native HTTP streams', () => {
        let server, url;

        test.beforeAll(async () => {
            server = createServer((request, response) => {
                response.writeHead(200);

                if (request.url === '/gzip') {
                    response.end(gzipSync('compressed stream'))
                } else if (request.url === '/complete') {
                    response.end('complete')
                } else {
                    response.write('first chunk')
                }
            });
            await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
            url = `http://127.0.0.1:${server.address().port}`
        });

        test.afterAll(async () => {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve))
        });

        test('a caller signal ends only its returned stream, and abort() ends the other open streams', async () => {
            const external = new AbortController(),
                  first    = await connection.read({url, signal: external.signal}),
                  second   = await connection.read({url}),
                  third    = await connection.read({url}),
                  readers  = [first, second, third].map(result => result.stream.getReader());

            for (const reader of readers) {
                expect((await reader.read()).done).toBe(false)
            }

            external.abort();
            await expect(readers[0].read()).rejects.toMatchObject({name: 'AbortError'});
            expect(connection.abortControllers.size).toBe(2);
            connection.abort();
            await Promise.all(readers.slice(1).map(reader =>
                expect(reader.read()).rejects.toMatchObject({name: 'AbortError'})));
            expect(connection.abortControllers.size).toBe(0)
        });

        test('abort discards prefetched chunks and always errors returned streams with AbortError', async () => {
            const external = new AbortController(),
                  first    = await connection.read({url, signal: external.signal}),
                  second   = await connection.read({url});

            // Both wrappers can prefetch before their caller starts reading.
            external.abort(new Error('custom caller reason'));
            connection.abort();
            await expect(first.stream.getReader().read()).rejects.toMatchObject({name: 'AbortError'});
            await expect(second.stream.getReader().read()).rejects.toMatchObject({name: 'AbortError'});
            expect(connection.abortControllers.size).toBe(0)
        });

        test('completed and cancelled streams release request controllers and external listeners', async () => {
            const external = new AbortController(),
                  complete = await connection.read({url: `${url}/complete`, signal: external.signal});
            expect(await new Response(complete.stream).text()).toBe('complete');
            expect(connection.abortControllers.size).toBe(0);
            expect(getEventListeners(external.signal, 'abort')).toHaveLength(0);

            const cancelled = await connection.read({url, signal: external.signal});
            await cancelled.stream.cancel();
            expect(connection.abortControllers.size).toBe(0);
            expect(getEventListeners(external.signal, 'abort')).toHaveLength(0);
            external.abort();
            connection.abort()
        });

        test('destroy aborts pending requests and returned streams, and late cleanup is safe', async () => {
            const originalFetch = globalThis.fetch,
                  pendingSignal = new AbortController(),
                  streamSignal  = new AbortController(),
                  controllers   = connection.abortControllers,
                  stream        = await connection.read({url, signal: streamSignal.signal});
            let pendingAborted = false;

            globalThis.fetch = async (url, {signal}) => new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => {
                    pendingAborted = true;
                    reject(signal.reason)
                }, {once: true})
            });

            try {
                const pending = connection.read({url, signal: pendingSignal.signal});
                connection.destroy();

                expect(connection.isDestroyed).toBe(true);
                expect(pendingAborted).toBe(true);
                expect(await pending).toEqual({aborted: true});
                await expect(stream.stream.getReader().read()).rejects.toMatchObject({name: 'AbortError'});
                expect(controllers.size).toBe(0);
                expect(getEventListeners(pendingSignal.signal, 'abort')).toHaveLength(0);
                expect(getEventListeners(streamSignal.signal, 'abort')).toHaveLength(0);
                expect(() => connection.abort()).not.toThrow();
                pendingSignal.abort();
                streamSignal.abort();
                await expect(connection.read({url})).rejects.toBe(Neo.isDestroyed)
            } finally {
                globalThis.fetch = originalFetch
            }
        });

        test('POST streams retain decompression', async () => {
            connection.compression = 'gzip';
            const result = await connection.read({url: `${url}/gzip`, method: 'POST', body: {prompt: 'hello'}});
            expect(await new Response(result.stream).text()).toBe('compressed stream');
            expect(connection.abortControllers.size).toBe(0)
        })
    });

});
