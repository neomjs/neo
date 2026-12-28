import Action              from '../../manager/Action.mjs';
import Service             from './Service.mjs';
import {deriveSubtreePath} from '../deriveSubtreePath.mjs';

/**
 * @summary JSON-RPC service creating JSON-addressable Neo instances and replaying undo/redo records across dock and non-dock sessions.
 *
 * Handles generic instance-related Neural Link requests.
 * @class Neo.ai.client.InstanceService
 * @extends Neo.ai.client.Service
 */
class InstanceService extends Service {
    /**
     * JSON-RPC method prefixes answered by this service.
     * @member {String[]} methodPrefixes
     * @protected
     * @static
     */
    static methodPrefixes = [
        'call_method',
        'create_instance',
        'destroy_instance',
        'find_instances',
        'get_instance_properties',
        'set_instance_properties',
        'undo',
        'redo',
        'replay_transaction',
        'save_transaction',
        'abort_transaction',
        'begin_transaction',
        'commit_transaction',
        'list_transactions'
    ]

    /**
     * @summary The most findings a `create_instance` answer lists before the rest are cut.
     * @member {Number} maxCreateFindings=20
     * @protected
     * @static
     */
    static maxCreateFindings = 20

    /**
     * @summary Config keys whose plain-object value is a config tree for a created instance even without `ntype` or `className`.
     * @member {Set<String>} createNestedConfigKeys
     * @protected
     * @static
     */
    static createNestedConfigKeys = new Set([
        'body',
        'controller',
        'filters',
        'footerToolbar',
        'headerToolbar',
        'layout',
        'localeProvider',
        'model',
        'searchToolbar',
        'selectionModel',
        'sorters',
        'stateProvider',
        'store',
        'view'
    ])

    static config = {
        /**
         * @member {String} className='Neo.ai.client.InstanceService'
         * @protected
         */
        className: 'Neo.ai.client.InstanceService'
    }

    /**
     * @member {WeakMap} #propertyTargets Per-instance identities for local replay, including when a public id is reused.
     * @private
     */
    #propertyTargets = new WeakMap()
    /**
     * @member {WeakMap} #createClassInfo Per-class known names and config names for `create_instance` deviation checks.
     * @private
     */
    #createClassInfo = new WeakMap()

    /**
     * Aborts the requester's open named transaction — the `abort_transaction` Neural Link tool. Discards the batch
     * {@link #beginTransaction} opened (`open → aborted`, dropped, never undoable) WITHOUT committing it. The forward
     * mutations **remain applied** to the UI (they were enforcement-granted when made); only the undo-record is
     * discarded — this is NOT a rollback. Reverting the UI is composable ({@link #undo} the changes before aborting) or
     * a future dedicated rollback tool. The third arm of the batch lifecycle alongside {@link #commitTransaction}.
     *
     * Fail-closed (never throws for an expected outcome): no writer identity, no stack authority, or no open batch
     * (idempotent — nothing to abort) → `{aborted: false, reason}`.
     * @param {Object} [params] No parameters — aborts the requester's own open batch.
     * @param {Object|null} [context] The Bridge-stamped `{agentId, sessionId}` writer pair (2nd dispatch arg).
     * @returns {Promise<Object>} `{aborted: Boolean, txId?: String, reason?: String}`
     */
    async abortTransaction(params, context) {
        if (params?.groupId !== undefined) return this.groupBatchCommand('abort', params, context);
        let transactionService = this.client?.transactionService;

        if (!context?.agentId || !context?.sessionId) {
            return {aborted: false, reason: 'no-writer-identity'}
        }

        if (!transactionService) {
            return {aborted: false, reason: 'no-transaction-service'}
        }

        let
            stackId  = {agentId: context.agentId, sessionId: context.sessionId},
            openTxId = transactionService.openTxId({id: stackId});

        if (!openTxId) {
            return {aborted: false, reason: 'no-open-transaction'}
        }

        transactionService.abort({id: stackId, txId: openTxId});

        return {aborted: true, txId: openTxId}
    }

    /**
     * Opens a named transaction for the requester — the `begin_transaction` Neural Link tool. While a batch is open,
     * the writer's subsequent mutations are captured INTO it (via {@link #recordUndo}) instead of auto-wrapped per-op,
     * so a later {@link #undo} reverts the whole intent (e.g. *"add a summary grid"* = several mutations) as one unit.
     * Close the batch with {@link #commitTransaction}.
     *
     * Fail-closed (never throws for an expected outcome): no writer identity, no stack authority, an empty `name`, or a
     * batch already open (commit it first — opening over it would silently drop the in-flight ops) → `{opened: false,
     * reason}`. The batch `txId` is `batch:<name>` — the agent-supplied name is its audit identity, namespaced apart
     * from an auto-wrap's `tx:<sequenceId>`.
     * @param {Object} params
     * @param {String} params.name A non-empty human-facing name for the batch (the user intent it groups).
     * @param {Object|null} [context] The Bridge-stamped `{agentId, sessionId}` writer pair (2nd dispatch arg).
     * @returns {Promise<Object>} `{opened: Boolean, txId?: String, reason?: String}`
     */
    async beginTransaction({groupId, name}={}, context) {
        if (groupId !== undefined) return this.groupBatchCommand('begin', {groupId, name}, context);
        let transactionService = this.client?.transactionService;

        if (!context?.agentId || !context?.sessionId) {
            return {opened: false, reason: 'no-writer-identity'}
        }

        if (!transactionService) {
            return {opened: false, reason: 'no-transaction-service'}
        }

        if (typeof name !== 'string' || name.trim() === '') {
            return {opened: false, reason: 'name-required'}
        }

        let stackId = {agentId: context.agentId, sessionId: context.sessionId};

        // Reject rather than abort an in-flight batch — opening over an open one would silently drop its captured ops
        // (TransactionService#begin aborts a prior open tx). The agent must commit the current batch first.
        let openTxId = transactionService.openTxId({id: stackId});

        if (openTxId) {
            return {opened: false, reason: 'transaction-already-open', txId: openTxId}
        }

        let
            txId         = `batch:${name.trim()}`,
            {ok, reason} = transactionService.begin({id: stackId, txId});

        return ok ? {opened: true, txId} : {opened: false, reason}
    }

    /**
     * @summary Builds the normalized, data-only config used by `create_instance`.
     * @param {Object} params
     * @param {String} [params.className]
     * @param {Object} [params.config={}]
     * @param {String} [params.ntype]
     * @returns {Object}
     * @protected
     */
    buildCreateInstanceConfig({className, config={}, ntype}) {
        if (!config || typeof config !== 'object' || Array.isArray(config)) {
            throw new Error('create_instance: `config` must be an instance configuration object.')
        }

        this.rejectFunctionBearingCreateConfig(config);

        this.rejectModuleBearingCreateConfig(config);

        let
            resolvedClassName = className ?? config.className,
            resolvedNtype     = ntype     ?? config.ntype;

        if (className !== undefined && typeof className !== 'string') {
            throw new Error('create_instance: `className` must be a string.')
        }

        if (ntype !== undefined && typeof ntype !== 'string') {
            throw new Error('create_instance: `ntype` must be a string.')
        }

        if (className && config.className && className !== config.className) {
            throw new Error('create_instance: top-level `className` conflicts with `config.className`.')
        }

        if (ntype && config.ntype && ntype !== config.ntype) {
            throw new Error('create_instance: top-level `ntype` conflicts with `config.ntype`.')
        }

        if (resolvedClassName && resolvedNtype) {
            throw new Error('create_instance: provide exactly one of `className` or `ntype`.')
        }

        if (!resolvedClassName && !resolvedNtype) {
            throw new Error('create_instance: provide `className` or `ntype` to instantiate.')
        }

        let createConfig = {...config};

        if (resolvedClassName) {
            delete createConfig.ntype;
            createConfig.className = resolvedClassName
        } else {
            delete createConfig.className;
            createConfig.ntype = resolvedNtype
        }

        return createConfig
    }

