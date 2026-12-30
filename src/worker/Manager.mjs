import Base               from '../core/Base.mjs';
import CanvasGroups, {
    CANVAS_GROUP_STORAGE_KEY,
    CANVAS_WORKER_NAME_PREFIX
}                         from './CanvasGroups.mjs';
import DomAccess                  from '../main/DomAccess.mjs';
import DomEvents                  from '../main/DomEvents.mjs';
import {generateUUID}             from '../util/UUID.mjs';
import Message                    from './Message.mjs';
import Observable                 from '../core/Observable.mjs';
import RemoteMethodAccess         from './mixin/RemoteMethodAccess.mjs';
import {getWorkerGenerationQuery} from '../util/WorkerGeneration.mjs';

const NeoConfig   = Neo.config,
      useMjsFiles = NeoConfig.environment === 'development' || NeoConfig.environment === 'dist/esm';

// Using ?. since SWs do not exist for http (only https)
navigator.serviceWorker?.addEventListener('controllerchange', function() {
    window.location.reload()
}, {once: true});

/**
 * @summary Orchestrates the multi-threaded worker environment and handles message routing.
 *
 * This class is the central nervous system of the Neo.mjs runtime in the main thread. It is responsible for:
 * 1.  **Worker Creation:** Instantiating the App, Data, VDom, and other workers based on configuration.
 * 2.  **Message Routing:** Acting as the hub for inter-worker communication. While standard messages are routed
 *     via the main thread, this manager also facilitates the initial handshake to establish direct
 *     **MessageChannel** connections between workers (e.g., App <-> Canvas) for high-performance,
 *     bi-directional communication. In worker-based VDOM updates, Main receives the DOM write set;
 *     the VDom worker returns the VNode result to App directly.
 * 3.  **DOM Update Coordination:** intercepting VDOM update requests and synchronizing them with the
 *     browser's animation frame to ensure smooth rendering. This involves a complex promise-based
 *     mechanism to delay worker replies until the DOM changes are actually painted.
 * 4.  **Configuration Management:** synchronizing `Neo.config` changes across all threads.
 *
 * @class Neo.worker.Manager
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 * @mixes Neo.worker.mixin.RemoteMethodAccess
 * @singleton
 */
