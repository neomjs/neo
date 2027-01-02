import Neo  from '../Neo.mjs';
import Base from './Base.mjs';

/**
 * @summary The Task worker can get filled with custom remote methods as needed.
 *
 * The Task worker can get filled with custom remote methods as needed.
 * To activate it, set useTaskWorker to true inside your neo-config.json and add a task.mjs file as the entry point.
 * @class Neo.worker.Task
 * @extends Neo.worker.Base
 * @singleton
 */
class Task extends Base {
    static config = {
        /**
         * @member {String} className='Neo.worker.Task'
         * @protected
         */
        className: 'Neo.worker.Task',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @member {String} workerId='task'
     * @protected
     */
    workerId = 'task'

    /**
     *
     */
    afterConnect() {
        let me             = this,
            channel        = new MessageChannel(),
            {port1, port2} = channel;

        port1.onmessage = me.onMessage.bind(me);

        me.sendMessage('app', {action: 'registerPort', transfer: port2}, [port2]);

        me.channelPorts.app = port1
    }

    /**
     * @summary Registers `Neo.config` on the originating SharedWorker port and boots the app's `task.mjs` entry point.
     * @param {Object} msg          The incoming message object.
     * @param {Object} [sourcePort] Exact SharedWorker port entry which delivered the message.
     */
    onRegisterNeoConfig(msg, sourcePort) {
        super.onRegisterNeoConfig(msg, sourcePort);

        let path = Neo.config.appPath;

        if (path.endsWith('.mjs')) {
            path = path.slice(0, -8); // removing "/app.mjs"
        }

        import(
            /* webpackInclude: /(?:apps|examples|src)\/.*task\.mjs$/ */
            /* webpackExclude: /(?:\/|\\)(buildScripts|dist|node_modules(?:\/|\\)(?!neo\.mjs)|ai(?:\/|\\)|\.claude(?:\/|\\)|server\.mjs|test(?:\/|\\)|System Volume Information|\$RECYCLE\.BIN)/ */
            /* webpackMode: "lazy" */
            `../../${path}/task.mjs`
        ).then(module => {
            module.onStart()
        })
    }
}

export default Neo.setupClass(Task);
