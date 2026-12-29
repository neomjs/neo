import Action              from '../../manager/Action.mjs';
import Sorter              from '../../collection/Sorter.mjs';
import Service             from './Service.mjs';
import {deriveSubtreePath} from '../deriveSubtreePath.mjs';
import {
    executeReversibleAction,
    getPropertyEndpoint,
    getReplayConflict,
    getReplayValue,
    replayLegacyCursor
}                          from './replayState.mjs';

/** Flags-basis map key holding a walked node's capture-time prototype identity. @type {Symbol} */
const capturedPrototype = Symbol('capturedPrototype');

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
     * @member {WeakMap} #projectionMemberships Local identity proofs for collections without Store membership tokens.
     * @private
     */
    #projectionMemberships = new WeakMap()
    /**
     * @member {WeakMap} #propertyTargets Per-instance identities for local replay, including when a public id is reused.
     * @private
     */
    #propertyTargets = new WeakMap()
    /**
     * @member {Object[]} #orphanedReservations Reservations whose cleanup release threw, kept recoverable.
     * @private
     */
    #orphanedReservations = []

    /**
     * Maximum orphaned reservation handles retained across failed writes. A persistent release failure
     * cannot grow the list without bound across batches or sessions; the oldest entries drop off.
     * @member {Number} orphanLimit=100
     */
    orphanLimit = 100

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
     * @description When the whole-value JSON capture diverges, a projection write classifies per key
     * ({@link #isReferenceRestorable}): a key whose divergence is exactly the identity-fidelity class — members the
     * deep clone keeps by reference (functions, Neo instances) — keeps its LIVE reference as the restore value
     * instead of invalidating the capture, and the op carries those references heap-locally in `referenceRestore`
     * so the replay can restore the exact reference. Fidelity for such a member is identity
     * (restored === captured), which the read-back comparisons already verify for clone-kept references. Any other
     * divergence — a data-loss class neither a clone nor a reference restore can serve — invalidates the capture
     * exactly as before. Non-projection writes keep the all-or-nothing JSON capture.
     * @param {Object} params
     * @param {Object|null} params.context  The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @param {String} params.id
     * @param {Neo.core.Base} params.instance
     * @param {Object} params.properties
     * @param {Object} [params.capture] Per-write capture-integrity tracker; a contained preflight throw
     * sets `tainted` because the read may have mutated live state before throwing.
     * @param {Boolean} [params.referenceArm=false] True for projection writes, admitting the reference-restore arm.
     * @returns {Object|null} A reverse-record op, or `null` when the write is not capturable.
     * @protected
     */
    buildSetReverse({context, id, instance, properties, capture, referenceArm=false}) {
        if (!context?.agentId || !context?.sessionId) {
            return null
        }

        let targetSubtreePath = deriveSubtreePath(id, cid => Neo.getComponent(cid)?.parentId);

        if (!targetSubtreePath) {
            return null
        }

        let me = this, oldValues, referenceRestore = null;

        try {
            let {values} = me.getPropertyEndpoint(instance, properties);

            // Only names reported as unknown are outside the inverse. A declared undefined
            // property cannot survive a JSON capture, so it must invalidate the capture.
            for (const key of Object.keys(values)) {
                if (!(key in instance)) delete values[key]
            }
            oldValues = JSON.parse(JSON.stringify(values));

            if (!Neo.isEqual(values, oldValues)) {
                if (!referenceArm) {
                    oldValues = null
                } else {
                    // Per-key classification after a whole-value divergence. A key the JSON capture carried
                    // faithfully keeps its JSON shape; a key whose divergence is exactly the identity class
                    // keeps its live reference; anything else invalidates the capture as before. The hasOwn
                    // guard matters: a key the JSON capture DROPPED reads back undefined on both sides, and
                    // undefined === undefined must not pass as a faithful capture.
                    let restored = {};

                    for (const key of Object.keys(values)) {
                        if (Object.hasOwn(oldValues, key) && Neo.isEqual(values[key], oldValues[key])) {
                            restored[key] = oldValues[key];
                            continue
                        }

                        let members = [];

                        if (!me.isReferenceRestorable({value: values[key], seen: new WeakSet(), members})) {
                            oldValues = null;
                            break
                        }

                        (referenceRestore ??= {})[key] = {members, value: values[key]};
                        restored[key] = values[key]
                    }

                    if (oldValues) {
                        oldValues = restored
                    }
                }
            }
        } catch {
            // The preflight read the live graph through user-invocable code (getters, Proxy traps); a read
            // that threw may have mutated live state before throwing, so this write can no longer certify
            // a clean pre-mutation state. The taint travels with the capture into the refusal disposition.
            if (capture) capture.tainted = true;
            oldValues = null
        }

        return {
            sequenceId  : `${id}:${++me.undoSequence}`,
            originWriter: {agentId: context.agentId, sessionId: context.sessionId},
            targetSubtreePath,
            forward     : {tool: 'set_instance_properties', args: {id, properties}},
            reverse     : {tool: 'set_instance_properties', args: {id, properties: oldValues}},
            ...referenceRestore && {referenceRestore},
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
     * @summary Records the own-key enumerability flags of a captured value, mirroring the clone's traversal.
     * @description The clone re-enumerates every key it copies (assignment creates enumerable properties),
     * so its own flags cannot serve as the basis for an enumerability comparison — a key that was
     * nonenumerable at capture reads enumerable on the clone. This walk records the flags the live value
     * actually carried at capture time, through `Reflect.ownKeys` + `Object.getOwnPropertyDescriptor`
     * only — never property reads — so the detection itself invokes no getter. Array nodes record the
     * length and the present indices only (expandos stay invisible, exactly as the clone drops them);
     * accessor-involved keys record their flag with no child node, mirroring the comparison's accessor
     * skip. The result mirrors the clone's shape node for node, so {@link #compareOwnDescriptorState}
     * can walk both in lockstep. Each node also records its own prototype identity under a symbol key,
     * read before any walk read on the node, so the window can re-verify chain membership against the
     * capture-time basis. A cyclic value fails open at the revisit, mirroring the comparison's
     * cycle guard.
     * @param {*} value The captured live value
     * @param {WeakSet} [seen] Cycle guard
     * @returns {Map|null} key -> {e: Boolean enumerable, c: Map|null child node} plus the node's prototype
     * identity under a symbol key, or null for non-objects
     * @protected
     */
    captureDescriptorFlags(value, seen=new WeakSet()) {
        if (value === null || typeof value !== 'object' || seen.has(value)) {
            return null
        }

        seen.add(value);

        let node = new Map();

        node.set(capturedPrototype, Object.getPrototypeOf(value));

        // Mirror the clone's traversal depth: only plain objects and arrays are deep-walked key-by-key.
        // Neo instances are kept by reference and Maps, Sets, Dates and the other copied types are
        // shallow-copied, so their internals stand outside the captured basis on both sides of every
        // comparison — the node records its prototype identity and nothing deeper. This also bounds the
        // walk for reference-restored values, whose instance members would otherwise pull their whole
        // object graph (listener scopes included) into the basis.
        if (Neo.typeOf(value) !== 'Object' && !Array.isArray(value)) {
            return node
        }

        if (Array.isArray(value)) {
            let lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');

            if (lengthDescriptor) {
                node.set('length', {e: lengthDescriptor.enumerable, c: null})
            }

            let length = lengthDescriptor?.value ?? 0;

            for (let index = 0; index < length; index++) {
                let descriptor = Object.getOwnPropertyDescriptor(value, index);

                if (descriptor) {
                    node.set(index, {e: descriptor.enumerable,
                        c: descriptor.get || descriptor.set ? null : this.captureDescriptorFlags(descriptor.value, seen)})
                }
            }

            return node
        }

        for (const key of Reflect.ownKeys(value)) {
            let descriptor = Object.getOwnPropertyDescriptor(value, key);

            if (descriptor) {
                node.set(key, {e: descriptor.enumerable,
                    c: descriptor.get || descriptor.set ? null : this.captureDescriptorFlags(descriptor.value, seen)})
            }
        }

        return node
    }

    /**
     * @summary Captures heap-local evidence for an exact flat projection replay.
     * Only keys, membership proofs and filter/sorter input values are retained; row payloads and live objects never
     * enter the archived operation. Unchanged evidence can be shared with a previous snapshot after comparison.
     * @param {Object} params
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {String[]} params.inputNames Fields read by the current and requested rules
     * @param {Object|null} [params.previousSnapshot=null] Snapshot whose unchanged evidence may be reused
     * @returns {Object|null} The projection snapshot, or null when evidence is incomplete
     * @protected
     */
    captureProjectionSnapshot({instance, inputNames, previousSnapshot=null}) {
        let me           = this,
            visible      = me.getProjectionKeys(instance),
            mirror       = instance.allItems,
            population   = mirror ? me.getProjectionKeys(mirror) : visible,
            items        = mirror?._items || instance._items,
            previousRows = previousSnapshot ? new Map(previousSnapshot.rows.map(row => [row.key, row])) : null,
            sharedRows   = !!previousSnapshot && Neo.isEqual(population, previousSnapshot.population) && previousSnapshot.rows.length === items.length,
            rows         = [];

        if (!visible || !population || new Set(visible).size !== visible.length || new Set(population).size !== population.length) {
            return null
        }

        for (const item of items) {
            let key      = instance.getKey(item),
                row      = instance.getRow?.(key) ?? item,
                previous = previousRows?.get(key),
                token    = me.getProjectionMembership({instance, key, row}),
                values   = me.getProjectionValues({instance, row, inputNames, previousValues: previous?.values});

            if (token === null || !values) {
                return null
            }

            if (previous && previous.token === token && values === previous.values) {
                rows.push(previous)
            } else {
                sharedRows = false;
                rows.push({key, token, values})
            }
        }

        return {
            inputNames: previousSnapshot && Neo.isEqual(inputNames, previousSnapshot.inputNames) ? previousSnapshot.inputNames : [...inputNames],
            mirrored  : !!mirror,
            population: previousSnapshot && Neo.isEqual(population, previousSnapshot.population) ? previousSnapshot.population : [...population],
            rows      : sharedRows ? previousSnapshot.rows : rows,
            visible   : previousSnapshot && Neo.isEqual(visible, previousSnapshot.visible) ? previousSnapshot.visible : [...visible]
        }
    }

    /**
     * @summary Collects findings for a sent array config whose created value holds nested instances.
     * @param {Object} params
     * @param {Neo.core.Base} params.actual The created instance holding the array config.
     * @param {*} params.actualValue The created value for the array config.
     * @param {Object[]} params.findings The collected findings.
     * @param {String} params.key The config key holding the array.
     * @param {String} params.keyPath The path of the array config.
     * @param {Object[]} params.sent The sent array.
     * @protected
     */
    collectCreateArrayFindings({actual, actualValue, findings, key, keyPath, sent}) {
        let me          = this,
            actualItems = Array.isArray(actualValue)
                ? actualValue
                : Neo.typeOf(actualValue) === 'NeoInstance' && Array.isArray(actualValue.items)
                    ? actualValue.items
                    : null,
            entries     = key === 'columns'
                ? me.flattenCreateColumns(sent, keyPath)
                : sent.map((config, index) => ({config, path: `${keyPath}[${index}]`}));

        if (key === 'items') {
            actualItems = actual?.getCardContainer?.()?.items ||
                me.getCreateBodyContainer({instance: actual})?.items || actualItems
        }

        let pairs = me.pairCreateArrayItems({entries, actualItems, key}) || null;

        pairs?.forEach(({entry, actualItem}) => {
            let extraClasses = key === 'columns' ? [Neo.ns('Neo.grid.header.Button', false)] : [];

            me.collectCreateFindings({
                sent  : entry.config,
                actual: actualItem,
                extraClasses,
                path  : entry.path,
                findings
            })
        })
    }

    /**
     * @summary Collects the config findings of a sent `create_instance` tree against the created instance.
     * @param {Object} params
     * @param {Object} params.sent The sent config object at this node.
     * @param {Neo.core.Base} params.actual The created instance at this node.
     * @param {Function[]} [params.extraClasses=[]] Additional classes whose configs belong to this node.
     * @param {String} params.path The path of this node inside the sent config.
     * @param {Object[]} params.findings The collected findings.
     * @protected
     */
    collectCreateFindings({sent, actual, extraClasses=[], path, findings}) {
        let me = this;

        if (!sent || typeof sent !== 'object' || Array.isArray(sent)) {
            return
        }

        let unknown = new Set(actual.getUnknownFields()),
            parent  = actual.parent;

        [...parent?.getChildConfigKeys?.() || [], ...parent?.layout?.getChildConfigKeys?.() || []]
            .forEach(key => unknown.delete(key));

        extraClasses.forEach(extra => extra && unknown.forEach(key => {
            (key in extra.prototype || Object.hasOwn(extra.config, key)) && unknown.delete(key)
        }));

        Object.entries(sent).forEach(([key, value]) => {
            if (key === 'className' || key === 'ntype' || key === 'module') {
                return
            }

            let keyPath = path ? `${path}.${key}` : key;

            if (unknown.has(key)) {
                let nearest = me.getCreateNearestName({cls: actual.constructor, extraClasses, key});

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
                me.collectCreateArrayFindings({actual, actualValue, findings, key, keyPath, sent: value})
            } else if (Neo.typeOf(actualValue) === 'NeoInstance') {
                if (me.shouldRecurseCreateConfig({actualValue, key, sent: value})) {
                    me.collectCreateFindings({
                        sent  : value,
                        actual: actualValue,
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
        let me = this, transactionService = me.client?.transactionService;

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

        // A failed write may have left a reservation whose release threw; retry it before committing so a
        // recovered release never blocks the batch (the orphan list keeps the handle discoverable).
        me.releaseOrphanedReservations();

        // op count from the pre-commit snapshot (commit returns only {ok, reason}) — reported so the agent knows how
        // many mutations the batch folded into one undoable unit.
        let
            opCount      = open.ops.length,
            {ok, reason} = transactionService.commit({id: stackId, txId: open.txId});

        return ok ? {committed: true, txId: open.txId, ops: opCount} : {committed: false, reason}
    }

    /**
     * @summary Whether two values carry the same own-property descriptor state, compared without invoking user code.
     * @description The value-only comparisons ({@link Neo.isEqual} -> Compare.compareObjects) walk
     * `Object.keys` and read through getters, so they certify the enumerable read surface only. This
     * comparison closes that blind spot inside the capture window: it walks both values through
     * `Reflect.ownKeys` + `Object.getOwnPropertyDescriptor` — never through property reads — so a
     * nonenumerable or Symbol own key whose value changed inside the window is seen, while the
     * detection itself invokes no getter. The traversal mirrors what {@link Neo.clone} copied, so the
     * comparison never false-taints a representation the clone itself produced: arrays compare their
     * length and present indices only (expandos stay invisible, exactly as the clone drops them), an
     * own key present on one side only diverges, and accessor-involved keys are skipped (the clone
     * flattens them and the value-only comparisons read through them). Array length, index presence
     * and index values all come from descriptors: a get-based read (`.length`) or a has-based read
     * (`i in value`) would run payload-controlled get/has code inside the pre-reservation window,
     * which claims descriptor reads only; an own-absent index is classified as a hole or an inherited
     * index by walking the prototype chain through descriptors. Enumerability is reader-visible state
     * (it shapes the `Object.keys` view), so it is compared too — against the flag the capture
     * recorded for the key ({@link #captureDescriptorFlags}), never against the clone's flag, which
     * re-enumerates whatever it copies; writability and configurability stay uncompared. Values the
     * clone kept by reference compare by identity; plain data values recurse. A cyclic pair fails
     * open at the revisit, mirroring Compare's cycle guard. `reverse` walks every level in reverse
     * key order, so a mutation fired by one key's read is re-checked within the same pass whenever
     * the mutated key is compared after the firing read in the opposite order. Every visited node also
     * re-verifies its prototype identity against the capture-time recording, so a window read that
     * swapped a member's prototype diverges; nodes the clone kept by reference (left === right) and
     * cycle revisits keep their fail-open semantics.
     * @param {Object} params
     * @param {*} params.left The live value
     * @param {*} params.right The captured basis value
     * @param {Map|null} [params.flags] Captured basis mirroring `right`: key -> {e, c} plus each node's
     * prototype identity under a symbol key
     * @param {Boolean} [params.reverse=false] True to compare keys in reverse order at every level
     * @param {WeakMap} [params.seen] Cycle guard mapping each left value to its compared right partner
     * @returns {Boolean} True when both sides carry the same own-descriptor state
     * @protected
     */
    compareOwnDescriptorState({left, right, flags=null, reverse=false, seen=new WeakMap()}) {
        let me = this;

        if (left === right) {
            return true
        }

        if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
            return Neo.isEqual(left, right)
        }

        if (seen.has(left)) {
            return true
        }

        seen.set(left, right);

        // Chain-membership re-verification: a window read that swapped a walked member's prototype would
        // leave unshadowed inherited data the captured basis never carried, invisible to the own-key
        // comparison below. Re-verify the capture-time identity on every visit, in every sub-comparison.
        let recordedProto = flags?.get(capturedPrototype);

        if (recordedProto !== undefined && Object.getPrototypeOf(left) !== recordedProto) {
            return false
        }

        if (Array.isArray(left) || Array.isArray(right)) {
            if (!Array.isArray(left) || !Array.isArray(right)) {
                return false
            }

            let leftLengthDescriptor  = Object.getOwnPropertyDescriptor(left, 'length'),
                rightLengthDescriptor = Object.getOwnPropertyDescriptor(right, 'length'),
                leftLength            = leftLengthDescriptor?.value,
                rightLength           = rightLengthDescriptor?.value,
                lengthEntry           = flags?.get('length');

            if (leftLength === undefined || rightLength === undefined || leftLength !== rightLength) {
                return false
            }

            if (lengthEntry && leftLengthDescriptor.enumerable !== lengthEntry.e) {
                return false
            }

            for (let position = 0; position < leftLength; position++) {
                let index           = reverse ? leftLength - 1 - position : position,
                    leftDescriptor  = Object.getOwnPropertyDescriptor(left, index),
                    rightDescriptor = Object.getOwnPropertyDescriptor(right, index);

                if (leftDescriptor && rightDescriptor) {
                    // An accessor index stays invisible here: the clone flattened it and the value-only
                    // comparisons read through it, so no descriptor-only basis exists for its behavior.
                    if (leftDescriptor.get || leftDescriptor.set || rightDescriptor.get || rightDescriptor.set) {
                        continue
                    }

                    let entry = flags?.get(index);

                    if (entry && leftDescriptor.enumerable !== entry.e) {
                        return false
                    }

                    if (!me.compareOwnDescriptorState({left: leftDescriptor.value, right: rightDescriptor.value,
                        flags: entry?.c ?? null, reverse, seen})) {
                        return false
                    }

                    continue
                }

                // Own-absent on at least one side: distinguish a hole from an inherited index through
                // descriptor reads up the prototype chain — no has-based read. Presence anywhere that
                // differs diverges; a hole on both sides, or an inherited index involved on either
                // side, stays invisible, exactly as the clone's index-only copy treats it.
                let leftPresent  = leftDescriptor !== undefined || me.hasChainDescriptor(left, index),
                    rightPresent = rightDescriptor !== undefined || me.hasChainDescriptor(right, index);

                if (leftPresent !== rightPresent) {
                    return false
                }
            }

            return true
        }

        let leftKeys = Reflect.ownKeys(left);

        if (reverse) {
            leftKeys.reverse()
        }

        let rightKeys = new Set(Reflect.ownKeys(right));

        if (leftKeys.length !== rightKeys.size) {
            return false
        }

        for (const key of leftKeys) {
            if (!rightKeys.has(key)) {
                return false
            }

            let leftDescriptor  = Object.getOwnPropertyDescriptor(left, key),
                rightDescriptor = Object.getOwnPropertyDescriptor(right, key);

            if (!leftDescriptor || !rightDescriptor) {
                return false
            }

            // Accessor-involved keys are skipped: the clone flattened them into data properties and the
            // value-only comparisons read through them, so no descriptor-only basis exists for their behavior.
            if (leftDescriptor.get || leftDescriptor.set || rightDescriptor.get || rightDescriptor.set) {
                continue
            }

            let entry = flags?.get(key);

            if (entry && leftDescriptor.enumerable !== entry.e) {
                return false
            }

            if (!this.compareOwnDescriptorState({left: leftDescriptor.value, right: rightDescriptor.value,
                flags: entry?.c ?? null, reverse, seen})) {
                return false
            }
        }

        return true
    }

    /**
     * @summary Compares two heap-local projection snapshots without reading or changing live rows.
     * @param {Object} options Comparison options
     * @param {Object|null} options.actual Candidate snapshot
     * @param {Object|null} options.expected Required snapshot
     * @param {Boolean} [options.ignoreVisible=false] True to compare membership and inputs without visible order;
     * population is compared only when the expected snapshot has a separate unfiltered mirror
     * @param {Boolean} [options.ignorePopulationOrder=false] True to also skip the mirror sequence comparison.
     * Membership still compares through the rows; the order evidence belongs to the current-endpoint live check
     * and the virtual historical joins, never to a single live mirror (a replayed sort legitimately reorders
     * the mirror between chain steps)
     * @param {Boolean} [options.join=false] True for a virtual join between historical snapshots; only shared inputs
     * are compared there, while every live-to-snapshot check still requires all expected inputs
     * @param {Boolean} [options.ignoreMembershipTokens=false] True to skip the per-row-object membership token
     * comparison. A write that replaces rows (data/items) re-creates them from the dispatched values on every
     * replay, so object identity cannot survive it and the token proves nothing across it — keys, order, row
     * counts and input values remain compared. Filter/sort-only replays keep the token proof.
     * @returns {String|null} The first order, membership or input mismatch
     * @protected
     */
    compareProjectionSnapshots({actual, expected, ignoreVisible=false, ignorePopulationOrder=false, join=false, ignoreMembershipTokens=false}) {
        if (!actual || !expected || !Array.isArray(actual.inputNames) || !Array.isArray(expected.inputNames) ||
            !Array.isArray(actual.rows) || !Array.isArray(expected.rows)) {
            return 'stale-projection'
        }

        let populationMatches = ignorePopulationOrder || (ignoreVisible && expected.mirrored === false)
            ? true
            : Neo.isEqual(actual.population, expected.population);

        if ((!ignoreVisible && !Neo.isEqual(actual.visible, expected.visible)) || !populationMatches) {
            return 'stale-projection-order'
        }

        if (actual.rows.length !== expected.rows.length) {
            return 'stale-projection-membership'
        }

        let inputNames = join ? expected.inputNames.filter(name => actual.inputNames.includes(name)) : expected.inputNames,
            rows       = new Map(actual.rows.map(row => [row.key, row]));

        for (const expectedRow of expected.rows) {
            let row = rows.get(expectedRow.key);

            if (!row || (!ignoreMembershipTokens && row.token !== expectedRow.token)) {
                return 'stale-projection-membership'
            }

            for (const name of inputNames) {
                if (!Neo.isEqual(row.values[name], expectedRow.values[name])) {
                    return `stale-projection-input: ${name}`
                }
            }
        }

        return null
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
     * @returns {Object} `{id, className, parentId?, unknown?, actual?, total?}` — `unknown` and `actual` name what the
     * created tree left different from what was sent, and `total` counts them when more than {@link #maxCreateFindings} exist.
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
     * @summary Executes one runtime-authorized reversible component action and captures its guarded inverse.
     * @param {Object} data Action invocation context, resolved target, verb, and writer
     * @returns {{reversible: Boolean, value: Object}}
     * @protected
     */
    executeReversibleAction(data) {
        return executeReversibleAction({...data, service: this, targets: this.#propertyTargets})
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
        return columns.flatMap((entry, index) => {
            let entryPath = `${path}[${index}]`;

            return entry && Array.isArray(entry.columns)
                ? this.flattenCreateColumns(entry.columns, `${entryPath}.columns`)
                : [{config: entry, path: entryPath}]
        })
    }

    /**
     * @summary Whether the live requested-key surface diverged from the captured evidence bases.
     * @description Every evidence phase before the reservation reads the live graph through
     * user-invocable code — getters and Proxy traps — and a read can mutate the payload WITHOUT
     * throwing, including a key the same pass already checked. The refusal therefore re-verifies the
     * live surface before choosing a disposition, and the admission re-verifies it once more after
     * its stability passes, so the reservation never admits evidence the window already invalidated.
     * Two independent bases are compared when present: the JSON preflight capture (through the same
     * value-only comparison the inverse is judged by) and the independent clone snapshot (through
     * {@link #compareOwnDescriptorState}, which sees the nonenumerable and Symbol own keys the
     * value-only walk cannot, and checks enumerability against the flags the capture recorded).
     * Each present basis is compared in repeated bounded passes, because a comparison read can itself
     * mutate a key the same pass already checked — invisible to that pass and visible only to a later
     * one. The descriptor basis additionally compares every pass in both key orders, so a mutation
     * fired by one key's read is re-checked within the same pass whenever the mutated key is compared
     * after the firing read in the opposite order. Any divergence, or any read that throws, marks the
     * window diverged; the bound caps the re-checks, since a mutation firing only at the window's
     * final read on a key the final sub-comparison already checked is undetectable by any finite
     * bound — the bound is the honest stop.
     * @param {Object} params
     * @param {Neo.core.Base} params.instance Target instance
     * @param {Object} params.properties Requested properties
     * @param {String[]} params.unknown Keys the write added (no pre-write value)
     * @param {Object|null} [params.inverse=null] The JSON preflight basis, or null when absent
     * @param {Object|null} [params.snapshot=null] The independent clone basis, or null when absent
     * @param {Object|null} [params.snapshotFlags=null] Captured descriptor basis (enumerability flags and
     * prototype identities) parallel to `snapshot`
     * @returns {Boolean} True when the live surface diverged from a present basis or could not be read
     * @protected
     */
    getCaptureWindowDivergence({instance, properties, unknown, inverse=null, snapshot=null, snapshotFlags=null}) {
        let me = this;

        if (inverse) {
            for (let attempt = 0; attempt < 3; attempt++) {
                let diverged = false;

                for (const key of Object.keys(properties)) {
                    if (unknown.includes(key)) {
                        continue
                    }

                    try {
                        if (!Neo.isEqual(me.getReplayValue(instance, key), inverse[key])) {
                            diverged = true;
                            break
                        }
                    } catch {
                        diverged = true;
                        break
                    }
                }

                if (diverged) {
                    return true
                }
            }
        }

        if (snapshot) {
            for (let pass = 0; pass < 2; pass++) {
                for (const reverse of [false, true]) {
                    let keys = Object.keys(properties);

                    if (reverse) {
                        keys.reverse()
                    }

                    for (const key of keys) {
                        if (unknown.includes(key)) {
                            continue
                        }

                        let live;

                        try {
                            live = me.getReplayValue(instance, key)
                        } catch {
                            return true
                        }

                        let matches;

                        try {
                            matches = me.compareOwnDescriptorState({left: live, right: snapshot[key],
                                flags: snapshotFlags?.[key] ?? null, reverse})
                        } catch {
                            // A descriptor read runs payload-controlled trap code; a throw means the
                            // read may have mutated live state before throwing, so the window diverged.
                            return true
                        }

                        if (!matches) {
                            return true
                        }
                    }
                }
            }
        }

        return false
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
        return instance.isConfig(key) && `_${key}` in instance ? instance[`_${key}`] : instance[key]
    }

    /**
     * @summary Finds the body container that is a direct child of a created panel with headers.
     * @param {Object} params
     * @param {Neo.core.Base} params.instance The created instance.
     * @returns {Neo.core.Base|null} The direct `bodyContainer` child, or `null` when there is none.
     * @protected
     */
    getCreateBodyContainer({instance}) {
        return instance?.hasHeaders?.() ? instance?.items?.find?.(item => item?.reference === 'bodyContainer') ?? null : null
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

        try {
            this.collectCreateFindings({
                sent,
                actual: instance,
                path  : '',
                findings
            })
        } catch {
            // A getter that fails while reading the created tree must not turn a successful create into a failure.
            return {}
        }

        if (findings.length === 0) return {};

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
            names    = new Set(Object.keys(cls.config || {})),
            lowerKey = key.toLowerCase(),
            best     = null,
            bestDist = Infinity,
            tied     = false;

        extraClasses.forEach(extra => extra && Object.keys(extra.config || {}).forEach(name => names.add(name)));

        names.forEach(name => {
            if (['className', 'module', 'ntype'].includes(name) || name.startsWith('_')) {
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

        return best && !tied && bestDist <= (key.length <= 4 ? 1 : 2) ? best : null
    }

    /**
     * @summary Returns a scalar value for the answer, or marks a non-scalar as not reportable.
     * @param {*} value The value that stands.
     * @returns {Object} `{isScalar: Boolean, value?: *}`.
     * @protected
     */
    getCreateScalar(value) {
        return value === undefined || value === null || ['boolean', 'string'].includes(typeof value) || Number.isFinite(value)
            ? {isScalar: true, value: value ?? null}
            : {isScalar: false}
    }

    /**
     * @summary Computes the Levenshtein edit distance between two names.
     * @param {String} a First name.
     * @param {String} b Second name.
     * @returns {Number}
     * @protected
     */
    getEditDistance(a, b) {
        let prev = Array.from({length: b.length + 1}, (_, index) => index);

        for (let i = 1; i <= a.length; i++) {
            let current = [i];

            for (let j = 1; j <= b.length; j++) {
                current[j] = Math.min(prev[j] + 1, current[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
            }

            prev = current
        }

        return prev[b.length]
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
     * @summary Verifies the admitted reverse operation can reproduce the pre-write snapshot before any mutation.
     * @description The reverse op carries its restore values through JSON serialization
     * ({@link #buildSetReverse}), which drops what JSON cannot represent — a nonenumerable string key on a
     * plain object survives the independent clone snapshot (re-enumerated) but not the inverse, so an undo
     * would restore the JSON-shaped inverse and silently lose the key while reporting success. Comparing the
     * admitted inverse against the pre-captured snapshot before the reservation is admitted refuses exactly
     * that write pre-mutation: no scope starts, no setter runs, and the state keeps its identity and its
     * descriptors. Keys the write added restore by deletion and carry no pre-write value to reproduce, so
     * they are skipped.
     * @param {Object} params
     * @param {String} params.id Target id
     * @param {Object} params.properties Requested properties
     * @param {String[]} params.unknown Keys the write added (no pre-write value)
     * @param {Object} params.inverse The admitted reverse operation's restore values
     * @param {Object} params.snapshot The independent pre-write snapshot
     * @returns {String|null} The refusal reason, or null when the inverse reproduces the snapshot
     * @protected
     */
    getInverseFidelityRefusal({id, properties, unknown, inverse, snapshot}) {
        for (const key of Object.keys(properties)) {
            if (unknown.includes(key)) {
                continue
            }

            if (!Neo.isEqual(inverse?.[key], snapshot[key])) {
                return `inverse-unavailable: ${id}`
            }
        }

        return null
    }

    /**
     * @summary Names why a promised reversible projection write cannot be captured before mutation.
     * @param {Object} params
     * @param {String} params.id Target id
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object|null} params.undoOp The reverse-op built by {@link #buildSetReverse}
     * @param {Array|null} params.projectionOrder The captured visible key sequence
     * @returns {String|null} The refusal reason, or null when the write may proceed
     * @protected
     */
    getProjectionCaptureRefusal({id, instance, undoOp, projectionOrder}) {
        if (!undoOp?.reverse?.args?.properties) {
            return `inverse-unavailable: ${id}`
        }

        if (!projectionOrder || typeof instance.startProjectionTransaction !== 'function' ||
            typeof instance.restoreProjectionOrder !== 'function' || instance.hasNtype?.('tree-store') ||
            (instance.count > 0 || instance.allItems?.count > 0) && instance.isPopulationIncomplete?.() ||
            instance.isPipelinePushProjectionUncertain?.()) {
            return `inverse-order-unavailable: ${id}`
        }

        return null
    }

    /**
     * @summary Checks the adopted property endpoint after publication.
     * @param {Object} params
     * @param {String} params.id Target id
     * @param {Neo.core.Base} params.instance Target instance
     * @param {Object} params.properties Properties touched by the write
     * @param {Object} params.endpoint Required target identity and values
     * @returns {String|null} The first stale property, or null
     * @protected
     */
    getProjectionEndpointConflict({id, instance, properties, endpoint}) {
        if (!endpoint) {
            return `stale-property: ${id}`
        }

        let current = this.getPropertyEndpoint(instance, properties);

        if (current.target !== endpoint.target) {
            return `stale-property: ${id}`
        }

        // Every captured key compares, including rule configurations the write left untouched; a key the
        // endpoint does not carry at all is stale by construction.
        for (const key of new Set([...Object.keys(properties), ...Object.keys(endpoint.values)])) {
            if (!Object.hasOwn(endpoint.values, key) || !Neo.isEqual(this.getReplayValue(instance, key), endpoint.values[key])) {
                return `stale-property: ${id}.${key}`
            }
        }

        return null
    }

    /**
     * @summary Collects the row fields read by current and requested filters and sorters.
     * Function-bearing rules and non-string properties cannot provide a data-only exact replay.
     * @param {Neo.collection.Base} instance Target collection
     * @param {Object} properties Requested properties
     * @returns {String[]|null} The input field names, or null when the rules are not reversible
     * @protected
     */
    getProjectionInputNames(instance, properties) {
        let names = new Set();

        for (const key of ['filters', 'sorters']) {
            let requested = properties?.[key],
                rules     = [...(Array.isArray(instance[key]) ? instance[key] : [])];

            if (requested) {
                rules.push(...(Array.isArray(requested) ? requested : [requested]))
            }

            let ruleNames = this.getProjectionRuleInputNames(rules, key);

            if (!ruleNames) {
                return null
            }

            ruleNames.forEach(name => names.add(name))
        }

        return [...names]
    }

    /**
     * @summary Reads and validates a flat key sequence from a collection hook.
     * @param {Neo.collection.Base} instance Target collection
     * @returns {Array|null} JSON-safe keys in projection order
     * @protected
     */
    getProjectionKeys(instance) {
        if (typeof instance.captureProjectionOrder !== 'function') {
            return null
        }

        let keys = instance.captureProjectionOrder();

        return Array.isArray(keys) && keys.every(key => typeof key === 'string' || Number.isFinite(key)) ? keys : null
    }

    /**
     * @summary Captures a membership proof without retaining the row itself.
     * @param {Object} params
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {String|Number} params.key Row key
     * @param {Object} params.row Current row
     * @returns {Symbol|null} The membership token
     * @protected
     */
    getProjectionMembership({instance, key, row}) {
        if (!row || typeof row !== 'object') {
            return null
        }

        if (typeof instance.captureMembership === 'function') {
            return instance.captureMembership(key) ?? null
        }

        let token = this.#projectionMemberships.get(row);

        if (!token) {
            token = Symbol();
            this.#projectionMemberships.set(row, token)
        }

        return token
    }

    /**
     * @summary Validates the live projection membership against a restored snapshot, without order or input evidence.
     * A preserved (untouched) filter that references a field outside the historical inputs owns membership only.
     * The replay already restored the captured key sequences, so identical sequences prove identical membership:
     * a different field selecting the same rows must not invalidate the replay, while a membership divergence
     * still refuses.
     * @param {Object} params
     * @param {String} params.id Target id
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.snapshot The restored snapshot
     * @returns {String|null} The first membership mismatch, or null
     * @protected
     */
    getProjectionMembershipConflict({id, instance, snapshot}) {
        let visible    = this.getProjectionKeys(instance),
            mirror     = instance.allItems,
            population = mirror ? this.getProjectionKeys(mirror) : visible;

        if (!visible || !population || !Array.isArray(snapshot?.visible) || !Array.isArray(snapshot?.population)) {
            return `stale-projection: ${id}`
        }

        return Neo.isEqual(visible, snapshot.visible) && Neo.isEqual(population, snapshot.population)
            ? null
            : `stale-projection-membership: ${id}`
    }

    /**
     * @summary Captures the visible order for a filters/sorters write when the target supports flat projection.
     * @param {Neo.collection.Base} instance Target collection
     * @param {Object} properties Requested properties
     * @returns {Array|null} The visible key sequence
     * @protected
     */
    getProjectionOrder(instance, properties) {
        if (!Object.hasOwn(properties, 'filters') && !Object.hasOwn(properties, 'sorters')) {
            return null
        }

        return this.getProjectionKeys(instance)
    }

    /**
     * @summary Maps a transaction reservation rejection to the projection writer's public refusal reason.
     * @param {Object} params
     * @param {String} params.id Target id
     * @param {String} params.reason Transaction rejection reason
     * @returns {String} The public refusal reason
     * @protected
     */
    getProjectionReservationRefusal({id, reason}) {
        return ['max-op-payload-bytes', 'max-ops-per-transaction'].includes(reason)
            ? `inverse-over-budget: ${id}` : `inverse-unavailable: ${id}`
    }

    /**
     * @summary Collects the row fields read by one rule list.
     * Function-bearing rules and non-string properties cannot provide a data-only exact replay.
     * @param {Array} rules Filter or Sorter configs/instances
     * @param {String} key 'filters' or 'sorters'
     * @returns {Set|null} The input field names, or null when the rules are not reversible
     * @protected
     */
    getProjectionRuleInputNames(rules, key) {
        let names = new Set();

        for (const rule of rules) {
            if (!rule || typeof rule !== 'object' || rule.filterBy || rule.sortBy) {
                return null
            }

            let fields = rule.fields;

            if (fields === undefined || fields === null) {
                let property = rule.property === undefined ? 'id' : rule.property;

                if (property === null && key === 'filters') {
                    fields = []
                } else {
                    fields = [property]
                }
            }

            if (!Array.isArray(fields)) {
                return null
            }

            for (const name of fields) {
                if (typeof name !== 'string' || !name) {
                    return null
                }

                names.add(name)
            }
        }

        return names
    }

    /**
     * @summary Compares the live projection with a required snapshot.
     * @param {Object} params
     * @param {String} params.id Target id
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.snapshot Required snapshot
     * @param {Boolean} [params.ignoreMembershipTokens=false] True when the compared replay replaces row objects
     * (see {@link #replacesProjectionRows})
     * @returns {String|null} The first mismatch, or null
     * @protected
     */
    getProjectionSnapshotConflict({id, instance, snapshot, ignoreMembershipTokens=false}) {
        let actual = this.captureProjectionSnapshot({instance, inputNames: snapshot?.inputNames || [], previousSnapshot: snapshot}),
            reason = this.compareProjectionSnapshots({actual, expected: snapshot, ignoreMembershipTokens});

        return reason ? `${reason}: ${id}` : null
    }

    /**
     * @summary Reads only the declared projection inputs, using a resolved copy for raw Store rows.
     * @param {Object} params
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.row Current row
     * @param {String[]} params.inputNames Fields to read
     * @param {Object} [params.previousValues] Previously captured values to reuse when equal
     * @returns {Object|null} Cloned values by field name
     * @protected
     */
    getProjectionValues({instance, row, inputNames, previousValues}) {
        if (!row || typeof row !== 'object') {
            return null
        }

        let resolved = typeof instance.resolveRow === 'function' ? instance.resolveRow(row, inputNames) : row,
            shared   = !!previousValues && Object.keys(previousValues).length === inputNames.length,
            values   = {};

        try {
            for (const name of inputNames) {
                let value = Sorter.getValue(resolved, name);

                if (typeof value === 'function' || typeof value === 'symbol' || Neo.typeOf(value) === 'NeoInstance') {
                    return null
                }

                if (previousValues && Object.hasOwn(previousValues, name) && Neo.isEqual(value, previousValues[name])) {
                    values[name] = previousValues[name]
                } else {
                    shared = false;
                    values[name] = Neo.clone(value, true, true)
                }
            }
        } catch {
            return null
        }

        return shared ? previousValues : values
    }

    /**
     * @summary Captures only the properties touched by a set, after the target normalized the request.
     * @param {Neo.core.Base} instance   Target of the write
     * @param {Object}        properties Requested properties
     * @returns {Object} Local target identity and adopted values
     * @protected
     */
    getPropertyEndpoint(instance, properties) {
        return getPropertyEndpoint(this.#propertyTargets, instance, properties)
    }

    /**
     * @summary Checks a replay before its first dispatch across property, projection and structural endpoints.
     * Repeated edits must join at each intermediate value, while only the first encounter of a property in replay
     * order reads the live target. Every captured endpoint key is compared — including the active sorter
     * configurations a projection write left untouched — so a live sorter that would re-derive a different order
     * invalidates the adopted one, and structural endpoints are checked against their staged or live components.
     * @param {Object[]} ops Operations in replay order
     * @param {String}   action Undo or redo
     * @returns {String|null} The conflicting target or reason, without disclosing private values
     * @protected
     */
    getReplayConflict(ops, action) {
        let me = this;

        // Chain-wide projection preflight: validates every captured row input before any dispatch. Only ops
        // carrying projection evidence participate; every other op is skipped inside the call.
        let reason = me.getReplayProjectionInputConflict(ops, action);

        if (reason) {
            return reason
        }

        // Ops carrying projection evidence are checked below against the captured bases (the superset value
        // walk plus the projection snapshot join). Every other op — structural endpoints and plain property
        // endpoints alike — goes through the replayState module engine in ONE pass, so its staged/virtual
        // component state and its grant/slot checks stay intact across the whole op sequence.
        let carriesProjection = op => {
                let projection = op.projection ?? op.endpoint?.projection;
                return !!projection && !!op.endpoint && op.endpoint?.kind !== 'structural'
            },
            projectionOps = ops.filter(carriesProjection),
            engineOps     = ops.filter(op => !carriesProjection(op));

        if (engineOps.length > 0) {
            reason = getReplayConflict({action, ops: engineOps, targets: me.#propertyTargets});

            if (reason) {
                return reason
            }
        }

        let projected   = new Map(),
            projections = new Map(),
            targets     = me.#propertyTargets,
            undo        = action === 'undo';

        for (const {endpoint, forward, projection: capturedProjection, reverse} of projectionOps) {
            let {id}       = forward.args,
                instance   = Neo.get(id),
                after      = endpoint.values,
                before     = reverse.args.properties,
                projection = capturedProjection ?? endpoint.projection,
                values     = projected.get(id) ?? new Map();

            projected.set(id, values);

            for (const key of Object.keys(after)) {
                // Unknown names were reported to the writer. Undo leaves their values alone. Rule configurations
                // the write left untouched ride along in `after`, so a live configuration that contradicts the
                // captured one refuses the replay instead of acknowledging an order the active rules re-derive.
                let original = Object.hasOwn(before, key) ? before[key] : after[key],
                    expected = undo ? after[key] : original;

                if (!instance || instance.isDestroyed || targets.get(instance) !== endpoint.target ||
                    !Neo.isEqual(values.has(key) ? values.get(key) : me.getReplayValue(instance, key), expected)) {
                    return `stale-property: ${id}.${key}`
                }

                values.set(key, undo ? original : after[key])
            }

            // A row-replacing op re-creates rows on every replay direction, so per-object membership
            // tokens cannot prove membership across it — keys, order and input values remain compared.
            let ignoreTokens = me.replacesProjectionRows(forward.args.properties) ||
                me.replacesProjectionRows(reverse?.args?.properties);
            let source = projection[undo ? 'after' : 'before'],
                target = projection[undo ? 'before' : 'after'],
                prior  = projections.get(id),
                join   = prior ? me.compareProjectionSnapshots({actual: prior, expected: source, join: true, ignoreMembershipTokens: ignoreTokens}) :
                    me.getProjectionSnapshotConflict({id, instance, snapshot: source, ignoreMembershipTokens: ignoreTokens});

            if (join) {
                return prior ? `${join}: ${id}` : join
            }

            projections.set(id, target)
        }

        return null
    }

    /**
     * @summary Validates all captured row inputs before any replay dispatch, including inputs first used by a later op.
     * One live snapshot per target supplies membership and the union of input fields. Order evidence is deliberately
     * NOT compared here: the visible sequence stays virtual because consecutive projection ops intentionally publish
     * different visible sequences, and the mirror sequence changes legitimately between chain steps (a filter write
     * creates the mirror from the then-current items, a replayed sort reorders it). The current endpoint's full order
     * is compared live in {@link #getReplayConflict}, and historical orders through its virtual joins.
     * @description A write that replaces rows ({@link #replacesProjectionRows}) voids per-object membership tokens
     * across its own replay — the mutation re-creates rows from the dispatched values — and its to-snapshot cannot
     * exist yet before the dispatch, so such an op is validated against its FROM snapshot only (the state the replay
     * leaves), with the token comparison skipped; the to-snapshot is validated after the mutation inside the
     * dispatch. Filter/sort-only ops keep the both-snapshots check unchanged.
     * @param {Object[]} ops Operations in replay order
     * @param {String} action 'undo' or 'redo' — selects each op's from-snapshot
     * @returns {String|null} The first stale target and input, without disclosing either value
     * @protected
     */
    getReplayProjectionInputConflict(ops, action) {
        let me    = this,
            live  = new Map(),
            names = new Map();

        for (const {endpoint, forward, projection: capturedProjection} of ops) {
            if (!endpoint) continue;

            let projection = capturedProjection ?? endpoint.projection;

            if (!projection) continue;

            let {id}       = forward.args,
                inputNames = names.get(id) ?? new Set();

            for (const snapshot of [projection.before, projection.after]) {
                snapshot?.inputNames?.forEach(name => inputNames.add(name))
            }

            names.set(id, inputNames)
        }

        for (const [id, inputNames] of names) {
            let instance = Neo.get(id);
            live.set(id, instance && !instance.isDestroyed
                ? me.captureProjectionSnapshot({instance, inputNames: [...inputNames]})
                : null)
        }

        for (const {endpoint, forward, projection: capturedProjection, reverse} of ops) {
            if (!endpoint) continue;

            let projection = capturedProjection ?? endpoint.projection;

            if (!projection) continue;

            let {id}   = forward.args,
                actual = live.get(id),
                // A row-replacing op is validated against its from-snapshot only: the to-snapshot cannot exist
                // yet before the dispatch, and its per-object tokens cannot survive the mutation.
                replacesRows = me.replacesProjectionRows(forward.args.properties) ||
                    me.replacesProjectionRows(reverse?.args?.properties),
                snapshots = replacesRows
                    ? [projection[action === 'undo' ? 'after' : 'before']]
                    : [projection.before, projection.after];

            for (const snapshot of snapshots) {
                let reason = me.compareProjectionSnapshots({actual, expected: snapshot, ignoreVisible: true,
                    ignorePopulationOrder: true, ignoreMembershipTokens: replacesRows});

                if (reason) {
                    return `${reason}: ${id}`
                }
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
        return getReplayValue(instance, key)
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
     * @summary Whether a key resolves anywhere on the prototype chain above an own-absent position.
     * @description Read through descriptors only — never through a has-based read, which would run
     * payload-controlled code inside the pre-reservation window.
     * @param {Object} object The object whose chain is walked (its own descriptors were already read)
     * @param {String|Number} key
     * @returns {Boolean}
     * @protected
     */
    hasChainDescriptor(object, key) {
        for (let current = Object.getPrototypeOf(object); current; current = Object.getPrototypeOf(current)) {
            if (Object.getOwnPropertyDescriptor(current, key)) {
                return true
            }
        }

        return false
    }

    /**
     * @summary Whether a prototype between the value and its standard prototype carries state the inverse would lose.
     * @description The deep clone copies own keys into a fresh plain object or array, so every prototype between the
     * value and the standard prototype the copy carries (Object.prototype for plain objects, Array.prototype for
     * arrays) is replaced on undo: anything living there — an accessor whose behavior resolves on the live value, or
     * plain data the restored copy cannot see — is gone from the restored one while every value-only check certifies
     * fidelity. Any chain-carried key marks the graph unverifiable unless an own property of the value shadows it
     * (property-read resolution order; the restored copy keeps the own keys, so a shadowed chain entry resolves
     * identically on both sides). A keyless non-standard segment marks the graph unverifiable as well: it
     * carries no keys for the key-shadowing analysis to certify, and its only observable state — its
     * identity — is exactly what the JSON inverse cannot carry, so the restored copy would silently stand
     * on a different prototype. The mark is waived only for the pinned admissible shape: every keyed segment
     * in the chain carries exclusively accessor keys, which stay governed by the shadowing rule alone, and
     * every non-standard segment is frozen. The chain is
     * inspected through getOwnPropertyDescriptor on the prototype objects
     * only — never through property reads on the value — so the detection itself invokes no getter; the descriptor
     * read still runs before the mark because a Proxy prototype fires its trap there, and that trap is
     * payload-controlled code the capture accounting must see. The standard prototypes themselves are excluded
     * because the restored copy carries the same ones, so their entries resolve identically on both sides. A cyclic
     * or pathologically deep chain — which only a Proxy can fake — fails closed as unverifiable rather than walked
     * without bound.
     * @param {Object} params
     * @param {Object} params.value The walked plain object or array
     * @param {Array} params.ownKeys The value's own keys, which shadow chain entries
     * @param {Object[]} params.stopProtos The standard prototypes to stop before
     * @returns {Boolean} True when chain state the inverse would lose exists
     * @protected
     */
    hasInheritedUnevidencedState({value, ownKeys, stopProtos}) {
        let shadowed  = new Set(ownKeys),
            visited   = new Set(),
            proto     = Object.getPrototypeOf(value),
            depth     = 0,
            keyless   = false,
            keyed     = false,
            dataKey   = false,
            allFrozen = true;

        while (proto && !stopProtos.includes(proto)) {
            if (visited.has(proto) || ++depth > 32) {
                return true
            }

            visited.add(proto);

            let keys = Reflect.ownKeys(proto);

            if (keys.length === 0) {
                keyless = true
            } else {
                keyed = true
            }

            for (const key of keys) {
                // The descriptor read runs before any mark: on a Proxy prototype it fires the trap, and a trap
                // that mutates the live payload must land inside the capture accounting whether or not it
                // throws. The same read classifies the key for the keyless-segment rule below.
                let descriptor = Object.getOwnPropertyDescriptor(proto, key);

                if (descriptor && !descriptor.get && !descriptor.set) {
                    dataKey = true
                }

                if (shadowed.has(key)) {
                    continue
                }

                return true
            }

            if (!Object.isFrozen(proto)) {
                allFrozen = false
            }

            proto = Object.getPrototypeOf(proto)
        }

        // A keyless non-standard segment carries no keys for the shadowing analysis to certify, so its only
        // observable state is its identity — which the JSON inverse cannot carry, so the restored copy would
        // silently stand on a different prototype. Such a segment marks the graph unverifiable unless the
        // chain matches the pinned admissible shape exactly: every keyed segment carries exclusively
        // accessor keys (governed by the shadowing rule alone — a shadowed chain accessor resolves
        // identically on the live value and the restored copy and is never invoked by the walk) and every
        // non-standard segment is frozen, so no segment can gain keys or re-point its prototype link after
        // the capture. An unfrozen keyless mix marks unverifiable; a chain whose every segment is keyless
        // marks unverifiable as before; chains without a keyless segment stay governed by the shadowing
        // rule alone.
        return visited.size > 0 && keyless && (!keyed || dataKey || !allFrozen)
    }

    /**
     * @summary Detects graph state the rollback evidence cannot faithfully represent for a requested value.
     * @description The rollback evidence must be verifiable by the read-back comparison, and that comparison
     * ({@link Neo.isEqual} -> Compare.compareObjects) walks `Object.keys` — blind to Symbol keys — while
     * the admitted JSON inverse cannot carry a Symbol at all. The walk mirrors {@link Neo.clone} exactly, so
     * any data the clone would lose is marked: an own Symbol key on a plain object (copied through
     * `Reflect.ownKeys` but invisible to the comparator and the inverse), and on an array an own Symbol or an
     * own non-index string key — an expando — which the clone's index-only copy drops outright, together with
     * anything nested under it. Indexed state the clone flattens is marked the same way: an inherited index
     * element (materialized as an own property) and a nonenumerable own index (re-enumerated) each change
     * what the array exposes, while descriptor differences that preserve ownership, enumeration and values —
     * frozen indices — stay admissible. An own accessor — a descriptor carrying `get` or `set` — is marked on
     * both branches: the clone reads the current value once and re-assigns it as a plain data property, the
     * JSON inverse captures the same flattened value and the value-only read-back comparison accepts both,
     * so the accessor's behavior is silently lost on undo while every check certifies fidelity. The walk
     * classifies the descriptor without invoking the getter or setter. {@link #snapshotRollbackValues} marks
     * such a key unverifiable and the write is
     * refused before mutation. The walk also inspects the prototype chain between the value and the standard
     * prototype its clone copy carries ({@link #hasInheritedUnevidencedState}): any chain-carried key — an
     * accessor whose behavior resolves on the live value, or plain data — is lost on undo, so it marks the
     * graph unverifiable unless an own property shadows it — inspected through descriptors on the prototype
     * objects, never through property reads, so the detection invokes no getter. Only the shapes Neo.clone deep-copies key-by-key are walked — plain objects
     * (`Reflect.ownKeys`) and arrays (indices and length only, expandos discarded). Neo instances, records,
     * functions, Maps, Sets and Dates are kept by reference or shallow-copied, so their internals stand
     * outside the captured evidence on both sides of the comparison and introduce no new blind spot.
     * @param {Object} value The pre-write value of a requested key
     * @param {WeakSet} [seen] Cycle guard
     * @returns {Boolean} True when any walked object or array carries state the evidence cannot represent
     * @protected
     */
    hasUnevidencedKey(value, seen=new WeakSet()) {
        if (value === null || typeof value !== 'object') {
            return false
        }

        let me   = this,
            type = Neo.typeOf(value);

        if (type !== 'Object' && type !== 'Array' || seen.has(value)) {
            return false
        }

        seen.add(value);

        if (type === 'Array') {
            // Mirror the clone's array traversal: indices and length only — an expando is discarded whole,
            // so nothing nested under it enters the captured evidence either. Indexed state the traversal
            // flattens is marked too: an inherited index element is materialized as an own property, a
            // nonenumerable own index is re-enumerated and an own accessor index is read once and
            // re-assigned as a plain data property, each changing what the array exposes in a way
            // neither the clone, the JSON inverse nor the value-only read-back comparison can represent.
            // Descriptor differences that preserve ownership, enumeration, values and behavior — a frozen
            // array's nonwritable, nonconfigurable data indices — stay admissible.
            for (let i = 0; i < value.length; i++) {
                if (i in value) {
                    if (!Object.hasOwn(value, i)) {
                        return true
                    }

                    let descriptor = Object.getOwnPropertyDescriptor(value, i);

                    if (descriptor && !descriptor.enumerable) {
                        return true
                    }

                    if (descriptor && (descriptor.get || descriptor.set)) {
                        return true
                    }

                    if (me.hasUnevidencedKey(value[i], seen)) {
                        return true
                    }
                }
            }

            let ownNames = Object.getOwnPropertyNames(value);

            for (const key of ownNames) {
                if (key !== 'length' && !this.isArrayIndex(key)) {
                    return true
                }
            }

            if (Object.getOwnPropertySymbols(value).length > 0) {
                return true
            }

            return me.hasInheritedUnevidencedState({value, ownKeys: ownNames, stopProtos: [Array.prototype, Object.prototype]})
        }

        let ownKeys = Reflect.ownKeys(value);

        for (const key of ownKeys) {
            if (typeof key === 'symbol') {
                return true
            }

            let descriptor = Object.getOwnPropertyDescriptor(value, key);

            if (descriptor && (descriptor.get || descriptor.set)) {
                return true
            }

            if (me.hasUnevidencedKey(value[key], seen)) {
                return true
            }
        }

        return me.hasInheritedUnevidencedState({value, ownKeys, stopProtos: [Object.prototype]})
    }

    /**
     * @summary Whether a string key is a canonical array index — the only string keys {@link Neo.clone} copies on an array.
     * @param {String} key
     * @returns {Boolean}
     * @protected
     */
    isArrayIndex(key) {
        let index = Number(key);
        return Number.isInteger(index) && index >= 0 && index < 4294967295 && String(index) === key
    }

    /**
     * @summary Whether a property resolves to a plain data property, so reading it cannot side-effect.
     * @description The first descriptor found walking from the target up the prototype chain decides: a data
     * descriptor shadows everything below it and reads and writes stay local, while an accessor descriptor
     * runs arbitrary code on every read or write. A property with no descriptor anywhere reads as undefined
     * and cannot certify a state either. Suspension certification relies on this boundary — a side-effecting
     * read can invalidate a state another target verified moments earlier.
     * @param {Object} target The object to inspect
     * @param {String} key The property key
     * @returns {Boolean} True when the resolved descriptor is a plain data descriptor
     * @protected
     */
    isPlainDataProperty(target, key) {
        for (let object = target; object; object = Object.getPrototypeOf(object)) {
            let descriptor = Object.getOwnPropertyDescriptor(object, key);

            if (descriptor) {
                return descriptor.get === undefined && descriptor.set === undefined
            }
        }

        return false
    }

    /**
     * @summary Whether a property write targets a collection projection rather than a scalar endpoint.
     * @param {Neo.core.Base} instance Target instance
     * @param {Object} properties Requested properties
     * @returns {Boolean} True for flat collection targets and explicit tree opt-out handling
     * @protected
     */
    isProjectionTarget(instance, properties) {
        return (Object.hasOwn(properties, 'filters') || Object.hasOwn(properties, 'sorters')) &&
            (typeof instance.captureProjectionOrder === 'function' || instance.hasNtype?.('tree-store') === true)
    }

    /**
     * @summary Whether a pre-write value's JSON capture divergence is exactly the identity-fidelity class.
     * @description The reference-restore arm admits a replaced value whose JSON capture diverges only because
     * its members are kept BY REFERENCE by {@link Neo.clone} — functions and Neo instances — so the rollback
     * evidence can keep the live reference and fidelity for those members is identity (restored === captured)
     * rather than value equality. The walk mirrors the clone's traversal depth: plain objects and arrays are
     * walked key-by-key through descriptors (never invoking a getter), Neo instances are admitted whole without
     * walking their internals (the clone keeps them by reference, so their internals stand outside the captured
     * evidence on both sides of every comparison), and anything the clone copies BY VALUE while JSON
     * misrepresents — Dates, Maps, Sets, undefined/symbol/bigint members — is a data-loss class the arm does
     * not admit, exactly as are the shapes {@link #hasUnevidencedKey} marks (Symbol keys, array expandos,
     * nonenumerable or accessor members, inherited indices): for those neither a clone nor a reference restore
     * can serve the rollback, and the write keeps its pre-mutation refusal. A cycle fails closed: the JSON
     * preflight already throws on plain cycles, so a cycle reaching this walk can only run through a
     * kept-by-reference member, and refusing is the conservative residue.
     * @param {Object} params
     * @param {*} params.value The pre-write value whose JSON capture diverged
     * @param {WeakSet} [params.seen] Cycle guard
     * @param {Array|null} [params.members] Collects the identity-class member references (functions, Neo instances)
     * @returns {Boolean} True when every diverging member is kept by reference by the deep clone
     * @protected
     */
    isReferenceRestorable({value, seen=new WeakSet(), members=null}) {
        if (value === null) {
            return true
        }

        let me   = this,
            type = typeof value;

        if (type === 'string' || type === 'number' || type === 'boolean') {
            return true
        }

        // undefined, symbol and bigint values are dropped by JSON — a data-loss class, not identity.
        if (type !== 'object' && type !== 'function') {
            return false
        }

        // Functions are kept by reference by the clone — the identity-fidelity class.
        if (type === 'function') {
            members?.push(value);
            return true
        }

        if (seen.has(value)) {
            return false
        }

        seen.add(value);

        let neoType = Neo.typeOf(value);

        // Neo instances are kept by reference by the deep clone — identity class; internals not walked.
        if (neoType === 'NeoInstance') {
            members?.push(value);
            return true
        }

        // Dates, Maps, Sets and the other copied types are cloned by value while JSON misrepresents
        // them — a data-loss class, not identity.
        if (neoType !== 'Object' && neoType !== 'Array') {
            return false
        }

        if (Array.isArray(value)) {
            for (let key of Reflect.ownKeys(value)) {
                // An expando or Symbol key is dropped by the clone's index-only copy — data loss.
                if (key !== 'length' && (typeof key === 'symbol' || !me.isArrayIndex(key))) {
                    return false
                }
            }

            for (let index = 0; index < value.length; index++) {
                if (index in value) {
                    let descriptor = Object.getOwnPropertyDescriptor(value, index);

                    // An inherited, nonenumerable or accessor index is flattened by the clone — not identity.
                    if (!descriptor || !descriptor.enumerable || descriptor.get || descriptor.set) {
                        return false
                    }

                    if (!me.isReferenceRestorable({value: descriptor.value, seen, members})) {
                        return false
                    }
                }
            }

            return true
        }

        for (let key of Reflect.ownKeys(value)) {
            // Symbol keys are dropped by JSON — data loss.
            if (typeof key === 'symbol') {
                return false
            }

            let descriptor = Object.getOwnPropertyDescriptor(value, key);

            // Nonenumerable and accessor members are dropped or flattened by JSON — data loss.
            if (!descriptor || !descriptor.enumerable || descriptor.get || descriptor.set) {
                return false
            }

            if (!me.isReferenceRestorable({value: descriptor.value, seen, members})) {
                return false
            }
        }

        return true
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
     * @summary Refuses stale property, projection or structural endpoints before dispatch and replays under the current caller.
     * A refusal names the conflicting target and leaves both cursor branches available. A captured projection
     * order rides along heap-locally, so a replayed filters/sorters set restores the exact visible sequence
     * after it re-derives membership (undo → the before-image, redo → the adopted one).
     * @param {String} action undo or redo.
     * @param {Object|null} context Current caller identity
     * @returns {Promise<Object>} The cursor outcome or a refusal with its reason
     */
    async moveLegacyCursor(action, context) {
        return replayLegacyCursor({action, context, service: this, targets: this.#propertyTargets})
    }

    /**
     * @summary Normalizes any thrown value into a writable Error for publication failure handling.
     * A publication listener can throw null, a primitive, a plain object or a frozen Error. Failure handling must
     * be able to read .message and assign .applied, so every thrown value becomes a FRESH writable Error: fields
     * are copied through reads wrapped in try/catch (a hostile getter can throw on read) and the original is never
     * assigned to (a hostile setter must never run). Probing the original's writability is not an option — the probe
     * and the later applied-assignment can diverge. An object with a string .message keeps that message (never
     * "[object Object]"), a null/undefined/primitive throw carries its string form, and a value that cannot be
     * stringified at all (a null-prototype object without one) falls back to a constant: normalizing must never
     * throw, or a secondary error would replace the original publication failure.
     * @param {*} error The thrown value
     * @returns {Error} A writable Error
     * @protected
     */
    normalizePublicationError(error) {
        let read = key => {
            try {
                return error?.[key]
            } catch {
                return undefined
            }
        };

        let message = read('message'),
            applied = read('applied') === true,
            stack   = read('stack');

        if (typeof message !== 'string') {
            try {
                message = String(error)
            } catch {
                message = 'unprintable publication error'
            }
        }

        let copy = new Error(message);

        if (applied) {
            copy.applied = true
        }

        if (typeof stack === 'string') {
            try {
                copy.stack = stack
            } catch {
                // A fresh Error accepts the assignment; the freshly captured stack stays otherwise.
            }
        }

        return copy
    }

    /**
     * @summary Orders a combined projection write so membership is selected before sorting.
     * @param {Object} properties Requested properties
     * @returns {Object} A fresh property object with filters first and sorters last
     * @protected
     */
    orderProjectionProperties(properties) {
        let ordered = {};

        if (Object.hasOwn(properties, 'filters')) {
            ordered.filters = properties.filters
        }

        Object.keys(properties).forEach(key => {
            if (key !== 'filters' && key !== 'sorters') {
                ordered[key] = properties[key]
            }
        });

        if (Object.hasOwn(properties, 'sorters')) {
            ordered.sorters = properties.sorters
        }

        return ordered
    }

    /**
     * @summary Pairs sent array entries with the instances made from them, or `null` when the created array was rebuilt.
     * @param {Object} params
     * @param {Object[]} params.entries The sent entries with their paths.
     * @param {Neo.core.Base[]|null} params.actualItems The created array items.
     * @param {String} params.key The config key holding the array.
     * @returns {Object[]|null} `{entry, actualItem}` pairs, or `null` when the created array does not match.
     * @protected
     */
    pairCreateArrayItems({entries, actualItems, key}) {
        if (!Array.isArray(actualItems) || actualItems.length !== entries.length) {
            return null
        }

        let pairs = [];

        for (let i = 0; i < entries.length; i++) {
            let {config}   = entries[i],
                actualItem = actualItems[i];

            if (!config || typeof config !== 'object' || Array.isArray(config) ||
                Neo.typeOf(actualItem) !== 'NeoInstance') {
                return null
            }

            if (key !== 'columns') {
                let matches = config.ntype
                    ? actualItem.ntype === config.ntype
                    : config.className
                        ? actualItem.className === config.className
                        : false;

                if (!matches) return null
            }

            pairs.push({entry: entries[i], actualItem})
        }

        return pairs
    }

    /**
     * @summary Publishes only the final projection after a scoped write has settled.
     * @param {Object} params
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.properties Properties touched by the write
     * @param {Object[]} params.oldItems Visible items before the write
     * @returns {String} The published event name
     * @protected
     */
    publishProjection({instance, properties, oldItems}) {
        let event   = Object.hasOwn(properties, 'filters') ? 'filter' : 'sort',
            payload = event === 'filter' ? {
                isFiltered: typeof instance.isFiltered === 'function' ? instance.isFiltered() : instance.filters.some(filter => filter.effective),
                items     : instance.items,
                oldItems,
                scope     : instance
            } : {
                items        : instance.items,
                previousItems: oldItems,
                scope        : instance
            };

        instance.fire(event, payload);

        return event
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
     * @summary Retries releasing reservations whose cleanup release threw, so a broken release can never
     * strand a named batch permanently. The list only ever holds reservations
     * of FAILED writes whose own cleanup release threw twice — an in-flight write's active reservation
     * never enters it (the sweep runs before the current write reserves, and pushes happen only in a
     * failing write's own finalization). Recovery is tied to INVALIDATION: a write abort, transaction
     * timeout or session sweep deactivates the reservation and frees its capacity slot, so the sweep drops
     * such entries WITHOUT another release call. A clean, explicit release result — released, or already
     * inactive — also drops the entry without a retry; only a throwing release keeps it, and the list is
     * bounded to the last {@link #orphanLimit} entries.
     * @protected
     */
    releaseOrphanedReservations() {
        let me = this;

        if (me.#orphanedReservations.length === 0) {
            return
        }

        let remaining = [];

        for (const entry of me.#orphanedReservations) {
            // Invalidation (abort / timeout / session sweep) already deactivated the reservation and freed
            // its capacity slot: the entry is dead weight — drop it without another release call.
            if (entry.reservation?.active === false) {
                continue
            }

            try {
                let result = entry.transactionService?.releaseReservation({reservation: entry.reservation});

                // A clean, explicit result — released, or already inactive — drops the entry without a retry.
                if (result && typeof result.released === 'boolean') {
                    continue
                }

                remaining.push(entry)
            } catch {
                remaining.push(entry)
            }
        }

        me.#orphanedReservations = remaining.slice(-me.orphanLimit)
    }

    /**
     * @summary Whether a property set replaces the collection's row objects rather than only projecting them.
     * @description `data` (Store/TreeStore) and `items` (plain collections) rebuild the row objects from the
     * dispatched values, so per-row-object membership tokens minted before the write cannot survive it — on the
     * forward write, on its undo and on its redo. Projection evidence comparisons for such writes must prove
     * membership through keys, order and input values instead of object identity
     * ({@link #compareProjectionSnapshots} `ignoreMembershipTokens`).
     * @param {Object} properties Dispatched property set (forward or reverse args)
     * @returns {Boolean} True when the set replaces row objects
     * @protected
     */
    replacesProjectionRows(properties) {
        return Boolean(properties) && (Object.hasOwn(properties, 'data') || Object.hasOwn(properties, 'items'))
    }

    /**
     * Replays archived forward ops into the live heap as a fresh, undoable named transaction. Replay deliberately
     * does NOT set `undoReplay`: each forward op re-enters normal write enforcement as the current requester and is
     * captured into a new transaction, so the replay result can be undone normally. On a partial failure — a throw
     * or a structured refusal result — the replay transaction record is aborted to avoid publishing an incoherent
     * undo unit; any already-applied UI mutation stays applied, matching the existing abort semantics, and a
     * structured refusal reports the count of operations that already applied instead of acknowledging them.
     * @param {Object} params
     * @param {String} params.archiveId
     * @param {String} params.sourceTxId
     * @param {Number} [params.sourceCommittedAt]
     * @param {Object} [params.sourceOriginWriter]
     * @param {Object[]} params.ops
     * @param {Object|null} [context] The Bridge-stamped `{agentId, sessionId}` writer pair.
     * @returns {Promise<Object>} `{replayed:Boolean, txId?:String, ops?:Number, applied?:Number, sourceArchiveId?:String, reason?:String}`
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

        let applied = 0;

        try {
            for (const op of ops) {
                let result = await me.client.handleRequest(op.forward.tool, op.forward.args, context);

                // A structured refusal is a result, not an exception: acknowledge only the ops that actually
                // applied, and abort the partial replay transaction instead of reporting refused ops as replayed.
                // A refusing op may still have published its change before refusing (applied:true); count it.
                if (result && ['applied', 'success', 'switched', 'replayed'].some(key => result[key] === false)) {
                    if (result.applied === true) applied++;

                    transactionService.abort({id: stackId, txId});
                    return {replayed: false, applied,
                        reason         : `replay-denied: ${result.reason ?? result.errors?.join('; ') ?? 'operation refused'}`,
                        sourceArchiveId: archiveId}
                }

                applied++
            }
        } catch (error) {
            // The throwing op may have published before throwing (error.applied === true); count it too, and
            // preserve the count of the ops that applied before it.
            if (error?.applied === true) applied++;

            transactionService.abort({id: stackId, txId});
            return {replayed: false, applied, reason: `replay-denied: ${error.message}`, sourceArchiveId: archiveId}
        }

        let {ok, reason} = transactionService.commit({id: stackId, txId});

        return ok
            ? {replayed: true, txId, ops: ops.length, sourceArchiveId: archiveId}
            : {replayed: false, reason, sourceArchiveId: archiveId}
    }

    /**
     * @summary Restores the unfiltered population order without publishing an intermediate projection.
     * @param {Object} params
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.snapshot Required population evidence
     * @returns {Boolean} True when the required mirror structure is available
     * @protected
     */
    restoreProjectionPopulation({instance, snapshot}) {
        if (!instance.allItems) {
            return !snapshot.mirrored
        }

        if (!Array.isArray(snapshot.population) || typeof instance.allItems.restoreProjectionOrder !== 'function') {
            return false
        }

        instance.allItems.restoreProjectionOrder(snapshot.population, true);
        return true
    }

    /**
     * @summary Restores both sides of a captured projection before its single publication.
     * @param {Object} params
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.snapshot Required visible and population evidence
     * @returns {Boolean} True when the required projection structure is available
     * @protected
     */
    restoreProjectionSnapshot({instance, snapshot}) {
        if (!snapshot || typeof instance.restoreProjectionOrder !== 'function' ||
            !this.restoreProjectionPopulation({instance, snapshot})) {
            return false
        }

        instance.restoreProjectionOrder(snapshot.visible, true);
        return true
    }

    /**
     * @summary Abandons a silent projection write and restores its pre-write property values and rules.
     * @param {Object} params
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.properties Pre-write property values
     * @param {Object} params.transaction Collection transaction state
     * @returns {{complete: Boolean, projectionRestored: Boolean, silenced: Boolean}} `complete` — no step threw;
     * `projectionRestored` — {@link Neo.collection.Base#endProjectionTransaction} verified the projection
     * rollback; `silenced` — every reachable target's suspension verified by read-back before the
     * event-capable setter ran (false when a suspension was rejected or threw, in which case the setter
     * was skipped and the caller must not certify a silent rollback). The two are separate on purpose: the guarded set can throw after adopting values while the
     * transaction restore still re-adopts the captured items, rules, count and mirror state, and that
     * restore — not the set — is the writer's verified rollback signal for the write disposition.
     * The rollback stays silent: the resume may already have run (a commit hook can throw after it), so
     * the guarded set and the projection restore run under a suspension of every reachable target, handed
     * back its prior state afterwards. Each step is contained, and the caller's verified event-state
     * restore runs after this helper and remains authoritative for the final state.
     * The suspension is VERIFIED by read-back before the event-capable setter runs: a target that
     * silently rejects the suspension (or throws on it) is a silencing failure — the setter is skipped
     * so a rejected suspension can never lead to an emitting setter, and `silenced` reports false so the
     * caller folds it into the disposition instead of certifying a silent rollback. Because one target's
     * suspension setter can clear another target's suspension as a side effect after that target already
     * verified, the COMPLETE target state is re-verified immediately before the setter runs — any
     * mismatch or unreadable read skips the setter the same way. The setter input is
     * a per-key deep clone of `properties`, independent of the verification snapshot the caller compares
     * against: a hostile setter mutates its input before throwing, and a shallow spread would let that
     * mutation rewrite the evidence.
     * @protected
     */
    rollbackProjectionWrite({instance, properties, transaction}) {
        let complete           = true,
            projectionRestored = false,
            silenced           = [],
            silencingVerified  = true,
            targets            = [instance];

        try {
            let mirror = instance.allItems;

            if (mirror && !targets.includes(mirror)) {
                targets.push(mirror)
            }
        } catch {
            // Contained: an unreadable mirror must not skip the rollback itself.
        }

        for (const target of targets) {
            try {
                let prior = target.suspendEvents;
                target.suspendEvents = true;

                if (target.suspendEvents === true) {
                    silenced.push({prior, target})
                } else {
                    // Rejected suspension: the read-back mismatch means events stay live — a silencing
                    // failure. The event-capable setter below must not run for it.
                    silencingVerified = false
                }
            } catch {
                // Contained: a hostile accessor must not skip the rollback itself — but the silence is
                // unverified, so the setter below stays skipped and the disposition stays honest.
                silencingVerified = false
            }
        }

        if (silencingVerified) {
            try {
                // Clone per key so the setter cannot reach the verification snapshot through its input.
                // A key that cannot be cloned is omitted: the read-back then honestly fails for it
                // instead of comparing an aliased reference.
                let input = {};

                for (const key of Object.keys(properties)) {
                    let value = properties[key];

                    if (value === null || typeof value !== 'object') {
                        input[key] = value;
                        continue
                    }

                    try {
                        input[key] = Neo.clone(value, true)
                    } catch {
                        // Omitted: an uncloneable value cannot be handed to the setter.
                    }
                }

                // A target's suspension setter can clear ANOTHER target's suspension as a side effect — a
                // mirror hook clearing the Store's — after that target already verified, and an accessor
                // read can do the same to a target verified earlier in this same pass: no sequence of reads
                // through side-effecting accessors certifies a simultaneous state. Re-verify the COMPLETE
                // target state immediately before the event-capable setter runs, and certify only targets
                // whose suspension is a plain data property — a read that cannot side-effect. Any accessor,
                // mismatch or unreadable read is a silencing failure and skips the setter, so a
                // post-verification clear can never lead to an emitting setter; the caller folds the skipped
                // setter into the disposition (applied stays true, the hold is retained).
                for (const target of targets) {
                    if (!this.isPlainDataProperty(target, 'suspendEvents')) {
                        // An accessor on either side makes the simultaneous state uncertifiable.
                        silencingVerified = false;
                        break
                    }

                    let suspended;

                    try {
                        suspended = target.suspendEvents
                    } catch {
                        // An unreadable target is unverified.
                        silencingVerified = false;
                        break
                    }

                    if (suspended !== true) {
                        silencingVerified = false;
                        break
                    }
                }

                if (silencingVerified) {
                    instance.set(input)
                }
            } catch {
                complete = false
            }
        }

        try {
            if (transaction) {
                projectionRestored = instance.endProjectionTransaction(transaction, false) === true
            } else {
                projectionRestored = true
            }
        } catch {
            complete = false
        }

        for (const {prior, target} of silenced) {
            try {
                target.suspendEvents = prior
            } catch {
                // Contained: the caller's verified restore reports an unverified state instead.
            }
        }

        return {complete, projectionRestored, silenced: silencingVerified}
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
     *
     * A filters/sorters write on a collection additionally captures the visible order evidence
     * ({@link #getProjectionOrder}) into the heap-local endpoint, so a replay can restore the exact sequence
     * the reader saw. An attributed writer is promised that reversibility: when the inverse, the order
     * evidence or the retention capacity is unavailable, the write is refused BEFORE any mutation
     * ({@link #getProjectionCaptureRefusal}) — the caller learns it from `{success: false, reason}` instead of
     * from a silent success without history. Scalar writes and unattributed (legacy) writes keep the
     * best-effort capture.
     * @param {Object} params
     * @param {String} params.id
     * @param {Object} params.properties
     * @param {Object|null} [context] The Bridge-stamped agent writer pair (2nd dispatch arg); null/undefined = legacy.
     * @returns {Object} `{success: true}`, plus what {@link #getSetDeviations} found, or `{success: false, reason}` on a refused projection write.
     */
    setInstanceProperties({id, properties}, context) {
        let me       = this,
            instance = Neo.get(id);

        if (!instance) {
            throw new Error(`Instance not found: ${id}`)
        }

        Action.assertCanInstall({config: properties, host: instance, writer: context?.actionWriter || 'agent'});

        // Dispatch classification runs BEFORE the write-hold acquisition: a throwing captureProjectionOrder
        // getter must propagate its original error without ever holding the lock.
        let projectionWrite = me.isProjectionTarget(instance, properties) && (context?.undoReplay || me.transactionOwner(context)),
            acquisition     = me.assertWritable(context, id);

        if (projectionWrite) {
            try {
                return me.setProjectionProperties({acquisition, context, id, instance, properties})
            } catch (error) {
                // Safety net: setProjectionProperties finalizes its own hold on every path; this only covers
                // a failure that escaped its cleanup. endWrite no-ops on an already-ended receipt, so a hold
                // finalized inside can never be double-released or double-retained here.
                me.failWritable(acquisition, error, 'unknown');
                throw error
            }
        }

        let mutationStarted = false;

        try {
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
     * @summary Applies a reversible projection write with reserved history and one final publication.
     *
     * Failure semantics: the dispatch classification runs before the write-hold
     * acquisition, and every fallible step after it — the state capture, the preflight capture and the
     * reservation — sits inside the cleanup try, so a throw releases the hold through the catch and the
     * tail instead of stranding it. The mutation boundary flips BEFORE the projection-start hook runs: a
     * hook that mutates and throws before returning its handle is reported as a live mutation, never as
     * pre-mutation. The write disposition is tracked separately from rollback completion: a verified
     * preflight failure (nothing was touched) is 'pre-mutation'; a mutated state whose projection
     * transaction restore completed, whose event-state restoration verified AND whose every requested
     * property read back as restored (pre-write value for existing keys, removed presence for keys the
     * write added) is 'rollback-complete'; anything past the first mutation with an incomplete or
     * unverified rollback is 'unknown', never 'pre-mutation'; a published write is 'unknown'. A pre-mutation
     * refusal is 'unknown' with applied: true and the hold retained whenever the live requested-key surface
     * cannot be proven unchanged since the capture — an evidence-phase read that threw, a refusal whose
     * re-verification against the independent preflight capture found a delta, or a post-evidence live
     * re-verification that found the requested values changed — never a clean pre-mutation claim over a
     * payload the capture itself may have changed. The resume
     * is verified by read-back before the rollback path is retired: a setter that accepted the suspension
     * but silently rejects the resume routes the write into the rollback path instead of reporting success
     * with a suppressed publication. Event-state restoration is scoped to failure paths that never
     * published — once publication begins the writer does not restore writer-owned event state over a
     * listener's deliberate suspension. A reservation release that throws is retried once and then kept in
     * the bounded orphan list ({@link #releaseOrphanedReservations}), never silently discarded. The applied
     * status a failure carries is stamped from the writer's own publication state, never from a
     * subscriber's thrown claim.
     * @param {Object} params
     * @param {Object|null} params.acquisition Write-guard acquisition
     * @param {Object} params.context Current writer or replay context
     * @param {String} params.id Target id
     * @param {Neo.collection.Base} params.instance Target collection
     * @param {Object} params.properties Requested properties
     * @returns {Object} The write outcome
     * @protected
     */
    setProjectionProperties({acquisition, context, id, instance, properties}) {
        let me                 = this,
            replay             = context?.undoReplay === true,
            action             = context?.replayAction,
            transactionService = me.client?.transactionService,
            undoOp, reservation, transaction, beforeSnapshot, afterSnapshot, afterEndpoint,
            inputNames, rollbackProperties, outcome, failure, reason, unverifiableKeys = [],
            projection, sourceSnapshot, targetSnapshot, unknown = [], descriptorFlags = {},
            oldItems, oldAllItems, oldSuspend, oldAllSuspend,
            mutationStarted    = false, // true once the write began touching the instance
            eventStateTouched  = false, // true once a suspendEvents assignment was attempted
            eventStateVerified = true,  // false when a restore could not be verified
            projectionRestored = false, // true when the projection transaction restore verified the rollback
            propertiesVerified = true,  // false when a requested property did not read back as restored
            published          = false,
            ignoreTokens       = false, // true when a replayed write replaces rows (tokens cannot survive it)
            capture            = {tainted: false}; // set once the live surface cannot be proven unchanged since the capture

        // Verified event-state restoration: assign, read back inside the guard, retry once, read back again.
        // A hostile setter or getter is contained; the boolean feeds the disposition, so a Store left
        // suspended surfaces as an unverified rollback instead of a silent 'rollback-complete'.
        let restoreEventState = (target, value) => {
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    target.suspendEvents = value;
                    if (target.suspendEvents === value) return true
                } catch {
                    // Contained: a hostile setter must not skip the remaining restoration or escape.
                }
            }

            return false
        };

        // Guarded read with one retry: a one-shot hostile getter restores itself on the first throw, so the
        // retry sees the real value; a persistent failure is contained and reported as unverified.
        let readGuarded = read => {
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    return {ok: true, value: read()}
                } catch {
                    // Contained: a hostile getter must never replace the primary failure.
                }
            }

            return {ok: false, value: undefined}
        };

        // Capture-mutation accounting: the evidence phase (JSON preflight, clone, flag capture, evidence
        // walk and prototype-chain introspection) reads the live graph through user-invocable code —
        // getters and Proxy traps. A read that threw may have mutated live state before throwing, and a
        // read can also mutate WITHOUT throwing, so the write can no longer certify a clean pre-mutation
        // state whenever the live surface cannot be proven unchanged. The refusal therefore re-verifies
        // the live requested-key surface against the captured bases before choosing the disposition
        // ({@link #getCaptureWindowDivergence}): a divergence or an unreadable read taints the capture,
        // keeps the hold and carries applied: true instead of a false pre-mutation release. Two bases
        // are compared when present — the JSON preflight capture, which matches the live enumerable
        // surface exactly, and the independent clone snapshot through the descriptor comparison, which
        // sees the nonenumerable and Symbol own keys the value-only walk cannot and checks enumerability
        // against the flags the capture recorded. The clone is never the value-only basis: it
        // re-enumerates nonenumerable keys, so a representation loss (a refusal's own reason) would read
        // as a mutation there. The re-verification repeats in bounded passes because a comparison read
        // can itself mutate a key the same pass already checked. Without a basis (a replay, or a
        // preflight that already failed) there is nothing to compare against, and the tainted flag
        // alone decides.
        let refuseCapture = reason => {
            if (!capture.tainted && me.getCaptureWindowDivergence({instance, properties, unknown,
                inverse      : undoOp?.reverse?.args?.properties ?? null,
                snapshot     : rollbackProperties ?? null,
                snapshotFlags: descriptorFlags})) {
                capture.tainted = true
            }

            if (capture.tainted) {
                me.failWritable(acquisition, reason, 'unknown');
                return {success: false, reason, applied: true}
            }

            me.failWritable(acquisition, reason, 'pre-mutation');
            return {success: false, reason}
        };

        // Pre-mutation rollback-evidence capture: runs BEFORE the reservation is admitted, so a write
        // whose requested keys cannot produce independent, faithful rollback evidence — a throwing
        // clone, a throwing flag capture or an own Symbol key the read-back comparison cannot see — is
        // refused in the same class as the JSON preflight's inverse-unavailable: no scope starts, no
        // setter runs, state is unchanged, no reservation is admitted. When the capture itself stayed
        // clean the hold releases; once evidence-phase user code threw or the live re-verification
        // below found a delta, the refusal keeps the hold with applied: true, never a false release.
        // The endpoint read itself sits inside the accounting window: it reads every requested key
        // through user-invocable code (getters on the instance or its values), so a throw can follow a
        // mutation and must taint the capture instead of escaping into the pre-mutation catch path.
        // Returns the refusal reason, or null when the evidence captured cleanly.
        let captureRollbackEvidence = withFlags => {
            let endpointValues;

            try {
                endpointValues = me.getPropertyEndpoint(instance, properties).values
            } catch {
                capture.tainted = true;
                return `inverse-unavailable: ${id}`
            }

            rollbackProperties = me.snapshotRollbackValues({values: endpointValues, capture,
                flags: withFlags ? descriptorFlags : null}, unverifiableKeys);

            return unverifiableKeys.length > 0 ? `inverse-unavailable: ${id}` : null
        };

        try {
            // Every fallible step after the write-hold acquisition sits inside this try: the state capture,
            // the preflight capture and the reservation included, so a throw releases the hold through the
            // catch and the tail below instead of stranding it.
            me.releaseOrphanedReservations();

            projection     = replay ? context.replayProjection : null;
            sourceSnapshot = replay ? projection?.[action === 'undo' ? 'after' : 'before'] : null;
            targetSnapshot = replay ? projection?.[action === 'undo' ? 'before' : 'after'] : null;
            // A replayed write that replaces rows re-creates them from the dispatched values, so per-object
            // membership tokens cannot prove membership across the mutation — keys, order and input values
            // remain compared (see {@link #replacesProjectionRows}).
            ignoreTokens = replay && me.replacesProjectionRows(properties);
            unknown        = Object.keys(properties).filter(key => !(key in instance));
            oldItems       = instance._items.slice();
            oldAllItems    = instance.allItems;
            oldSuspend     = instance.suspendEvents;
            oldAllSuspend  = oldAllItems?.suspendEvents;

            if (replay && (!projection || !sourceSnapshot || !targetSnapshot || !context.replaySourceEndpoint || !context.replayTargetEndpoint ||
                typeof instance.startProjectionTransaction !== 'function' || typeof instance.restoreProjectionOrder !== 'function')) {
                reason = `inverse-order-unavailable: ${id}`;
                me.failWritable(acquisition, reason, 'pre-mutation');
                return {success: false, reason}
            }

            if (replay) {
                inputNames = [...new Set([...sourceSnapshot.inputNames, ...targetSnapshot.inputNames])];
                reason = me.getProjectionSnapshotConflict({id, instance, snapshot: sourceSnapshot, ignoreMembershipTokens: ignoreTokens}) ||
                    me.getProjectionEndpointConflict({id, instance, properties, endpoint: context.replaySourceEndpoint})
            } else {
                undoOp     = me.buildSetReverse({context, id, instance, properties, capture, referenceArm: true});
                inputNames = me.getProjectionInputNames(instance, properties);

                // Hook-independent refusal conditions are checked before the rollback-evidence capture:
                // a write that cannot be captured anyway never runs the capture's user-code reads, and a
                // preflight that already failed keeps its zero-capture shape. The projection-order
                // conditions depend on the hook result and are checked after it.
                reason = !undoOp || !inputNames || !transactionService || !undoOp?.reverse?.args?.properties
                    ? `inverse-unavailable: ${id}`
                    : null;

                if (reason) {
                    return refuseCapture(reason)
                }

                // The rollback evidence is captured BEFORE the projection-order hook runs, so the
                // independent clone basis and the recorded enumerability flags predate the hook: a hook
                // that changes state the JSON basis cannot see (a nonenumerable key) and then throws is
                // still caught by the guard below.
                reason = captureRollbackEvidence(true);

                if (reason) {
                    return refuseCapture(reason)
                }

                try {
                    beforeSnapshot = inputNames ? me.captureProjectionSnapshot({instance, inputNames}) : null
                } catch (error) {
                    // The projection-order hook is instance code inside the evidence window, so a hook
                    // failure is re-verified against both captured bases before the disposition is
                    // chosen: a hook whose execution changed the live requested-key surface — including
                    // nonenumerable state the JSON basis cannot see — routes to the tainted refusal
                    // (unknown, hold retained, applied: true) instead of claiming a clean pre-mutation
                    // release, while an unchanged surface re-throws the hook's own error into the clean
                    // path.
                    if (me.getCaptureWindowDivergence({instance, properties, unknown,
                        inverse      : undoOp?.reverse?.args?.properties ?? null,
                        snapshot     : rollbackProperties ?? null,
                        snapshotFlags: descriptorFlags})) {
                        capture.tainted = true;
                        return refuseCapture(`inverse-unavailable: ${id}`)
                    }

                    throw error
                }

                reason = me.getProjectionCaptureRefusal({id, instance, undoOp, projectionOrder: beforeSnapshot?.visible});

                if (!reason && !beforeSnapshot) {
                    reason = `inverse-order-unavailable: ${id}`
                }
            }

            if (reason) {
                return refuseCapture(reason)
            }

            if (replay) {
                reason = captureRollbackEvidence(false);

                if (reason) {
                    return refuseCapture(reason)
                }
            }

            if (!replay) {
                // The admitted inverse is verified against the independent snapshot BEFORE any mutation: a
                // restore value the JSON inverse cannot carry — a nonenumerable string key the clone
                // re-enumerated — would undo into a silent data loss, so the write refuses here, before a
                // reservation is admitted, a scope starts or a setter runs, instead of entering a reversible
                // write whose inverse is already known to be lossy.
                reason = me.getInverseFidelityRefusal({
                    id, properties, unknown,
                    inverse : undoOp.reverse.args.properties,
                    snapshot: rollbackProperties
                });

                if (reason) {
                    return refuseCapture(reason)
                }

                // Post-evidence live re-verification: the preflight, the clone and the walk all read the
                // live graph through user-invocable code, and a read can mutate the payload WITHOUT
                // throwing — both captures predate the walk, so every comparison so far can certify
                // fidelity over a basis the capture itself already changed. Re-read each requested key
                // and compare it against the independent snapshot before the reservation is admitted: a
                // mismatch or an unreadable read taints the capture, and the refusal keeps the hold with
                // applied: true instead of claiming a clean pre-mutation state over a payload the
                // capture may have changed. The pass repeats until the readings stabilize, because a
                // read can also mutate a key the SAME pass already checked — invisible to that pass and
                // visible only to a later one. Consecutive passes that all match the snapshot agree with
                // each other through it, so a stable run of passes certifies the surface; the bound caps
                // the re-checks (a mutation firing only inside the final admitting pass on an
                // already-checked key is undetectable by any finite bound — the bound is the honest stop).
                let stable = false;

                for (let attempt = 0; attempt < 3 && !stable; attempt++) {
                    let diverged = false;

                    for (const key of Object.keys(properties)) {
                        if (unknown.includes(key)) {
                            continue
                        }

                        try {
                            if (!Neo.isEqual(me.getReplayValue(instance, key), rollbackProperties[key])) {
                                diverged = true;
                                break
                            }
                        } catch {
                            diverged = true;
                            break
                        }
                    }

                    if (diverged) {
                        capture.tainted = true;
                        reason = `inverse-unavailable: ${id}`;
                        return refuseCapture(reason)
                    }

                    stable = attempt === 2
                }

                // Descriptor-basis re-verification closing the evidence window: the stability passes
                // above read through getters and Proxy traps, and a read can mutate a key the same pass
                // already checked — invisible to every pass. The reservation is part of the evidence
                // window, not a fresh unverified read, so the live surface is compared once more
                // against the independent clone basis through descriptors alone — no get-based or
                // has-based property reads, so no payload-controlled get code runs between the last
                // verified pass and the reservation. Each pass compares in both key orders, so a
                // mutation fired by one key's descriptor read is re-checked within the same pass
                // whenever the mutated key is compared after the firing read in the opposite order.
                // Any divergence routes to the tainted refusal before the reservation is admitted.
                // Residual window: a mutation firing at the window's final read on a key the final
                // sub-comparison already checked is bounded by the pass cap exactly as the pass cap
                // bounds the get-based passes.
                if (me.getCaptureWindowDivergence({instance, properties, unknown, snapshot: rollbackProperties,
                    snapshotFlags: descriptorFlags})) {
                    capture.tainted = true;
                    reason = `inverse-unavailable: ${id}`;
                    return refuseCapture(reason)
                }

                let reserved = transactionService.reserve({id: context, txId: `tx:${undoOp.sequenceId}`, op: undoOp});

                if (!reserved.ok) {
                    reason = me.getProjectionReservationRefusal({id, reason: reserved.reason});
                    return refuseCapture(reason)
                }

                reservation = reserved.reservation
            }

            // The mutation boundary flips BEFORE the start hook runs: the hook is instance code and may
            // mutate (open a scope, suspend events) before it returns — or throw before returning its
            // handle. From this point the disposition must never claim 'pre-mutation'.
            mutationStarted = true;

            // Scope creation is exception-safe end-to-end: a start hook can open the scope (the real
            // start) and throw before returning its handle, so the writer never receives it. Snapshot the
            // open-scope stack first, so the catch recovers every scope the hook opened instead of
            // leaking it to a caller that holds no handle. Hook-owned state (its own suspension) stays
            // visible; the writer assigns no event state before the start returned, so nothing of the
            // writer's leaks on this path.
            let scopeStack = readGuarded(() => instance.projectionTransactionStack),
                scopeDepth = scopeStack.ok && Array.isArray(scopeStack.value) ? scopeStack.value.length : 0;

            try {
                transaction = instance.startProjectionTransaction()
            } catch (error) {
                if (scopeStack.ok && Array.isArray(scopeStack.value)) {
                    // Per-scope containment: an error closing one scope must not stop the recovery of the
                    // rest. The next candidate is re-read from the LIVE stack before every selection,
                    // newest unattempted first: a scope a cleanup opened during recovery nests INSIDE its
                    // outer scope and must unwind before it — a queue drained in one pass would end the
                    // minted scope after its outer scope and overwrite the outer restore. The accessor
                    // returns a defensive copy, so each read is safe to walk, and ending a scope that
                    // already left the stack no-ops (false). Each candidate is attempted once. Two
                    // allowances are accounted separately: the scopes the start hook opened are finite and
                    // each is visited when reached — LIFO, one attempt each — without drawing on the
                    // runaway bound, so a late finite mint can never strand an initial scope below it.
                    // Cleanup-minted scopes draw only on their own cap, kept one attempt below the dynamic
                    // max(100, depth) bound so the runaway totals stay at 100 attempts behind a single
                    // initial scope and at the bound behind a deep stack; a hook that keeps minting scopes
                    // during cleanup still terminates with the outcome honestly unknown.
                    let attempted     = new Set(),
                        initialScopes = null,
                        mintedCap     = 100,
                        measured      = false,
                        mintedVisits  = 0;

                    for (;;) {
                        let fresh = readGuarded(() => instance.projectionTransactionStack);

                        if (!fresh.ok || !Array.isArray(fresh.value)) break;

                        if (!measured) {
                            measured      = true;
                            mintedCap     = Math.max(100, fresh.value.length - scopeDepth) - 1;
                            initialScopes = new Set(fresh.value.slice(scopeDepth))
                        }

                        let state = fresh.value.slice(scopeDepth).filter(candidate => !attempted.has(candidate)).pop();

                        if (!state) break;

                        if (!initialScopes.has(state)) {
                            if (mintedVisits >= mintedCap) break;
                            mintedVisits++
                        }

                        attempted.add(state);

                        try {
                            instance.endProjectionTransaction(state, false)
                        } catch {
                            // Contained per scope: a hostile end hook must not replace the primary failure
                            // or strand the remaining scopes.
                        }
                    }
                }

                throw error
            }

            eventStateTouched = true;
            instance.suspendEvents = true;
            if (oldAllItems) oldAllItems.suspendEvents = true;

            instance.set(me.orderProjectionProperties(properties));

            if (replay) {
                if (!me.restoreProjectionSnapshot({instance, snapshot: targetSnapshot})) {
                    reason = `inverse-order-unavailable: ${id}`
                }
            } else if (!me.restoreProjectionPopulation({instance, snapshot: beforeSnapshot})) {
                reason = `inverse-order-unavailable: ${id}`
            }

            if (!reason) {
                let afterNames = me.getProjectionInputNames(instance, properties);

                if (!afterNames) {
                    reason = `inverse-unavailable: ${id}`
                } else {
                    // A preserved (untouched) filter owns membership, not order: it may reference a field the
                    // historical snapshots never read. Validate its membership against the restored set instead
                    // of requiring the field in the historical inputs, so an identical-membership filter with a
                    // different field does not invalidate the replay. Any other introduced name fails closed.
                    let introduced = afterNames.filter(name => !inputNames.includes(name));

                    if (introduced.length > 0) {
                        let preservedNames = replay && !Object.hasOwn(properties, 'filters')
                            ? me.getProjectionRuleInputNames(Array.isArray(instance.filters) ? instance.filters : [], 'filters')
                            : null;

                        if (!preservedNames || introduced.some(name => !preservedNames.has(name)) ||
                            me.getProjectionMembershipConflict({id, instance, snapshot: targetSnapshot})) {
                            reason = `inverse-order-unavailable: ${id}`
                        }
                    }

                    if (!reason) {
                        afterSnapshot = me.captureProjectionSnapshot({instance, inputNames, previousSnapshot: replay ? sourceSnapshot : beforeSnapshot});
                        if (!afterSnapshot) reason = `inverse-order-unavailable: ${id}`
                    }
                }
            }

            if (!reason && replay) {
                reason = me.getProjectionSnapshotConflict({id, instance, snapshot: targetSnapshot, ignoreMembershipTokens: ignoreTokens}) ||
                    me.getProjectionEndpointConflict({id, instance, properties, endpoint: context.replayTargetEndpoint})
            }

            if (!reason && !replay) {
                // Replay validation compares the active sorter configurations, including sorters this write left
                // untouched: a live sorter that contradicts the captured one would re-derive a different order
                // than the restored sequence, so it must refuse the replay instead of acknowledging that order.
                // A sorter JSON cannot represent (a Symbol property, a function value) cannot be
                // captured into the inverse at all, so the write refuses before any mutation (fail-closed).
                // Filter configurations stay scoped to the writes that touched them — they own membership, not
                // order, and an unrelated filter edit must not block a replay (the stale-replay contract).
                let endpointProperties = properties;

                if (!Object.hasOwn(properties, 'sorters')) {
                    endpointProperties = {...properties, sorters: undefined}
                }

                afterEndpoint = me.getPropertyEndpoint(instance, endpointProperties);
                undoOp.endpoint = afterEndpoint;
                // The reference-restore arm's captured references travel heap-locally inside the projection
                // evidence (the archived reverse descriptor stays data-not-code — a JSON clone at record
                // time), so the replay can substitute them back and restore the exact reference.
                undoOp.projection = {before: beforeSnapshot, after: afterSnapshot,
                    ...undoOp.referenceRestore && {referenceRestore: undoOp.referenceRestore}};

                let validation = transactionService.revalidateReservation({reservation, op: undoOp});

                if (!validation.ok) {
                    reason = me.getProjectionReservationRefusal({id, reason: validation.reason})
                } else {
                    reason = me.getProjectionSnapshotConflict({id, instance, snapshot: afterSnapshot}) ||
                        me.getProjectionEndpointConflict({id, instance, properties, endpoint: afterEndpoint})
                }
            }

            if (reason) {
                outcome = {success: false, reason}
            } else {
                // Resume events and verify the read-back BEFORE retiring the rollback path: a setter that
                // accepted the suspension but silently rejects the resume must route the write into the
                // rollback path instead of reporting success while the publication stays suppressed.
                instance.suspendEvents = oldSuspend;
                if (oldAllItems) oldAllItems.suspendEvents = oldAllSuspend;
                if (instance.allItems && instance.allItems !== oldAllItems) {
                    instance.allItems.suspendEvents = oldAllItems ? oldAllSuspend : oldSuspend
                }

                let resume = readGuarded(() => instance.suspendEvents);

                if (!resume.ok || resume.value !== oldSuspend) {
                    reason = `event-resume-unverified: ${id}`;
                    outcome = {success: false, reason}
                } else {
                    instance.endProjectionTransaction(transaction, true);
                    transaction = null;
                    published = true;

                    // Re-verify the event state AFTER the commit hook chain: a retired rule's destroy hook
                    // runs inside the commit and can suspend events after the resume read-back. Success
                    // then would report a silent publication, so a mismatch takes the event-resume-unverified
                    // failure. The commit already adopted the projection (the state left the transaction
                    // stack), so this path cannot roll back: the mutation is live (applied: true), the hold
                    // is retained and the hook's event state stays visible.
                    let postCommit = readGuarded(() => instance.suspendEvents);

                    if (!postCommit.ok || postCommit.value !== oldSuspend) {
                        reason = `event-resume-unverified: ${id}`;
                        outcome = {success: false, reason, applied: true}
                    } else {
                        me.publishProjection({instance, properties, oldItems});

                        reason = me.getProjectionSnapshotConflict({id, instance, snapshot: replay ? targetSnapshot : afterSnapshot, ignoreMembershipTokens: ignoreTokens}) ||
                            me.getProjectionEndpointConflict({
                                id, instance, properties,
                                endpoint: replay ? context.replayTargetEndpoint : afterEndpoint
                            });

                        if (reason) {
                            outcome = {success: false, reason, applied: true}
                        } else if (reservation) {
                            let committed = transactionService.commitReservation({reservation});

                            if (committed.ok) {
                                reservation = null;
                                outcome = {success: true, ...me.getSetDeviations({instance, properties, unknown})}
                            } else {
                                reason = me.getProjectionReservationRefusal({id, reason: committed.reason});
                                outcome = {success: false, reason, applied: true}
                            }
                        } else {
                            outcome = {success: true, ...me.getSetDeviations({instance, properties, unknown})}
                        }
                    }
                }
            }
        } catch (error) {
            // A listener can throw null, a primitive, a plain object or a frozen/hostile Error; normalize into a
            // fresh writable Error so reading .message here and assigning .applied during failure handling cannot
            // throw a secondary error.
            failure = me.normalizePublicationError(error);
            outcome = {success: false, reason: failure.message}
        } finally {
            // Every cleanup step is contained on its own: a secondary failure — a non-configurable delete, a
            // listener throwing inside the guarded set, a hostile getter on any read — must never replace the
            // original normalized error, skip the event-state restoration, skip the reservation release or
            // skip failWritable. Each step carries its own guard; the reservation release sits in a nested
            // finally no read failure can skip.
            try {
                if (transaction) {
                    try {
                        let rollback = me.rollbackProjectionWrite({instance, properties: rollbackProperties, transaction});
                        projectionRestored = rollback?.projectionRestored === true;
                        // A rejected rollback suspension is a silencing failure: the event-capable setter
                        // was skipped, so silent restoration cannot be confirmed. Fold it into the
                        // event-state verification — the disposition stays honest ('unknown', applied
                        // retained) instead of certifying a rollback that ran unconfirmed.
                        eventStateVerified = rollback?.silenced === true && eventStateVerified
                    } catch {
                        // The helper itself failed after the projection may have changed: the rollback is
                        // unverified, which the disposition below reports as 'unknown', never 'pre-mutation'.
                        projectionRestored = false
                    }

                    transaction = null;

                    unknown.forEach(key => {
                        // The isDestroyed read retries once (readGuarded discipline): a transient getter
                        // throw must not skip the delete of a requested key the write added.
                        let destroyed = readGuarded(() => instance.isDestroyed);

                        if (destroyed.ok && !destroyed.value) {
                            try {
                                delete instance[key]
                            } catch {
                                // Contained: a non-configurable delete must not replace the primary failure.
                                // The requested-key verification below sees the stray and downgrades the
                                // disposition instead of passing silently.
                            }
                        }
                    })
                }

                // Event-state restoration is scoped to failure paths that never published: once publication
                // begins the writer must not restore writer-owned event state over a listener's deliberate
                // suspension.
                if (eventStateTouched && !published && !outcome?.success) {
                    eventStateVerified = restoreEventState(instance, oldSuspend) && eventStateVerified;

                    if (oldAllItems) {
                        eventStateVerified = restoreEventState(oldAllItems, oldAllSuspend) && eventStateVerified
                    }

                    let mirror = readGuarded(() => instance.allItems);

                    if (!mirror.ok) {
                        // The mirror state cannot be read: the restoration is unverified.
                        eventStateVerified = false
                    } else if (mirror.value && mirror.value !== oldAllItems) {
                        eventStateVerified = restoreEventState(mirror.value, oldAllItems ? oldAllSuspend : oldSuspend) && eventStateVerified
                    }
                }

                // Verified rollback: every requested property must read back as restored — present with the
                // pre-write value for keys that existed (presence is verified explicitly: an undefined-valued
                // key a rollback deleted passes a value-only comparison), removed presence for keys the write
                // added. The comparison runs against the independent pre-write snapshot, so an in-place
                // mutation of the live object cannot fake a pass. Runs after the event-state restore so
                // writer-owned suspension is already back. Any mismatch or unreadable read downgrades the
                // disposition to 'unknown' and keeps applied true: a surviving requested key is a live
                // property change, never a complete rollback.
                if (mutationStarted && !published && !outcome?.success) {
                    for (const key of Object.keys(properties)) {
                        // A key whose pre-write value could not be deep-cloned is UNVERIFIABLE: its snapshot
                        // aliases the live object, so the comparison below could not fail — it would read the
                        // same object on both sides. The honest disposition is an unverified rollback for
                        // this key (applied stays true, the hold is retained), never a certified pass.
                        if (unverifiableKeys.includes(key)) {
                            propertiesVerified = false;
                            break
                        }

                        let restored = unknown.includes(key)
                            ? readGuarded(() => !(key in instance))
                            : readGuarded(() => key in instance && Neo.isEqual(me.getReplayValue(instance, key), rollbackProperties[key]));

                        if (!restored.ok || !restored.value) {
                            propertiesVerified = false;
                            break
                        }
                    }
                }
            } finally {
                // The reservation release runs independently of every read above: a nested finally that no
                // read failure can skip. On a persistent release failure the handle is kept in the orphan
                // list so the next batch interaction can release it — never silently discarded.
                try {
                    if (!outcome?.success && reservation) {
                        let released = false;

                        for (let attempt = 0; attempt < 2 && !released; attempt++) {
                            try {
                                transactionService?.releaseReservation({reservation});
                                released = true
                            } catch {
                                // Retry once inside the guard.
                            }
                        }

                        if (!released) {
                            // Bounded: a persistent release failure cannot grow the orphan list without
                            // bound across batches or sessions.
                            me.#orphanedReservations = [...me.#orphanedReservations, {reservation, transactionService}].slice(-me.orphanLimit)
                        }

                        reservation = null
                    }
                } catch {
                    // Defense in depth: the release must never replace the primary failure.
                }
            }
        }

        // Disposition truth: mutation tracking is separate from rollback completion. A verified preflight
        // failure (nothing was touched) is 'pre-mutation'; a mutated state whose projection rollback
        // completed, whose event state verified and whose every requested property read back as restored
        // is 'rollback-complete'; anything past the first mutation with an incomplete or unverified
        // rollback is 'unknown', never 'pre-mutation'; a published write is 'unknown' by design.
        let rollbackVerified = projectionRestored && eventStateVerified && propertiesVerified,
            disposition      = published ? 'unknown'
                : !mutationStarted ? (capture.tainted ? 'unknown' : 'pre-mutation')
                : rollbackVerified ? 'rollback-complete'
                : 'unknown';

        if (failure) {
            // The projection writer owns the applied status it reports: the normalized copy may carry a
            // subscriber's claimed applied flag, so the writer stamps its own publication state instead —
            // published, or a mutation that may still be live because the rollback is unverified.
            failure.applied = published === true || (mutationStarted && !rollbackVerified) || (!mutationStarted && capture.tainted);

            me.failWritable(acquisition, failure, disposition);
            throw failure
        }

        if (!outcome?.success) {
            if (published === true || (mutationStarted && !rollbackVerified) || (!mutationStarted && capture.tainted)) {
                outcome.applied = true
            }

            me.failWritable(acquisition, outcome.reason, disposition);
            return outcome
        }

        me.finishWritable(acquisition);
        return outcome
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
     * @summary Snapshots pre-write property values so a rollback never aliases the live object.
     * @param {Object} params
     * @param {Object} params.values Pre-write values from {@link #getPropertyEndpoint}
     * @param {Object} [params.capture] Per-write capture-integrity tracker; a contained clone or walk throw
     * sets `tainted` because the read may have mutated live state before throwing
     * @param {Object} [params.flags] Collects the per-key enumerability basis ({@link #captureDescriptorFlags}),
     * parallel to the returned snapshot
     * @param {String[]} [unverifiable] Collects the keys whose deep clone failed or whose graph hides state
     * from the verification representation
     * @returns {Object} A fresh object: primitives pass through untouched, object-valued entries are deep
     * clones. {@link Neo.clone} keeps Neo instances and functions by reference, so a value that cannot be
     * cloned degrades to its reference for that key instead of throwing. The read-back verification
     * compares the restored value against this independent snapshot, so an in-place mutation of the live
     * object can no longer fake a pass.
     * A value whose deep clone THROWS (a throwing getter — including a nonenumerable one JSON capture
     * cannot see — or another uncloneable exotic) fails closed: the reference stays as the best-effort
     * restore value, but the key is pushed to `unverifiable`. The reference must not silently stand in
     * for a snapshot, because the read-back would then compare the live object against itself and an
     * in-place mutation would be invisible; the disposition can never certify a rollback for that key.
     * A value whose clone succeeds but whose graph carries state the evidence cannot represent
     * ({@link #hasUnevidencedKey}) is marked the same way: an own Symbol key is copied through
     * `Reflect.ownKeys` but the read-back comparator walks `Object.keys` and the admitted JSON inverse
     * cannot carry a Symbol, an array expando is dropped by the clone's index-only copy outright,
     * and an own accessor is flattened into a plain data property by both captures,
     * so no faithful evidence exists for that key. Either mark turns into a pre-mutation refusal
     * at the capture site; the mark itself remains the defensive failure-path signal for any capture that
     * runs after mutation may have occurred. The enumerability basis is captured between the clone and
     * the evidence walk, so it predates every walk read and records the flags the value carried before
     * any walk trap could flip them.
     * @protected
     */
    snapshotRollbackValues({values, capture, flags}, unverifiable) {
        let me       = this,
            snapshot = {};

        for (const key of Object.keys(values)) {
            let value = values[key];

            if (value === null || typeof value !== 'object') {
                snapshot[key] = value;
                continue
            }

            try {
                snapshot[key] = Neo.clone(value, true)
            } catch {
                // Fail closed: no independent evidence exists for this key — mark it unverifiable. The clone
                // read the live graph through user-invocable code and threw, so the capture may already have
                // mutated live state: the write can no longer certify a clean pre-mutation state.
                if (capture) capture.tainted = true;
                snapshot[key] = value;
                unverifiable?.push(key);
                continue
            }

            if (flags) {
                try {
                    flags[key] = me.captureDescriptorFlags(value)
                } catch {
                    // A hostile trap inside the flag capture: the read may have mutated live state before
                    // throwing, so the capture is tainted and no trustworthy basis exists for this key.
                    if (capture) capture.tainted = true;
                    unverifiable?.push(key);
                    continue
                }
            }

            try {
                if (me.hasUnevidencedKey(value)) {
                    // Fail closed: the clone captured state the read-back comparison cannot see.
                    unverifiable?.push(key)
                }
            } catch {
                // A hostile getter or Proxy trap inside the evidence walk (own-descriptor reads, value reads
                // or the prototype-chain introspection): the capture cannot be trusted either, and the read
                // may have mutated live state before throwing.
                if (capture) capture.tainted = true;
                unverifiable?.push(key)
            }
        }

        return snapshot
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