    /**
     * @summary Builds the reverse-op for a `create_instance` write.
     * @param {Object} params
     * @param {Object} params.config The normalized forward config.
     * @param {Object|null} params.context The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @param {Neo.core.Base} params.instance The created instance.
     * @param {String} [params.parentId] Optional parent container id.
     * @returns {Object|null}
     * @protected
     */
    buildCreateInstanceReverse({config, context, instance, parentId}) {
        if (context?.undoReplay || !context?.agentId || !context?.sessionId) {
            return null
        }

        let id = instance?.id;

        if (typeof id !== 'string' || id === '') {
            return null
        }

        let targetSubtreePath = parentId
            ? deriveSubtreePath(id, cid => Neo.getComponent(cid)?.parentId)
            : [`instance:${id}`];

        if (!targetSubtreePath) {
            return null
        }

        let forwardArgs = {config: this.safeSerialize(config)};

        if (parentId) {
            forwardArgs.parentId = parentId
        }

        return {
            sequenceId  : `${id}:${++this.undoSequence}`,
            originWriter: {agentId: context.agentId, sessionId: context.sessionId},
            targetSubtreePath,
            forward     : {tool: 'create_instance', args: forwardArgs},
            reverse     : {tool: 'destroy_instance', args: {id}},
            label       : `create ${config.ntype || config.className || 'instance'}${parentId ? ` in ${parentId}` : ''}`
        }
    }

    /**
     * Builds the reverse-op for a `create_component` write — `create⁻¹ = destroy(newId)`, capturing the id of the
     * just-added child. **Server-stamped only:** the inverse is recorded ONLY when `undoKind === 'create_component'`
     * (the server-side generic `call_method` strips any public-injected marker), the dispatch is the canonical
     * `add(config)` shape, a writer identity is present, and it is not an undo replay. Returns `null` otherwise so
     * {@link #recordUndo} no-ops — a generic `call_method` stays non-undoable. Data-not-code: the reverse is a
     * re-dispatchable validated tool descriptor (the app-side `destroy(true)` form `remove_component` maps to).
     * @param {Object} params
     * @param {Object|null} params.context  The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @param {String} params.id  The parent container id (the `add` target).
     * @param {String} params.method
     * @param {Array} params.args
     * @param {String} [params.undoKind]  The server-stamped capture marker.
     * @param {*} params.result  The `add` return — the created component instance.
     * @returns {Object|null} A reverse-record op, or `null` when the call is not a capturable create.
     * @protected
     */
    buildCreateReverse({context, id, method, args, undoKind, result}) {
        if (undoKind !== 'create_component' || context?.undoReplay) {
            return null
        }

        if (!context?.agentId || !context?.sessionId) {
            return null
        }

        // canonical create shape only — a marker on any other call_method shape is dropped (fail-closed)
        if (method !== 'add' || args.length !== 1 || !args[0] || typeof args[0] !== 'object') {
            return null
        }

        let newId = result?.id;

        if (typeof newId !== 'string' || newId === '') {
            return null
        }

        let targetSubtreePath = deriveSubtreePath(newId, cid => Neo.getComponent(cid)?.parentId);

        if (!targetSubtreePath) {
            return null
        }

        return {
            sequenceId  : `${newId}:${++this.undoSequence}`,
            originWriter: {agentId: context.agentId, sessionId: context.sessionId},
            targetSubtreePath,
            forward     : {tool: 'create_component', args: {parentId: id, config: args[0]}},
            reverse     : {tool: 'call_method', args: {id: newId, method: 'destroy', args: [true]}},
            label       : `create ${args[0].ntype || args[0].className || 'component'} in ${id}`
        }
    }

    /**
     * Builds the reverse-op for a `remove_component` write — `remove⁻¹ = insert(index, config)` on the parent,
     * snapshotting the destroyed component's parent + tree index + a JSON-safe config BEFORE the destroy runs.
     * **Server-stamped only** (`undoKind === 'remove_component'`), canonical `destroy(true)` shape, writer identity
     * present, not an undo replay — else `null`, so {@link #recordUndo} no-ops (a generic `call_method` stays
     * non-undoable). Position-preserving: the reverse re-inserts at the original `index` (not an appending re-create),
     * so undo restores tree order. The config is a documented JSON-safe `toJSON` snapshot (serializable-config bound,
     * not full live-state fidelity); the data-not-code + payload-cap guards in {@link Neo.ai.TransactionService} bound it.
     * @param {Object} params
     * @param {Object|null} params.context  The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @param {String} params.id  The component id being destroyed.
     * @param {String} params.method
     * @param {Array} params.args
     * @param {String} [params.undoKind]  The server-stamped capture marker.
     * @param {Neo.component.Base} params.instance  The live component, read BEFORE destroy.
     * @returns {Object|null} A reverse-record op, or `null` when the call is not a capturable remove.
     * @protected
     */
    buildRemoveReverse({context, id, method, args, undoKind, instance}) {
        if (undoKind !== 'remove_component' || context?.undoReplay) {
            return null
        }

        if (!context?.agentId || !context?.sessionId) {
            return null
        }

        // canonical remove shape only — the server stamps destroy(true); any other shape is dropped (fail-closed)
        if (method !== 'destroy' || args.length !== 1 || args[0] !== true) {
            return null
        }

        let
            parentId = instance.parentId,
            parent   = parentId ? Neo.getComponent(parentId) : null;

        if (!parent || typeof parent.indexOf !== 'function') {
            return null // a parentless / unresolvable target cannot be re-inserted — fail-closed
        }

        let
            index  = parent.indexOf(id),
            config = this.safeSerialize(typeof instance.toJSON === 'function' ? instance.toJSON() : null);

        if (index < 0 || !config || typeof config !== 'object') {
            return null
        }

        let targetSubtreePath = deriveSubtreePath(parentId, cid => Neo.getComponent(cid)?.parentId);

        if (!targetSubtreePath) {
            return null
        }

        return {
            sequenceId  : `${id}:${++this.undoSequence}`,
            originWriter: {agentId: context.agentId, sessionId: context.sessionId},
            targetSubtreePath,
            forward     : {tool: 'remove_component', args: {componentId: id}},
            reverse     : {tool: 'call_method', args: {id: parentId, method: 'insert', args: [index, config]}},
            label       : `remove ${id} from ${parentId}`
        }
    }

    /**
     * @summary Builds the reverse-op for a `set_instance_properties` write — `set⁻¹ = set(oldValues)`, capturing the pre-set
     * values. Returns `null` for a legacy / unattributed write (no writer identity ⇒ no per-writer undo stack) or an
     * unresolvable target, so {@link #recordUndo} no-ops. The reverse is a re-dispatchable validated tool descriptor —
     * data-not-code, per the Neural Link capability boundary.
     * @param {Object} params
     * @param {Object|null} params.context  The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @param {String} params.id
     * @param {Neo.core.Base} params.instance
     * @param {Object} params.properties
     * @returns {Object|null} A reverse-record op, or `null` when the write is not capturable.
     * @protected
     */
    buildSetReverse({context, id, instance, properties}) {
        if (!context?.agentId || !context?.sessionId) {
            return null
        }

        let targetSubtreePath = deriveSubtreePath(id, cid => Neo.getComponent(cid)?.parentId);

        if (!targetSubtreePath) {
            return null
        }

        let me = this, oldValues;

        try {
            let {values} = me.getPropertyEndpoint(instance, properties);

            // Only names reported as unknown are outside the inverse. A declared undefined
            // property cannot round-trip through JSON, so it must invalidate the capture.
            for (const key of Object.keys(values)) {
                if (!(key in instance)) delete values[key]
            }
            oldValues = JSON.parse(JSON.stringify(values));
            if (!Neo.isEqual(values, oldValues)) oldValues = null
        } catch {
            oldValues = null
        }

        return {
            sequenceId  : `${id}:${++me.undoSequence}`,
            originWriter: {agentId: context.agentId, sessionId: context.sessionId},
            targetSubtreePath,
            forward     : {tool: 'set_instance_properties', args: {id, properties}},
            reverse     : {tool: 'set_instance_properties', args: {id, properties: oldValues}},
            label       : `set ${Object.keys(properties).join(', ')} on ${id}`
        }
    }

