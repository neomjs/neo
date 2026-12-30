import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import Watcher   from './Watcher.mjs';

/**
 * @summary The worker places: the App Worker, the Canvas Worker and the main thread, with a short light
 * travelling from the sender to the receiver for each message the App Worker sees.
 * @class Neo.examples.worker.insideNeo.WorkerRail
 * @extends Neo.container.Base
 */
class WorkerRail extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WorkerRail'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WorkerRail',
        /**
         * @member {Object} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cls: ['inside-neo-workers']}
    }

    /**
     * Active message lights by route key, `app->canvas`.
     * @member {Object} pulses={}
     * @protected
     */
    pulses = {}

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        Watcher.on('messages', this.onMessages, this)
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        Watcher.un('messages', this.onMessages, this);
        super.destroy(...args)
    }

    /**
     * @param {Object[]} messages Messages seen since the last batch
     * @protected
     */
    onMessages({messages}) {
        let me   = this,
            seen = false;

        messages.forEach(({destination, origin}) => {
            let from = me.placeOf(origin),
                to   = me.placeOf(destination);

            if (!from || !to || from === to) {
                return
            }

            let key = `${from}->${to}`;

            seen = true;
            clearTimeout(me.pulses[key]?.timer);
            me.pulses[key] = {from, key, timer: setTimeout(() => {
                if (!me.isDestroyed && me.pulses[key]) {
                    delete me.pulses[key];
                    me.renderPulses()
                }
            }, 520), to}
        });

        seen && me.renderPulses()
    }

    /**
     * @param {String} worker
     * @returns {String|null}
     * @protected
     */
    placeOf(worker) {
        return {
            app   : 'app',
            canvas: 'canvas',
            data  : 'app',
            main  : 'main',
            vdom  : 'app'
        }[worker] || null
    }

    /**
     * @summary Renders the places and the lights currently travelling.
     * @protected
     */
    renderPulses() {
        let me    = this,
            places = [
                {id: 'app',    label: 'App Worker'},
                {id: 'canvas', label: 'Canvas Worker'},
                {id: 'main',   label: 'Main thread'}
            ],
            pulses = Object.values(me.pulses);

        me.vdom = {
            cls: ['inside-neo-workers'],
            cn : [
                ...places.map(place => ({
                    cls  : ['inside-neo-worker-place', `inside-neo-worker-${place.id}`],
                    cn   : [{cls: ['inside-neo-worker-dot']}, {tag: 'span', cls: ['inside-neo-worker-name'], text: place.label}],
                    'data-worker': place.id
                })),
                ...pulses.map(({from, key, to}) => ({
                    cls : ['inside-neo-worker-pulse', `inside-neo-pulse-${from}`, `inside-neo-pulse-to-${to}`],
                    'data-pulse': key
                }))
            ]
        };
        me.update()
    }
}

export default Neo.setupClass(WorkerRail);
