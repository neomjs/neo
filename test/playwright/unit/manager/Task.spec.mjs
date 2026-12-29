import {setup} from '../../setup.mjs';

setup();

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import TaskManager    from '../../../../src/manager/Task.mjs';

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

    test('an error inside an interval tick reaches onError and stops the interval', async () => {
        const errors = [];
        const states = [];
        let   calls  = 0;
        let   task;

        ids.push('task-error');

        task = TaskManager.start({
            id      : 'task-error',
            interval: 5,
            onError : error => {
                errors.push(error);
                states.push({isRunning: task.isRunning, runner: task.runner})
            },
            run     : () => {
                calls++;
                throw new Error('tick boom')
            }
        });

        await expect.poll(() => errors.length).toBe(1);

        expect(errors[0].message).toBe('tick boom');
        // The task is already stopped before onError runs.
        expect(states).toEqual([{isRunning: false, runner: null}]);
        expect(task.isRunning).toBe(false);
        expect(task.runner).toBe(null);

        await wait(30);
        expect(calls).toBe(1)
    });

    test('a throwing onError still leaves no active interval', async () => {
        let calls = 0;

        ids.push('task-onerror-throw');

        const task = TaskManager.createTask({
            id      : 'task-onerror-throw',
            interval: 5,
            onError : () => {
                throw new Error('onError boom')
            },
            run     : () => {
                calls++;
                throw new Error('tick boom')
            }
        });

        TaskManager.run(task.id);
        expect(task.isRunning).toBe(true);

        expect(() => TaskManager.executeTask(task)).toThrow('onError boom');

        expect(task.isRunning).toBe(false);
        expect(task.runner).toBe(null);

        const seen = calls;

        await wait(30);
        expect(calls).toBe(seen)
    });

    test('an error on runOnStart reaches onError and schedules no interval', async () => {
        const errors = [];
        let   calls  = 0;

        ids.push('task-start-error');

        const task = TaskManager.start({
            id      : 'task-start-error',
            interval: 5,
            onError : error => errors.push(error),
            run     : () => {
                calls++;
                throw new Error('start boom')
            },
            runOnStart: true
        });

        expect(errors.map(error => error.message)).toEqual(['start boom']);
        expect(calls).toBe(1);
        expect(task.isRunning).toBe(false);
        expect(task.runner).toBe(null);

        await wait(30);
        expect(calls).toBe(1)
    });

    test('runOnStart with repeat: 1 runs once and schedules no interval', async () => {
        let calls = 0;

        ids.push('task-once');

        const task = TaskManager.start({
            id        : 'task-once',
            interval  : 5,
            repeat    : 1,
            run       : () => calls++,
            runOnStart: true
        });

        expect(calls).toBe(1);
        expect(task.isRunning).toBe(false);
        expect(task.runner).toBe(null);

        await wait(30);
        expect(calls).toBe(1)
    });

    test('unknown task ids do not throw a TypeError', () => {
        expect(TaskManager.start('task-unknown')).toBe(null);
        expect(TaskManager.run('task-unknown')).toBe(null);
        expect(TaskManager.stop('task-unknown')).toBeUndefined()
    });

    test('run() returns the task on success', () => {
        ids.push('task-return');

        const task = TaskManager.createTask({
            id      : 'task-return',
            interval: 5,
            run     : Neo.emptyFn
        });

        expect(TaskManager.run(task.id)).toBe(task);
        TaskManager.stop(task.id)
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
    })
});