    /**
     * Calls a method on a specific instance.
     * @param {Object} params
     * @param {String} params.id
     * @param {String} params.method
     * @param {Array}  [params.args]
     * @param {Object|null} [context] The Bridge-stamped agent writer pair (2nd dispatch arg); null/undefined = legacy.
     * @returns {Object}
     */
    async callMethod({id, method, args=[], undoKind}, context) {
        let me       = this,
            instance = Neo.get(id);

        if (!instance) {
            throw new Error(`Instance not found: ${id}`)
        }

        let
            pathArray  = method.split('.'),
            methodName = pathArray.pop(),
            scope      = pathArray.length < 1 ? instance : Neo.ns(pathArray.join('.'), false, instance);

        if (!scope || typeof scope[methodName] !== 'function') {
            throw new Error(`Method not found: ${method} on instance ${id}`)
        }

        let acquisition = me.assertWritable(context, id);

        let mutationStarted = false;

        try {
            // remove_component reverse-capture must snapshot the component's re-creatable state BEFORE destroy runs (the
            // instance is gone afterwards); create_component's capture is post-call (the new child's id is the `add`
            // return). A server-stamped marker + the canonical shape gate each; a generic call_method + an undo replay
            // capture nothing. See {@link #buildRemoveReverse} / {@link #buildCreateReverse}.
            Action.assertCanInstall({config: args, host: instance, writer: 'agent'});
            let removeOp = me.buildRemoveReverse({context, id, method, args, undoKind, instance});

            mutationStarted = true;
            let result = await scope[methodName].call(scope, ...args);

            me.recordUndo(context, removeOp || me.buildCreateReverse({context, id, method, args, undoKind, result}));
            let serializedResult = me.safeSerialize(result);

            me.finishWritable(acquisition);

            return {result: serializedResult}
        } catch (error) {
            me.failWritable(acquisition, error, mutationStarted ? 'unknown' : 'pre-mutation');
            throw error
        }
    }

    /**
     * @summary Collects findings for a sent array config whose created value holds nested instances.
     * @param {Object} params
     * @param {*} params.actualValue The created value for the array config.
     * @param {Object[]} params.findings The collected findings.
     * @param {String} params.key The config key holding the array.
     * @param {String} params.keyPath The path of the array config.
     * @param {Object[]} params.sent The sent array.
     * @protected
     */
    collectCreateArrayFindings({actualValue, findings, key, keyPath, sent}) {
        let me          = this,
            actualItems = Array.isArray(actualValue)
                ? actualValue
                : Neo.typeOf(actualValue) === 'NeoInstance' && Array.isArray(actualValue.items)
                    ? actualValue.items
                    : null;

        if (!actualItems) {
            return
        }

        let entries = key === 'columns'
            ? me.flattenCreateColumns(sent, keyPath)
            : sent.map((config, index) => ({config, path: `${keyPath}[${index}]`}));

        entries.forEach((entry, index) => {
            let actualItem = actualItems[index];

            if (entry.config && typeof entry.config === 'object' && !Array.isArray(entry.config) &&
                Neo.typeOf(actualItem) === 'NeoInstance') {
                let extraClasses = key === 'columns'
                    ? [Neo.ns('Neo.grid.header.Button', false)]
                    : [];

                me.collectCreateFindings({
                    sent  : entry.config,
                    actual: actualItem,
                    cls   : actualItem.constructor,
                    extraClasses,
                    path  : entry.path,
                    findings
                })
            }
        })
    }

    /**
     * @summary Collects the config findings of a sent `create_instance` tree against the created instance.
     * @param {Object} params
     * @param {Object} params.sent The sent config object at this node.
     * @param {Neo.core.Base} params.actual The created instance at this node.
     * @param {Function} params.cls The class of `params.actual`.
     * @param {Function[]} [params.extraClasses=[]] Additional classes whose configs belong to this node.
     * @param {String} params.path The path of this node inside the sent config.
     * @param {Object[]} params.findings The collected findings.
     * @protected
     */
    collectCreateFindings({sent, actual, cls, extraClasses=[], path, findings}) {
        let me = this;

        if (!sent || typeof sent !== 'object' || Array.isArray(sent)) {
            return
        }

        let info = me.getCreateClassInfo(cls, extraClasses);

        Object.entries(sent).forEach(([key, value]) => {
            if (key === 'className' || key === 'ntype' || key === 'module') {
                return
            }

            let keyPath = path ? `${path}.${key}` : key;

            if (!info.knownNames.has(key)) {
                let nearest = me.getCreateNearestName({cls, extraClasses, key});

                findings.push({type: 'unknown', path: keyPath, ...(nearest && {nearest})});
                return
            }

            let actualValue = me.getCreateActualValue({instance: actual, key}),
                scalar      = me.getCreateScalar(actualValue);

            if (scalar.isScalar) {
                let sentScalar = value === null || ['boolean', 'number', 'string'].includes(typeof value);

                if (!sentScalar || scalar.value !== (value ?? null)) {
                    findings.push({type: 'actual', path: keyPath, value: scalar.value})
                }
            }

            if (!value || typeof value !== 'object') {
                return
            }

            if (Array.isArray(value)) {
                me.collectCreateArrayFindings({actualValue, findings, key, keyPath, sent: value})
            } else if (Neo.typeOf(actualValue) === 'NeoInstance') {
                if (me.shouldRecurseCreateConfig({actualValue, key, sent: value})) {
                    me.collectCreateFindings({
                        sent  : value,
                        actual: actualValue,
                        cls   : actualValue.constructor,
                        path  : keyPath,
                        findings
                    })
                }
            } else if (Array.isArray(actualValue) && actualValue.some(item => Neo.typeOf(item) === 'NeoInstance')) {
                Object.entries(value).forEach(([ref, item], index) => {
                    let actualItem = actualValue.find(candidate => candidate?.reference === ref) || actualValue[index];

                    if (item && typeof item === 'object' && !Array.isArray(item) && Neo.typeOf(actualItem) === 'NeoInstance') {
                        me.collectCreateFindings({
                            sent  : item,
                            actual: actualItem,
                            cls   : actualItem.constructor,
                            path  : `${keyPath}.${ref}`,
                            findings
                        })
                    }
                })
            }
        })
    }

    /**
     * Commits the requester's open named transaction — the `commit_transaction` Neural Link tool. Closes the batch
     * {@link #beginTransaction} opened (`open → committed`), so its accumulated mutations become a single undoable unit
     * on the stack and the redo branch is cleared (a fresh committed mutation diverges history). The symmetric close of
     * the batch lifecycle.
     *
     * Fail-closed (never throws for an expected outcome): no writer identity, no stack authority, no open batch, or an
     * empty batch (no mutations captured — {@link Neo.ai.TransactionService#commit} drops it) → `{committed: false,
     * reason}`.
     * @param {Object} [params] No parameters — commits the requester's own open batch.
     * @param {Object|null} [context] The Bridge-stamped `{agentId, sessionId}` writer pair (2nd dispatch arg).
     * @returns {Promise<Object>} `{committed: Boolean, txId?: String, ops?: Number, reason?: String}`
     */
    async commitTransaction(params, context) {
        if (params?.groupId !== undefined) return this.groupBatchCommand('commit', params, context);
        let transactionService = this.client?.transactionService;

        if (!context?.agentId || !context?.sessionId) {
            return {committed: false, reason: 'no-writer-identity'}
        }

        if (!transactionService) {
            return {committed: false, reason: 'no-transaction-service'}
        }

        let
            stackId = {agentId: context.agentId, sessionId: context.sessionId},
            {open}  = transactionService.stackOf({id: stackId});

        if (!open) {
            return {committed: false, reason: 'no-open-transaction'}
        }

        // op count from the pre-commit snapshot (commit returns only {ok, reason}) — reported so the agent knows how
        // many mutations the batch folded into one undoable unit.
        let
            opCount      = open.ops.length,
            {ok, reason} = transactionService.commit({id: stackId, txId: open.txId});

        return ok ? {committed: true, txId: open.txId, ops: opCount} : {committed: false, reason}
    }

