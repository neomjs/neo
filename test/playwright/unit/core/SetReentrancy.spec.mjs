import {setup} from '../../setup.mjs';

const appName = 'SetReentrancyTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import FunctionalBase from '../../../../src/functional/component/Base.mjs';
import LayoutBase     from '../../../../src/layout/Base.mjs';

/**
 * @summary Verifies re-entrant `set()` / `setSilent()` safety across `core.Base`, `component.Abstract`,
 * `component.Base`, `functional.component.Base`, and `layout.Base`.
 *
 * Covers four invariants:
 * 1. Nested `set()` (plain fields or reactive configs) inside an `afterSet*` hook does not drain sibling keys
 *    belonging to an outer `set()` batch ahead of the hook's completion (while still allowing lazy reads of
 *    outer batch keys and inner overrides of outer keys).
 * 2. Plain-field `set()` inside an `afterSet*` during initial `Neo.create()` does not drain remaining initial
 *    configs prematurely, while reactive `set()` during initial `construct()` finishes pending initial configs first.
 * 3. Ref-counted `silentVdomUpdate` works identically on `component.Base`, `functional.component.Base`, and
 *    `layout.Base`, flushing VDOM at most once when leaving the outermost `set()`.
 * 4. Throwing hooks restore `silentVdomUpdate` in `finally`, and destroying an instance inside a hook emits
 *    no late-write warning.
 */
