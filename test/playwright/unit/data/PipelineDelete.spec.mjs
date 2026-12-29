import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'PipelineDeleteTest'}});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Connection         from '../../../../src/data/connection/Base.mjs';
import FetchConnection    from '../../../../src/data/connection/Fetch.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import Pipeline           from '../../../../src/data/Pipeline.mjs';
import RemoteMethodAccess from '../../../../src/worker/mixin/RemoteMethodAccess.mjs';
import {runInNewContext}  from 'node:vm';

/** @summary The Data worker's end of the remote method calls. */
class Receiver extends Neo.core.Base {
    static config = {
        className: 'Test.Unit.Data.PipelineDelete.Receiver',
        mixins   : [RemoteMethodAccess]
    }
}
Receiver = Neo.setupClass(Receiver);

/**
 * @summary Pins `Pipeline#delete` in both workers, and the create, update and delete of the connections below it.
 *
 * Only the native `fetch` is stubbed. The remote tests pass every message through the real RMA proxy and receiver, and
 * clone it like `postMessage()`.
 */
test.describe('Neo.data.Pipeline delete and the writes of its connections', () => {
    let instances, nativeFetch, requests, status;

    test.beforeEach(() => {
        instances   = [];
        nativeFetch = globalThis.fetch;
        requests    = [];
        status      = 200;

        globalThis.fetch = async (url, {body, headers, method}) => {
            requests.push({body, headers: Object.fromEntries(headers), method, url});

            return {ok: status === 200, redirected: false, status, statusText: '', text: async () => '{"id":1}', type: 'basic', url}
        }
    });

    test.afterEach(() => {
        instances.forEach(instance => instance.destroy());
        globalThis.fetch = nativeFetch
    });

    /**
     * @summary Creates an owned pipeline.
     * @param {Neo.data.connection.Base} connection
     * @param {Object} [config]
     * @returns {Promise<Neo.data.Pipeline>}
     */
    async function createPipeline(connection, config) {
        const pipeline = Neo.create(Pipeline, config);

        instances.push(pipeline);
        await Promise.all([connection.ready(), pipeline.ready()]);
        pipeline.connection = connection;

        return pipeline
    }

    /**
     * @summary Runs a callback with a pipeline whose counterpart answers through the real remote method boundary.
     * @param {Neo.data.Pipeline} target The Data worker's pipeline
     * @param {Function} fn Gets the App worker's pipeline and the names of the remote methods it calls
     */
    async function withRemote(target, fn) {
        const
            {currentWorker, workerId} = Neo,
            {unitTestMode}            = Neo.config,
            methods                   = [],
            pending                   = new Map(),
            receiver                  = Neo.create(Receiver);
        let source;

        receiver.resolve = (msg, data)  => pending.get(msg.id).resolve(structuredClone(data));
        receiver.reject  = (msg, error) => pending.get(msg.id).reject(structuredClone(error));

        try {
            Neo.config.unitTestMode = false;
            Neo.workerId            = 'app';
            Neo.currentWorker       = {
                isSharedWorker: false,
                promiseMessage: (destination, opts) => new Promise((resolve, reject) => {
                    const id = `wire-${methods.push(opts.remoteMethod)}`;

                    pending.set(id, {resolve, reject});
                    receiver.onRemoteMethod({...structuredClone(opts), id, origin: 'app'})
                })
            };

            source = Neo.create(Pipeline);
            await source.ready();
            source.set({remoteId: target.id, workerExecution: 'data'});

            await fn(source, methods)
        } finally {
            if (source) {
                source.set({remoteId: null, workerExecution: 'app'});
                source.destroy()
            }

            receiver.destroy();
            Object.assign(Neo, {currentWorker, workerId});
            Neo.config.unitTestMode = unitTestMode
        }
    }

    test('a local delete drops the cached reads, also when it fails, and is sent once', async () => {
        const connection = Neo.create(Connection),
              deletes    = [],
              pipeline   = await createPipeline(connection, {cache: true});
        let reads = 0;

        connection.read   = async () => ({data: [{id: ++reads}]});
        connection.delete = async params => {
            deletes.push(params);
            if (params.fail) throw new Error('refused');
            return {success: true}
        };

        await pipeline.read();
        await pipeline.read();
        expect(reads, 'the second read is cached').toBe(1);

        expect(await pipeline.delete({id: 1})).toEqual({success: true});
        await pipeline.read();
        expect(reads).toBe(2);

        await expect(pipeline.delete({fail: true})).rejects.toThrow('refused');
        await pipeline.read();
        expect(reads).toBe(3);
        expect(deletes).toEqual([{id: 1}, {fail: true}])
    });

    test('a delete in the Data worker sends its params, drops the cached reads there and is not retried', async () => {
        const target = await createPipeline(Neo.create(FetchConnection, {url: '/users'}), {cache: true});

        await withRemote(target, async (pipeline, methods) => {
            await pipeline.read();
            expect((await pipeline.delete({data: {reason: 'spam'}, id: 1})).data).toEqual({id: 1});
            await pipeline.read();

            expect(requests.map(({method, url}) => `${method} ${url}`)).toEqual(['get /users', 'DELETE /users?id=1', 'get /users']);

            status = 500;
            await expect(pipeline.delete({id: 2})).rejects.toMatchObject({status: 500});
            expect(methods).toEqual(['read', 'delete', 'read', 'delete']);
            expect(requests).toHaveLength(4);

            status = 200;
            pipeline.telemetry = true;
            await pipeline.delete({id: 3});
            expect(methods.at(-1)).toBe('profile')
        })
    });

    test('profile() takes a delete', async () => {
        const pipeline = await createPipeline(Neo.create(FetchConnection, {url: '/users'})),
              profile  = await pipeline.profile({operation: 'delete', params: {id: 1}});

        expect(profile.telemetry).toMatchObject({operation: 'delete', status: 'fulfilled'})
    });

    for (const operation of ['create', 'update', 'delete']) {
        test(`connection.Base does not implement ${operation}()`, async () => {
            const pipeline = await createPipeline(Neo.create(Connection)),
                  message  = `connection.Base: ${operation}() needs to get implemented in subclasses`;

            await expect(pipeline.connection[operation]()).rejects.toThrow(message);
            await expect(pipeline[operation]()).rejects.toThrow(message)
        })
    }

    for (const [name, Parent] of [['connection.Base', Connection], ['core.Base', Neo.core.Base]]) {
        test(`a custom connection on ${name} gets nothing but the params for every operation`, async () => {
            const calls = [];

            class CustomConnection extends Parent {
                static observable = true

                static config = {className: `Test.Unit.Data.PipelineDelete.${name}`}

                async create(...args) {calls.push(['create', ...args])}
                async delete(...args) {calls.push(['delete', ...args])}
                async read(...args)   {calls.push(['read',   ...args])}
                async update(...args) {calls.push(['update', ...args])}
            }

            const connection = Neo.create(Neo.setupClass(CustomConnection)),
                  params     = {id: 1, url: '/posts'},
                  pipeline   = await createPipeline(connection);

            // Outside connection.Base the name is free for a connection's own use
            if (Parent !== Connection) connection.runOperation = 'foreground';

            for (const operation of ['create', 'read', 'update', 'delete']) {
                await pipeline[operation](params);
                expect(calls.at(-1)).toEqual([operation, params]);
                expect(calls.at(-1)[1]).toBe(params)
            }
        })
    }

    test('a delete rejects over a read-only connection outside connection.Base', async () => {
        class ReadOnlyConnection extends Neo.core.Base {
            static observable = true

            static config = {className: 'Test.Unit.Data.PipelineDelete.ReadOnlyConnection'}

            async read() {return {data: [{id: 1}]}}
        }

        const pipeline = await createPipeline(Neo.create(Neo.setupClass(ReadOnlyConnection)));

        expect(await pipeline.read()).toEqual({data: [{id: 1}]});
        await expect(pipeline.delete({id: 1})).rejects.toThrow('is not a function')
    });

    test('a Fetch pipeline sends its CRUD to the url of the connection', async () => {
        const connection = Neo.create(FetchConnection, {url: '/users?tenant=5'}),
              pipeline   = await createPipeline(connection),
              json       = {'content-type': 'application/json'};

        connection.defaultHeaders = {Authorization: 'token'};

        await pipeline.create({data: {name: 'Ada'}});
        await pipeline.read({id: 1});
        await pipeline.update({body: [{name: 'Eve'}], headers: {'Idempotency-Key': 'a'}, id: 1});
        await pipeline.delete({id: 1});
        await pipeline.delete();

        connection.updateMethod = 'PUT';
        await pipeline.update({data: 'name=Eve', url: '/users/1'});

        const authorization = 'token';

        expect(requests).toEqual([
            {body: '{"name":"Ada"}',   headers: {authorization, ...json}, method: 'POST', url: '/users?tenant=5'},
            {body: undefined,          headers: {authorization}, method: 'get', url: '/users?tenant=5&id=1'},
            {body: '[{"name":"Eve"}]', headers: {authorization, ...json, 'idempotency-key': 'a'}, method: 'PATCH', url: '/users?tenant=5&id=1'},
            {body: undefined,          headers: {authorization}, method: 'DELETE', url: '/users?tenant=5&id=1'},
            {body: undefined,          headers: {authorization}, method: 'DELETE', url: '/users?tenant=5'},
            {body: 'name=Eve',         headers: {authorization}, method: 'PUT', url: '/users/1'}
        ])
    });

    test('a pipeline delete with its own url keeps its query and body', async () => {
        const pipeline = await createPipeline(Neo.create(FetchConnection, {url: '/users'}));

        await pipeline.delete({data: {reason: 'spam'}, id: 1, url: '/posts'});
        await pipeline.delete({constructor: 'retail', id: 2, url: '/posts'});
        await pipeline.delete(Object.assign(Object.create({body: 'spam', headers: {'X-Id': '3'}, url: '/posts'}), {id: 3}));
        await pipeline.delete(Object.defineProperty({id: 4}, 'url', {value: '/posts'}));

        expect(requests).toEqual([
            {body: '{"reason":"spam"}', headers: {'content-type': 'application/json'}, method: 'DELETE', url: '/posts?id=1'},
            {body: undefined, headers: {}, method: 'DELETE', url: '/posts?constructor=retail&id=2'},
            {body: 'spam', headers: {'x-id': '3'}, method: 'DELETE', url: '/posts?id=3'},
            {body: undefined, headers: {}, method: 'DELETE', url: '/posts?id=4'}
        ])
    });

    test('a Fetch subclass can extend the params of a pipeline delete with its own url', async () => {
        class AuditedFetch extends FetchConnection {
            static config = {className: 'Test.Unit.Data.PipelineDelete.AuditedFetch'}

            async delete(params) {
                return super.delete({...params, audit: 1})
            }
        }

        const pipeline = await createPipeline(Neo.create(Neo.setupClass(AuditedFetch)));

        await pipeline.delete({id: 1, url: '/posts'});

        expect(requests.map(({url}) => url)).toEqual(['/posts?id=1&audit=1'])
    });

    test('every plain record or array is sent as JSON, and any other body as it is', async () => {
        class TextPayload {
            value = 'sample'
            toString() {return this.value}
        }

        class BarePayload extends null {}

        class RoleParams extends URLSearchParams {
            isPrototypeOf() {return false}
        }

        const bare     = Object.create(BarePayload.prototype),
              form     = new FormData(),
              roles    = new RoleParams({role: 'member'}),
              tag      = {[Symbol.toStringTag]: 'Tagged'},
              text     = new TextPayload(),
              pipeline = await createPipeline(Neo.create(FetchConnection, {url: '/users'}));

        await pipeline.create({data: {constructor: 'factory'}});
        await pipeline.create({data: Object.assign(Object.create(null), {id: 1})});
        await pipeline.create({data: runInNewContext('({id: 2})')});
        await pipeline.create({data: runInNewContext('[3]')});
        await pipeline.create({data: {id: 4, ...tag}});
        await pipeline.create({data: Object.assign([5], tag)});

        expect(requests.map(({body}) => body)).toEqual([
            '{"constructor":"factory"}', '{"id":1}', '{"id":2}', '[3]', '{"id":4}', '[5]'
        ]);

        requests.length = 0;

        for (const data of [form, text, bare, roles, null]) {
            await pipeline.create({data})
        }

        [form, text, bare, roles, null].forEach((data, index) => {
            expect(requests[index].body).toBe(data);
            expect(requests[index].headers).toEqual({})
        });

        for (const [index, sent] of [[1, 'sample'], [3, 'role=member']]) {
            expect(await new Request('https://neo.test', {body: requests[index].body, method: 'POST'}).text()).toBe(sent)
        }
    });

    test('a JSON body keeps a content type which the request or the connection sets', async () => {
        const connection = Neo.create(FetchConnection, {url: '/users'}),
              pipeline   = await createPipeline(connection);

        await pipeline.update({data: {}, headers: {'Content-Type': 'application/merge-patch+json'}});
        connection.defaultHeaders = {'Content-Type': 'application/vnd.api+json'};
        await pipeline.update({data: {}});

        expect(requests.map(({headers}) => headers['content-type'])).toEqual([
            'application/merge-patch+json', 'application/vnd.api+json'
        ])
    });

    test('direct Fetch deletes send the same requests as before', async () => {
        const connection = Neo.create(FetchConnection, {url: '/users'}),
              config     = {cache: 'no-store', headers: {'X-Id': '1'}, url: '/posts/1'};

        instances.push(connection);

        await connection.delete('/posts/1');
        await connection.delete('/posts/1', {headers: {'X-Id': '1'}});
        expect((await connection.delete(config)).request).toBe(config);
        await connection.delete({url: ''});

        expect(requests).toEqual([
            {body: undefined, headers: {},            method: 'delete', url: '/posts/1'},
            {body: undefined, headers: {'x-id': '1'}, method: 'delete', url: '/posts/1'},
            {body: undefined, headers: {'x-id': '1'}, method: 'delete', url: '/posts/1'},
            {body: undefined, headers: {},            method: 'delete', url: ''}
        ])
    })
});