    /**
     * @summary Creates any JSON-addressable Neo instance, optionally attaching it to a container.
     *
     * `create_instance` is the general Neural Link creation primitive: standalone data/model/controller
     * instances use `Neo.create` / `Neo.ntype`; component creation with `parentId` first passes the target
     * container through the existing subtree write guard, then attaches the created instance via `parent.add`.
     * The captured undo reverse dispatches through the internal `destroy_instance` replay target.
     * @param {Object} params
     * @param {String} [params.className]
     * @param {Object} [params.config={}]
     * @param {String} [params.ntype]
     * @param {String} [params.parentId]
     * @param {Object|null} [context] The Bridge-stamped agent writer pair (2nd dispatch arg); null/undefined = legacy.
     * @returns {Object} `{id, className, parentId?}`
     */
    createInstance({className, config={}, ntype, parentId}, context) {
        let
            me           = this,
            createConfig = me.buildCreateInstanceConfig({className, config, ntype}),
            // Deep-snapshot the resolved config BEFORE instantiation: Neo.ntype / Neo.create → construct
            // consumes the `ntype` / `className` meta keys off createConfig, so the redo forward-op must
            // capture them from a pre-instantiation copy — else a redo re-dispatch has no class to
            // instantiate and fails closed ("provide `className` or `ntype`").
            reverseConfig = me.safeSerialize(createConfig),
            parent        = parentId ? Neo.getComponent(parentId) : null;

        Action.assertCanInstall({config: createConfig, host: parent, writer: 'agent'});

        let acquisition = null,
            instance,
            mutationStarted = false,
            rollbackComplete = false;

        if (parentId) {
            if (!parent) {
                throw new Error(`Parent component not found: ${parentId}`)
            }

            if (typeof parent.add !== 'function') {
                throw new Error(`Parent is not a container: ${parentId}`)
            }

            acquisition = me.assertWritable(context, parentId)
        }

        try {
            // Construction can register an instance before throwing, so failures from this point are
            // conservatively unknown unless the parent-add rollback below completes.
            mutationStarted = true;
            instance = createConfig.ntype ? Neo.ntype(createConfig) : Neo.create(createConfig);

            if (!instance) {
                throw new Error('create_instance: Neo.create returned no instance.')
            }

            let attachedInstance = instance;

            if (parent) {
                try {
                    attachedInstance = parent.add(instance)
                } catch (error) {
                    instance.destroy();
                    rollbackComplete = true;
                    throw error
                }
            }

            me.recordUndo(context, me.buildCreateInstanceReverse({
                config  : reverseConfig,
                context,
                instance: attachedInstance,
                parentId
            }));

            let result = {
                id       : attachedInstance.id,
                className: attachedInstance.className
            };

            if (parentId) {
                result.parentId = parentId
            }

            Object.assign(result, me.getCreateDeviations({
                sent    : reverseConfig,
                instance: attachedInstance
            }));

            me.finishWritable(acquisition);

            return result
        } catch (error) {
            me.failWritable(
                acquisition,
                error,
                rollbackComplete ? 'rollback-complete' : mutationStarted ? 'unknown' : 'pre-mutation'
            );
            throw error
        }
    }

    /**
     * @summary Internal undo/redo replay target that destroys an instance created by `create_instance`.
     *
     * This method is deliberately not exposed as an MCP tool. It is reachable through the in-app dispatcher so the
     * transaction stack can replay a data-only reverse descriptor. Component instances still re-enter subtree
     * write-guard enforcement; standalone instances are destroyed directly because they have no component path.
     * @param {Object} params
     * @param {String} params.id
     * @param {Object|null} [context] The Bridge-stamped agent writer pair.
     * @returns {Object}
     */
    destroyInstance({id}, context) {
        let me = this;

        if (!context?.undoReplay) {
            throw new Error('destroy_instance is an internal undo/redo replay target.')
        }

        let instance = Neo.get(id);

        if (!instance) {
            throw new Error(`Instance not found: ${id}`)
        }

        if (Neo.getComponent(id)) {
            let acquisition = me.assertWritable(context, id);

            try {
                instance.destroy(true);
                me.finishWritable(acquisition)
            } catch (error) {
                me.failWritable(acquisition, error, 'unknown');
                throw error
            }
        } else {
            instance.destroy()
        }

        return {destroyed: true, id}
    }

    /**
     * Finds instances matching a selector.
     * @param {Object} params
     * @param {Object} params.selector
     * @param {String[]} [params.returnProperties]
     * @returns {Object}
     */
    findInstances({selector, returnProperties}) {
        let instances = Neo.manager.Instance.find(selector).map(instance => {
            if (Array.isArray(returnProperties) && returnProperties.length > 0) {
                let props = {};
                returnProperties.forEach(prop => {
                    props[prop] = this.safeSerialize(Neo.ns(prop, false, instance))
                });

                return {
                    className : instance.className,
                    id        : instance.id,
                    properties: props
                }
            }

            return instance.toJSON()
        });

        return {instances}
    }

    /**
     * @summary Flattens sent grid column configs, keeping the path of each leaf column.
     * @param {Object[]} columns The sent column configs.
     * @param {String} path The path of the columns array.
     * @returns {Object[]} `{config, path}` entries for the leaf columns.
     * @protected
     */
    flattenCreateColumns(columns, path) {
        let result = [];

        columns.forEach((entry, index) => {
            let entryPath = `${path}[${index}]`;

            if (entry && Array.isArray(entry.columns)) {
                result.push(...this.flattenCreateColumns(entry.columns, `${entryPath}.columns`));
            } else {
                result.push({config: entry, path: entryPath});
            }
        });

        return result
    }

    /**
     * @summary Reads the value a created instance holds for a sent config, without invoking a lazy getter.
     * @param {Object} params
     * @param {Neo.core.Base} params.instance The created instance.
     * @param {String} params.key The sent config name.
     * @returns {*} The stored value.
     * @protected
     */
    getCreateActualValue({instance, key}) {
        if (instance.isConfig(key)) {
            let backing = `_${key}`;

            if (backing in instance) {
                return instance[backing]
            }
        }

        return instance[key]
    }

    /**
     * @summary Caches the names a class accepts for `create_instance`: its configs, accessors and pre-construct fields.
     * @param {Function} cls The created instance's class.
     * @param {Function[]} [extraClasses=[]] Additional classes whose configs belong to the same node.
     * @returns {Object} `{knownNames: Set<String>, configNames: Set<String>}`.
     * @protected
     */
    getCreateClassInfo(cls, extraClasses=[]) {
        let me     = this,
            cached = me.#createClassInfo.get(cls);

        if (!cached) {
            let knownNames  = new Set(),
                configNames = new Set(),
                ctor        = cls;

            while (ctor && ctor !== Function.prototype) {
                if (ctor.config) {
                    Object.keys(ctor.config).forEach(name => {
                        knownNames.add(name);
                        configNames.add(name)
                    })
                }

                let proto = ctor.prototype;

                if (proto) {
                    Object.getOwnPropertyNames(proto).forEach(name => {
                        if (name === 'constructor') {
                            return
                        }

                        let descriptor = Object.getOwnPropertyDescriptor(proto, name);

                        if (descriptor && (typeof descriptor.get === 'function' || typeof descriptor.set === 'function')) {
                            knownNames.add(name)
                        }
                    })
                }

                ctor = Object.getPrototypeOf(ctor)
            }

            try {
                let probe = new cls();

                Object.getOwnPropertyNames(probe).forEach(name => knownNames.add(name))
            } catch {
                // A class that cannot be probed without construct() contributes its configs and accessors only.
            }

            cached = {knownNames, configNames};
            me.#createClassInfo.set(cls, cached)
        }

        if (extraClasses.length === 0) {
            return cached
        }

        let knownNames  = new Set(cached.knownNames),
            configNames = new Set(cached.configNames);

        extraClasses.forEach(extra => {
            if (!extra) {
                return
            }

            let info = me.getCreateClassInfo(extra);

            info.knownNames.forEach(name => knownNames.add(name));
            info.configNames.forEach(name => configNames.add(name))
        });

        return {knownNames, configNames}
    }

