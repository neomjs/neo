import AgentLight              from './AgentLight.mjs';
import Base                    from '../core/Base.mjs';
import ClassSystemUtil         from '../util/ClassSystem.mjs';
import ComponentService        from './client/ComponentService.mjs';
import DataService             from './client/DataService.mjs';
import DockService             from './client/DockService.mjs';
import InstanceService         from './client/InstanceService.mjs';
import InteractionService      from './client/InteractionService.mjs';
import RuntimeService          from './client/RuntimeService.mjs';
import {dispatchServiceMethod} from './client/resolveServiceMethod.mjs';
import Socket                  from '../data/connection/WebSocket.mjs';
import WindowManager           from '../manager/Window.mjs';
import WriteGuard              from './WriteGuard.mjs';
import TransactionService      from './TransactionService.mjs';
import {generateUUID}          from '../util/UUID.mjs';
import {parseAgentEnvelope}    from './parseAgentEnvelope.mjs';

/**
 * @summary Hosts the Neural Link API in the App Worker: a registry of six services behind one JSON-RPC dispatcher, plus an optional WebSocket transport to the Neural Link MCP Server.
 *
 * The AI Client hosts the Neural Link API in the App Worker: a registry of six services behind one JSON-RPC
 * dispatcher, plus an optional WebSocket transport to the Neural Link MCP Server. External AI agents reach the
 * dispatcher through that transport; a registry-only test boot reaches it through {@link #handleTestRequest}.
 * @class Neo.ai.Client
 * @extends Neo.core.Base
 * @singleton
 */
class Client extends Base {
    static config = {
        /**
         * @member {String} className='Neo.ai.Client'
         * @protected
         */
        className: 'Neo.ai.Client',
        /**
         * @summary Maximum number of offline console/error log entries retained while the transport is started
         * but disconnected; oldest entries are evicted once full or when lowered.
         * @member {Number} maxLogBufferSize_=500
         * @reactive
         */
        maxLogBufferSize_: 500,
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * Add custom configs for data.connection.WebSocket, or pass a module or instance. The default socket retries
         * clean closes too. Explicit `reconnectOnCleanClose: false` ends automatic recovery after a clean code-1000
         * close, including window-return retries: no exhausted cycle is invented. A supplied instance keeps its policy.
         * @member {Object|Neo.data.connection.WebSocket|null} socketConfig=null
         */
        socketConfig: null,
        /**
         * The URL of the Neural Link MCP Server's WebSocket endpoint.
         * @member {String} url='ws://127.0.0.1:8081'
         */
        url: 'ws://127.0.0.1:8081'
    }

