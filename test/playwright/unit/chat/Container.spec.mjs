import {setup} from '../../setup.mjs';

const appName = 'ChatContainerUnitTest';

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

import {test, expect}      from '@playwright/test';
import Neo                 from '../../../../src/Neo.mjs';
import * as core           from '../../../../src/core/_export.mjs';
import * as ChatExports    from '../../../../src/chat/_export.mjs';
import ChatContainer       from '../../../../src/chat/Container.mjs';
import ContainerController from '../../../../src/chat/ContainerController.mjs';
import Composer            from '../../../../src/chat/Composer.mjs';
import DomApiVnodeCreator  from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import EmptyState          from '../../../../src/component/EmptyState.mjs';
import EventReducer        from '../../../../src/chat/EventReducer.mjs';
import InterruptPart       from '../../../../src/chat/part/Interrupt.mjs';
import Localization        from '../../../../src/localization/Provider.mjs';
import MessageList         from '../../../../src/chat/MessageList.mjs';
import MessageRows         from '../../../../src/chat/MessageRows.mjs';
import MessageView         from '../../../../src/chat/MessageView.mjs';
import MessagesStore       from '../../../../src/chat/store/Messages.mjs';
import ReplayAgent         from '../../../../src/chat/agent/Replay.mjs';
import Session             from '../../../../src/chat/Session.mjs';
import ThreadList          from '../../../../src/chat/ThreadList.mjs';
import ThreadRow           from '../../../../src/chat/ThreadRow.mjs';
import VdomHelper          from '../../../../src/vdom/Helper.mjs';
import de                  from '../../../../src/localization/catalogs/de.mjs';
import es                  from '../../../../src/localization/catalogs/es.mjs';
import fr                  from '../../../../src/localization/catalogs/fr.mjs';

class CustomMessageView extends MessageView {
    static config = {
        className: 'ChatContainerUnitTest.CustomMessageView',
        cls      : ['custom-message-view']
    }
}

CustomMessageView = Neo.setupClass(CustomMessageView);

class CustomStateChatContainer extends ChatContainer {
    static config = {
        className: 'ChatContainerUnitTest.CustomStateChatContainer'
    }

    getStateText(state) {
        if (state === 'waitingFirstToken') {
            return 'Contacting agent…'
        }

        return super.getStateText(state)
    }
}

CustomStateChatContainer = Neo.setupClass(CustomStateChatContainer);

class InterceptingController extends ContainerController {
    static config = {
        className: 'ChatContainerUnitTest.InterceptingController'
    }

    calls = []

    send(data) {
        this.calls.push({method: 'send', text: data?.text});
        return super.send(data)
    }

    stop() {
        this.calls.push({method: 'stop'});
        return super.stop()
    }
}

InterceptingController = Neo.setupClass(InterceptingController);

/**
 * Creates a controllable mock agent whose run resolves or rejects on demand.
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
 * Counts registered listeners across Observable's internal eventMap symbol and reactive Config subscribers.
 * @param {Object} instance
 * @param {String[]} [configKeys=[]]
 * @returns {Number}
 */
function countListeners(instance, configKeys=[]) {
    let total = 0;

    if (instance) {
        const eventMapSym = Object.getOwnPropertySymbols(instance).find(sym => sym.description === 'eventMap');
        const eventMap    = eventMapSym ? instance[eventMapSym] : null;

        if (eventMap) {
            for (const bucket of Object.values(eventMap)) {
                if (Array.isArray(bucket)) {
                    total += bucket.length
                }
            }
        }

        for (const key of configKeys) {
            total += instance.getConfig?.(key)?.subscribers?.size || 0
        }
    }

    return total
}

