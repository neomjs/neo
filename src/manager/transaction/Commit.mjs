import Base           from '../../core/Base.mjs';
import EffectManager  from '../../core/EffectManager.mjs';
import {generateUUID} from '../../util/UUID.mjs';

/**
 * @summary Executes one Group's semantic write, with presentation outside its critical section.
 * @description The manager supplies serialization and participant ownership. This executor prepares
 * immutable endpoints before invoking synchronous, compensatable adopters. History and the current
 * snapshot join that same rollback boundary; observers run only after all semantic truth agrees.
 * @class Neo.manager.transaction.Commit
 * @extends Neo.core.Base
 */
class Commit extends Base {
    static config = {
        /**
         * @member {String} className='Neo.manager.transaction.Commit'
         * @protected
         */
        className: 'Neo.manager.transaction.Commit'
    }

    /**
     * @summary Copies and freezes a finite JSON value before it reaches a semantic write.
     * @param {*} value
     * @returns {*}
     */
    static copy(value) {
        let copy   = structuredClone(value),
            path   = new Set(),
            freeze = entry => {
                if (entry === null || typeof entry === 'string' || typeof entry === 'boolean') return entry;
                if (typeof entry === 'number' && Number.isFinite(entry)) return entry;
                if (!entry || typeof entry !== 'object' || path.has(entry)) {
                    throw new TypeError('transaction values must be finite JSON data without cycles')
                }
                if (!Array.isArray(entry) && Object.getPrototypeOf(entry) !== Object.prototype && Object.getPrototypeOf(entry) !== null) {
                    throw new TypeError('transaction values must contain only plain objects and arrays')
                }
                path.add(entry);
                Object.values(entry).forEach(freeze);
                path.delete(entry);
                return Object.freeze(entry)
            };
        return freeze(copy)
    }

    /**
     * @summary Captures a participant's value and its opaque generation/revision stamps.
     * @param {Object} participant
     * @returns {Object}
     */
    static capture(participant) {
        let captured = participant.capture();
        if (!captured || typeof captured.then === 'function' || !['value', 'generation', 'revision'].every(key => Object.hasOwn(captured, key))) {
            throw new TypeError('participant capture must synchronously return value, generation and revision')
        }
        return this.copy({value: captured.value, generation: captured.generation, revision: captured.revision})
    }