    /**
     * @summary Names what a `create_instance` tree left different from what was sent, so an agent learns it from the answer.
     * @param {Object} params
     * @param {Object} params.sent The sent config tree.
     * @param {Neo.core.Base} params.instance The created instance.
     * @returns {Object} Empty when everything stands as sent. Otherwise `unknown`, the paths the class does not know
     * (with `nearest` when one config is obvious), and `actual`, the scalar that stands under each path in place of
     * what was sent. When more than {@link #maxCreateFindings} findings exist, the answer lists the first ones and
     * carries `total` with the full count.
     * @protected
     */
    getCreateDeviations({sent, instance}) {
        let findings = [],
            max      = this.constructor.maxCreateFindings;

        this.collectCreateFindings({
            sent,
            actual: instance,
            cls   : instance.constructor,
            path  : '',
            findings
        });

        if (findings.length === 0) {
            return {}
        }

        let total   = findings.length,
            listed  = findings.slice(0, max),
            unknown = [],
            actual  = {};

        listed.forEach(finding => {
            if (finding.type === 'unknown') {
                unknown.push(finding.nearest ? {path: finding.path, nearest: finding.nearest} : finding.path)
            } else {
                actual[finding.path] = finding.value
            }
        });

        return {
            ...(Object.keys(actual).length > 0 && {actual}),
            ...(total > max && {total}),
            ...(unknown.length > 0 && {unknown})
        }
    }

    /**
     * @summary Finds the one config name of a class that is an obvious correction for an unknown name.
     * @param {Object} params
     * @param {Function} params.cls The created instance's class.
     * @param {Function[]} [params.extraClasses=[]] Additional classes whose configs belong to the same node.
     * @param {String} params.key The unknown sent name.
     * @returns {String|null} The nearest config name, or `null` when none is obvious.
     * @protected
     */
    getCreateNearestName({cls, extraClasses=[], key}) {
        let me       = this,
            info     = me.getCreateClassInfo(cls, extraClasses),
            lowerKey = key.toLowerCase(),
            best     = null,
            bestDist = Infinity,
            tied     = false,
            skip     = new Set(['className', 'module', 'ntype']);

        info.configNames.forEach(name => {
            if (skip.has(name) || name.startsWith('_')) {
                return
            }

            let dist = me.getEditDistance(lowerKey, name.toLowerCase());

            if (dist < bestDist) {
                best     = name;
                bestDist = dist;
                tied     = false
            } else if (dist === bestDist) {
                tied = true
            }
        });

        return best && !tied && bestDist <= 2 ? best : null
    }

    /**
     * @summary Returns a scalar value for the answer, or marks a non-scalar as not reportable.
     * @param {*} value The value that stands.
     * @returns {Object} `{isScalar: Boolean, value?: *}`.
     * @protected
     */
    getCreateScalar(value) {
        if (value === undefined) {
            return {isScalar: true, value: null}
        }

        if (value === null || ['boolean', 'string'].includes(typeof value) || Number.isFinite(value)) {
            return {isScalar: true, value}
        }

        return {isScalar: false}
    }

    /**
     * @summary Computes the Levenshtein edit distance between two names.
     * @param {String} a First name.
     * @param {String} b Second name.
     * @returns {Number}
     * @protected
     */
    getEditDistance(a, b) {
        let rows = a.length + 1,
            cols = b.length + 1,
            prev = Array.from({length: cols}, (_, index) => index);

        for (let i = 1; i < rows; i++) {
            let current = [i];

            for (let j = 1; j < cols; j++) {
                current[j] = Math.min(
                    prev[j] + 1,
                    current[j - 1] + 1,
                    prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
                )
            }

            prev = current
        }

        return prev[cols - 1]
    }

    /**
     * Retrieves properties from a specific instance by its ID.
     * @param {Object} params
     * @param {String} params.id
     * @param {String[]} params.properties
     * @returns {Object}
     */
    getInstanceProperties({id, properties}) {
        let
            instance = Neo.get(id),
            result   = {};

        if (!instance) {
            throw new Error(`Instance not found: ${id}`)
        }

        properties.forEach(property => {
            result[property] = this.safeSerialize(Neo.ns(property, false, instance))
        });

        return {properties: result}
    }

    /**
     * @summary Captures only the properties touched by a set, after the target normalized the request.
     * @param {Neo.core.Base} instance   Target of the write
     * @param {Object}        properties Requested properties
     * @returns {Object} Local target identity and adopted values
     * @protected
     */
    getPropertyEndpoint(instance, properties) {
        let targets = this.#propertyTargets,
            values  = {};

        if (!targets.has(instance)) targets.set(instance, Neo.getId('property-target'));

        for (const key of Object.keys(properties)) {
            values[key] = this.getReplayValue(instance, key)
        }

        return {target: targets.get(instance), values}
    }

    /**
     * @summary Checks a replay before its first dispatch. Repeated edits must join at each intermediate value,
     * while only the first encounter of a property in replay order reads the live target.
     * @param {Object[]} ops Operations in replay order
     * @param {String}   action Undo or redo
     * @returns {String|null} The conflicting target and property, without disclosing either value
     * @protected
     */
    getReplayConflict(ops, action) {
        let projected = new Map(),
            targets   = this.#propertyTargets,
            undo      = action === 'undo';

        for (const {endpoint, forward, reverse} of ops) {
            if (!endpoint) continue;

            let {id, properties} = forward.args,
                instance         = Neo.get(id),
                after            = endpoint.values,
                before           = reverse.args.properties,
                values           = projected.get(id) ?? new Map();

            projected.set(id, values);

            for (const key of Object.keys(properties)) {
                // Unknown names were reported to the writer. Undo leaves their values alone.
                let original = Object.hasOwn(before, key) ? before[key] : after[key],
                    expected = undo ? after[key] : original;

                if (!instance || instance.isDestroyed || targets.get(instance) !== endpoint.target ||
                    !Object.hasOwn(after, key) ||
                    !Neo.isEqual(values.has(key) ? values.get(key) : this.getReplayValue(instance, key), expected)) {
                    return `stale-property: ${id}.${key}`
                }

                values.set(key, undo ? original : after[key])
            }
        }

        return null
    }

    /**
     * @summary Reads the live endpoint at capture and replay. Collections adopt child instances whose generated
     * ids and listeners change on every recreation. Compare the options the collection can reconstruct.
     * @param {Neo.core.Base} instance Target of the write
     * @param {String}        key      Property being checked
     * @returns {*} The property value or its ordered collection descriptors
     * @protected
     */
    getReplayValue(instance, key) {
        let value = instance[key];

        if (!Array.isArray(value) || key !== 'filters' && key !== 'sorters') return value;

        let cls    = key === 'filters' ? Neo.collection?.Filter : Neo.collection?.Sorter,
            result = [];

        for (const item of value) {
            if (!cls || item?.constructor !== cls) return value;

            let config = {};

            for (const name of Object.keys(cls.config)) {
                if (!Object.hasOwn(Neo.core.Base.config, name) &&
                    !['directionMultiplier', 'isUpdating', 'listenerApplied', 'listeners'].includes(name)) {
                    config[name] = item[name]
                }
            }

            result.push(config)
        }

        return result
    }

