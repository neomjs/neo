import {setup} from '../../setup.mjs';

setup();

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import TaskManager    from '../../../../src/manager/Task.mjs';

/**
 * Tracks live setInterval handles created while fn() executes and guarantees cleanup,
 * so a spec can prove no zombie interval survives a stopped task.
 * @param {Function} fn
 * @returns {Promise<void>}
 */
async function withIntervalTracker(fn) {
    const
        originalSetInterval   = globalThis.setInterval,
        originalClearInterval = globalThis.clearInterval,
        liveIntervals         = new Set();

    globalThis.setInterval = (...args) => {
        const id = originalSetInterval(...args);
        liveIntervals.add(id);
        return id
    };

    globalThis.clearInterval = id => {
        liveIntervals.delete(id);
        return originalClearInterval(id)
    };

    try {
        await fn(liveIntervals)
    } finally {
        for (const id of liveIntervals) {
            originalClearInterval(id)
        }
        globalThis.setInterval   = originalSetInterval;
        globalThis.clearInterval = originalClearInterval
    }
}

/**
 * @summary Verifies that `Neo.manager.Task` stops all of its tasks and calls `run` in the scope of a task.
 */
test.describe('Neo.manager.Task', () => {
    let ids = [];

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

    /**
     * @summary Starts a task which counts its ticks.
     * @param {String} id
     * @returns {Object} The counter of the task
     */
    function startCounter(id) {
        const counter = {ticks: 0};

        ids.push(id);
        TaskManager.start({id, interval: 5, run: () => counter.ticks++});

        return counter
    }

    test.afterEach(() => {
        ids.forEach(id => TaskManager.get(id) && TaskManager.stop(id, true));
        ids = []
    });

    test('stopAll() stops every running task and keeps the items', async () => {
        const counters = ['task-stop-a', 'task-stop-b', 'task-stop-c'].map(startCounter);

        await expect.poll(() => counters.every(counter => counter.ticks > 0)).toBe(true);

        TaskManager.stopAll();

        for (const id of ids) {
            expect(TaskManager.get(id)?.isRunning, id).toBe(false)
        }

        const ticks = counters.map(counter => counter.ticks);

        await wait(30);
        expect(counters.map(counter => counter.ticks)).toEqual(ticks)
    });

    test('stopAll(true) also removes them', async () => {
        const counters = ['task-remove-a', 'task-remove-b', 'task-remove-c'].map(startCounter);

        await expect.poll(() => counters.every(counter => counter.ticks > 0)).toBe(true);

        TaskManager.stopAll(true);

        for (const id of ids) {
            expect(TaskManager.get(id), id).toBeFalsy()
        }

        const ticks = counters.map(counter => counter.ticks);

        await wait(30);
        expect(counters.map(counter => counter.ticks)).toEqual(ticks)
    });

    test('a task removed while running can be started again', async () => {
        const counter = startCounter('task-restart'),
              task    = TaskManager.get('task-restart');

        TaskManager.stop('task-restart', true);
        expect(task.isRunning).toBe(false);

        TaskManager.start(task);
        await expect.poll(() => counter.ticks).toBeGreaterThan(0)
    });

    test('a removed task gets its own arguments and one count after each new start', async () => {
        const calls = [];

        let task = TaskManager.start({
            addCountToArgs: true,
            args          : ['A'],
            id            : 'task-count',
            interval      : 5,
            run           : (...args) => calls.push(args)
        });

        ids.push('task-count');

        for (const remove of [() => TaskManager.stop('task-count', true), () => TaskManager.stopAll(true)]) {
            await expect.poll(() => calls.length).toBeGreaterThan(1);
            expect(calls.slice(0, 2)).toEqual([['A', 1], ['A', 2]]);

            remove();
            calls.length = 0;
            task = TaskManager.start(task)
        }

        await expect.poll(() => calls.length).toBeGreaterThan(1);
        expect(calls.slice(0, 2)).toEqual([['A', 1], ['A', 2]])
    });

    test('the count numbers every call, the one on start and the last one too', async () => {
        const counts = [];

        ids.push('task-repeat');

        TaskManager.start({
            addCountToArgs: true,
            id            : 'task-repeat',
            interval      : 5,
            repeat        : 3,
            run           : count => counts.push(count),
            runOnStart    : true
        });

        await expect.poll(() => TaskManager.get('task-repeat').isRunning).toBe(false);
        expect(counts).toEqual([1, 2, 3])
    });

    test('removing while iterating does not skip a task', () => {
        for (let i = 0; i < 5; i++) {
            ids.push(TaskManager.createTask({id: `task-skip-${i}`, interval: 5, run: Neo.emptyFn}).id)
        }

        TaskManager.stopAll(true);

        expect(TaskManager.getCount()).toBe(0)
    });

    test('a task\'s scope is `this` inside run', async () => {
        const scope = {name: 'owner'},
              seen  = [];

        ids.push('task-scope');

        TaskManager.start({
            id        : 'task-scope',
            interval  : 5,
            runOnStart: true,
            scope,

            run() {
                seen.push(this)
            }
        });

        // The first call comes from `runOnStart`, the later ones from the interval
        await expect.poll(() => seen.length).toBeGreaterThan(1);

        expect(seen[0]).toBe(scope);
        expect(seen[1]).toBe(scope)
    });

    test('unknown task ids do not throw on start(), run() and stop()', () => {
        expect(() => TaskManager.start('unknown-id')).not.toThrow();
        expect(() => TaskManager.run('unknown-id')).not.toThrow();
        expect(() => TaskManager.stop('unknown-id')).not.toThrow();
        expect(() => TaskManager.stop('unknown-id', true)).not.toThrow()
    });

    test('a runOnStart error invokes onError and schedules no interval', async () => {
        await withIntervalTracker(async liveIntervals => {
            const
                errors = [],
                calls  = [],
                id     = 'task-onstart-error';

            ids.push(id);

            TaskManager.start({
                id,
                interval  : 20,
                runOnStart: true,
                run       : () => {
                    calls.push('run');
                    throw new Error('onstart boom')
                },
                onError: err => errors.push(err)
            });

            await wait(60);

            expect(calls).toEqual(['run']);
            expect(errors.length).toBe(1);
            expect(errors[0].message).toBe('onstart boom');
            expect(TaskManager.get(id).isRunning).toBe(false);
            expect(liveIntervals.size).toBe(0)
        })
    });

    test('an error on an interval tick invokes onError, clears the interval and fires no further ticks', async () => {
        await withIntervalTracker(async liveIntervals => {
            const
                errors = [],
                calls  = [],
                id     = 'task-tick-error';

            ids.push(id);

            TaskManager.start({
                id,
                interval: 20,
                run     : () => {
                    calls.push('tick');
                    throw new Error('tick boom')
                },
                onError: err => errors.push(err)
            });

            await wait(120);

            expect(calls).toEqual(['tick']);
            expect(errors.length).toBe(1);
            expect(errors[0].message).toBe('tick boom');
            expect(TaskManager.get(id).isRunning).toBe(false);
            expect(liveIntervals.size).toBe(0)
        })
    });

    test('runOnStart with repeat: 1 runs exactly once and schedules no interval', async () => {
        await withIntervalTracker(async liveIntervals => {
            const
                calls = [],
                id    = 'task-onstart-repeat-1';

            ids.push(id);

            const task = TaskManager.start({
                id,
                interval  : 15,
                runOnStart: true,
                repeat    : 1,
                run       : () => calls.push('run')
            });

            await wait(70);

            expect(calls).toEqual(['run']);
            expect(task.isRunning).toBe(false);
            expect(liveIntervals.size).toBe(0)
        })
    })
});
