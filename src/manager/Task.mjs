import Manager from './Base.mjs';

/**
 * @summary Runs functions at an interval and keeps them in a register, so each can be stopped by its id.
 *
 * `start()` takes an object with `run`, `interval` and an optional `id`, and `stop()` takes the `id`.
 * {@link Neo.component.Carousel} uses it for autoplay.
 * @class Neo.manager.Task
 * @extends Neo.manager.Base
 * @singleton
 *
 * @example
 *     import TaskManager from '../../../node_modules/neo.mjs/src/manager/Task.mjs';
 *
 *     task = {
 *         args: [clockDom],           // arguments passed into the run fn
 *         addCountToArgs: true,       // adds the count to the arguments
 *         fireOnStart: false,         // run before the first interval
 *         id: 'clockcounter',         // id for the task or autocreated
 *         interval: 1000,             // in ms
 *         onError: () => {},      // runs in case an error occurred
 *         repeat: 10,                 // stopAfterTenTimes
 *         run(clock) {      // function to run
 *             clock.setHtml(new Date());
 *         },
 *         scope: this                 // scope of the function
 *     };
 *
 *     TaskManager.start(task); // or taskId if exists
 *     TaskManager.stop('clockcounter', remove); // false to not remove it from the TaskManager
 *     TaskManager.stopAll(remove);
 *
 *     TaskManager.createTask(task);
 *     TaskManager.remove(taskId);
 *
 *     TaskManager.run(taskId);
 *     TaskManager.get(taskId).repeat = 20;
 */
class Task extends Manager {
    static config = {
        /**
         * @member {String} className='Neo.manager.Task'
         * @protected
         */
        className: 'Neo.manager.Task',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Counts a call of a task and returns the arguments for it.
     * @param {Object} task
     * @returns {Array} The task's `args`, followed by the number of the call if `addCountToArgs` is set
     * @protected
     */
    countCall(task) {
        task.runCount++;

        return task.addCountToArgs ? [...task.args, task.runCount] : task.args
    }

    /**
     * Adds a task to collection.
     * Typically used via `start(task)`
     * @param {Object} task
     * @returns {Object}
     */
    createTask(task) {
        let me = this;

        if (!task.id) {
            task.id = Neo.core.IdGenerator.getId('task')
        }

        task = {
            args      : [],
            isRunning : false,
            onError   : Neo.emptyFn,
            runCount  : 0,
            runner    : null,
            runOnStart: false,
            ...task
        };

        task.scope && (task.run = task.run.bind(task.scope));

        me.register(task);

        return task
    }

    /**
     * Runs one call of a task. A throw inside `run` goes to `onError`, the task keeps no timer.
     * @param {Object} task
     * @returns {Boolean} `false` when `run` threw, so callers can stop the task
     * @protected
     */
    executeTask(task) {
        try {
            task.run(...this.countCall(task));
            return true
        } catch (taskError) {
            Neo.logError('[Neo.util.TaskManager] Error while running task ' + task.id);
            task.onError?.(taskError);
            return false
        }
    }

    /**
     * Removes a task from collection.
     * @param {String} taskId
     */
    removeTask(taskId) {
        this.unregister(taskId)
    }

    /**
     * Runs a task from collection.
     * @param {String} taskId
     * @returns {Object|null} The task, or `null` when the id is unknown
     */
    run(taskId) {
        let me   = this,
            task = me.get(taskId);

        if (!task) {
            Neo.logError('[Neo.util.TaskManager] You passed a taskId which does not exist: ' + taskId);
            return null
        }

        if (task.isRunning) {
            Neo.logError('[Neo.util.TaskManager] Task is already running');
            return task
        }

        let fn = (task) => {
            if (!me.executeTask(task)) {
                me.stop(task.id);
                return
            }

            if (task.repeat && task.runCount >= task.repeat) {
                me.stop(task.id)
            }
        };

        task.isRunning = true;

        try {
            task.runner = setInterval(fn, task.interval, task)
        } catch (taskError) {
            Neo.logError('[Neo.util.TaskManager] Error while running task ' + task.id);
            task.onError?.(taskError);
            me.stop(task.id)
        }
    }

    /**
     * Adds a task and runs it.
     * @param {Object|String} task or taskId
     * @returns {Object|null} The task, or `null` when the id is unknown
     */
    start(task) {
        let me = this;

        if (Neo.isString(task)) {
            let taskId = task;

            task = me.get(taskId);

            if (!task) {
                Neo.logError('[Neo.util.TaskManager] You passed a taskId which does not exist: ' + taskId);
                return null
            }
        } else if (!task.id || !me.get(task.id)) {
            task = me.createTask(task)
        }

        if (task.isRunning) {
            Neo.logError('[Neo.util.TaskManager] Task is already running');
            return task
        }

        if (task.runOnStart) {
            if (!me.executeTask(task)) {
                me.stop(task.id);
                return task
            }

            // `repeat: 1` with `runOnStart` is done already: no interval needed.
            if (task.repeat && task.runCount >= task.repeat) {
                me.stop(task.id);
                return task
            }
        }

        me.run(task.id);

        return task
    }

    /**
     * Stops a task and resets configs.
     * If remove is true it will remove the task from the collection
     * @param {String} taskId
     * @param {Boolean} remove
     */
    stop(taskId, remove) {
        let task = this.get(taskId);

        if (!task) {
            Neo.logError('[Neo.util.TaskManager] You passed a taskId which does not exist: ' + taskId);
            return
        }

        task.isRunning && clearInterval(task.runner);

        task.isRunning = false;
        task.runCount  = 0;
        task.runner    = null;

        remove && this.removeTask(task)
    }

    /**
     * Stops all running tasks from collection.
     * If remove is true, it will remove all tasks from Manager
     * @param {Boolean} remove
     */
    stopAll(remove) {
        // `items` is a copy, so removing a task does not skip the next one
        this.items.forEach(task => {
            this.stop(task.id, remove)
        })
    }
}

export default Neo.setupClass(Task);
