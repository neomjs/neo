import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'StoreTeardownTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Connection     from '../../../../src/data/connection/Base.mjs';
import Model          from '../../../../src/data/Model.mjs';
import Normalizer     from '../../../../src/data/normalizer/Base.mjs';
import Parser         from '../../../../src/data/parser/Base.mjs';
import Pipeline       from '../../../../src/data/Pipeline.mjs';
import Store          from '../../../../src/data/Store.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';
import StoreManager   from '../../../../src/manager/Store.mjs';

class TeardownModel extends Model {
    static config = {
        className: 'Test.Unit.Data.StoreTeardown.Model',
        fields   : [
            {name: 'id',     type: 'String'},
            {name: 'group',  type: 'String'},
            {name: 'name',   type: 'String'},
            {name: 'status', type: 'String'}
        ]
    }
}
TeardownModel = Neo.setupClass(TeardownModel);

class TeardownTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Data.StoreTeardown.TreeModel',
        fields   : [
            {name: 'id',   type: 'String'},
            {name: 'name', type: 'String'}
        ]
    }
}
TeardownTreeModel = Neo.setupClass(TeardownTreeModel);

let pushEvents               = [],
    trackedPipelineCreations = 0;

class TrackedPipeline extends Pipeline {
    static config = {
        className: 'Test.Unit.Data.StoreTeardown.TrackedPipeline'
    }

    construct(config) {
        trackedPipelineCreations++;
        super.construct(config)
    }

    simulatePush(data) {
        this.fire('push', data)
    }
}
TrackedPipeline = Neo.setupClass(TrackedPipeline);

class SyncProgressPipeline extends Pipeline {
    static config = {
        className: 'Test.Unit.Data.StoreTeardown.SyncProgressPipeline'
    }

    pendingRead = null

    read(params) {
        this.fire('progress', {loaded: 1, total: 2});
        return this.pendingRead.promise
    }
}
SyncProgressPipeline = Neo.setupClass(SyncProgressPipeline);

class StaticUrlStore extends Store {
    static config = {
        className: 'Test.Unit.Data.StoreTeardown.StaticUrlStore',
        model    : TeardownModel,
        url      : 'static-teardown.json'
    }
}
StaticUrlStore = Neo.setupClass(StaticUrlStore);

class TrackedPushStore extends Store {
    static config = {
        className: 'Test.Unit.Data.StoreTeardown.TrackedPushStore'
    }

    onPipelinePush(data) {
        pushEvents.push({data, store: this});
        return super.onPipelinePush(data)
    }
}
TrackedPushStore = Neo.setupClass(TrackedPushStore);

/** @summary Holds an async boundary until the test explicitly settles it. */
function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => {resolve = yes; reject = no});
    return {promise, resolve, reject}
}

