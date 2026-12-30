import Action              from '../../manager/Action.mjs';
import CoreBlueprint       from '../../core/Blueprint.mjs';
import EffectManager       from '../../core/EffectManager.mjs';
import Store               from '../../data/Store.mjs';
import TreeStore           from '../../data/TreeStore.mjs';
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
 * @summary Declared runtime configs never archived into a replay descriptor: identity, lifecycle and listener
 * state re-attaches on install, so only data fields travel.
 * @type {String[]}
 */
const collectionReplayRuntimeConfigs = ['directionMultiplier', 'isUpdating', 'listenerApplied', 'listeners'];

/**
 * @summary Walks a declared data field for live behavior a JSON archive cannot hold — a function or a live
 * Neo instance anywhere in the value.
 * @param {*}       value Field value
 * @param {WeakSet} [seen] Cycle guard
 * @returns {Boolean} True when the value carries live behavior
 */
function containsLiveBehavior(value, seen=new WeakSet()) {
    if (typeof value === 'function' || value instanceof Neo.core.Base) {
        return true
    }

    if (!value || typeof value !== 'object' || seen.has(value)) {
        return false
    }

    seen.add(value);

    for (let key of Reflect.ownKeys(value)) {
        if (containsLiveBehavior(value[key], seen)) {
            return true
        }
    }

    return false
}

/**
 * @summary Builds the archive-safe reconstruction descriptor for a retired rule instance: the registered class
 * name plus its declared data fields, when the instance is exactly the built-in registered SearchFilter carrying
 * no live behavior. A replaced filter outlives its transaction only as data — the collection destroys retired
 * rule instances at commit, so a captured live reference would be dead by the time a later undo runs; the
 * archive therefore never holds one, and the undo re-creates a fresh live instance from the descriptor.
 * Returns `null` for anything with real behavior (text hooks, custom predicates, subclasses) or fields JSON
 * misrepresents, keeping the raw bail-out so those writes refuse as before.
 * @param {*} item Candidate rule instance
 * @returns {Object|null} A plain config descriptor, or `null` when the instance is not reconstructable
 */
function reconstructSearchFilterConfig(item) {
    let cls = Neo.collection?.SearchFilter;

    if (!cls || item?.constructor !== cls || Neo.ns(item.className, false) !== cls) {
        return null
    }

    let config = {className: item.className};

    for (let name of Object.keys(cls.config)) {
        if (name === 'className' || Object.hasOwn(Neo.core.Base.config, name) || collectionReplayRuntimeConfigs.includes(name)) {
            continue
        }

        let value = item[name];

        if (containsLiveBehavior(value)) {
            return null
        }

        config[name] = value
    }

    // Symbols, undefined, Dates and cycles misrepresent under JSON — the descriptor must survive the capture exactly.
    try {
        if (!Neo.isEqual(config, JSON.parse(JSON.stringify(config)))) {
            return null
        }
    } catch {
        return null
    }

    return config
}

/**
 * @summary Normalizes Filter or Sorter instance arrays to plain config descriptors for replay comparison.
 * @param {String} key   Property name
 * @param {*}      value Raw property value
 * @returns {*}
 */
function normalizeCollectionReplayValue(key, value) {
    if (!Array.isArray(value) || key !== 'filters' && key !== 'sorters') {
        return value
    }

    let cls    = key === 'filters' ? Neo.collection?.Filter : Neo.collection?.Sorter,
        result = [];

    for (let item of value) {
        if (!cls) {
            return value
        }

        if (item?.constructor !== cls) {
            // A replaced rule instance outlives its transaction only as data: the exact built-in registered
            // SearchFilter with no live behavior reconstructs from its registered class name plus declared
            // data fields, so the archive never holds a live reference. Anything carrying real behavior
            // keeps the raw bail-out and refuses as before.
            let reconstructed = key === 'filters' ? reconstructSearchFilterConfig(item) : null;

            if (!reconstructed) {
                return value
            }

            result.push(reconstructed);
            continue
        }

        let config = {};

        for (let name of Object.keys(cls.config)) {
            if (!Object.hasOwn(Neo.core.Base.config, name) && !collectionReplayRuntimeConfigs.includes(name)) {
                config[name] = item[name]
            }
        }

        result.push(config)
    }

    return result
}

/**
 * @summary Reads the live endpoint value at capture and replay, normalizing Filter and Sorter instances to config descriptors.
 * @param {Neo.core.Base} instance Target of the write
 * @param {String}        key      Property being checked
 * @returns {*}
 */
export function getReplayValue(instance, key) {
    if (typeof instance.getReplayValue === 'function') {
        return normalizeCollectionReplayValue(key, instance.getReplayValue(key))
    }

    // A Store's assigned `data` array stops telling what its rows hold the moment the Store adopts it:
    // the population is rebuilt from the array (clear + add), and every later live edit mutates the
    // records, never the array. Capture and replay must therefore read the live population, or the
    // undo of a replacement erases the edits a person made after it. A record exposes its live field
    // data through the registered data symbol; raw Turbo Mode rows stand as they are. A TreeStore
    // keeps its population in the structural layer, so its `data` keeps the assigned-array semantics.
    if (key === 'data' && instance instanceof Store && !(instance instanceof TreeStore)) {
        let rows = [];

        for (const item of (instance.allItems || instance).items) {
            if (item?.isRecord) {
                let data = {...item[Symbol.for('data')]};

                // A Date survives no record history: the inverse travels as JSON, and a live value next to a
                // restored one must compare equal. The ISO string parses back into the record's date field
                // when the inverse restores it.
                for (const [name, value] of Object.entries(data)) {
                    if (value instanceof Date) {
                        data[name] = value.toISOString()
                    }
                }

                rows.push(data)
            } else {
                rows.push(item)
            }
        }

        // The sequence is part of the read: the capture records the order the population holds, and the
        // inverse writes that order back. How a comparison treats the sequence is the comparison's own
        // rule, see {@link replayValuesEqual}.
        return rows
    }

    return normalizeCollectionReplayValue(key, instance[key])
}