    /**
     * @summary Names what a write left different from what was sent, so an agent learns it from the answer and not from a second call.
     *
     * A `beforeSet…` hook may keep the old value or change the new one, and `set()` puts a name that is no config onto the
     * instance as a plain field. From outside both look like success.
     * @param {Object} params
     * @param {Neo.core.Base} params.instance
     * @param {Object} params.properties What was sent.
     * @param {String[]} params.unknown The sent names the instance did not have before the write.
     * @returns {Object} Empty when everything stands as sent. Otherwise `actual`, the scalar that stands under each name in place
     * of what was sent, and `unknown`. Where an object, an array or an instance stands, nothing is said: it was merged or
     * created from what was sent, and an echo would cost the agent more than it tells. Nor where JSON has no word for what
     * stands, as for a function.
     * @protected
     */
    getSetDeviations({instance, properties, unknown}) {
        let actual = {};

        if (!instance.isDestroyed) {
            Object.entries(properties).forEach(([key, value]) => {
                let current = instance[key] ?? null;

                if (current !== (value ?? null) && (current === null || ['boolean', 'string'].includes(typeof current) || Number.isFinite(current))) {
                    actual[key] = current
                }
            })
        }

        return {
            ...(Object.keys(actual).length > 0 && {actual}),
            ...(unknown.length > 0 && {unknown})
        }
    }

    /**
     * @summary Routes named dock preparation to the Group, leaving non-dock sessions separate.
     * @param {String} action begin, commit or abort.
     * @param {Object} params Group and optional name.
     * @param {Object|null} context Current attributed caller.
     * @returns {Promise<Object>} Structured command outcome.
     */
    async groupBatchCommand(action, {groupId, name}, context) {
        let me      = this,
            flag    = {begin: 'opened', commit: 'committed', abort: 'aborted'}[action],
            manager = Neo.manager?.Transaction,
            owner   = me.transactionOwner(context);
        if (!owner) return {[flag]: false, reason: 'no-writer-identity'};
        if (!manager?.get(groupId)) return {[flag]: false, reason: 'unknown-group', groupId};
        if (me.client?.transactionService?.openTxId({id: context})) {
            return {[flag]: false, reason: 'mixed-dock-non-dock-batch'}
        }
        try {
            let run = () => manager[`${action}Batch`]({groupId, owner, name,
                limit     : me.client?.transactionService?.maxOpsPerTransaction,
                provenance: {agentId: context.agentId, sessionId: context.sessionId}});
            let result = await (action === 'commit' ? me.withGroupWrite(groupId, context, run) : run());
            return {[flag]: action !== 'abort' || result, groupId,
                txId: result?.transactionId ?? result?.id ?? null}
        } catch (error) {
            return {[flag]: false, groupId, reason: error.message}
        }
    }

    /**
     * Lists the requester's transaction history — the `list_transactions` Neural Link tool (read-only audit view).
     *
     * A non-consuming projection of the writer's undo state ({@link Neo.ai.TransactionService#stackOf}): the
     * `committed` stack (undoable, newest last) + the `redo` branch (redoable). Each entry is summarized to
     * `{txId, status, opCount, labels}` — the user-facing op labels, NOT the raw forward/reverse descriptors (those
     * are internal). Read-only: no enforcement, no replay, never mutates the stack. Returns empty lists (never
     * throws) for a legacy / no-writer-identity caller or an absent stack authority.
     * @param {Object} [params] No parameters — lists the requester's own stack.
     * @param {Object|null} [context] The Bridge-stamped `{agentId, sessionId}` writer pair (2nd dispatch arg).
     * @returns {Promise<Object>} `{committed: Object[], redo: Object[]}` — each entry `{txId, status, opCount, labels}`.
     */
    async listTransactions(params, context) {
        if (params?.groupId !== undefined) {
            let group = Neo.manager?.Transaction?.get(params.groupId);
            if (!group) return {groupId: params.groupId, committed: [], redo: [], reason: 'unknown-group'};
            let cursor = group.history?.cursor ?? -1;
            let rows   = (group.history?.rows ?? []).map((row, index) => ({txId: row.id,
                status: index <= cursor ? 'committed' : 'undone', opCount: row.participants.length,
                labels: [row.name ?? row.cause]}));
            return {groupId: group.id, cursor, committed: rows.slice(0, cursor + 1), redo: rows.slice(cursor + 1)}
        }
        let transactionService = this.client?.transactionService;

        if (!context?.agentId || !context?.sessionId || !transactionService) {
            return {committed: [], redo: []}
        }

        let
            {committed, redo} = transactionService.stackOf({id: {agentId: context.agentId, sessionId: context.sessionId}}),
            summarize         = tx => ({txId: tx.txId, status: tx.status, opCount: tx.ops.length, labels: tx.ops.map(op => op.label)});

        return {committed: committed.map(summarize), redo: redo.map(summarize)}
    }

    /**
     * @summary Moves the selected Group cursor through its compensating participant writer.
     * @param {String} groupId
     * @param {String} action undo or redo.
     * @param {Object} context Current caller provenance.
     * @returns {Promise<Object>} Structured cursor outcome.
     */
    async moveGroupCursor(groupId, action, context) {
        let flag = action === 'undo' ? 'undone' : 'redone', manager = Neo.manager?.Transaction;
        if (!manager?.get(groupId)) return {[flag]: false, reason: 'unknown-group', groupId};
        try {
            let result = await this.withGroupWrite(groupId, context, () => manager[action]({groupId,
                provenance: {agentId: context.agentId, sessionId: context.sessionId}}));
            return {[flag]: !!result.row, groupId, transactionId: result.transactionId,
                cursor: manager.get(groupId).history?.cursor ?? -1}
        } catch (error) {
            return {[flag]: false, groupId, reason: error.message}
        }
    }

    /**
     * @summary Refuses stale property endpoints before dispatch and replays under the current caller.
     * A refusal names the changed property and leaves both cursor branches available.
     * @param {String} action undo or redo.
     * @param {Object|null} context Current caller identity
     * @returns {Promise<Object>} The cursor outcome or a refusal with its reason
     */
    async moveLegacyCursor(action, context) {
        let me      = this,
            flag    = action === 'undo' ? 'undone' : 'redone',
            service = me.client?.transactionService;
        if (!me.transactionOwner(context)) return {[flag]: false, reason: 'no-writer-identity'};
        if (!service) return {[flag]: false, reason: 'no-transaction-service'};
        let id = {agentId: context.agentId, sessionId: context.sessionId},
            tx = service.peekReplay({action, id});
        if (!tx) return {[flag]: false, reason: `nothing-to-${action}`};
        let {ops} = tx, direction = action === 'undo' ? 'reverse' : 'forward';
        try {
            let reason = me.getReplayConflict(ops, action);

            if (reason) return {[flag]: false, reason};

            for (const op of ops) {
                // A previous dispatch awaited its acknowledgement. Recheck before writing the next target.
                if (op !== ops[0] && (reason = me.getReplayConflict([op], action))) {
                    return {[flag]: false, reason}
                }

                let result = await me.client.handleRequest(op[direction].tool, op[direction].args, {...context, undoReplay: true});
                if (!service.isReplayCurrent({action, id, tx})) return {[flag]: false, reason: 'stale-transaction'};
                if (result && ['applied', 'success', 'switched', 'replayed'].some(key => result[key] === false)) {
                    throw new Error(result.reason ?? result.errors?.join('; ') ?? 'operation refused')
                }
            }

            // A setter or observer may have changed a replayed value during publication.
            reason = me.getReplayConflict(ops.reverse(), action === 'undo' ? 'redo' : 'undo');
            if (reason) return {[flag]: false, reason}
        } catch (error) {
            return {[flag]: false, reason: `${action}-denied: ${error.message}`}
        }
        let {txId} = service[action]({id});
        return {[flag]: true, txId, [action === 'undo' ? 'reverted' : 'reapplied']: ops.length}
    }