test.describe('Neo.chat.Container & Neo.chat.ContainerController', () => {
    let created = [];

    test.afterEach(() => {
        for (const inst of created.reverse()) {
            !inst.isDestroyed && inst.destroy()
        }

        created = []
    });

    test('src/chat/_export.mjs exports the chat package surface', () => {
        expect(ChatExports.Composer).toBe(Composer);
        expect(ChatExports.Container).toBe(ChatContainer);
        expect(ChatExports.ContainerController).toBe(ContainerController);
        expect(ChatExports.EventReducer).toBe(EventReducer);
        expect(ChatExports.MessageList).toBe(MessageList);
        expect(ChatExports.MessageRows).toBe(MessageRows);
        expect(ChatExports.MessageView).toBe(MessageView);
        expect(ChatExports.Session).toBe(Session);
        expect(ChatExports.ThreadList).toBe(ThreadList);
        expect(ChatExports.ThreadRow).toBe(ThreadRow)
    });

    test('keyed inner body container, [mergeFrom] customization (incl. custom empty action and custom MessageView), and getStateText() subclass seam', async () => {
        const {agent}   = createControllableAgent();
        let   tourCalls = 0;

        const container = Neo.create(CustomStateChatContainer, {
            appName,
            composerConfig: {cls: ['custom-composer'], placeholder: 'Ask anything…'},
            emptyConfig   : {
                actionHandler: () => {
                    tourCalls++
                },
                actionText : 'Take a tour',
                cls        : ['custom-empty'],
                description: 'Custom description',
                text       : 'Welcome aboard'
            },
            listConfig: {
                cls       : ['custom-list'],
                itemConfig: {module: CustomMessageView}
            },
            session: {agent}
        });
        created.push(container);

        const body        = container.getBody(),
              header      = container.getHeader(),
              notice      = container.getNotice(),
              popoutHost  = container.getPopoutHost(),
              placeholder = container.getPlaceholder(),
              empty       = container.getEmptyState(),
              error       = container.getErrorState(),
              list        = container.getList(),
              composer    = container.getComposer();

        expect(container.items.map(item => item.reference)).toEqual(['header', 'notice', 'popoutHost', 'placeholder']);
        expect(popoutHost.items.length).toBe(1);
        expect(popoutHost.items[0]).toBe(body);
        expect(header.hidden).toBe(true);
        expect(notice.hidden).toBe(true);
        expect(placeholder.hidden).toBe(true);
        expect(body.items.map(item => item.reference)).toEqual(['empty', 'suggestions', 'list', 'error', 'status', 'composer']);

        expect(empty).toBeInstanceOf(EmptyState);
        expect(empty.cls).toContain('custom-empty');
        expect(empty.text).toBe('Welcome aboard');
        expect(empty.description).toBe('Custom description');
        expect(empty.actionText).toBe('Take a tour');
        expect(error).toBeInstanceOf(EmptyState);
        expect(error.hidden).toBe(true);
        expect(error.flex).toBe('none');

        // App-supplied emptyConfig actionHandler runs directly (not overwritten by retry)
        empty.onActionClick({});
        expect(tourCalls).toBe(1);

        expect(list).toBeInstanceOf(MessageList);
        expect(list.cls).toContain('custom-list');
        expect(composer).toBeInstanceOf(Composer);
        expect(composer.cls).toContain('custom-composer');
        expect(composer.placeholder).toBe('Ask anything…');
        expect(container.getStateText('waitingFirstToken')).toBe('Contacting agent…');
        expect(container.state).toBe('empty');

        // Custom MessageView class supplied via listConfig.itemConfig is actually instantiated for rendered rows
        container.session.store.add({
            id    : 'custom-row-1',
            parts : [{id: 'cp-1', text: 'Custom view row', type: 'text'}],
            role  : 'assistant',
            status: 'complete'
        });
        await container.initVnode();
        const customRows = list.getList();
        const customSlot = customRows.recordSlotMap.get('custom-row-1');
        expect(customRows.items[customSlot]).toBeInstanceOf(CustomMessageView);

        // Partial listConfig override on a sibling instance preserves default MessageView without cross-instance pollution
        const defaultContainer = Neo.create(ChatContainer, {
            appName,
            listConfig: {cls: ['partial-list']},
            session   : {agent}
        });
        created.push(defaultContainer);
        defaultContainer.session.store.add({
            id    : 'default-row-1',
            parts : [{id: 'dp-1', text: 'Default view row', type: 'text'}],
            role  : 'assistant',
            status: 'complete'
        });
        await defaultContainer.initVnode();
        const defaultRows = defaultContainer.getList().getList();
        const defaultSlot = defaultRows.recordSlotMap.get('default-row-1');
        expect(defaultRows.items[defaultSlot]).toBeInstanceOf(MessageView);
        expect(defaultRows.items[defaultSlot]).not.toBeInstanceOf(CustomMessageView);

        // External writes to guarded derived state are ignored
        defaultContainer.state = 'running';
        expect(defaultContainer.state).toBe('idle')
    });

    test('session ownership: config-built sessions are destroyed; supplied sessions stay alive; null session disables composer', () => {
        const {agent} = createControllableAgent();

        const container = Neo.create(ChatContainer, {
            appName,
            session: null
        });
        created.push(container);

        const composer = container.getComposer();

        expect(container.session).toBeNull();
        expect(container.state).toBe('empty');
        expect(composer.disabled).toBe(true);
        expect(composer.getField().disabled).toBe(true);
        expect(composer.getFilesComponent().disabled).toBe(true);
        expect(composer.getSendButton().disabled).toBe(true);

        const sendPayload = {files: [], text: 'Ignored while null'};
        const sendResult  = container.getController().send(sendPayload);

        expect(sendResult).toEqual({reason: 'no-session', success: false});
        expect(sendPayload.abort).toBe(true);

        // Assign config object -> Container creates and owns the Session
        container.session = {agent};
        const ownedSession = container.session;

        expect(ownedSession).toBeInstanceOf(Session);
        expect(composer.disabled).toBe(false);
        expect(composer.getField().disabled).toBe(false);

        // Swap to supplied Session instance -> owned session is destroyed; supplied instance is NOT owned
        const sharedSession = Neo.create(Session, {agent});
        created.push(sharedSession);

        container.session = sharedSession;
        expect(ownedSession.isDestroyed).toBe(true);
        expect(sharedSession.isDestroyed).toBeFalsy();

        container.destroy();
        expect(sharedSession.isDestroyed).toBeFalsy();

        // Destroying a container that still owns a config-built session destroys that session
        const ownedContainer = Neo.create(ChatContainer, {
            appName,
            session: {agent}
        });
        const builtSession = ownedContainer.session;

        ownedContainer.destroy();
        expect(builtSession.isDestroyed).toBe(true)
    });

    test('two containers sharing one Session mirror tokens, send cross-container, and closing one keeps the run alive', async () => {
        const {agent, runs} = createControllableAgent();
        const session       = Neo.create(Session, {agent});
        created.push(session);

        const containerA = Neo.create(ChatContainer, {appName, session});
        const containerB = Neo.create(ChatContainer, {appName, session});
        created.push(containerA, containerB);

        const sendPromise = containerA.getController().send({files: [], text: 'Shared hello'});

        expect(runs.length).toBe(1);
        expect(containerA.state).toBe('waitingFirstToken');
        expect(containerB.state).toBe('waitingFirstToken');
        expect(containerA.getStatusIndicator().text).toBe('Thinking…');
        expect(containerB.getStatusIndicator().text).toBe('Thinking…');
        expect(containerA.getComposer().running).toBe(true);
        expect(containerB.getComposer().running).toBe(true);

        // Empty TEXT_MESSAGE_START keeps waitingFirstToken until first non-empty token arrives
        runs[0].emit([
            {runId: runs[0].input.runId, threadId: session.threadId, type: 'RUN_STARTED'},
            {messageId: 'a-1', role: 'assistant', type: 'TEXT_MESSAGE_START'}
        ]);
        expect(containerA.state).toBe('waitingFirstToken');
        expect(containerB.state).toBe('waitingFirstToken');

        // First token switches both containers to running
        runs[0].emit([{delta: 'Hello ', messageId: 'a-1', type: 'TEXT_MESSAGE_CONTENT'}]);
        expect(containerA.state).toBe('running');
        expect(containerB.state).toBe('running');
        expect(containerA.getList().store).toBe(session.store);
        expect(containerB.getList().store).toBe(session.store);

        // Mid-stream third container attaches directly into 'running'
        const containerC = Neo.create(ChatContainer, {appName, session});
        created.push(containerC);
        expect(containerC.state).toBe('running');

        // Closing container A does NOT abort or destroy the shared session
        containerA.destroy();
        expect(session.isDestroyed).toBeFalsy();
        expect(runs[0].aborted).toBe(false);
        expect(session.status).toBe('running');

        runs[0].emit([
            {delta: 'from Neo!', messageId: 'a-1', type: 'TEXT_MESSAGE_CONTENT'},
            {messageId: 'a-1', type: 'TEXT_MESSAGE_END'},
            {runId: runs[0].input.runId, threadId: session.threadId, type: 'RUN_FINISHED'}
        ]);
        runs[0].finish();
        await sendPromise;

        expect(containerB.state).toBe('idle');
        expect(containerC.state).toBe('idle');
        expect(session.store.get('a-1').parts[0].text).toBe('Hello from Neo!');
        expect(containerB.getComposer().running).toBe(false)
    });

    test('failed run uses dedicated error slot, keeps emptyConfig untouched, formats dotted URL/model/class errors cleanly, and retries', async () => {
        const {agent, runs} = createControllableAgent();
        let   tourCalls     = 0;
        const container     = Neo.create(ChatContainer, {
            appName,
            emptyConfig: {
                actionHandler: () => {
                    tourCalls++
                },
                actionText : 'Take a tour',
                description: 'App empty copy',
                text       : 'App empty title'
            },
            session: {agent}
        });
        created.push(container);

        const composer = container.getComposer(),
              empty    = container.getEmptyState(),
              error    = container.getErrorState(),
              list     = container.getList();

        const firstRun = container.getController().send({files: [], text: 'First question'});

        // User starts typing a follow-up while the run is in flight
        composer.draft = {files: [], text: 'Keep this typed follow-up'};

        // Simulate a dotted URL/host failure without truncating at the first dot
        runs[0].fail(new Error('POST https://agents.example.com/v1/chat answered with status 503. Check gateway logs.'));
        await firstRun;

        expect(container.state).toBe('failed');
        expect(list.hidden).toBe(false);
        expect(empty.hidden).toBe(true);
        expect(error.hidden).toBe(false);
        expect(error.flex).toBe('none');
        expect(error.description).toBe('POST https://agents.example.com/v1/chat answered with status 503.');
        expect(error.actionText).toBe('Try again');
        expect(composer.draft.text).toBe('Keep this typed follow-up');

        // Verify additional dotted error strings (model version, class name, exclamation)
        const errorRecord = container.session.store.getAt(container.session.store.count - 1);
        const samples     = [
            ['The model gpt-4.1 is not available', 'The model gpt-4.1 is not available.'],
            ['Neo.chat.Session: stream closed unexpectedly. Check server logs.', 'Neo.chat.Session: stream closed unexpectedly.'],
            ['Rate limit exceeded! Retry after 30s.', 'Rate limit exceeded!']
        ];

        for (const [raw, expected] of samples) {
            errorRecord.metadata = {error: {message: raw}};
            expect(container.getFailureDescription()).toBe(expected)
        }

        // Trigger container-level "Try again" -> immediately enters waitingFirstToken even with old failed message at tail
        const retryPromise = container.getController().retry();

        expect(runs.length).toBe(2);
        expect(container.state).toBe('waitingFirstToken');
        expect(error.hidden).toBe(true);
        expect(composer.draft.text).toBe('Keep this typed follow-up');

        runs[1].emit([
            {runId: runs[1].input.runId, threadId: container.session.threadId, type: 'RUN_STARTED'},
            {messageId: 'a-2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
            {delta: 'Recovered answer.', messageId: 'a-2', type: 'TEXT_MESSAGE_CONTENT'},
            {messageId: 'a-2', type: 'TEXT_MESSAGE_END'},
            {runId: runs[1].input.runId, threadId: container.session.threadId, type: 'RUN_FINISHED'}
        ]);
        runs[1].finish();
        await retryPromise;

        expect(container.state).toBe('idle');
        expect(error.hidden).toBe(true);
        expect(composer.draft.text).toBe('Keep this typed follow-up');

        // Swapping to an empty session restores the untouched app emptyConfig (text, description, actionHandler)
        const emptySession = Neo.create(Session, {agent});
        created.push(emptySession);
        container.session = emptySession;

        expect(empty.hidden).toBe(false);
        expect(empty.text).toBe('App empty title');
        expect(empty.description).toBe('App empty copy');
        expect(empty.actionText).toBe('Take a tour');
        empty.onActionClick({});
        expect(tourCalls).toBe(1)
    });

    test('state stays running continuously across text -> tool call -> second text without falling back to waitingFirstToken', async () => {
        const {agent, runs} = createControllableAgent();
        const container     = Neo.create(ChatContainer, {
            appName,
            session: {agent}
        });
        created.push(container);

        const runPromise = container.getController().send({files: [], text: 'Check repo health'});
        expect(container.state).toBe('waitingFirstToken');
        expect(container.getStatusIndicator().text).toBe('Thinking…');

        // First text message streams and finishes while run stays active
        runs[0].emit([
            {runId: runs[0].input.runId, threadId: container.session.threadId, type: 'RUN_STARTED'},
            {messageId: 'a-step-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
            {delta: 'Let me check that.', messageId: 'a-step-1', type: 'TEXT_MESSAGE_CONTENT'}
        ]);
        expect(container.state).toBe('running');

        runs[0].emit([{messageId: 'a-step-1', type: 'TEXT_MESSAGE_END'}]);
        expect(container.state).toBe('running');

        // Tool call starts, receives args, finishes, and returns a result while run stays active
        runs[0].emit([{parentMessageId: 'a-step-1', toolCallId: 'tc-1', toolCallName: 'checkHealth', type: 'TOOL_CALL_START'}]);
        expect(container.state).toBe('running');

        runs[0].emit([{delta: '{"scope":"all"}', toolCallId: 'tc-1', type: 'TOOL_CALL_ARGS'}]);
        expect(container.state).toBe('running');

        runs[0].emit([{toolCallId: 'tc-1', type: 'TOOL_CALL_END'}]);
        expect(container.state).toBe('running');

        runs[0].emit([{content: '{"ok":true}', messageId: 'a-tool-res', toolCallId: 'tc-1', type: 'TOOL_CALL_RESULT'}]);
        expect(container.state).toBe('running');

        // Second text message starts (before its first token), streams, and finishes while run stays active
        runs[0].emit([{messageId: 'a-step-2', role: 'assistant', type: 'TEXT_MESSAGE_START'}]);
        expect(container.state).toBe('running');

        runs[0].emit([{delta: 'All systems healthy.', messageId: 'a-step-2', type: 'TEXT_MESSAGE_CONTENT'}]);
        expect(container.state).toBe('running');

        runs[0].emit([{messageId: 'a-step-2', type: 'TEXT_MESSAGE_END'}]);
        expect(container.state).toBe('running');

        runs[0].emit([{runId: runs[0].input.runId, threadId: container.session.threadId, type: 'RUN_FINISHED'}]);
        runs[0].finish();
        await runPromise;

        expect(container.state).toBe('idle')
    });

    test('ContainerController guards send while running/waiting, forwards stop/retry/resolve, and supports subclass overrides', async () => {
        const {agent, runs} = createControllableAgent();
        const container     = Neo.create(ChatContainer, {
            appName,
            controller: InterceptingController,
            session   : {agent}
        });
        created.push(container);

        const controller = container.getController();

        const run1 = controller.send({files: [], text: 'Trigger interrupt'});

        expect(controller.calls.map(c => c.method)).toEqual(['send']);

        // While running, send sets abort: true and refuses
        const blockedRunning = {files: [], text: 'Stay in draft'};
        expect(controller.send(blockedRunning)).toEqual({reason: 'running', success: false});
        expect(blockedRunning.abort).toBe(true);

        // Emit an AG-UI interrupt outcome on RUN_FINISHED -> session enters 'waiting'
        runs[0].emit([
            {runId: runs[0].input.runId, threadId: container.session.threadId, type: 'RUN_STARTED'},
            {messageId: 'a-int', role: 'assistant', type: 'TEXT_MESSAGE_START'},
            {delta: 'Ready to deploy.', messageId: 'a-int', type: 'TEXT_MESSAGE_CONTENT'},
            {messageId: 'a-int', type: 'TEXT_MESSAGE_END'},
            {
                outcome : {
                    interrupts: [{
                        id     : 'int-1',
                        message: 'Approve deployment?',
                        reason : 'confirmation'
                    }],
                    type: 'interrupt'
                },
                runId   : runs[0].input.runId,
                threadId: container.session.threadId,
                type    : 'RUN_FINISHED'
            }
        ]);
        runs[0].finish();
        await run1;

        expect(container.session.status).toBe('waiting');
        expect(container.state).toBe('waiting');

        // While waiting, send sets abort: true
        const blockedWaiting = {files: [], text: 'Still waiting'};
        expect(controller.send(blockedWaiting)).toEqual({reason: 'waiting', success: false});
        expect(blockedWaiting.abort).toBe(true);

        // resolve forwards to session.resolveInterrupt and enters waitingFirstToken
        const resumePromise = controller.resolve({
            interruptId: 'int-1',
            payload    : {approved: true},
            status     : 'resolved'
        });

        expect(runs.length).toBe(2);
        expect(container.state).toBe('waitingFirstToken');

        // stop calls session.stop()
        controller.stop();
        await resumePromise;

        expect(runs[1].aborted).toBe(true);
        expect(container.state).toBe('idle');
        expect(controller.calls.map(c => c.method)).toContain('stop')
    });

    test('suggestions_ are reactive, send text or fallback label, and hide once messages exist', async () => {
        const replayEvents = [
            {runId: 'r1', threadId: 't1', type: 'RUN_STARTED'},
            {messageId: 'm1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
            {delta: 'Done', messageId: 'm1', type: 'TEXT_MESSAGE_CONTENT'},
            {messageId: 'm1', type: 'TEXT_MESSAGE_END'},
            {runId: 'r1', threadId: 't1', type: 'RUN_FINISHED'}
        ];

        const container = Neo.create(ChatContainer, {
            appName,
            session    : {agent: {events: replayEvents, module: ReplayAgent, speed: 0}},
            suggestions: [
                {label: 'Summarize', text: 'Summarize the latest commits.'},
                {label: 'Check status'}
            ]
        });
        created.push(container);

        const sugCmp = container.getSuggestionsContainer();

        expect(sugCmp.hidden).toBe(false);
        expect(sugCmp.items.length).toBe(2);
        expect(sugCmp.items[0].text).toBe('Summarize');
        expect(sugCmp.items[0].suggestionText).toBe('Summarize the latest commits.');
        expect(sugCmp.items[1].text).toBe('Check status');
        expect(sugCmp.items[1].suggestionText).toBe('Check status');

        // Clicking a suggestion with explicit text sends that text
        await container.getController().onSuggestionClick({component: sugCmp.items[0]});

        expect(container.session.store.getAt(0).parts[0].text).toBe('Summarize the latest commits.');
        expect(sugCmp.hidden).toBe(true);

        // Swapping to an empty session shows suggestions again; updating suggestions_ reactively updates buttons
        const freshSession = Neo.create(Session, {agent: {events: replayEvents, module: ReplayAgent, speed: 0}});
        created.push(freshSession);

        container.session     = freshSession;
        container.suggestions = [{label: 'Label only'}];

        expect(sugCmp.hidden).toBe(false);
        expect(sugCmp.items.length).toBe(1);

        await container.getController().onSuggestionClick({component: sugCmp.items[0]});
        expect(freshSession.store.getAt(0).parts[0].text).toBe('Label only')
    });

    test('swapping sessions replaces messages and drafts cleanly and leaves zero listeners on the old session', async () => {
        const {agent, runs} = createControllableAgent();

        const sessionA = Neo.create(Session, {agent});
        const sessionB = Neo.create(Session, {agent});
        created.push(sessionA, sessionB);

        sessionA.store.add({id: 'a-msg', parts: [{id: 'p1', text: 'Alpha', type: 'text'}], role: 'user', status: 'complete'});
        sessionB.store.add({id: 'b-msg', parts: [{id: 'p2', text: 'Beta',  type: 'text'}], role: 'user', status: 'complete'});

        const baseStoreAListeners = countListeners(sessionA.store);

        const container = Neo.create(ChatContainer, {
            appName,
            session: sessionA
        });
        created.push(container);

        const composer = container.getComposer();

        expect(container.getList().store).toBe(sessionA.store);
        expect(countListeners(sessionA.store)).toBeGreaterThan(baseStoreAListeners);

        composer.draft = {files: [], text: 'Unsent draft for A'};

        // Swap to session B
        container.session = sessionB;

        expect(container.getList().store).toBe(sessionB.store);
        expect(composer.draft.text).toBe('');
        expect(countListeners(sessionA.store)).toBe(baseStoreAListeners);

        // Mutations AND status/store transitions on old sessionA must not invoke container sync at all
        let   syncCallsAfterSwap = 0;
        const origSyncAll        = container.syncAll.bind(container);
        container.syncAll = () => {
            syncCallsAfterSwap++;
            return origSyncAll()
        };

        const oldRun = sessionA.send('Old session activity');
        runs[0].emit([
            {runId: runs[0].input.runId, threadId: sessionA.threadId, type: 'RUN_STARTED'},
            {runId: runs[0].input.runId, threadId: sessionA.threadId, type: 'RUN_FINISHED'}
        ]);
        runs[0].finish();
        await oldRun;

        expect(syncCallsAfterSwap).toBe(0);
        expect(container.getList().store).toBe(sessionB.store);

        container.syncAll = origSyncAll;
        composer.draft    = {files: [], text: 'Unsent draft for B'};

        // Swap back to session A restores A's draft and messages
        container.session = sessionA;

        expect(container.getList().store).toBe(sessionA.store);
        expect(composer.draft.text).toBe('Unsent draft for A');

        // Destroy leaves zero listeners on session A
        container.destroy();
        expect(countListeners(sessionA.store)).toBe(baseStoreAListeners)
    });

    test('card choices follow the active Store across session swaps, same-thread sessions, and in-place session.store replacement', async () => {
        const {agent} = createControllableAgent();

        const makeStore = () => Neo.create(MessagesStore, {
            data: [{
                id    : 'm-0',
                parts : [{id: 'p0', text: 'Message 0', type: 'text'}],
                role  : 'assistant',
                status: 'complete'
            }]
        });

        const sessionA = Neo.create(Session, {agent, threadId: 'shared-thread'}),
              sessionB = Neo.create(Session, {agent, threadId: 'shared-thread'});

        created.push(sessionA, sessionB);

        const storeA = makeStore(),
              storeB = makeStore();

        created.push(storeA, storeB);

        const container = Neo.create(ChatContainer, {
            appName,
            session: sessionA
        });
        created.push(container);

        const doneKey = JSON.stringify(['m-0', 'p-done']),
              failKey = JSON.stringify(['m-0', 'p-fail']),
              expanded = () => container.getList().expandedParts;

        // First bind to A's default store starts empty and adopts choices made there
        expect(expanded().size).toBe(0);
        expanded().add(doneKey);

        // Replace session.store in place on one Session -> unseen Store starts fresh
        sessionA.store = storeA;
        expect(expanded().size).toBe(0);

        expanded().add(failKey);

        // Explicit null leaves no old choices for the next Store
        sessionA.store = null;
        expect(expanded().size).toBe(0);

        // Re-attaching the same Store restores its remembered choices
        sessionA.store = storeA;
        expect([...expanded()]).toEqual([failKey]);

        // Switch to a different Session with equal threadId and a distinct unseen Store
        container.session = sessionB;
        expect(expanded().size).toBe(0);

        expanded().add(doneKey);

        // Return to session A restores A's choices without dragging in B's
        container.session = sessionA;
        expect([...expanded()]).toEqual([failKey]);

        // A -> null -> B -> A through sessions keeps per-Store choices apart
        container.session = null;
        expect(expanded().size).toBe(0);

        container.session = sessionB;
        expect([...expanded()]).toEqual([doneKey]);

        container.session = sessionA;
        expect([...expanded()]).toEqual([failKey]);

        // Two containers over one Session keep independent choices
        const second = Neo.create(ChatContainer, {appName, session: sessionA});
        created.push(second);

        expect(second.getList().expandedParts).not.toBe(expanded());
        expect(second.getList().expandedParts.size).toBe(0)
    });

    test('half-typed interrupt draft survives pooled row recycling across 100 messages and clears on resolve', async () => {
        const {agent} = createControllableAgent();
        const session = Neo.create(Session, {agent});
        created.push(session);

        const messages = Array.from({length: 100}, (_, index) => ({
            id    : `m-${index}`,
            parts : [{id: `p-${index}`, text: `History message ${index}`, type: 'text'}],
            role  : index % 2 === 0 ? 'user' : 'assistant',
            status: 'complete'
        }));

        messages[99] = {
            id   : 'm-99',
            parts: [{
                id        : 'int-scroll-1',
                message   : 'Provide the release tag',
                reason    : 'input_required',
                resolution: null,
                type      : 'interrupt'
            }],
            role  : 'assistant',
            status: 'complete'
        };

        session.store.add(messages);

        const container = Neo.create(ChatContainer, {
            appName,
            height    : 400,
            listConfig: {listConfig: {bufferRowRange: 2, estimatedItemHeight: 60}},
            session
        });
        created.push(container);
        await container.initVnode();

        const list = container.getList(),
              rows = list.getList();

        await list.scrollToMessage('m-99');

        let slot99    = rows.recordSlotMap.get('m-99'),
            view99    = rows.items[slot99],
            intCard   = view99.getPartsContainer().items[0],
            textField = intCard.getFormContainer().items[0];

        expect(intCard).toBeInstanceOf(InterruptPart);
        textField.value = 'v14.4.0-rc1';

        // Scroll far away so m-99 unmounts and its pooled row recycles onto early messages
        await list.scrollToMessage('m-0');
        expect(rows.recordSlotMap.has('m-99')).toBe(false);

        // Scroll back to m-99 -> half-typed answer is still there
        await list.scrollToMessage('m-99');
        slot99    = rows.recordSlotMap.get('m-99');
        view99    = rows.items[slot99];
        intCard   = view99.getPartsContainer().items[0];
        textField = intCard.getFormContainer().items[0];

        expect(textField.value).toBe('v14.4.0-rc1');

        // Submitting clears the saved draft
        await intCard.onSubmitClick();
        expect(intCard.drafts.has('int-scroll-1')).toBe(false)
    });

    test('static i18n translates across en, de, es, and fr and refreshes live on locale switches', () => {
        const localeProvider = Neo.create(Localization, {
            catalogs: {de, es, fr},
            locale  : 'en'
        });
        created.push(localeProvider);

        const {agent}   = createControllableAgent();
        const container = Neo.create(ChatContainer, {
            appName,
            localeProvider,
            session    : {agent},
            suggestions: [{label: 'Hello'}]
        });
        created.push(container);

        expect(container.getEmptyState().text).toBe('Start a conversation');
        expect(container.getStateText('waiting')).toBe('Answer the question above to continue.');
        expect(container.getSuggestionsContainer().vdom['aria-label']).toBe('Suggested prompts');

        localeProvider.locale = 'de';
        expect(container.getEmptyState().text).toBe('Gespräch starten');
        expect(container.getStateText('waitingFirstToken')).toBe('Denkt nach…');
        expect(container.getStateText('waiting')).toBe('Beantworten Sie die Frage oben, um fortzufahren.');
        expect(container.getSuggestionsContainer().vdom['aria-label']).toBe('Vorgeschlagene Eingaben');

        localeProvider.locale = 'es';
        expect(container.getEmptyState().text).toBe('Iniciar una conversación');
        expect(container.getStateText('waitingFirstToken')).toBe('Pensando…');
        expect(container.getStateText('waiting')).toBe('Responde a la pregunta de arriba para continuar.');

        localeProvider.locale = 'fr';
        expect(container.getEmptyState().text).toBe('Démarrer une conversation');
        expect(container.getStateText('waitingFirstToken')).toBe('Réflexion…');
        expect(container.getStateText('waiting')).toBe('Répondez à la question ci-dessus pour continuer.');

        // Verify no unused i18n keys remain and all static i18n keys exist in de, es, fr catalogs
        for (const removedKey of ['neo.chat.container.emptyTitle', 'neo.chat.container.state.failed']) {
            expect(Object.hasOwn(ChatContainer.i18n, removedKey)).toBe(false);
            expect(Object.hasOwn(de, removedKey)).toBe(false);
            expect(Object.hasOwn(es, removedKey)).toBe(false);
            expect(Object.hasOwn(fr, removedKey)).toBe(false)
        }

        for (const key of Object.keys(ChatContainer.i18n)) {
            expect(de[key], `de missing ${key}`).toBeTruthy();
            expect(es[key], `es missing ${key}`).toBeTruthy();
            expect(fr[key], `fr missing ${key}`).toBeTruthy()
        }
    });

    test('focusComposer skips touch taps and message-row retries while preserving desktop clicks and keyboard activation', async () => {
        const {agent, runs} = createControllableAgent();
        const container     = Neo.create(ChatContainer, {
            appName,
            session    : {agent},
            suggestions: [{label: 'First'}, {label: 'Second'}, {label: 'Third'}]
        });
        created.push(container);

        const field     = container.getComposer().getField(),
              origTouch = Neo.config.hasTouchEvents;
        let focusCalls = 0;

        field.focus = () => { focusCalls++ };

        try {
            // 1. Touch tap (detail > 0) on suggestion does NOT pop software keyboard
            Neo.config.hasTouchEvents = true;
            const firstBtn = container.getSuggestionsContainer().items[0];
            const run1     = container.controller.onSuggestionClick({component: firstBtn, detail: 1});
            expect(focusCalls).toBe(0);
            runs[0].fail(new Error('network error'));
            await run1;

            // 2. Touch tap (detail > 0) on failure banner Try again does NOT pop software keyboard
            const run2 = container.controller.retry({component: container.getErrorState(), domEvent: {detail: 1}});
            expect(focusCalls).toBe(0);
            runs[1].fail(new Error('network error 2'));
            await run2;

            // 3. Keyboard activation (detail === 0) on touch device DOES move focus to composer
            const run3 = container.controller.retry({component: container.getErrorState(), domEvent: {detail: 0}});
            expect(focusCalls).toBe(1);
            runs[2].fail(new Error('network error 3'));
            await run3;

            // 4. MessageView footer retry (no domEvent; button stays mounted) leaves focus alone
            Neo.config.hasTouchEvents = false;
            const retryRecord = container.session.store.getAt(0);
            const run4        = container.controller.retry({component: {}, record: retryRecord});
            expect(focusCalls).toBe(1);
            runs[3].fail(new Error('network error 4'));
            await run4;

            // 5. Desktop click (hasTouchEvents: false, detail: 1) on failure banner DOES move focus
            const run5 = container.controller.retry({component: container.getErrorState(), domEvent: {detail: 1}});
            expect(focusCalls).toBe(2);
            runs[4].finish();
            await run5
        } finally {
            Neo.config.hasTouchEvents = origTouch
        }
    });

    test('popout header, [mergeFrom] headerConfig/placeholderConfig, windowUrl/useSharedWorkers gates, and blocked popup feedback', async () => {
        const origMain          = Neo.Main,
              origSharedWorkers = Neo.config.useSharedWorkers,
              origWindowConfigs = Neo.windowConfigs,
              {on, un}          = Neo.currentWorker,
              worker            = Neo.create(Composer, {appName});

        Neo.currentWorker.on = data => worker.on(data);
        Neo.currentWorker.un = data => worker.un(data);

        try {
            // Without useSharedWorkers, popout button and header stay hidden and detach() resolves false
            Neo.config.useSharedWorkers = false;
            const noShared = Neo.create(ChatContainer, {
                appName,
                windowUrl: './child/index.html'
            });
            created.push(noShared);

            expect(noShared.canPopout()).toBe(false);
            expect(noShared.getPopoutButton().hidden).toBe(true);
            expect(noShared.getHeader().hidden).toBe(true);
            expect(await noShared.detach()).toBe(false);

            // With useSharedWorkers but no windowUrl, popout button stays hidden
            Neo.config.useSharedWorkers = true;
            const noUrl = Neo.create(ChatContainer, {appName});
            created.push(noUrl);

            expect(noUrl.canPopout()).toBe(false);
            expect(noUrl.getPopoutButton().hidden).toBe(true);
            expect(noUrl.getHeader().hidden).toBe(true);
            expect(await noUrl.detach()).toBe(false);

            // App can omit the popout button via headerConfig.actions: [] and customize placeholder via placeholderConfig
            const custom = Neo.create(ChatContainer, {
                appName,
                headerConfig     : {actions: [], items: [{ntype: 'label', text: 'Assistant'}]},
                placeholderConfig: {actionText: 'Return chat', description: 'Custom away note', text: 'Detached'},
                windowUrl        : './child/index.html'
            });
            created.push(custom);

            expect(custom.getPopoutButton()).toBe(null);
            expect(custom.getHeader().hidden).toBe(false);
            expect(custom.getPlaceholder().text).toBe('Detached');
            expect(custom.getPlaceholder().description).toBe('Custom away note');
            expect(custom.getPlaceholder().actionText).toBe('Return chat');

            // Blocked popup keeps conversation in place and surfaces polite status notice
            const calls = [];
            Neo.Main = {
                ...origMain,
                getWindowData: async () => ({innerHeight: 700, outerHeight: 780, screenLeft: 0, screenTop: 0}),
                windowClose  : async data => {calls.push(['close', data]); return true},
                windowFocus  : async data => {calls.push(['focus', data]); return true},
                windowOpen   : async data => {calls.push(['open', data]); return false}
            };

            const container = Neo.create(ChatContainer, {
                appName,
                windowId : 'home-win',
                windowUrl: './child/index.html'
            });
            created.push(container);
            container.getPopoutHost().getDomRect = async () => ({height: 600, left: 20, top: 20, width: 500});

            expect(container.canPopout()).toBe(true);
            expect(container.getHeader().hidden).toBe(false);
            expect(container.getHeader().cls).toContain('neo-chat-container-header-popout-only');
            expect(container.getPopoutButton().hidden).toBe(false);
            expect(container.getPopoutButton().text).toBe('Open in its own window');

            expect(await container.detach()).toBe(false);
            expect(container.isDetached()).toBe(false);
            expect(container.getPopoutHost().hidden).toBe(false);
            expect(container.getNotice().hidden).toBe(false);
            expect(container.getNotice().text).toContain('blocked');
            expect(await container.attach()).toBe(false)
        } finally {
            worker.isDestroyed || worker.destroy();
            Neo.config.useSharedWorkers = origSharedWorkers;
            Object.assign(Neo.currentWorker, {on, un});
            Object.assign(Neo, {Main: origMain, windowConfigs: origWindowConfigs})
        }
    });

    test('detach moves body into popup target, keeps controller/composer live through detached run completion, syncs themes, and returns cleanly on attach', async () => {
        const origMain          = Neo.Main,
              origSharedWorkers = Neo.config.useSharedWorkers,
              origWindowConfigs = Neo.windowConfigs,
              {on, un}          = Neo.currentWorker,
              worker            = Neo.create(Composer, {appName}),
              popupWin          = 'chat-popup-window',
              calls             = [];

        Neo.currentWorker.on = data => worker.on(data);
        Neo.currentWorker.un = data => worker.un(data);
        Neo.config.useSharedWorkers = true;
        Neo.Main = {
            ...origMain,
            getWindowData: async () => ({innerHeight: 700, outerHeight: 780, screenLeft: 10, screenTop: 20}),
            windowClose  : async data => {calls.push(['close', data]); return true},
            windowFocus  : async data => {calls.push(['focus', data]); return true},
            windowOpen   : async data => {calls.push(['open', data]); return true}
        };

        const {agent, runs} = createControllableAgent(),
              homeView      = Neo.create(ChatContainer, {
                  appName,
                  session  : {agent},
                  theme    : 'neo-theme-neo-light',
                  windowId : 'home-chat-win',
                  windowUrl: './child/index.html'
              }),
              ContainerBase = homeView.getPopoutHost().constructor,
              targetView    = Neo.create(ContainerBase, {appName, layout: 'fit', windowId: popupWin});

        created.push(targetView, homeView);

        const body     = homeView.getBody(),
              composer = homeView.getComposer(),
              list     = homeView.getList(),
              host     = homeView.getPopoutHost(),
              plugin   = host.getPlugin('popout');

        host.getDomRect          = async () => ({height: 600, left: 40, top: 60, width: 520});
        Neo.apps['home-chat-win'] = {mainView: homeView};
        Neo.apps[popupWin]        = {mainView: targetView};
        Neo.windowConfigs         = {[popupWin]: {url: {search: `?id=${plugin.id}`}}};

        try {
            // Start the first run before detaching and type a follow-up draft while streaming
            composer.draft = {files: [], text: 'First question'};
            expect(composer.submit()).toBe(true);
            expect(runs).toHaveLength(1);

            runs[0].emit([
                {runId: runs[0].input.runId, threadId: homeView.session.threadId, type: 'RUN_STARTED'},
                {messageId: 'a1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'First ', messageId: 'a1', type: 'TEXT_MESSAGE_CONTENT'}
            ]);
            expect(composer.running).toBe(true);

            composer.draft = {files: [], text: 'Follow-up in popup'};

            // Detach mid-run
            expect(await homeView.detach()).toBe(true);
            worker.fire('connect', {windowId: popupWin});

            expect(homeView.isDetached()).toBe(true);
            expect(homeView.connectedWindowId).toBe(popupWin);
            expect(targetView.items).toEqual([body]);
            expect(host.items).toEqual([]);
            expect(host.hidden).toBe(true);
            expect(homeView.getPlaceholder().hidden).toBe(false);
            expect(homeView.getPlaceholder().text).toBe('Conversation is open in its own window');
            expect(homeView.getPlaceholder().description).toContain('Reloading or closing this page');
            expect(homeView.getPlaceholder().actionText).toBe('Bring back');
            expect(targetView.cls).toContain('neo-chat-container');
            expect(targetView.theme).toBe('neo-theme-neo-light');
            expect(body.parentComponent).toBe(homeView);
            expect(composer.getController()).toBe(homeView.controller);
            expect(homeView.getComposer()).toBe(composer);
            expect(composer.draft.text).toBe('Follow-up in popup');

            // Finish the first run while detached -> composer MUST return to Send and status MUST clear
            runs[0].emit([
                {delta: 'last', messageId: 'a1', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'a1', type: 'TEXT_MESSAGE_END'},
                {runId: runs[0].input.runId, threadId: homeView.session.threadId, type: 'RUN_FINISHED'}
            ]);
            runs[0].finish();
            await new Promise(resolve => setTimeout(resolve, 0));

            expect(homeView.state).toBe('idle');
            expect(composer.running).toBe(false);
            expect(homeView.getStatusIndicator().hidden).toBe(true);
            expect(homeView.session.store.get('a1').parts[0].text).toBe('First last');

            // Theme switch at home propagates to detached window
            homeView.theme = 'neo-theme-neo-dark';
            expect(targetView.theme).toBe('neo-theme-neo-dark');

            // Send the second run directly from the detached composer
            expect(composer.submit()).toBe(true);
            expect(runs).toHaveLength(2);
            expect(composer.running).toBe(true);

            // Attach (close detached window) mid-run -> body returns home as same instances
            expect(await homeView.attach()).toBe(true);
            expect(calls.at(-1)).toEqual(['close', {names: [plugin.id], windowId: 'home-chat-win'}]);
            worker.fire('disconnect', {windowId: popupWin});

            expect(homeView.isDetached()).toBe(false);
            expect(homeView.connectedWindowId).toBe(null);
            expect(host.items).toEqual([body]);
            expect(host.hidden).toBe(false);
            expect(homeView.getPlaceholder().hidden).toBe(true);
            expect(body.parentComponent).toBe(null);
            expect(homeView.getComposer()).toBe(composer);
            expect(homeView.getList()).toBe(list);

            // Finish the second run at home, then send a third run at home
            runs[1].emit([
                {runId: runs[1].input.runId, threadId: homeView.session.threadId, type: 'RUN_STARTED'},
                {messageId: 'a2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Returned answer', messageId: 'a2', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'a2', type: 'TEXT_MESSAGE_END'},
                {runId: runs[1].input.runId, threadId: homeView.session.threadId, type: 'RUN_FINISHED'}
            ]);
            runs[1].finish();
            await new Promise(resolve => setTimeout(resolve, 0));

            expect(composer.running).toBe(false);
            composer.draft = {files: [], text: 'Third turn at home'};
            expect(composer.submit()).toBe(true);
            expect(runs).toHaveLength(3);
            runs[2].finish();
            await new Promise(resolve => setTimeout(resolve, 0));

            // Detach again and destroy homeView (simulating a main-window reload) -> detached target displays clear notice
            expect(await homeView.detach()).toBe(true);
            worker.fire('connect', {windowId: popupWin});
            expect(homeView.isDetached()).toBe(true);

            homeView.destroy();
            expect(targetView.items).toHaveLength(1);
            expect(targetView.items[0].text).toBe('Main window closed or reloaded');
            expect(targetView.items[0].description).toContain('This conversation belonged to the main window')
        } finally {
            delete Neo.apps['home-chat-win'];
            delete Neo.apps[popupWin];
            worker.isDestroyed || worker.destroy();
            Neo.config.useSharedWorkers = origSharedWorkers;
            Object.assign(Neo.currentWorker, {on, un});
            Object.assign(Neo, {Main: origMain, windowConfigs: origWindowConfigs})
        }
    });

    test('MessageRows restores non-zero scrollTop on remount when followEnd is false', async () => {
        const hadMain       = Object.hasOwn(Neo, 'main'),
              origMain      = Neo.main,
              hadDomAccess  = Boolean(origMain && Object.hasOwn(origMain, 'DomAccess')),
              origDomAccess = origMain?.DomAccess,
              hadScrollTo   = Boolean(origDomAccess && Object.hasOwn(origDomAccess, 'scrollTo')),
              origScrollTo  = origDomAccess?.scrollTo,
              sentinelKey   = Symbol('neo-main-sentinel'),
              scrollCalls   = [],
              rows          = Neo.create(MessageRows, {
                  appName,
                  store: {
                      data: Array.from({length: 30}, (_, index) => ({
                          id    : `m-${index}`,
                          parts : [{id: `p-${index}`, text: `Message ${index}`, type: 'text'}],
                          role  : index % 2 === 0 ? 'user' : 'assistant',
                          status: 'complete'
                      }))
                  },
                  windowId: 'win-1'
              });

        created.push(rows);

        if (hadMain && origMain) {
            Object.defineProperty(origMain, sentinelKey, {
                configurable: true,
                enumerable  : false,
                value       : 'keep'
            })
        }

        try {
            if (!Neo.main) {
                Neo.main = {}
            }

            if (!Neo.main.DomAccess) {
                Neo.main.DomAccess = {}
            }

            Neo.main.DomAccess.scrollTo = async payload => {
                scrollCalls.push(payload);
                return true
            };

            rows.set({followEnd: false, mounted: false});
            rows.scrollTop = 340;
            rows.windowId  = 'win-2';
            rows.mounted   = true;

            expect(scrollCalls).toContainEqual({
                direction: 'top',
                id       : rows.id,
                value    : 340,
                windowId : 'win-2'
            })
        } finally {
            if (!hadMain) {
                delete Neo.main
            } else {
                Neo.main = origMain;

                if (origMain) {
                    if (!hadDomAccess) {
                        delete origMain.DomAccess
                    } else {
                        origMain.DomAccess = origDomAccess;

                        if (origDomAccess) {
                            if (hadScrollTo) {
                                origDomAccess.scrollTo = origScrollTo
                            } else {
                                delete origDomAccess.scrollTo
                            }
                        }
                    }
                }
            }
        }

        if (hadMain && origMain) {
            expect(Neo.main).toBe(origMain);
            expect(Neo.main[sentinelKey]).toBe('keep');
            expect(Neo.main.DomAccess).toBe(origDomAccess);
            delete origMain[sentinelKey]
        }
    });

    test('sets semantic role configs on notice/suggestions/status, retains runtime header items across locale switches, clears blocked notice on next turn, and guards move focus on touch taps', async () => {
        const origSharedWorkers = Neo.config.useSharedWorkers,
              origTouch         = Neo.config.hasTouchEvents,
              origMain          = Neo.Main,
              origWindowConfigs = Neo.windowConfigs,
              {on, un}          = Neo.currentWorker,
              worker            = Neo.create(Composer, {appName}),
              popupWin          = 'win-popout-ra4',
              {agent, runs}     = createControllableAgent();

        let allowOpen = false;

        try {
            Neo.config.useSharedWorkers = true;
            Neo.Main                    = {
                ...origMain,
                getWindowData: async () => ({innerHeight: 700, outerHeight: 780, screenLeft: 10, screenTop: 20}),
                windowClose  : async () => true,
                windowFocus  : async () => true,
                windowOpen   : async () => allowOpen
            };
            Neo.currentWorker.on        = (...args) => worker.on(...args);
            Neo.currentWorker.un        = (...args) => worker.un(...args);

            const localeProvider = Neo.create(Localization, {appName, locale: 'en'}),
                  view           = Neo.create(ChatContainer, {
                      appName,
                      localeProvider,
                      session  : {agent},
                      windowId : 'home-ra4-win',
                      windowUrl: '/chat-child/index.html'
                  }),
                  ContainerBase  = view.getPopoutHost().constructor,
                  targetView     = Neo.create(ContainerBase, {appName, layout: 'fit', windowId: popupWin}),
                  plugin         = view.getPopoutHost().getPlugin('popout');

            created.push(localeProvider, view, targetView);
            view.getPopoutHost().getDomRect = async () => ({height: 600, left: 20, top: 20, width: 500});
            Neo.apps['home-ra4-win']        = {mainView: view};
            Neo.apps[popupWin]              = {mainView: targetView};
            Neo.windowConfigs               = {...origWindowConfigs, [popupWin]: {url: {search: `?id=${plugin.id}`}}};

            // Notice, suggestions, and status expose semantic ARIA roles via `role` config (not overwritten by role_: null)
            expect(view.getNotice().role).toBe('status');
            expect(view.getNotice().vdom.role).toBe('status');
            expect(view.getSuggestionsContainer().role).toBe('group');
            expect(view.getSuggestionsContainer().vdom.role).toBe('group');
            expect(view.getStatusIndicator().role).toBe('status');
            expect(view.getStatusIndicator().vdom.role).toBe('status');

            // Runtime item added via getHeader().add() stays visible across locale switches even when popout is hidden
            const runtimeLabel = view.getHeader().add({ntype: 'component', text: 'Live thread'});
            view.getHeader().hidden = false;
            Neo.config.useSharedWorkers = false;
            localeProvider.locale = 'de';
            expect(runtimeLabel.hidden).toBe(false);
            expect(view.getHeader().hidden).toBe(false);
            Neo.config.useSharedWorkers = true;
            localeProvider.locale = 'en';

            // Blocked popup notice clears once the user starts another turn
            expect(await view.detach()).toBe(false);
            expect(view.getNotice().hidden).toBe(false);

            view.getComposer().draft = {files: [], text: 'Continue in place'};
            expect(view.getComposer().submit()).toBe(true);
            expect(runs).toHaveLength(1);
            expect(view.getNotice().hidden).toBe(true);

            runs[0].emit([
                {runId: runs[0].input.runId, threadId: view.session.threadId, type: 'RUN_STARTED'},
                {runId: runs[0].input.runId, threadId: view.session.threadId, type: 'RUN_FINISHED'}
            ]);
            runs[0].finish();
            await new Promise(resolve => setTimeout(resolve, 0));

            // focusComposerAfterMove focuses composer after keyboard move or popup close, and skips focus on touch taps
            const field     = view.getComposer().getField(),
                  origFocus = field.focus;
            let   focusCount = 0;

            field.focus = () => { focusCount++ };
            view.getComposer().mounted = true;

            try {
                allowOpen = true;
                Neo.config.hasTouchEvents = true;

                // Touch tap (detail > 0 on touch device) leaves focus untouched
                expect(await view.controller.detach({detail: 1})).toBe(true);
                worker.fire('connect', {windowId: popupWin});
                view.getComposer().mounted = true;
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(focusCount).toBe(0);

                // Native popup close (no click event) restores focus to composer at home
                worker.fire('disconnect', {windowId: popupWin});
                view.getComposer().mounted = true;
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(focusCount).toBe(1);

                // Keyboard Enter (detail === 0 even on touch-capable device) moves focus to composer
                expect(await view.controller.detach({detail: 0})).toBe(true);
                worker.fire('connect', {windowId: popupWin});
                view.getComposer().mounted = true;
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(focusCount).toBe(2);

                // Keyboard Enter on Bring back (EmptyState action payload) moves focus back to composer
                expect(await view.controller.attach({domEvent: {detail: 0}})).toBe(true);
                worker.fire('disconnect', {windowId: popupWin});
                view.getComposer().mounted = true;
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(focusCount).toBe(3);
            } finally {
                field.focus = origFocus
            }
        } finally {
            delete Neo.apps['home-ra4-win'];
            delete Neo.apps[popupWin];
            worker.isDestroyed || worker.destroy();
            Neo.config.useSharedWorkers = origSharedWorkers;
            Neo.config.hasTouchEvents   = origTouch;
            Object.assign(Neo.currentWorker, {on, un});
            Object.assign(Neo, {Main: origMain, windowConfigs: origWindowConfigs})
        }
    })
});