/**
 * @summary Captures container parent and sibling slot tokens for a live child component.
 * @param {WeakMap}       targets  Instance-to-token WeakMap
 * @param {Neo.core.Base} instance Candidate component
 * @returns {Object|null}
 */
function captureComponentSlot(targets, instance) {
    let parent = instance?.isComponent && instance.parent?.isContainer ? instance.parent : null,
        index  = parent ? parent.items.indexOf(instance) : -1;

    if (index < 0) {
        return null
    }

    return {
        afterTarget : index + 1 < parent.items.length ? getInstanceToken(targets, parent.items[index + 1]) : null,
        beforeTarget: index > 0 ? getInstanceToken(targets, parent.items[index - 1]) : null,
        index,
        parentId    : parent.id,
        parentTarget: getInstanceToken(targets, parent)
    }
}

/**
 * @summary Builds a property endpoint from explicit adopted values plus live slot continuity when applicable.
 * @param {WeakMap}       targets  Instance-to-token WeakMap
 * @param {Neo.core.Base} instance Target of the write
 * @param {Object}        values   Adopted property values
 * @param {Object|null}   [grant]  Optional app-grant metadata for Action-originated writes
 * @returns {Object}
 */
function buildPropertyEndpoint(targets, instance, values, grant=null) {
    let slot = captureComponentSlot(targets, instance);

    return {
        target: getInstanceToken(targets, instance),
        values,
        ...grant && {grant},
        ...slot
    }
}

/**
 * @summary Captures only the properties touched by a set, after the target normalized the request.
 * @param {WeakMap}       targets    Instance-to-token WeakMap
 * @param {Neo.core.Base} instance   Target of the write
 * @param {Object}        properties Requested properties
 * @param {Object|null}   [grant]    Optional app-grant metadata for Action-originated writes
 * @returns {Object} Local target identity, adopted values, slot continuity, and optional grant metadata
 */
export function getPropertyEndpoint(targets, instance, properties, grant=null) {
    let values = {};

    for (let key of Object.keys(properties)) {
        values[key] = getReplayValue(instance, key)
    }

    return buildPropertyEndpoint(targets, instance, values, grant)
}

/**
 * @summary Orders rows by their key, the way a projection owns the sequence its readers walk.
 * @param {Object[]} rows        The rows to order
 * @param {String}   keyProperty The field the keys live under
 * @returns {Object[]} A new array
 */
function keyOrderedRows(rows, keyProperty) {
    let indexed = rows.map((row, index) => [row, index]);

    indexed.sort((pairA, pairB) => {
        let keyA = pairA[0]?.[keyProperty],
            keyB = pairB[0]?.[keyProperty];

        if (Neo.isEqual(keyA, keyB)) return pairA[1] - pairB[1];
        if (keyA === undefined || keyA === null) return 1;
        if (keyB === undefined || keyB === null) return -1;
        return keyA < keyB ? -1 : 1
    });

    return indexed.map(pair => pair[0])
}

/**
 * @summary Compares a captured value against the live one the way the replay reads it.
 *
 * A sorter is a projection: it owns the sequence the population readers walk, so the rows a
 * replacement captured and the live ones compare in key order while the sorter stands. Without a
 * sorter the sequence is data: a flat Store's rows must line up in the order the population holds,
 * or a reorder somebody made counts as the edit it is.
 * @param {Neo.core.Base|null} instance Target of the read
 * @param {String}             key      Property being compared
 * @param {*}                  live     The value the instance holds now
 * @param {*}                  expected The value the capture recorded
 * @returns {Boolean}
 */
export function replayValuesEqual(instance, key, live, expected) {
    if (Neo.isEqual(live, expected)) {
        return true
    }

    if (key === 'data' && instance instanceof Store && !(instance instanceof TreeStore) &&
        Array.isArray(live) && Array.isArray(expected)) {
        let keyProperty = instance.getKeyProperty?.();

        if (keyProperty && instance.sorters?.length) {
            return Neo.isEqual(keyOrderedRows(live, keyProperty), keyOrderedRows(expected, keyProperty))
        }
    }

    return false
}

/**
 * @summary Strips component `id` fields from a blueprint value for collision-free detached probe construction and comparison.
 * @param {*}       value               Blueprint value to normalize
 * @param {Boolean} [isComponent=false] True when `value` is known to be a component config
 * @returns {*}
 */
function stripProbeIds(value, isComponent=false) {
    if (Array.isArray(value)) {
        return value.map(item => stripProbeIds(item, isComponent))
    }

    if (!value || typeof value !== 'object') {
        return value
    }

    let omitId = isComponent || Object.hasOwn(value, 'className') || Object.hasOwn(value, 'ntype'),
        result = {};

    for (let [key, entry] of Object.entries(value)) {
        if (omitId && key === 'id') continue;

        if (key === 'items' && Array.isArray(entry)) {
            result[key] = entry.map(child => stripProbeIds(child, true))
        } else {
            result[key] = stripProbeIds(entry, false)
        }
    }

    return result
}