test.describe('Neo.data.Store and TreeStore teardown invariants (#24956)', () => {
    let owned;

    test.beforeEach(() => {
        pushEvents               = [];
        trackedPipelineCreations = 0;
        owned                    = []
    });

    test.afterEach(() => {
        for (const instance of owned.reverse()) {
            if (instance && !instance.isDestroyed) {
                instance.destroy()
            }
        }
    });

    const track = instance => {
        owned.push(instance);
        return instance
    };

    test.describe('1. Store#destroy() pipeline teardown, ownership, and urlPipelinePromise guard', () => {
        test('destroys a store-owned config Pipeline, its stages, and unsubscribes push', () => {
            const store = track(Neo.create(Store, {
                model   : TeardownModel,
                data    : [{id: '1', name: 'Alpha', status: 'open'}],
                pipeline: {
                    module    : TrackedPipeline,
                    connection: {module: Connection},
                    normalizer: {module: Normalizer},
                    parser    : {module: Parser}
                }
            }));

            const {pipeline} = store,
                  pipelineId = pipeline.id,
                  stages     = [pipeline.connection, pipeline.parser, pipeline.normalizer];

            expect(Neo.get(pipelineId)).toBe(pipeline);

            store.destroy();

            expect(pipeline.isDestroyed).toBe(true);
            expect(Neo.get(pipelineId)).toBeNull();
            expect(stages.map(stage => stage.isDestroyed)).toEqual([true, true, true]);
            expect(StoreManager.get(store.id)).toBeNull()
        });

        test('destroys a default Pipeline created for a local Store', () => {
            const store      = track(Neo.create(Store, {model: TeardownModel, data: [{id: '1', name: 'Alpha'}]})),
                  {pipeline} = store,
                  pipelineId = pipeline.id;

            expect(pipeline).toBeInstanceOf(Pipeline);
            expect(Neo.get(pipelineId)).toBe(pipeline);

            store.destroy();

            expect(pipeline.isDestroyed).toBe(true);
            expect(Neo.get(pipelineId)).toBeNull()
        });

        test('disposes a remote Data-worker Pipeline counterpart when Store is destroyed', async () => {
            const previousWorker = Neo.currentWorker,
                  previousData   = Neo.worker.Data,
                  messages       = [];

            Neo.worker.Data   = {
                createInstance: async () => ({success: true, id: 'remote-pipeline-24956'})
            };
            Neo.currentWorker = {
                ...previousWorker,
                sendMessage: (destination, message) => {
                    messages.push({destination, message: structuredClone(message)})
                }
            };

            try {
                const store = track(Neo.create(Store, {
                    model   : TeardownModel,
                    pipeline: {
                        workerExecution: 'data'
                    }
                }));

                await store.pipeline.remoteConnectionPromise;
                expect(store.pipeline.remoteId).toBe('remote-pipeline-24956');

                const {pipeline} = store;

                store.destroy();

                expect(pipeline.isDestroyed).toBe(true);
                expect(messages).toEqual([{
                    destination: 'data',
                    message    : {action: 'destroyInstance', id: 'remote-pipeline-24956'}
                }])
            } finally {
                Neo.currentWorker = previousWorker;
                Neo.worker.Data   = previousData
            }
        });

        test('a passed shared Pipeline instance is unsubscribed on destroy and replacement without being destroyed', () => {
            const shared = track(Neo.create(TrackedPipeline)),
                  storeA = track(Neo.create(TrackedPushStore, {
                      model   : TeardownModel,
                      data    : [{id: '1', name: 'A', status: 'pending'}],
                      pipeline: shared
                  })),
                  storeB = track(Neo.create(TrackedPushStore, {
                      model   : TeardownModel,
                      data    : [{id: '1', name: 'B', status: 'pending'}],
                      pipeline: shared
                  }));

            const countFor = store => pushEvents.filter(entry => entry.store === store).length;

            // Verify both stores receive pushes initially
            expect(shared.toJSON().listeners.push).toHaveLength(2);
            shared.simulatePush({id: '1', status: 'v1'});
            expect(countFor(storeA)).toBe(1);
            expect(countFor(storeB)).toBe(1);
            expect(storeA.get('1').status).toBe('v1');
            expect(storeB.get('1').status).toBe('v1');

            // Destroying storeA must immediately detach its push listener without destroying the shared Pipeline
            storeA.destroy();

            expect(shared.isDestroyed).not.toBe(true);
            expect(Neo.get(shared.id)).toBe(shared);
            expect(shared.toJSON().listeners.push).toHaveLength(1);

            shared.simulatePush({id: '1', status: 'v2'});
            expect(countFor(storeA)).toBe(1);
            expect(countFor(storeB)).toBe(2);
            expect(storeB.get('1').status).toBe('v2');

            // Replacing storeB.pipeline must also detach its push listener without destroying shared
            storeB.pipeline = {module: TrackedPipeline};
            const replacement = storeB.pipeline;

            expect(shared.isDestroyed).not.toBe(true);
            expect(Neo.get(shared.id)).toBe(shared);
            expect(shared.toJSON().listeners.push).toBeUndefined();

            shared.simulatePush({id: '1', status: 'v3'});
            expect(countFor(storeB)).toBe(2);
            expect(storeB.get('1').status).toBe('v2');

            // Replacement pipeline is store-owned and destroyed on storeB.destroy()
            storeB.destroy();
            expect(replacement.isDestroyed).toBe(true);
            expect(shared.isDestroyed).not.toBe(true)
        });

        test('in-flight urlPipelinePromise does not mutate or create an orphan Pipeline after destroy()', async () => {
            const warnings     = [],
                  previousWarn = console.warn;

            console.warn = (...args) => warnings.push(args.join(' '));

            try {
                const store   = track(Neo.create(Store, {model: TeardownModel, url: 'in-flight-teardown.json'})),
                      pending = store.urlPipelinePromise;

                expect(pending).toBeInstanceOf(Promise);
                expect(store.pipeline).toBeNull();

                // Destroy immediately while dynamic Xhr import is still settling
                store.destroy();
                await pending;

                expect(warnings.some(msg => msg.includes("'pipeline' was set after destroy()"))).toBe(false);
                expect(Object.hasOwn(store, 'urlPipelinePromise')).toBe(false)
            } finally {
                console.warn = previousWarn
            }
        });

        test('load() awaiting urlPipelinePromise rejects with Neo.isDestroyed when Store is destroyed mid-flight', async () => {
            const store     = track(Neo.create(Store, {model: TeardownModel})),
                  readiness = deferred();

            store.urlPipelinePromise = readiness.promise;
            const loading  = store.load({url: 'never-read.json'}),
                  rejected = expect(loading).rejects.toBe(Neo.isDestroyed);

            let   fallbackResolved = false;
            const timer            = setTimeout(() => {
                fallbackResolved = true;
                readiness.resolve()
            }, 50);

            try {
                store.destroy();
                await rejected;
                expect(fallbackResolved).toBe(false)
            } finally {
                clearTimeout(timer);
                readiness.resolve();
                await readiness.promise
            }
        });

        test('url-created Pipeline and its XHR connection are destroyed on Store#destroy()', async () => {
            const store   = track(Neo.create(Store, {model: TeardownModel, url: 'settled-teardown.json'})),
                  pending = store.urlPipelinePromise;

            await pending;

            const {pipeline}   = store,
                  {connection} = pipeline;

            expect(pipeline).toBeInstanceOf(Pipeline);
            expect(connection).toBeTruthy();

            store.destroy();

            expect(pipeline.isDestroyed).toBe(true);
            expect(connection.isDestroyed).toBe(true);
            expect(Neo.get(pipeline.id)).toBeNull()
        });

        test('destroying a url-backed Store mid-load aborts the XHR, rejects load() with Neo.isDestroyed, and ignores late load events', async () => {
            const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest'),
                  nativeXhrs = [],
                  sent       = deferred();

            globalThis.XMLHttpRequest = class PendingXhr {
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

                deliver(event, fields) {
                    Object.assign(this, {readyState: 4, statusText: '', ...fields});
                    this.listeners[event]?.({currentTarget: this, target: this, type: event})
                }

                getAllResponseHeaders() {
                    return ''
                }

                open() {}
                setRequestHeader() {}

                send() {
                    sent.resolve(this)
                }
            };

            try {
                const store = track(Neo.create(Store, {model: TeardownModel, url: '/docs/mid-flight.json'}));

                await store.urlPipelinePromise;

                const loading  = store.load(),
                      rejected = expect(loading).rejects.toBe(Neo.isDestroyed);

                await sent.promise;
                expect(nativeXhrs).toHaveLength(1);

                store.destroy();
                await rejected;

                expect(nativeXhrs[0].aborted).toBe(true);
                expect(() => {
                    nativeXhrs[0].deliver('load', {status: 200, response: JSON.stringify([{id: '1', name: 'Late'}])})
                }).not.toThrow()
            } finally {
                descriptor ? Object.defineProperty(globalThis, 'XMLHttpRequest', descriptor) : delete globalThis.XMLHttpRequest
            }
        });

        test('destroying a Store with a borrowed Pipeline mid-load rejects with Neo.isDestroyed and unsubscribes data/progress immediately', async () => {
            const inFlight = deferred(),
                  borrowed = track(Neo.create(TrackedPipeline));

            borrowed.read = () => inFlight.promise;

            const store    = track(Neo.create(Store, {model: TeardownModel, pipeline: borrowed})),
                  progress = [];

            store.on('progress', data => progress.push(data));

            const loading  = store.load(),
                  rejected = expect(loading).rejects.toBe(Neo.isDestroyed);

            expect(borrowed.toJSON().listeners.data).toHaveLength(1);
            expect(borrowed.toJSON().listeners.progress).toHaveLength(1);

            store.destroy();
            await rejected;

            expect(borrowed.isDestroyed).not.toBe(true);
            expect(borrowed.toJSON().listeners.data).toBeUndefined();
            expect(borrowed.toJSON().listeners.progress).toBeUndefined();

            borrowed.fire('progress', {loaded: 10, total: 20});
            borrowed.fire('data', [{id: '1', name: 'Late'}]);
            expect(progress).toEqual([]);

            inFlight.resolve([{id: '1', name: 'Late'}]);
            await inFlight.promise
        });

        test('destroying a Store during synchronous pipeline.read() progress settles with Neo.isDestroyed, detaches listeners, and swallows late read rejections', async () => {
            const inFlight    = deferred(),
                  borrowed    = track(Neo.create(SyncProgressPipeline)),
                  store       = track(Neo.create(Store, {model: TeardownModel, pipeline: borrowed})),
                  progress    = [],
                  unhandled   = [],
                  onUnhandled = reason => unhandled.push(reason);

            let listenersAfterDestroy;

            borrowed.pendingRead = inFlight;

            store.on('progress', data => {
                progress.push({loaded: data.loaded, total: data.total});
                store.destroy();
                listenersAfterDestroy = borrowed.toJSON().listeners
            });

            process.on('unhandledRejection', onUnhandled);

            try {
                let settled = null;

                store.load().then(
                    resolved => {settled = {resolved}},
                    rejected => {settled = {rejected}}
                );

                // Must settle on the next turn without waiting for the deferred readPromise
                await new Promise(resolve => setTimeout(resolve, 0));

                expect(settled).toEqual({rejected: Neo.isDestroyed});
                expect(progress).toEqual([{loaded: 1, total: 2}]);
                expect(borrowed.isDestroyed).not.toBe(true);
                expect(listenersAfterDestroy.data).toBeUndefined();
                expect(listenersAfterDestroy.progress).toBeUndefined();
                expect(borrowed.toJSON().listeners.data).toBeUndefined();
                expect(borrowed.toJSON().listeners.progress).toBeUndefined();

                // Rejecting the deferred read later must produce neither a late transport error nor an unhandled rejection
                inFlight.reject(new Error('late transport failure'));
                await new Promise(resolve => setTimeout(resolve, 0));

                expect(unhandled).toEqual([]);

                borrowed.fire('progress', {loaded: 2, total: 2});
                borrowed.fire('data', [{id: '1', name: 'Late'}]);
                expect(progress).toHaveLength(1)
            } finally {
                process.off('unhandledRejection', onUnhandled)
            }
        });

        test('normal synchronous pipeline.read() progress notifications still fire when Store stays alive', async () => {
            const inFlight = deferred(),
                  borrowed = track(Neo.create(SyncProgressPipeline)),
                  store    = track(Neo.create(Store, {model: TeardownModel, pipeline: borrowed})),
                  progress = [];

            borrowed.pendingRead = inFlight;
            store.on('progress', data => progress.push({loaded: data.loaded, total: data.total}));

            const loading = store.load();

            expect(progress).toEqual([{loaded: 1, total: 2}]);
            expect(store.isLoading).toBe(true);
            expect(borrowed.toJSON().listeners.data).toHaveLength(1);
            expect(borrowed.toJSON().listeners.progress).toHaveLength(1);

            borrowed.fire('progress', {loaded: 2, total: 2});
            expect(progress).toEqual([{loaded: 1, total: 2}, {loaded: 2, total: 2}]);

            inFlight.resolve([{id: '1', name: 'Ready'}]);
            const items = await loading;

            expect(items).toHaveLength(1);
            expect(store.get('1').name).toBe('Ready');
            expect(store.isLoaded).toBe(true);
            expect(store.isLoading).toBe(false);
            expect(borrowed.toJSON().listeners.data).toBeUndefined();
            expect(borrowed.toJSON().listeners.progress).toBeUndefined()
        });
    });

    test.describe('2. Store#createAllItems() strips pipeline and url (no duplicate Pipeline)', () => {
        test('filtering a pipeline-backed Store creates no duplicate Pipeline or Data-worker counterpart', async () => {
            const previousWorker = Neo.currentWorker,
                  previousData   = Neo.worker.Data,
                  creates        = [];

            Neo.worker.Data   = {
                createInstance: async config => {
                    creates.push(config);
                    return {success: true, id: `remote-pipe-${creates.length}`}
                }
            };
            Neo.currentWorker = {
                ...previousWorker,
                sendMessage: () => {}
            };

            try {
                const store = track(Neo.create(Store, {
                    model: TeardownModel,
                    data : [
                        {id: '1', group: 'a', name: 'One'},
                        {id: '2', group: 'b', name: 'Two'}
                    ],
                    pipeline: {
                        module         : TrackedPipeline,
                        workerExecution: 'data'
                    }
                }));

                await store.pipeline.remoteConnectionPromise;
                expect(trackedPipelineCreations).toBe(1);
                expect(creates).toHaveLength(1);

                // Filtering triggers createAllItems()
                store.filters = [{property: 'group', value: 'a'}];

                expect(store.count).toBe(1);
                expect(store.allItems.count).toBe(2);
                expect(store.allItems.pipeline).toBeNull();
                expect(trackedPipelineCreations).toBe(1);
                expect(creates).toHaveLength(1);

                // Unfiltering still restores all rows
                store.clearFilters();
                expect(store.count).toBe(2);
                expect(store.items.map(r => r.id)).toEqual(['1', '2'])
            } finally {
                Neo.currentWorker = previousWorker;
                Neo.worker.Data   = previousData
            }
        });

        test('filtering a url-configured Store (instance config and subclass default) strips url and pipeline on allItems', async () => {
            const instanceStore = track(Neo.create(Store, {
                model: TeardownModel,
                url  : 'instance-teardown.json',
                data : [
                    {id: '1', group: 'a', name: 'One'},
                    {id: '2', group: 'b', name: 'Two'}
                ]
            }));

            await instanceStore.urlPipelinePromise;
            instanceStore.filters = [{property: 'group', value: 'a'}];

            expect(instanceStore.allItems.url).toBeNull();
            expect(instanceStore.allItems.pipeline).toBeNull();
            expect(instanceStore.allItems.urlPipelinePromise).toBeUndefined();

            const subclassStore = track(Neo.create(StaticUrlStore, {
                data: [
                    {id: '1', group: 'a', name: 'One'},
                    {id: '2', group: 'b', name: 'Two'}
                ]
            }));

            await subclassStore.urlPipelinePromise;
            subclassStore.filters = [{property: 'group', value: 'b'}];

            expect(subclassStore.allItems.url).toBeNull();
            expect(subclassStore.allItems.pipeline).toBeNull();
            expect(subclassStore.allItems.urlPipelinePromise).toBeUndefined();
            expect(subclassStore.count).toBe(1);
            expect(subclassStore.allItems.count).toBe(2)
        });

        test('filtering a plain local Store creates no wasted default Pipeline on allItems', () => {
            const store = track(Neo.create(Store, {
                model: TeardownModel,
                data : [
                    {id: '1', group: 'a', name: 'One'},
                    {id: '2', group: 'b', name: 'Two'}
                ]
            }));

            store.filters = [{property: 'group', value: 'a'}];

            expect(store.allItems.pipeline).toBeNull()
        });
    });

    test.describe('3. Store#createAllItems() + afterSetModel() preserves model.storeId', () => {
        for (const filterAtConstruction of [false, true]) {
            test(`filtering a Store with a shared Model instance preserves model.storeId (atConstruction=${filterAtConstruction})`, () => {
                const sharedModel = track(Neo.create(TeardownModel)),
                      store       = track(Neo.create(Store, {
                          autoInitRecords: false,
                          model          : sharedModel,
                          data           : [
                              {id: '1', group: 'a', name: 'One'},
                              {id: '2', group: 'b', name: 'Two'}
                          ],
                          ...(filterAtConstruction ? {filters: [{property: 'group', value: 'a'}]} : {})
                      }));

                if (!filterAtConstruction) {
                    expect(sharedModel.storeId).toBe(store.id);
                    store.filters = [{property: 'group', value: 'a'}]
                }

                expect(store.allItems).toBeTruthy();
                expect(store.allItems.model).toBe(sharedModel);
                expect(sharedModel.storeId).toBe(store.id);
                expect(sharedModel.storeId).not.toBe(`${store.id}-all`);

                // Record edits on both visible and hidden rows still fire recordChange once on parent store
                const changes = [];
                store.on('recordChange', data => changes.push(data.record.id));

                const visible = store.get('1'),
                      hidden  = store.allItems.get('2');

                visible.name = 'One Updated';
                hidden.name  = 'Two Updated';

                expect(changes).toEqual(['1', '2']);

                // Unfiltering keeps updated records intact
                store.clearFilters();
                expect(store.count).toBe(2);
                expect(store.get('1').name).toBe('One Updated');
                expect(store.get('2').name).toBe('Two Updated');

                // Destroying store leaves passed sharedModel alive
                store.destroy();
                expect(sharedModel.isDestroyed).not.toBe(true);
                expect(Neo.get(sharedModel.id)).toBe(sharedModel)
            })
        }

        test('config/class-created Model is shared with allItems without clobbering storeId and supports updateRows on lazy allItems records', () => {
            const store = track(Neo.create(Store, {
                autoInitRecords: false,
                model          : TeardownModel,
                data           : [
                    {id: '1', group: 'a', name: 'One'},
                    {id: '2', group: 'b', name: 'Two'}
                ],
                filters        : [{property: 'group', value: 'a'}]
            }));

            const createdModel = store.model;

            expect(store.allItems.model).toBe(createdModel);
            expect(createdModel.storeId).toBe(store.id);

            const hidden = store.allItems.get('2');
            const result = store.updateRows([{key: '2', values: {name: 'Batch Updated'}}]);

            expect(result.errors).toEqual([]);
            expect(result.missing).toEqual([]);
            expect(hidden.name).toBe('Batch Updated');

            // Replacing model on parent keeps allItems synced without clobbering new model's storeId
            const replacement = track(Neo.create(TeardownModel));
            store.model = replacement;

            expect(store.allItems.model).toBe(replacement);
            expect(replacement.storeId).toBe(store.id)
        });
    });

    test.describe('4. TreeStore#destroy() clears private structural maps', () => {
        test('destroying a TreeStore clears #allRecordsMap, #childrenMap, _keptNodes, pathNormalizer, and pipeline', async () => {
            const ts = track(Neo.create(TreeStore, {
                model: TeardownTreeModel,
                data : [
                    {id: 'r1', isLeaf: false, collapsed: false, name: 'Root 1'},
                    {id: 'c1', isLeaf: true,  parentId: 'r1',   name: 'Child 1'},
                    {id: 'r2', isLeaf: false, collapsed: true,  name: 'Root 2'},
                    {id: 'c2', isLeaf: true,  parentId: 'r2',   name: 'Child 2'}
                ]
            }));

            ts.materializePath('r1/deep/leaf');
            ts.filters = [{property: 'name', operator: 'like', value: 'Child'}];

            const {pathNormalizer, pipeline} = ts;

            expect(ts.getChildren('root').length).toBeGreaterThan(0);
            expect(ts.getChildren('r1').length).toBeGreaterThan(0);
            expect(ts.getChildren('r2').length).toBe(1);
            expect(ts.holdsRecords()).toBe(true);
            expect(pathNormalizer).toBeTruthy();

            ts.destroy();

            expect(ts.getChildren('root')).toEqual([]);
            expect(ts.getChildren('r1')).toEqual([]);
            expect(ts.getChildren('r2')).toEqual([]);
            expect(ts.getRawChildren('r1')).toEqual([]);
            expect(ts.holdsRecords()).toBe(false);
            expect(pathNormalizer.isDestroyed).toBe(true);
            expect(pipeline.isDestroyed).toBe(true);
            expect(Neo.get(ts.id)).toBeNull();
            expect(StoreManager.get(ts.id)).toBeNull()
        });
    });
});
