import {setup} from '../../setup.mjs';

const appName = 'EffectBatchingTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Config         from '../../../../src/core/Config.mjs';
import Effect         from '../../../../src/core/Effect.mjs';
import EffectManager  from '../../../../src/core/EffectManager.mjs';

/**
 * @summary This test suite verifies the batching behavior of effects within Neo.mjs.
 * It ensures that when multiple reactive properties are updated in a single operation (e.g., using `core.Base#set()`),
 * any dependent effects are executed only once after all changes are complete. This is a critical feature for
 * performance, preventing redundant computations and UI updates. The suite also tests the manual batching controls
 * (`EffectManager.pause()` and `EffectManager.resume()`) and verifies that effects correctly track dependencies
 * that are modified indirectly through `beforeSet` and `afterSet` hooks.
 */
test.describe('Neo.core.EffectManager & Neo.core.Base', () => {
    test('Effects should be batched during core.Base#set() operations', () => {
        class TestClass extends core.Base {
            static config = {
                className: 'Neo.Test.EffectBatchingClass',
                configA_ : 0,
                configB_ : 0,
                configC_ : 0
            }
        }
        TestClass = Neo.setupClass(TestClass);

        const instance       = Neo.create(TestClass);
        let   effectRunCount = 0;
        let   sum            = 0;

        const effect = new Effect(() => {
            effectRunCount++;
            // Access all props to make them dependencies
            sum = instance.configA + instance.configB + instance.configC;
        });

        expect(effectRunCount).toBe(1);
        expect(effect.dependencies.size).toBe(3);
        expect(sum).toBe(0);

        // Reset run count for batching test
        effectRunCount = 0;

        // Change multiple properties in a single batch via instance.set()
        instance.set({
            configA: 1,
            configB: 2,
            configC: 3
        });

        expect(effectRunCount).toBe(1);
        expect(sum).toBe(6);
        expect(instance.configA).toBe(1);
        expect(instance.configB).toBe(2);
        expect(instance.configC).toBe(3);

        // Test individual property change outside a batch
        effectRunCount   = 0;
        instance.configA = 10;
        expect(effectRunCount).toBe(1);
        expect(sum).toBe(10 + 2 + 3);

        // Testing a no-OP batch
        effectRunCount = 0;

        // Update all configs to their previous values (no change)
        instance.set({
            configA: 10,
            configB: 2,
            configC: 3
        });

        expect(effectRunCount).toBe(0);

        effect.destroy();
        instance.destroy();
    });

    test('EffectManager should correctly manage batch state via pause() and resume()', () => {
        expect(EffectManager.isPaused()).toBe(false);

        EffectManager.pause();
        expect(EffectManager.isPaused()).toBe(true);

        EffectManager.pause(); // Nested batch
        expect(EffectManager.isPaused()).toBe(true);

        EffectManager.resume();
        expect(EffectManager.isPaused()).toBe(true);

        EffectManager.resume();
        expect(EffectManager.isPaused()).toBe(false);
    });

    test('Effect should run when a dependency is changed inside an afterSet hook', () => {
        class IndirectDependencyClass extends core.Base {
            static config = {
                className: 'Neo.Test.IndirectDependencyClass',
                configA_ : 'initialA',
                configB_ : 'initialB'
            }

            afterSetConfigA(newValue, oldValue) {
                // Only change configB if configA is being updated, not during initial construction
                if (oldValue !== undefined) {
                    this.configB = `changed by A: ${newValue}`;
                }
            }
        }
        IndirectDependencyClass = Neo.setupClass(IndirectDependencyClass);

        const instance       = Neo.create(IndirectDependencyClass);
        let   effectRunCount = 0;
        let   effectValue    = '';

        // Effect depends only on configB
        const effect = new Effect(() => {
            effectRunCount++;
            effectValue = instance.configB;
        });

        expect(effectRunCount).toBe(1);
        expect(effect.dependencies.size).toBe(1);
        expect(effectValue).toBe('initialB');

        // Reset run count for test
        effectRunCount = 0;

        // Change configA, which should indirectly change configB via afterSetConfigA
        instance.configA = 'newA';

        expect(effectRunCount).toBe(1);
        expect(effectValue).toBe('changed by A: newA');
        expect(instance.configA).toBe('newA');
        expect(instance.configB).toBe('changed by A: newA');

        effect.destroy();
        instance.destroy();
    });

    test('Effect should run when a dependency is changed inside a beforeSet hook', () => {
        class BeforeSetDependencyClass extends core.Base {
            static config = {
                className: 'Neo.Test.BeforeSetDependencyClass',
                configA_ : 'initialA',
                configC_ : 'initialC' // configC will be changed by beforeSetConfigA
            }

            beforeSetConfigA(newValue, oldValue) {
                // Only change configC if configA is being updated, not during initial construction
                if (oldValue !== undefined) {
                    this.configC = `changed by A (before): ${newValue}`;
                }
                return newValue; // Important: return newValue to allow configA to be set
            }
        }
        BeforeSetDependencyClass = Neo.setupClass(BeforeSetDependencyClass);

        const instance       = Neo.create(BeforeSetDependencyClass);
        let   effectRunCount = 0;
        let   effectValue    = '';

        // Effect depends only on configC
        const effect = new Effect(() => {
            effectRunCount++;
            effectValue = instance.configC;
        });

        expect(effectRunCount).toBe(1);
        expect(effect.dependencies.size).toBe(1);
        expect(effectValue).toBe('initialC');

        // Reset run count for test
        effectRunCount = 0;

        // Change configA, which should indirectly change configC via beforeSetConfigA
        instance.configA = 'newA';

        expect(effectRunCount).toBe(1);
        expect(effectValue).toBe('changed by A (before): newA');
        expect(instance.configA).toBe('newA');
        expect(instance.configC).toBe('changed by A (before): newA');

        effect.destroy();
        instance.destroy();
    });

    test('Effect should run for dependencies changed by both beforeSet and afterSet hooks', () => {
        class CombinedDependencyClass extends core.Base {
            static config = {
                className: 'Neo.Test.CombinedDependencyClass',
                configA_ : 'initialA',
                configB_ : 'initialB', // Changed by afterSet
                configC_ : 'initialC'  // Changed by beforeSet
            }

            beforeSetConfigA(newValue, oldValue) {
                if (oldValue !== undefined) {
                    this.configC = `changed by A (before): ${newValue}`;
                }
                return newValue;
            }

            afterSetConfigA(newValue, oldValue) {
                if (oldValue !== undefined) {
                    this.configB = `changed by A (after): ${newValue}`;
                }
            }
        }
        CombinedDependencyClass = Neo.setupClass(CombinedDependencyClass);

        const instance        = Neo.create(CombinedDependencyClass);
        let   effectBRunCount = 0;
        let   effectCRunCount = 0;
        let   effectBValue    = '';
        let   effectCValue    = '';

        // Effect for configB (changed by afterSet)
        const effectB = new Effect(() => {
            effectBRunCount++;
            effectBValue = instance.configB;
        });

        // Effect for configC (changed by beforeSet)
        const effectC = new Effect(() => {
            effectCRunCount++;
            effectCValue = instance.configC;
        });

        expect(effectBRunCount).toBe(1);
        expect(effectB.dependencies.size).toBe(1);
        expect(effectBValue).toBe('initialB');

        expect(effectCRunCount).toBe(1);
        expect(effectC.dependencies.size).toBe(1);
        expect(effectCValue).toBe('initialC');

        // Reset run counts for test
        effectBRunCount = 0;
        effectCRunCount = 0;

        // Change configA, which should indirectly change configB and configC
        instance.configA = 'newA';

        expect(effectBRunCount).toBe(1);
        expect(effectBValue).toBe('changed by A (after): newA');
        expect(instance.configB).toBe('changed by A (after): newA');

        expect(effectCRunCount).toBe(1);
        expect(effectCValue).toBe('changed by A (before): newA');
        expect(instance.configC).toBe('changed by A (before): newA');

        expect(instance.configA).toBe('newA');

        effectB.destroy();
        effectC.destroy();
        instance.destroy();
    });

    test('Single Effect should run once for dependencies changed by both beforeSet and afterSet hooks', () => {
        class SingleEffectCombinedDependencyClass extends core.Base {
            static config = {
                className: 'Neo.Test.SingleEffectCombinedDependencyClass',
                configA_ : 'initialA',
                configB_ : 'initialB', // Changed by afterSet
                configC_ : 'initialC'  // Changed by beforeSet
            }

            beforeSetConfigA(newValue, oldValue) {
                if (oldValue !== undefined) {
                    this.configC = `changed by A (before): ${newValue}`;
                }
                return newValue;
            }

            afterSetConfigA(newValue, oldValue) {
                if (oldValue !== undefined) {
                    this.configB = `changed by A (after): ${newValue}`;
                }
            }
        }
        SingleEffectCombinedDependencyClass = Neo.setupClass(SingleEffectCombinedDependencyClass);

        const instance       = Neo.create(SingleEffectCombinedDependencyClass);
        let   effectRunCount = 0;
        let   effectValue    = '';

        // Single Effect depends on both configB and configC
        const effect = new Effect(() => {
            effectRunCount++;
            effectValue = `${instance.configB} | ${instance.configC}`;
        });

        expect(effectRunCount).toBe(1);
        expect(effect.dependencies.size).toBe(2);
        expect(effectValue).toBe('initialB | initialC');

        // Reset run count for test
        effectRunCount = 0;

        // Change configA, which should indirectly change configB and configC
        instance.configA = 'newA';

        expect(effectRunCount).toBe(1);
        expect(effectValue).toBe('changed by A (after): newA | changed by A (before): newA');
        expect(instance.configA).toBe('newA');
        expect(instance.configB).toBe('changed by A (after): newA');
        expect(instance.configC).toBe('changed by A (before): newA');

        effect.destroy();
        instance.destroy();
    });

    test('Re-entrant pause()/resume() inside a flushed effect does not double-run downstream queued effects', () => {
        const cfgA = new Config(1),
              cfgB = new Config(10),
              seen = [];

        let aRuns = 0;

        const effectA = new Effect(() => {
            aRuns++;
            const next = cfgA.get() * 10;

            EffectManager.pause();
            try {
                cfgB.set(next)
            } finally {
                EffectManager.resume()
            }
        });

        const effectB = new Effect(() => {
            seen.push([cfgA.get(), cfgB.get()])
        });

        try {
            aRuns       = 0;
            seen.length = 0;

            EffectManager.pause();
            try {
                cfgA.set(2)
            } finally {
                EffectManager.resume()
            }

            expect(aRuns).toBe(1);
            expect(seen).toEqual([[2, 20]]);
            expect(EffectManager.isPaused()).toBe(false);
            expect(EffectManager.queuedEffects.size).toBe(0)
        } finally {
            effectA.destroy();
            effectB.destroy()
        }
    });

    test('Multi-step batched effect chains settle completely and synchronously before outer resume() returns', () => {
        const cfgA = new Config(1),
              cfgB = new Config(0),
              cfgC = new Config(0),
              seen = [];

        const effectA = new Effect(() => {
            const next = cfgA.get() * 2;
            EffectManager.pause();
            try {
                cfgB.set(next)
            } finally {
                EffectManager.resume()
            }
        });

        const effectB = new Effect(() => {
            const next = cfgB.get() + 5;
            EffectManager.pause();
            try {
                cfgC.set(next)
            } finally {
                EffectManager.resume()
            }
        });

        const effectC = new Effect(() => {
            seen.push(cfgC.get())
        });

        try {
            seen.length = 0;

            EffectManager.pause();
            try {
                cfgA.set(10)
            } finally {
                EffectManager.resume()
            }

            expect(cfgB.get()).toBe(20);
            expect(cfgC.get()).toBe(25);
            expect(seen).toEqual([25]);
            expect(EffectManager.isPaused()).toBe(false);
            expect(EffectManager.queuedEffects.size).toBe(0)
        } finally {
            effectA.destroy();
            effectB.destroy();
            effectC.destroy()
        }
    });

    test('A throwing effect during resume() does not block subsequent batches from flushing', () => {
        const cfgBad  = new Config(1),
              cfgGood = new Config('a'),
              goodLog = [];

        const badEffect = new Effect(() => {
            if (cfgBad.get() === 2) {
                throw new Error('flush failure')
            }
        });

        const goodEffect = new Effect(() => {
            goodLog.push(cfgGood.get())
        });

        try {
            goodLog.length = 0;

            EffectManager.pause();
            cfgBad.set(2);
            expect(() => EffectManager.resume()).toThrow('flush failure');
            expect(EffectManager.isPaused()).toBe(false);

            EffectManager.pause();
            try {
                cfgGood.set('b')
            } finally {
                EffectManager.resume()
            }

            expect(goodLog).toEqual(['b'])
        } finally {
            badEffect.destroy();
            goodEffect.destroy()
        }
    });

    test('Nested Neo.batch() inside a flushed effect flushes synchronously before returning', () => {
        const a         = new Config(0),
              trigger   = new Config(0),
              derived   = new Config(0),
              seen      = [],
              untracked = fn => {
                  EffectManager.pauseTracking();
                  try {
                      return fn()
                  } finally {
                      EffectManager.resumeTracking()
                  }
              };

        const deriveEffect = new Effect(() => {
            derived.set(a.get() * 2)
        });

        const triggerEffect = new Effect(() => {
            const t = trigger.get();

            if (t > 0) {
                Neo.batch(() => a.set(t * 5));
                seen.push(untracked(() => derived.get()))
            }
        });

        try {
            trigger.set(1);
            Neo.batch(() => trigger.set(2));

            expect(seen).toEqual([10, 20])
        } finally {
            deriveEffect.destroy();
            triggerEffect.destroy()
        }
    });

    test('Two effects feeding each other through batched writes terminate via isRunning guard', () => {
        const x = new Config(0),
              y = new Config(0);

        let runs = 0;

        const effectX = new Effect(() => {
            const v = y.get();

            if (++runs > 60) {
                throw new Error('runaway')
            }

            if (v > 0) {
                Neo.batch(() => x.set(v + 1))
            }
        });

        const effectY = new Effect(() => {
            const v = x.get();

            if (++runs > 60) {
                throw new Error('runaway')
            }

            if (v > 0) {
                Neo.batch(() => y.set(v + 1))
            }
        });

        try {
            Neo.batch(() => y.set(1));
            expect(runs).toBeLessThan(20)
        } finally {
            effectX.destroy();
            effectY.destroy()
        }
    });

    test('An effect calling pause() without resuming halts the resume() drain loop and preserves FIFO order ahead of newly queued effects', () => {
        const trigger = new Config(0),
              other   = new Config(0),
              log     = [];

        let effect1Runs = 0,
            effect2Runs = 0,
            effect3Runs = 0,
            heldPause   = false;

        const effect1 = new Effect(() => {
            effect1Runs++;

            if (trigger.get() > 0) {
                log.push('effect1');
                EffectManager.pause();
                heldPause = true;
                other.set(1)
            }
        });

        const effect2 = new Effect(() => {
            effect2Runs++;

            if (trigger.get() > 0) {
                log.push('effect2')
            }
        });

        const effect3 = new Effect(() => {
            effect3Runs++;

            if (other.get() > 0) {
                log.push('effect3')
            }
        });

        let   effect2RunCalls = 0;
        const origEffect2Run  = effect2.run;

        effect2.run = function() {
            if (++effect2RunCalls > 5) {
                throw new Error('resume() drain loop did not halt while paused')
            }

            return origEffect2Run.call(this)
        };

        try {
            effect1Runs     = 0;
            effect2Runs     = 0;
            effect3Runs     = 0;
            effect2RunCalls = 0;
            log.length      = 0;

            EffectManager.pause();
            trigger.set(1);
            EffectManager.resume();

            expect(effect1Runs).toBe(1);
            expect(effect2Runs, 'queued effect waits while effect1 holds pause open').toBe(0);
            expect(effect3Runs, 'newly queued effect waits while effect1 holds pause open').toBe(0);
            expect(effect2RunCalls, 'drain loop halts without invoking unrun effect2.run() while paused').toBe(0);
            expect(EffectManager.isPaused()).toBe(true);
            expect([...EffectManager.queuedEffects]).toEqual([effect2, effect3]);

            heldPause = false;
            EffectManager.resume();

            expect(effect2Runs).toBe(1);
            expect(effect3Runs).toBe(1);
            expect(log, 'unrun outer effect runs ahead of newly queued effect on matching resume()').toEqual(['effect1', 'effect2', 'effect3']);
            expect(EffectManager.isPaused()).toBe(false);
            expect(EffectManager.queuedEffects.size).toBe(0)
        } finally {
            if (heldPause) {
                EffectManager.resume()
            }

            effect1.destroy();
            effect2.destroy();
            effect3.destroy()
        }
    });

    test('An inner batch inside a flushed effect flushes only its own queued effects without stealing outer siblings', () => {
        const size   = new Config('large'),
              filter = new Config('all'),
              count  = new Config(206),
              log    = [];

        let effect1Active = false,
            siblingSawE1  = false;

        // First outer sibling: triggers nested setData-like batch updating filter
        const effect1 = new Effect(() => {
            if (size.get() === 'x-small') {
                effect1Active = true;
                try {
                    Neo.batch(() => filter.set('phone'))
                } finally {
                    effect1Active = false
                }
            }
        });

        // Inner listener: updates count when filter becomes 'phone'
        const effectFilter = new Effect(() => {
            if (filter.get() === 'phone') {
                Neo.batch(() => count.set(184))
            }
        });

        // Second outer sibling (depends on size, filter, AND count): queued by size before filter changes
        const effectPlaceholder = new Effect(() => {
            log.push(`${count.get()} ${filter.get()} ${size.get()}`)
        });

        // Unrelated outer sibling (depends only on size): must NOT be stolen onto effect1's stack
        const effectSibling = new Effect(() => {
            size.get();
            if (effect1Active) {
                siblingSawE1 = true
            }
        });

        try {
            log.length   = 0;
            siblingSawE1 = false;

            Neo.batch(() => size.set('x-small'));

            expect(siblingSawE1, 'inner batch must not steal unrelated outer siblings').toBe(false);
            expect(log, 'placeholder runs once with final count and filter').toEqual(['184 phone x-small']);
            expect(EffectManager.pendingFlushes).toHaveLength(0)
        } finally {
            effect1.destroy();
            effectFilter.destroy();
            effectPlaceholder.destroy();
            effectSibling.destroy()
        }
    });

    test('resume(errors) collects effect errors while running remaining queued siblings and balances pauseCounter', () => {
        const trigger = new Config(0),
              err1    = new Error('first effect failure'),
              err3    = new Error('third effect failure'),
              log     = [];

        const effect1 = new Effect(() => {
            if (trigger.get() > 0) {
                log.push(`e1:${trigger.get()}`);
                throw err1
            }
        });

        const effect2 = new Effect(() => {
            if (trigger.get() > 0) {
                log.push(`e2:${trigger.get()}`)
            }
        });

        const effect3 = new Effect(() => {
            if (trigger.get() === 2) {
                log.push(`e3:${trigger.get()}`);
                throw err3
            }
        });

        try {
            // 1. Single throwing effect: sibling still runs, single error collected, pauseCounter returns to 0
            const singleErrors = [];

            EffectManager.pause();
            trigger.set(1);
            EffectManager.resume(singleErrors);

            expect(singleErrors).toEqual([err1]);
            expect(log).toEqual(['e1:1', 'e2:1']);
            expect(EffectManager.pauseCounter).toBe(0);
            expect(EffectManager.isPaused()).toBe(false);
            expect(EffectManager.pendingFlushes).toHaveLength(0);

            // 2. Multiple throwing effects interspersed with a healthy sibling: all siblings run, both errors collected
            const multiErrors = [];
            log.length = 0;

            EffectManager.pause();
            trigger.set(2);
            EffectManager.resume(multiErrors);

            expect(multiErrors).toEqual([err1, err3]);
            expect(log).toEqual(['e1:2', 'e2:2', 'e3:2']);
            expect(EffectManager.pauseCounter).toBe(0);
            expect(EffectManager.pendingFlushes).toHaveLength(0);

            // 3. Nested pause: resume(errors) decrements without flushing or touching errors
            const nestedErrors = [];
            log.length = 0;

            EffectManager.pause();
            EffectManager.pause();
            trigger.set(3);
            EffectManager.resume(nestedErrors);

            expect(EffectManager.pauseCounter).toBe(1);
            expect(nestedErrors).toEqual([]);
            expect(log).toEqual([]);

            EffectManager.resume(nestedErrors);

            expect(EffectManager.pauseCounter).toBe(0);
            expect(nestedErrors).toEqual([err1]);
            expect(log).toEqual(['e1:3', 'e2:3']);

            // 4. Default resume() without errors preserves fail-fast backward compatibility
            log.length = 0;

            EffectManager.pause();
            trigger.set(4);
            expect(() => EffectManager.resume()).toThrow(err1);
            expect(log, 'default resume() stops at the first throwing effect').toEqual(['e1:4']);
            expect(EffectManager.pauseCounter).toBe(0);
            expect(EffectManager.pendingFlushes).toHaveLength(0)
        } finally {
            effect1.destroy();
            effect2.destroy();
            effect3.destroy()
        }
    });

    test('resume(errors) preserves FIFO re-queueing when a flushed effect calls pause() without resuming (even if it throws)', () => {
        const trigger = new Config(0),
              other   = new Config(0),
              boom    = new Error('throw after pause'),
              log     = [];

        let heldPause = false;

        const effect1 = new Effect(() => {
            if (trigger.get() > 0) {
                log.push('effect1');
                EffectManager.pause();
                heldPause = true;
                other.set(trigger.get());
                throw boom
            }
        });

        const effect2 = new Effect(() => {
            if (trigger.get() > 0) {
                log.push('effect2')
            }
        });

        const effect3 = new Effect(() => {
            if (other.get() > 0) {
                log.push('effect3')
            }
        });

        try {
            const firstErrors  = [],
                  secondErrors = [];

            EffectManager.pause();
            trigger.set(1);
            EffectManager.resume(firstErrors);

            expect(firstErrors).toEqual([boom]);
            expect(log).toEqual(['effect1']);
            expect(EffectManager.pauseCounter).toBe(1);
            expect([...EffectManager.queuedEffects]).toEqual([effect2, effect3]);

            heldPause = false;
            EffectManager.resume(secondErrors);

            expect(secondErrors).toEqual([]);
            expect(log).toEqual(['effect1', 'effect2', 'effect3']);
            expect(EffectManager.pauseCounter).toBe(0);
            expect(EffectManager.queuedEffects.size).toBe(0);
            expect(EffectManager.pendingFlushes).toHaveLength(0)
        } finally {
            if (heldPause) {
                EffectManager.resume()
            }

            effect1.destroy();
            effect2.destroy();
            effect3.destroy()
        }
    });
});