    /**
     * Shows the person at the screen who acts on the app, once an app asks for it with `Neo.config.agentLights`.
     * @member {Neo.ai.AgentLight|null} agentLight=null
     * @protected
     */
    agentLight = null
    /**
     * @member {Neo.ai.client.BrowserTools|null} browserTools=null Created on the first opted-in document opening.
     * @protected
     */
    browserTools = null
    /**
     * When the socket last ran out of reconnect attempts. Null while it is connected or still reconnecting on its own.
     * From then on only {@link #redial} dials, and the failures it meets are no news.
     * @member {Number|null} gaveUpAt=null
     * @protected
     */
    gaveUpAt = null
    /**
     * Whether the current socket opened, so a close can tell a lost connection from a refused dial
     * @member {Boolean} #opened=false
     */
    #opened = false
    /**
     * Console lines logged before the socket opened, flushed by {@link #onSocketOpen}. Null until {@link #connect}
     * starts the transport: a registry-only boot has nothing to flush to.
     * @member {Object[]|null} #logs=null
     */
    #logs = null
    /**
     * The App-worker events this client follows, kept so {@link #destroy} unsubscribes exactly what construct added.
     * @member {Object|null} #workerListeners=null
     */
    #workerListeners = null
    /**
     * JSON-RPC method prefix → service instance, filled by each service's `registerMethods` at
     * construction; insertion order is the prefix precedence.
     * @member {Object} serviceMap
     * @protected
     */
    serviceMap = null
    /**
     * @member {Object} services=null
     * @protected
     */
    services = null
    /**
     * @member {Neo.data.connection.WebSocket|null} socket=null
     * @protected
     */
    socket = null
    /**
     * The per-heap multi-writer write-lock authority — owns the live held-lock table for this App-Worker heap.
     * One {@link Neo.ai.Client} (a singleton) ⇒ one {@link Neo.ai.WriteGuard} ⇒ the heap's shared write truth, so a
     * write-class service can deny a *different* writer's overlapping subtree write. See {@link Neo.ai.admitWrite}.
     * @member {Neo.ai.WriteGuard|null} writeGuard=null
     * @protected
     */
    writeGuard = null
    /**
     * The per-heap undo authority — the in-heap per-session transaction stack ({@link Neo.ai.TransactionService})
     * that records the *reverse* of each enforcement-granted Neural Link write so an agent can undo it. Sibling to
     * {@link Neo.ai.Client#writeGuard}: one Client ⇒ one stack authority, keyed on the same `(agentId, sessionId)`
     * writer pair, so the lock + undo lifecycles align.
     * @member {Neo.ai.TransactionService|null} transactionService=null
     * @protected
     */
    transactionService = null
    /**
     * @member {Map} webMcpVisits One worker-owned lifetime per enabled window.
     * @protected
     */
    webMcpVisits = new Map()

    /**
     * True while the socket is open. Read from the socket rather than kept as a flag: a failing socket reports `error`
     * before `close`, and the worker forwards every console line to the bridge while this is true. A stale flag would
     * send a failure's own log through the failed socket, whose `sendMessage()` reconnects, which logs again.
     * @member {Boolean} isConnected
     * @protected
     */
    get isConnected() {
        return this.socket?.socket?.readyState === WebSocket.OPEN
    }

    /**
     * Where `Neo.worker.Base#interceptConsole` puts a line while no socket is open. Without a started transport each
     * read is a fresh array, so the line is dropped instead of kept for a socket that never opens.
     * @member {Object[]} logs
     * @protected
     */
    get logs() {
        return this.#logs ?? []
    }

    /**
     * @summary Builds the registry (write guard, undo stack, six services, prefix map) and the window listeners, but
     * starts no transport: the App boot calls {@link #connect} when `useAiClient` resolves true. Without a socket the
     * listeners stay inert: {@link #redial} needs a socket that gave up, and every send needs an open one.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.set({
            agentLight: Neo.create(AgentLight),
            services  : {
                component  : Neo.create(ComponentService,   {client: me}),
                data       : Neo.create(DataService,        {client: me}),
                dock       : Neo.create(DockService,        {client: me}),
                instance   : Neo.create(InstanceService,    {client: me}),
                interaction: Neo.create(InteractionService, {client: me}),
                runtime    : Neo.create(RuntimeService,     {client: me})
            },
            transactionService: Neo.create(TransactionService),
            writeGuard        : Neo.create(WriteGuard)
        });

        let {component, data, dock, instance, interaction, runtime} = me.services;

        // Registration order is prefix precedence: the first registered prefix a method starts with wins.
        me.serviceMap = {};

        ComponentService.registerMethods(me.serviceMap, component);
        DockService.registerMethods(me.serviceMap, dock);
        InstanceService.registerMethods(me.serviceMap, instance);
        DataService.registerMethods(me.serviceMap, data);
        RuntimeService.registerMethods(me.serviceMap, runtime);
        InteractionService.registerMethods(me.serviceMap, interaction);

        me.#workerListeners = {
            appRegistered   : me.onAppRegistered,
            connect         : me.onAppWorkerWindowConnect,
            disconnect      : me.onAppWorkerWindowDisconnect,
            visibilityChange: me.onWindowVisibilityChange,
            windowFocus     : me.redial,
            scope           : me
        };

        Neo.currentWorker.on(me.#workerListeners)
    }

    /**
     * @summary Trims already-buffered offline logs whenever {@link #maxLogBufferSize} is lowered.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxLogBufferSize(value, oldValue) {
        this.trimLogBuffer(value)
    }

    /**
     * @summary Buffers a console or error entry while the transport is started but disconnected,
     * evicting the oldest entries once {@link #maxLogBufferSize} is reached.
     * @param {Object} entry The structured log payload
     * @protected
     */
    bufferLog(entry) {
        let me   = this,
            logs = me.#logs,
            max  = me.maxLogBufferSize;

        if (!logs) {
            return
        }

        if (!(max > 0)) {
            logs.length = 0;
            return
        }

        logs.push(entry);
        me.trimLogBuffer(max)
    }

