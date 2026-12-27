import {setup} from '../../setup.mjs';

const appName = 'StateExpressionTest';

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
import Expression     from '../../../../src/state/Expression.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import Store          from '../../../../src/data/Store.mjs';

class ExpressionMockComponent extends Component {
    static config = {
        className: 'Test.Unit.State.Expression.MockComponent',
        appName,
        badge_   : null,
        color_   : null,
        count_   : null,
        name_    : null,
        percent_ : null,
        store_   : null,
        valid_   : null
    }
}
ExpressionMockComponent = Neo.setupClass(ExpressionMockComponent);

class ExpressionUserModel extends Model {
    static config = {
        className: 'Test.Unit.State.Expression.UserModel',
        fields   : [{
            name: 'firstName',
            type: 'String'
        }, {
            name: 'lastName',
            type: 'String'
        }]
    }
}
ExpressionUserModel = Neo.setupClass(ExpressionUserModel);

class ExpressionDealModel extends Model {
    static config = {
        className: 'Test.Unit.State.Expression.DealModel',
        fields   : [{
            name: 'id',
            type: 'Integer'
        }, {
            name: 'title',
            type: 'String'
        }]
    }
}
ExpressionDealModel = Neo.setupClass(ExpressionDealModel);

test.describe('Neo.state.Expression & Provider declarative bindings (#25291)', () => {
    test.afterEach(() => {
        Expression.clearCache()
    });

    test('core expressions & templates follow every change they read and run for nothing else', () => {
        const component = Neo.create(ExpressionMockComponent, {
            stateProvider: {
                data: {
                    done     : 25,
                    loading  : false,
                    open     : 3,
                    ready    : false,
                    state    : 'open',
                    total    : 100,
                    unrelated: 'initial',
                    user     : {name: null}
                }
            },
            bind: {
                badge  : 'open > 0 && !loading',
                color  : "state === 'won' ? 'green' : 'grey'",
                hidden : '!ready',
                name   : 'user.name ?? "Guest"',
                percent: 'done / total * 100',
                text   : '{open} open deals'
            }
        });

        try {
            const provider = component.getStateProvider();

            expect(component.hidden).toBe(true);
            expect(component.text).toBe('3 open deals');
            expect(component.badge).toBe(true);
            expect(component.percent).toBe(25);
            expect(component.color).toBe('grey');
            expect(component.name).toBe('Guest');

            // Spy on evaluateCompiled to prove unrelated writes trigger zero re-evaluations
            let   evalCount = 0;
            const origEval  = Expression.evaluateCompiled.bind(Expression);

            Expression.evaluateCompiled = (compiled, options) => {
                evalCount++;
                return origEval(compiled, options)
            };

            try {
                provider.setData('unrelated', 'changed');
                expect(evalCount).toBe(0);

                provider.setData('ready', true);
                expect(component.hidden).toBe(false);
                expect(evalCount).toBe(1);

                provider.setData('open', 5);
                expect(component.text).toBe('5 open deals');
                expect(component.badge).toBe(true);
                expect(evalCount).toBe(3);

                provider.setData('loading', true);
                expect(component.badge).toBe(false);
                expect(evalCount).toBe(4);

                provider.setData('done', 50);
                expect(component.percent).toBe(50);
                expect(evalCount).toBe(5);

                provider.setData('state', 'won');
                expect(component.color).toBe('green');
                expect(evalCount).toBe(6);

                provider.setData('user.name', 'Ada');
                expect(component.name).toBe('Ada');
                expect(evalCount).toBe(7);

                // Unrelated write still triggers zero expression runs
                provider.setData('unrelated', 'again');
                expect(evalCount).toBe(7)
            } finally {
                Expression.evaluateCompiled = origEval
            }
        } finally {
            component.destroy()
        }
    });

    test('stores.deals.count === 0 follows add/remove and bare stores.deals still binds the store', () => {
        const component = Neo.create(ExpressionMockComponent, {
            stateProvider: {
                data  : {unrelated: 0},
                stores: {
                    deals: {
                        module: Store,
                        model : ExpressionDealModel,
                        data  : []
                    }
                }
            },
            bind: {
                hidden: 'stores.deals.count === 0',
                store : 'stores.deals'
            }
        });

        try {
            const provider = component.getStateProvider(),
                  deals    = provider.getStore('deals');

            expect(provider.isStoreValue('stores.deals')).toBe(true);
            expect(provider.isStoreValue('stores.deals.count === 0')).toBe(false);
            expect(provider.isStoreValue('stores.deals.count')).toBe(false);

            expect(component.store).toBe(deals);
            expect(component.hidden).toBe(true);

            let   evalCount = 0;
            const origEval  = Expression.evaluateCompiled.bind(Expression);

            Expression.evaluateCompiled = (compiled, options) => {
                evalCount++;
                return origEval(compiled, options)
            };

            try {
                // Unrelated data write must not re-run the store expression
                provider.setData('unrelated', 1);
                expect(evalCount).toBe(0);

                deals.add({id: 1, title: 'Cedar Library'});
                expect(component.hidden).toBe(false);
                expect(evalCount).toBe(1);

                deals.removeAt(0);
                expect(component.hidden).toBe(true);
                expect(evalCount).toBe(2)
            } finally {
                Expression.evaluateCompiled = origEval
            }
        } finally {
            component.destroy()
        }
    });

    test('record dotted paths follow record.set() alone, in expressions, and in templates', () => {
        const model  = Neo.create(ExpressionUserModel),
              record = RecordFactory.createRecord(model, {firstName: 'Maryam', lastName: 'Mirzakhani'});

        const component = Neo.create(ExpressionMockComponent, {
            stateProvider: {
                data: {
                    currentUser: record
                }
            },
            bind: {
                badge: 'currentUser.firstName + " " + currentUser.lastName',
                name : 'currentUser.firstName',
                text : 'Hello {currentUser.firstName}!'
            }
        });

        try {
            expect(component.name).toBe('Maryam');
            expect(component.text).toBe('Hello Maryam!');
            expect(component.badge).toBe('Maryam Mirzakhani');

            record.set({firstName: 'Emmy'});

            expect(component.name).toBe('Emmy');
            expect(component.text).toBe('Hello Emmy!');
            expect(component.badge).toBe('Emmy Mirzakhani');

            record.set({lastName: 'Noether'});

            expect(component.badge).toBe('Emmy Noether')
        } finally {
            component.destroy();
            model.destroy()
        }
    });

    test('string formulas compute identically to function formulas and update reactively', () => {
        const provider = Neo.create(StateProvider, {
            data: {
                price   : 12,
                quantity: 3,
                taxRate : 0.1
            },
            formulas: {
                fnTotal      : data => data.price * data.quantity,
                strTotal     : 'price * quantity',
                fnGrandTotal : data => data.fnTotal * (1 + data.taxRate),
                strGrandTotal: 'strTotal * (1 + taxRate)',
                strLabel     : '{quantity} x {price} = {strTotal}'
            }
        });

        try {
            expect(provider.getData('strTotal')).toBe(provider.getData('fnTotal'));
            expect(provider.getData('strGrandTotal')).toBeCloseTo(provider.getData('fnGrandTotal'), 10);
            expect(provider.getData('strLabel')).toBe('3 x 12 = 36');

            provider.setData({price: 20, quantity: 4});

            expect(provider.getData('strTotal')).toBe(80);
            expect(provider.getData('strTotal')).toBe(provider.getData('fnTotal'));
            expect(provider.getData('strGrandTotal')).toBeCloseTo(provider.getData('fnGrandTotal'), 10);
            expect(provider.getData('strLabel')).toBe('4 x 20 = 80')
        } finally {
            provider.destroy()
        }
    });

    test('security: refuses prototype chain, globals, calls, and assignments everywhere including brackets and templates', () => {
        const forbiddenCases = [
            'constructor',
            '__proto__',
            'prototype',
            'this',
            'globalThis',
            'Neo',
            'a.constructor',
            'a.__proto__',
            'a.prototype',
            "a['constructor']",
            'a["__proto__"]',
            "a['prototype']",
            'fn()',
            'a.toString()',
            'a = 1',
            'a == 1',
            'a != 1',
            'Hello {constructor}',
            'Hello {__proto__}',
            'Hello {prototype}',
            'Hello {this}',
            'Hello {globalThis}',
            'Hello {Neo}',
            "Hello {a['constructor']}",
            'Hello {fn()}',
            'Hello {a = 1}'
        ];

        for (const expr of forbiddenCases) {
            const parsed = Expression.parse(expr);
            expect(parsed.error, `Expected parse error for: ${expr}`).toBeTruthy();
            expect(() => Expression.evaluate(expr, {data: {a: {}, fn: () => 1}})).toThrow()
        }

        // Dynamic computed property lookup must also refuse prototype-chain keys at evaluation time
        for (const key of ['constructor', '__proto__', 'prototype']) {
            expect(() => Expression.evaluate('a[badKey]', {data: {a: {}, badKey: key}})).toThrow(/not allowed/i);
            expect(() => Expression.evaluate('Value: {a[badKey]}', {data: {a: {}, badKey: key}})).toThrow(/not allowed/i)
        }

        // Even when passed to Provider#createBinding directly, bare 'constructor' / 'Neo' must not bypass refusal
        const errors    = [],
              component = Neo.create(ExpressionMockComponent, {
                  stateProvider: {
                      data: {ok: 'safe'}
                  }
              }),
              provider  = component.getStateProvider();

        provider.reportBindingError = err => errors.push(err);

        try {
            expect(provider.createBinding(component.id, 'text', 'constructor')).toBeNull();
            expect(provider.createBinding(component.id, 'badge', 'Neo')).toBeNull();
            expect(provider.createBinding(component.id, 'color', 'this')).toBeNull();
            expect(errors.length).toBe(3)
        } finally {
            component.destroy()
        }
    });

    test('broken binding string reports component, config, and position while sibling bindings continue', () => {
        const reported = [];

        class SpyProvider extends StateProvider {
            static config = {
                className: 'Test.Unit.State.Expression.SpyProvider'
            }

            emitBindingError(data) {
                reported.push(data)
            }
        }
        SpyProvider = Neo.setupClass(SpyProvider);

        const component = Neo.create(ExpressionMockComponent, {
            stateProvider: {
                module: SpyProvider,
                data  : {
                    good: 'works',
                    num : 7
                }
            },
            bind: {
                badge : 'num +',
                color : 'Hello {unclosed',
                hidden: '!good',
                text  : 'good'
            }
        });

        try {
            // Valid sibling bindings ran and stay reactive
            expect(component.text).toBe('works');
            expect(component.hidden).toBe(false);

            component.setState('good', '');
            expect(component.text).toBe('');
            expect(component.hidden).toBe(true);

            // Both broken bindings reported componentId, configKey, and exact character position
            expect(reported.length).toBe(2);

            const badgeErr = reported.find(item => item.configKey === 'badge'),
                  colorErr = reported.find(item => item.configKey === 'color');

            expect(badgeErr.componentId).toBe(component.id);
            expect(badgeErr.configKey).toBe('badge');
            expect(typeof badgeErr.position).toBe('number');
            expect(badgeErr.position).toBeGreaterThanOrEqual(0);

            expect(colorErr.componentId).toBe(component.id);
            expect(colorErr.configKey).toBe('color');
            expect(colorErr.position).toBe(6)
        } finally {
            component.destroy()
        }
    });

    test('twoWay works with a plain path and refuses expressions/templates without breaking other bindings', () => {
        const reported = [];

        class TwoWaySpyProvider extends StateProvider {
            static config = {
                className: 'Test.Unit.State.Expression.TwoWaySpyProvider'
            }

            emitBindingError(data) {
                reported.push(data)
            }
        }
        TwoWaySpyProvider = Neo.setupClass(TwoWaySpyProvider);

        const component = Neo.create(ExpressionMockComponent, {
            stateProvider: {
                module: TwoWaySpyProvider,
                data  : {
                    label: 'hello',
                    ready: false
                }
            },
            bind: {
                hidden: {key: '!ready', twoWay: true},
                name  : {key: 'label', twoWay: true},
                text  : '{label}!'
            }
        });

        try {
            const provider = component.getStateProvider();

            // Invalid twoWay binding was refused at init and never created the literal expression key
            expect(reported.length).toBe(1);
            expect(reported[0].componentId).toBe(component.id);
            expect(reported[0].configKey).toBe('hidden');
            expect(reported[0].message).toMatch(/twoWay/i);
            expect(component.hidden).toBe(false);
            expect(provider.getData('!ready')).toBeUndefined();
            expect(provider.getDataConfig('!ready')).toBeNull();

            // Subsequent component edits to the refused twoWay config must not write back either
            component.hidden = true;
            expect(provider.getData('!ready')).toBeUndefined();
            expect(provider.getDataConfig('!ready')).toBeNull();
            expect(provider.getData('ready')).toBe(false);

            // Valid twoWay plain-path sibling still works in both directions
            expect(component.name).toBe('hello');
            expect(component.text).toBe('hello!');

            component.name = 'world';
            expect(provider.getData('label')).toBe('world');
            expect(component.text).toBe('world!');

            provider.setData('label', 'again');
            expect(component.name).toBe('again');
            expect(component.text).toBe('again!')
        } finally {
            component.destroy()
        }
    });

    test('rebinding a config to a refused expression or invalid twoWay retires the prior binding effect cleanly', () => {
        const reported = [];

        class RebindSpyProvider extends StateProvider {
            static config = {
                className: 'Test.Unit.State.Expression.RebindSpyProvider'
            }

            emitBindingError(data) {
                reported.push(data)
            }
        }
        RebindSpyProvider = Neo.setupClass(RebindSpyProvider);

        const component = Neo.create(ExpressionMockComponent, {
            stateProvider: {
                module: RebindSpyProvider,
                data  : {
                    label: 'hello',
                    other: 'replacement',
                    ready: false
                }
            },
            bind: {
                name: {key: 'label', twoWay: true},
                text: 'label'
            }
        });

        const provider = component.getStateProvider();

        try {
            expect(component.text).toBe('hello');
            expect(component.name).toBe('hello');

            // Replace text with a syntax-broken template: prior effect on `label` must retire
            component.bind = {
                name: {key: 'label', twoWay: true},
                text: '{broken + }'
            };
            provider.createBindings(component);

            expect(reported.length).toBe(1);
            expect(reported[0].configKey).toBe('text');
            expect(reported[0].position).toBe(11);

            component.text = 'manual';
            provider.setData('label', 'after');
            expect(component.text).toBe('manual');
            expect(component.name).toBe('after');

            // Subsequent valid rebind on `text` succeeds
            component.bind = {
                name: {key: 'label', twoWay: true},
                text: 'other'
            };
            provider.createBindings(component);
            expect(component.text).toBe('replacement');

            provider.setData('other', 'updated');
            expect(component.text).toBe('updated');

            // Replace both `text` and previously-twoWay `name` with refused twoWay expressions
            component.bind = {
                name: {key: '!ready', twoWay: true},
                text: {key: '!ready', twoWay: true}
            };
            provider.createBindings(component);

            expect(reported.length).toBe(3);

            component.text = 'manual-twoWay';
            component.name = 'manual-name';
            provider.setData('other', 'ignored-other');
            provider.setData('label', 'ignored-label');

            expect(component.text).toBe('manual-twoWay');
            expect(component.name).toBe('manual-name');
            expect(provider.getData('!ready')).toBeUndefined();
            expect(provider.getDataConfig('!ready')).toBeNull();
            expect(provider.getData('label')).toBe('ignored-label');

            // Rebinding again to a valid path works and destroys cleanly on component teardown
            component.bind = {text: 'other'};
            provider.createBindings(component);
            expect(component.text).toBe('ignored-other')
        } finally {
            component.destroy()
        }

        // Teardown stays clean with no stale effects firing after destroy
        provider.setData('other', 'post-destroy');
        provider.setData('label', 'post-destroy');
        expect(component.isDestroyed).toBe(true)
    });

    test('operators, array literals, null-safe intermediate steps, escaped braces, single-interpolation type preservation, and Provider#evaluateExpression', () => {
        const provider = Neo.create(StateProvider, {
            data: {
                a    : 10,
                b    : 3,
                count: 42,
                empty: null,
                items: ['alpha', 'beta']
            }
        });

        try {
            // Typed single-expression & pure single-interpolation template preservation (D7 contract)
            expect(provider.evaluateExpression('{count}')).toBe(42);
            expect(provider.evaluateExpression('count', {mode: 'expression'})).toBe(42);
            expect(provider.evaluateExpression('{count} items')).toBe('42 items');
            expect(provider.evaluateExpression('{{count}}')).toBe('{count}');
            expect(provider.evaluateExpression('{{a}} = {a}')).toBe('{a} = 10');

            // Operators, unary, modulo, relational, array literal, bracket indexing
            expect(provider.evaluateExpression('-a + b * 2')).toBe(-4);
            expect(provider.evaluateExpression('a % b')).toBe(1);
            expect(provider.evaluateExpression('(a - b) >= 7 && b < 4 && a !== b')).toBe(true);
            expect(provider.evaluateExpression('false || null ?? "fallback"')).toBe('fallback');
            expect(provider.evaluateExpression('[a, b, items[1]]')).toEqual([10, 3, 'beta']);

            // Missing intermediate step yields undefined cleanly instead of throwing
            expect(provider.evaluateExpression('empty.nested.deep')).toBeUndefined();
            expect(provider.evaluateExpression('missing.nested.deep ?? "safe"')).toBe('safe');

            // Cache returns the same compiled descriptor on repeated parse calls
            const first  = Expression.parse('a + b'),
                  second = Expression.parse('a + b');

            expect(second).toBe(first)
        } finally {
            provider.destroy()
        }
    });

    test('format pipes report unknown format cleanly and delegate lazily to Neo.util.Format.format({name, value, args, component, locale})', () => {
        const reported = [];

        class FormatSpyProvider extends StateProvider {
            static config = {
                className: 'Test.Unit.State.Expression.FormatSpyProvider'
            }

            emitBindingError(data) {
                reported.push(data)
            }
        }
        FormatSpyProvider = Neo.setupClass(FormatSpyProvider);

        const prevFormat = Neo.util?.Format;

        try {
            // Without Neo.util.Format installed, unknown format emits diagnostic with component/config/position
            if (Neo.util) {
                delete Neo.util.Format
            }

            const comp1 = Neo.create(ExpressionMockComponent, {
                stateProvider: {
                    module: FormatSpyProvider,
                    data  : {ok: 'alive', price: 19.5}
                },
                bind: {
                    badge: 'price | currency("EUR")',
                    text : 'ok'
                }
            });

            try {
                expect(comp1.text).toBe('alive');
                expect(comp1.badge).toBeNull();
                expect(reported.length).toBe(1);
                expect(reported[0].componentId).toBe(comp1.id);
                expect(reported[0].configKey).toBe('badge');
                expect(reported[0].position).toBe(8);
                expect(reported[0].message).toMatch(/currency/)
            } finally {
                comp1.destroy()
            }

            // With Neo.util.Format available, delegates with exact D5 <-> D6 call contract
            const calls = [];

            Neo.ns('Neo.util', true).Format = {
                format(payload) {
                    calls.push(payload);
                    return `${payload.args[0]} ${payload.value.toFixed(2)}`
                }
            };

            const comp2 = Neo.create(ExpressionMockComponent, {
                stateProvider: {
                    module: FormatSpyProvider,
                    data  : {price: 42.5}
                },
                bind: {
                    text: 'Total: {price | currency("EUR")}'
                }
            });

            try {
                expect(comp2.text).toBe('Total: EUR 42.50');
                expect(calls.length).toBeGreaterThanOrEqual(1);
                expect(calls.at(-1).name).toBe('currency');
                expect(calls.at(-1).value).toBe(42.5);
                expect(calls.at(-1).args).toEqual(['EUR']);
                expect(calls.at(-1).component).toBe(comp2);
                expect(calls.at(-1).locale).toBeNull();

                const beforeUpdate = calls.length;
                comp2.setState('price', 100);
                expect(comp2.text).toBe('Total: EUR 100.00');
                expect(calls.length).toBe(beforeUpdate + 1)
            } finally {
                comp2.destroy()
            }
        } finally {
            if (prevFormat !== undefined) {
                Neo.ns('Neo.util', true).Format = prevFormat
            } else if (Neo.util) {
                delete Neo.util.Format
            }
        }
    })
});
