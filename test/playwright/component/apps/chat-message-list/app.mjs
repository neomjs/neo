import Base          from '../../../../../src/core/Base.mjs';
import Button        from '../../../../../src/button/Base.mjs';
import MessageList   from '../../../../../src/chat/MessageList.mjs';
import MessageView   from '../../../../../src/chat/MessageView.mjs';
import MessagesStore from '../../../../../src/chat/store/Messages.mjs';
import Viewport      from '../../../../../src/container/Viewport.mjs';

/**
 * Generates deterministic multi-line messages spanning 1 to 200 lines so real DOM heights vary dramatically.
 * @param {Number} count
 * @param {String} [prefix='msg']
 * @param {Boolean} [tallOverride=false]
 * @returns {Object[]}
 */
function buildMessages(count, prefix='msg', tallOverride=false) {
    return Array.from({length: count}, (_, i) => {
        let lineCount = tallOverride
            ? (i % 2 === 0 ? 12 : 2)
            : (i % 50 === 0 ? 200 : (i % 7 === 0 ? 14 : (i % 3 === 0 ? 4 : 1)));
        let lines = Array.from({length: lineCount}, (_, l) => `${prefix}-${i} line ${l + 1} — deterministic wrapping copy for viewport width checks.`);

        return {
            id    : `${prefix}-${i}`,
            parts : [{id: `${prefix}-${i}-p0`, text: lines.join('\n'), type: 'text'}],
            role  : i % 2 === 0 ? 'user' : 'assistant',
            status: 'complete'
        }
    })
}

class HarnessViewport extends Viewport {
    static config = {
        className: 'ChatMessageListTestApp.Viewport',
        id       : 'chat-message-list-test-viewport',
        layout   : {ntype: 'vbox'},
        theme    : 'neo-theme-neo-light'
    }

    reachStartCount = 0

    construct(config) {
        super.construct(config);

        let me     = this,
            search = Neo.windowConfigs?.[me.windowId]?.url?.search || Neo.config?.url?.search || '',
            params = new URLSearchParams(search),
            mode   = params.get('mode') || 'plain',
            count  = mode === 'short' ? 3 : 10000,
            store  = Neo.create(MessagesStore, {
                data: buildMessages(count)
            });

        me.messageStore = store;

        me.items = [{
            id    : 'before-list-btn',
            module: Button,
            text  : 'Before list'
        }, {
            height    : 500,
            id        : 'chat-message-list-under-test',
            itemConfig: mode === 'messageView' ? {module: MessageView} : null,
            listConfig: {
                bufferRowRange     : 4,
                estimatedItemHeight: mode === 'messageView' ? 96 : 64,
                id                 : 'chat-message-rows-under-test'
            },
            listeners : {
                reachStart: () => {
                    me.reachStartCount++
                }
            },
            module: MessageList,
            store,
            width : 720
        }]
    }

    appendStreamingToken(count=1) {
        let store  = this.messageStore,
            record = store.getAt(store.count - 1);

        if (!record) {
            return 0
        }

        let currentText = record.parts?.[0]?.text || '',
            extra       = [];

        for (let i = 0; i < count; i++) {
            extra.push(`streamed-line-${Date.now()}-${i}`)
        }

        record.set({
            parts : [{id: `${record.id}-p0`, text: `${currentText}\n${extra.join('\n')}`, type: 'text'}],
            status: 'streaming'
        });

        return store.count
    }

    finishLastMessage() {
        let store  = this.messageStore,
            record = store.getAt(store.count - 1);

        record?.set({status: 'complete'});
        return record?.id || null
    }

    prependOlderBatch(count=50) {
        let older = buildMessages(count, `older-${Date.now()}`, true);

        this.messageStore.insert(0, older);
        return this.messageStore.count
    }

    appendNewMessages(count=2) {
        let added = buildMessages(count, `new-${Date.now()}`, false);

        this.messageStore.add(added);
        return this.messageStore.count
    }

    setContainerWidth(width) {
        let list = Neo.getComponent('chat-message-list-under-test');

        list.width = width;
        return list.width
    }
}

HarnessViewport = Neo.setupClass(HarnessViewport);

class HarnessApi extends Base {
    static config = {
        className: 'ChatMessageListTestApp.HarnessApi',
        remote   : {
            main: [
                'appendNewMessages',
                'appendStreamingToken',
                'finishLastMessage',
                'getReachStartCount',
                'prependOlderBatch',
                'scrollToEnd',
                'scrollToMessage',
                'setContainerWidth'
            ]
        },
        singleton: true
    }

    appendNewMessages({count=2}={}) {
        return Neo.getComponent('chat-message-list-test-viewport')?.appendNewMessages(count)
    }

    appendStreamingToken({count=1}={}) {
        return Neo.getComponent('chat-message-list-test-viewport')?.appendStreamingToken(count)
    }

    finishLastMessage() {
        return Neo.getComponent('chat-message-list-test-viewport')?.finishLastMessage()
    }

    getReachStartCount() {
        return Neo.getComponent('chat-message-list-test-viewport')?.reachStartCount || 0
    }

    prependOlderBatch({count=50}={}) {
        return Neo.getComponent('chat-message-list-test-viewport')?.prependOlderBatch(count)
    }

    scrollToEnd() {
        return Neo.getComponent('chat-message-list-under-test')?.scrollToEnd()
    }

    scrollToMessage({id}={}) {
        return Neo.getComponent('chat-message-list-under-test')?.scrollToMessage(id)
    }

    setContainerWidth({width}={}) {
        return Neo.getComponent('chat-message-list-test-viewport')?.setContainerWidth(width)
    }
}

HarnessApi = Neo.setupClass(HarnessApi);

export const onStart = () => Neo.app({
    mainView: HarnessViewport,
    name    : 'ChatMessageListTestApp'
});