    /**
     * @summary Runs at the Group queue head; no awaited work occurs inside adoption/rollback.
     * Transaction id, cause, provenance and participant endpoints override descriptor fields in the retained row.
     * Replay projection contexts carry the frozen source row as replayRow, independently of new request metadata.
     * @param {Neo.manager.Transaction} manager
     * @param {Object} group
     * @param {Object} request
     * @returns {Promise<Object>}
     */
    static async run(manager, group, request) {
        let me = this;

        manager.assertLive(group, 'write');
        let {
            cause,
            cursorAction = 'append',
            provenance = {},
            effects = []
        } = request;
        if (!['append', 'preserve', 'undo', 'redo'].includes(cursorAction) || typeof cause !== 'string' || !cause.trim()) {
            throw new TypeError('a transaction needs a valid cursorAction and an explicit cause')
        }
        if (request.adopt !== undefined) {
            throw new TypeError('write uses registered compensatable participants, not an adopt callback')
        }
        let transactionId = generateUUID(),
            priorRow      = cursorAction === 'undo' || cursorAction === 'redo' ? group.history?.peek(cursorAction) : null;
        if ((cursorAction === 'undo' || cursorAction === 'redo') && !priorRow) {
            return {row: null, snapshot: group.snapshot ?? null, transactionId, participants: [], notificationErrors: [], plans: [], effects: []}
        }
        let resolvedDescriptor = request.prepareDescriptor
            ? request.prepareDescriptor({descriptor: request.descriptor, snapshot: group.snapshot})
            : request.descriptor ?? {};
        if (typeof resolvedDescriptor?.then === 'function') {
            Promise.resolve(resolvedDescriptor).catch(() => {});
            throw new TypeError('a descriptor resolver must synchronously return plain metadata')
        }
        if (!resolvedDescriptor || typeof resolvedDescriptor !== 'object' || Array.isArray(resolvedDescriptor)) {
            throw new TypeError('a descriptor resolver must synchronously return plain metadata')
        }
        let descriptor = me.copy(resolvedDescriptor),
            changes    = priorRow
                ? priorRow.participants.map(entry => ({workspaceKey: entry.workspaceKey, input: entry[cursorAction === 'undo' ? 'before' : 'after']}))
                : request.changes ?? [];
        if (!Array.isArray(changes) || !Array.isArray(effects)) throw new TypeError('changes and effects must be arrays');
        if (effects.some(effect => typeof effect.effectId !== 'string' || !effect.effectId || typeof effect.run !== 'function') ||
            new Set(effects.map(effect => effect.effectId)).size !== effects.length) {
            throw new TypeError('each effect needs a unique effectId and a run callback')
        }
        let members     = [...group.participants.entries()].sort(([a], [b]) => a.localeCompare(b)),
            byKey       = new Map(members),
            changedKeys = new Set();
        for (const change of changes) {
            let entry = byKey.get(change.workspaceKey);
            if (!entry || changedKeys.has(change.workspaceKey) || !['capture', 'prepare', 'adopt', 'compensate'].every(key => typeof entry[key] === 'function')) {
                throw new TypeError('every changed participant must be unique, registered and compensatable')
            }
            changedKeys.add(change.workspaceKey)
        }
        let domains = new Set(changes.map(change => byKey.get(change.workspaceKey).domain));
        if ([...domains].some(domain => typeof domain !== 'string' || !domain.trim()) || domains.size > 1) {
            throw new TypeError('mixed or undeclared participant domains are not supported')
        }
        if (changes.some(change => ['adopt', 'compensate'].some(key =>
            Object.prototype.toString.call(byKey.get(change.workspaceKey)[key]) === '[object AsyncFunction]'
        ))) throw new TypeError('participant adoption and compensation must be synchronous');
        let captures     = new Map(members.map(([key, entry]) => [key, me.capture(entry)])),
            valuesBefore = Object.freeze(Object.fromEntries([...captures].map(([key, capture]) => [key, capture.value]))),
            metadata     = me.copy({cause, provenance, descriptor, ...(priorRow ? {replayRow: priorRow} : {})}),
            plans        = [];
        for (const change of [...changes].sort((a, b) => a.workspaceKey.localeCompare(b.workspaceKey))) {
            let participant = byKey.get(change.workspaceKey),
                captured    = captures.get(change.workspaceKey),
                context     = Object.freeze({transactionId, cursorAction, ...metadata, workspaceKey: change.workspaceKey, captured, valuesBefore}),
                inputs      = change.inputs ?? [change.input];
            if (!Array.isArray(inputs) || !inputs.length) throw new TypeError('a participant needs at least one input');
            let after = captured.value;
            for (const input of inputs) {
                after = me.copy(await participant.prepare(me.copy(input), {...captured, value: after}, context))
            }
            plans.push({workspaceKey: change.workspaceKey, participant, captured, after, context})
        }
        let endpoints = me.copy(plans.map(plan => ({workspaceKey: plan.workspaceKey, before: plan.captured.value, after: plan.after}))),
            rowData   = me.copy({...descriptor, transactionId, cause, provenance, participants: endpoints}),
            values    = Object.fromEntries(members.map(([key]) => [key, captures.get(key).value]));
        plans.forEach(plan => values[plan.workspaceKey] = plan.after);
        let snapshot = me.copy({version: (group.snapshot?.version ?? 0) + 1, participants: values}),
            history  = cursorAction === 'preserve' ? group.history : await manager.loadHistory(group);
        if (cursorAction === 'append') history?.assertRow(rowData);
        manager.assertLive(group, 'write');
        if (group.participants.size !== members.length || members.some(([key, entry]) => {
            if (group.participants.get(key) !== entry) return true;
            let now      = me.capture(entry),
                captured = captures.get(key);
            return now.generation !== captured.generation || now.revision !== captured.revision
        })) throw Object.assign(new Error('participant membership, generation or revision changed during preparation'), {code: 'participants-changed'});

        let checkpoint         = history?.captureState(),
            previousSnapshot   = group.snapshot ?? null,
            invoked            = [],
            notificationErrors = [],
            queuedBefore       = new Set(EffectManager.queuedEffects),
            row                = priorRow,
            failed             = false,
            failure;
        EffectManager.pause();
        try {
            for (const plan of plans) {
                invoked.push(plan);
                let result = plan.participant.adopt(plan.after, plan.context);
                if (result === false || result?.then) throw new Error(`participant ${plan.workspaceKey} adoption must be synchronous and accepted`)
            }
            if (cursorAction === 'append') row = history ? history.append(rowData) : null;
            else if (cursorAction === 'undo' || cursorAction === 'redo') history[cursorAction]();
            group.snapshot = snapshot
        } catch (error) {
            failed = true;
            let rollbackErrors = [];
            try { checkpoint && history.restoreState(checkpoint) } catch (rollbackError) { rollbackErrors.push(rollbackError) }
            for (const plan of invoked.reverse()) {
                try {
                    let result = plan.participant.compensate(plan.captured, plan.context);
                    if (result === false || result?.then) throw new Error(`participant ${plan.workspaceKey} compensation must be synchronous and accepted`)
                } catch (rollbackError) { rollbackErrors.push(rollbackError) }
            }
            group.snapshot = previousSnapshot;
            for (const effect of EffectManager.queuedEffects) {
                if (!queuedBefore.has(effect)) EffectManager.queuedEffects.delete(effect)
            }
            failure = rollbackErrors.length ? new AggregateError([error, ...rollbackErrors], String(error?.message ?? error)) : error
        }
        if (!failed) {
            try { manager.publishHistory(group) } catch (error) { notificationErrors.push(error) }
        }
        try { EffectManager.resume() } catch (error) { notificationErrors.push(error) }
        if (failed) throw failure;

        let result = {row, snapshot, transactionId, notificationErrors, participants: endpoints, plans, effects};
        try { manager.fire('commit', {groupId: group.id, row, snapshot, transactionId}) } catch (error) { notificationErrors.push(error) }
        return result
    }