    /**
     * @summary Redoes the selected dock Group, or the requester's non-dock stack when no Group is supplied.
     * @param {Object} [params] Optional explicit groupId.
     * @param {Object|null} context Current caller identity.
     * @returns {Promise<Object>} Structured redo outcome.
     */
    async redo(params, context) {
        return params?.groupId !== undefined
            ? this.moveGroupCursor(params.groupId, 'redo', context)
            : this.moveLegacyCursor('redo', context)
    }

    /**
     * @summary Rejects function-bearing config values on the app-side Bridge boundary.
     * @param {*} value
     * @param {String} [path='config']
     * @protected
     */
    rejectFunctionBearingCreateConfig(value, path='config') {
        if (typeof value === 'function') {
            throw new Error(`create_instance: function-bearing config is not supported at ${path}; pass a registered handler id string instead.`)
        }

        if (!value || typeof value !== 'object') {
            return
        }

        if (Array.isArray(value)) {
            value.forEach((item, index) => this.rejectFunctionBearingCreateConfig(item, `${path}[${index}]`));
            return
        }

        Object.entries(value).forEach(([key, item]) => {
            this.rejectFunctionBearingCreateConfig(item, `${path}.${key}`)
        })
    }

    /**
     * @summary Recursively rejects `module` class-reference keys at any depth on the app-side Bridge boundary.
     *
     * Mirrors {@link rejectFunctionBearingCreateConfig}: a nested `{items: [{module: 'Neo.button.Base'}]}`
     * must be rejected at the boundary, not reach an internal `Container.createItem` TypeError.
     * @param {*} value
     * @param {String} [path='config']
     * @protected
     */
    rejectModuleBearingCreateConfig(value, path='config') {
        if (!value || typeof value !== 'object') {
            return
        }

        if (Array.isArray(value)) {
            value.forEach((item, index) => this.rejectModuleBearingCreateConfig(item, `${path}[${index}]`));
            return
        }

        if (Object.hasOwn(value, 'module')) {
            throw new Error(`create_instance: \`module\` is a class reference and cannot cross the Neural Link wire; declare \`ntype\` or \`className\` instead (found at ${path}.module).`)
        }

        Object.entries(value).forEach(([key, item]) => {
            this.rejectModuleBearingCreateConfig(item, `${path}.${key}`)
        })
    }

    /**
     * @summary Rejects non-data values in archived replay descriptors before they re-enter live dispatch.
     * @param {*} value
     * @param {String} [path='archive.ops']
     * @param {WeakSet} [seen]
     * @protected
     */
    rejectNonDataReplayValue(value, path='archive.ops', seen=new WeakSet()) {
        if (typeof value === 'function') {
            throw new Error(`replay_transaction: non-data function value is not supported at ${path}.`)
        }

        if (!value || typeof value !== 'object') {
            return
        }

        if (seen.has(value)) {
            throw new Error(`replay_transaction: cyclic data is not supported at ${path}.`)
        }

        seen.add(value);

        let prototype = Object.getPrototypeOf(value);

        if (!Array.isArray(value) && prototype && prototype !== Object.prototype) {
            throw new Error(`replay_transaction: class-backed data cannot be replayed at ${path}.`)
        }

        if (Object.hasOwn(value, 'module')) {
            throw new Error(`replay_transaction: \`module\` class references cannot be replayed at ${path}.module.`)
        }

        if (Array.isArray(value)) {
            value.forEach((item, index) => this.rejectNonDataReplayValue(item, `${path}[${index}]`, seen));
            return
        }

        Object.entries(value).forEach(([key, item]) => {
            this.rejectNonDataReplayValue(item, `${path}.${key}`, seen)
        })
    }

    /**
     * Replays archived forward ops into the live heap as a fresh, undoable named transaction. Replay deliberately
     * does NOT set `undoReplay`: each forward op re-enters normal write enforcement as the current requester and is
     * captured into a new transaction, so the replay result can be undone normally. On a partial failure the replay
     * transaction record is aborted to avoid publishing an incoherent undo unit; any already-applied UI mutation stays
     * applied, matching the existing abort semantics.
     * @param {Object} params
     * @param {String} params.archiveId
     * @param {String} params.sourceTxId
     * @param {Number} [params.sourceCommittedAt]
     * @param {Object} [params.sourceOriginWriter]
     * @param {Object[]} params.ops
     * @param {Object|null} [context] The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @returns {Promise<Object>} `{replayed:Boolean, txId?:String, ops?:Number, sourceArchiveId?:String, reason?:String}`
     */
    async replayTransaction({groupId, archiveId, sourceTxId, sourceCommittedAt, sourceOriginWriter, ops}={}, context) {
        let me                 = this,
            transactionService = me.client?.transactionService;

        if (!context?.agentId || !context?.sessionId) {
            return {replayed: false, reason: 'no-writer-identity'}
        }

        if (!transactionService) {
            return {replayed: false, reason: 'no-transaction-service'}
        }

        if (typeof archiveId !== 'string' || archiveId === '') {
            return {replayed: false, reason: 'archive-id-required'}
        }

        if (!Array.isArray(ops) || ops.length === 0) {
            return {replayed: false, reason: 'invalid-archive-ops'}
        }

        if (ops.some(op => op?.workspaceKey !== undefined)) {
            if (ops.some(op => typeof op?.workspaceKey !== 'string' || !op.workspaceKey ||
                !Object.hasOwn(op, 'before') || !Object.hasOwn(op, 'after') || op.forward !== undefined)) {
                return {replayed: false, reason: 'mixed-dock-non-dock-batch'}
            }
            try {
                me.rejectNonDataReplayValue(ops);
                let result = await me.withGroupWrite(groupId, context, () => Neo.manager.Transaction.write({
                    groupId, cause: 'replay', provenance: {agentId: context.agentId, sessionId: context.sessionId},
                    descriptor: {archiveId, sourceTxId: sourceTxId ?? null},
                    changes   : ops.map(({workspaceKey, after}) => ({workspaceKey, input: after}))
                }));
                return {replayed: true, groupId, txId: result.row?.id ?? result.transactionId,
                    ops: ops.length, sourceArchiveId: archiveId}
            } catch (error) {
                return {replayed: false, groupId, reason: error.message}
            }
        }

        let dockOps = ops.filter(op => op?.forward?.tool === 'execute_dock_operation');
        if (dockOps.length && dockOps.length !== ops.length) {
            return {replayed: false, reason: 'mixed-dock-non-dock-batch'}
        }

        for (const op of ops) {
            if (!op?.forward || typeof op.forward.tool !== 'string' || !op.forward.args || typeof op.forward.args !== 'object') {
                return {replayed: false, reason: 'invalid-archive-ops'}
            }

            try {
                me.rejectNonDataReplayValue(op.forward.args)
            } catch (error) {
                return {replayed: false, reason: error.message}
            }
        }

        if (groupId !== undefined || dockOps.length) {
            let manager = Neo.manager?.Transaction, group = manager?.get(groupId);
            if (!group) return {replayed: false, reason: 'unknown-group'};
            if (dockOps.length !== ops.length) return {replayed: false, reason: 'mixed-dock-non-dock-batch'};
            let changes = new Map();
            for (const {forward: {args}} of ops) {
                let key = args.workspaceKey ?? [...group.participants]
                    .find(([, participant]) => participant.componentId === args.componentId)?.[0];
                if (!key || group.participants.get(key)?.domain !== 'dock') {
                    return {replayed: false, reason: 'dock-participant-not-found'}
                }
                if (!changes.has(key)) changes.set(key, []);
                changes.get(key).push(args.descriptor)
            }
            try {
                let result = await me.withGroupWrite(groupId, context, () => manager.write({groupId, cause: 'replay',
                    provenance: {agentId: context.agentId, sessionId: context.sessionId},
                    descriptor: {archiveId, sourceTxId: sourceTxId ?? null},
                    changes   : [...changes].map(([workspaceKey, operations]) => ({workspaceKey, input: {operations}}))}));
                return {replayed: true, groupId, txId: result.row?.id ?? result.transactionId,
                    ops: ops.length, sourceArchiveId: archiveId}
            } catch (error) {
                return {replayed: false, groupId, reason: error.message}
            }
        }

        let
            stackId = {agentId: context.agentId, sessionId: context.sessionId},
            txId    = `replay:${archiveId}`,
            opened  = transactionService.begin({
                id      : stackId,
                txId,
                metadata: {
                    replayOf: {
                        archiveId,
                        committedAt : sourceCommittedAt ?? null,
                        originWriter: sourceOriginWriter ?? null,
                        txId        : sourceTxId ?? null
                    },
                    replayWriter: stackId
                }
            });

        if (!opened.ok) {
            return {replayed: false, reason: opened.reason}
        }

        try {
            for (const op of ops) {
                await me.client.handleRequest(op.forward.tool, op.forward.args, context)
            }
        } catch (error) {
            transactionService.abort({id: stackId, txId});
            return {replayed: false, reason: `replay-denied: ${error.message}`, sourceArchiveId: archiveId}
        }

        let {ok, reason} = transactionService.commit({id: stackId, txId});

        return ok
            ? {replayed: true, txId, ops: ops.length, sourceArchiveId: archiveId}
            : {replayed: false, reason, sourceArchiveId: archiveId}
    }

