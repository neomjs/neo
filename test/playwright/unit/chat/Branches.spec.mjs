import {setup} from '../../setup.mjs';

const appName = 'ChatBranchesUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Branches           from '../../../../src/chat/Branches.mjs';
import BranchSwitcher     from '../../../../src/chat/BranchSwitcher.mjs';
import ChatContainer      from '../../../../src/chat/Container.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import Localization       from '../../../../src/localization/Provider.mjs';
import MessagesStore      from '../../../../src/chat/store/Messages.mjs';
import MessageView        from '../../../../src/chat/MessageView.mjs';
import Session            from '../../../../src/chat/Session.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import de                 from '../../../../src/localization/catalogs/de.mjs';
import es                 from '../../../../src/localization/catalogs/es.mjs';
import fr                 from '../../../../src/localization/catalogs/fr.mjs';

class EarliestLeafBranches extends Branches {
    static config = {
        className: 'ChatBranchesUnitTest.EarliestLeafBranches'
    }

    getLeaf(messageId) {
        let current = messageId,
            seen    = new Set();

        while (current != null && !seen.has(current)) {
            seen.add(current);
            let child = this.store?.items.find(item => item.parentId === current);

            if (!child) {
                break
            }

            current = child.id
        }

        return current
    }
}

EarliestLeafBranches = Neo.setupClass(EarliestLeafBranches);

/**
 * Creates a controllable mock agent whose runs emit batches and settle on demand.
 * @returns {{agent: Object, runs: Object[]}}
 */
function createControllableAgent() {
    const runs = [];

    const agent = {
        run(input, {onEvents, signal}) {
            let resolveRun, rejectRun;

            const promise = new Promise((resolve, reject) => {
                resolveRun = resolve;
                rejectRun  = reject
            });

            const entry = {
                aborted: false,
                emit(events) {
                    onEvents(Array.isArray(events) ? events : [events])
                },
                fail(error) {
                    rejectRun(error)
                },
                finish() {
                    resolveRun()
                },
                input,
                signal
            };

            signal?.addEventListener('abort', () => {
                entry.aborted = true;
                resolveRun()
            }, {once: true});

            runs.push(entry);
            return promise
        }
    };

    return {agent, runs}
}

/**
 * Counts registered listeners across Observable's internal eventMap symbol.
 * @param {Object} instance
 * @returns {Number}
 */
function countListeners(instance) {
    let total = 0;

    if (instance) {
        const eventMapSym = Object.getOwnPropertySymbols(instance).find(sym => sym.description === 'eventMap'),
              eventMap    = eventMapSym ? instance[eventMapSym] : null;

        if (eventMap) {
            for (const bucket of Object.values(eventMap)) {
                if (Array.isArray(bucket)) {
                    total += bucket.length
                }
            }
        }
    }

    return total
}

/**
 * Completes a controllable run with a single assistant text answer.
 * @param {Object} run
 * @param {String} threadId
 * @param {String} messageId
 * @param {String} text
 */
function emitCompleteAnswer(run, threadId, messageId, text) {
    run.emit([
        {runId: run.input.runId, threadId, type: 'RUN_STARTED'},
        {messageId, role: 'assistant', type: 'TEXT_MESSAGE_START'},
        {delta: text, messageId, type: 'TEXT_MESSAGE_CONTENT'},
        {messageId, type: 'TEXT_MESSAGE_END'},
        {runId: run.input.runId, threadId, type: 'RUN_FINISHED'}
    ]);
    run.finish()
}

