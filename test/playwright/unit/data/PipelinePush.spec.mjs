import {setup} from '../../setup.mjs';

const appName = 'PipelinePushTest';

setup({
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Connection     from '../../../../src/data/connection/Base.mjs';
import Pipeline       from '../../../../src/data/Pipeline.mjs';
import Socket         from '../../../../src/data/connection/WebSocket.mjs';
import Store          from '../../../../src/data/Store.mjs';

/**
 * A socket that never opens. The test hands it the messages of a server.
 */
class DetachedSocket extends Socket {
    static config = {
        className: 'Test.Unit.Data.PipelinePush.DetachedSocket'
    }

    close() {}

    createSocket() {}
}

DetachedSocket = Neo.setupClass(DetachedSocket);

test.describe('Neo.data.Pipeline - Push Event Forwarding', () => {

    test('Pipeline should forward push events from its connection', async () => {
        // 1. Create a Mock Connection
        class MockConnection extends Connection {
            static observable = true;
            static config = {
                className: 'Test.Unit.Data.PipelinePush.MockConnection'
            }

            simulatePush(data) {
                this.fire('push', data);
            }
        }
        MockConnection = Neo.setupClass(MockConnection);

        // 2. Create a Pipeline with the mock connection
        const pipeline = Neo.create(Pipeline, {
            connection: {
                module: MockConnection
            }
        });

        // 3. Setup Spy
        let pushFired = false;
        let pushData = null;

        pipeline.on('push', (data) => {
            pushFired = true;
            pushData = data;
        });

        // 4. Simulate Server Push
        pipeline.connection.simulatePush({ id: 99, status: 'mocked' });

        // 5. Yield slightly for async onConnectionPush to resolve
        await pipeline.timeout(10);

        // 6. Verify Event Forwarding
        expect(pushFired).toBe(true);
        expect(pushData.id).toBe(99);
        expect(pushData.status).toBe('mocked');

        pipeline.destroy();
    });

    test('a record keeps the source a server pushes, and a listener gets the data, the sender and what it passed itself', async () => {
        const own      = {binding: 5},
              pipeline = Neo.create(Pipeline, {connection: {module: DetachedSocket}}),
              quote    = {id: 1, price: 11, source: 'NASDAQ'},
              store    = Neo.create(Store, {
                  data : [{id: 1, price: 10, source: 'NYSE'}],
                  model: {fields: [{name: 'id'}, {name: 'price'}, {name: 'source'}]},
                  pipeline
              }),
              pushed   = new Promise(resolve => pipeline.on('push', (...args) => resolve(args), undefined, undefined, own));

        try {
            pipeline.connection.onMessage({data: JSON.stringify(quote)});

            expect(await pushed).toEqual([quote, pipeline.id, own]);
            expect(store.get(1).price).toBe(11);
            expect(store.get(1).source).toBe('NASDAQ')
        } finally {
            store.destroy();
            pipeline.destroy()
        }
    });
});