/**
 * @summary Re-evaluates slot-affected keys against a target baseline and validates JSON round-trippability.
 * @param {Object}             data
 * @param {Object}             data.base     Raw serialized blueprint object
 * @param {Object}             data.baseline Target baseline config map
 * @param {Neo.component.Base} data.instance Component being serialized
 * @param {String[]}           data.missing  Collector for unrepresentable paths
 * @param {Object}             data.slotDef  Slot defaults object whose keys must be re-evaluated
 * @param {Boolean}            data.useSlot  True when serializing relative to `slotDef`, false for class-relative output
 * @returns {Object|null}
 */
function rewriteBlueprintKeys({base, baseline, instance, missing, slotDef, useSlot}) {
    let keys   = new Set(Object.keys(slotDef)),
        result = {...base};

    if (slotDef.module || slotDef.ntype || slotDef.className) {
        keys.add('className')
    }

    for (let key of keys) {
        if (key === 'module' || key === 'ntype') continue;

        let val = key === 'theme'
            ? (instance.ownsTheme === false && !(useSlot && slotDef.theme) ? null : instance._theme)
            : instance.getBlueprintValue(key);

        if (val === undefined || CoreBlueprint.matches(val, baseline[key])) {
            delete result[key]
        } else {
            let data = CoreBlueprint.toData(val, {missing, owners: [instance], path: key});

            if (missing.length > 0) return null;
            data === undefined ? delete result[key] : (result[key] = data)
        }
    }

    let json = JSON.stringify(result),
        copy = json ? JSON.parse(json) : null;

    if (!copy || !Neo.isEqual(result, copy)) {
        missing.push('<non-json>');
        return null
    }

    return copy
}

/**
 * @summary Captures a component's JSON-round-trippable blueprint and slot-independent effective blueprint, failing closed on unrepresentable values.
 * @param {Neo.component.Base}      instance      Component to serialize
 * @param {Neo.container.Base|null} [parent=null] Optional detached target parent whose `itemDefaults` govern slot-relative serialization
 * @returns {{blueprint: (Object|null), effectiveBlueprint: (Object|null), missing: String[]}}
 */
function captureBlueprint(instance, parent=null) {
    let missing = [],
        raw     = instance.toConfig({missing});

    if (missing.length > 0) return {blueprint: null, effectiveBlueprint: null, missing};

    let json      = JSON.stringify(raw),
        blueprint = json ? JSON.parse(json) : null;

    if (!blueprint || !Neo.isEqual(raw, blueprint)) {
        return {blueprint: null, effectiveBlueprint: null, missing: ['<non-json>']}
    }

    let slot = instance.parent?.getSlotDefaults?.(instance);

    if (slot) {
        let resetSlot = {className: null};

        for (let key of Object.keys(slot)) {
            if (key === 'module' || key === 'ntype' || key === 'className') continue;
            resetSlot[key] = key === 'style' || key === 'wrapperStyle' ? null : instance.constructor.config[key]
        }

        let effective = rewriteBlueprintKeys({
            base    : raw,
            baseline: instance.getBlueprintBaseline(resetSlot),
            instance,
            missing,
            slotDef : slot,
            useSlot : false
        });

        return effective
            ? {blueprint, effectiveBlueprint: effective, missing}
            : {blueprint: null, effectiveBlueprint: null, missing}
    }

    if (parent?.isContainer) {
        let defaults   = parent._itemDefaults,
            parentSlot = defaults?.className || defaults?.module || defaults?.ntype
                ? defaults
                : {...defaults, ...Neo.component?.Base && {module: Neo.component.Base}},
            slotBp     = rewriteBlueprintKeys({
                base    : raw,
                baseline: instance.getBlueprintBaseline({
                    style       : null,
                    wrapperStyle: null,
                    ...parentSlot,
                    className   : CoreBlueprint.resolveClass(parentSlot)?.prototype.className
                }),
                instance,
                missing,
                slotDef: parentSlot,
                useSlot: true
            });

        return slotBp
            ? {blueprint: slotBp, effectiveBlueprint: blueprint, missing}
            : {blueprint: null, effectiveBlueprint: null, missing}
    }

    return {blueprint, effectiveBlueprint: blueprint, missing}
}

/**
 * @summary Verifies that a captured blueprint reconstructs identically via a detached id-less probe without mutating live state.
 * @param {Object}             data
 * @param {Object}             data.blueprint          Slot-relative blueprint to reconstruct from
 * @param {Object}             data.effectiveBlueprint Expected slot-independent effective blueprint
 * @param {Number}             data.index              Target slot index in `parent`
 * @param {Neo.container.Base} data.parent             Target container supplying `itemDefaults` and context
 */
