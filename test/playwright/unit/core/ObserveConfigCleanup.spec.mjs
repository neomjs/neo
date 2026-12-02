import {setup} from '../../setup.mjs';

const appName = 'ObserveConfigCleanupTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Base           from '../../../../src/core/Base.mjs';
import Component      from '../../../../src/component/Base.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';

class Publisher extends Base {
    static config = {
        className: 'Test.Unit.Core.ObserveConfigCleanup.Publisher',
        value_   : 'initial'
    }
}
Publisher = Neo.setupClass(Publisher);

class Observer extends Base {
    static config = {
        className: 'Test.Unit.Core.ObserveConfigCleanup.Observer'
    }
}
Observer = Neo.setupClass(Observer);

class BoundComponent extends Component {
    static config = {
        className: 'Test.Unit.Core.ObserveConfigCleanup.BoundComponent',
        appName,
        label_   : ''
    }
}
BoundComponent = Neo.setupClass(BoundComponent);

/**
 * Wraps a publisher Config controller's `subscribe()` to count how many times each underlying
 * raw disposer is invoked.
 * @param {Neo.core.Base} publisher
 * @param {String} configName
 * @returns {{rawDisposeCalls: Number, subscribeCalls: Number}}
 */
function instrumentConfigSubscribe(publisher, configName) {
    const config   = publisher.getConfig(configName),
          original = config.subscribe.bind(config),
          stats    = {rawDisposeCalls: 0, subscribeCalls: 0};

    config.subscribe = options => {
        stats.subscribeCalls++;
        const rawDispose = original(options);

        return () => {
            stats.rawDisposeCalls++;
            return rawDispose()
        }
    };

    return stats
}

test.describe('Neo.core.Base#observeConfig cleanup retention (#23051)', () => {
    test('early cleanup() removes itself immediately, is idempotent, and does not re-run on observer destroy', () => {
        const publisher = Neo.create(Publisher),
              observer  = Neo.create(Observer),
              stats     = instrumentConfigSubscribe(publisher, 'value'),
              observed  = [];

        const cleanups = [];

        for (let i = 0; i < 10; i++) {
            cleanups.push(observer.observeConfig(publisher, 'value', value => observed.push(value)))
        }

        expect(stats.subscribeCalls).toBe(10);

        publisher.value = 'first';
        expect(observed).toHaveLength(10);

        // Dispose every subscription early, then call each cleanup a second time
        cleanups.forEach(cleanup => {
            cleanup();
            cleanup()
        });

        // Idempotent: each raw disposer ran exactly once despite two calls
        expect(stats.rawDisposeCalls).toBe(10);

        publisher.value = 'after-cleanup';
        expect(observed).toHaveLength(10);

        // Destroying the observer must not re-invoke already-disposed cleanups
        observer.destroy();
        expect(stats.rawDisposeCalls).toBe(10);

        publisher.destroy()
    });

    test('observer destroy() disposes active subscriptions once and clears retained entries', () => {
        const publisher = Neo.create(Publisher),
              observer  = Neo.create(Observer),
              stats     = instrumentConfigSubscribe(publisher, 'value'),
              observed  = [];

        observer.observeConfig(publisher, 'value', value => observed.push(value));

        publisher.value = 'before-destroy';
        expect(observed).toEqual(['before-destroy']);

        observer.destroy();
        expect(stats.rawDisposeCalls).toBe(1);

        publisher.value = 'after-destroy';
        expect(observed).toEqual(['before-destroy']);

        publisher.destroy()
    })
});

test.describe('Neo.state.Provider#createBinding isDestroying cleanup (#23051)', () => {
    test('destroying bound components immediately releases their isDestroying subscriptions from the provider', () => {
        const host     = Neo.create(BoundComponent, {stateProvider: {data: {title: 'alpha'}}}),
              provider = host.getStateProvider();

        const perComponentStats = [];

        for (let i = 0; i < 5; i++) {
            const child = Neo.create(BoundComponent),
                  stats = instrumentConfigSubscribe(child, 'isDestroying');

            perComponentStats.push(stats);
            provider.createBinding(child.id, 'label', data => data.title);

            expect(child.label).toBe('alpha');
            expect(stats.subscribeCalls).toBe(1);
            expect(stats.rawDisposeCalls).toBe(0);

            child.destroy();

            // Destroying the child must immediately release the provider's isDestroying subscription
            expect(stats.rawDisposeCalls).toBe(1)
        }

        // Destroying the long-lived provider later must NOT find any stale child cleanups left over
        host.destroy();

        perComponentStats.forEach(stats => {
            expect(stats.rawDisposeCalls).toBe(1)
        })
    });

    test('re-binding the same mapKey releases the prior isDestroying subscription immediately', () => {
        const host     = Neo.create(BoundComponent, {stateProvider: {data: {a: 'one', b: 'two'}}}),
              provider = host.getStateProvider(),
              child    = Neo.create(BoundComponent),
              stats    = instrumentConfigSubscribe(child, 'isDestroying');

        provider.createBinding(child.id, 'label', data => data.a);
        expect(child.label).toBe('one');
        expect(stats.subscribeCalls).toBe(1);
        expect(stats.rawDisposeCalls).toBe(0);

        // Re-bind the same componentId + configKey
        provider.createBinding(child.id, 'label', data => data.b);
        expect(child.label).toBe('two');
        expect(stats.subscribeCalls).toBe(2);
        expect(stats.rawDisposeCalls).toBe(1);

        child.destroy();
        expect(stats.rawDisposeCalls).toBe(2);

        host.destroy();
        expect(stats.rawDisposeCalls).toBe(2)
    });

    test('destroying the provider while a bound component stays alive releases the isDestroying subscription', () => {
        const host     = Neo.create(BoundComponent, {stateProvider: {data: {title: 'alive'}}}),
              provider = host.getStateProvider(),
              child    = Neo.create(BoundComponent),
              stats    = instrumentConfigSubscribe(child, 'isDestroying');

        provider.createBinding(child.id, 'label', data => data.title);
        expect(stats.subscribeCalls).toBe(1);
        expect(stats.rawDisposeCalls).toBe(0);

        host.destroy();
        expect(stats.rawDisposeCalls).toBe(1);

        // Destroying the still-alive child afterwards is clean and invokes nothing stale
        child.destroy();
        expect(stats.rawDisposeCalls).toBe(1)
    })
});