test.describe('Neo.chat.Branches & Neo.chat.BranchSwitcher', () => {
    let created = [];

    test.afterEach(() => {
        for (const inst of created.reverse()) {
            !inst.isDestroyed && inst.destroy()
        }

        created = []
    });

    test('editing a question twice, answering three times, repeating an answer, restoring last-opened leaves, and overriding getLeaf()', async () => {
        const {agent, runs} = createControllableAgent(),
              session       = Neo.create(Session, {agent}),
              branches      = Neo.create(Branches, {store: session.store}),
              pathEvents    = [];

        created.push(branches, session);
        branches.on('pathChange', data => pathEvents.push(data.leafId));

        // 1. Original question q1 and answer a1
        const r1 = session.send('Question v1');
        emitCompleteAnswer(runs[0], session.threadId, 'a1', 'Answer 1');
        await r1;

        const q1 = session.store.getAt(0),
              a1 = session.store.get('a1');

        expect(branches.path).toEqual([q1, a1]);
        expect(branches.pathStore.items).toEqual([q1, a1]);
        expect(branches.siblings(q1.id)).toEqual({activeIndex: 0, count: 1, currentId: q1.id, items: [q1]});

        // 2. First edit -> q2, answer a2-1, follow-up below a2-1, then repeat answer below q2 -> a2-2
        const q2 = branches.edit(q1.id, 'Question v2');
        expect(q2.parentId).toBeNull();
        expect(q2.role).toBe('user');
        expect(q2.parts[0].text).toBe('Question v2');
        expect(branches.path).toEqual([q2]);
        expect(pathEvents.at(-1)).toBe(q2.id);

        const r2 = session.retry(q2.id);
        emitCompleteAnswer(runs[1], session.threadId, 'a2-1', 'Answer 2 first try');
        await r2;

        const a2v1 = session.store.get('a2-1');
        expect(branches.path).toEqual([q2, a2v1]);

        // Add a deeper follow-up below a2-1 so deep leaf restoration is verified
        const r2Follow = session.send('Follow-up below a2-1', {parentId: a2v1.id});
        emitCompleteAnswer(runs[2], session.threadId, 'a2-1-deep', 'Deep reply under v2 try 1');
        await r2Follow;

        const u2Deep = session.store.getAt(session.store.count - 2),
              a2Deep = session.store.get('a2-1-deep');

        expect(branches.path).toEqual([q2, a2v1, u2Deep, a2Deep]);

        // Repeat answer directly below q2 -> a2-2
        const r2Retry = session.retry(q2.id);
        emitCompleteAnswer(runs[3], session.threadId, 'a2-2', 'Answer 2 second try');
        await r2Retry;

        const a2v2 = session.store.get('a2-2');
        expect(a2v2.parentId).toBe(q2.id);

        // Selecting a2-2 switches below q2; siblings on a2-1/a2-2 list both answers in creation order
        branches.select(a2v2.id);
        expect(branches.path).toEqual([q2, a2v2]);
        expect(branches.siblings(a2v1.id)).toEqual({
            activeIndex: 1,
            count      : 2,
            currentId  : a2v2.id,
            items      : [a2v1, a2v2]
        });

        // 3. Second edit -> q3, answer a3
        const q3 = branches.edit(q1.id, 'Question v3');
        const r3 = session.retry(q3.id);
        emitCompleteAnswer(runs[4], session.threadId, 'a3', 'Answer 3');
        await r3;

        const a3 = session.store.get('a3');
        expect(branches.path).toEqual([q3, a3]);
        expect(branches.siblings(q1.id)).toEqual({
            activeIndex: 2,
            count      : 3,
            currentId  : q3.id,
            items      : [q1, q2, q3]
        });

        // 4. Every path is reachable and returning to q2 restores the exact last leaf open below q2
        branches.select(q2.id);
        expect(branches.path).toEqual([q2, a2v2]);
        expect(branches.pathStore.items).toEqual([q2, a2v2]);

        // Re-selecting the active leaf does not emit a duplicate pathChange
        const countBeforeNoOp = pathEvents.length;
        branches.select(a2v2.id);
        expect(pathEvents.length).toBe(countBeforeNoOp);

        // Switch below q2 back to a2-1 (reopens its deep leaf), visit q1, then return to q2 -> restores deep leaf!
        branches.select(a2v1.id);
        expect(branches.path).toEqual([q2, a2v1, u2Deep, a2Deep]);

        branches.select(q1.id);
        expect(branches.path).toEqual([q1, a1]);
        expect(branches.pathStore.items[0]).toBe(q1);
        expect(branches.pathStore.items[1]).toBe(a1);

        branches.select(q2.id);
        expect(branches.path).toEqual([q2, a2v1, u2Deep, a2Deep]);

        branches.select(q3.id);
        expect(branches.path).toEqual([q3, a3]);

        // 5. Nested edit on a non-root user message preserves its non-null parentId and branches cleanly below a2-1
        branches.select(q2.id);
        expect(branches.path).toEqual([q2, a2v1, u2Deep, a2Deep]);

        const u2DeepEdit = branches.edit(u2Deep.id, 'Follow-up below a2-1 (rephrased)');
        expect(u2DeepEdit.parentId).toBe(a2v1.id);
        expect(branches.path).toEqual([q2, a2v1, u2DeepEdit]);

        const r2DeepEdit = session.retry(u2DeepEdit.id);
        emitCompleteAnswer(runs[5], session.threadId, 'a2-1-deep-v2', 'Deep reply under rephrased follow-up');
        await r2DeepEdit;

        const a2DeepV2 = session.store.get('a2-1-deep-v2');
        expect(branches.path).toEqual([q2, a2v1, u2DeepEdit, a2DeepV2]);
        expect(branches.siblings(u2Deep.id)).toEqual({
            activeIndex: 1,
            count      : 2,
            currentId  : u2DeepEdit.id,
            items      : [u2Deep, u2DeepEdit]
        });

        // Navigating away to q1 and returning to q2 restores the newest open nested leaf (a2DeepV2)
        branches.select(q1.id);
        expect(branches.path).toEqual([q1, a1]);
        branches.select(q2.id);
        expect(branches.path).toEqual([q2, a2v1, u2DeepEdit, a2DeepV2]);
        branches.select(u2Deep.id);
        expect(branches.path).toEqual([q2, a2v1, u2Deep, a2Deep]);

        // 6. Subclass overriding getLeaf() customizes leaf selection without reimplementing select()
        const customBranches = Neo.create(EarliestLeafBranches, {store: session.store});
        created.push(customBranches);

        customBranches.select(q2.id);
        expect(customBranches.path).toEqual([q2, a2v1, u2Deep, a2Deep]);

        // Source store order and record references stay untouched
        expect(session.store.items.map(r => r.id)).toEqual([
            q1.id, a1.id, q2.id, a2v1.id, u2Deep.id, a2Deep.id, a2v2.id, q3.id, a3.id, u2DeepEdit.id, a2DeepV2.id
        ]);
        expect(customBranches.pathStore.get(q2.id)).toBe(q2)
    });

    test('two independent containers over one Session isolate off-path streaming, late parentId, updateKey, follow-up continuation, and off-path failure UX', async () => {
        const {agent, runs} = createControllableAgent(),
              session       = Neo.create(Session, {agent}),
              containerA    = Neo.create(ChatContainer, {appName, session}),
              containerB    = Neo.create(ChatContainer, {appName, session});

        created.push(containerA, containerB, session);
        await containerA.initVnode();
        await containerB.initVnode();

        // Seed initial shared turn [q1, a1]
        const r1 = containerA.getController().send({files: [], text: 'Branch A root'});
        emitCompleteAnswer(runs[0], session.threadId, 'a1', 'Branch A answer');
        await r1;

        const q1 = session.store.getAt(0),
              a1 = session.store.get('a1');

        expect(containerA.branches.path).toEqual([q1, a1]);
        expect(containerB.branches.path).toEqual([q1, a1]);

        // Container B edits q1 -> q2 while Container A continues reading Branch A
        const q2 = containerB.branches.edit(q1.id, 'Branch B root');
        expect(containerA.branches.path).toEqual([q1, a1]);
        expect(containerB.branches.path).toEqual([q2]);

        // Spy on Window A's pathStore events and polite announcer while Branch B streams
        const eventsOnA     = [],
              announcements = [];

        for (const eventName of ['filter', 'load', 'mutate', 'recordChange', 'updateKey']) {
            containerA.branches.pathStore.on(eventName, () => eventsOnA.push(eventName))
        }

        const listA        = containerA.getList(),
              origAnnounce = listA.announceFinishedMessage.bind(listA);

        listA.announceFinishedMessage = record => {
            announcements.push(record?.id);
            return origAnnounce(record)
        };

        // Start streaming on Branch B with synthetic reasoning id -> canonical updateKey adoption
        const r2 = session.retry(q2.id);

        // Window A shows off-path indicator while Branch B runs, hides Stop on A, and blocks colliding sends
        expect(containerA.getErrorState().hidden).toBe(false);
        expect(containerA.getErrorState().cls).toContain('neo-chat-container-off-path');
        expect(containerA.getErrorState().actionHandler).toBe('showActiveBranch');
        expect(containerA.getErrorState().actionText).toBe('View active branch');
        expect(containerA.getStatusIndicator().hidden).toBe(true);
        expect(containerA.getComposer().running).toBe(false);
        expect(containerB.getComposer().running).toBe(true);

        const blockedSend = {files: [], text: 'Do not collide'};
        expect(containerA.getController().send(blockedSend)).toEqual({reason: 'running', success: false});
        expect(blockedSend.abort).toBe(true);

        // Emit reasoning under temporary id (added with parentId: null first, then linked to q2 by Session)
        runs[1].emit([
            {runId: runs[1].input.runId, threadId: session.threadId, type: 'RUN_STARTED'},
            {messageId: 'tmp-b-stream', type: 'REASONING_START'},
            {delta: 'Thinking on B…', messageId: 'tmp-b-stream', type: 'REASONING_MESSAGE_CONTENT'}
        ]);

        expect(containerB.branches.path.map(r => r.id)).toEqual([q2.id, 'tmp-b-stream']);
        expect(containerB.branches.pathStore.get('tmp-b-stream')).toBe(session.store.get('tmp-b-stream'));

        // Rekey temporary streaming message to canonical id via Store#updateKey and stream text to completion
        runs[1].emit([
            {messageId: 'tmp-b-stream', type: 'REASONING_END'},
            {messageId: 'a2-canonical', role: 'assistant', type: 'TEXT_MESSAGE_START'},
            {delta: 'Streamed ', messageId: 'a2-canonical', type: 'TEXT_MESSAGE_CONTENT'},
            {delta: 'Branch B answer.', messageId: 'a2-canonical', type: 'TEXT_MESSAGE_CONTENT'},
            {messageId: 'a2-canonical', type: 'TEXT_MESSAGE_END'},
            {runId: runs[1].input.runId, threadId: session.threadId, type: 'RUN_FINISHED'}
        ]);
        runs[1].finish();
        await r2;

        // Window A received ZERO pathStore events and ZERO polite announcements while Branch B streamed and rekeyed!
        expect(eventsOnA).toEqual([]);
        expect(announcements).toEqual([]);
        expect(containerA.branches.path).toEqual([q1, a1]);
        expect(containerA.branches.pathStore.items).toEqual([q1, a1]);
        expect(containerA.branches.pathStore.allItems.map.has('tmp-b-stream')).toBe(false);
        expect(containerA.branches.pathStore.allItems.map.has('a2-canonical')).toBe(true);
        expect(containerA.getErrorState().hidden).toBe(true);

        // Window B cleanly migrated tmp-b-stream -> a2-canonical without leaking old keys
        expect(containerB.branches.path.map(r => r.id)).toEqual([q2.id, 'a2-canonical']);
        expect(containerB.branches.pathStore.map.has('tmp-b-stream')).toBe(false);
        expect(containerB.branches.pathStore.get('a2-canonical')).toBe(session.store.get('a2-canonical'));
        expect(containerB.getList().getReference('announcer').text).toContain('Streamed Branch B answer.');

        // Now Window A sends a follow-up -> continues Branch A (parentId: a1) and retains Branch B untouched!
        const r3 = containerA.getController().send({files: [], text: 'Continue Branch A'});

        expect(runs[2].input.messages.map(m => m.id)).toEqual([q1.id, a1.id, runs[2].input.messages[2].id]);
        expect(runs[2].input.messages.map(m => m.content)).toEqual(['Branch A root', 'Branch A answer', 'Continue Branch A']);

        emitCompleteAnswer(runs[2], session.threadId, 'a1-follow', 'Branch A continued!');
        await r3;

        const uA2      = session.store.get(runs[2].input.messages[2].id),
              a1Follow = session.store.get('a1-follow');

        expect(uA2.parentId).toBe(a1.id);
        expect(containerA.branches.path).toEqual([q1, a1, uA2, a1Follow]);
        expect(containerB.branches.path.map(r => r.id)).toEqual([q2.id, 'a2-canonical']);
        expect(session.store.get('a2-canonical').parts.some(p => p.text === 'Streamed Branch B answer.')).toBe(true);

        // Off-path failure UX: failing on Branch B shows Try again on B, and View active branch (NOT Try again) on A
        const r4 = containerB.getController().send({files: [], text: 'Trigger failure on B'});
        runs[3].fail(new Error('Upstream timeout on Branch B.'));
        await r4;

        expect(containerB.getErrorState().hidden).toBe(false);
        expect(containerB.getErrorState().actionHandler).toBe('retry');
        expect(containerB.getErrorState().actionText).toBe('Try again');
        expect(containerB.getErrorState().cls).not.toContain('neo-chat-container-off-path');

        expect(containerA.getErrorState().hidden).toBe(false);
        expect(containerA.getErrorState().actionHandler).toBe('showActiveBranch');
        expect(containerA.getErrorState().actionText).toBe('View active branch');
        expect(containerA.getErrorState().description).toBe('A run failed on another branch.');
        expect(containerA.getErrorState().cls).toContain('neo-chat-container-off-path');

        // Clicking View active branch on Window A jumps cleanly to Branch B and exposes Try again there
        expect(containerA.getController().showActiveBranch()).toBe(true);
        expect(containerA.branches.activeLeafId).toBe(session.activeTipId);
        expect(containerA.getErrorState().actionHandler).toBe('retry');
        expect(containerA.getErrorState().actionText).toBe('Try again');

        // Destroying both containers leaves zero listeners on session.store and keeps session.store intact
        const baseStoreListeners = countListeners(Neo.create(MessagesStore));
        containerA.destroy();
        containerB.destroy();
        expect(session.isDestroyed).toBeFalsy();
        expect(session.store.count).toBeGreaterThan(5);
        expect(countListeners(session.store)).toBe(baseStoreListeners)
    });

    test('late parentId recordChange attaches a deferred child onto the active branch in O(1) without touching other branches', () => {
        const store     = Neo.create(MessagesStore),
              branchesA = Neo.create(Branches, {store}),
              branchesB = Neo.create(Branches, {store});

        created.push(branchesA, branchesB, store);

        store.add([
            {id: 'q1', parentId: null, role: 'user', parts: [{id: 't1', text: 'Q1', type: 'text'}], status: 'complete'},
            {id: 'a1', parentId: 'q1', role: 'assistant', parts: [{id: 't2', text: 'A1', type: 'text'}], status: 'complete'}
        ]);

        const q2 = branchesB.edit('q1', 'Q2');

        expect(branchesA.path.map(r => r.id)).toEqual(['q1', 'a1']);
        expect(branchesB.path.map(r => r.id)).toEqual([q2.id]);

        const aEvents = [];
        branchesA.pathStore.on('mutate', () => aEvents.push('mutate'));
        branchesA.pathStore.on('recordChange', () => aEvents.push('recordChange'));

        // Simulate reducer adding message with parentId: null before Session links parentId
        const [deferred] = store.add({
            id      : 'a2-late',
            parentId: null,
            parts   : [{id: 't3', text: 'Late linked', type: 'text'}],
            role    : 'assistant',
            status  : 'streaming'
        });

        expect(branchesB.path.map(r => r.id)).toEqual([q2.id]);

        deferred.set({parentId: q2.id});

        expect(branchesB.path.map(r => r.id)).toEqual([q2.id, 'a2-late']);
        expect(branchesB.pathStore.items.map(r => r.id)).toEqual([q2.id, 'a2-late']);
        expect(branchesB.pathStore.get('a2-late')).toBe(deferred);

        // Subsequent edits stream to B only, zero events on A
        deferred.set({parts: [{id: 't3', text: 'Late linked finished', type: 'text'}], status: 'complete'});
        expect(aEvents).toEqual([]);
        expect(branchesA.pathStore.items.map(r => r.id)).toEqual(['q1', 'a1'])
    });

    test('multi-turn linear Session conversation stays unbranched with zero filter overhead across turns', async () => {
        const {agent, runs} = createControllableAgent(),
              session       = Neo.create(Session, {agent}),
              branches      = Neo.create(Branches, {store: session.store});

        created.push(branches, session);

        for (let turn = 1; turn <= 3; turn++) {
            const runPromise = session.send(`Linear question ${turn}`);

            emitCompleteAnswer(runs[turn - 1], session.threadId, `linear-a-${turn}`, `Linear answer ${turn}`);
            await runPromise;

            expect(branches.pathStore.allItems).toBeNull();
            expect(branches.pathStore.filters).toHaveLength(0);
            expect(branches.pathStore.count).toBe(turn * 2)
        }
    });

    test('unbranched 10,000-message store keeps zero filter overhead vs direct Store and measures the first branch split separately', () => {
        const total     = 10000,
              chunkSize = 1000;

        const buildChunk = start => {
            const out = [];

            for (let i = start; i < start + chunkSize; i++) {
                out.push({
                    id      : `m-${i}`,
                    parentId: i > 0 ? `m-${i - 1}` : null,
                    parts   : [{id: `p-${i}`, text: `Message ${i}`, type: 'text'}],
                    role    : i % 2 === 0 ? 'user' : 'assistant',
                    status  : 'complete'
                })
            }

            return out
        };

        const runWorkload = withBranches => {
            const store    = Neo.create(MessagesStore),
                  branches = withBranches ? Neo.create(Branches, {store}) : null,
                  target   = withBranches ? branches.pathStore : store;

            created.push(store);
            branches && created.push(branches);

            const t0 = performance.now();

            for (let start = 0; start < total; start += chunkSize) {
                store.add(buildChunk(start))
            }

            const addMs = performance.now() - t0;

            // Verify last chunk identity & O(1) lookups
            expect(target.count).toBe(total);
            expect(target.getAt(total - 1)).toBe(store.getAt(total - 1));
            expect(target.get('m-9999')).toBe(store.get('m-9999'));

            if (branches) {
                expect(branches.isBranched).toBe(false);
                expect(branches.pathStore.allItems).toBeNull();
                expect(branches.pathStore.filters).toHaveLength(0)
            }

            const tLookup = performance.now();

            for (let i = 0; i < 500; i++) {
                expect(target.get(`m-${i * 19}`)).toBe(store.get(`m-${i * 19}`))
            }

            const lookupMs = performance.now() - tLookup;

            const tRemove = performance.now();

            for (let i = total - 1; i >= total - 50; i--) {
                store.remove(`m-${i}`)
            }

            const removeMs = performance.now() - tRemove;

            expect(target.count).toBe(total - 50);

            let firstSplitMs = 0;

            if (branches) {
                const tSplit = performance.now();
                const edited = branches.edit('m-5000', 'Branched at midpoint');
                firstSplitMs = performance.now() - tSplit;

                expect(branches.pathStore.count).toBe(5001);
                expect(branches.pathStore.last()).toBe(edited);
                expect(branches.pathStore.get('m-0')).toBe(store.get('m-0'));
                expect(branches.pathStore.get('m-5001')).toBeNull();
                expect(branches.siblings('m-5000').count).toBe(2)
            }

            return {addMs, firstSplitMs, lookupMs, removeMs}
        };

        const directMetrics   = runWorkload(false),
              branchedMetrics = runWorkload(true);

        console.log('[Branches 10k benchmark]', JSON.stringify({branchedMetrics, directMetrics}));

        expect(branchedMetrics.lookupMs).toBeLessThan(Math.max(directMetrics.lookupMs * 5, 25));
        expect(branchedMetrics.addMs).toBeLessThan(Math.max(directMetrics.addMs * 3.5, 400));
        expect(branchedMetrics.firstSplitMs).toBeLessThan(Math.max(directMetrics.addMs * 2.5, 500))
    });

    test('missing parentId hangs on root, reports via console.warn and missingParent event, and re-attaches if parent arrives later', () => {
        const store    = Neo.create(MessagesStore),
              branches = Neo.create(Branches, {store}),
              warnings = [],
              events   = [],
              origWarn = console.warn;

        created.push(branches, store);
        branches.on('missingParent', data => events.push({messageId: data.messageId, parentId: data.parentId}));
        console.warn = (...args) => warnings.push(args.join(' '));

        try {
            store.add([
                {id: 'u1', parentId: null, role: 'user', parts: [{id: 'p1', text: 'Root', type: 'text'}], status: 'complete'},
                {id: 'a1', parentId: 'u1', role: 'assistant', parts: [{id: 'p2', text: 'Reply', type: 'text'}], status: 'complete'},
                {id: 'orphan-1', parentId: 'ghost-parent', role: 'assistant', parts: [{id: 'p3', text: 'Orphan', type: 'text'}], status: 'complete'}
            ]);

            expect(warnings.some(msg => msg.includes('orphan-1') && msg.includes('ghost-parent'))).toBe(true);
            expect(events).toEqual([{messageId: 'orphan-1', parentId: 'ghost-parent'}]);
            expect(branches.missingParents).toEqual([{messageId: 'orphan-1', parentId: 'ghost-parent'}]);

            // Orphan hangs on root as a reachable sibling of u1 without disappearing or crashing
            expect(branches.siblings('u1').items.map(r => r.id)).toEqual(['u1', 'orphan-1']);
            branches.select('orphan-1');
            expect(branches.path.map(r => r.id)).toEqual(['orphan-1']);
            expect(branches.pathStore.items.map(r => r.id)).toEqual(['orphan-1']);

            // When the missing parent later arrives in the store, the orphan re-attaches under it cleanly
            store.add({id: 'ghost-parent', parentId: 'a1', role: 'user', parts: [{id: 'p4', text: 'Late parent', type: 'text'}], status: 'complete'});
            expect(branches.missingParents).toEqual([]);
            branches.select('orphan-1');
            expect(branches.path.map(r => r.id)).toEqual(['u1', 'a1', 'ghost-parent', 'orphan-1']);
            expect(branches.pathStore.items.map(r => r.id)).toEqual(['u1', 'a1', 'ghost-parent', 'orphan-1']);

            // Removing an existing parent re-homes surviving children onto root and reports the missing parent
            store.remove('ghost-parent');
            expect(branches.missingParents).toEqual([{messageId: 'orphan-1', parentId: 'ghost-parent'}]);
            expect(branches.siblings('u1').items.map(r => r.id)).toEqual(['u1', 'orphan-1'])
        } finally {
            console.warn = origWarn
        }
    });

    test('BranchSwitcher supports [mergeFrom] customization, static i18n, hidden single-version state, and reactive MessageView recycling', () => {
        const localeProvider = Neo.create(Localization, {
                  catalogs: {de, es, fr},
                  locale  : 'en'
              }),
              store          = Neo.create(MessagesStore),
              branches       = Neo.create(Branches, {store});

        created.push(localeProvider, branches, store);

        store.add([
            {id: 'u1', parentId: null, role: 'user', parts: [{id: 'p1', text: 'V1', type: 'text'}], status: 'complete'},
            {id: 'a1', parentId: 'u1', role: 'assistant', parts: [{id: 'p2', text: 'A1', type: 'text'}], status: 'complete'}
        ]);

        const switcher = Neo.create(BranchSwitcher, {
            appName,
            branches,
            labelConfig   : {cls: ['custom-label']},
            localeProvider,
            messageId     : 'u1',
            nextConfig    : {cls: ['custom-next'], iconCls: 'fa fa-arrow-right'},
            previousConfig: {ariaLabel: 'Older version', cls: ['custom-prev']}
        });
        created.push(switcher);

        // Unbranched -> hidden
        expect(switcher.hidden).toBe(true);
        expect(switcher.items.map(i => i.reference)).toEqual(['previous', 'label', 'next']);
        expect(switcher.getReference('previous').cls).toContain('custom-prev');
        expect(switcher.getReference('label').cls).toContain('custom-label');
        expect(switcher.getReference('next').cls).toContain('custom-next');
        expect(switcher.getReference('next').iconCls).toBe('fa fa-arrow-right');

        // Add two sibling versions -> visible and interactive
        const u2 = branches.edit('u1', 'V2'),
              u3 = branches.edit('u1', 'V3');

        branches.select(u2.id);
        switcher.messageId = u2.id;

        expect(switcher.hidden).toBe(false);
        expect(switcher.getReference('label').text).toBe('Version 2 of 3');
        expect(switcher.getReference('previous').disabled).toBe(false);
        expect(switcher.getReference('next').disabled).toBe(false);
        // Explicit app override on previousConfig.ariaLabel is preserved; default next label is localized
        expect(switcher.getReference('previous').ariaLabel).toBe('Older version');
        expect(switcher.getReference('next').ariaLabel).toBe('Next version');

        // Live locale switches across de, es, fr
        localeProvider.locale = 'de';
        expect(switcher.getReference('label').text).toBe('Version 2 von 3');
        expect(switcher.getReference('previous').ariaLabel).toBe('Older version');
        expect(switcher.getReference('next').ariaLabel).toBe('Nächste Version');

        localeProvider.locale = 'es';
        expect(switcher.getReference('label').text).toBe('Versión 2 de 3');
        expect(switcher.getReference('next').ariaLabel).toBe('Siguiente versión');

        localeProvider.locale = 'fr';
        expect(switcher.getReference('label').text).toBe('Version 2 sur 3');
        expect(switcher.getReference('next').ariaLabel).toBe('Version suivante');

        localeProvider.locale = 'en';

        // Previous / Next and ArrowLeft / ArrowRight step cleanly and disable at boundaries
        switcher.onPreviousClick({});
        expect(branches.activeLeafId).toBe('a1');
        expect(switcher.getReference('label').text).toBe('Version 1 of 3');
        expect(switcher.getReference('previous').disabled).toBe(true);
        expect(switcher.getReference('next').disabled).toBe(false);

        switcher.onKeyDown({key: 'ArrowRight'});
        expect(branches.activeLeafId).toBe(u2.id);
        expect(switcher.getReference('label').text).toBe('Version 2 of 3');

        switcher.onKeyDown({key: 'ArrowRight'});
        expect(branches.activeLeafId).toBe(u3.id);
        expect(switcher.getReference('label').text).toBe('Version 3 of 3');
        expect(switcher.getReference('next').disabled).toBe(true);

        switcher.onKeyDown({key: 'ArrowLeft'});
        expect(branches.activeLeafId).toBe(u2.id);

        // MessageView footer integration + reactive recycling + footer auto-visibility
        const view = Neo.create(MessageView, {
            appName,
            branches,
            branchSwitcherConfig: {cls: ['custom-view-switcher']},
            record              : u2,
            showCopyAction      : false,
            showRetryAction     : false
        });
        created.push(view);

        const viewSwitcher = view.getReference('branch-switcher'),
              footer       = view.getReference('footer');

        expect(viewSwitcher).toBeInstanceOf(BranchSwitcher);
        expect(viewSwitcher.cls).toContain('custom-view-switcher');
        expect(viewSwitcher.hidden).toBe(false);
        expect(viewSwitcher.getReference('label').text).toBe('Version 2 of 3');
        expect(footer.hidden).toBe(false);

        // Recycling the same MessageView onto an unbranched message hides the switcher AND collapses the empty footer
        view.record = store.get('a1');
        expect(viewSwitcher.hidden).toBe(true);
        expect(footer.hidden).toBe(true);

        // Recycling back onto a branched record re-shows switcher and footer
        view.record = u2;
        expect(viewSwitcher.hidden).toBe(false);
        expect(footer.hidden).toBe(false);

        // Verify all BranchSwitcher.i18n keys exist in de, es, fr
        for (const key of Object.keys(BranchSwitcher.i18n)) {
            expect(de[key], `de missing ${key}`).toBeTruthy();
            expect(es[key], `es missing ${key}`).toBeTruthy();
            expect(fr[key], `fr missing ${key}`).toBeTruthy()
        }
    });

    test('late first parent with no sibling fork reorders parent before child, keeps child leaf active across two views, and sends full history', async () => {
        const origWarn = console.warn;

        console.warn = () => {};

        try {
            for (const order of ['ordered', 'late-parent']) {
                const capturedInputs = [],
                      session        = Neo.create(Session, {
                          agent: {
                              run(input) {
                                  capturedInputs.push(input);
                                  return Promise.resolve()
                              }
                          }
                      }),
                      containerA     = Neo.create(ChatContainer, {appName, session}),
                      containerB     = Neo.create(ChatContainer, {appName, session}),
                      question       = {
                          id      : 'question',
                          parentId: null,
                          parts   : [{id: 'p-q', text: 'First question', type: 'text'}],
                          role    : 'user',
                          status  : 'complete'
                      },
                      answer         = {
                          id      : 'answer',
                          parentId: 'question',
                          parts   : [{id: 'p-a', text: 'First answer', type: 'text'}],
                          role    : 'assistant',
                          status  : 'complete'
                      };

                created.push(containerA, containerB, session);

                if (order === 'ordered') {
                    session.store.add(question);
                    session.store.add(answer);
                    expect(containerA.branches.missingParents).toEqual([]);
                    expect(containerB.branches.missingParents).toEqual([])
                } else {
                    session.store.add(answer);
                    expect(containerA.branches.missingParents).toEqual([{messageId: 'answer', parentId: 'question'}]);
                    expect(containerB.branches.missingParents).toEqual([{messageId: 'answer', parentId: 'question'}]);

                    session.store.add(question);
                    expect(containerA.branches.missingParents).toEqual([]);
                    expect(containerB.branches.missingParents).toEqual([])
                }

                containerA.branches.select('answer');
                containerB.branches.select('answer');

                for (const view of [containerA, containerB]) {
                    expect(view.branches.isBranched).toBe(false);
                    expect(view.branches.pathStore.filters).toHaveLength(0);
                    expect(view.branches.pathStore.allItems).toBeNull();
                    expect(view.branches.activeLeafId).toBe('answer');
                    expect(view.branches.path.map(r => r.id)).toEqual(['question', 'answer']);
                    expect(view.branches.pathStore.items.map(r => r.id)).toEqual(['question', 'answer'])
                }

                await containerA.controller.send({text: 'What next?'});

                expect(capturedInputs).toHaveLength(1);
                expect(capturedInputs[0].messages.map(m => m.content)).toEqual([
                    'First question',
                    'First answer',
                    'What next?'
                ]);

                for (const view of [containerA, containerB]) {
                    expect(view.branches.path.map(r => r.parts[0].text)).toEqual([
                        'First question',
                        'First answer',
                        'What next?'
                    ]);
                    expect(view.branches.pathStore.items.map(r => r.parts[0].text)).toEqual([
                        'First question',
                        'First answer',
                        'What next?'
                    ])
                }
            }

            // Batched out-of-order initial add and late attachment to an out-of-order store stay ordered too
            const batchStore    = Neo.create(MessagesStore),
                  batchBranches = Neo.create(Branches, {store: batchStore});

            created.push(batchBranches, batchStore);
            batchStore.add([
                {id: 'answer', parentId: 'question', role: 'assistant', parts: [{id: 'pa', text: 'A', type: 'text'}], status: 'complete'},
                {id: 'question', parentId: null, role: 'user', parts: [{id: 'pq', text: 'Q', type: 'text'}], status: 'complete'}
            ]);

            expect(batchBranches.missingParents).toEqual([]);
            expect(batchBranches.activeLeafId).toBe('answer');
            expect(batchBranches.path.map(r => r.id)).toEqual(['question', 'answer']);
            expect(batchBranches.pathStore.items.map(r => r.id)).toEqual(['question', 'answer']);

            const lateBranches = Neo.create(Branches, {store: batchStore});
            created.push(lateBranches);

            expect(lateBranches.activeLeafId).toBe('answer');
            expect(lateBranches.path.map(r => r.id)).toEqual(['question', 'answer']);
            expect(lateBranches.pathStore.items.map(r => r.id)).toEqual(['question', 'answer'])
        } finally {
            console.warn = origWarn
        }
    })
});
