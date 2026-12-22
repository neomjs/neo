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
    })
});
