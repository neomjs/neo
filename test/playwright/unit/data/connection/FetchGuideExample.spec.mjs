import {setup} from '../../../setup.mjs';

const appName = 'FetchGuideExampleTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}     from '@playwright/test';
import fs                 from 'node:fs';
import path               from 'node:path';
import {fileURLToPath}    from 'node:url';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import NeoFetch           from '../../../../../src/Fetch.mjs';
import RemoteMethodAccess from '../../../../../src/worker/mixin/RemoteMethodAccess.mjs';

const AsyncFunction = (async () => {}).constructor,
      guidePath     = path.resolve(
          path.dirname(fileURLToPath(import.meta.url)),
          '../../../../../learn/guides/datahandling/HttpConnections.md'
      );

// Both ends of a remote call in one realm: the proxy sends, `onRemoteMethod()` of the same instance receives
class GuideExampleWorker extends Neo.core.Base {
    static config = {
        className: 'Test.unit.data.connection.GuideExampleWorker',
        mixins   : [RemoteMethodAccess]
    }

    /**
     * @param {String} destination
     * @param {Object} opts
     * @param {Object|Array} [transfer] Given to `structuredClone()` as `postMessage()` would get it
     * @returns {Promise<any>}
     */
    promiseMessage(destination, opts, transfer) {
        return new Promise((resolve, reject) => {
            this.resolve = (msg, data) => resolve(data);
            this.reject  = (msg, err)  => reject(err);
            this.onRemoteMethod(structuredClone(opts, transfer))
        })
    }
}

GuideExampleWorker = Neo.setupClass(GuideExampleWorker);

/**
 * @summary Runs the POST example of the HTTP connections guide the way the app worker runs it, through the remote
 * proxy of `Neo.Fetch`, and checks what reaches `fetch()`.
 */
test.describe('learn/guides/datahandling/HttpConnections.md', () => {
    test('the POST of the quick start reaches fetch() with its headers and its body', async () => {
        const example  = fs.readFileSync(guidePath, 'utf8').match(/await Neo\.Fetch\.post\([\s\S]*?\);/)?.[0],
              fetchSpy = globalThis.fetch,
              requests = [],
              worker   = Neo.create(GuideExampleWorker),
              post     = worker.generateRemote({className: 'Neo.Fetch', origin: 'data'}, 'post');

        expect(example, 'the guide shows a POST').toBeTruthy();

        globalThis.fetch = async (url, init) => {
            requests.push({url, ...init});
            return new Response('{}', {status: 201})
        };

        try {
            await new AsyncFunction('Neo', example)({Fetch: {post}})
        } finally {
            globalThis.fetch = fetchSpy;
            worker.destroy()
        }

        expect(requests.length).toBe(1);

        const [{body, headers, method, url}] = requests;

        expect(url).toBe('https://api.example.com/users');
        expect(method).toBe('post');
        expect(headers.get('content-type')).toBe('application/json');
        expect(body).toBe('{"name":"Neo"}')
    })
});
