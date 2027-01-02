/**
 * @file test/playwright/unit/state/ProviderRecordTrackedRead.spec.mjs
 * @summary Verifies lazy `RecordFactory.readField()` tracking in `Neo.state.Provider`:
 * zero eager per-field `Config` mirror, coexistence control in both registration orders,
 * nested record paths, replacement/null/object transitions, `useMemo` integration,
 * stand-in lifecycle, and zero leaked tracked points or observers after sweep.
 *
 * @see Neo.state.Provider
 * @see Neo.data.RecordFactory#readField
 */
import {setup} from '../../setup.mjs';

const appName = 'StateProviderRecordTrackedReadTest';

setup({
    appConfig: {
        name: appName
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Component          from '../../../../src/component/Base.mjs';
import Container          from '../../../../src/container/Base.mjs';
import Effect             from '../../../../src/core/Effect.mjs';
import EffectManager      from '../../../../src/core/EffectManager.mjs';
import FunctionalBase     from '../../../../src/functional/component/Base.mjs';
import useMemo            from '../../../../src/functional/useMemo.mjs';
import Model              from '../../../../src/data/Model.mjs';
import RecordFactory      from '../../../../src/data/RecordFactory.mjs';
import StateProvider      from '../../../../src/state/Provider.mjs';
import Store              from '../../../../src/data/Store.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

class TrackedReadMockComponent extends Component {
    static config = {
        className: 'Test.Unit.State.ProviderRecordTrackedRead.MockComponent',
        appName,
        city_    : null,
        selected_: null
    }
}
TrackedReadMockComponent = Neo.setupClass(TrackedReadMockComponent);

test.describe('Neo.state.Provider lazy RecordFactory.readField() tracking', () => {
    let owned, cleanups;

    test.beforeEach(() => {
        owned    = [];
        cleanups = []
    });

    test.afterEach(async () => {
        cleanups.reverse().forEach(fn => fn());
        owned.reverse().forEach(instance => instance && !instance.isDestroyed && instance.destroy());
        await Promise.resolve();
        expect(EffectManager.pauseCounter).toBe(0);
        expect(EffectManager.isFlushing()).toBe(false);
        expect(EffectManager.afterFlushHooks.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0)
    });

    const track = instance => {
        owned.push(instance);
        return instance
    };

    const createDealStore = (rows=[
        {id: 1, a: 'alpha', b: 'beta', price: 2, status: 'open', unread: 'quiet', address: {city: 'Berlin', zip: '10115'}, meta: {tag: 'v1'}},
        {id: 2, a: 'gamma', b: 'beta', price: 10, status: 'open', unread: 'still', address: {city: 'Hamburg', zip: '20095'}, meta: {tag: 'v2'}}
    ]) => track(Neo.create(Store, {
        model: {
            module: Model,
            fields: [
                {name: 'id',       type: 'Integer'},
                {name: 'a',        type: 'String'},
                {name: 'b',        type: 'String'},
                {name: 'price',    type: 'Integer'},
                {name: 'status',   type: 'String'},
                {name: 'unread',   type: 'String'},
                {name: 'meta',     type: 'Object'},
                {name: 'computed', calculate: data => `${data.a}:${data.price}`},
                {
                    name  : 'address',
                    fields: [
                        {name: 'city', type: 'String'},
                        {name: 'zip',  type: 'String'}
                    ]
                }
            ]
        },
        data: rows
    }));

    test('allocates 0 eager per-field Configs and 0 RecordFactory observers until a binding reads a field', async () => {
        const store       = createDealStore(),
              deal        = store.get(1),
              statsBefore = RecordFactory.getTrackedFieldStats(),
              provider    = track(Neo.create(StateProvider, {
                  data: {selected: deal}
              }));

        // 1. Setting a multi-field Record creates only the record slot Config itself: 0 per-field Configs, 0 observers
        expect(provider.getDataConfig('selected')).not.toBeNull();
        expect(provider.getDataConfig('selected.id')).toBeNull();
        expect(provider.getDataConfig('selected.a')).toBeNull();
        expect(provider.getDataConfig('selected.b')).toBeNull();
        expect(provider.getDataConfig('selected.price')).toBeNull();
        expect(provider.getDataConfig('selected.unread')).toBeNull();
        expect(provider.getDataConfig('selected.computed')).toBeNull();
        expect(provider.getDataConfig('selected.address')).toBeNull();
        expect(provider.getDataConfig('selected.address.city')).toBeNull();
        expect(RecordFactory.getTrackedFieldStats()).toEqual(statsBefore);

        // 2. Untracked reads outside an Effect or inside pauseTracking() allocate 0 points and 0 observers
        expect(provider.getData('selected')).toBe(deal);
        expect(provider.getData('selected.a')).toBe('alpha');
        expect(provider.getData('selected.unread')).toBe('quiet');
        expect(provider.getData('selected.address.city')).toBe('Berlin');
        expect(provider.getHierarchyData().selected).toBe(deal);
        expect(provider.getHierarchyData()['selected.a']).toBe('alpha');
        expect(RecordFactory.getTrackedFieldStats()).toEqual(statsBefore);

        // 3. Reading one field through a binding subscribes ONLY that field (still 0 per-field Configs in #dataConfigs)
        let runsA = 0;

        const component = track(Neo.create(TrackedReadMockComponent, {
            stateProvider: {module: StateProvider, parent: provider}
        }));

        component.getStateProvider().createBinding(component.id, 'text', data => {
            runsA++;
            return data['selected.a']
        });

        expect(component.text).toBe('alpha');
        expect(runsA).toBe(1);
        expect(provider.getDataConfig('selected.a')).toBeNull();
        expect(provider.getDataConfig('selected.unread')).toBeNull();

        const afterOne = RecordFactory.getTrackedFieldStats();

        expect(afterOne.liveObservers).toBe(1);
        expect(afterOne.livePoints).toBe(1);
        expect(afterOne.createdObservers - statsBefore.createdObservers).toBe(1);
        expect(afterOne.createdPoints - statsBefore.createdPoints).toBe(1);

        // 4. Writing unread fields triggers 0 runs
        deal.set({b: 'changed', unread: 'noisy', price: 99});
        expect(runsA).toBe(1);
        expect(component.text).toBe('alpha');

        // 5. Writing the read field wakes the binding once
        deal.set({a: 'alpha-2'});
        expect(runsA).toBe(2);
        expect(component.text).toBe('alpha-2');

        // 6. A second reader on the same field shares the single point and observer
        const secondSeen   = [],
              secondEffect = track(new Effect(() => secondSeen.push(provider.getHierarchyData()['selected.a'])));

        const afterTwo = RecordFactory.getTrackedFieldStats();

        expect(secondSeen).toEqual(['alpha-2']);
        expect(afterTwo.liveObservers).toBe(1);
        expect(afterTwo.livePoints).toBe(1);
        expect(afterTwo.createdObservers - afterOne.createdObservers).toBe(0);
        expect(afterTwo.createdPoints - afterOne.createdPoints).toBe(0);

        secondEffect.destroy();
        component.destroy();
        await Promise.resolve();

        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0)
    });

    test('coexistence control: direct readField + Provider binding settle in 1 run [3, 3] in BOTH registration orders', async () => {
        for (const order of ['direct-first', 'provider-first']) {
            const store    = createDealStore([{id: 1, a: 'a', b: 'b', price: 2, status: 'open', unread: 'u', address: {city: 'Berlin', zip: '10115'}, meta: {tag: 'v1'}}]),
                  deal     = store.get(1),
                  provider = track(Neo.create(StateProvider, {data: {selected: deal}})),
                  seen     = [];

            const combinedEffect = track(new Effect(() => {
                if (order === 'direct-first') {
                    const direct   = RecordFactory.readField(deal, 'price'),
                          viaState = provider.getHierarchyData()['selected.price'];

                    seen.push([direct, viaState])
                } else {
                    const viaState = provider.getHierarchyData()['selected.price'],
                          direct   = RecordFactory.readField(deal, 'price');

                    seen.push([viaState, direct])
                }
            }));

            expect(seen, `${order}: initial run`).toEqual([[2, 2]]);
            expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
            expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(1);

            // Single record.set() write (2 -> 3) must produce exactly ONE settled run [3, 3]
            seen.length = 0;
            deal.set({price: 3});
            expect(seen, `${order}: single record.set produces 1 settled run`).toEqual([[3, 3]]);

            // Direct setter, store.updateRows, and provider.setData must each settle in 1 run
            seen.length = 0;
            deal.price = 4;
            expect(seen, `${order}: direct setter`).toEqual([[4, 4]]);

            seen.length = 0;
            store.updateRows([{key: 1, values: {price: 5}}]);
            expect(seen, `${order}: updateRows`).toEqual([[5, 5]]);

            seen.length = 0;
            provider.setData('selected.price', 6);
            expect(seen, `${order}: provider.setData`).toEqual([[6, 6]]);

            // With an independent sibling binding sharing the same provider slot, still exactly 1 run
            const siblingSeen   = [],
                  siblingEffect = track(new Effect(() => siblingSeen.push(provider.getData('selected.price'))));

            seen.length        = 0;
            siblingSeen.length = 0;

            deal.set({price: 7});
            expect(seen, `${order}: shared slot still settles in 1 run`).toEqual([[7, 7]]);
            expect(siblingSeen, `${order}: sibling binding settles in 1 run`).toEqual([7]);

            siblingEffect.destroy();
            combinedEffect.destroy();
            provider.destroy();
            store.destroy();
            await Promise.resolve();

            expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
            expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0)
        }
    });

    test('nested record fields, record replacement, null/plain-object transitions, and provider destroy leave 0 leaks', async () => {
        const store    = createDealStore(),
              recordA  = store.get(1),
              recordB  = store.get(2),
              provider = track(Neo.create(StateProvider, {
                  data: {selected: recordA}
              }));

        const cityHistory = [],
              sameHistory = [],
              metaHistory = [];

        const cityEffect = track(new Effect(() => {
            cityHistory.push(provider.getHierarchyData()['selected.address.city'])
        }));

        const sameEffect = track(new Effect(() => {
            sameHistory.push(provider.getHierarchyData()['selected.b'])
        }));

        const metaEffect = track(new Effect(() => {
            metaHistory.push(provider.getHierarchyData()['selected.meta.tag'])
        }));

        expect(cityHistory).toEqual(['Berlin']);
        expect(sameHistory).toEqual(['beta']);
        expect(metaHistory).toEqual(['v1']);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(3);

        // Sibling nested field (`address.zip`) is unread and must not wake `cityEffect`
        recordA.set({'address.zip': '10117'});
        expect(cityHistory).toEqual(['Berlin']);

        // Updating `address.city` and `meta` wakes only their readers
        recordA.set({'address.city': 'Munich'});
        recordA.set({meta: {tag: 'v1b'}});
        expect(cityHistory).toEqual(['Berlin', 'Munich']);
        expect(metaHistory).toEqual(['v1', 'v1b']);
        expect(sameHistory).toEqual(['beta']);

        // Replace recordA -> recordB: sweeps recordA synchronously on setData batch exit
        // `b` has equal value ('beta') on both records so sameEffect stays asleep yet rebinds to recordB
        provider.setData('selected', recordB);

        expect(cityHistory).toEqual(['Berlin', 'Munich', 'Hamburg']);
        expect(sameHistory).toEqual(['beta']);
        expect(metaHistory).toEqual(['v1', 'v1b', 'v2']);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(3);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0);

        // Old recordA mutations must wake nothing; recordB drives sameEffect now
        recordA.set({'address.city': 'GhostCity', b: 'ghost'});
        expect(cityHistory).toEqual(['Berlin', 'Munich', 'Hamburg']);
        expect(sameHistory).toEqual(['beta']);

        recordB.set({b: 'beta-2'});
        expect(sameHistory).toEqual(['beta', 'beta-2']);

        // Replace recordB -> null: sweeps synchronously to 0 observers and 0 points
        provider.setData('selected', null);

        expect(cityHistory).toEqual(['Berlin', 'Munich', 'Hamburg', undefined]);
        expect(sameHistory).toEqual(['beta', 'beta-2', undefined]);
        expect(metaHistory).toEqual(['v1', 'v1b', 'v2', undefined]);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0);

        // Repopulate with recordA, then reset via `{}` and populate as plain object -> detaches recordA and tracks plain configs
        provider.setData('selected', recordA);
        expect(cityHistory.at(-1)).toBe('GhostCity');
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);

        provider.setData('selected', {});
        expect(cityHistory.at(-1)).toBeUndefined();
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);

        provider.setData('selected', {address: {city: 'PlainCity'}, b: 'plain-b', meta: {tag: 'plain-tag'}});
        expect(cityHistory.at(-1)).toBe('PlainCity');
        expect(sameHistory.at(-1)).toBe('plain-b');
        expect(metaHistory.at(-1)).toBe('plain-tag');
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);

        provider.setData('selected.address.city', 'PlainCity-2');
        expect(cityHistory.at(-1)).toBe('PlainCity-2');

        // Replacing recordA directly with a plain object via `provider.data = ...` (processDataObject) detaches recordA too
        provider.setData('selected', recordA);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);

        provider.data = {selected: {address: {city: 'DirectPlain'}, b: 'direct-b', meta: {tag: 'direct-tag'}}};
        expect(cityHistory.at(-1)).toBe('DirectPlain');
        expect(sameHistory.at(-1)).toBe('direct-b');
        expect(metaHistory.at(-1)).toBe('direct-tag');
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);

        // Re-bind to recordB and destroy provider BEFORE external Effects are destroyed -> 0 leaked observers/points
        provider.setData('selected', recordB);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(3);

        provider.destroy();
        await Promise.resolve();

        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0);

        const cityLen = cityHistory.length;
        recordB.set({'address.city': 'AfterProviderDestroy'});
        expect(cityHistory).toHaveLength(cityLen);

        cityEffect.destroy();
        sameEffect.destroy();
        metaEffect.destroy()
    });

    test('data.selected returns the raw Record instance and works with explicit RecordFactory.readField and cross-model swaps', async () => {
        const modelA  = track(Neo.create(Model, {fields: [{name: 'id'}, {name: 'a'}]})),
              modelB  = track(Neo.create(Model, {fields: [{name: 'id'}, {name: 'a'}, {name: 'extra'}]})),
              recA    = RecordFactory.createRecord(modelA, {id: 1, a: 'one'}),
              recB    = RecordFactory.createRecord(modelB, {id: 2, a: 'two', extra: 'bonus'}),
              seenRec = [],
              seenExt = [];

        const comp = track(Neo.create(TrackedReadMockComponent, {
            stateProvider: {module: StateProvider, data: {selected: recA}},
            bind         : {
                selected: data => data.selected,
                text    : data => RecordFactory.readField(data.selected, 'a')
            }
        }));

        const provider = comp.getStateProvider();

        const extraEffect = track(new Effect(() => {
            seenExt.push(provider.getHierarchyData()['selected.extra'])
        }));

        seenRec.push(comp.selected);
        expect(comp.selected).toBe(recA);
        expect(Neo.isRecord(comp.selected)).toBe(true);
        expect(comp.text).toBe('one');
        expect(seenExt).toEqual([undefined]);

        recA.a = 'one-updated';
        expect(comp.text).toBe('one-updated');

        // Cross-model swap introduces `extra`, waking `extraEffect` and tracking `recB.extra`
        provider.setData('selected', recB);
        expect(comp.selected).toBe(recB);
        expect(comp.text).toBe('two');
        expect(seenExt).toEqual([undefined, 'bonus']);

        recB.extra = 'bonus-2';
        expect(seenExt).toEqual([undefined, 'bonus', 'bonus-2']);

        // Unrelated new keys on provider must not spuriously wake record-field readers
        let aRuns = 0;

        const aEffect = track(new Effect(() => {
            aRuns++;
            provider.getHierarchyData()['selected.a']
        }));

        expect(aRuns).toBe(1);
        provider.setData('unrelated', 42);
        expect(aRuns, 'adding unrelated key does not wake record-field reader').toBe(1);

        aEffect.destroy();
        extraEffect.destroy();
        comp.destroy();
        await Promise.resolve();

        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0)
    });

    test('works inside functional component useMemo and detached stand-in providers with zero leaks on teardown', async () => {
        const realApplyDeltas = Neo.applyDeltas;

        Neo.applyDeltas = async () => {};
        cleanups.push(() => {
            Neo.applyDeltas = realApplyDeltas
        });

        const store = createDealStore(),
              dealA = store.get(1),
              dealB = store.get(2);

        let computeCount = 0,
            renderCount  = 0;

        class ProviderMemoCard extends FunctionalBase {
            static config = {
                className: 'Test.Unit.State.ProviderRecordTrackedRead.ProviderMemoCard',
                appName
            }

            createVdom(config) {
                renderCount++;

                const provider = this.getStateProvider(),
                      status   = provider.getData('selected.status'),
                      label    = useMemo(() => {
                          computeCount++;
                          return `$${provider.getData('selected.price')}`
                      });

                return {
                    tag: 'div',
                    id : config.id,
                    cn : [
                        {tag: 'span', id: `${config.id}-price`,  text: label},
                        {tag: 'span', id: `${config.id}-status`, text: status}
                    ]
                }
            }
        }

        const CardClass = Neo.setupClass(ProviderMemoCard),
              card      = track(Neo.create(CardClass, {
                  id           : 'provider-tracked-read-usememo-card',
                  stateProvider: {module: StateProvider, data: {selected: dealA}}
              }));

        await card.initVnode();
        card.mounted = true;

        expect(renderCount).toBe(1);
        expect(computeCount).toBe(1);
        expect(card.vnode.childNodes[0].textContent).toBe('$2');
        expect(card.vnode.childNodes[1].textContent).toBe('open');
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(2);

        // Changing status re-renders createVdom while useMemo keeps cached price label
        dealA.status = 'filled';
        await card.timeout(20);
        expect(renderCount).toBe(2);
        expect(computeCount).toBe(1);
        expect(card.vnode.childNodes[0].textContent).toBe('$2');
        expect(card.vnode.childNodes[1].textContent).toBe('filled');

        // Changing price recomputes useMemo
        dealA.price = 15;
        await card.timeout(20);
        expect(renderCount).toBe(3);
        expect(computeCount).toBe(2);
        expect(card.vnode.childNodes[0].textContent).toBe('$15');

        // Replacing selected record updates useMemo and sweeps old record
        card.getStateProvider().setData('selected', dealB);
        await card.timeout(20);
        expect(card.vnode.childNodes[0].textContent).toBe('$10');
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(2);

        card.destroy();
        await Promise.resolve();
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);

        // Stand-in provider preserves record reads/writes across page detach and sweeps on re-attach
        const page1     = track(Neo.create(Container, {appName, stateProvider: {module: StateProvider, data: {selected: dealA}}})),
              workspace = page1.add({
                  module       : Container,
                  stateProvider: {module: StateProvider},
                  items        : [{module: TrackedReadMockComponent, bind: {text: 'selected.a'}}]
              }),
              child     = workspace.items[0];

        expect(child.text).toBe('alpha');

        page1.remove(workspace, false, true);
        page1.destroy();

        dealA.a = 'alpha-detached';
        expect(child.text).toBe('alpha-detached');

        const page2 = track(Neo.create(Container, {appName, stateProvider: {module: StateProvider, data: {selected: dealB}}}));
        page2.add(workspace);

        expect(child.text).toBe('gamma');
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(1);

        page2.destroy();
        await Promise.resolve();
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0)
    })
});
