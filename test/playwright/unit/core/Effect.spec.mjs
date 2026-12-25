import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'CoreEffectTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Effect         from '../../../../src/core/Effect.mjs';
import EffectManager  from '../../../../src/core/EffectManager.mjs';
import Config         from '../../../../src/core/Config.mjs';

test.describe('Neo.core.Effect', () => {
    test('EffectManager should manage active effects', () => {
        const effect1 = new Effect(() => {});
        const effect2 = new Effect(() => {});

        expect(EffectManager.getActiveEffect()).toBe(undefined);

        EffectManager.push(effect1);
        expect(EffectManager.getActiveEffect()).toBe(effect1);

        EffectManager.push(effect2);
        expect(EffectManager.getActiveEffect()).toBe(effect2);

        EffectManager.pop();
        expect(EffectManager.getActiveEffect()).toBe(effect1);

        EffectManager.pop();
        expect(EffectManager.getActiveEffect()).toBe(undefined);

        effect1.destroy();
        effect2.destroy();
    });

    test('Effect should run its function and track dependencies', () => {
        let runCount = 0;
        let sum = 0;
        const configA = new Config(1);
        const configB = new Config(10);

        expect(configA).toBe(configA);
        expect(configB).toBe(configB);
        expect(configA).not.toBe(configB);

        const effect = new Effect(() => {
            runCount++;
            sum = configA.get() + configB.get();
        });

        expect(runCount).toBe(1);
        expect(effect.dependencies.size).toBe(2);
        expect(sum).toBe(11);

        // Change a dependency, effect should re-run
        configA.set(2);
        expect(runCount).toBe(2);
        expect(sum).toBe(12);

        // Change another dependency, effect should re-run
        configB.set(20);
        expect(runCount).toBe(3);
        expect(sum).toBe(22);

        // Change a dependency to the same value, effect should not re-run
        configA.set(2);
        expect(runCount).toBe(3);
        expect(sum).toBe(22);

        effect.destroy();
        expect(effect.isDestroyed).toBe(true);
        expect(effect.dependencies.size).toBe(0);

        // Changing config after effect is destroyed should not re-run effect
        configA.set(3);
        expect(runCount).toBe(3);
        expect(sum).toBe(22);
    });

    test('Effect should clean up old dependencies on re-run', () => {
        let runCount = 0;
        const configX = new Config('X');
        const configY = new Config('Y');

        // Initial effect: depends on configX
        const effect = new Effect(() => {
            runCount++;
            expect(configX.get()).toBe('X');
        });

        expect(runCount).toBe(1);
        expect(effect.dependencies.size).toBe(1);

        // --- Transition to configY dependency ---
        // Reassign the effect's function to depend on configY
        effect.fn = () => {
            runCount++;

            if (runCount === 2) {
                expect(configY.get()).toBe('Y');
            }

            if (runCount === 3) {
                expect(configY.get()).toBe('Y_new');
            }

            else if (runCount === 4) {
                expect(configY.get()).toBe('Y_final');
            }
        };

        expect(runCount).toBe(2);

        // Changing the config value will trigger a re-run.
        configY.set('Y_new');

        expect(runCount).toBe(3);
        expect(effect.dependencies.size).toBe(1);

        // Change configX: should NOT trigger the effect (old dependency cleaned up)
        configX.set('X_new');
        expect(runCount).toBe(3);

        // Change configY: should trigger the effect (new dependency)
        configY.set('Y_final');
        expect(runCount).toBe(4);

        effect.destroy();
    });

    test('A nested Effect run keeps an outer pauseTracking() region untracked', () => {
        let   runCount  = 0;
        const tracked   = new Config(1);
        const untracked = new Config(1);

        const effect = new Effect(() => {
            runCount++;
            tracked.get();

            EffectManager.pauseTracking();

            try {
                // Effect.run() pairs pauseTracking() and resumeTracking() around its own state
                new Effect(() => {}).destroy();
                untracked.get()
            } finally {
                EffectManager.resumeTracking()
            }
        });

        expect(effect.dependencies.size).toBe(1);

        untracked.set(2);
        expect(runCount, 'a read inside the region is no dependency').toBe(1);

        tracked.set(2);
        expect(runCount).toBe(2);
        expect(EffectManager.isTrackingPaused).toBe(false);

        effect.destroy();
    });

    test('An Effect that runs inside a pauseTracking() region still tracks its own reads', () => {
        let runCount = 0;
        let effect;
        const config = new Config(1);

        EffectManager.pauseTracking();

        try {
            effect = new Effect(() => {
                runCount++;
                config.get()
            })
        } finally {
            EffectManager.resumeTracking()
        }

        expect(effect.dependencies.size).toBe(1);

        config.set(2);
        expect(runCount).toBe(2);

        effect.destroy();
    });

    test('An unmatched resumeTracking() leaves the next pause intact', () => {
        EffectManager.resumeTracking();
        expect(EffectManager.isTrackingPaused).toBe(false);

        EffectManager.pauseTracking();
        expect(EffectManager.isTrackingPaused).toBe(true);

        EffectManager.resumeTracking();
        expect(EffectManager.isTrackingPaused).toBe(false);
    });

    test('A throwing isRunning subscriber restores trackingPauseCounter and leaves the effect reusable', () => {
        const config = new Config(1);
        let   runs   = 0,
              throwOn    = 'start',
              probeRuns  = 0;

        const effect = new Effect({
            fn: () => {
                runs++;
                config.get()
            },
            lazy      : true,
            subscriber: {
                id: 'throwing-is-running-sub',
                fn: value => {
                    if (throwOn === 'start' && value === true) {
                        throw new Error('isRunning start boom')
                    }
                    if (throwOn === 'end' && value === false) {
                        throw new Error('isRunning end boom')
                    }
                }
            }
        });

        try {
            expect(() => effect.run()).toThrow('isRunning start boom');
            expect(EffectManager.isTrackingPaused).toBe(false);
            expect(EffectManager.getActiveEffect()).toBeUndefined();
            expect(effect.isRunning.get()).toBe(false);
            expect(runs).toBe(0);

            throwOn = 'end';
            expect(() => effect.run()).toThrow('isRunning end boom');
            expect(EffectManager.isTrackingPaused).toBe(false);
            expect(EffectManager.getActiveEffect()).toBeUndefined();
            expect(effect.isRunning.get()).toBe(false);
            expect(runs).toBe(1);

            throwOn = null;
            config.set(2);
            expect(runs).toBe(2);

            const probe = new Effect(() => {
                probeRuns++;
                config.get()
            });

            expect(probe.dependencies.size).toBe(1);
            config.set(3);
            expect(probeRuns).toBe(2);
            expect(runs).toBe(3);

            probe.destroy()
        } finally {
            effect.destroy()
        }
    });

    test('addDependency subscribes using effect.run and scope without allocating a per-read bound closure', () => {
        const config            = new Config('initial'),
              subscribeCalls    = [],
              originalSubscribe = config.subscribe.bind(config);

        config.subscribe = options => {
            subscribeCalls.push(options);
            return originalSubscribe(options)
        };

        let runs = 0;

        const effect = new Effect(() => {
            runs++;
            config.get()
        });

        try {
            expect(runs).toBe(1);
            expect(subscribeCalls).toHaveLength(1);
            expect(subscribeCalls[0].fn).toBe(effect.run);
            expect(subscribeCalls[0].scope).toBe(effect);
            expect(subscribeCalls[0].id).toBe(effect.id);

            config.set('updated');
            expect(runs).toBe(2);
            expect(subscribeCalls).toHaveLength(2);
            expect(subscribeCalls[1].fn).toBe(effect.run);
            expect(subscribeCalls[1].scope).toBe(effect)
        } finally {
            effect.destroy()
        }

        config.set('after-destroy');
        expect(runs).toBe(2);
    });

    test('destroy() dequeues a pending effect, clears _fn, and detaches isRunning subscribers', () => {
        const config = new Config(1);
        let   runs   = 0,
              subscriberCalls = 0;

        const effect = new Effect({
            fn: () => {
                runs++;
                config.get()
            },
            subscriber: {
                id: 'destroy-cleanup-sub',
                fn: () => {
                    subscriberCalls++
                }
            }
        });

        expect(runs).toBe(1);
        expect(subscriberCalls).toBe(2); // true -> false

        EffectManager.pause();

        try {
            config.set(2);
            expect(EffectManager.queuedEffects.has(effect)).toBe(true);

            effect.destroy();

            expect(EffectManager.queuedEffects.has(effect)).toBe(false);
            expect(effect._fn).toBeNull();
            expect(effect.fn).toBeNull();
            expect(effect.isDestroyed).toBe(true)
        } finally {
            EffectManager.resume()
        }

        expect(runs).toBe(1);

        // Detaching isRunning subscribers ensures external writes to isRunning invoke nothing
        effect.isRunning.set(true);
        expect(subscriberCalls).toBe(2);
    });

    test('run() dequeues itself so an unbatched synchronous run during flush does not replay', () => {
        const cfg1 = new Config(1),
              cfg2 = new Config(10),
              seen = [];

        const effectA = new Effect(() => {
            const value = cfg1.get();
            cfg2.set(value * 10)
        });

        const effectB = new Effect(() => {
            seen.push([cfg1.get(), cfg2.get()])
        });

        try {
            seen.length = 0;

            EffectManager.pause();
            try {
                cfg1.set(2)
            } finally {
                EffectManager.resume()
            }

            expect(seen).toEqual([[2, 20]])
        } finally {
            effectA.destroy();
            effectB.destroy()
        }
    });
});