    /**
     * Returns a data-only snapshot of one committed transaction for Brain-side archive persistence.
     * The archive writer may only save its own current writer stack: provenance is preserved on the snapshot, but
     * the lookup remains keyed to the Bridge-stamped writer pair.
     * @param {Object} params
     * @param {String} params.txId
     * @param {Object|null} [context] The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @returns {Promise<Object>} `{saved:Boolean, transaction?:Object, reason?:String}`
     */
    async saveTransaction({groupId, txId}={}, context) {
        if (groupId !== undefined) {
            let group = Neo.manager?.Transaction?.get(groupId);
            let row   = group?.history?.rows.slice(0, group.history.cursor + 1)
                .find(row => row.id === txId || row.transactionId === txId);
            if (!row) return {saved: false, groupId, reason: group ? 'transaction-not-found' : 'unknown-group'};
            let ops = row.participants.map(({workspaceKey, before, after}) => ({
                workspaceKey, before, after,
                provenance: row.provenance
            }));
            return {saved: true, groupId, cursor: group.history.cursor, transaction: {
                domain      : 'dock', txId: row.id, status: 'committed', committedAt: row.recordedAt,
                originWriter: row.provenance.agentId ? row.provenance : null, ops
            }}
        }
        let transactionService = this.client?.transactionService;

        if (!context?.agentId || !context?.sessionId) {
            return {saved: false, reason: 'no-writer-identity'}
        }

        if (!transactionService) {
            return {saved: false, reason: 'no-transaction-service'}
        }

        if (typeof txId !== 'string' || txId === '') {
            return {saved: false, reason: 'tx-id-required'}
        }

        let   {committed} = transactionService.stackOf({id: {agentId: context.agentId, sessionId: context.sessionId}}),
              transaction = committed.find(tx => tx.txId === txId);

        if (!transaction) {
            return {saved: false, reason: 'transaction-not-found'}
        }

        return {saved: true, transaction}
    }

    /**
     * @summary Sets properties and retains the adopted values separately from the request used for Redo.
     * @param {Object} params
     * @param {String} params.id
     * @param {Object} params.properties
     * @param {Object|null} [context] The Bridge-stamped agent writer pair (2nd dispatch arg); null/undefined = legacy.
     * @returns {Object} `{success: true}`, plus what {@link #getSetDeviations} found.
     */
    setInstanceProperties({id, properties}, context) {
        let me       = this,
            instance = Neo.get(id);

        if (!instance) {
            throw new Error(`Instance not found: ${id}`)
        }

        Action.assertCanInstall({config: properties, host: instance, writer: 'agent'});
        let acquisition = me.assertWritable(context, id);

        let mutationStarted = false;

        try {
            // Capture the reverse (the pre-set values) BEFORE mutating, so an agent can undo this write. Best-effort +
            // fail-closed: only an enforcement-granted *agent* write (a writer identity in `context`) is captured, and a
            // malformed / unserializable reverse is dropped, never thrown into the write path. A replay
            // (`context.undoReplay`, set by {@link #undo} / {@link #redo}) is NOT captured — re-applying a captured op
            // must never enqueue a new transaction.
            let undoOp  = context?.undoReplay ? null : me.buildSetReverse({context, id, instance, properties}),
                unknown = Object.keys(properties).filter(key => !(key in instance));

            mutationStarted = true;
            // A copy, for set() deletes every key it is given that is no config
            instance.set({...properties});

            if (undoOp) {
                try {
                    undoOp.endpoint = me.getPropertyEndpoint(instance, properties)
                } catch {
                    // A getter that fails after adoption must not turn a successful write into a failed one.
                    undoOp.endpoint = null
                }
            }
            me.recordUndo(context, undoOp);
            me.finishWritable(acquisition);

            return {success: true, ...me.getSetDeviations({instance, properties, unknown})}
        } catch (error) {
            me.failWritable(acquisition, error, mutationStarted ? 'unknown' : 'pre-mutation');
            throw error
        }
    }

    /**
     * @summary Tells whether a sent plain object is a config tree for the instance it became.
     * @param {Object} params
     * @param {Neo.core.Base} params.actualValue The created instance.
     * @param {String} params.key The config key holding the object.
     * @param {Object} params.sent The sent object.
     * @returns {Boolean}
     * @protected
     */
    shouldRecurseCreateConfig({actualValue, key, sent}) {
        if (!sent || typeof sent !== 'object' || Array.isArray(sent)) {
            return false
        }

        if (Object.hasOwn(sent, 'ntype') || Object.hasOwn(sent, 'className')) {
            return true
        }

        return this.constructor.createNestedConfigKeys.has(key)
    }

    /**
     * @summary Undoes the selected dock Group, or the requester's non-dock stack when no Group is supplied.
     * @param {Object} [params] Optional explicit groupId.
     * @param {Object|null} context Current caller identity.
     * @returns {Promise<Object>} Structured undo outcome.
     */
    async undo(params, context) {
        return params?.groupId !== undefined
            ? this.moveGroupCursor(params.groupId, 'undo', context)
            : this.moveLegacyCursor('undo', context)
    }

    /**
     * @summary Enforces the current caller against the Group's live document owners before mutation.
     * @param {String} groupId
     * @param {Object} context Current caller, never archived provenance.
     * @param {Function} write Compensatable Group command.
     * @returns {Promise<Object>}
     */
    async withGroupWrite(groupId, context, write) {
        let me = this;

        if (!me.transactionOwner(context)) throw new Error('no-writer-identity');
        let group = Neo.manager.Transaction.get(groupId), acquired = [];
        if (!group) throw new Error('unknown-group');
        let ids = [...new Set([...group.participants.values()].filter(entry => entry.getDocument)
            .map(entry => entry.componentId))];
        if (!ids.length || ids.some(id => typeof id !== 'string' || !id)) throw new Error('dock-owner-unresolvable');
        try {
            for (const id of ids) acquired.push(me.assertWritable(context, id));
            return await write()
        } finally {
            acquired.forEach(acquisition => me.finishWritable(acquisition))
        }
    }
}

export default Neo.setupClass(InstanceService);