test.describe('Nested set() and setSilent() re-entrancy', () => {
    test('Nested plain-field set() inside afterSet* preserves outer batch ordering and state cleanup', () => {
        const trace = [];

        class BufferedLike extends Component {
            static config = {
                className  : 'Test.Unit.Core.SetReentrancy.BufferedLike',
                itemHeight_: 32,
                store_     : null
            }

            anchorOffset = 0
            scrollTop    = 0
            slotBindings = []

            afterSetItemHeight(value, oldValue) {
                if (oldValue !== undefined) {
                    trace.push(`afterSetItemHeight:${value}:slots=${JSON.stringify(this.slotBindings)}:silent=${this.silentVdomUpdate}`)
                }
            }

            afterSetStore(value, oldValue) {
                trace.push(`afterSetStore:start:old=${oldValue}:silent=${this.silentVdomUpdate}`);
                this.set({
                    anchorOffset: 0,
                    scrollTop   : 0
                });
                trace.push(`afterSetStore:afterInner:silent=${this.silentVdomUpdate}`);
                this.slotBindings = [];
                trace.push(`afterSetStore:done:old=${oldValue}`)
            }
        }

        BufferedLike = Neo.setupClass(BufferedLike);

        // Initial construction: plain-field set() in afterSetStore must not drain itemHeight before cleanup
        const instance = Neo.create(BufferedLike, {
            appName,
            itemHeight: 40,
            store     : 's1'
        });

        expect(instance.itemHeight).toBe(40);
        expect(instance.store).toBe('s1');

        // Runtime batched update: afterSetItemHeight must run AFTER afterSetStore clears slotBindings
        trace.length = 0;
        instance.slotBindings = ['STALE_FROM_S1'];
        instance.anchorOffset = 12;
        instance.scrollTop    = 99;

        instance.set({
            store     : 's2',
            itemHeight: 48
        });

        expect(trace).toEqual([
            'afterSetStore:start:old=s1:silent=1',
            'afterSetStore:afterInner:silent=1',
            'afterSetStore:done:old=s1',
            'afterSetItemHeight:48:slots=[]:silent=1'
        ]);
        expect(instance.anchorOffset).toBe(0);
        expect(instance.scrollTop).toBe(0);
        expect(instance.silentVdomUpdate).toBe(0);

        instance.destroy()
    });

    test('Nested reactive set() inside afterSet* scopes processing to its own keys without breaking lazy reads or overrides', () => {
        const trace = [];

        class ScopedReactive extends core.Base {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.ScopedReactive',
                a_       : 0,
                b_       : 0,
                c_       : 0,
                d_       : 0
            }

            afterSetA(value, oldValue) {
                if (oldValue !== undefined) {
                    trace.push(`afterSetA:start:${value}`);
                    this.set({c: value * 10, d: value * 100});
                    trace.push(`afterSetA:end:${value}:c=${this.c}:d=${this.d}`)
                }
            }

            afterSetB(value, oldValue) {
                if (oldValue !== undefined) {
                    trace.push(`afterSetB:${value}`)
                }
            }

            afterSetC(value, oldValue) {
                if (oldValue !== undefined) {
                    // Lazy-read sibling `d` from the inner batch without touching outer `b`
                    trace.push(`afterSetC:${value}:d=${this.d}`)
                }
            }

            afterSetD(value, oldValue) {
                if (oldValue !== undefined) {
                    trace.push(`afterSetD:${value}`)
                }
            }
        }

        ScopedReactive = Neo.setupClass(ScopedReactive);

        const instance = Neo.create(ScopedReactive);
        instance.set({a: 2, b: 5});

        expect(trace).toEqual([
            'afterSetA:start:2',
            'afterSetD:200',
            'afterSetC:20:d=200',
            'afterSetA:end:2:c=20:d=200',
            'afterSetB:5'
        ]);
        expect(instance.a).toBe(2);
        expect(instance.b).toBe(5);
        expect(instance.c).toBe(20);
        expect(instance.d).toBe(200);

        // Inner set() overriding an outer queued key wins and is not clobbered by the outer batch
        const overrideTrace = [];

        class InnerOverride extends core.Base {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.InnerOverride',
                a_       : 0,
                b_       : 0
            }

            afterSetA(value, oldValue) {
                if (oldValue !== undefined) {
                    this.set({b: 99});
                    overrideTrace.push(`afterSetA:done:b=${this.b}`)
                }
            }

            afterSetB(value, oldValue) {
                if (oldValue !== undefined) {
                    overrideTrace.push(`afterSetB:${value}`)
                }
            }
        }

        InnerOverride = Neo.setupClass(InnerOverride);

        const over = Neo.create(InnerOverride);
        over.set({a: 1, b: 2});

        expect(overrideTrace).toEqual([
            'afterSetB:99',
            'afterSetA:done:b=99'
        ]);
        expect(over.b).toBe(99);

        instance.destroy();
        over.destroy()
    });

    test('Preserves initial config completion when reactive set() runs during construct()', () => {
        const trace = [];

        class InitSetClass extends core.Base {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.InitSetClass',
                first_   : null,
                second_  : 'default-second'
            }

            afterSetFirst(value) {
                if (value === 'trigger') {
                    this.set({second: 'from-inner-set'})
                }
            }

            afterSetSecond(value, oldValue) {
                trace.push(`${oldValue}->${value}`)
            }
        }

        InitSetClass = Neo.setupClass(InitSetClass);

        const instance = Neo.create(InitSetClass, {
            first : 'trigger',
            second: 'from-ctor'
        });

        expect(trace).toEqual([
            'undefined->from-ctor',
            'from-ctor->from-inner-set'
        ]);
        expect(instance.second).toBe('from-inner-set');

        instance.destroy()
    });

    test('FunctionalBase and Component ref-count silentVdomUpdate, render once, and settle nested set() promises after the outer render', async () => {
        const silentHistory    = [];
        let   compPromiseCalls = 0,
              compRenderCount  = 0,
              innerPromise     = null,
              innerResolved    = false,
              resolvedBeforeRender = null;

        class NestedFlushComponent extends Component {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.NestedFlushComponent',
                a_       : 0,
                b_       : 0,
                y_       : 0
            }

            afterSetA(value, oldValue) {
                if (oldValue !== undefined) {
                    this.vdom.text = `a:${value}`;
                    this.update();
                    innerPromise = this.set({y: value * 10});
                    innerPromise.then(() => {
                        innerResolved = true
                    });
                    silentHistory.push(`comp:afterInner:${this.silentVdomUpdate}`)
                }
            }

            afterSetB(value, oldValue) {
                if (oldValue !== undefined) {
                    silentHistory.push(`comp:afterSetB:${this.silentVdomUpdate}`);
                    this.vdom.text += `:b:${value}:y:${this.y}`;
                    this.update()
                }
            }

            executeVdomUpdate() {
                compRenderCount++;
                resolvedBeforeRender = innerResolved;
                return super.executeVdomUpdate()
            }

            promiseUpdate() {
                compPromiseCalls++;
                return super.promiseUpdate()
            }
        }

        NestedFlushComponent = Neo.setupClass(NestedFlushComponent);

        const comp = Neo.create(NestedFlushComponent, {appName});
        await comp.initVnode();
        comp.mounted = true;
        compPromiseCalls = 0;
        compRenderCount  = 0;

        await comp.set({a: 1, b: 2});
        await innerPromise;

        expect(silentHistory).toEqual([
            'comp:afterInner:1',
            'comp:afterSetB:1'
        ]);
        expect(compPromiseCalls).toBe(2);
        expect(compRenderCount).toBe(1);
        expect(resolvedBeforeRender).toBe(false);
        expect(innerResolved).toBe(true);
        expect(comp.silentVdomUpdate).toBe(0);

        // FunctionalBase (direct Abstract subclass) now ref-counts silentVdomUpdate identically
        const funcTrace        = [];
        let   funcPromiseCalls = 0,
              funcRenderCount  = 0,
              funcInnerPromise = null,
              funcInnerDone    = false,
              funcBeforeRender = null;

        class NestedFunctional extends FunctionalBase {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.NestedFunctional',
                a_       : 0,
                b_       : 0
            }

            afterSetA(value, oldValue) {
                if (oldValue !== undefined) {
                    funcTrace.push(`func:beforeInner:${this.silentVdomUpdate}`);
                    this.needsVdomUpdate = true;
                    funcInnerPromise = this.set({x: 1});
                    funcInnerPromise.then(() => {
                        funcInnerDone = true
                    });
                    funcTrace.push(`func:afterInner:${this.silentVdomUpdate}`)
                }
            }

            afterSetB(value, oldValue) {
                if (oldValue !== undefined) {
                    funcTrace.push(`func:afterSetB:${this.silentVdomUpdate}`)
                }
            }

            createVdom() {
                return {tag: 'div', text: `${this.a}:${this.b}`}
            }

            executeVdomUpdate() {
                funcRenderCount++;
                funcBeforeRender = funcInnerDone;
                return super.executeVdomUpdate()
            }

            promiseUpdate() {
                funcPromiseCalls++;
                return super.promiseUpdate()
            }
        }

        NestedFunctional = Neo.setupClass(NestedFunctional);

        const funcComp = Neo.create(NestedFunctional, {appName});
        await funcComp.initVnode();
        funcComp.mounted = true;
        funcPromiseCalls = 0;
        funcRenderCount  = 0;
        expect(funcComp.silentVdomUpdate).toBe(0);

        await funcComp.set({a: 1, b: 2});
        await funcInnerPromise;

        expect(funcTrace).toEqual([
            'func:beforeInner:1',
            'func:afterInner:1',
            'func:afterSetB:1'
        ]);
        expect(funcPromiseCalls).toBe(2);
        expect(funcRenderCount).toBe(1);
        expect(funcBeforeRender).toBe(false);
        expect(funcInnerDone).toBe(true);
        expect(funcComp.silentVdomUpdate).toBe(0);

        comp.destroy();
        funcComp.destroy()
    });

    test('LayoutBase#set balances container.silentVdomUpdate on nested calls and throws, renders once, and settles inner promise after render', async () => {
        let containerPromiseCalls = 0,
            containerRenderCount  = 0,
            innerLayoutPromise    = null,
            innerLayoutResolved   = false,
            resolvedBeforeRender  = null;

        class ReentrantLayout extends LayoutBase {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.ReentrantLayout',
                ntype    : 'layout-reentrant-test',
                mode_    : 'a',
                fail_    : false
            }

            afterSetMode(value, oldValue) {
                if (oldValue !== undefined && value === 'nested') {
                    this.container.needsVdomUpdate = true;
                    innerLayoutPromise = this.set({extra: 1});
                    innerLayoutPromise.then(() => {
                        innerLayoutResolved = true
                    })
                }
            }

            beforeSetFail(value, oldValue) {
                if (oldValue !== undefined && value) {
                    throw new Error('layout-boom')
                }
                return value
            }
        }

        ReentrantLayout = Neo.setupClass(ReentrantLayout);

        const container = Neo.create(Container, {
            appName,
            layout: {ntype: 'layout-reentrant-test'}
        });
        await container.initVnode();
        container.mounted = true;

        const origPromiseUpdate     = container.promiseUpdate.bind(container);
        const origExecuteVdomUpdate = container.executeVdomUpdate.bind(container);

        container.promiseUpdate = () => {
            containerPromiseCalls++;
            return origPromiseUpdate()
        };

        container.executeVdomUpdate = () => {
            containerRenderCount++;
            resolvedBeforeRender = innerLayoutResolved;
            return origExecuteVdomUpdate()
        };

        await container.layout.set({mode: 'nested'});
        await innerLayoutPromise;

        expect(containerPromiseCalls).toBe(2);
        expect(containerRenderCount).toBe(1);
        expect(resolvedBeforeRender).toBe(false);
        expect(innerLayoutResolved).toBe(true);
        expect(container.silentVdomUpdate).toBe(0);

        expect(() => container.layout.set({fail: true})).toThrow('layout-boom');
        expect(container.silentVdomUpdate).toBe(0);

        container.destroy()
    });

    test('Failing batches drop unprocessed keys, restore silentVdomUpdate, and mid-batch destroy skips remaining keys without warning', () => {
        const textCalls  = [],
              lateCalls  = [],
              otherCalls = [];

        class ThrowComponent extends Component {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.ThrowComponent',
                a_       : 0,
                b_       : 0,
                bad_     : 0,
                late_    : 0,
                text     : 'initial',
                title_   : 't0'
            }

            afterSetA(value, oldValue) {
                if (oldValue !== undefined) {
                    try {
                        this.set({bad: 1, late: 7})
                    } catch {
                        // Caught inner failure must not leave `late` queued or block outer `b`
                    }
                }
            }

            afterSetLate(value, oldValue) {
                if (oldValue !== undefined) {
                    lateCalls.push(value)
                }
            }

            afterSetText(value, oldValue) {
                if (oldValue !== undefined) {
                    textCalls.push(value)
                }
            }

            beforeSetBad(value, oldValue) {
                if (oldValue !== undefined && value > 0) {
                    throw new Error('beforeSet-boom')
                }
                return value
            }
        }

        ThrowComponent = Neo.setupClass(ThrowComponent);

        const comp = Neo.create(ThrowComponent, {appName});

        // 1. Plain failing batch drops its remaining queued keys (`text`)
        expect(() => comp.set({bad: 1, text: 'new'})).toThrow('beforeSet-boom');
        expect(comp.silentVdomUpdate).toBe(0);

        comp.set({title: 't1'});
        expect(comp.title).toBe('t1');
        expect(comp.text).toBe('initial');
        expect(textCalls).toEqual([]);

        // 2. Caught failing inner batch drops its own keys (`late`) while outer batch completes `b`
        comp.set({a: 1, b: 2});
        expect(comp.a).toBe(1);
        expect(comp.b).toBe(2);
        expect(comp.late).toBe(0);
        expect(comp.silentVdomUpdate).toBe(0);

        comp.set({title: 't2'});
        expect(comp.late).toBe(0);
        expect(lateCalls).toEqual([]);

        comp.destroy();

        // 3. Destroying inside a hook stops remaining sibling keys (`other`) with zero late-write warnings
        const warnings = [];
        const origWarn = console.warn;
        console.warn = (...args) => warnings.push(args.join(' '));

        class SelfDestroyComponent extends Component {
            static config = {
                className: 'Test.Unit.Core.SetReentrancy.SelfDestroyComponent',
                other_   : 0,
                trigger_ : false
            }

            afterSetOther(value, oldValue) {
                if (oldValue !== undefined) {
                    otherCalls.push(value)
                }
            }

            afterSetTrigger(value) {
                if (value) {
                    this.destroy()
                }
            }
        }

        SelfDestroyComponent = Neo.setupClass(SelfDestroyComponent);

        try {
            const dying = Neo.create(SelfDestroyComponent, {appName});
            dying.set({trigger: true, other: 5});
            expect(dying.isDestroyed).toBe(true);
            expect(otherCalls).toEqual([]);
            expect(warnings).toEqual([])
        } finally {
            console.warn = origWarn
        }
    })
});
