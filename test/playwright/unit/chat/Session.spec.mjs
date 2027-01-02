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
 * @summary Zero-dependency AG-UI 1.0 RunAgentInput wire-contract validator.
 * @param {Object}  input                    AG-UI RunAgentInput payload produced by Session
 * @param {Object}  [options={}]             Validation options
 * @param {Boolean} [options.allowState=false] Permit an explicit `state` key (e.g. subclass override)
 * @returns {void}
 */
function assertValidAgUiRunInput(input, {allowState=false}={}) {
    const allowedInputKeys  = new Set(['context', 'forwardedProps', 'messages', 'resume', 'runId', 'state', 'threadId', 'tools']),
          allowedResumeKeys = new Set(['interruptId', 'metadata', 'payload', 'status']),
          mediaTypes        = new Set(['audio', 'document', 'image', 'video']),
          openToolCallIds   = new Set();

    expect(typeof input).toBe('object');
    expect(input).not.toBeNull();

    for (const key of Object.keys(input)) {
        expect(allowedInputKeys.has(key)).toBe(true);
    }

    if (!allowState) {
        expect('state' in input).toBe(false);
    }

    expect(typeof input.threadId).toBe('string');
    expect(input.threadId.length).toBeGreaterThan(0);
    expect(typeof input.runId).toBe('string');
    expect(input.runId.length).toBeGreaterThan(0);
    expect(Array.isArray(input.messages)).toBe(true);
    expect(Array.isArray(input.tools)).toBe(true);
    expect(Array.isArray(input.context)).toBe(true);
    expect(typeof input.forwardedProps).toBe('object');

    if ('resume' in input) {
        expect(Array.isArray(input.resume)).toBe(true);
        expect(input.resume.length).toBeGreaterThan(0);

        for (const entry of input.resume) {
            expect(typeof entry).toBe('object');
            expect(entry).not.toBeNull();

            for (const key of Object.keys(entry)) {
                expect(allowedResumeKeys.has(key)).toBe(true);
            }

            expect(typeof entry.interruptId).toBe('string');
            expect(entry.interruptId.length).toBeGreaterThan(0);
            expect(['cancelled', 'resolved']).toContain(entry.status);

            if (entry.status === 'cancelled') {
                expect('payload' in entry).toBe(false);
            }
        }
    }

    for (const msg of input.messages) {
        expect(typeof msg.id).toBe('string');
        expect(msg.id.length).toBeGreaterThan(0);

        if (msg.role === 'user') {
            expect(openToolCallIds.size).toBe(0);

            if (Array.isArray(msg.content)) {
                expect(msg.content.length).toBeGreaterThan(0);

                for (const part of msg.content) {
                    if (part.type === 'text') {
                        expect(typeof part.text).toBe('string');
                    } else {
                        expect(mediaTypes.has(part.type)).toBe(true);
                        expect(typeof part.source).toBe('object');
                        expect(part.source.type).toBe('url');
                        expect(typeof part.source.value).toBe('string');
                        expect(part.source.value.length).toBeGreaterThan(0);

                        if ('mimeType' in part.source) {
                            expect(typeof part.source.mimeType).toBe('string');
                            expect(part.source.mimeType.length).toBeGreaterThan(0);
                        }

                        if ('metadata' in part) {
                            expect(typeof part.metadata).toBe('object');
                            expect(part.metadata).not.toBeNull();
                        }
                    }
                }
            } else {
                expect(typeof msg.content).toBe('string');
            }
        } else if (msg.role === 'assistant') {
            expect(typeof msg.content).toBe('string');
            expect(msg.content.length > 0 || (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0)).toBe(true);

            if ('toolCalls' in msg) {
                expect(Array.isArray(msg.toolCalls)).toBe(true);
                expect(msg.toolCalls.length).toBeGreaterThan(0);

                for (const tc of msg.toolCalls) {
                    expect(typeof tc.id).toBe('string');
                    expect(tc.type).toBe('function');
                    expect(typeof tc.function?.name).toBe('string');
                    expect(typeof tc.function?.arguments).toBe('string');
                    openToolCallIds.add(tc.id);
                }
            }
        } else if (msg.role === 'tool') {
            expect(typeof msg.toolCallId).toBe('string');
            expect(typeof msg.content).toBe('string');
            expect(openToolCallIds.has(msg.toolCallId)).toBe(true);

            if ('error' in msg) {
                expect(typeof msg.error).toBe('string');
                expect(msg.error.length).toBeGreaterThan(0);
            }

            openToolCallIds.delete(msg.toolCallId);
        }
    }
}

