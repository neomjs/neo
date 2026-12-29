import Action              from '../../manager/Action.mjs';
import {deriveSubtreePath} from '../deriveSubtreePath.mjs';

/**
 * @module Neo.ai.client.replayState
 * @summary Local instance-token identity, conflict validation, and reversible structural action execution for `InstanceService`.
 */

const targetFields = Object.freeze(['target', 'parentTarget', 'beforeTarget', 'afterTarget', 'rootTarget']);

/**
 * @summary Returns a stable heap-local token for one live instance, minting one on first encounter.
 * @param {WeakMap} targets  Instance-to-token WeakMap owned by `InstanceService`
 * @param {Object}  instance Live Neo instance
 * @returns {String|null}
 */
export function getInstanceToken(targets, instance) {
    if (!instance || typeof instance !== 'object') {
        return null
    }

    if (!targets.has(instance)) {
        targets.set(instance, Neo.getId('property-target'))
    }

    return targets.get(instance)
}

/**
 * @summary Reads the live endpoint value at capture and replay, normalizing Filter and Sorter instances to config descriptors.
 * @param {Neo.core.Base} instance Target of the write
 * @param {String}        key      Property being checked
 * @returns {*}
 */
export function getReplayValue(instance, key) {
    let value = instance[key];

    if (!Array.isArray(value) || key !== 'filters' && key !== 'sorters') {
        return value
    }

    let cls    = key === 'filters' ? Neo.collection?.Filter : Neo.collection?.Sorter,
        result = [];

    for (let item of value) {
        if (!cls || item?.constructor !== cls) {
            return value
        }

        let config = {};

        for (let name of Object.keys(cls.config)) {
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
 * @summary Captures only the properties touched by a set, after the target normalized the request.
 * @param {WeakMap}       targets    Instance-to-token WeakMap
 * @param {Neo.core.Base} instance   Target of the write
 * @param {Object}        properties Requested properties
 * @param {Object|null}   [grant]    Optional app-grant metadata for Action-originated writes
 * @returns {Object} Local target identity, adopted values, and optional grant metadata
 */
export function getPropertyEndpoint(targets, instance, properties, grant=null) {
    let values = {};

    for (let key of Object.keys(properties)) {
        values[key] = getReplayValue(instance, key)
    }

    return {
        target: getInstanceToken(targets, instance),
        values,
        ...grant && {grant}
    }
}

/**
 * @summary Captures a component's JSON-round-trippable blueprint, failing closed when any value is unrepresentable.
 * @param {Neo.component.Base} instance Component to serialize
 * @returns {{blueprint: (Object|null), missing: String[]}}
 */
function captureBlueprint(instance) {
    let missing = [],
        raw     = instance.toConfig({missing});

    if (missing.length > 0) {
        return {blueprint: null, missing}
    }

    let json      = JSON.stringify(raw),
        blueprint = json ? JSON.parse(json) : null;

    if (!blueprint || !Neo.isEqual(raw, blueprint)) {
        return {blueprint: null, missing: ['<non-json>']}
    }

    return {blueprint, missing}
}

/**
 * @summary Resolves the exact live application and root view recorded by an endpoint.
 * @param {Object}  data
 * @param {String}  data.appName    Application name
 * @param {String}  data.rootId     Main view component id
 * @param {String}  data.rootTarget Main view heap-local token
 * @param {WeakMap} data.targets    Instance-to-token WeakMap
 * @returns {Neo.controller.Application|null}
 */
function resolveLiveApp({appName, rootId, rootTarget, targets}) {
    let app  = Neo.appsByName?.[appName]?.find(item => item.mainView?.id === rootId && !item.isDestroyed && !item.isDestroying),
        root = app?.mainView;

    if (!app || !root || root.isDestroyed || root.isDestroying ||
        Neo.getComponent(root.id) !== root || targets.get(root) !== rootTarget) {
        return null
    }

    return app
}

/**
 * @summary Checks whether a structural operation can replay cleanly in the requested direction.
 * @param {Object}  data
 * @param {String}  data.action          'undo' or 'redo'
 * @param {Boolean} data.checkGrant      Whether to enforce live app grants for this direction
 * @param {Object}  data.endpoint        Structural endpoint metadata
 * @param {Map}     data.projected       Projected property values from earlier ops in the same batch
 * @param {Map}     data.restoredInBatch Components projected to be restored by earlier ops in the same batch
 * @param {WeakMap} data.targets         Instance-to-token WeakMap
 * @returns {String|null} Conflict reason, or `null` when valid
 */
function checkStructuralConflict({action, checkGrant, endpoint, projected, restoredInBatch, targets}) {
    let isRestore = (action === 'undo' && endpoint.action === 'remove') || (action === 'redo' && endpoint.action === 'create'),
        app       = resolveLiveApp({
            appName   : endpoint.appName,
            rootId    : endpoint.rootId,
            rootTarget: endpoint.rootTarget,
            targets
        });

    if (!app) {
        return `stale-app: ${endpoint.appName}`
    }

    let root   = app.mainView,
        parent = Neo.getComponent(endpoint.parentId);

    if (!parent?.isContainer || parent.isDestroyed || parent.isDestroying ||
        Neo.get(parent.id) !== parent || targets.get(parent) !== endpoint.parentTarget ||
        (parent !== root && parent.up({id: root.id}) !== root)) {
        return `stale-parent: ${endpoint.parentId}`
    }

    if (checkGrant) {
        try {
            Action.assertGrant({app, verb: isRestore ? 'create' : 'remove', writer: endpoint.writer});
            if (isRestore) {
                Action.assertCanInstall({config: endpoint.blueprint, host: parent, writer: endpoint.writer})
            }
        } catch (error) {
            return `grant-denied: ${error.message}`
        }
    }

    let items = parent.items;

    if (isRestore) {
        if (Neo.get(endpoint.componentId) || Neo.getComponent(endpoint.componentId)) {
            return `id-occupied: ${endpoint.componentId}`
        }

        if (endpoint.index < 0 || endpoint.index > items.length) {
            return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
        }

        let beforeToken = endpoint.index > 0 ? targets.get(items[endpoint.index - 1]) ?? null : null,
            afterToken  = endpoint.index < items.length ? targets.get(items[endpoint.index]) ?? null : null;

        if (beforeToken !== endpoint.beforeTarget || afterToken !== endpoint.afterTarget) {
            return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
        }

        restoredInBatch.set(endpoint.componentId, endpoint);
        return null
    }

    if (endpoint.index < 0 || endpoint.index >= items.length) {
        return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
    }

    let item = items[endpoint.index];

    if (!item || item.isDestroyed || item.isDestroying || item.id !== endpoint.componentId ||
        Neo.get(endpoint.componentId) !== item || Neo.getComponent(endpoint.componentId) !== item ||
        item.parent !== parent || targets.get(item) !== endpoint.target) {
        return `stale-component: ${endpoint.componentId}`
    }

    let beforeToken = endpoint.index > 0 ? targets.get(items[endpoint.index - 1]) ?? null : null,
        afterToken  = endpoint.index + 1 < items.length ? targets.get(items[endpoint.index + 1]) ?? null : null;

    if (beforeToken !== endpoint.beforeTarget || afterToken !== endpoint.afterTarget) {
        return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
    }

    let {blueprint} = captureBlueprint(item);

    if (!blueprint) {
        return `stale-component-state: ${endpoint.componentId}`
    }

    let overrides = projected.get(endpoint.componentId);

    if (overrides) {
        blueprint = {...blueprint};
        for (let [key, value] of overrides) {
            blueprint[key] = value
        }
    }

    if (!Neo.isEqual(blueprint, endpoint.blueprint)) {
        return `stale-component-state: ${endpoint.componentId}`
    }

    return null
}

/**
 * @summary Checks a replay sequence before its first dispatch across both property and structural endpoints.
 * @param {Object}   data
 * @param {String}   data.action            'undo' or 'redo'
 * @param {Boolean}  [data.checkGrant=true] Whether to enforce live app grants for this direction
 * @param {Object[]} data.ops               Operations in replay order
 * @param {WeakMap}  data.targets           Instance-to-token WeakMap
 * @returns {String|null} The conflicting target or reason, without disclosing private values
 */
export function getReplayConflict({action, checkGrant=true, ops, targets}) {
    let projected       = new Map(),
        restoredInBatch = new Map(),
        undo            = action === 'undo';

    for (let {endpoint, forward, reverse} of ops) {
        if (!endpoint) continue;

        if (endpoint.kind === 'structural') {
            let reason = checkStructuralConflict({action, checkGrant, endpoint, projected, restoredInBatch, targets});

            if (reason) {
                return reason
            }

            continue
        }

        let {id, properties} = forward.args,
            instance         = Neo.get(id),
            after            = endpoint.values,
            before           = reverse.args.properties,
            values           = projected.get(id) ?? new Map(),
            restored         = restoredInBatch.get(id);

        projected.set(id, values);

        if (checkGrant && endpoint.grant) {
            let app = resolveLiveApp({...endpoint.grant, targets});

            if (!app) {
                return `stale-app: ${endpoint.grant.appName}`
            }

            try {
                if (!restored) {
                    Action.assertActionComponent(app, instance)
                }

                Action.assertGrant({app, verb: 'set', writer: endpoint.grant.writer});
                Action.assertCanInstall({
                    config: undo ? before : properties,
                    host  : restored ? Neo.getComponent(restored.parentId) : instance,
                    writer: endpoint.grant.writer
                })
            } catch (error) {
                return `grant-denied: ${error.message}`
            }
        }

        for (let key of Object.keys(properties)) {
            let original = Object.hasOwn(before, key) ? before[key] : after[key],
                expected = undo ? after[key] : original;

            if (restored && restored.target === endpoint.target) {
                let current = values.has(key) ? values.get(key) : restored.blueprint[key];

                if (!Object.hasOwn(after, key) || !Neo.isEqual(current, expected)) {
                    return `stale-property: ${id}.${key}`
                }
            } else if (!instance || instance.isDestroyed || targets.get(instance) !== endpoint.target ||
                !Object.hasOwn(after, key) ||
                !Neo.isEqual(values.has(key) ? values.get(key) : getReplayValue(instance, key), expected)) {
                return `stale-property: ${id}.${key}`
            }

            values.set(key, undo ? original : after[key])
        }
    }

    return null
}

/**
 * @summary Replays the writer's next Undo or Redo transaction across property and structural ops, refusing stale targets without moving the cursor.
 * @param {Object}                        data
 * @param {String}                        data.action  'undo' or 'redo'
 * @param {Object|null}                   data.context Current caller identity
 * @param {Neo.ai.client.InstanceService} data.service Owning service
 * @param {WeakMap}                       data.targets Instance-to-token WeakMap
 * @returns {Promise<Object>}
 */
export async function replayLegacyCursor({action, context, service, targets}) {
    let flag  = action === 'undo' ? 'undone' : 'redone',
        txSvc = service.client?.transactionService;

    if (!service.transactionOwner(context)) return {[flag]: false, reason: 'no-writer-identity'};
    if (!txSvc) return {[flag]: false, reason: 'no-transaction-service'};

    let id = {agentId: context.agentId, sessionId: context.sessionId},
        tx = txSvc.peekReplay({action, id});

    if (!tx) return {[flag]: false, reason: `nothing-to-${action}`};

    let {ops}     = tx,
        direction = action === 'undo' ? 'reverse' : 'forward';

    try {
        let reason = service.getReplayConflict(ops, action);

        if (reason) return {[flag]: false, reason};

        for (let op of ops) {
            if (op !== ops[0] && (reason = service.getReplayConflict([op], action))) {
                return {[flag]: false, reason}
            }

            if (op.endpoint?.kind === 'structural') {
                replayStructuralOp({action, context, op, ops, service, targets});
                if (!txSvc.isReplayCurrent({action, id, tx})) return {[flag]: false, reason: 'stale-transaction'};
                continue
            }

            let replayContext = {
                    ...context,
                    ...op.endpoint?.grant?.writer && {actionWriter: op.endpoint.grant.writer},
                    undoReplay: true
                },
                result        = await service.client.handleRequest(op[direction].tool, op[direction].args, replayContext);

            if (!txSvc.isReplayCurrent({action, id, tx})) return {[flag]: false, reason: 'stale-transaction'};
            if (result && ['applied', 'success', 'switched', 'replayed'].some(key => result[key] === false)) {
                throw new Error(result.reason ?? result.errors?.join('; ') ?? 'operation refused')
            }
        }

        // A setter or observer may have changed a replayed value during publication.
        reason = getReplayConflict({
            action    : action === 'undo' ? 'redo' : 'undo',
            checkGrant: false,
            ops       : [...ops].reverse(),
            targets
        });
        if (reason) return {[flag]: false, reason}
    } catch (error) {
        return {[flag]: false, reason: `${action}-denied: ${error.message}`}
    }

    let {txId} = txSvc[action]({id});

    return {[flag]: true, txId, [action === 'undo' ? 'reverted' : 'reapplied']: ops.length}
}

/**
 * @summary Updates matching heap-local target tokens inside an in-flight replay op list.
 * @param {Object[]} ops        Operations in the active replay copy
 * @param {String}   fromTarget Previous heap-local instance token
 * @param {String}   toTarget   Replacement heap-local instance token
 */
export function rebindOpListTargets(ops, fromTarget, toTarget) {
    if (!fromTarget || !toTarget || fromTarget === toTarget) {
        return
    }

    for (let op of ops) {
        let {endpoint} = op;

        if (!endpoint) continue;

        for (let field of targetFields) {
            if (endpoint[field] === fromTarget) {
                endpoint[field] = toTarget
            }
        }

        if (endpoint.grant?.rootTarget === fromTarget) {
            endpoint.grant.rootTarget = toTarget
        }
    }
}

/**
 * @summary Builds a data-only structural transaction op plus its private heap-local endpoint.
 * @param {Object} data
 * @param {String}                     data.action      'create' or 'remove'
 * @param {Neo.component.Base|null}    data.afterItem   Right sibling neighbor
 * @param {Neo.controller.Application} data.app         Owning application
 * @param {Neo.component.Base|null}    data.beforeItem  Left sibling neighbor
 * @param {Object}                     data.blueprint   Adopted JSON blueprint
 * @param {String}                     data.componentId Component id
 * @param {Object}                     data.context     Writer `{agentId, sessionId}`
 * @param {Number}                     data.index       Parent items index
 * @param {Neo.container.Base}         data.parent      Parent container
 * @param {String}                     data.sequenceId  Unique sequence id
 * @param {String}                     data.targetToken Heap-local token of the target component
 * @param {WeakMap}                    data.targets     Instance-to-token WeakMap
 * @param {String}                     data.writer      Action writer kind
 * @returns {Object}
 */
function buildStructuralOp({action, afterItem, app, beforeItem, blueprint, componentId, context, index, parent, sequenceId, targetToken, targets, writer}) {
    let targetSubtreePath = deriveSubtreePath(parent.id, cid => Neo.getComponent(cid)?.parentId);

    if (!targetSubtreePath) {
        throw new Error('Target subtree path could not be resolved')
    }

    let isCreate         = action === 'create',
        createDescriptor = {tool: 'action_create_component', args: {componentId, config: blueprint, index, parentId: parent.id}},
        removeDescriptor = {tool: 'action_remove_component', args: {componentId, index, parentId: parent.id}};

    return {
        sequenceId,
        originWriter: {agentId: context.agentId, sessionId: context.sessionId},
        targetSubtreePath,
        forward     : isCreate ? createDescriptor : removeDescriptor,
        reverse     : isCreate ? removeDescriptor : createDescriptor,
        label       : isCreate
            ? `create ${blueprint.className || 'component'} in ${parent.id}`
            : `remove ${componentId} from ${parent.id}`,
        endpoint: {
            action,
            afterTarget : afterItem ? getInstanceToken(targets, afterItem) : null,
            appName     : app.name,
            beforeTarget: beforeItem ? getInstanceToken(targets, beforeItem) : null,
            blueprint,
            componentId,
            index,
            kind        : 'structural',
            parentId    : parent.id,
            parentTarget: getInstanceToken(targets, parent),
            rootId      : app.mainView.id,
            rootTarget  : getInstanceToken(targets, app.mainView),
            target      : targetToken,
            writer
        }
    }
}

/**
 * @summary Replays one structural undo or redo step atomically, rebinding only the active writer's history on restoration.
 * @param {Object}                     data
 * @param {String}                     data.action  'undo' or 'redo'
 * @param {Object}                     data.context Current writer `{agentId, sessionId}`
 * @param {Object}                     data.op      Structural operation with private `endpoint`
 * @param {Object[]}                   data.ops     Full in-flight replay operation list
 * @param {Neo.ai.client.InstanceService} data.service Owning service
 * @param {WeakMap}                    data.targets Instance-to-token WeakMap
 */
export function replayStructuralOp({action, context, op, ops, service, targets}) {
    let {endpoint}  = op,
        isRestore   = (action === 'undo' && endpoint.action === 'remove') || (action === 'redo' && endpoint.action === 'create'),
        parent      = Neo.getComponent(endpoint.parentId),
        stackId     = {agentId: context.agentId, sessionId: context.sessionId},
        acquisition = service.assertWritable(context, parent.id),
        candidate   = null,
        mutated     = false;

    try {
        if (isRestore) {
            let restoreConfig = {...Neo.clone(endpoint.blueprint, true), id: endpoint.componentId};

            candidate = parent.createItem(restoreConfig, endpoint.index);

            if (!candidate?.isComponent || candidate.id !== endpoint.componentId) {
                throw new Error('Restored component did not adopt expected identity')
            }

            let staged = captureBlueprint(candidate);

            if (!staged.blueprint) {
                throw new Error('Restored component blueprint is incomplete')
            }

            Action.assertCanInstall({config: staged.blueprint, host: parent, writer: endpoint.writer});

            mutated = true;
            parent.insert(endpoint.index, candidate);

            let adopted = captureBlueprint(candidate);

            if (!adopted.blueprint || !Neo.isEqual(adopted.blueprint, endpoint.blueprint)) {
                throw new Error('Restored component diverged from recorded blueprint')
            }

            let oldTarget = endpoint.target,
                newTarget = getInstanceToken(targets, candidate);

            service.client.transactionService.rebindTarget({
                fromTarget: oldTarget,
                id        : stackId,
                toTarget  : newTarget
            });
            rebindOpListTargets(ops, oldTarget, newTarget)
        } else {
            let item = parent.items[endpoint.index];

            if (!item || item.id !== endpoint.componentId || targets.get(item) !== endpoint.target) {
                throw new Error(`Stale structural target: ${endpoint.componentId}`)
            }

            mutated = true;
            parent.remove(item)
        }

        service.finishWritable(acquisition)
    } catch (error) {
        if (!mutated && candidate && !candidate.isDestroyed) {
            candidate.destroy(false, true)
        }

        service.failWritable(acquisition, error, mutated ? 'unknown' : 'pre-mutation');
        throw error
    }
}

/**
 * @summary Executes a reversible component `create`, `remove`, or `set` action with full preflight and plain-data receipt.
 * @param {Object}                        data
 * @param {Object}                        data.action  Call descriptor
 * @param {Neo.controller.Application}    data.app     Owning live application
 * @param {Object}                        data.context Runtime-supplied writer `{agentId, sessionId}`
 * @param {Neo.component.Base}            data.host    Invoking host component
 * @param {Number|null}                   data.index   Optional insertion slot index for `create`
 * @param {Neo.ai.client.InstanceService} data.service Owning service
 * @param {Object}                        data.target  Resolved Action target
 * @param {WeakMap}                       data.targets Instance-to-token WeakMap
 * @param {String}                        data.verb    'create', 'remove', or 'set'
 * @param {String}                        data.writer  Action writer kind
 * @returns {{reversible: Boolean, value: Object}}
 */
export function executeReversibleAction({action, app, context, host, index, service, target, targets, verb, writer}) {
    let stackId            = {agentId: context.agentId, sessionId: context.sessionId},
        transactionService = service.client?.transactionService;

    if (!transactionService) {
        throw new Error('Reversible action requires a TransactionService')
    }

    if (verb === 'create') {
        let parent      = target.target,
            targetIndex = index == null ? parent.items.length : index;

        if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex > parent.items.length) {
            throw new Error('Invalid insertion index')
        }

        let acquisition = service.assertWritable(context, parent.id),
            candidate   = null,
            inserted    = false;

        try {
            let beforeItem = targetIndex > 0 ? parent.items[targetIndex - 1] : null,
                afterItem  = targetIndex < parent.items.length ? parent.items[targetIndex] : null;

            candidate = parent.createItem(Neo.clone(action.create, true), targetIndex);

            if (!candidate?.isComponent) {
                throw new Error('Reversible create requires a constructed component')
            }

            let staged = captureBlueprint(candidate);

            if (!staged.blueprint) {
                throw new Error('Component blueprint has unrepresentable values: ' + staged.missing.join(', '))
            }

            Action.assertCanInstall({config: staged.blueprint, host: parent, writer});

            let candidateToken = getInstanceToken(targets, candidate),
                preflightOp    = buildStructuralOp({
                    action     : 'create',
                    afterItem,
                    app,
                    beforeItem,
                    blueprint  : staged.blueprint,
                    componentId: candidate.id,
                    context,
                    index      : targetIndex,
                    parent,
                    sequenceId : `${candidate.id}:${service.undoSequence + 1}`,
                    targetToken: candidateToken,
                    targets,
                    writer
                }),
                admit          = transactionService.canRecord({id: stackId, op: preflightOp});

            if (!admit.ok) {
                throw new Error('Cannot record undo history: ' + admit.reason)
            }

            inserted = true;
            parent.insert(targetIndex, candidate);

            let adopted        = captureBlueprint(candidate),
                finalBlueprint = adopted.blueprint ?? staged.blueprint,
                finalOp        = buildStructuralOp({
                    action     : 'create',
                    afterItem,
                    app,
                    beforeItem,
                    blueprint  : finalBlueprint,
                    componentId: candidate.id,
                    context,
                    index      : targetIndex,
                    parent,
                    sequenceId : `${candidate.id}:${++service.undoSequence}`,
                    targetToken: candidateToken,
                    targets,
                    writer
                });

            service.recordUndo(context, finalOp);
            service.finishWritable(acquisition);

            return {
                reversible: true,
                value     : {
                    className: candidate.className,
                    id       : candidate.id,
                    index    : targetIndex,
                    parentId : parent.id,
                    reference: candidate.reference ?? null
                }
            }
        } catch (error) {
            if (!inserted && candidate && !candidate.isDestroyed) {
                candidate.destroy(false, true)
            }

            service.failWritable(acquisition, error, inserted ? 'unknown' : 'pre-mutation');
            throw error
        }
    }

    if (verb === 'remove') {
        let item      = target.target,
            parent    = target.owner,
            itemIndex = parent.items.indexOf(item);

        if (itemIndex < 0) {
            throw new Error('Not a removable item')
        }

        let acquisition     = service.assertWritable(context, parent.id),
            mutationStarted = false;

        try {
            let captured = captureBlueprint(item);

            if (!captured.blueprint) {
                throw new Error('Component blueprint has unrepresentable values: ' + captured.missing.join(', '))
            }

            Action.assertCanInstall({config: captured.blueprint, host: parent, writer});

            let beforeItem = itemIndex > 0 ? parent.items[itemIndex - 1] : null,
                afterItem  = itemIndex + 1 < parent.items.length ? parent.items[itemIndex + 1] : null,
                itemToken  = getInstanceToken(targets, item),
                op         = buildStructuralOp({
                    action     : 'remove',
                    afterItem,
                    app,
                    beforeItem,
                    blueprint  : captured.blueprint,
                    componentId: item.id,
                    context,
                    index      : itemIndex,
                    parent,
                    sequenceId : `${item.id}:${service.undoSequence + 1}`,
                    targetToken: itemToken,
                    targets,
                    writer
                }),
                admit      = transactionService.canRecord({id: stackId, op});

            if (!admit.ok) {
                throw new Error('Cannot record undo history: ' + admit.reason)
            }

            op.sequenceId   = `${item.id}:${++service.undoSequence}`;
            mutationStarted = true;
            parent.remove(item);

            service.recordUndo(context, op);
            service.finishWritable(acquisition);

            return {
                reversible: true,
                value     : {
                    id      : op.endpoint.componentId,
                    index   : itemIndex,
                    parentId: parent.id,
                    removed : true
                }
            }
        } catch (error) {
            service.failWritable(acquisition, error, mutationStarted ? 'unknown' : 'pre-mutation');
            throw error
        }
    }

    if (verb === 'set') {
        let item            = target.target,
            properties      = Neo.clone(action.set, true),
            acquisition     = service.assertWritable(context, item.id),
            mutationStarted = false,
            rolledBack      = false;

        try {
            let undoOp = service.buildSetReverse({context, id: item.id, instance: item, properties});

            if (!undoOp || !undoOp.reverse?.args?.properties) {
                throw new Error('Cannot capture reversible property state')
            }

            Action.assertCanInstall({config: undoOp.reverse.args.properties, host: item, writer});

            let beforeValues = Neo.clone(undoOp.reverse.args.properties, true),
                grant        = {
                    appName   : app.name,
                    rootId    : app.mainView.id,
                    rootTarget: getInstanceToken(targets, app.mainView),
                    writer
                };

            mutationStarted = true;
            item.set({...properties});

            undoOp.endpoint = getPropertyEndpoint(targets, item, properties, grant);

            let admit = transactionService.canRecord({id: stackId, op: undoOp});

            if (!admit.ok) {
                item.set({...beforeValues});
                rolledBack = true;
                throw new Error('Cannot record undo history: ' + admit.reason)
            }

            service.recordUndo(context, undoOp);
            service.finishWritable(acquisition);

            return {
                reversible: true,
                value     : JSON.parse(JSON.stringify(undoOp.endpoint.values))
            }
        } catch (error) {
            service.failWritable(
                acquisition,
                error,
                rolledBack ? 'rollback-complete' : mutationStarted ? 'unknown' : 'pre-mutation'
            );
            throw error
        }
    }

    throw new Error('Unsupported reversible component verb: ' + verb)
}