class Manager extends Base {
    static config = {
        /**
         * @member {String} className='Neo.worker.Manager'
         * @protected
         */
        className: 'Neo.worker.Manager',
        /**
         * @member {Number} activeWorkers=0
         * @protected
         */
        activeWorkers: 0,
        /**
         * @member {String[]} appNames=[]
         * @protected
         */
        appNames: [],
            /**
             * @member {Boolean} applicationLoaded=false
             * @protected
             */
            applicationLoaded: false,
            /**
             * @member {Boolean} constructedThreads=0
             * @protected
             */
            constructedThreads: 0,        /**
         * @member {String[]|Neo.core.Base[]|null} mixins=[Observable, RemoteMethodAccess]
         */
        mixins: [Observable, RemoteMethodAccess],
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app   : ['setNeoConfig', 'startWorker'],
            canvas: ['setNeoConfig'],
            data  : ['setNeoConfig'],
            task  : ['setNeoConfig'],
            vdom  : ['setNeoConfig']
        },
        /**
         * True in case the current browser supports window.SharedWorker.
         * @member {Boolean} sharedWorkersEnabled=false
         * @protected
         */
        sharedWorkersEnabled: false,
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * Internal flag to stop the worker communication in case their creation fails
         * @member {Boolean} stopCommunication=false
         * @protected
         */
        stopCommunication: false,
        /**
         * True in case the current browser supports window.Worker.
         * The Engine cannot run without web workers.
         * @member {Boolean} sharedWorkersEnabled=false
         * @protected
         */
        webWorkersEnabled: false,
        /**
         * Using the shared UUID helper for a unique window identifier
         * @member {String} windowId=window.__NEO_SSR__?.windowId||generateUUID()
         * @protected
         */
        windowId: window.__NEO_SSR__?.windowId || generateUUID(),
        /**
         * The `sessionStorage` key carrying this window's topology identity — `{groupId, workspaceKey,
         * generationToken}` — across page loads. Read once per worker registration and sent with the
         * config, so every window arrives in the App Worker already carrying what it is; `Neo.Main`
         * writes it on the worker's word and hands a staged popup its reserved slot under the same key.
         * @member {String} topologyIdentityStorageKey='neo-topology-identity'
         * @protected
         */
        topologyIdentityStorageKey: 'neo-topology-identity',
        /**
         * Contains the fileNames for the App, Data & Vdom workers
         * @member {Object} workers
         * @protected
         */
        workers: {
            app: {
                fileName: useMjsFiles ? 'App.mjs'    : 'appworker.js'
            },
            canvas: {
                fileName: useMjsFiles ? 'Canvas.mjs' : 'canvasworker.js'
            },
            data: {
                fileName: useMjsFiles ? 'Data.mjs'   : 'dataworker.js'
            },
            task: {
                fileName: useMjsFiles ? 'Task.mjs'   : 'taskworker.js'
            },
            vdom: {
                fileName: useMjsFiles ? 'VDom.mjs'   : 'vdomworker.js'
            }
        }
    }

    /**
     * navigator.serviceWorker.controller can be null in case we load a page for the first time
     * or in case of a force refresh.
     * See: https://www.w3.org/TR/service-workers/#navigator-service-worker-controller
     * Only in this case main.addon.ServiceWorker will store the active registration once ready here.
     * @member {ServiceWorker|null} serviceWorker=null
     */
    serviceWorker = null
    /**
     * @summary This window's canvas worker group, resolved once per boot by {@link #resolveCanvasGroup}.
     * @member {String|null} canvasGroup=null
     */
    canvasGroup = null
    /**
     * @member {Promise<String|null>|null} documentLock=null One acquisition shared by early and late worker ports.
     * @protected
     */
    documentLock = null

    /**
     * @summary Hold a unique lock until the document goes away. A denied or unavailable API leaves pagehide in charge.
     * @returns {Promise<String|null>} The name only after the browser has granted the lock
     * @protected
     */
    acquireDocumentLock() {
        return new Promise((resolve, reject) => {
            navigator.locks.request('neo-window-' + generateUUID(), lock => {
                resolve(lock.name);
                return new Promise(Neo.emptyFn)
            }).catch(reject)
        }).catch(() => null)
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        let me = this;

        me.promises = {};

        super.construct(config);

        me.detectFeatures();

        if (!Neo.insideWorker) {
            me.canvasGroup = me.resolveCanvasGroup();
            me.createWorkers()
        }

        if (navigator.serviceWorker) {
            // Bind the message handler globally to ensure even "unmanaged" apps (those not using the SW addon)
            // can receive critical recovery commands (like 'reloadWindow') from the Service Worker.
            //
            // CRITICAL: We must bind this even if Neo.config.useServiceWorker is false.
            // Scenario: User visits App A (uses SW), then navigates to App B (no SW). The SW from App A
            // *still controls* App B (if in scope). If App B hits a version mismatch (404), the SW will
            // send a 'reloadWindow' command. App B must be listening to execute this recovery command,
            // otherwise it will crash with a blank page.
            navigator.serviceWorker.onmessage = me.onWorkerMessage.bind(me);
            me.checkServiceWorkerVersion()
        }

        Neo.setGlobalConfig = me.setGlobalConfig.bind(me);
        Neo.workerId        = 'main';

        me.on({
            'message:addDomListener'   : {fn: DomEvents.addDomListener, scope: DomEvents},
            'message:readDom'          : {fn: DomAccess.onReadDom,      scope: DomAccess},
            'message:registerRemote'   : {fn: me.onRegisterRemote,      scope: me},
            'message:workerConstructed': {fn: me.onWorkerConstructed,   scope: me}
        })
    }

    /**
     * Sends a message to each worker defined inside the this.workers config.
     * Only sends to workers that are currently active and available.
     * @param {Object} msg             The message payload to broadcast.
     * @param {Object} [excludeOrigin] Optionally pass the origin realm name to exclude from the broadcast.
     */
    broadcast(msg, excludeOrigin) {
        let me = this;

        Object.keys(me.workers).forEach(name => {
            if (name !== excludeOrigin && me.getWorker(name)) {
                me.sendMessage(name, msg)
            }
        })
    }

    /**
     * Proactively checks if the controlling Service Worker's version matches the client's version.
     * This is the primary defense against "Zombie Apps" (stale client code running against a new Service Worker).
     *
     * If a mismatch is detected, it forces a hard reload to fetch fresh assets.
     * Includes a throttle mechanism (via sessionStorage) to prevent infinite reload loops in case of persistent mismatches.
     *
     * @returns {Promise<void>}
     */
    async checkServiceWorkerVersion() {
        if (navigator.serviceWorker?.controller) {
            let swVersion = await this.promiseMessage('service', {
                action: 'getVersion'
            });

            if (swVersion?.version && swVersion.version !== Neo.config.version) {
                this.reloadOnce(`Version Mismatch! Client: ${Neo.config.version}, SW: ${swVersion.version}. Reloading.`)
            }
        }
    }

    /**
     * Creates a web worker using the passed options as well as adding error & message event listeners.
     *
     * A build's worker URL carries its `buildId`: a shared worker is keyed by its URL and name, so a page of a new
     * build starts its own workers instead of joining those another tab of the previous build still runs. The name
     * stays as it is, since a canvas worker reads its group from it.
     *
     * The dev (source) mode has no build to key by, so it carries an opt-in `workerGeneration` instead: rotating it in
     * the app's `neo-config.json` and reloading one window starts a fresh shared worker generation for that window,
     * while the tabs still open keep theirs. See `getWorkerGenerationQuery` in `src/util/WorkerGeneration.mjs`.
     * @param {Object} opts
     * @returns {SharedWorker|Worker}
     */
    createWorker(opts) {
        let me            = this,
            {canvasGroup} = me,
            {fileName}    = opts,
            filePath      = (opts.basePath || Neo.config.workerBasePath) + fileName + getWorkerGenerationQuery(Neo.config),
            isCanvas      = opts === me.workers.canvas,
            name          = isCanvas ? CANVAS_WORKER_NAME_PREFIX + canvasGroup : `neomjs-${fileName.substring(0, fileName.indexOf('.')).toLowerCase()}-worker`,
            isShared      = me.sharedWorkersEnabled && NeoConfig.useSharedWorkers && !(isCanvas && me.usesDedicatedCanvasWorker),
            cls           = isShared ? SharedWorker : Worker,
            worker;

        // The app worker must know this window's group before the canvas worker can register anything with it
        isCanvas && me.sendMessage('app', {action: 'registerCanvasGroup', group: canvasGroup});

        worker = new cls(filePath, {name, type: 'module'});

        (isShared ? worker.port : worker).onmessage = me.onWorkerMessage.bind(me);
        (isShared ? worker.port : worker).onerror   = me.onWorkerError  .bind(me);

        // `error` on the worker object is the only programmatic signal that a canvas worker failed to load or
        // parse; the app worker fails the group's waits instead of letting them run into the silent-start bound
        isCanvas && worker.addEventListener('error', () => {
            me.sendMessage('app', {action: 'canvasStartFailed', group: canvasGroup})
        });
        if (opts === me.workers.vdom) {
            worker.addEventListener('error', () => me.sendMessage('app', {action: 'vdomWorkerFailed', windowId: me.windowId}))
        }

        me.activeWorkers++;

        return worker
    }

    /**
     * @summary Instantiates the configured worker threads.
     *
     * This method reads the `Neo.config` to determine which workers to create (App, Data, VDom, etc.)
     * and whether to use `Worker` or `SharedWorker`. It injects the initial configuration and environment
     * data (like window ID) into each worker upon creation. The URL payload keeps the effective
     * document base beside its location, so workspace connections honor the page's base element.
     */
    createWorkers() {
        let me             = this,
            config         = Neo.clone(NeoConfig, true),
            {href, search} = location,
            {windowId}     = me,
            route          = DomEvents.getRouteConfig(windowId),
            ssrData        = window.__NEO_SSR__,
            key, value;

        // remove configs which are not relevant for the workers scope
        delete config.cesiumJsToken;

        // pass the initial route as Neo.configs
        if (route) {
            config.hash = route
        }

        config.url = {base: document.baseURI, href, search};

        for ([key, value] of Object.entries(me.workers)) {
            if (key === 'canvas' && !config.useCanvasWorker ||
                key === 'task'   && !config.useTaskWorker   ||
                key === 'vdom'   && !config.useVdomWorker
            ) {
                continue
            }

            try {
                value.worker = me.createWorker(value)
            } catch (e) {
                document.body.innerHTML = e;
                me.stopCommunication = true;
                break
            }

            let workerConfig = {...config, topologyIdentity: me.readTopologyIdentity(), windowId};

            if (ssrData && key === 'app') {
                Object.assign(workerConfig, {
                    cssMap: ssrData.cssMap,
                    useSSR: true,
                    vnode : ssrData.vnode
                });

                if (ssrData.hash) {
                    workerConfig.hash = ssrData.hash;
                }
            }

            me.sendMessage(key, {
                action: 'registerNeoConfig',
                data  : workerConfig,
                ...(key === 'app' && globalThis.neoDevRefresh ? {devRefresh: true} : {})
            })
        }
    }

    /**
     * @summary Records boot-time browser facts (pixel ratio, input, theme, motion, viewport width) in
     * `NeoConfig` before workers start, so apps resolve environment-dependent state synchronously.
     */
    detectFeatures() {
        let me = this;

        NeoConfig.devicePixelRatio = window.devicePixelRatio || 1;
        NeoConfig.hasMouseEvents   = matchMedia('(pointer:fine)').matches;
        // Sampled before workers start: an app's first ResizeObserver report lands after its first
        // paint, so this seed lets responsive state resolve before render. `clientWidth` excludes a
        // root scrollbar, matching what a body-filling viewport element measures.
        NeoConfig.viewportWidth    = document.documentElement.clientWidth || window.innerWidth;
        NeoConfig.hasTouchEvents   = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
        NeoConfig.prefersDarkTheme = matchMedia('(prefers-color-scheme: dark)').matches;

        if (NeoConfig.themeStorageKey) {
            try {
                NeoConfig.storedTheme = localStorage.getItem(NeoConfig.themeStorageKey)
            } catch {
                NeoConfig.storedTheme = null
            }
        }

        // A worker's own motion clock cannot read CSS synchronously, so the preference reaches it live
        let reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

        NeoConfig.prefersReducedMotion = reducedMotion.matches;
        reducedMotion.addEventListener('change', ({matches}) => me.setNeoConfig({broadcast: true, config: {prefersReducedMotion: matches}}));

        // Useful for styling
        document.body.classList.add(NeoConfig.hasMouseEvents ? 'neo-mouse' : 'neo-no-mouse');

        if (NeoConfig.hasTouchEvents) {
            document.body.classList.add('neo-has-touch');
        }

        if (window.Worker) {
            me.webWorkersEnabled = true
        } else {
            throw new Error('Your browser does not support Web Workers')
        }

        if (window.SharedWorker) {
            me.sharedWorkersEnabled = true
        }
    }

    /**
     * @param {String|Worker} name
     * @returns {Worker}
     */
    getWorker(name) {
        if (name === 'service') {
            return navigator.serviceWorker?.controller || this.serviceWorker
        }

        let item = this.workers[name];

        if (item) {
            return name instanceof Worker ? name : item.worker
        }

        return null
    }

    /**
     * @param {String} name
     * @returns {Boolean}
     */
    hasWorker(name) {
        return !!this.getWorker(name)
    }

    /**
     * @summary Handles the queuing and processing of DOM update operations.
     *
     * This helper method centralizes the logic for both standard VDOM updates and direct `App.applyDeltas` calls.
     * Its primary purpose is to enforce the **"delayed reply"** pattern:
     * - If the update contains DOM deltas or component metadata, it registers a promise and queues the update for the next animation frame.
     *   The reply to the worker is sent only *after* the main thread has processed the queue, ensuring the DOM is updated.
     *   Metadata-only updates still run Main's before/after-delta hooks.
     * - If the update has neither deltas nor metadata entries, it sends an immediate reply to avoid unnecessary latency.
     *
     * This method also handles the firing of the `updateVdom` event, which triggers the actual processing in `Main.mjs`.
     *
     * @param {Object} data The message payload from the worker.
     * @param {Object[]} deltas The array of DOM deltas to process.
     * @param {String} replyDest The destination for the reply message (e.g., 'app').
     * @param {Boolean} [forward=false] If true, forwards the original message as the reply (VDOM worker path).
     *                                  If false, constructs a new success reply (App worker path).
     */
    handleDomUpdate(data, deltas, replyDest, forward=false) {
        let me = this, payload = forward ? data.data : data;

        if (deltas?.length > 0 || Object.keys(payload.meta || {}).length > 0) {
            me.promiseForwardMessage(data).then(msgData => {
                let payloadData = forward ? msgData?.data : msgData,
                      reply     = forward ? msgData : {action: 'reply', replyId: msgData.id, success: true};

                if (!forward && payloadData?.skippedInserts > 0) {
                    reply.data = {inserted: false, skippedInserts: payloadData.skippedInserts}
                } else if (forward && payloadData?.autoMount && payloadData.skippedInserts > 0) {
                    reply.data   = {error: `Initial mount insertNode skipped for parentId "${deltas?.[0]?.parentId}"`};
                    reply.reject = true
                }

                me.sendMessage(replyDest, reply)
            }).catch(({originalData, error}) => {
                // A delta failed to apply (see Main.mjs#processQueue). The reply MUST still reach the
                // originating worker — a dropped reply permanently wedges every component awaiting the
                // batch (isVdomUpdating never clears). We reply with the reject marker and the
                // error INSTEAD of the computed vnodes: the App worker's executeVdomUpdate() catch then
                // clears its in-flight state WITHOUT adopting a vnode the DOM never received, keeping
                // the vnode truthful so the next update cycle re-diffs and self-heals.
                let reply = forward
                    ? {...originalData, data: {error}}
                    : {replyId: originalData.id, data: {error}};

                reply.action = 'reply';
                reply.reject = true;

                me.sendMessage(replyDest, reply)
            });

            me.fire('updateVdom', forward ? data : {data, replyId: data.id});
            return
        }

        me.sendMessage(replyDest, forward ? data : {action: 'reply', replyId: data.id, success: true})
    }

    /**
     * @summary Whether a message names a window other than this one, so the DOM deltas it carries belong to that
     * window's document. A message naming no window, or `'main'`, names none.
     * @param {String|null} [windowId]
     * @returns {Boolean}
     * @protected
     */
    isForeignWindowId(windowId) {
        return Boolean(windowId) && windowId !== 'main' && windowId !== this.windowId
    }

    /**
     *
     */
    loadApplication() {
        this.sendMessage('app', {action: 'loadApplication', windowId: this.windowId})
    }

    /**
     * @summary Starts the app when the workers are ready. Optional document observation never delays boot.
     * @param {Object} data The worker's startup announcement
     */
    onWorkerConstructed(data) {
        let me = this;

        me.constructedThreads++;

        if (data?.watchDocument && me.sharedWorkersEnabled && NeoConfig.useSharedWorkers) {
            me.watchDocument(data.origin)
        }

        // To include the main thread as ready, we must wait for activeWorkers + 1
        if (!me.applicationLoaded && me.constructedThreads === me.activeWorkers + 1) {
            me.applicationLoaded = true;

            // better safe than sorry => all remotes need to be registered
            NeoConfig.appPath && me.timeout(NeoConfig.loadApplicationDelay).then(() => {
                me.loadApplication()
            })
        }
    }

    /**
     * Handler method for worker error events
     * @param {Object} e
     */
    onWorkerError(e) {
        // The `!useMjsFiles` deferral is true for a DEDICATED module worker, whose errors the browser
        // surfaces on its own, and false for a SharedWorker, whose output goes to an inspector context
        // no page can read. The comment predates that distinction: it was written in 2019 to explain
        // the CLASSIC branch of `new Worker(...)`, and the commit that dropped that branch renamed
        // `hasJsModules` to `useMjsFiles` inside the guard in the same diff — the guard outlived what
        // it was guarding by one hunk.
        //
        // `error` level, not `log`: this is the ONLY signal for a SharedWorker that fails to load or
        // parse. `Neo.worker.Base#forwardErrorToMainThread` cannot cover it — a worker that never ran
        // cannot mirror its own failure.
        if (NeoConfig.useSharedWorkers) {
            console.error('Worker Error:', e)
        } else {
            !useMjsFiles && console.log('Worker Error:', e)
        }
    }

    /**
     * Handler method for worker message events.
     *
     * @summary Intercepts and routes messages from workers.
     *
     * This method contains critical routing logic:
     * 1.  **DOM Update Interception:** It catches `updateVdom` actions (from App) and `reply` messages (from VDom)
     *     that contain DOM updates. It normalizes `autoMount` operations into `insertNode` deltas and delegates
     *     them to `handleDomUpdate`.
     * 2.  **Promise Resolution:** It resolves pending promises for `reply` messages (e.g., remote method calls).
     * 3.  **Message Forwarding:** It routes messages between workers (e.g., App -> Data), preserving
     *     a rejected worker's named cause inside the reply `data` field the origin consumes.
     *
     * @param {Object} event
     */
    onWorkerMessage(event) {
        let me       = this,
            {data}   = event,
            transfer = null,
            promise;

        let {action, destination: dest, replyId} = data;

        me.fire('message:'+action, data);

        // The channel handshake is acknowledged on the transferred port. Main owns no reply promise.
        if (action === 'registerPort' && data.origin === 'vdom' && dest === 'app') {
            me.sendMessage(dest, data, [data.transfer]);
            return
        }

        if (action === 'updateVdom') {
            if (me.isForeignWindowId(dest)) {
                me.refuseForeignDomUpdate(data, data.origin, dest);
                return
            }

            data.replyId = data.id;
            me.handleDomUpdate(data, data.deltas, data.origin, false);
            return
        }

        if (action === 'reply') {
            promise = me.promises[replyId];

            if (!promise) {
                let payload = data.data;

                if (payload) {
                    if (payload.autoMount || payload.updateVdom) {
                        if (me.isForeignWindowId(data.windowId)) {
                            me.refuseForeignDomUpdate(data, dest, data.windowId);
                            return
                        }

                        let deltas = payload.deltas;

                        if (payload.autoMount) {
                            // Parent-less automounts previously appended via an undefined childNodes
                            // index. Keep append semantics while making the wire field explicit.
                            let index = payload.parentIndex ?? Number.MAX_SAFE_INTEGER;

                            deltas = [{
                                action   : 'insertNode',
                                index,
                                outerHTML: payload.outerHTML,
                                parentId : payload.parentId,
                                vnode    : payload.vnode
                            }];

                            payload.deltas = deltas
                        }

                        me.handleDomUpdate(data, deltas, dest, true)
                    } else {
                        me.sendMessage(dest, data)
                    }
                }
            } else {
                // Settled like worker.Base settles its own replies, whatever the payload's truthiness. A reply to a
                // request this thread forwarded keeps the envelope, which the forward sends on.
                promise[data.reject ? 'reject' : 'resolve'](dest === 'main' || dest === me.windowId ? data.data : data);
                delete me.promises[replyId]
            }
        }

        if (dest !== 'main' && dest !== me.windowId && action !== 'reply') {
            if (data.transfer) {
                transfer = [data.transfer]
            }

            me.promiseMessage(dest, data, transfer).then(response => {
                me.sendMessage(response.destination, response)
            }).catch(err => {
                let
                    reason  = err?.data ?? err,
                    message = reason?.error?.message || reason?.error || reason?.message ||
                        'Worker message forwarding failed',
                    error   = reason instanceof Error ? reason : new Error(String(message));

                me.sendMessage(data.origin, {
                    action : 'reply',
                    data   : error,
                    reject : true,
                    replyId: data.id
                })
            })
        }

        // only needed for SharedWorkers
        else if ((dest === 'main' || dest === me.windowId) && action === 'registerAppName') {
            let {appName} = data;

            me.appNames.push(appName);

            me.broadcast({action: 'registerApp', appName})
        }

        else if ((dest === 'main' || dest === me.windowId) && action === 'remoteMethod') {
            me.onRemoteMethod(data)
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.replyId
     * @returns {Promise<any>}
     */
    promiseForwardMessage(data) {
        return new Promise((resolve, reject) => {
            this.promises[data.replyId] = {data, reject, resolve}
        })
    }

    /**
     * @param {String} dest app, canvas, data or vdom
     * @param {Object} opts configs for Neo.worker.Message
     * @param {Array} [transfer] An optional array of Transferable objects to transfer ownership of.
     * If the ownership of an object is transferred, it becomes unusable (neutered) in the context it was sent from
     * and becomes available only to the worker it was sent to.
     * @returns {Promise<any>}
     */
    promiseMessage(dest, opts, transfer) {
        let me = this;

        return new Promise((resolve, reject) => {
            let message = me.sendMessage(dest, opts, transfer),
                msgId;

            if (!message) {
                reject(new Error(me.stopCommunication ? 'Communication is stopped.' : `Target worker '${dest}' does not exist.`));
                return
            }

            msgId = message.id;

            me.promises[msgId] = {reject, resolve}
        })
    }

    /**
     * Reads this window's carried topology identity for a worker registration. An empty object means
     * "no identity yet": the App Worker mints one and asks `Neo.Main#setTopologyIdentity` to write it
     * back. Unavailable storage and a malformed or incomplete record read the same way, so the window
     * boots as a fresh root instead of failing.
     * @returns {{groupId: String, workspaceKey: String, generationToken: String}|{}}
     */
    readTopologyIdentity() {
        try {
            let {generationToken, groupId, workspaceKey} = JSON.parse(window.sessionStorage?.getItem(this.topologyIdentityStorageKey) || 'null') || {};

            return groupId && workspaceKey && generationToken ? {generationToken, groupId, workspaceKey} : {}
        } catch {
            return {}
        }
    }

    /**
     * @summary Answers a DOM update addressed to another window without applying it.
     *
     * A SharedWorker relays a worker-bound reply through any window of its app once the window the reply names has
     * departed (`Neo.worker.Base#sendMessage`), so a vdom reply can arrive here carrying another document's deltas.
     * Applying them would edit this window's DOM. The answer is the rejection a departed port produces, so the caller
     * settles silently and adopts no vnode. It is a plain object: a cloned `Error` keeps only standard names.
     * @param {Object} data The message carrying the deltas
     * @param {String} dest Where the answer goes
     * @param {String} windowId The window the deltas belong to
     * @protected
     */
    refuseForeignDomUpdate(data, dest, windowId) {
        let error = {
            code   : 'NEO_DEAD_PORT',
            message: `A DOM update for window ${windowId} reached window ${this.windowId}`,
            name   : 'PortDisconnectedError',
            windowId
        };

        this.sendMessage(dest, data.action === 'reply'
            ? {...data, data: error, reject: true}
            : {action: 'reply', data: error, reject: true, replyId: data.id})
    }

    /**
     * Rejects the delayed-reply promise for a DOM operation whose delta application threw.
     *
     * Counterpart to {@link #resolveDomOperationPromise}: a failed operation must settle its
     * promise too — otherwise the originating worker's update promise hangs forever and every
     * component in that batch wedges with `isVdomUpdating: true`. The rejection value
     * carries the error message; `handleDomUpdate`'s catch relays it as a `reject: true` reply,
     * which the far side's `worker.Base#onMessage` turns into a promise rejection.
     * @param {String} replyId
     * @param {Error|String} error The reason the DOM operation failed
     */
    rejectDomOperationPromise(replyId, error) {
        if (replyId) {
            let {promises} = this,
                promise    = promises[replyId];

            if (promise) {
                promise.reject({originalData: promise.data, error: error?.message || String(error)});
                delete promises[replyId]
            }
        }
    }

    /**
     * @summary Reloads the page to load one consistent set of files, unless it reloaded for this within the last five
     * seconds: a mismatch that a reload does not cure would otherwise reload forever.
     * @param {String} message Logged when the reload starts
     */
    reloadOnce(message) {
        let
            key        = 'neoVersionReload',
            lastReload = parseInt(sessionStorage.getItem(key) || '0'),
            now        = Date.now();

        if (now - lastReload < 5000) {
            console.error('Reload loop detected. Aborting version enforcement.');
            return
        }

        sessionStorage.setItem(key, String(now));

        console.error(message);
        location.reload(true)
    }

    /**
     * @summary Resolves this window's canvas group by the carrier rule and keeps it in the window's sessionStorage,
     * where a `reload` of this window and a popup opened from it find it again.
     * @returns {String}
     * @protected
     */
    resolveCanvasGroup() {
        if (this.usesDedicatedCanvasWorker) {
            return CanvasGroups.mint()
        }

        let stored, group;

        try {stored = sessionStorage.getItem(CANVAS_GROUP_STORAGE_KEY)} catch {}

        group = CanvasGroups.resolveCarrier({
            hasLiveOpener : Boolean(window.opener && !window.opener.closed),
            mint          : CanvasGroups.mint,
            navigationType: performance.getEntriesByType?.('navigation')[0]?.type,
            stored
        });

        try {sessionStorage.setItem(CANVAS_GROUP_STORAGE_KEY, group)} catch {}

        return group
    }

    /**
     * @summary Safari can deserialize a transferred DOM canvas in a dedicated worker on network HTTP pages
     * where its SharedWorker rejects the transfer. Give each dedicated worker its own group and App port.
     * @returns {Boolean}
     * @protected
     */
    get usesDedicatedCanvasWorker() {
        return location.protocol === 'http:' && window.isSecureContext === false && navigator.vendor === 'Apple Computer, Inc.'
    }

    /**
     * @param {String} replyId
     * @param {Object} [operation]
     */
    resolveDomOperationPromise(replyId, operation) {
        if (replyId) {
            let {promises} = this,
                promise    = promises[replyId];

            if (promise) {
                let result = promise.data;

                if (operation?.skippedInserts > 0) {
                    if (result === undefined) {
                        result = {inserted: false, skippedInserts: operation.skippedInserts}
                    } else if (result && typeof result === 'object' && !result.skippedInserts && !result.data?.skippedInserts) {
                        result.skippedInserts = operation.skippedInserts
                    }
                }

                promise.resolve(result);
                delete promises[replyId]
            }
        }
    }

    /**
     * @param {String} dest app, canvas, data or vdom
     * @param {Object} opts configs for Neo.worker.Message
     * @param {Array} [transfer] An optional array of Transferable objects to transfer ownership of.
     * If the ownership of an object is transferred, it becomes unusable (neutered) in the context it was sent from
     * and becomes available only to the worker it was sent to.
     * @returns {Neo.worker.Message|null}
     * @protected
     */
    sendMessage(dest, opts, transfer) {
        let me = this,
            message, worker;

        if (!me.stopCommunication) {
            if (opts.channelPort) {
                worker = opts.channelPort;
                delete opts.channelPort
            } else {
                worker = me.getWorker(dest)
            }

            if (worker) {
                // Closing a popup aborts outstanding loads before pagehide. Retire the closed window's port
                // first so its worker settles those calls as departures. A canceled close leaves it open.
                if (opts.action === 'reply' && opts.reject && worker.port && window.closed) {
                    DomEvents.onBeforeUnload()
                }

                opts.destination = dest;
                opts.windowId ??= me.windowId;

                message = new Message(opts);

                (worker.port ? worker.port : worker).postMessage(message, transfer);
                return message
            }
        }

        return null
    }

    /**
     * Initiates a global Neo.config change from the Main Thread.
     *
     * This method acts as a proxy, routing the config change request to the App Worker.
     * This design centralizes the complex multi-threaded and multi-window synchronization
     * logic within the App Worker's `setGlobalConfig` method.
     *
     * Developers should typically use `Neo.setGlobalConfig(config)` directly,
     * which will correctly resolve to this proxy when called from the Main Thread.
     *
     * @param {Object} config The partial or full Neo.config object with changes to apply.
     */
    setGlobalConfig(config) {
        // Remotely calls the App Worker's setGlobalConfig method.
        // This ensures all global config changes are processed through the App Worker
        // which contains the centralized multi-window synchronization logic.
        Neo.worker.App.setGlobalConfig(config)
    }

    /**
     * Change Neo.config globally from a worker
     * @param {Object}  data
     * @param {Boolean} data.broadcast
     * @param {Object}  data.config
     * @param {String}  [data.excludeOrigin]
     */
    setNeoConfig({broadcast, config, excludeOrigin}) {
        let me = this;

        Neo.merge(Neo.config, config);

        me.fire('neoConfigChange', config);

        broadcast && me.broadcast({action: 'setNeoConfig', config}, excludeOrigin)
    }

    /**
     * @summary Starts a worker with the same effective document base as initial worker registration.
     * @param {Object} data
     * @param {String} data.name
     * @returns {Boolean} true in case the worker was started or is already running
     */
    startWorker({name}) {
        let me = this;

        if (me.hasWorker(name)) {
            return true
        }

        let item = me.workers[name];

        if (!item) {
            console.error(`Worker with name '${name}' is not defined.`);
            return false
        }

        // 1. Update Config (in case it was false)
        let configKey = 'use' + Neo.capitalize(name) + 'Worker';

        if (NeoConfig[configKey] === false) {
            NeoConfig[configKey] = true
        }

        // 2. Create
        item.worker = me.createWorker(item);

        // 3. Register Config
        let config         = Neo.clone(NeoConfig, true),
            {href, search} = location,
            {windowId}     = me,
            route          = DomEvents.getRouteConfig(windowId);

        delete config.cesiumJsToken;
        config.url = {base: document.baseURI, href, search};

        if (route) {
            config.hash = route
        }

        let workerConfig = {...config, windowId};

        me.sendMessage(name, {
            action: 'registerNeoConfig',
            data  : workerConfig
        });

        return true
    }

    /**
     * @summary Let a supporting SharedWorker observe this document's lifetime on its own connection.
     * Requesting a lock held by a cached page can evict it, so defer both acquisition and the hint until return.
     * @param {String} origin The worker that announced itself
     * @protected
     */
    async watchDocument(origin) {
        let me   = this,
            port = me.getWorker(origin)?.port;

        if (!port) {
            return
        }

        if (DomEvents.pageResume) await DomEvents.pageResume;
        let name = await (me.documentLock ??= me.acquireDocumentLock());

        if (DomEvents.pageResume) await DomEvents.pageResume;
        if (name && me.getWorker(origin)?.port === port) {
            me.sendMessage(origin, {action: 'watchDocument', name})
        }
    }
}

/**
 * Fires after runtime changes are merged into `Neo.config`, before an optional broadcast to other workers.
 * @event neoConfigChange
 * @param {Object} data The changed `Neo.config` keys and their new values
 */

/**
 * Fires for a DOM update which needs Main to apply deltas or run metadata hooks.
 * @event updateVdom
 * @param {Object} data The update envelope
 * @param {Object} data.data The DOM operation passed to Main's write queue
 * @param {Object[]} data.data.deltas The DOM deltas to apply
 * @param {Object} [data.data.meta] Component update metadata
 * @param {String} data.replyId The request id to settle after the write
 */

export default Neo.setupClass(Manager);