    /**
     * @summary Starts the transport, a WebSocket to the Neural Link MCP Server. A second call keeps the first socket:
     * recovery belongs to the socket's own reconnect and to {@link #redial}.
     */
    connect() {
        let me = this;

        if (me.socket) {
            return
        }

        me.#logs = [];

        try {
            let url     = new URL(Neo.config.neuralLinkUrl || me.url),
                appName = Neo.config.appName || 'Unknown App';

            if (appName === 'Unknown App' && Neo.config.appPath) {
                let match = Neo.config.appPath.match(/apps\/([^\/]+)\//);

                if (match) {
                    appName = match[1]
                } else {
                    match = Neo.config.appPath.match(/examples\/([^\/]+)\/([^\/]+)\//);
                    if (match) {
                        appName = `Neo.examples.${match[1]}.${match[2]}`
                    }
                }
            }

            url.searchParams.set('appWorkerId', Neo.worker.App.id);
            url.searchParams.set('appName', appName);

            me.socket = ClassSystemUtil.beforeSetInstance(me.socketConfig, Socket, {
                reconnectOnCleanClose: true,
                serverAddress        : url.toString(),
                listeners            : {
                    close          : me.onSocketClose,
                    error          : me.onSocketError,
                    message        : me.onSocketMessage,
                    open           : me.onSocketOpen,
                    reconnectFailed: me.onSocketReconnectFailed,
                    scope          : me
                }
            })
        } catch (e) {
            console.error('Neo.ai.Client: Failed to create WebSocket connection', e)
        }
    }

    /**
     * @summary Retires document visits and releases the worker subscriptions, services, agent light,
     * write guard, undo stack and any started socket.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.webMcpVisits.forEach(visit => me.retireWebMcp(visit));
        me.browserTools?.destroy();
        Neo.currentWorker.un(me.#workerListeners);

        Object.values(me.services).forEach(service => service.destroy());
        me.agentLight.destroy();
        me.writeGuard.destroy();
        me.transactionService.destroy();
        me.socket?.destroy();
        me.#logs = null;

        super.destroy(...args)
    }

    /**
     * @summary Release held write locks AND sweep the open transaction for one Bridge-stamped disconnected
     * agent session — both on the same frame, so the lock and transaction lifecycles cannot diverge silently.
     * App-side `agent_disconnected` frames are lifecycle notifications, not JSON-RPC. Require the full
     * `(agentId, sessionId)` writer key before calling {@link Neo.ai.WriteGuard#releaseAgent} +
     * {@link Neo.ai.TransactionService#sweep}; a half-stamped frame is dropped so it can neither release a
     * whole agent (or every agent sharing a session id) nor sweep a transaction stack it cannot key.
     * A dispatched replay holds the disconnected writer's lease until Main settles its contact cleanup.
     * @param {Object} [frame={}]
     * @param {String} [frame.agentId]
     * @param {String} [frame.sessionId]
     * @returns {Object|Promise<Object>} Counts of released locks and swept transaction state.
     */
    handleAgentDisconnected(frame = {}) {
        let
            me                               = this,
            {agentId, sessionId}             = frame,
            {transactionService, writeGuard} = me;

        if (!me.isWriterPair(frame) || !writeGuard) {
            return {released: 0, swept: false}
        }

        let   writer  = {agentId, sessionId},
              pending = me.services.interaction.cancelWriterGestures(writer),
              release = () => {
                  let   {released} = writeGuard.releaseAgent(writer),
                        {swept = false} = transactionService?.sweep({id: writer}) ?? {};

                  return {released, swept}
              };

        return pending ? pending.then(release) : release()
    }

    /**
     * Routes a JSON-RPC method to the service that registered its prefix — the central dispatcher for
     * every AI-driven command; the rule lives in {@link Neo.ai.client.resolveServiceMethod}. A write that succeeded leaves
     * its light ({@link Neo.ai.AgentLight#show}), which the answer does not wait for.
     * @param {String} method The JSON-RPC method name
     * @param {Object} params The parameters associated with the method
     * @param {Object} [context] Optional request context (e.g. `{agentId}`) threaded from the
     * agent-message envelope; the write services key topological-lock enforcement on it.
     * @returns {Promise<*>} The result of the operation
     */
    async handleRequest(method, params, context) {
        let {ntype, parentId} = Neo.getComponent(params?.id) || {},
            result            = await dispatchServiceMethod(this.serviceMap, method, params, context);

        this.agentLight.show({before: {ntype, parentId}, context, method, params, result});

        return result
    }

    /**
     * @summary The test harness's entry to {@link #handleRequest} on a registry-only boot. It refuses before dispatch
     * unless `Neo.config.allowAiClientInTests` is set and the context is a full writer pair, so the null context,
     * which admits a write without a lock, is unreachable from a test.
     * @param {String} method The JSON-RPC method name
     * @param {Object} params The parameters associated with the method
     * @param {Object} context `{agentId, sessionId}`, the shape {@link Neo.ai.parseAgentEnvelope} produces
     * @returns {Promise<*>} The result of the operation
     */
    async handleTestRequest(method, params, context) {
        if (!Neo.config.allowAiClientInTests) {
            throw new Error('Neo.ai.Client: handleTestRequest needs config.allowAiClientInTests')
        }

        if (!this.isWriterPair(context)) {
            throw new Error('Neo.ai.Client: a test request needs a full {agentId, sessionId} writer pair')
        }

        let {agentId, sessionId} = context;

        return this.handleRequest(method, params, {agentId, sessionId})
    }

    /**
     * @summary Starts a visit, ends it, or executes a tool against the same connected document.
     * @param {Object} msg    Routed message
     * @param {Object} [port] The worker's current connection
     * @returns {Promise<Object|undefined>}
     */
    async handleWebMcp(msg, port) {
        let me         = this,
            {windowId} = msg,
            visits     = me.webMcpVisits,
            visit      = visits.get(windowId);

        if (msg.phase === 'open') {
            let config = Neo.windowConfigs?.[windowId];

            if (!['read', 'write'].includes(config?.webMcp) || !Neo.ai.client.BrowserTools) return;
            if (visit) me.retireWebMcp(visit);
            me.browserTools ??= Neo.create(Neo.ai.client.BrowserTools, {client: me});
            visit = {
                config, port, windowId,
                mode   : config.webMcp,
                visitId: generateUUID(),
                writer : {agentId: 'browser', sessionId: generateUUID()}
            };
            visits.set(windowId, visit);
            me.browserTools.writer?.onVisit(visit);
            return me.registerWebMcp(visit)
        }
        if (!visit || visit.port !== port) return;

        if (msg.phase === 'close' && (!msg.visitId || msg.visitId === visit.visitId)) {
            // Main already unregistered. A redundant worker message evicts a cached document.
            visit.ready = false;
            me.retireWebMcp(visit);
            return
        }
        if (msg.phase !== 'execute' || msg.visitId !== visit.visitId || !visit.ready || !me.isWebMcpCurrent(visit)) return;

        return me.browserTools.execute({input: msg.input, name: msg.name, visit})
    }

    /**
     * @summary Checks app, view and port identities before and after asynchronous calls.
     * @param {Object} visit
     * @returns {Boolean}
     * @protected
     */
    isWebMcpCurrent(visit) {
        let {app, config, port, root, windowId} = visit,
            worker                              = Neo.currentWorker;

        return this.webMcpVisits.get(windowId) === visit && Neo.windowConfigs?.[windowId] === config &&
            config.webMcp === visit.mode && (!worker.isSharedWorker || port && worker.isCurrentPort(port, {windowId})) &&
            !!app && Neo.apps[windowId] === app && !app.isDestroying && !app.isDestroyed &&
            !!root && app.mainView === root && !root.isDestroying && !root.isDestroyed &&
            Object.values(Neo.appsByName).flat().filter(item => item.windowId === windowId).length === 1
    }

    /**
     * Whether a context carries the full `(agentId, sessionId)` writer pair that the write guard and undo stack key on.
     * @param {Object|null} [context]
     * @returns {Boolean}
     */
    isWriterPair(context) {
        let {agentId, sessionId} = context || {};

        return typeof agentId === 'string' && agentId !== '' && typeof sessionId === 'string' && sessionId !== ''
    }

    /**
     * @summary Registers a waiting browser visit and announces a non-SharedWorker app on an open socket.
     * The usual agent flow starts the Neural Link before the page, so the socket opens before `Neo.app()` registers, and
     * {@link #onSocketOpen} announces only the windows that exist at open time. An app registering before the
     * open is that open's to announce; a SharedWorker window arrives through its port's `connect`.
     * @param {Object} data
     * @param {String} data.appName
     * @param {String} data.windowId
     */
    onAppRegistered({appName, windowId}) {
        let me    = this,
            visit = me.webMcpVisits.get(windowId);

        if (visit) queueMicrotask(() => me.registerWebMcp(visit).catch(Neo.emptyFn));

        if (me.#opened && !Neo.worker.App.isSharedWorker && !WindowManager.get(windowId)) {
            me.sendNotification('window_connected', {appName, windowId})
        }
    }

    /**
     * @param {Object} data
     */
    onAppWorkerWindowConnect(data) {
        if (this.isConnected) {
            let
                win                 = WindowManager.get(data.windowId),
                {appName, windowId} = data;

            this.sendNotification('window_connected', {
                appName,
                capabilities: win?.capabilities,
                chrome      : win?.chrome,
                innerRect   : win?.innerRect,
                outerRect   : win?.outerRect,
                windowId
            })
        }
    }

    /**
     * @summary Retires the document visit and reports the window departure to a connected socket.
     * @param {Object} data
     * @param {String} data.windowId
     */
    onAppWorkerWindowDisconnect({windowId}) {
        let me    = this,
            visit = me.webMcpVisits.get(windowId);

        if (visit) me.retireWebMcp(visit);

        if (me.isConnected) {
            me.sendNotification('window_disconnected', {windowId})
        }
    }

    /**
     * A dial that never opened disconnects nothing, so only a lost connection is logged
     * @param {CloseEvent} event
     */
    onSocketClose(event) {
        let me     = this,
            opened = me.#opened;

        me.#opened = false;
        opened && console.log('Neo.ai.Client: Disconnected')
    }

    /**
     * @summary Reports a socket-level failure, which for an optional bridge is not an app fault.
     *
     * `warn`, not `error`, and the level is the whole point. This fires on every boot of every app
     * declaring `useAiClient` whenever no Neural Link bridge is listening — the ordinary state for
     * CI and for anyone not running one. The event itself carries nothing: the WebSocket spec
     * deliberately reduces it to `{isTrusted: true}` so a page cannot probe why a connection
     * failed, and the actionable detail lives on the close event's code instead. An error level on
     * a content-free, expected condition trains readers to skip the channel. Once the socket gave up,
     * a refused {@link #redial} is not even news, so it stays silent: the browser logs it anyway.
     * @param {Event} event
     */
    onSocketError(event) {
        this.gaveUpAt || console.warn('Neo.ai.Client: WebSocket Error', event)
    }

    /**
     * Handles incoming messages from the WebSocket.
     * Parses the JSON-RPC payload and delegates valid requests to `handleRequest`.
     * @param {Object} data
     */
    async onSocketMessage({data}) {
        let me = this;

        if (data?.type === 'agent_disconnected') {
            await me.handleAgentDisconnected(data);
            return
        }

        let {jsonrpc, context} = parseAgentEnvelope(data);

        if (jsonrpc?.method) {
            try {
                let result = await me.handleRequest(jsonrpc.method, jsonrpc.params, context);
                me.sendResponse(jsonrpc.id, result)
            } catch (e) {
                console.error('Neo.ai.Client: Failed to handle message', e);
                me.sendError(jsonrpc.id, e.message, e.stack)
            }
        }
    }

    /**
     * @param {Event} event
     */
    onSocketOpen(event) {
        let me = this;

        me.gaveUpAt = null;
        me.#opened  = true;

        // Flush buffered logs, which are older than the line announcing this connection
        let logs = me.#logs;

        if (logs?.length > 0) {
            logs.forEach(log => {
                me.sendNotification('console_log', log)
            });
            logs.length = 0
        }

        console.log('Neo.ai.Client: Connected to MCP Server');

        let appWorker = Neo.worker.App;

        // 1. Register the worker
        me.socket.sendMessage({
            jsonrpc: '2.0',
            method : 'register',
            params : {
                appWorkerId   : appWorker.id,
                environment   : Neo.config.environment,
                isSharedWorker: appWorker.isSharedWorker,
                userAgent     : navigator.userAgent
            }
        });

        // 2. Rehydrate window topology
        WindowManager.items.forEach(win => {
            me.sendNotification('window_connected', {
                appName     : win.appName,
                capabilities: win.capabilities,
                chrome      : win.chrome,
                innerRect   : win.innerRect,
                outerRect   : win.outerRect,
                windowId    : win.id
            })
        })

        // 2b. A non-SharedWorker app never fires the App-worker `connect` event that populates
        // WindowManager.items, so the rehydration above sends nothing — the bridge never learns
        // about the single implicit window, leaving `get_window_topology` empty and `simulate_event`
        // unroutable (every event needs a windowId). Register each app's window explicitly from the
        // windowId-keyed `Neo.apps` registry. Rects stay optional here (the SharedWorker path also
        // omits them until a WindowManager entry exists); routing only needs the windowId.
        if (!appWorker.isSharedWorker) {
            Object.entries(Neo.apps).forEach(([windowId, app]) => {
                if (!WindowManager.get(windowId)) {
                    me.sendNotification('window_connected', {appName: app.name, windowId})
                }
            })
        }

        // 3. Rehydrate drag state (if active)
        let dragCoordinator = Neo.manager?.DragCoordinator;

        if (dragCoordinator?.activeTargetZone) {
            me.sendNotification('drag_active', {
                sortGroup : dragCoordinator.activeTargetZone.sortGroup,
                sourceZone: dragCoordinator.activeTargetZone.id
            })
        }
    }

    /**
     * @summary The bridge stayed unreachable through every reconnect attempt: the same ordinary state
     * {@link #onSocketError} reports for anyone not running a Neural Link bridge, so a warning here too,
     * once. A refused {@link #redial} ends here as well, silently, and restarts the wait for the next one.
     * @param {Object}  failure
     * @param {Boolean} failure.handled Set, so the socket does not report it as an error
     */
    onSocketReconnectFailed(failure) {
        let me = this;

        if (!me.gaveUpAt) {
            console.warn('Neo.ai.Client: the Neural Link bridge stayed unreachable, reconnecting stopped ' +
                'until a window is focused or shown again')
        }

        me.gaveUpAt     = Date.now();
        failure.handled = true
    }

    /**
     * A window shown again is a return, like a window regaining focus: see {@link #redial}
     * @param {Object}  data
     * @param {Boolean} data.hidden
     */
    onWindowVisibilityChange({hidden}) {
        hidden || this.redial()
    }

    /**
     * @summary Dials once more after the socket gave up, when a user returns to one of this worker's windows:
     * the moment a bridge started meanwhile becomes worth a try.
     *
     * Never on a timer. Every refused dial writes a browser-level DevTools error that no script can suppress,
     * so a page without a bridge pays at most one per return, and at most one per backoff step since the
     * last failure. One dial at a time: a return while it connects changes nothing.
     */
    redial() {
        let {gaveUpAt, socket} = this;

        if (gaveUpAt && socket.socket.readyState === WebSocket.CLOSED &&
            Date.now() - gaveUpAt >= socket.backoffStrategy(socket.reconnectAttempts)) {
            socket.createSocket()
        }
    }

    /**
     * @summary Registers after the root mounts. The controller registers its name before it creates its main view.
     * @param {Object} visit Document waiting for its tool descriptors
     * @returns {Promise<void>}
     * @protected
     */
    async registerWebMcp(visit) {
        let me                  = this,
            {visitId, windowId} = visit,
            app                 = Neo.apps?.[windowId];

        if (!app || visit.app || me.webMcpVisits.get(windowId) !== visit) return;
        visit.app  = app;
        visit.root = app.mainView;

        try {
            if (!me.isWebMcpCurrent(visit)) return;
            await visit.root.mountedPromise;

            if (!me.isWebMcpCurrent(visit)) return;
            if (visit.mode === 'write') {
                visit.unwatch = me.observeConfig(visit.root, 'isDestroying', () => me.retireWebMcp(visit))
            }
            visit.ready = await Neo.main.addon.WebMcp.register({windowId, visitId, tools: me.browserTools.getTools(visit)})
        } finally {
            if (!visit.ready || !me.isWebMcpCurrent(visit)) me.retireWebMcp(visit)
        }
    }

    /**
     * @summary Ends this visit, leaving the socket and other writers intact.
     * @param {Object} visit
     * @protected
     */
    retireWebMcp(visit) {
        let me                  = this,
            {visitId, windowId} = visit;

        if (me.webMcpVisits.get(windowId) === visit) {
            me.webMcpVisits.delete(windowId);
            visit.unwatch?.();
            me.browserTools?.writer?.release(visit);
            me.handleAgentDisconnected(visit.writer)
        }

        // A registration can finish after this visit left the map.
        if (visit.ready && !Neo.currentWorker.isWindowDeparted(windowId)) {
            visit.ready = false;
            Neo.main.addon.WebMcp.unregister({windowId, visitId}).catch(Neo.emptyFn)
        }
    }

    /**
     * Sends a JSON-RPC error response
     * @param {Number|String} id
     * @param {String} message
     * @param {String} [stack]
     */
    sendError(id, message, stack) {
        if (this.isConnected) {
            this.socket.sendMessage({
                jsonrpc: '2.0',
                id,
                error  : {
                    code: -32603, // Internal error
                    message,
                    data: {stack}
                }
            })
        }
    }

    /**
     * Sends a JSON-RPC notification (no id)
     * @param {String} method
     * @param {Object} params
     */
    sendNotification(method, params) {
        if (this.isConnected) {
            this.socket.sendMessage({
                jsonrpc: '2.0',
                method,
                params
            })
        }
    }

    /**
     * Sends a JSON-RPC response
     * @param {Number|String} id
     * @param {*} result
     */
    sendResponse(id, result) {
        if (this.isConnected) {
            this.socket.sendMessage({
                jsonrpc: '2.0',
                id,
                result
            })
        }
    }

    /**
     * @summary Evicts the oldest buffered offline logs so retained entries never exceed `limit`.
     * @param {Number} [limit=this.maxLogBufferSize]
     * @protected
     */
    trimLogBuffer(limit=this.maxLogBufferSize) {
        let logs = this.#logs;

        if (!logs) {
            return
        }

        if (!(limit > 0)) {
            logs.length = 0;
            return
        }

        let max = Number.isFinite(limit) ? Math.floor(limit) : limit;

        if (logs.length > max) {
            logs.splice(0, logs.length - max)
        }
    }
}

export default Neo.setupClass(Client);
