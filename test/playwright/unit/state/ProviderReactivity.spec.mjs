import {setup} from '../../setup.mjs';

const appName = 'StateProviderReactivityTest';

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
import Component      from '../../../../src/component/Base.mjs';
import Effect         from '../../../../src/core/Effect.mjs';
import EffectManager  from '../../../../src/core/EffectManager.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';

class ReactivityMockComponent extends Component {
    static config = {
        className  : 'Test.Unit.State.ProviderReactivity.MockComponent',
        appName,
        testConfig_: null,
        validated_ : 'ok'
    }

    beforeSetValidated(value, oldValue) {
        if (value === 'bad') {
            throw new Error('invalid validated value')
        }
        return value
    }
}
ReactivityMockComponent = Neo.setupClass(ReactivityMockComponent);

test.describe('Neo.state.Provider reactivity tracking leaks (#24747)', () => {
    test('proxy get inside pauseTracking() does not subscribe an active effect', () => {
        const provider = Neo.create(StateProvider, {
            data: {
                tracked  : 1,
                untracked: 10
            }
        });

        let runs = 0;

        const effect = new Effect(() => {
            runs++;
            const data = provider.getHierarchyData();
            data.tracked;

            EffectManager.pauseTracking();
            try {
                data.untracked
            } finally {
                EffectManager.resumeTracking()
            }
        });

        try {
            expect(runs).toBe(1);
            expect(effect.dependencies.size).toBe(1);

            provider.setData('untracked', 20);
            expect(runs).toBe(1);

            provider.setData('tracked', 2);
            expect(runs).toBe(2)
        } finally {
            effect.destroy();
            provider.destroy()
        }
    });

    test('writing an absent key through the proxy inside an active effect tracks neither #dataKeyVersion nor parent', () => {
        const parentProvider = Neo.create(StateProvider, {data: {parentOnly: 'p'}}),
              childProvider  = Neo.create(StateProvider, {
                  data  : {input: 1},
                  parent: parentProvider
              });

        let runs = 0;

        const effect = new Effect(() => {
            runs++;
            const data = childProvider.getHierarchyData();
            data.written = data.input * 10
        });

        try {
            expect(runs).toBe(1);
            expect(childProvider.getData('written')).toBe(10);
            expect(effect.dependencies.size, 'only input is tracked').toBe(1);

            // Adding unrelated keys on child or parent must not trigger a re-run
            childProvider.setData('unrelatedChild', 'x');
            parentProvider.setData('unrelatedParent', 'y');
            expect(runs).toBe(1);

            // External overwrite of the write-only key must not re-run the effect
            childProvider.setData('written', 999);
            expect(runs).toBe(1);

            // Updating the tracked read re-runs cleanly without accumulating write dependencies
            childProvider.setData('input', 2);
            expect(runs).toBe(2);
            expect(childProvider.getData('written')).toBe(20);
            expect(effect.dependencies.size).toBe(1)
        } finally {
            effect.destroy();
            childProvider.destroy();
            parentProvider.destroy()
        }
    });

    test('setData on existing scalar and nested bubbling paths does not subscribe an active effect', () => {
        const provider = Neo.create(StateProvider, {
            data: {
                existing: 0,
                nested  : {
                    leaf : 0,
                    other: 'initial'
                },
                trigger: 1
            }
        });

        let runs = 0;

        const effect = new Effect(() => {
            runs++;
            const value = provider.getData('trigger');
            provider.setData('existing', value * 2);
            provider.setData('nested.leaf', value * 3)
        });

        try {
            expect(runs).toBe(1);
            expect(provider.getData('existing')).toBe(2);
            expect(provider.getData('nested.leaf')).toBe(3);
            expect(effect.dependencies.size, 'only trigger is tracked').toBe(1);

            provider.setData('existing', 100);
            provider.setData('nested.other', 'changed');
            expect(runs, 'writes and bubbling parent reads must not subscribe the effect').toBe(1);

            provider.setData('trigger', 2);
            expect(runs).toBe(2);
            expect(provider.getData('existing')).toBe(4);
            expect(provider.getData('nested.leaf')).toBe(6);
            expect(effect.dependencies.size).toBe(1)
        } finally {
            effect.destroy();
            provider.destroy()
        }
    });

    test('nested record field updates via #syncRecordParentPath do not subscribe an active effect', () => {
        const model = Neo.create(Model, {
            fields: [
                {name: 'id', type: 'String'},
                {
                    name  : 'address',
                    fields: [
                        {name: 'city', type: 'String'},
                        {name: 'zip',  type: 'String'}
                    ]
                }
            ]
        });

        const record = RecordFactory.createRecord(model, {
            id     : '1',
            address: {city: 'Berlin', zip: '10115'}
        });

        const provider = Neo.create(StateProvider, {
            data: {
                currentUser: record,
                trigger    : 1
            }
        });

        let runs = 0;

        const effect = new Effect(() => {
            runs++;
            const seq = provider.getData('trigger');
            record.set({'address.city': `City-${seq}`})
        });

        try {
            expect(runs).toBe(1);
            expect(provider.getData('currentUser.address.city')).toBe('City-1');
            expect(effect.dependencies.has(provider.getDataConfig('trigger'))).toBe(true);
            expect(effect.dependencies.has(provider.getDataConfig('currentUser.address'))).toBe(false);
            expect(effect.dependencies.has(provider.getDataConfig('currentUser.address.city'))).toBe(false);
            expect(effect.dependencies.has(provider.getConfig('isDestroying'))).toBe(false);

            // Mutating another sibling nested field bubbles currentUser.address; effect must not depend on it
            record.set({'address.zip': '20095'});
            expect(provider.getData('currentUser.address.zip')).toBe('20095');
            expect(runs).toBe(1);

            provider.setData('trigger', 2);
            expect(runs).toBe(2);
            expect(provider.getData('currentUser.address.city')).toBe('City-2');
            expect(effect.dependencies.has(provider.getDataConfig('currentUser.address'))).toBe(false);
            expect(effect.dependencies.has(provider.getDataConfig('currentUser.address.city'))).toBe(false);
            expect(effect.dependencies.has(provider.getConfig('isDestroying'))).toBe(false)
        } finally {
            effect.destroy();
            provider.destroy();
            model.destroy()
        }
    });

    test('a formula does not subscribe to its own output key on 2nd and subsequent runs', () => {
        let formulaRuns = 0;

        const provider = Neo.create(StateProvider, {
            data    : {price: 10, quantity: 2},
            formulas: {
                total: data => {
                    formulaRuns++;
                    return data.price * data.quantity
                }
            }
        });

        try {
            expect(formulaRuns).toBe(1);
            expect(provider.getData('total')).toBe(20);

            // Run 2: 'total' already exists in #dataConfigs; writing it must not subscribe the formula to 'total'
            provider.setData('price', 15);
            expect(formulaRuns).toBe(2);
            expect(provider.getData('total')).toBe(30);

            // External write to 'total' must NOT re-trigger the formula
            provider.setData('total', 999);
            expect(formulaRuns).toBe(2);

            // Updating a real dependency recomputes normally
            provider.setData('quantity', 4);
            expect(formulaRuns).toBe(3);
            expect(provider.getData('total')).toBe(60)
        } finally {
            provider.destroy()
        }
    });

    test('a child formula whose key is omitted from child data projects updates to the closest ancestor owner without self-subscribing', () => {
        let formulaRuns = 0;

        const rootProvider = Neo.create(StateProvider, {
            data: {
                base   : 10,
                summary: 'initial'
            }
        });

        const midProvider = Neo.create(StateProvider, {
            data  : {offset: 5},
            parent: rootProvider
        });

        const childProvider = Neo.create(StateProvider, {
            data    : {multiplier: 2},
            formulas: {
                summary: data => {
                    formulaRuns++;
                    return `Total:${data.base * data.multiplier + data.offset}`
                }
            },
            parent: midProvider
        });

        try {
            expect(formulaRuns).toBe(1);
            expect(rootProvider.getData('summary')).toBe('Total:25');
            expect(childProvider.getData('summary')).toBe('Total:25');
            expect(childProvider.getDataConfig('summary'), 'no local child shadow is created').toBeNull();
            expect(midProvider.getDataConfig('summary'), 'no intermediate shadow is created').toBeNull();
            expect(childProvider.getOwnerOfDataProperty('summary').owner).toBe(rootProvider);

            // Ancestor, intermediate, and local dependency updates all project to the root owner
            rootProvider.setData('base', 15);
            expect(rootProvider.getData('summary')).toBe('Total:35');
            expect(formulaRuns).toBe(2);

            midProvider.setData('offset', 10);
            expect(rootProvider.getData('summary')).toBe('Total:40');
            expect(formulaRuns).toBe(3);

            childProvider.setData('multiplier', 3);
            expect(rootProvider.getData('summary')).toBe('Total:55');
            expect(formulaRuns).toBe(4);

            // External write to the ancestor output key must NOT re-trigger the child formula
            rootProvider.setData('summary', 'override');
            expect(formulaRuns).toBe(4);

            childProvider.setData('multiplier', 4);
            expect(rootProvider.getData('summary')).toBe('Total:70');
            expect(formulaRuns).toBe(5)
        } finally {
            childProvider.destroy();
            midProvider.destroy();
            rootProvider.destroy()
        }
    });

    test('a child formula whose key is declared in child data shadows locally without mutating the parent', () => {
        const parentProvider = Neo.create(StateProvider, {
            data: {
                base : 10,
                label: 'Parent Label'
            }
        });

        const childProvider = Neo.create(StateProvider, {
            data    : {label: null, multiplier: 2},
            formulas: {
                label: data => `Child:${data.base * data.multiplier}`
            },
            parent: parentProvider
        });

        try {
            expect(parentProvider.getData('label')).toBe('Parent Label');
            expect(childProvider.getData('label')).toBe('Child:20');
            expect(childProvider.getOwnerOfDataProperty('label').owner).toBe(childProvider);
            expect(parentProvider.getOwnerOfDataProperty('label').owner).toBe(parentProvider);

            parentProvider.setData('base', 15);
            expect(parentProvider.getData('label')).toBe('Parent Label');
            expect(childProvider.getData('label')).toBe('Child:30');

            childProvider.setData('multiplier', 3);
            expect(parentProvider.getData('label')).toBe('Parent Label');
            expect(childProvider.getData('label')).toBe('Child:45')
        } finally {
            childProvider.destroy();
            parentProvider.destroy()
        }
    });

    test('an object result belongs as a whole to the closest provider declaring the formula key', () => {
        const parentProvider = Neo.create(StateProvider, {
            data: {
                base     : 10,
                empty    : {count: 1},
                local    : {count: 1},
                projected: {count: 1}
            }
        });

        const childProvider = Neo.create(StateProvider, {
            data    : {empty: null, local: {label: ''}},
            formulas: {
                empty    : data => ({count: data.base}),
                local    : data => ({count: data.base * 2, label: 'child'}),
                projected: data => ({count: data.base * 3, label: 'child'})
            },
            parent: parentProvider
        });

        try {
            expect(childProvider.getDataConfig('empty').get()).toEqual({count: 10});
            expect(childProvider.getDataConfig('local').get()).toEqual({count: 20, label: 'child'});

            for (const key of ['empty', 'local']) {
                expect(parentProvider.getDataConfig(key).get(), 'the ancestor keeps its own object').toEqual({count: 1})
            }

            expect(childProvider.getDataConfig('projected'), 'no local child shadow is created').toBeNull();
            expect(parentProvider.getDataConfig('projected').get()).toEqual({count: 30, label: 'child'})
        } finally {
            childProvider.destroy();
            parentProvider.destroy()
        }
    });

    test('post-construction dynamic formulas run immediately, support chains, and clean up replaced formulas', () => {
        let oldFormulaRuns = 0;

        const provider = Neo.create(StateProvider, {
            data: {price: 10, quantity: 2}
        });

        try {
            expect(provider.isConstructed).toBe(true);

            provider.formulas = {
                total: data => {
                    oldFormulaRuns++;
                    return data.price * data.quantity
                },
                discounted: data => data.total * 0.9
            };

            expect(oldFormulaRuns).toBe(1);
            expect(provider.getData('total')).toBe(20);
            expect(provider.getData('discounted')).toBe(18);

            provider.setData('price', 20);
            expect(oldFormulaRuns).toBe(2);
            expect(provider.getData('total')).toBe(40);
            expect(provider.getData('discounted')).toBe(36);

            // Replacing formulas destroys the old effects and evaluates the new ones immediately
            provider.formulas = {
                triple: data => data.price * 3
            };

            expect(provider.getData('triple')).toBe(60);

            provider.setData('quantity', 5);
            expect(oldFormulaRuns, 'old formula effect was destroyed').toBe(2);

            provider.setData('price', 30);
            expect(provider.getData('triple')).toBe(90)
        } finally {
            provider.destroy()
        }
    });

    test('a diamond dependency from data through a formula into a binding runs the binding once per setData', () => {
        const component = Neo.create(ReactivityMockComponent, {
            stateProvider: {
                data    : {price: 10, quantity: 2},
                formulas: {
                    total: data => data.price * data.quantity
                }
            }
        });

        const provider = component.getStateProvider(),
              seen     = [];

        provider.createBinding(component.id, 'testConfig', data => {
            const formatted = `${data.price} -> ${data.total}`;
            seen.push(formatted);
            return formatted
        });

        try {
            expect(component.testConfig).toBe('10 -> 20');
            seen.length = 0;

            provider.setData('price', 20);
            expect(component.testConfig).toBe('20 -> 40');
            expect(seen).toEqual(['20 -> 40'])
        } finally {
            component.destroy()
        }
    });

    test('createBinding cleans up _skipTwoWayPush and tracking pause when a component setter throws', () => {
        const component = Neo.create(ReactivityMockComponent, {
            stateProvider: {
                data: {text: 'initial'}
            },
            bind: {
                validated: {key: 'text', twoWay: true}
            }
        });

        const provider = component.getStateProvider();

        try {
            expect(component.validated).toBe('initial');

            expect(() => provider.setData('text', 'bad')).toThrow('invalid validated value');
            expect(component._skipTwoWayPush).toBeUndefined();
            expect(EffectManager.isTrackingPaused).toBe(false);
            expect(EffectManager.isPaused()).toBe(false);

            // Two-way pushes from the component back to the provider must still work
            component.validated = 'from-component';
            expect(provider.getData('text')).toBe('from-component');

            // Provider updates back to the component must still work
            provider.setData('text', 'from-provider');
            expect(component.validated).toBe('from-provider')
        } finally {
            component.destroy()
        }
    });

    test('A flushed effect calling setData() reads the updated formula synchronously right after setData()', () => {
        const provider = Neo.create(StateProvider, {
            data    : {a: 1, trigger: 0},
            formulas: {
                double: data => data.a * 2
            }
        });

        const seen      = [],
              untracked = fn => {
                  EffectManager.pauseTracking();
                  try {
                      return fn()
                  } finally {
                      EffectManager.resumeTracking()
                  }
              };

        const effect = new Effect(() => {
            const t = provider.getHierarchyData().trigger;

            if (t > 0) {
                provider.setData('a', t * 5);
                seen.push(untracked(() => provider.getData('double')))
            }
        });

        try {
            provider.setData('trigger', 1);
            expect(seen).toEqual([10])
        } finally {
            effect.destroy();
            provider.destroy()
        }
    });

    test('Formula write pauses tracking so reactive reads inside onDataPropertyChange do not subscribe the formula', () => {
        let formulaRuns = 0;

        class ObservingProvider extends StateProvider {
            static config = {
                className: 'Test.Unit.State.ProviderReactivity.ObservingProvider'
            }

            onDataPropertyChange(key) {
                if (key === 'total') {
                    this.getData('unrelated')
                }
            }
        }
        ObservingProvider = Neo.setupClass(ObservingProvider);

        const provider = Neo.create(ObservingProvider, {
            data    : {price: 10, unrelated: 'a'},
            formulas: {
                total: data => {
                    formulaRuns++;
                    return data.price * 2
                }
            }
        });

        try {
            expect(formulaRuns).toBe(1);
            expect(provider.getData('total')).toBe(20);

            provider.setData('unrelated', 'b');
            expect(formulaRuns, 'formula must not subscribe to reads inside onDataPropertyChange').toBe(1);

            provider.setData('price', 15);
            expect(formulaRuns).toBe(2);
            expect(provider.getData('total')).toBe(30)
        } finally {
            provider.destroy()
        }
    });
});
