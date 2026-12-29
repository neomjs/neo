import {setup} from '../../setup.mjs';

const appName = 'ChatSessionTest';

setup({
    appConfig: {
        name: appName
    }
});

import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import AgentBase       from '../../../../src/chat/agent/Base.mjs';
import MessagesStore   from '../../../../src/chat/store/Messages.mjs';
import Session         from '../../../../src/chat/Session.mjs';

const __filename = fileURLToPath(import.meta.url),
      __dirname  = path.dirname(__filename);

class MockAgent extends AgentBase {
    static config = {
        className: 'Test.chat.MockAgent',
        handler  : null
    }

    inputs = []

    async run(input, options) {
        this.inputs.push(input);

        if (this.handler) {
            return this.handler(input, options)
        }
    }
}

MockAgent = Neo.setupClass(MockAgent);

function createDeferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject  = rej;
    });
    return {promise, reject, resolve};
}

/**
 * @summary Unit tests for Neo.chat.Session covering conversation orchestration, interrupts, tool calls, and blueprint hygiene.
 */
test.describe('Neo.chat.Session', () => {
    let sessions = [];

    const track = session => {
        sessions.push(session);
        return session;
    };

    test.afterEach(() => {
        for (const session of sessions) {
            if (!session.isDestroyed) session.destroy();
        }
        sessions = [];
    });

    test('AC-1: send, stream, stop mid-run keeping partial answer, reject concurrent calls, and send again', async () => {
        let runIndex = 0,
            aborted  = false;

        const firstGate = createDeferred(),
              statuses  = [],
              agent     = Neo.create(MockAgent, {
                  handler: async (input, {onEvents, signal}) => {
                      runIndex++;

                      if (runIndex === 1) {
                          signal.addEventListener('abort', () => {aborted = true});

                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Partial ', messageId: 'a-1', type: 'TEXT_MESSAGE_CONTENT'},
                              {delta: 'answer', messageId: 'a-1', type: 'TEXT_MESSAGE_CONTENT'},
                              {parentMessageId: 'a-1', toolCallId: 'tc-open', toolCallName: 'search', type: 'TOOL_CALL_START'},
                              {delta: '{"q":"neo', toolCallId: 'tc-open', type: 'TOOL_CALL_ARGS'}
                          ]);

                          await firstGate.promise;
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Second complete answer', messageId: 'a-2', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-2', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session    = track(Neo.create(Session, {agent})),
              cleanupObs = session.observeConfig(session, 'status', value => statuses.push(value));

        try {
            expect(session.status).toBe('idle');
            expect(session.threadId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

            // External writes to status are ignored
            session.status = 'running';
            expect(session.status).toBe('idle');

            const firstRun = session.send('First question', {
                files: [{mimeType: 'text/plain', name: 'notes.txt', size: 12, url: 'https://example.test/notes.txt'}]
            });

            expect(session.status).toBe('running');

            // Concurrent send / retry refused while running
            expect(await session.send('Blocked')).toEqual({reason: 'running', success: false});
            expect(await session.retry(session.store.getAt(0).id)).toEqual({reason: 'running', success: false});

            const stoppedBefore = session.store.get('a-1');
            expect(stoppedBefore.status).toBe('streaming');
            expect(stoppedBefore.parts[0].text).toBe('Partial answer');

            session.stop();

            expect(aborted).toBe(true);
            expect(session.status).toBe('idle');
            expect(await firstRun).toEqual({success: true});

            const stoppedAfter = session.store.get('a-1');
            expect(stoppedAfter.status).toBe('stopped');
            expect(stoppedAfter.parts[0].text).toBe('Partial answer');
            expect(stoppedAfter.parts[1].status).toBe('stopped');

            // Verify user message carried file attachment and built multimodal input
            const userMsg1 = session.store.getAt(0);
            expect(userMsg1.role).toBe('user');
            expect(userMsg1.parts.map(p => p.type)).toEqual(['text', 'file']);
            expect(agent.inputs[0].messages[0].content).toEqual([
                {text: 'First question', type: 'text'},
                {filename: 'notes.txt', mimeType: 'text/plain', name: 'notes.txt', size: 12, type: 'binary', url: 'https://example.test/notes.txt'}
            ]);

            // Sending again after stop succeeds cleanly
            const secondRes = await session.send('Second question');
            expect(secondRes).toEqual({success: true});
            expect(session.status).toBe('idle');

            const answer2 = session.store.get('a-2');
            expect(answer2.status).toBe('complete');
            expect(answer2.parts[0].text).toBe('Second complete answer');
            expect(statuses).toEqual(['running', 'idle', 'running', 'idle']);
        } finally {
            cleanupObs();
            firstGate.resolve();
            agent.destroy();
        }
    });

    test('AC-2: late onEvents and late rejections from a stopped run mutate nothing', async () => {
        let leakedOnEvents = null,
            runNumber      = 0;

        const firstGate   = createDeferred(),
              stateEvents = [],
              agent       = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runNumber++;

                      if (runNumber === 1) {
                          leakedOnEvents = onEvents;
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Kept', messageId: 'a-1', type: 'TEXT_MESSAGE_CONTENT'}
                          ]);
                          await firstGate.promise;
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Fresh', messageId: 'a-2', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-2', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session     = track(Neo.create(Session, {agent}));

        session.on('stateChange', data => stateEvents.push(data.event));

        try {
            const firstRun = session.send('Turn 1');
            session.stop();
            await firstRun;

            // Late deliveries from stopped run 1 must be dropped completely
            leakedOnEvents([
                {delta: ' STALE', messageId: 'a-1', type: 'TEXT_MESSAGE_CONTENT'},
                {snapshot: {stale: true}, type: 'STATE_SNAPSHOT'},
                {runId: 'stale', type: 'RUN_FINISHED'}
            ]);

            expect(session.store.get('a-1').parts[0].text).toBe('Kept');
            expect(session.store.get('a-1').status).toBe('stopped');
            expect(session.status).toBe('idle');
            expect(stateEvents).toHaveLength(0);

            // Late rejection from stopped run 1 must not poison status or run 2
            firstGate.reject(new Error('Late abort error'));
            await Promise.resolve();
            await Promise.resolve();

            expect(session.status).toBe('idle');

            expect(await session.send('Turn 2')).toEqual({success: true});
            leakedOnEvents([{delta: ' STILL STALE', messageId: 'a-2', type: 'TEXT_MESSAGE_CONTENT'}]);

            expect(session.store.get('a-2').parts[0].text).toBe('Fresh');
            expect(session.status).toBe('idle');
        } finally {
            agent.destroy();
        }
    });

    test('AC-3: agent throw and RUN_ERROR record error text, set failed status, and allow retry', async () => {
        let attempt = 0;

        const agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      attempt++;

                      if (attempt === 1) {
                          throw new Error('Upstream 503');
                      }

                      if (attempt === 2) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-err', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Halfway...', messageId: 'a-err', type: 'TEXT_MESSAGE_CONTENT'},
                              {code: 'RATE_LIMIT', message: 'Too many requests', type: 'RUN_ERROR'}
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-ok', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Recovered!', messageId: 'a-ok', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-ok', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        try {
            // Attempt 1: agent throws directly
            expect(await session.send('Hello')).toEqual({success: true});
            expect(session.status).toBe('failed');

            const userMsg   = session.store.getAt(0),
                  failedMsg = session.store.getAt(1);

            expect(failedMsg.role).toBe('assistant');
            expect(failedMsg.status).toBe('failed');
            expect(failedMsg.parentId).toBe(userMsg.id);
            expect(failedMsg.metadata.error.message).toBe('Upstream 503');
            expect(failedMsg.parts.some(p => p.type === 'text' && p.text.includes('Upstream 503'))).toBe(true);

            // Attempt 2: retry failed assistant message -> hits RUN_ERROR after partial text
            expect(await session.retry(failedMsg.id)).toEqual({success: true});
            expect(session.status).toBe('failed');

            const runErrMsg = session.store.get('a-err');
            expect(runErrMsg.status).toBe('failed');
            expect(runErrMsg.parentId).toBe(userMsg.id);
            expect(runErrMsg.parts[0].text).toBe('Halfway...');
            expect(runErrMsg.metadata.error).toEqual({code: 'RATE_LIMIT', message: 'Too many requests'});

            // Attempt 3: retry user message -> recovers cleanly to idle
            expect(await session.retry(userMsg.id)).toEqual({success: true});
            expect(session.status).toBe('idle');

            const okMsg = session.store.get('a-ok');
            expect(okMsg.status).toBe('complete');
            expect(okMsg.parentId).toBe(userMsg.id);
            expect(okMsg.parts[0].text).toBe('Recovered!');
        } finally {
            agent.destroy();
        }
    });

    test('AC-4: retry keeps earlier tries as siblings, excludes them from agent input, and preserves them across MESSAGES_SNAPSHOT', async () => {
        let callCount = 0;

        const agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      callCount++;

                      if (callCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-try1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'First draft', messageId: 'a-try1', type: 'TEXT_MESSAGE_CONTENT'},
                              {messageId: 'a-try1', type: 'TEXT_MESSAGE_END'},
                              {runId: input.runId, type: 'RUN_FINISHED'}
                          ]);
                          return;
                      }

                      if (callCount === 2) {
                          const userId = input.messages[0].id;
                          // Agent emits MESSAGES_SNAPSHOT containing ONLY the active branch [u1, a-try2]
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {
                                  messages: [
                                      {content: 'Explain Neo', id: userId, role: 'user'},
                                      {content: 'Second draft', id: 'a-try2', role: 'assistant'}
                                  ],
                                  type: 'MESSAGES_SNAPSHOT'
                              },
                              {runId: input.runId, type: 'RUN_FINISHED'}
                          ]);
                          return;
                      }

                      const user1Id = input.messages[0].id,
                            user2Id = input.messages[2].id;

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {
                              messages: [
                                  {content: 'Explain Neo', id: user1Id, role: 'user'},
                                  {content: 'Second draft', id: 'a-try2', role: 'assistant'},
                                  {content: 'Go deeper', id: user2Id, role: 'user'},
                                  {content: 'Deep dive', id: 'a-turn2', role: 'assistant'}
                              ],
                              type: 'MESSAGES_SNAPSHOT'
                          },
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        try {
            await session.send('Explain Neo');

            const u1   = session.store.getAt(0),
                  try1 = session.store.get('a-try1');

            expect(try1.parentId).toBe(u1.id);

            // Unknown message retry refused
            expect(await session.retry('does-not-exist')).toEqual({reason: 'unknown', success: false});

            // Retry a-try1
            expect(await session.retry('a-try1')).toEqual({success: true});

            // Retry run input excluded a-try1
            expect(agent.inputs[1].messages.map(m => m.id)).toEqual([u1.id]);

            // Both tries stay in store with the SAME parentId even after MESSAGES_SNAPSHOT!
            const try1After = session.store.get('a-try1'),
                  try2      = session.store.get('a-try2');

            expect(try1After).toBe(try1);
            expect(try1After.parentId).toBe(u1.id);
            expect(try2.parentId).toBe(u1.id);
            expect(try2.parts[0].text).toBe('Second draft');

            // Follow-up turn uses active chain [u1, a-try2, u2] and STILL preserves a-try1 across snapshot
            await session.send('Go deeper');

            expect(agent.inputs[2].messages.map(m => m.id)).toEqual([u1.id, 'a-try2', session.store.get('a-turn2').parentId]);
            expect(session.store.get('a-try1')).toBe(try1);
            expect(session.store.get('a-turn2').parts[0].text).toBe('Deep dive');
        } finally {
            agent.destroy();
        }
    });

    test('AC-5: multiple interrupts in one run stay waiting until the last resolves, then resume with all resolutions', async () => {
        let runCount = 0;

        const toolEvents = [],
              agent      = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runCount++;

                      if (runCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-int', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Need two approvals.', messageId: 'a-int', type: 'TEXT_MESSAGE_CONTENT'},
                              {messageId: 'a-int', type: 'TEXT_MESSAGE_END'},
                              {parentMessageId: 'a-int', toolCallId: 'tc-deploy', toolCallName: 'deploy', type: 'TOOL_CALL_START'},
                              {delta: '{"env":"prod"}', toolCallId: 'tc-deploy', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'tc-deploy', type: 'TOOL_CALL_END'},
                              {
                                  outcome: {
                                      interrupts: [
                                          {id: 'int-1', message: 'Approve deploy?', reason: 'approval', toolCallId: 'tc-deploy'},
                                          {id: 'int-2', message: 'Confirm rollback plan?', reason: 'confirm'}
                                      ],
                                      type: 'interrupt'
                                  },
                                  runId: input.runId,
                                  type : 'RUN_FINISHED'
                              }
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {content: '{"deployed":true}', toolCallId: 'tc-deploy', type: 'TOOL_CALL_RESULT'},
                          {messageId: 'a-done', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Deployed!', messageId: 'a-done', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-done', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session    = track(Neo.create(Session, {agent}));

        session.on('toolCall', event => toolEvents.push(event));

        try {
            await session.send('Deploy now');

            expect(session.status).toBe('waiting');
            // Interrupt-gated toolCall must NOT fire an app toolCall event
            expect(toolEvents).toHaveLength(0);

            // send / retry refused while interrupted
            expect(await session.send('Another')).toEqual({reason: 'interrupted', success: false});
            expect(await session.retry(session.store.getAt(0).id)).toEqual({reason: 'interrupted', success: false});
            expect(await session.resolveInterrupt('missing', {status: 'resolved'})).toEqual({reason: 'unknown', success: false});
            expect(await session.resolveInterrupt('int-1', {status: 'bogus'})).toEqual({reason: 'unknown', success: false});
            // Gated tool call cannot be answered directly while interrupt is open
            expect(await session.answerToolCall('tc-deploy', 'skip')).toEqual({reason: 'interrupted', success: false});

            const msgBefore      = session.store.get('a-int'),
                  textPartBefore = msgBefore.parts[0],
                  int2Before     = msgBefore.parts[3];

            // Resolve first interrupt: stays waiting, preserves === identity on untouched sibling parts
            expect(await session.resolveInterrupt('int-1', {payload: {approver: 'alice'}, status: 'resolved'}))
                .toEqual({success: true});

            expect(session.status).toBe('waiting');
            expect(runCount).toBe(1);
            expect(msgBefore.parts[0]).toBe(textPartBefore);
            expect(msgBefore.parts[3]).toBe(int2Before);
            expect(msgBefore.parts[2].resolution).toMatchObject({payload: {approver: 'alice'}, status: 'resolved'});
            expect(typeof msgBefore.parts[2].resolution.resolvedAt).toBe('string');

            // Double-resolving int-1 refused with 'answered'
            expect(await session.resolveInterrupt('int-1', {payload: {}, status: 'resolved'}))
                .toEqual({reason: 'answered', success: false});

            // Resolve second (last) interrupt -> resumes run carrying BOTH resolutions
            expect(await session.resolveInterrupt('int-2', {payload: {plan: 'v2'}, status: 'resolved'}))
                .toEqual({success: true});

            expect(runCount).toBe(2);
            expect(session.status).toBe('idle');
            expect(agent.inputs[1].resume.resolutions).toHaveLength(2);
            expect(agent.inputs[1].resume.resolutions[0]).toMatchObject({
                interruptId: 'int-1',
                payload    : {approver: 'alice'},
                status     : 'resolved'
            });
            expect(agent.inputs[1].resume.resolutions[1]).toMatchObject({
                interruptId: 'int-2',
                payload    : {plan: 'v2'},
                status     : 'resolved'
            });
            expect(session.store.get('a-done').parts[0].text).toBe('Deployed!');
        } finally {
            agent.destroy();
        }
    });

    test('AC-6: expired interrupt refuses non-cancelled resolutions with expired and allows cancelled', async () => {
        let runCount = 0;

        const agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runCount++;

                      if (runCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-exp', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Confirm quickly', messageId: 'a-exp', type: 'TEXT_MESSAGE_CONTENT'},
                              {messageId: 'a-exp', type: 'TEXT_MESSAGE_END'},
                              {
                                  outcome: {
                                      interrupts: [{
                                          expiresAt: '2020-01-01T00:00:00.000Z',
                                          id       : 'int-expired',
                                          message  : 'Timed confirmation',
                                          reason   : 'confirm'
                                      }],
                                      type: 'interrupt'
                                  },
                                  runId: input.runId,
                                  type : 'RUN_FINISHED'
                              }
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-cancelled', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Cancelled safely', messageId: 'a-cancelled', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-cancelled', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        try {
            await session.send('Run timed task');
            expect(session.status).toBe('waiting');

            // Resolving an expired interrupt is refused with 'expired'
            expect(await session.resolveInterrupt('int-expired', {payload: {ok: true}, status: 'resolved'}))
                .toEqual({reason: 'expired', success: false});
            expect(session.status).toBe('waiting');
            expect(runCount).toBe(1);
            expect(session.store.get('a-exp').parts[1].resolution).toBeNull();

            // Cancelling an expired interrupt succeeds and resumes with single-interrupt resume shape
            expect(await session.resolveInterrupt('int-expired', {payload: {reason: 'timeout'}, status: 'cancelled'}))
                .toEqual({success: true});
            expect(runCount).toBe(2);
            expect(session.status).toBe('idle');
            expect(agent.inputs[1].resume).toMatchObject({
                interruptId: 'int-expired',
                payload    : {reason: 'timeout'},
                status     : 'cancelled'
            });
            expect(session.store.get('a-cancelled').parts[0].text).toBe('Cancelled safely');
        } finally {
            agent.destroy();
        }
    });

    test('AC-7: destroy() cleans up owned resources, preserves external ones, and toConfig() enforces ADR 0050 hygiene', async () => {
        // 1. Owned agent (via config) + session-created default store
        const gate         = createDeferred(),
              ownedSession = Neo.create(Session, {
                  agent: {
                      handler: async (input, {onEvents}) => {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-own', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Private secret', messageId: 'a-own', type: 'TEXT_MESSAGE_CONTENT'}
                          ]);
                          await gate.promise;
                      },
                      module: MockAgent
                  }
              }),
              ownedAgent  = ownedSession.agent,
              ownedStore  = ownedSession.store;

        const pendingRun = ownedSession.send('Private message');
        expect(ownedSession.status).toBe('running');

        // Blueprint must NOT leak private default store, auto threadId, or runtime status
        const defaultBlueprint = ownedSession.toConfig();
        expect(defaultBlueprint.className).toBe('Neo.chat.Session');
        expect(defaultBlueprint.status).toBeUndefined();
        expect(defaultBlueprint.store).toBeUndefined();
        expect(defaultBlueprint.threadId).toBeUndefined();

        ownedSession.destroy();
        await pendingRun;
        gate.resolve();

        expect(ownedSession.isDestroyed).toBe(true);
        expect(ownedStore.isDestroyed).toBe(true);
        expect(ownedAgent.isDestroyed).toBe(true);

        // 2. External agent + external store + explicit threadId
        const externalAgent   = Neo.create(MockAgent),
              externalStore   = Neo.create(MessagesStore),
              externalSession = Neo.create(Session, {
                  agent   : externalAgent,
                  store   : externalStore,
                  threadId: 'explicit-thread-42'
              });

        const authoredBlueprint = externalSession.toConfig();
        expect(authoredBlueprint.className).toBe('Neo.chat.Session');
        expect(authoredBlueprint.threadId).toBe('explicit-thread-42');
        expect(authoredBlueprint.store).toBeDefined();
        expect(authoredBlueprint.status).toBeUndefined();

        // Swapping agent while running stops active run and preserves external old agent
        let   abortedOld = false;
        const swapGate   = createDeferred();
        externalAgent.handler = async (input, {signal}) => {
            signal.addEventListener('abort', () => {abortedOld = true});
            await swapGate.promise;
        };

        const runBeforeSwap = externalSession.send('Before swap');
        expect(externalSession.status).toBe('running');

        const replacementAgent = Neo.create(MockAgent);
        externalSession.agent  = replacementAgent;
        await runBeforeSwap;
        swapGate.resolve();

        expect(abortedOld).toBe(true);
        expect(externalSession.status).toBe('idle');
        expect(Boolean(externalAgent.isDestroyed)).toBe(false);

        externalSession.destroy();

        expect(externalSession.isDestroyed).toBe(true);
        expect(Boolean(externalStore.isDestroyed)).toBe(false);
        expect(Boolean(replacementAgent.isDestroyed)).toBe(false);

        externalStore.destroy();
        externalAgent.destroy();
        replacementAgent.destroy();

        // 3. Replacing an owned agent destroys the old owned agent and owns the new one; replacing store re-binds reducer
        const swapOwnedSession = Neo.create(Session, {agent: {module: MockAgent}}),
              firstOwnedAgent  = swapOwnedSession.agent,
              firstOwnedStore  = swapOwnedSession.store,
              reboundStates    = [];

        swapOwnedSession.on('stateChange', ({event}) => reboundStates.push(event));
        swapOwnedSession.agent = {
            handler: async (input, {onEvents}) => {
                onEvents([
                    {runId: input.runId, type: 'RUN_STARTED'},
                    {snapshot: {rebound: true}, type: 'STATE_SNAPSHOT'},
                    {runId: input.runId, type: 'RUN_FINISHED'}
                ]);
            },
            module: MockAgent
        };

        const secondOwnedAgent = swapOwnedSession.agent,
              customStore      = Neo.create(MessagesStore);

        expect(firstOwnedAgent.isDestroyed).toBe(true);
        swapOwnedSession.store = customStore;
        expect(firstOwnedStore.isDestroyed).toBe(true);

        await swapOwnedSession.send('After store swap');
        expect(reboundStates).toEqual([{snapshot: {rebound: true}, type: 'STATE_SNAPSHOT'}]);

        swapOwnedSession.destroy();
        expect(secondOwnedAgent.isDestroyed).toBe(true);
        expect(Boolean(customStore.isDestroyed)).toBe(false);
        customStore.destroy();

        // 4. Plain duck-typed stand-in agent {run()} works directly and is NOT destroyed by session.destroy()
        let   standInDestroyed = false;
        const standInAgent     = {
                  destroy() {standInDestroyed = true},
                  async run(input, {onEvents}) {
                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-duck', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Duck reply', messageId: 'a-duck', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-duck', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ])
                  }
              },
              duckSession    = Neo.create(Session, {agent: standInAgent});

        expect(typeof duckSession.agent?.run).toBe('function');
        await duckSession.send('Hello duck');
        expect(duckSession.store.get('a-duck').parts[0].text).toBe('Duck reply');
        duckSession.agent = null;
        duckSession.agent = standInAgent;
        expect(duckSession.agent).toBe(standInAgent);
        duckSession.destroy();
        expect(standInDestroyed).toBe(false);
    });

    test('AC-8: waiting app tool calls fire toolCall events and resume with AG-UI ToolMessages once all are answered', async () => {
        let runCount = 0;

        const toolEvents = [],
              agent      = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runCount++;

                      if (runCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-tools', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Checking weather and time.', messageId: 'a-tools', type: 'TEXT_MESSAGE_CONTENT'},
                              {messageId: 'a-tools', type: 'TEXT_MESSAGE_END'},
                              {parentMessageId: 'a-tools', toolCallId: 'tc-1', toolCallName: 'get_weather', type: 'TOOL_CALL_START'},
                              {delta: '{"city":"Berlin"}', toolCallId: 'tc-1', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'tc-1', type: 'TOOL_CALL_END'},
                              {parentMessageId: 'a-tools', toolCallId: 'tc-2', toolCallName: 'get_time', type: 'TOOL_CALL_START'},
                              {delta: '{"tz":"UTC"}', toolCallId: 'tc-2', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'tc-2', type: 'TOOL_CALL_END'},
                              {runId: input.runId, type: 'RUN_FINISHED'}
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-final', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'It is 20C and noon.', messageId: 'a-final', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-final', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session    = track(Neo.create(Session, {agent}));

        session.on('toolCall', event => toolEvents.push(event));

        try {
            await session.send('Weather and time?');

            expect(session.status).toBe('waiting');
            expect(toolEvents).toMatchObject([
                {args: '{"city":"Berlin"}', name: 'get_weather', parsedArgs: {city: 'Berlin'}, toolCallId: 'tc-1'},
                {args: '{"tz":"UTC"}', name: 'get_time', parsedArgs: {tz: 'UTC'}, toolCallId: 'tc-2'}
            ]);

            expect(await session.answerToolCall('missing-tc', {})).toEqual({reason: 'unknown', success: false});

            const msgBefore      = session.store.get('a-tools'),
                  textPartBefore = msgBefore.parts[0],
                  tc2Before      = msgBefore.parts[2];

            // Answer first tool call -> stays waiting, preserves === on untouched parts
            expect(await session.answerToolCall('tc-1', {tempC: 20})).toEqual({success: true});
            expect(session.status).toBe('waiting');
            expect(runCount).toBe(1);
            expect(msgBefore.parts[0]).toBe(textPartBefore);
            expect(msgBefore.parts[2]).toBe(tc2Before);
            expect(msgBefore.parts[1]).toMatchObject({result: {tempC: 20}, status: 'done'});

            // Re-answering tc-1 refused with 'answered'
            expect(await session.answerToolCall('tc-1', {tempC: 99})).toEqual({reason: 'answered', success: false});

            // Answer second (last) tool call -> starts follow-up run with ToolMessages
            expect(await session.answerToolCall('tc-2', '12:00Z')).toEqual({success: true});
            expect(runCount).toBe(2);
            expect(session.status).toBe('idle');

            const toolMessages = agent.inputs[1].messages.filter(m => m.role === 'tool');
            expect(toolMessages).toEqual([
                {content: '{"tempC":20}', id: 'tc-1-result', role: 'tool', toolCallId: 'tc-1'},
                {content: '12:00Z', id: 'tc-2-result', role: 'tool', toolCallId: 'tc-2'}
            ]);
            expect(session.store.get('a-final').parts[0].text).toBe('It is 20C and noon.');
        } finally {
            agent.destroy();
        }
    });

    test('AC-8b: synchronous answerToolCall inside a toolCall listener resumes without re-entrancy deadlock', async () => {
        let runCount = 0;

        const agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runCount++;

                      if (runCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {toolCallId: 'tc-sync', toolCallName: 'ping', type: 'TOOL_CALL_START'},
                              {delta: '{}', toolCallId: 'tc-sync', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'tc-sync', type: 'TOOL_CALL_END'},
                              {runId: input.runId, type: 'RUN_FINISHED'}
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-pong', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Pong received', messageId: 'a-pong', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-pong', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        let answerPromise;
        session.on('toolCall', ({toolCallId}) => {
            answerPromise = session.answerToolCall(toolCallId, 'pong');
        });

        try {
            await session.send('Ping');
            expect(await answerPromise).toEqual({success: true});
            expect(runCount).toBe(2);
            expect(session.status).toBe('idle');
            expect(session.store.get('a-pong').parts[0].text).toBe('Pong received');
        } finally {
            agent.destroy();
        }
    });

    test('AC-9: Session has zero VDOM/component/windowId coupling and forwards reducer stateChange events', async () => {
        const sourcePath = path.resolve(__dirname, '../../../../src/chat/Session.mjs'),
              source     = fs.readFileSync(sourcePath, 'utf8');

        expect(source).not.toMatch(/\bvdom\b/i);
        expect(source).not.toMatch(/\bwindowId\b/);
        expect(source).not.toMatch(/component\//);

        const stateEvents = [],
              agent       = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {snapshot: {step: 1}, type: 'STATE_SNAPSHOT'},
                          {delta: [{op: 'replace', path: '/step', value: 2}], type: 'STATE_DELTA'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session     = track(Neo.create(Session, {agent}));

        session.on('stateChange', ({event}) => stateEvents.push(event));

        try {
            await session.send('State check');
            expect(stateEvents).toEqual([
                {snapshot: {step: 1}, type: 'STATE_SNAPSHOT'},
                {delta: [{op: 'replace', path: '/step', value: 2}], type: 'STATE_DELTA'}
            ]);
        } finally {
            agent.destroy();
        }
    });

    test('edge cases: null agent, running guards on resolve/answer, file-only send, orphan retry, and buildRunInput override', async () => {
        // 1. Null agent fails cleanly without unhandled rejection; stop() when idle is a no-op
        const noAgentSession = track(Neo.create(Session));
        noAgentSession.stop();
        expect(noAgentSession.status).toBe('idle');

        expect(await noAgentSession.send('Hello nobody')).toEqual({success: true});
        expect(noAgentSession.status).toBe('failed');
        expect(noAgentSession.store.getAt(1).status).toBe('failed');
        expect(noAgentSession.store.getAt(1).metadata.error.message).toMatch(/agent/i);

        // 2. Orphan assistant message cannot be retried
        noAgentSession.store.add({id: 'orphan-asst', parentId: null, parts: [{id: 'o-t', text: 'orphan', type: 'text'}], role: 'assistant', status: 'complete'});
        expect(await noAgentSession.retry('orphan-asst')).toEqual({reason: 'unknown', success: false});

        // 3. Running guards for resolveInterrupt / answerToolCall + file-only send + subclass buildRunInput seam
        class CustomSession extends Session {
            static config = {className: 'Test.chat.CustomSession'}

            buildRunInput(options) {
                return {...super.buildRunInput(options), context: [{description: 'env', value: 'test'}]}
            }
        }
        CustomSession = Neo.setupClass(CustomSession);

        const gate  = createDeferred(),
              agent = Neo.create(MockAgent, {
                  handler: async () => {await gate.promise}
              }),
              custom = track(Neo.create(CustomSession, {agent}));

        try {
            const p = custom.send('', {
                files: [{mimeType: 'image/png', name: 'shot.png', size: 128, url: 'https://example.test/shot.png'}]
            });

            expect(await custom.resolveInterrupt('int-x', {status: 'resolved'})).toEqual({reason: 'running', success: false});
            expect(await custom.answerToolCall('tc-x', 'ok')).toEqual({reason: 'running', success: false});
            expect(custom.store.getAt(0).parts).toHaveLength(1);
            expect(custom.store.getAt(0).parts[0].type).toBe('file');
            expect(agent.inputs[0].context).toEqual([{description: 'env', value: 'test'}]);

            custom.stop();
            await p;
            gate.resolve();
        } finally {
            agent.destroy();
        }
    });
});