    /**
     * @summary Schedules presentation after queue release; failures never reject the committed write.
     * @param {Neo.manager.Transaction} manager
     * @param {Object} group
     * @param {Object} result
     */
    static complete(manager, group, result) {
        let receipt = (kind, id, observation, error = null) => {
            let value = this.copy({transactionId: result.transactionId, kind, id, observation: observation ?? null, error: error?.message ?? null});
            try { manager.fire('effectReceipt', {groupId: group.id, receipt: value}) } catch (notificationError) { Neo.logError(notificationError) }
        };
        for (const plan of result.plans) {
            if (typeof plan.participant.project === 'function') {
                Promise.resolve().then(() => {
                    if (manager.get(group.id) !== group || group.snapshot !== result.snapshot ||
                        group.participants.get(plan.workspaceKey) !== plan.participant ||
                        plan.participant.capture().generation !== plan.captured.generation) return;
                    return plan.participant.project({...plan.context, snapshot: result.snapshot})
                })
                    .catch(error => receipt('projection', plan.workspaceKey, null, error))
            }
        }
        for (const effect of result.effects) {
            Promise.resolve().then(() => {
                if (manager.get(group.id) !== group) throw new Error('effect Group was retired');
                return effect.run({transactionId: result.transactionId, snapshot: result.snapshot})
            }).then(observation => receipt('native', effect.effectId, observation))
                .catch(error => receipt('native', effect.effectId, null, error))
        }
    }
}

export default Neo.setupClass(Commit);