/**
 * @summary Unit tests for Neo.chat.Session covering conversation orchestration, interrupts, and tool calls.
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

            // Verify user message carried file attachment and built AG-UI 1.0 multimodal input without state
            const userMsg1 = session.store.getAt(0);
            expect(userMsg1.role).toBe('user');
            expect(userMsg1.parts.map(p => p.type)).toEqual(['text', 'file']);
            assertValidAgUiRunInput(agent.inputs[0]);
            expect(agent.inputs[0]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [{
                    content: [
                        {text: 'First question', type: 'text'},
                        {
                            metadata: {name: 'notes.txt'},
                            source  : {mimeType: 'text/plain', type: 'url', value: 'https://example.test/notes.txt'},
                            type    : 'document'
                        }
                    ],
                    id  : userMsg1.id,
                    role: 'user'
                }],
                runId   : agent.inputs[0].runId,
                threadId: session.threadId,
                tools   : []
            });

            // Sending again after stop succeeds cleanly and omits incomplete stopped tool call tc-open
            const secondRes = await session.send('Second question');
            expect(secondRes).toEqual({success: true});
            expect(session.status).toBe('idle');

            const userMsg2 = session.store.getAt(2);
            assertValidAgUiRunInput(agent.inputs[1]);
            expect(agent.inputs[1]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [
                    agent.inputs[0].messages[0],
                    {content: 'Partial answer', id: 'a-1', role: 'assistant'},
                    {content: 'Second question', id: userMsg2.id, role: 'user'}
                ],
                runId   : agent.inputs[1].runId,
                threadId: session.threadId,
                tools   : []
            });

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
            expect(failedMsg.metadata.error).toEqual({code: null, message: 'Upstream 503'});
            expect(failedMsg.parts).toEqual([]);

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
            assertValidAgUiRunInput(agent.inputs[1]);
            expect(agent.inputs[1].resume).toEqual([
                {interruptId: 'int-1', payload: {approver: 'alice'}, status: 'resolved'},
                {interruptId: 'int-2', payload: {plan: 'v2'}, status: 'resolved'}
            ]);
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

            // Cancelling an expired interrupt succeeds and resumes with AG-UI list shape omitting payload
            expect(await session.resolveInterrupt('int-expired', {payload: {reason: 'timeout'}, status: 'cancelled'}))
                .toEqual({success: true});
            expect(runCount).toBe(2);
            expect(session.status).toBe('idle');
            assertValidAgUiRunInput(agent.inputs[1]);
            expect(agent.inputs[1]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [
                    {content: 'Run timed task', id: session.store.getAt(0).id, role: 'user'},
                    {content: 'Confirm quickly', id: 'a-exp', role: 'assistant'}
                ],
                resume  : [{interruptId: 'int-expired', status: 'cancelled'}],
                runId   : agent.inputs[1].runId,
                threadId: session.threadId,
                tools   : []
            });
            expect('payload' in agent.inputs[1].resume[0]).toBe(false);
            expect(session.store.get('a-cancelled').parts[0].text).toBe('Cancelled safely');
        } finally {
            agent.destroy();
        }
    });

    test('AC-7: destroy() cleans up owned resources and preserves external ones', async () => {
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

        expect(externalSession.threadId).toBe('explicit-thread-42');
        expect(externalSession.store).toBe(externalStore);
        expect(externalSession.status).toBe('idle');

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

    for (const order of ['count allow cancel', 'cancel count allow', 'cancel allow count']) {
        test(`one continuation carries both decisions and the app result in order: ${order}`, async () => {
            const agent = Neo.create(MockAgent, {
                      handler(input, {onEvents}) {
                          onEvents([{runId: input.runId, type: 'RUN_STARTED'}]);

                          if (agent.inputs.length === 1) {
                              onEvents([
                                  {parentMessageId: 'proposal', toolCallId: 'count', toolCallName: 'readCount', type: 'TOOL_CALL_START'},
                                  {delta: '{}', toolCallId: 'count', type: 'TOOL_CALL_ARGS'},
                                  {toolCallId: 'count', type: 'TOOL_CALL_END'},
                                  {type: 'RUN_FINISHED', outcome: {type: 'interrupt', interrupts: [
                                      {id: 'allow', reason: 'confirmation'}, {id: 'cancel', reason: 'confirmation'}
                                  ]}}
                              ])
                          } else if (agent.inputs.length === 2) {
                              onEvents([
                                  {messageId: 'failed', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                  {delta: 'Partial', messageId: 'failed', type: 'TEXT_MESSAGE_CONTENT'},
                                  {message: 'Timed out', type: 'RUN_ERROR'}
                              ])
                          } else {
                              onEvents([{type: 'RUN_FINISHED'}])
                          }
                      }
                  }),
                  session = track(Neo.create(Session, {agent})),
                  answer  = {
                      allow : () => session.resolveInterrupt('allow', {payload: {approved: true, scope: 'once'}}),
                      cancel: () => session.resolveInterrupt('cancel', {payload: 'ignored', status: 'cancelled'}),
                      count : () => session.answerToolCall('count', {count: 25000})
                  };

            try {
                await session.send('Show the choices');
                const user = agent.inputs[0].messages[0];

                for (const key of order.split(' ')) {
                    expect(session.status).toBe('waiting');
                    expect(agent.inputs).toHaveLength(1);
                    expect(await answer[key]()).toEqual({success: true});
                    expect(await answer[key]()).toEqual({reason: 'answered', success: false})
                }

                const continuation = agent.inputs[1];
                expect(session.status).toBe('failed');
                expect(agent.inputs).toHaveLength(2);
                assertValidAgUiRunInput(continuation);
                expect(continuation.messages.at(-1)).toEqual({
                    content: '{"count":25000}', id: 'count-result', role: 'tool', toolCallId: 'count'
                });
                expect(continuation.resume).toEqual([
                    {interruptId: 'allow', payload: {approved: true, scope: 'once'}, status: 'resolved'},
                    {interruptId: 'cancel', status: 'cancelled'}
                ]);

                await session.retry('failed');
                expect(agent.inputs[2].messages).toEqual(continuation.messages);
                expect(agent.inputs[2].resume).toEqual(continuation.resume);

                await session.retry(user.id);
                expect(agent.inputs[3].messages).toEqual([user]);
                expect(agent.inputs[3]).not.toHaveProperty('resume');
                await session.send('Next');
                expect(agent.inputs[4]).not.toHaveProperty('resume')
            } finally {
                agent.destroy()
            }
        })
    }

    test('a synchronous last answer starts one run, and Stop leaves no answers for the next turn', async () => {
        const gate  = createDeferred(),
              agent = Neo.create(MockAgent, {
                  handler(input, {onEvents}) {
                      if (agent.inputs.length === 1) {
                          return onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {parentMessageId: 'ask', toolCallId: 'count', toolCallName: 'readCount', type: 'TOOL_CALL_START'},
                              {delta: '{}', toolCallId: 'count', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'count', type: 'TOOL_CALL_END'},
                              {type: 'RUN_FINISHED', outcome: {type: 'interrupt', interrupts: [{id: 'allow', reason: 'confirmation'}]}}
                          ])
                      }
                      if (agent.inputs.length === 2) return gate.promise;
                      onEvents([{runId: input.runId, type: 'RUN_STARTED'}, {type: 'RUN_FINISHED'}])
                  }
              }),
              session = track(Neo.create(Session, {agent}));
        let nested;

        try {
            await session.send('Ask');
            session.store.on('recordChange', ({record}) => {
                if (record.id === 'ask' && record.parts[1].resolution && record.parts[0].status === 'waiting') {
                    nested = session.answerToolCall('count', 42)
                }
            });
            await session.resolveInterrupt('allow', {payload: {approved: true}});
            expect(agent.inputs).toHaveLength(2);
            expect(agent.inputs[1].resume).toEqual([{interruptId: 'allow', payload: {approved: true}, status: 'resolved'}]);
            expect(agent.inputs[1].messages.at(-1)).toMatchObject({content: '42', role: 'tool', toolCallId: 'count'});
            session.stop();
            await nested;
            await session.send('New turn');
            expect(agent.inputs).toHaveLength(3);
            expect(agent.inputs[2]).not.toHaveProperty('resume')
        } finally {
            gate.resolve();
            session.destroy();
            agent.destroy()
        }
    });

    for (const rebind of ['store', 'session', 'reload', 'repopulate']) {
        for (const separate of [false, true]) {
            test(`resume on the same message after ${rebind} (separate pauses: ${separate})`, async () => {
                const store     = Neo.create(MessagesStore),
                      other     = Neo.create(MessagesStore),
                      questions = [{id: 'first', reason: 'confirmation'}, {id: 'second', reason: 'confirmation'}],
                      agent     = Neo.create(MockAgent, {
                          handler(input, {onEvents}) {
                              const turn       = agent.inputs.length,
                                    interrupts = turn === 1 ? questions.slice(0, separate ? 1 : 2)
                                        : separate && turn === 2 ? questions.slice(1) : [];

                              onEvents([
                                  {runId: input.runId, type: 'RUN_STARTED'},
                                  ...(turn === 1 ? [
                                      {messageId: 'ask', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                      {delta: 'Choose', messageId: 'ask', type: 'TEXT_MESSAGE_CONTENT'},
                                      {messageId: 'ask', type: 'TEXT_MESSAGE_END'}
                                  ] : []),
                                  {messageId: 'ask', outcome: {interrupts, type: 'interrupt'}, type: 'RUN_FINISHED'}
                              ])
                          }
                      }),
                      build = () => track(Neo.create(Session, {agent, store, threadId: 'shared'})),
                      first = {interruptId: 'first', payload: {approved: false}, status: 'resolved'},
                      last  = {interruptId: 'second', payload: {approved: true}, status: 'resolved'};
                let session = build();

                try {
                    await session.send('Ask twice');
                    await session.resolveInterrupt('first', {payload: first.payload});
                    expect(session.status).toBe('waiting');
                    expect(agent.inputs.flatMap(input => input.resume || [])).toEqual(separate ? [first] : []);

                    if (rebind === 'session') {
                        session.destroy();
                        session = build()
                    } else if (rebind === 'reload' || rebind === 'repopulate') {
                        const original = store.get('ask').parts[1],
                              copy     = JSON.parse(JSON.stringify(session.getMessageChain()));

                        if (rebind === 'reload') {
                            store.data = copy
                        } else {
                            store.clear();
                            store.add(copy)
                        }

                        expect(store.get('ask').parts[1]).not.toBe(original);
                        expect(store.get('ask').parts[1].resolution.payload).toEqual(first.payload)
                    } else {
                        // Identical ids and shared parts must not transfer the first Store's pending answer.
                        other.add({id: 'ask', parts: store.get('ask').parts, role: 'assistant', status: 'complete'});
                        expect(other.get('ask').parts[1]).toBe(store.get('ask').parts[1]);
                        session.store = other;
                        expect(session.status).toBe('waiting');
                        await session.resolveInterrupt('second', {payload: last.payload});
                        expect(agent.inputs.at(-1).resume).toEqual([last]);
                        session.store = store
                    }

                    expect(session.status).toBe('waiting');
                    const calls = agent.inputs.length;
                    expect(await session.resolveInterrupt('second', {payload: last.payload})).toEqual({success: true});
                    expect(agent.inputs).toHaveLength(calls + 1);
                    expect(agent.inputs.at(-1).resume).toEqual(separate ? [last] : [first, last]);
                    expect(session.status).toBe('idle')
                } finally {
                    session.destroy();
                    agent.destroy();
                    other.destroy();
                    store.destroy()
                }
            })
        }
    }

    test('reloading another branch with the same card id cannot consume an unsent decision', async () => {
        const question = {id: 'first', type: 'interrupt'},
              next     = {id: 'second', type: 'interrupt'},
              store    = Neo.create(MessagesStore, {data: [
                  {id: 'proposal', parts: [question, next], role: 'assistant'}
              ]}),
              agent    = Neo.create(MockAgent),
              session  = track(Neo.create(Session, {agent, store}));

        try {
            await session.resolveInterrupt('first', {payload: {approved: false}});
            const copy = JSON.parse(JSON.stringify(session.getMessageChain()));
            expect(agent.inputs).toHaveLength(0);

            store.data = [{id: 'other', parts: [
                {...question, resolution: {payload: {approved: true}, status: 'resolved'}}, next
            ], role: 'assistant'}];
            await session.resolveInterrupt('second', {status: 'cancelled'});
            expect(agent.inputs[0].resume).toEqual([{interruptId: 'second', status: 'cancelled'}]);

            store.data = copy;
            await session.resolveInterrupt('second', {status: 'cancelled'});
            expect(agent.inputs[1].resume).toEqual([
                {interruptId: 'first', payload: {approved: false}, status: 'resolved'},
                {interruptId: 'second', status: 'cancelled'}
            ])
        } finally {
            session.destroy();
            agent.destroy();
            store.destroy()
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
            assertValidAgUiRunInput(agent.inputs[0]);
            expect(agent.inputs[0].context).toEqual([{description: 'env', value: 'test'}]);
            expect(agent.inputs[0].messages[0].content).toEqual([{
                metadata: {name: 'shot.png'},
                source  : {mimeType: 'image/png', type: 'url', value: 'https://example.test/shot.png'},
                type    : 'image'
            }]);

            custom.stop();
            await p;
            gate.resolve();
        } finally {
            agent.destroy();
        }
    });

    test('AC-10: AG-UI 1.0 wire shapes for single/multi/cancelled resume, all file MIME classes, url-less files, and omitted state', async () => {
        let runCount = 0;

        const agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runCount++;

                      if (runCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Confirm single action', messageId: 'a-1', type: 'TEXT_MESSAGE_CONTENT'},
                              {messageId: 'a-1', type: 'TEXT_MESSAGE_END'},
                              {
                                  outcome: {
                                      interrupts: [{id: 'int-single', message: 'Proceed?', reason: 'approval'}],
                                      type      : 'interrupt'
                                  },
                                  runId: input.runId,
                                  type : 'RUN_FINISHED'
                              }
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: `a-${runCount}`, role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Done', messageId: `a-${runCount}`, type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: `a-${runCount}`, type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        try {
            await session.send('Inspect these files', {
                files: [
                    {mimeType: 'image/png', name: 'ui.png', size: 100, url: 'https://example.test/ui.png'},
                    {mimeType: 'audio/mpeg', name: 'clip.mp3', size: 200, url: 'https://example.test/clip.mp3'},
                    {mimeType: 'video/mp4', name: 'demo.mp4', size: 300, url: 'https://example.test/demo.mp4'},
                    {mimeType: 'application/pdf', name: 'spec.pdf', size: 400, url: 'https://example.test/spec.pdf'},
                    {mimeType: 'image/jpeg', name: 'no-url.jpg', size: 50}
                ]
            });

            const u1 = session.store.getAt(0);
            assertValidAgUiRunInput(agent.inputs[0]);
            expect(agent.inputs[0]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [{
                    content: [
                        {text: 'Inspect these files', type: 'text'},
                        {metadata: {name: 'ui.png'}, source: {mimeType: 'image/png', type: 'url', value: 'https://example.test/ui.png'}, type: 'image'},
                        {metadata: {name: 'clip.mp3'}, source: {mimeType: 'audio/mpeg', type: 'url', value: 'https://example.test/clip.mp3'}, type: 'audio'},
                        {metadata: {name: 'demo.mp4'}, source: {mimeType: 'video/mp4', type: 'url', value: 'https://example.test/demo.mp4'}, type: 'video'},
                        {metadata: {name: 'spec.pdf'}, source: {mimeType: 'application/pdf', type: 'url', value: 'https://example.test/spec.pdf'}, type: 'document'}
                    ],
                    id  : u1.id,
                    role: 'user'
                }],
                runId   : agent.inputs[0].runId,
                threadId: session.threadId,
                tools   : []
            });

            // Single interrupt resumes with AG-UI list shape [{interruptId, payload, status}] and no extra keys
            expect(await session.resolveInterrupt('int-single', {payload: {approved: true}, status: 'resolved'}))
                .toEqual({success: true});

            assertValidAgUiRunInput(agent.inputs[1]);
            expect(agent.inputs[1]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [
                    agent.inputs[0].messages[0],
                    {content: 'Confirm single action', id: 'a-1', role: 'assistant'}
                ],
                resume  : [{interruptId: 'int-single', payload: {approved: true}, status: 'resolved'}],
                runId   : agent.inputs[1].runId,
                threadId: session.threadId,
                tools   : []
            });

            // Message whose only attachment lacks a url collapses cleanly to plain text
            await session.send('Only unuploaded file', {
                files: [{mimeType: 'text/plain', name: 'local.txt', url: null}]
            });

            assertValidAgUiRunInput(agent.inputs[2]);
            expect(agent.inputs[2].messages.at(-1)).toEqual({
                content: 'Only unuploaded file',
                id     : session.store.getAt(session.store.count - 2).id,
                role   : 'user'
            });
        } finally {
            agent.destroy();
        }
    });

    test('AC-11: stopped tool calls never stay open — incomplete args omitted, post-end stopped calls emit error ToolMessage', async () => {
        let runIndex = 0;

        const gate1 = createDeferred(),
              gate2 = createDeferred(),
              agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runIndex++;

                      if (runIndex === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-stop-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Working...', messageId: 'a-stop-1', type: 'TEXT_MESSAGE_CONTENT'},
                              {parentMessageId: 'a-stop-1', toolCallId: 'tc-partial', toolCallName: 'search', type: 'TOOL_CALL_START'},
                              {delta: '{"q":"open', toolCallId: 'tc-partial', type: 'TOOL_CALL_ARGS'},
                              {parentMessageId: 'a-stop-1', toolCallId: 'tc-valid-unended', toolCallName: 'peek', type: 'TOOL_CALL_START'},
                              {delta: '{"ok":true}', toolCallId: 'tc-valid-unended', type: 'TOOL_CALL_ARGS'}
                          ]);
                          await gate1.promise;
                          return;
                      }

                      if (runIndex === 2) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-stop-2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Running tool...', messageId: 'a-stop-2', type: 'TEXT_MESSAGE_CONTENT'},
                              {parentMessageId: 'a-stop-2', toolCallId: 'tc-ended', toolCallName: 'fetch', type: 'TOOL_CALL_START'},
                              {delta: '{"url":"https://example.test"}', toolCallId: 'tc-ended', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'tc-ended', type: 'TOOL_CALL_END'}
                          ]);
                          await gate2.promise;
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-final', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Recovered', messageId: 'a-final', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-final', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        try {
            // Run 1: stop before TOOL_CALL_END (both partial JSON and valid-looking unended JSON)
            const p1 = session.send('Turn 1');
            session.stop();
            await p1;

            // Run 2: receives a-stop-1 WITHOUT tc-partial or tc-valid-unended; then stops AFTER TOOL_CALL_END
            const p2 = session.send('Turn 2');

            const u1 = session.store.getAt(0),
                  u2 = session.store.getAt(2);

            assertValidAgUiRunInput(agent.inputs[1]);
            expect(agent.inputs[1]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [
                    {content: 'Turn 1', id: u1.id, role: 'user'},
                    {content: 'Working...', id: 'a-stop-1', role: 'assistant'},
                    {content: 'Turn 2', id: u2.id, role: 'user'}
                ],
                runId   : agent.inputs[1].runId,
                threadId: session.threadId,
                tools   : []
            });

            session.stop();
            await p2;

            // Run 3: receives a-stop-2 WITH tc-ended AND a matching error ToolMessage before Turn 3
            expect(await session.send('Turn 3')).toEqual({success: true});

            const u3 = session.store.getAt(4);
            assertValidAgUiRunInput(agent.inputs[2]);
            expect(agent.inputs[2]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [
                    {content: 'Turn 1', id: u1.id, role: 'user'},
                    {content: 'Working...', id: 'a-stop-1', role: 'assistant'},
                    {content: 'Turn 2', id: u2.id, role: 'user'},
                    {
                        content  : 'Running tool...',
                        id       : 'a-stop-2',
                        role     : 'assistant',
                        toolCalls: [{
                            function: {arguments: '{"url":"https://example.test"}', name: 'fetch'},
                            id      : 'tc-ended',
                            type    : 'function'
                        }]
                    },
                    {
                        content   : 'Tool call stopped',
                        error     : 'Tool call stopped',
                        id        : 'tc-ended-result',
                        role      : 'tool',
                        toolCallId: 'tc-ended'
                    },
                    {content: 'Turn 3', id: u3.id, role: 'user'}
                ],
                runId   : agent.inputs[2].runId,
                threadId: session.threadId,
                tools   : []
            });
        } finally {
            gate1.resolve();
            gate2.resolve();
            agent.destroy();
        }
    });

    test('AC-12: retry() replays a failed resumed run from the same message with the same resume list', async () => {
        let runCount = 0;

        const agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runCount++;

                      if (runCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-int', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Approve deletion?', messageId: 'a-int', type: 'TEXT_MESSAGE_CONTENT'},
                              {messageId: 'a-int', type: 'TEXT_MESSAGE_END'},
                              {
                                  outcome: {
                                      interrupts: [{id: 'int-del', message: 'Delete record?', reason: 'approval'}],
                                      type      : 'interrupt'
                                  },
                                  runId: input.runId,
                                  type : 'RUN_FINISHED'
                              }
                          ]);
                          return;
                      }

                      if (runCount === 2) {
                          throw new Error('502 Bad Gateway');
                      }

                      if (runCount === 3) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-err-2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Partial before error', messageId: 'a-err-2', type: 'TEXT_MESSAGE_CONTENT'},
                              {code: 'TIMEOUT', message: 'Upstream timeout', type: 'RUN_ERROR'}
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: `a-ok-${runCount}`, role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Deleted safely', messageId: `a-ok-${runCount}`, type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: `a-ok-${runCount}`, type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        try {
            await session.send('Delete old logs');
            expect(session.status).toBe('waiting');

            const u1 = session.store.getAt(0);

            // Attempt 1 of resume: agent throws -> status failed
            expect(await session.resolveInterrupt('int-del', {payload: {approved: true}, status: 'resolved'}))
                .toEqual({success: true});
            expect(session.status).toBe('failed');

            const failed1 = session.store.getAt(2);
            expect(failed1.status).toBe('failed');
            expect(failed1.parentId).toBe('a-int');

            // Retry failed1 -> runs again from a-int with the exact same resume list (fails via RUN_ERROR)
            expect(await session.retry(failed1.id)).toEqual({success: true});
            expect(session.status).toBe('failed');

            assertValidAgUiRunInput(agent.inputs[2]);
            expect(agent.inputs[2]).toEqual({
                context       : [],
                forwardedProps: {},
                messages      : [
                    {content: 'Delete old logs', id: u1.id, role: 'user'},
                    {content: 'Approve deletion?', id: 'a-int', role: 'assistant'}
                ],
                resume  : [{interruptId: 'int-del', payload: {approved: true}, status: 'resolved'}],
                runId   : agent.inputs[2].runId,
                threadId: session.threadId,
                tools   : []
            });

            // Retry second failed message -> replays again and succeeds
            expect(await session.retry('a-err-2')).toEqual({success: true});
            expect(session.status).toBe('idle');

            assertValidAgUiRunInput(agent.inputs[3]);
            expect(agent.inputs[3].resume).toEqual([
                {interruptId: 'int-del', payload: {approved: true}, status: 'resolved'}
            ]);
            expect(session.store.get('a-ok-4').parentId).toBe('a-int');

            // Subsequent fresh turn must NOT replay stale resume
            expect(await session.send('All clear?')).toEqual({success: true});
            assertValidAgUiRunInput(agent.inputs[4]);
            expect('resume' in agent.inputs[4]).toBe(false);
        } finally {
            agent.destroy();
        }
    });

    for (const snapshot of [true, false]) {
        for (const approved of [true, false]) {
            for (const target of ['question', 'answer', 'stop']) {
                test(`retry of an earlier ${target} does not replay a later failed resume (snapshot=${snapshot}, approved=${approved})`, async () => {
                    let runCount = 0;

                    const agent = Neo.create(MockAgent, {
                              handler: async (input, {onEvents}) => {
                                  runCount++;

                                  onEvents([{runId: input.runId, type: 'RUN_STARTED'}]);

                                  if (runCount === 2) {
                                      onEvents([
                                          {messageId: 'a-int', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                          {delta: 'Approve sample?', messageId: 'a-int', type: 'TEXT_MESSAGE_CONTENT'},
                                          {messageId: 'a-int', type: 'TEXT_MESSAGE_END'},
                                          {parentMessageId: 'a-int', toolCallId: 'tc-sample', toolCallName: 'sample', type: 'TOOL_CALL_START'},
                                          {delta: '{}', toolCallId: 'tc-sample', type: 'TOOL_CALL_ARGS'},
                                          {toolCallId: 'tc-sample', type: 'TOOL_CALL_END'},
                                          {
                                              outcome: {
                                                  interrupts: [{id: 'int-sample', message: 'Approve sample?', reason: 'approval', toolCallId: 'tc-sample'}],
                                                  type      : 'interrupt'
                                              },
                                              runId: input.runId,
                                              type : 'RUN_FINISHED'
                                          }
                                      ]);
                                      return
                                  }

                                  if (runCount === 4 && target === 'stop') {
                                      onEvents([
                                          {messageId: 'a-stopped', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                          {delta: 'Stopped retry', messageId: 'a-stopped', type: 'TEXT_MESSAGE_CONTENT'}
                                      ]);
                                      session.stop();
                                      return
                                  }

                                  if (runCount === 3) {
                                      onEvents([
                                          ...(snapshot ? [{messages: input.messages, type: 'MESSAGES_SNAPSHOT'}] : []),
                                          {messageId: 'a-failed', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                          {delta: 'Partial answer', messageId: 'a-failed', type: 'TEXT_MESSAGE_CONTENT'},
                                          {code: 'TIMEOUT', message: 'Timeout', type: 'RUN_ERROR'}
                                      ]);
                                      return
                                  }

                                  onEvents([
                                      {messageId: `a-reply-${runCount}`, role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                      {delta: 'Answer', messageId: `a-reply-${runCount}`, type: 'TEXT_MESSAGE_CONTENT'},
                                      {messageId: `a-reply-${runCount}`, type: 'TEXT_MESSAGE_END'},
                                      {runId: input.runId, type: 'RUN_FINISHED'}
                                  ])
                              }
                          }),
                          session = track(Neo.create(Session, {agent}));

                    try {
                        await session.send('Explain Neo');

                        const firstUserId = session.store.getAt(0).id;

                        await session.send('Show sample');
                        expect(session.status).toBe('waiting');

                        await session.resolveInterrupt('int-sample', {payload: {approved}, status: 'resolved'});
                        expect(session.status).toBe('failed');

                        if (target === 'stop') {
                            expect(await session.retry(firstUserId)).toEqual({success: true});
                            expect('resume' in agent.inputs[3]).toBe(false);
                            expect(session.store.get('a-stopped').status).toBe('stopped');

                            expect(await session.retry('a-failed')).toEqual({success: true});
                            expect(agent.inputs[4].messages).toEqual(agent.inputs[2].messages);
                            expect(agent.inputs[4].resume).toEqual(agent.inputs[2].resume);
                            expect(session.store.get('a-reply-5').parentId).toBe('a-int');
                            return
                        }

                        expect(await session.retry(target === 'question' ? firstUserId : 'a-reply-1')).toEqual({success: true});
                        expect(agent.inputs[3].messages.map(m => m.id)).toEqual([firstUserId]);
                        expect('resume' in agent.inputs[3]).toBe(false);
                        expect(session.store.get('a-reply-4').parentId).toBe(firstUserId);
                        expect(session.store.get('a-reply-1').parentId).toBe(firstUserId)
                    } finally {
                        agent.destroy()
                    }
                });

            }
        }
    }

    test('RA-5: applyRunEvents and linkBatchMessages stay O(batch) on 10,000-message stores and preserve reasoning adoption', async () => {
        const measureBatches = async existingCount => {
            const store   = Neo.create(MessagesStore),
                  records = [];

            for (let i = 0; i < existingCount; i++) {
                records.push({
                    id      : `hist-${i}`,
                    parentId: i > 0 ? `hist-${i - 1}` : null,
                    parts   : [{id: `hist-${i}-t`, text: `msg ${i}`, type: 'text'}],
                    role    : i % 2 === 0 ? 'user' : 'assistant',
                    status  : 'complete'
                });
            }

            store.add(records);

            let batchMs = 0;

            const agent = Neo.create(MockAgent, {
                      handler: async (input, {onEvents}) => {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-stream', role: 'assistant', type: 'TEXT_MESSAGE_START'}
                          ]);

                          const start = performance.now();

                          for (let i = 0; i < 600; i++) {
                              onEvents([{delta: 'x', messageId: 'a-stream', type: 'TEXT_MESSAGE_CONTENT'}]);
                          }

                          batchMs = performance.now() - start;

                          onEvents([
                              {messageId: 'a-stream', type: 'TEXT_MESSAGE_END'},
                              {runId: input.runId, type: 'RUN_FINISHED'}
                          ]);
                      }
                  }),
                  session = track(Neo.create(Session, {agent, store}));

            try {
                await session.send('Benchmark turn');
                const streamed = session.store.get('a-stream'),
                      userMsg  = session.store.getAt(existingCount);

                expect(streamed.parts[0].text).toHaveLength(600);
                expect(streamed.parentId).toBe(userMsg.id);
                return batchMs;
            } finally {
                session.destroy();
                agent.destroy();
                store.destroy();
            }
        };

        const smallMs     = await measureBatches(10),
              largeMs     = await measureBatches(10000),
              perBatch10k = largeMs / 600;

        expect(perBatch10k).toBeLessThan(0.5);
        expect(largeMs).toBeLessThan(Math.max(smallMs * 10, 50));

        // Reasoning carrier adoption across separate batches updates activeTipId and parentId without full scan
        const adoptAgent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {type: 'REASONING_MESSAGE_START'},
                          {delta: 'Thinking...', type: 'REASONING_MESSAGE_CONTENT'},
                          {type: 'REASONING_MESSAGE_END'}
                      ]);
                      onEvents([
                          {messageId: 'a-adopted', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Answer', messageId: 'a-adopted', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-adopted', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              adoptSession = track(Neo.create(Session, {agent: adoptAgent}));

        try {
            await adoptSession.send('Think first');
            const u1 = adoptSession.store.getAt(0),
                  a1 = adoptSession.store.get('a-adopted');

            expect(a1).toBeTruthy();
            expect(a1.parentId).toBe(u1.id);
            expect(adoptSession.getMessageChain().map(m => m.id)).toEqual([u1.id, 'a-adopted']);
        } finally {
            adoptAgent.destroy();
        }
    });

    test('RA-6: attaching a pre-populated store with an open interrupt or waiting tool call sets status to waiting', async () => {
        const interruptStore = Neo.create(MessagesStore),
              toolStore      = Neo.create(MessagesStore),
              idleStore      = Neo.create(MessagesStore),
              agent          = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-resumed', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Resumed!', messageId: 'a-resumed', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-resumed', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              });

        interruptStore.add([
            {id: 'u-pre', parentId: null, parts: [{id: 'u-pre-t', text: 'Run job', type: 'text'}], role: 'user', status: 'complete'},
            {
                id      : 'a-pre',
                parentId: 'u-pre',
                parts   : [
                    {id: 'a-pre-t', text: 'Approve?', type: 'text'},
                    {expiresAt: null, id: 'int-pre', message: 'Approve job?', metadata: null, reason: 'approval', resolution: null, responseSchema: null, toolCallId: null, type: 'interrupt'}
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ]);

        toolStore.add([
            {id: 'u-tool', parentId: null, parts: [{id: 'u-tool-t', text: 'Get weather', type: 'text'}], role: 'user', status: 'complete'},
            {
                id      : 'a-tool',
                parentId: 'u-tool',
                parts   : [
                    {args: '{"city":"Paris"}', endedAt: null, id: 'tc-pre', metadata: null, name: 'weather', parsedArgs: {city: 'Paris'}, result: null, startedAt: null, status: 'waiting', type: 'toolCall'}
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ]);

        try {
            const intSession = track(Neo.create(Session, {agent, store: interruptStore}));
            expect(intSession.status).toBe('waiting');
            expect(await intSession.send('Blocked')).toEqual({reason: 'interrupted', success: false});

            expect(await intSession.resolveInterrupt('int-pre', {payload: {ok: true}, status: 'resolved'}))
                .toEqual({success: true});
            assertValidAgUiRunInput(agent.inputs[0]);
            expect(agent.inputs[0].resume).toEqual([{interruptId: 'int-pre', payload: {ok: true}, status: 'resolved'}]);
            expect(intSession.status).toBe('idle');

            const toolSession = track(Neo.create(Session, {agent, store: toolStore}));
            expect(toolSession.status).toBe('waiting');
            expect(await toolSession.send('Blocked')).toEqual({reason: 'interrupted', success: false});

            // Swapping to an idle store resets status back to idle; swapping back sets waiting again
            toolSession.store = idleStore;
            expect(toolSession.status).toBe('idle');
            toolSession.store = toolStore;
            expect(toolSession.status).toBe('waiting');
        } finally {
            agent.destroy();
            interruptStore.destroy();
            toolStore.destroy();
            idleStore.destroy();
        }
    });

    test('finishRun skips firing toolCall for a sibling call already answered by an earlier listener', async () => {
        let runCount = 0;

        const firedIds = [],
              agent    = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      runCount++;

                      if (runCount === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {parentMessageId: 'a-pair', toolCallId: 'tc-first', toolCallName: 'first', type: 'TOOL_CALL_START'},
                              {delta: '{}', toolCallId: 'tc-first', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'tc-first', type: 'TOOL_CALL_END'},
                              {parentMessageId: 'a-pair', toolCallId: 'tc-second', toolCallName: 'second', type: 'TOOL_CALL_START'},
                              {delta: '{}', toolCallId: 'tc-second', type: 'TOOL_CALL_ARGS'},
                              {toolCallId: 'tc-second', type: 'TOOL_CALL_END'},
                              {runId: input.runId, type: 'RUN_FINISHED'}
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-done', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Both answered', messageId: 'a-done', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-done', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              session  = track(Neo.create(Session, {agent}));

        let secondAnswerPromise;
        session.on('toolCall', ({toolCallId}) => {
            firedIds.push(toolCallId);

            if (toolCallId === 'tc-first') {
                secondAnswerPromise = session.answerToolCall('tc-second', 'answered-early');
            }
        });

        try {
            await session.send('Run two tools');
            await secondAnswerPromise;

            expect(firedIds).toEqual(['tc-first']);
            expect(session.status).toBe('waiting');
            expect(await session.answerToolCall('tc-first', 'answered-first')).toEqual({success: true});
            expect(runCount).toBe(2);
            expect(session.status).toBe('idle');
        } finally {
            agent.destroy();
        }
    });

    test('AC-9 & RA-3: empty stopped/failed answers are omitted and error text never goes out as assistant content', async () => {
        const cases = [
            {
                name : 'stop before first word',
                setup: async (session, gate) => {
                    const run = session.send('First');
                    session.stop();
                    await run;
                    gate.resolve();
                },
                onRun1: async (input, {onEvents}, gate) => {
                    onEvents([
                        {runId: input.runId, type: 'RUN_STARTED'},
                        {messageId: 'a-empty-text', role: 'assistant', type: 'TEXT_MESSAGE_START'}
                    ]);
                    await gate.promise;
                }
            },
            {
                name : 'stop inside first thought',
                setup: async (session, gate) => {
                    const run = session.send('First');
                    session.stop();
                    await run;
                    gate.resolve();
                },
                onRun1: async (input, {onEvents}, gate) => {
                    onEvents([
                        {runId: input.runId, type: 'RUN_STARTED'},
                        {type: 'REASONING_MESSAGE_START'},
                        {delta: 'Thinking silently...', type: 'REASONING_MESSAGE_CONTENT'}
                    ]);
                    await gate.promise;
                }
            },
            {
                name : 'stop inside first tool call',
                setup: async (session, gate) => {
                    const run = session.send('First');
                    session.stop();
                    await run;
                    gate.resolve();
                },
                onRun1: async (input, {onEvents}, gate) => {
                    onEvents([
                        {runId: input.runId, type: 'RUN_STARTED'},
                        {parentMessageId: 'a-empty-tc', toolCallId: 'tc-only', toolCallName: 'search', type: 'TOOL_CALL_START'},
                        {delta: '{"q":"neo', toolCallId: 'tc-only', type: 'TOOL_CALL_ARGS'}
                    ]);
                    await gate.promise;
                }
            },
            {
                name : 'agent throw before first word',
                setup: async session => {
                    await session.send('First');
                    expect(session.status).toBe('failed');
                    expect(session.store.getAt(1).metadata.error).toEqual({code: null, message: 'offline'});
                    expect(session.store.getAt(1).parts).toEqual([]);
                },
                onRun1: async () => {
                    throw new Error('offline');
                }
            },
            {
                name : 'RUN_ERROR before first word',
                setup: async session => {
                    await session.send('First');
                    expect(session.status).toBe('failed');
                    expect(session.store.getAt(1).metadata.error).toEqual({code: 'OFFLINE', message: 'offline'});
                    expect(session.store.getAt(1).parts).toEqual([]);
                },
                onRun1: async (input, {onEvents}) => {
                    onEvents([
                        {runId: input.runId, type: 'RUN_STARTED'},
                        {code: 'OFFLINE', message: 'offline', type: 'RUN_ERROR'}
                    ]);
                }
            },
            {
                name : 'RUN_ERROR inside first tool call with incomplete args',
                setup: async session => {
                    await session.send('First');
                    expect(session.status).toBe('failed');
                    expect(session.store.getAt(1).metadata.error).toEqual({code: 'OFFLINE', message: 'offline'});
                },
                onRun1: async (input, {onEvents}) => {
                    onEvents([
                        {runId: input.runId, type: 'RUN_STARTED'},
                        {parentMessageId: 'a-fail-tc', toolCallId: 'tc-fail-only', toolCallName: 'search', type: 'TOOL_CALL_START'},
                        {delta: '{"q":"neo', toolCallId: 'tc-fail-only', type: 'TOOL_CALL_ARGS'},
                        {code: 'OFFLINE', message: 'offline', type: 'RUN_ERROR'}
                    ]);
                }
            }
        ];

        for (const scenario of cases) {
            let runCount = 0;

            const gate  = createDeferred(),
                  agent = Neo.create(MockAgent, {
                      handler: async (input, options) => {
                          runCount++;

                          if (runCount === 1) {
                              return scenario.onRun1(input, options, gate);
                          }

                          options.onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-ok', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Recovered', messageId: 'a-ok', type: 'TEXT_MESSAGE_CONTENT'},
                              {messageId: 'a-ok', type: 'TEXT_MESSAGE_END'},
                              {runId: input.runId, type: 'RUN_FINISHED'}
                          ]);
                      }
                  }),
                  session = track(Neo.create(Session, {agent}));

            try {
                await scenario.setup(session, gate);
                expect(await session.send('Second')).toEqual({success: true});

                const u1 = session.store.getAt(0),
                      u2 = session.store.items.find(rec => rec.role === 'user' && rec.id !== u1.id);

                assertValidAgUiRunInput(agent.inputs[1]);
                expect(agent.inputs[1].messages, scenario.name).toEqual([
                    {content: 'First', id: u1.id, role: 'user'},
                    {content: 'Second', id: u2.id, role: 'user'}
                ]);
            } finally {
                gate.resolve();
                session.destroy();
                agent.destroy();
            }
        }

        // Failure after partial assistant text forwards ONLY the real assistant text, never the error text
        let partialRun = 0;

        const partialAgent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      partialRun++;

                      if (partialRun === 1) {
                          onEvents([
                              {runId: input.runId, type: 'RUN_STARTED'},
                              {messageId: 'a-partial', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                              {delta: 'Real partial words', messageId: 'a-partial', type: 'TEXT_MESSAGE_CONTENT'},
                              {code: 'RESET', message: 'connection dropped', type: 'RUN_ERROR'}
                          ]);
                          return;
                      }

                      onEvents([
                          {runId: input.runId, type: 'RUN_STARTED'},
                          {messageId: 'a-next', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                          {delta: 'Continued', messageId: 'a-next', type: 'TEXT_MESSAGE_CONTENT'},
                          {messageId: 'a-next', type: 'TEXT_MESSAGE_END'},
                          {runId: input.runId, type: 'RUN_FINISHED'}
                      ]);
                  }
              }),
              partialSession = track(Neo.create(Session, {agent: partialAgent}));

        try {
            await partialSession.send('Start');
            expect(partialSession.status).toBe('failed');
            expect(partialSession.store.get('a-partial').metadata.error).toEqual({
                code   : 'RESET',
                message: 'connection dropped'
            });

            expect(await partialSession.send('Continue')).toEqual({success: true});

            const u1 = partialSession.store.getAt(0),
                  u2 = partialSession.store.getAt(2);

            assertValidAgUiRunInput(partialAgent.inputs[1]);
            expect(partialAgent.inputs[1].messages).toEqual([
                {content: 'Start', id: u1.id, role: 'user'},
                {content: 'Real partial words', id: 'a-partial', role: 'assistant'},
                {content: 'Continue', id: u2.id, role: 'user'}
            ]);
        } finally {
            partialSession.destroy();
            partialAgent.destroy();
        }
    });

    test('stopping a running tool call records the stop timestamp instead of the TOOL_CALL_END timestamp', async () => {
        const t0    = Date.now() - 13000,
              gate  = createDeferred(),
              agent = Neo.create(MockAgent, {
                  handler: async (input, {onEvents}) => {
                      onEvents([
                          {runId: input.runId, timestamp: t0, type: 'RUN_STARTED'},
                          {parentMessageId: 'a-stop-dur', timestamp: t0, toolCallId: 'tc-stop-dur', toolCallName: 'long_op', type: 'TOOL_CALL_START'},
                          {delta: '{"step":1}', toolCallId: 'tc-stop-dur', type: 'TOOL_CALL_ARGS'},
                          {timestamp: t0 + 914, toolCallId: 'tc-stop-dur', type: 'TOOL_CALL_END'}
                      ]);
                      await gate.promise
                  }
              }),
              session = track(Neo.create(Session, {agent}));

        try {
            const runPromise = session.send('Run long tool');
            const partBefore = session.store.get('a-stop-dur').parts[0];

            expect(partBefore.status).toBe('running');
            expect(partBefore.endedAt).toBeNull();

            const stopBeforeMs = Date.now();
            session.stop();
            const stopAfterMs = Date.now();
            await runPromise;

            const partAfter = session.store.get('a-stop-dur').parts[0],
                  endedMs   = Date.parse(partAfter.endedAt);

            expect(partAfter.status).toBe('stopped');
            expect(endedMs).toBeGreaterThanOrEqual(stopBeforeMs - 10);
            expect(endedMs).toBeLessThanOrEqual(stopAfterMs + 10);
            expect(endedMs - Date.parse(partAfter.startedAt)).toBeGreaterThanOrEqual(12000)
        } finally {
            gate.resolve();
            session.destroy();
            agent.destroy()
        }
    });
});
