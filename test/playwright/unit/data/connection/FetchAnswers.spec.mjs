import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'ConnectionFetchAnswersTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Store          from '../../../../../src/data/Store.mjs';
import Fetch          from '../../../../../src/data/connection/Fetch.mjs';

const page = '<h1>Bad Gateway</h1>',
      url  = 'https://example.test/api/rows';

/**
 * @param {Promise} promise
 * @returns {Promise<Object>} `{resolved}` or `{rejected}`, so one matcher reads both the outcome and its value
 */
const settle = promise => promise.then(resolved => ({resolved}), rejected => ({rejected}));

/**
 * @summary Pins what a caller gets for each kind of answer: with a body, without one, and refused.
 *
 * An empty JSON body is `null`. A refused answer rejects with the record of the response, whatever its body is. The
 * bodies are read from real `Response` objects. Only the native `fetch` is stubbed.
 */
test.describe('A Fetch connection keeps the status of every answer, with or without a body', () => {
    let answer, connection, methods, priorFetch;

    test.beforeEach(() => {
        connection = Neo.create(Fetch);
        methods    = [];
        priorFetch = globalThis.fetch;

        globalThis.fetch = async (url, {method}) => {
            methods.push(method);

            return new Response(...answer)
        }
    });

    test.afterEach(() => {
        connection.destroy();
        globalThis.fetch = priorFetch
    });

    for (const [verb, status] of [['delete', 204], ['head', 200], ['patch', 204], ['post', 201]]) {
        test(`${verb}() resolves an empty ${status} with null as its data`, async () => {
            answer = [null, {status}];

            expect(await settle(connection[verb](url, {}))).toMatchObject({resolved: {data: null, ok: true, status}})
        })
    }

    for (const [body, data, name] of [
        [null,                    null,               'without a body'],
        [page,                    page,               'with an HTML page'],
        ['{"errors":["name"]}', {errors: ['name']}, 'with JSON']
    ]) {
        test(`a refused answer ${name} rejects with its status and its body`, async () => {
            for (const status of [401, 404, 422, 502]) {
                answer = [body, {status}];

                expect(await settle(connection.get(url, {}))).toMatchObject({rejected: {data, ok: false, status}})
            }
        })
    }

    test('an accepted body that is no JSON rejects with the parse error', async () => {
        answer = [page, {status: 200}];

        expect((await settle(connection.get(url, {}))).rejected).toBeInstanceOf(SyntaxError)
    });

    test('another responseType reads the body as before', async () => {
        for (const [body, status, outcome] of [['', 200, 'resolved'], [page, 200, 'resolved'], [page, 502, 'rejected']]) {
            answer = [body, {status}];

            expect(await settle(connection.get(url, {responseType: 'text'}))).toMatchObject({[outcome]: {data: body, status}})
        }
    });

    test('patch() names its method in upper case, which fetch() does not do for it', async () => {
        answer = ['{}', {status: 200}];

        await connection.patch(url, {}, '{}');

        expect(methods).toEqual(['PATCH'])
    });

    test('a store whose read gets a 204 ends loaded and without rows', async () => {
        answer = [null, {status: 204}];

        const store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {fields: [{name: 'id', type: 'Integer'}]},
            pipeline   : {connection: {module: Fetch, url}}
        });

        await store.load();

        expect(store.isLoaded).toBe(true);
        expect(store.count).toBe(0);

        store.destroy()
    })
});