function assertBlueprintReconstructible({blueprint, effectiveBlueprint, index, parent}) {
    let probe = null;

    try {
        let probeConfig = stripProbeIds(Neo.clone(blueprint, true), true);

        probe = parent.createItem(probeConfig, index);

        if (!probe?.isComponent) {
            throw new Error('Component blueprint cannot be reconstructed identically')
        }

        let captured = captureBlueprint(probe);

        if (!captured.blueprint ||
            !Neo.isEqual(stripProbeIds(captured.effectiveBlueprint, true), stripProbeIds(effectiveBlueprint, true))) {
            throw new Error('Component blueprint cannot be reconstructed identically')
        }
    } finally {
        if (probe && !probe.isDestroyed) {
            probe.destroy(false, true)
        }
    }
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
 * @summary Lazily snapshots a container's child list into the virtual replay projection map.
 * @param {Map}                virtualParents Parent id to virtual child entry array map
 * @param {Neo.container.Base} parent         Live container
 * @param {WeakMap}            targets        Instance-to-token WeakMap
 * @returns {Array<{id: String, item: (Neo.component.Base|null), token: (String|null)}>}
 */
function getVirtualItems(virtualParents, parent, targets) {
    if (!virtualParents.has(parent.id)) {
        virtualParents.set(parent.id, parent.items.map(item => ({
            id   : item.id,
            item,
            token: targets.get(item) ?? null
        })))
    }

    return virtualParents.get(parent.id)
}

/**
 * @summary Distinguishes an absent head/tail boundary (`undefined`) from an untracked occupant (`entry` with `token: null`).
 * @param {Object|undefined} entry         Virtual slot entry at the neighbor index, or `undefined` when out of bounds
 * @param {String|null}      expectedToken Expected neighbor token, or `null` when no neighbor should exist
 * @returns {Boolean}
 */
function matchesVirtualNeighbor(entry, expectedToken) {
    if (expectedToken === null) {
        return entry === undefined
    }

    return Boolean(entry) && entry.token === expectedToken
}

/**
 * @summary Applies projected batch property overrides onto a captured blueprint, omitting keys that return to baseline defaults.
 * @param {Object}                  blueprint Base blueprint copy to adjust
 * @param {Map|undefined}           overrides Projected property values for this component
 * @param {Neo.component.Base|null} item      Live component instance when available
 * @param {Object}                  expected  Target blueprint being compared against
 * @returns {Object}
 */
function applyProjectedOverrides(blueprint, overrides, item, expected) {
    if (!overrides || overrides.size === 0) {
        return blueprint
    }

    let next     = {...blueprint},
        baseline = item?.getBlueprintBaseline?.();

    for (let [key, value] of overrides) {
        let omitsKey = !Object.hasOwn(expected, key) && (
            (baseline && CoreBlueprint.matches(value, baseline[key])) ||
            (value === null && typeof item?.getReplayValue === 'function')
        );

        if (omitsKey) {
            delete next[key]
        } else {
            next[key] = value
        }
    }

    return next
}

/**
 * @summary Checks whether a structural operation can replay cleanly against the advancing virtual batch state.
 * @param {Object}                  data
 * @param {String}                  data.action            'undo' or 'redo'
 * @param {Boolean}                 data.checkGrant        Whether to enforce live app grants for this direction
 * @param {Object}                  data.endpoint          Structural endpoint metadata
 * @param {Map}                     data.projected         Projected property values from earlier ops in the same batch
 * @param {Neo.component.Base|null} [data.stagedCandidate] Pre-staged detached candidate owned by this op in Phase 2
 * @param {WeakMap}                 data.targets           Instance-to-token WeakMap
 * @param {Map}                     data.virtualComponents Components projected to be restored in this batch
 * @param {Map}                     data.virtualParents    Projected parent item lists for this batch
 * @param {Set}                     data.virtualRemoved    Component ids projected to be removed in this batch
 * @returns {String|null} Conflict reason, or `null` when valid
 */
function checkStructuralConflict({action, checkGrant, endpoint, projected, stagedCandidate=null, targets, virtualComponents, virtualParents, virtualRemoved}) {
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

    let items = getVirtualItems(virtualParents, parent, targets);

    if (isRestore) {
        let liveById   = Neo.get(endpoint.componentId),
            liveCmp    = Neo.getComponent(endpoint.componentId),
            idOccupied = virtualComponents.has(endpoint.componentId) ||
                (!virtualRemoved.has(endpoint.componentId) && (
                    (Boolean(liveById) && liveById !== stagedCandidate) ||
                    (Boolean(liveCmp) && liveCmp !== stagedCandidate)
                ));

        if (idOccupied) {
            return `id-occupied: ${endpoint.componentId}`
        }

        if (endpoint.index < 0 || endpoint.index > items.length) {
            return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
        }

        let beforeEntry = endpoint.index > 0 ? items[endpoint.index - 1] : undefined,
            afterEntry  = endpoint.index < items.length ? items[endpoint.index] : undefined;

        if (!matchesVirtualNeighbor(beforeEntry, endpoint.beforeTarget) ||
            !matchesVirtualNeighbor(afterEntry, endpoint.afterTarget)) {
            return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
        }

        items.splice(endpoint.index, 0, {
            id   : endpoint.componentId,
            item : null,
            token: endpoint.target
        });
        virtualRemoved.delete(endpoint.componentId);
        virtualComponents.set(endpoint.componentId, endpoint);
        projected.delete(endpoint.componentId);
        return null
    }

    if (endpoint.index < 0 || endpoint.index >= items.length) {
        return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
    }

    let slotEntry = items[endpoint.index],
        restored  = virtualComponents.get(endpoint.componentId);

    if (restored && slotEntry.id === endpoint.componentId && slotEntry.token === endpoint.target && slotEntry.item === null) {
        let beforeEntry = endpoint.index > 0 ? items[endpoint.index - 1] : undefined,
            afterEntry  = endpoint.index + 1 < items.length ? items[endpoint.index + 1] : undefined;

        if (!matchesVirtualNeighbor(beforeEntry, endpoint.beforeTarget) ||
            !matchesVirtualNeighbor(afterEntry, endpoint.afterTarget)) {
            return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
        }

        let blueprint = applyProjectedOverrides(restored.blueprint, projected.get(endpoint.componentId), null, endpoint.blueprint);

        if (!Neo.isEqual(blueprint, endpoint.blueprint)) {
            return `stale-component-state: ${endpoint.componentId}`
        }

        items.splice(endpoint.index, 1);
        virtualComponents.delete(endpoint.componentId);
        virtualRemoved.add(endpoint.componentId);
        projected.delete(endpoint.componentId);
        return null
    }

    let item = slotEntry.item;

    if (!item || item.isDestroyed || item.isDestroying || item.id !== endpoint.componentId ||
        Neo.get(endpoint.componentId) !== item || Neo.getComponent(endpoint.componentId) !== item ||
        item.parent !== parent || slotEntry.token !== endpoint.target) {
        return `stale-component: ${endpoint.componentId}`
    }

    let beforeEntry = endpoint.index > 0 ? items[endpoint.index - 1] : undefined,
        afterEntry  = endpoint.index + 1 < items.length ? items[endpoint.index + 1] : undefined;

    if (!matchesVirtualNeighbor(beforeEntry, endpoint.beforeTarget) ||
        !matchesVirtualNeighbor(afterEntry, endpoint.afterTarget)) {
        return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
    }

    let {blueprint} = captureBlueprint(item);

    if (!blueprint) {
        return `stale-component-state: ${endpoint.componentId}`
    }

    blueprint = applyProjectedOverrides(blueprint, projected.get(endpoint.componentId), item, endpoint.blueprint);

    if (!Neo.isEqual(blueprint, endpoint.blueprint)) {
        return `stale-component-state: ${endpoint.componentId}`
    }

    items.splice(endpoint.index, 1);
    virtualComponents.delete(endpoint.componentId);
    virtualRemoved.add(endpoint.componentId);
    projected.delete(endpoint.componentId);
    return null
}

/**
 * @summary Verifies parent and sibling slot continuity for a component property op against virtual batch state.
 * @param {Object}  data
 * @param {Object}  data.endpoint       Property endpoint metadata carrying parent and slot fields
 * @param {String}  data.id             Target component id
 * @param {Object|null} data.instance   Live instance, or `null` when virtually restored
 * @param {Object|undefined} data.restored Virtual restored endpoint when component was restored earlier in the batch
 * @param {WeakMap} data.targets        Instance-to-token WeakMap
 * @param {Map}     data.virtualParents Projected parent item lists for this batch
 * @returns {String|null} Conflict reason, or `null` when valid
 */
function checkPropertySlotConflict({endpoint, id, instance, restored, targets, virtualParents}) {
    if (!endpoint.parentId) {
        return null
    }

    let parent = Neo.getComponent(endpoint.parentId);

    if (!parent?.isContainer || parent.isDestroyed || parent.isDestroying ||
        Neo.get(parent.id) !== parent || targets.get(parent) !== endpoint.parentTarget) {
        return `stale-parent: ${endpoint.parentId}`
    }

    let items = getVirtualItems(virtualParents, parent, targets);

    if (endpoint.index < 0 || endpoint.index >= items.length) {
        return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
    }

    let slotEntry = items[endpoint.index];

    if (slotEntry.id !== id || slotEntry.token !== endpoint.target ||
        (!restored && (!instance || slotEntry.item !== instance || instance.parent !== parent))) {
        return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
    }

    let beforeEntry = endpoint.index > 0 ? items[endpoint.index - 1] : undefined,
        afterEntry  = endpoint.index + 1 < items.length ? items[endpoint.index + 1] : undefined;

    if (!matchesVirtualNeighbor(beforeEntry, endpoint.beforeTarget) ||
        !matchesVirtualNeighbor(afterEntry, endpoint.afterTarget)) {
        return `stale-slot: ${endpoint.parentId}[${endpoint.index}]`
    }

    return null
}

/**
 * @summary Checks a replay sequence before its first dispatch across both property and structural endpoints.
 * @param {Object}   data
 * @param {String}   data.action                 'undo' or 'redo'
 * @param {Boolean}  [data.checkGrant=true]      Whether to enforce live app grants for this direction
 * @param {Object[]} data.ops                    Operations in replay order
 * @param {Map|null} [data.stagedInstances=null] Phase-1 staged detached candidates keyed by op
 * @param {WeakMap}  data.targets                Instance-to-token WeakMap
 * @returns {String|null} The conflicting target or reason, without disclosing private values
 */
export function getReplayConflict({action, checkGrant=true, ops, stagedInstances=null, targets}) {
    let projected         = new Map(),
        virtualComponents = new Map(),
        virtualParents    = new Map(),
        virtualRemoved    = new Set(),
        undo              = action === 'undo';

    for (let op of ops) {
        let {endpoint, forward, reverse} = op;

        if (!endpoint) continue;

        if (endpoint.kind === 'structural') {
            let reason = checkStructuralConflict({
                action,
                checkGrant,
                endpoint,
                projected,
                stagedCandidate: stagedInstances?.get(op) ?? null,
                targets,
                virtualComponents,
                virtualParents,
                virtualRemoved
            });

            if (reason) {
                return reason
            }

            continue
        }

        let {id, properties} = forward.args,
            restored         = virtualComponents.get(id),
            instance         = restored ? null : (virtualRemoved.has(id) ? null : Neo.get(id)),
            after            = endpoint.values,
            before           = reverse.args.properties,
            values           = projected.get(id) ?? new Map();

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

        let slotReason = checkPropertySlotConflict({endpoint, id, instance, restored, targets, virtualParents});

        if (slotReason) {
            return slotReason
        }

        for (let key of Object.keys(properties)) {
            let original = Object.hasOwn(before, key) ? before[key] : after[key],
                expected = undo ? after[key] : original;

            if (restored && restored.target === endpoint.target) {
                let current = values.has(key)
                    ? values.get(key)
                    : Object.hasOwn(restored.blueprint, key)
                        ? restored.blueprint[key]
                        : (original === null && typeof Neo.ns(restored.blueprint.className, false)?.prototype?.getReplayValue === 'function' ? null : undefined);

                if (!Object.hasOwn(after, key) || !Neo.isEqual(current, expected)) {
                    return `stale-property: ${id}.${key}`
                }
            } else if (!instance || instance.isDestroyed || targets.get(instance) !== endpoint.target ||
                !Object.hasOwn(after, key) ||
                !replayValuesEqual(instance, key, values.has(key) ? values.get(key) : getReplayValue(instance, key), expected)) {
                return `stale-property: ${id}.${key}`
            }

            values.set(key, undo ? original : after[key])
        }
    }

    return null
}

/**
 * @summary Destroys any uncommitted detached instances remaining in a Phase-1 staging map.
 * @param {Map<Object, Neo.component.Base>|null} stagedInstances Staging map keyed by replay op
 */
function destroyStagedInstances(stagedInstances) {
    if (!stagedInstances) return;

    for (let instance of stagedInstances.values()) {
        if (instance && !instance.isDestroyed) {
            instance.destroy(false, true)
        }
    }

    stagedInstances.clear()
}

/**
 * @summary Constructs one detached restoration candidate and verifies identity, effective blueprint, and install grant.
 * @param {Object}             data
 * @param {Object}             data.endpoint Structural endpoint metadata
 * @param {Neo.container.Base} data.parent   Live or staged target container
 * @returns {Neo.component.Base} Verified detached component instance
 */
function constructVerifiedCandidate({endpoint, parent}) {
    let restoreConfig     = {...Neo.clone(endpoint.blueprint, true), id: endpoint.componentId},
        expectedEffective = endpoint.effectiveBlueprint ?? endpoint.blueprint,
        candidate         = null;

    try {
        candidate = parent.createItem(restoreConfig, endpoint.index);

        if (!candidate?.isComponent || candidate.id !== endpoint.componentId) {
            throw new Error('Restored component did not adopt expected identity')
        }

        let staged = captureBlueprint(candidate, parent);

        if (!staged.blueprint) {
            throw new Error('Restored component blueprint is incomplete')
        }

        if (!Neo.isEqual(staged.effectiveBlueprint, expectedEffective)) {
            throw new Error('Restored component diverged from recorded blueprint')
        }

        Action.assertCanInstall({config: staged.blueprint, host: parent, writer: endpoint.writer});

        let verified = candidate;
        candidate    = null;
        return verified
    } finally {
        if (candidate && !candidate.isDestroyed) {
            candidate.destroy(false, true)
        }
    }
}

/**
 * @summary Phase 1 of structural batch replay: constructs and verifies every restoration detached before any live mutation.
 * @param {Object}   data
 * @param {String}   data.action 'undo' or 'redo'
 * @param {Object[]} data.ops    Operations in replay order
 * @returns {Map<Object, Neo.component.Base>} Pre-verified detached candidates keyed by op
 */
function prepareStructuralBatch({action, ops}) {
    let stagedInstances = new Map(),
        stagedById      = new Map();

    try {
        for (let op of ops) {
            let {endpoint} = op;

            if (endpoint?.kind !== 'structural') continue;

            let isRestore = (action === 'undo' && endpoint.action === 'remove') ||
                (action === 'redo' && endpoint.action === 'create');

            if (!isRestore) continue;

            let parent = stagedById.get(endpoint.parentId) ?? Neo.getComponent(endpoint.parentId);

            if (!parent?.isContainer) {
                throw new Error(`Stale structural parent: ${endpoint.parentId}`)
            }

            if (Neo.get(endpoint.componentId) || Neo.getComponent(endpoint.componentId)) {
                assertBlueprintReconstructible({
                    blueprint         : endpoint.blueprint,
                    effectiveBlueprint: endpoint.effectiveBlueprint ?? endpoint.blueprint,
                    index             : endpoint.index,
                    parent
                });
                Action.assertCanInstall({config: endpoint.blueprint, host: parent, writer: endpoint.writer});
                continue
            }

            let candidate = constructVerifiedCandidate({endpoint, parent});

            stagedInstances.set(op, candidate);
            stagedById.set(endpoint.componentId, candidate)
        }

        return stagedInstances
    } catch (error) {
        destroyStagedInstances(stagedInstances);
        throw error
    }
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

    let {ops}           = tx,
        direction       = action === 'undo' ? 'reverse' : 'forward',
        stagedInstances = null;

    try {
        let reason = service.getReplayConflict(ops, action);

        if (reason) return {[flag]: false, reason};

        stagedInstances = prepareStructuralBatch({action, ops});

        for (let op of ops) {
            if (op !== ops[0] && (reason = getReplayConflict({action, ops: [op], stagedInstances, targets}))) {
                return {[flag]: false, reason}
            }

            if (op.endpoint?.kind === 'structural') {
                replayStructuralOp({action, context, op, ops, service, stagedInstances, targets});
                if (!txSvc.isReplayCurrent({action, id, tx})) return {[flag]: false, reason: 'stale-transaction'};
                continue
            }

            // Projection evidence and both endpoint images travel heap-locally with the replay dispatch.
            let projection     = op.projection ?? op.endpoint?.projection,
                sourceEndpoint = action === 'undo' ? op.endpoint : {
                    target: op.endpoint?.target,
                    values: op.reverse.args.properties
                },
                targetEndpoint = action === 'undo' ? {
                    target: op.endpoint?.target,
                    values: op.reverse.args.properties
                } : op.endpoint,
                replayContext  = {
                    ...context,
                    ...op.endpoint?.grant?.writer && {actionWriter: op.endpoint.grant.writer},
                    undoReplay: true,
                    ...(projection ? {
                        replayAction        : action,
                        replayProjection    : projection,
                        replaySourceEndpoint: sourceEndpoint,
                        replayTargetEndpoint: targetEndpoint
                    } : {})
                },
                result         = await service.client.handleRequest(op[direction].tool, op[direction].args, replayContext);

            if (!txSvc.isReplayCurrent({action, id, tx})) return {[flag]: false, reason: 'stale-transaction'};
            if (result && ['applied', 'success', 'switched', 'replayed'].some(key => result[key] === false)) {
                let error = new Error(result.reason ?? result.errors?.join('; ') ?? 'operation refused');
                error.applied = result.applied === true;
                throw error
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
        return {
            [flag]: false,
            reason: `${action}-denied: ${error.message}`,
            ...(error.applied ? {applied: true} : {})
        }
    } finally {
        destroyStagedInstances(stagedInstances)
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
 * @param {String}                     data.action             'create' or 'remove'
 * @param {Neo.component.Base|null}    data.afterItem          Right sibling neighbor
 * @param {Neo.controller.Application} data.app                Owning application
 * @param {Neo.component.Base|null}    data.beforeItem         Left sibling neighbor
 * @param {Object}                     data.blueprint          Adopted JSON blueprint
 * @param {String}                     data.componentId        Component id
 * @param {Object}                     data.context            Writer `{agentId, sessionId}`
 * @param {Object}                     [data.effectiveBlueprint] Slot-independent effective blueprint for pre-insert verification
 * @param {Number}                     data.index              Parent items index
 * @param {Neo.container.Base}         data.parent             Parent container
 * @param {String}                     data.sequenceId         Unique sequence id
 * @param {String}                     data.targetToken        Heap-local token of the target component
 * @param {WeakMap}                    data.targets            Instance-to-token WeakMap
 * @param {String}                     data.writer             Action writer kind
 * @returns {Object}
 */
function buildStructuralOp({action, afterItem, app, beforeItem, blueprint, componentId, context, effectiveBlueprint, index, parent, sequenceId, targetToken, targets, writer}) {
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
            afterTarget       : afterItem ? getInstanceToken(targets, afterItem) : null,
            appName           : app.name,
            beforeTarget      : beforeItem ? getInstanceToken(targets, beforeItem) : null,
            blueprint,
            componentId,
            effectiveBlueprint: effectiveBlueprint ?? blueprint,
            index,
            kind              : 'structural',
            parentId          : parent.id,
            parentTarget      : getInstanceToken(targets, parent),
            rootId            : app.mainView.id,
            rootTarget        : getInstanceToken(targets, app.mainView),
            target            : targetToken,
            writer
        }
    }
}

/**
 * @summary Replays one structural undo or redo step atomically, validating detached reconstruction and inherited state before insertion.
 * @param {Object}                        data
 * @param {String}                        data.action                 'undo' or 'redo'
 * @param {Object}                        data.context                Current writer `{agentId, sessionId}`
 * @param {Object}                        data.op                     Structural operation with private `endpoint`
 * @param {Object[]}                      data.ops                    Full in-flight replay operation list
 * @param {Neo.ai.client.InstanceService} data.service                Owning service
 * @param {Map|null}                      [data.stagedInstances=null] Phase-1 staged detached candidates keyed by op
 * @param {WeakMap}                       data.targets                Instance-to-token WeakMap
 */
export function replayStructuralOp({action, context, op, ops, service, stagedInstances=null, targets}) {
    let {endpoint}      = op,
        isRestore       = (action === 'undo' && endpoint.action === 'remove') || (action === 'redo' && endpoint.action === 'create'),
        parent          = Neo.getComponent(endpoint.parentId),
        stackId         = {agentId: context.agentId, sessionId: context.sessionId},
        acquisition     = service.assertWritable(context, parent.id),
        stagedCandidate = stagedInstances?.get(op) ?? null,
        candidate       = null,
        mutated         = false;

    try {
        if (isRestore) {
            let expectedEffective = endpoint.effectiveBlueprint ?? endpoint.blueprint;

            if (stagedCandidate) {
                candidate = stagedCandidate;
                stagedInstances.delete(op)
            } else {
                candidate = constructVerifiedCandidate({endpoint, parent})
            }

            mutated = true;
            parent.insert(endpoint.index, candidate);

            let adopted = captureBlueprint(candidate);

            if (!adopted.blueprint ||
                !Neo.isEqual(adopted.blueprint, endpoint.blueprint) ||
                !Neo.isEqual(adopted.effectiveBlueprint, expectedEffective)) {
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
 * @summary Stages reactive `beforeSet*` normalization without notifying observers or firing `afterSet*`, returning entries ready for atomic commit.
 * @param {Neo.component.Base} item       Target component
 * @param {Object}             properties Requested property updates
 * @returns {{nonReactiveEntries: Array, reactiveEntries: Array, stagedValues: Object}}
 */
function stageComponentSet(item, properties) {
    let nonReactiveEntries = [],
        reactiveEntries    = [],
        stagedValues       = {};

    EffectManager.pauseTracking();

    try {
        for (let [key, rawValue] of Object.entries(properties)) {
            if (!item.isConfig(key)) {
                nonReactiveEntries.push([key, rawValue]);
                stagedValues[key] = normalizeCollectionReplayValue(key, rawValue);
                continue
            }

            let config = item.getConfig(key),
                uKey   = key[0].toUpperCase() + key.slice(1),
                cloned = rawValue;

            if (rawValue !== undefined) {
                if (config.clone === 'deep') {
                    cloned = Neo.clone(rawValue, true, true)
                } else if (config.clone === 'shallow') {
                    cloned = Neo.clone(rawValue, false, true)
                }
            }

            reactiveEntries.push({
                afterSet : 'afterSet' + uKey,
                apply    : false,
                beforeGet: 'beforeGet' + uKey,
                beforeSet: 'beforeSet' + uKey,
                cloned,
                config,
                key,
                oldValue : config.get(),
                value    : config.get()
            })
        }

        try {
            for (let entry of reactiveEntries) {
                if (entry.cloned !== undefined) {
                    item['_' + entry.key] = entry.cloned
                }
            }

            for (let entry of reactiveEntries) {
                if (entry.cloned === undefined) {
                    continue
                }

                let next = entry.cloned;

                if (typeof item[entry.beforeSet] === 'function') {
                    next = item[entry.beforeSet](next, entry.oldValue)
                }

                if (next === undefined) {
                    item['_' + entry.key] = entry.oldValue;
                    continue
                }

                entry.value           = next;
                entry.apply           = !entry.config.isEqual(next, entry.oldValue);
                item['_' + entry.key] = next
            }

            for (let entry of reactiveEntries) {
                let value = entry.value;

                if (typeof item[entry.beforeGet] === 'function') {
                    value = item[entry.beforeGet](value)
                }

                stagedValues[entry.key] = normalizeCollectionReplayValue(entry.key, value)
            }
        } finally {
            for (let entry of reactiveEntries) {
                item['_' + entry.key] = entry.oldValue
            }
        }
    } finally {
        EffectManager.resumeTracking()
    }

    return {nonReactiveEntries, reactiveEntries, stagedValues}
}

/**
 * @summary Publishes staged non-reactive and reactive entries atomically without re-running `beforeSet*`.
 * @param {Neo.component.Base} item               Target component
 * @param {Array}              nonReactiveEntries `[key, value]` pairs for non-reactive properties
 * @param {Array}              reactiveEntries    Staged reactive config descriptors
 */
function commitStagedComponentSet(item, nonReactiveEntries, reactiveEntries) {
    let wasHidden = item.hidden;

    EffectManager.pause();
    item.silentVdomUpdate = true;

    try {
        for (let [key, value] of nonReactiveEntries) {
            if (item.isDestroyed) break;
            item[key] = value
        }

        for (let {afterSet, apply, config, key, oldValue, value} of reactiveEntries) {
            if (item.isDestroyed) break;

            if (apply && config.set(value)) {
                item[afterSet]?.(value, oldValue);
                item.afterSetConfig?.(key, value, oldValue)
            }
        }
    } finally {
        !item.isDestroyed && (item.silentVdomUpdate = false);
        EffectManager.resume()
    }

    if (!item.isDestroyed && item.needsVdomUpdate) {
        if (wasHidden && !item.hidden) {
            item.show?.()
        } else {
            item.promiseUpdate()
        }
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

            let staged = captureBlueprint(candidate, parent);

            if (!staged.blueprint) {
                throw new Error('Component blueprint has unrepresentable values: ' + staged.missing.join(', '))
            }

            Action.assertCanInstall({config: staged.blueprint, host: parent, writer});
            assertBlueprintReconstructible({
                blueprint         : staged.blueprint,
                effectiveBlueprint: staged.effectiveBlueprint,
                index             : targetIndex,
                parent
            });

            let candidateToken = getInstanceToken(targets, candidate),
                preflightOp    = buildStructuralOp({
                    action            : 'create',
                    afterItem,
                    app,
                    beforeItem,
                    blueprint         : staged.blueprint,
                    componentId       : candidate.id,
                    context,
                    effectiveBlueprint: staged.effectiveBlueprint,
                    index             : targetIndex,
                    parent,
                    sequenceId        : `${candidate.id}:${service.undoSequence + 1}`,
                    targetToken       : candidateToken,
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
                finalEffective = adopted.effectiveBlueprint ?? staged.effectiveBlueprint,
                finalOp        = buildStructuralOp({
                    action            : 'create',
                    afterItem,
                    app,
                    beforeItem,
                    blueprint         : finalBlueprint,
                    componentId       : candidate.id,
                    context,
                    effectiveBlueprint: finalEffective,
                    index             : targetIndex,
                    parent,
                    sequenceId        : `${candidate.id}:${++service.undoSequence}`,
                    targetToken       : candidateToken,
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
            assertBlueprintReconstructible({
                blueprint         : captured.blueprint,
                effectiveBlueprint: captured.effectiveBlueprint,
                index             : itemIndex,
                parent
            });

            let beforeItem = itemIndex > 0 ? parent.items[itemIndex - 1] : null,
                afterItem  = itemIndex + 1 < parent.items.length ? parent.items[itemIndex + 1] : null,
                itemToken  = getInstanceToken(targets, item),
                op         = buildStructuralOp({
                    action            : 'remove',
                    afterItem,
                    app,
                    beforeItem,
                    blueprint         : captured.blueprint,
                    componentId       : item.id,
                    context,
                    effectiveBlueprint: captured.effectiveBlueprint,
                    index             : itemIndex,
                    parent,
                    sequenceId        : `${item.id}:${service.undoSequence + 1}`,
                    targetToken       : itemToken,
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
        let item       = target.target,
            properties = Neo.clone(action.set, true);

        if (Object.hasOwn(properties, 'id')) {
            throw new Error('Reversible set cannot change component id')
        }

        let acquisition     = service.assertWritable(context, item.id),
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
                },
                staged       = stageComponentSet(item, properties);

            undoOp.endpoint = buildPropertyEndpoint(targets, item, staged.stagedValues, grant);

            let preAdmit = transactionService.canRecord({id: stackId, op: undoOp});

            if (!preAdmit.ok) {
                throw new Error('Cannot record undo history: ' + preAdmit.reason)
            }

            mutationStarted = true;
            commitStagedComponentSet(item, staged.nonReactiveEntries, staged.reactiveEntries);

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
