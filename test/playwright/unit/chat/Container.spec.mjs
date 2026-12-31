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
import ReplayAgent         from '../../../../src/chat/agent/Replay.mjs';
import Session             from '../../../../src/chat/Session.mjs';
import VdomHelper          from '../../../../src/vdom/Helper.mjs';
import de                  from '../../../../src/localization/catalogs/de.mjs';
import es                  from '../../../../src/localization/catalogs/es.mjs';
import fr                  from '../../../../src/localization/catalogs/fr.mjs';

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
        expect(ChatExports.Session).toBe(Session)
    });

    test('keyed inner body container, [mergeFrom] customization, and getStateText() subclass seam', () => {
        const {agent} = createControllableAgent();

        const container = Neo.create(CustomStateChatContainer, {
            appName,
            composerConfig: {cls: ['custom-composer'], placeholder: 'Ask anything…'},
            emptyConfig   : {cls: ['custom-empty'], description: 'Custom description', text: 'Welcome aboard'},
            listConfig    : {cls: ['custom-list']},
            session       : {agent}
        });
        created.push(container);

        const body     = container.getBody(),
              empty    = container.getEmptyState(),
              list     = container.getList(),
              composer = container.getComposer();

        expect(container.items.length).toBe(1);
        expect(container.items[0]).toBe(body);
        expect(body.items.map(item => item.reference)).toEqual(['empty', 'suggestions', 'list', 'status', 'composer']);

        expect(empty).toBeInstanceOf(EmptyState);
        expect(empty.cls).toContain('custom-empty');
        expect(empty.text).toBe('Welcome aboard');
        expect(empty.description).toBe('Custom description');
        expect(list).toBeInstanceOf(MessageList);
        expect(list.cls).toContain('custom-list');
        expect(composer).toBeInstanceOf(Composer);
        expect(composer.cls).toContain('custom-composer');
        expect(composer.placeholder).toBe('Ask anything…');
        expect(container.getStateText('waitingFirstToken')).toBe('Contacting agent…');
        expect(container.state).toBe('empty');

        // External writes to guarded derived state are ignored
        container.state = 'running';
        expect(container.state).toBe('empty')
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

    test('failed run preserves composer draft and messages, displays one-sentence error, and Try again retries cleanly', async () => {
        const {agent, runs} = createControllableAgent();
        const container     = Neo.create(ChatContainer, {
            appName,
            session: {agent}
        });
        created.push(container);

        const composer = container.getComposer(),
              empty    = container.getEmptyState(),
              list     = container.getList();

        const firstRun = container.getController().send({files: [], text: 'First question'});

        // User starts typing a follow-up while the run is in flight
        composer.draft = {files: [], text: 'Keep this typed follow-up'};

        // Simulate lost connection / rejected run
        runs[0].fail(new Error('Network connection lost. Additional diagnostic details follow.'));
        await firstRun;

        expect(container.state).toBe('failed');
        expect(list.hidden).toBe(false);
        expect(empty.hidden).toBe(false);
        expect(empty.cls).toContain('neo-chat-container-error-banner');
        expect(empty.description).toBe('Network connection lost.');
        expect(empty.actionText).toBe('Try again');
        expect(composer.draft.text).toBe('Keep this typed follow-up');

        // Trigger container-level "Try again" -> immediately enters waitingFirstToken even with old failed message at tail
        const retryPromise = container.getController().retry();

        expect(runs.length).toBe(2);
        expect(container.state).toBe('waitingFirstToken');
        expect(empty.hidden).toBe(true);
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
        expect(empty.hidden).toBe(true);
        expect(composer.draft.text).toBe('Keep this typed follow-up')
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
        expect(container.getSuggestionsContainer().vdom['aria-label']).toBe('Suggested prompts');

        localeProvider.locale = 'de';
        expect(container.getEmptyState().text).toBe('Gespräch starten');
        expect(container.getStateText('waitingFirstToken')).toBe('Denkt nach…');
        expect(container.getSuggestionsContainer().vdom['aria-label']).toBe('Vorgeschlagene Eingaben');

        localeProvider.locale = 'es';
        expect(container.getEmptyState().text).toBe('Iniciar una conversación');
        expect(container.getStateText('waitingFirstToken')).toBe('Pensando…');

        localeProvider.locale = 'fr';
        expect(container.getEmptyState().text).toBe('Démarrer une conversation');
        expect(container.getStateText('waitingFirstToken')).toBe('Réflexion…');

        // Verify all static i18n keys exist in de, es, fr catalogs
        for (const key of Object.keys(ChatContainer.i18n)) {
            expect(de[key], `de missing ${key}`).toBeTruthy();
            expect(es[key], `es missing ${key}`).toBeTruthy();
            expect(fr[key], `fr missing ${key}`).toBeTruthy()
        }
    })
});
