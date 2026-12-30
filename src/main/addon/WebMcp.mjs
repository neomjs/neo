import Base from './Base.mjs';

const reads = ['get_component_tree', 'inspect_store', 'list_stores', 'query_component'];

/**
 * @summary Registers the App worker's admitted tools for one document on `document.modelContext`.
 *
 * The worker owns application scope, input schemas, writer identity and result projection. Main binds each
 * browser callback to the name and visit that created it. The browser never supplies routing information.
 * @class Neo.main.addon.WebMcp
 * @extends Neo.main.addon.Base
 */
class WebMcp extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.WebMcp'
         * @protected
         */
        className: 'Neo.main.addon.WebMcp',
        /**
         * @member {Boolean} preloadFilesDelay=false
         * @protected
         */
        preloadFilesDelay: false,
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {app: ['register', 'unregister']}
    }

    /** @member {AbortController|null} lifetime=null Page listeners survive a return from the back-forward cache. */
    lifetime = null
    /** @member {Boolean} opened=false Whether the worker may offer this page a registration. */
    opened = false
    /** @member {Object|null} registration=null The current visit, including any registrations still settling. */
    registration = null

    /**
     * @summary Close the visit before a late browser call or worker reply can reach another visit.
     * @protected
     */
    close() {
        let me = this, {visitId} = me.registration || {}, {Manager} = Neo.worker;

        if (me.opened) {
            me.opened = false;
            me.unregister({windowId: Manager.windowId, visitId});
            Manager.sendMessage('app', {action: 'webMcp', phase: 'close', windowId: Manager.windowId, visitId})
        }
    }

    /**
     * @summary Release this document's registration and detach its lifecycle listeners.
     * @param {...*} args
     */
    destroy(...args) {
        this.close();
        this.lifetime?.abort();
        super.destroy(...args)
    }

    /**
     * @summary Pass browser input as data only. The worker validates the arguments and projects complete entries.
     * @param {Object} request
     * @param {Object} request.input Tool arguments
     * @param {String} request.name Registered name
     * @param {Object} request.registration Registration captured by the browser callback
     * @returns {Promise<String>} A bounded JSON reply
     * @protected
     */
    async execute({input, name, registration}) {
        let me = this, {Manager} = Neo.worker;

        if (!registration?.ready || me.registration !== registration || !Neo.isObject(input)) {
            return '{"error":"Invalid request"}'
        }

        try {
            let result = await Manager.promiseMessage('app', {
                action: 'webMcp', phase: 'execute', windowId: Manager.windowId, visitId: registration.visitId, name, input
            });

            if (me.registration === registration) {
                if (typeof result === 'string') {
                    if (result.length > 1500) return '{"error":"Result too large"}';
                    result = JSON.parse(result)
                }

                if (Neo.isObject(result)) {
                    let json = JSON.stringify(result);
                    return json.length <= 1500 ? json : '{"error":"Result too large"}'
                }
            }
        } catch {
            // A rejected remote may contain internal details. Keep those out of the browser reply.
        }

        return '{"error":"Tool unavailable"}'
    }

    /**
     * @summary Announce this page after Main and its addon remotes are ready, and again on a cache restore.
     * @protected
     */
    open() {
        let me = this, {Manager} = Neo.worker;

        if (me.opened || me.isDestroyed || me.isDestroying || !['read', 'write'].includes(Neo.config.webMcp) ||
            typeof document.modelContext?.registerTool !== 'function') return;

        if (!me.lifetime) {
            me.lifetime = new AbortController();
            let {signal} = me.lifetime;

            window.addEventListener('pagehide', () => me.close(), {signal});
            window.addEventListener('pageshow', event => event.persisted && me.open(), {signal})
        }

        me.opened = true;
        Manager.sendMessage('app', {action: 'webMcp', phase: 'open', windowId: Manager.windowId})
    }

    /**
     * @summary Install the approved descriptors as one set. A duplicate name rolls back only this attempt.
     * @param {Object} data
     * @param {Object[]} data.tools Tool metadata from the App worker
     * @param {String} data.visitId Worker-owned visit
     * @param {String} data.windowId Destination document
     * @returns {Promise<Boolean>}
     * @protected
     */
    async register({tools, visitId, windowId}) {
        let me = this, mode = Neo.config.webMcp;

        if (!me.opened || windowId !== Neo.worker.Manager.windowId || typeof visitId !== 'string' || !visitId ||
            !['read', 'write'].includes(mode) || !Array.isArray(tools) || !tools.length) return false;
        if (me.registration) return me.registration.visitId === visitId && me.registration.ready;

        let controller = new AbortController(), registration = me.registration = {controller, ready: false, visitId};

        try {
            for (let {annotations, description, inputSchema, name} of tools) {
                let readOnlyHint = reads.includes(name);

                if (!readOnlyHint && (mode !== 'write' || !['create_instance', 'remove_component', 'set_instance_properties', 'undo', 'redo'].includes(name)) ||
                    typeof description !== 'string' || !description || description.length > 500 || !Neo.isObject(inputSchema)) {
                    return false
                }

                await document.modelContext.registerTool({
                    name, description, inputSchema,
                    annotations: {readOnlyHint, untrustedContentHint: name === 'inspect_store' || annotations?.untrustedContentHint === true},
                    execute    : input => me.execute({input, name, registration})
                }, {signal: controller.signal});

                if (me.registration !== registration) return false
            }

            registration.ready = true;
            return true
        } catch {
            return false
        } finally {
            if (!registration.ready && me.registration === registration) me.unregister({visitId, windowId})
        }
    }

    /**
     * @summary Retire only the named visit. A delayed teardown cannot remove a new visit's tools.
     * @param {Object} data
     * @param {String} data.visitId
     * @param {String} data.windowId
     * @returns {Boolean}
     * @protected
     */
    unregister({visitId, windowId}) {
        let {registration} = this;

        if (!registration || registration.visitId !== visitId || windowId !== Neo.worker.Manager.windowId) return false;

        this.registration = null;
        registration.controller.abort();
        return true
    }
}

export default Neo.setupClass(WebMcp);
