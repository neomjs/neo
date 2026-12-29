import {setup} from '../../setup.mjs';

const appName = 'ChatMessageListUnitTest';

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
import Component          from '../../../../src/component/Base.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import Localization       from '../../../../src/localization/Provider.mjs';
import MessageList        from '../../../../src/chat/MessageList.mjs';
import MessageRows        from '../../../../src/chat/MessageRows.mjs';
import MessagesStore      from '../../../../src/chat/store/Messages.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

class CustomRow extends Component {
    static config = {
        className    : 'ChatMessageListUnitTest.CustomRow',
        expandedParts: null,
        record_      : null
    }

    afterSetRecord(value) {
        let id       = value?.id || '',
            expanded = Boolean(this.expandedParts?.has(id));

        this.text = `${id}:${expanded ? 'open' : 'closed'}`
    }
}

CustomRow = Neo.setupClass(CustomRow);

/**
 * @param {Number} count
 * @param {String} [prefix='msg']
 * @returns {Object[]}
 */
function createMessages(count, prefix='msg') {
    return Array.from({length: count}, (_, i) => ({
        id    : `${prefix}-${i}`,
        parts : [{id: `${prefix}-${i}-p0`, text: `Message ${i}`, type: 'text'}],
        role  : i % 2 === 0 ? 'user' : 'assistant',
        status: 'complete'
    }))
}

test.describe('Neo.chat.MessageList & Neo.chat.MessageRows', () => {
    let created = [];

    test.afterEach(() => {
        for (const inst of created.reverse()) {
            !inst.isDestroyed && inst.destroy()
        }

        created = []
    });

    test('renders keyed children, supports [mergeFrom] customization, and omits runtime configs from toConfig()', () => {
        let store = Neo.create(MessagesStore, {
            data: createMessages(5)
        });
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height            : 400,
            jumpToLatestConfig: {cls: ['custom-jump-btn']},
            listConfig        : {bufferRowRange: 2, estimatedItemHeight: 64},
            store
        });
        created.push(list);

        let rows   = list.getList(),
            button = list.getReference('jumpToLatest');

        expect(rows).toBeInstanceOf(MessageRows);
        expect(rows.bufferRowRange).toBe(2);
        expect(rows.estimatedItemHeight).toBe(64);
        expect(rows.vdom.tag).toBe('ul');
        expect(rows.vdom.role).toBe('log');
        expect(rows.vdom['aria-live']).toBe('off');
        expect(button.cls).toContain('custom-jump-btn');
        expect(button.hidden).toBe(true);
        expect(list.expandedParts).toBeInstanceOf(Set);
        expect(rows.expandedParts).toBe(list.expandedParts);

        // Composite internal children and runtime configs (followEnd_, expandedParts) stay out of toConfig().
        expect(list.getAuthoredItems()).toBeUndefined();

        let blueprint = list.toConfig();

        expect(blueprint.items).toBeUndefined();
        expect(blueprint.followEnd).toBeUndefined();
        expect(blueprint.expandedParts).toBeUndefined()
    });

    test('10,000 messages keep mounted pool bounded and reuse expandedParts across recycled pooled rows', async () => {
        let store = Neo.create(MessagesStore, {
            data: createMessages(10000)
        });
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height    : 400,
            itemConfig: {module: CustomRow},
            listConfig: {bufferRowRange: 3, estimatedItemHeight: 50},
            store
        });
        created.push(list);
        await list.initVnode();

        let rows = list.getList();

        list.expandedParts.add('msg-500');

        await list.scrollToMessage('msg-500');

        let mountedCount = rows.mountedRange[1] - rows.mountedRange[0];

        expect(mountedCount).toBeLessThanOrEqual(20);
        expect(rows.vdom.cn.length).toBe(mountedCount + 2); // top spacer + rows + bottom spacer

        let slot500 = rows.recordSlotMap.get('msg-500');

        expect(slot500).toBeDefined();
        expect(rows.items[slot500].text).toBe('msg-500:open');

        // Scroll far away so msg-500 recycles, then return and verify expandedParts survives intact.
        await list.scrollToMessage('msg-9000');
        expect(rows.recordSlotMap.has('msg-500')).toBe(false);

        await list.scrollToMessage('msg-500');
        let returnedSlot = rows.recordSlotMap.get('msg-500');

        expect(returnedSlot).toBeDefined();
        expect(rows.items[returnedSlot].text).toBe('msg-500:open')
    });

    test('swapping store_ replaces displayed session rows and resets geometry/unseen state cleanly', async () => {
        let storeA = Neo.create(MessagesStore, {data: createMessages(20, 'a')}),
            storeB = Neo.create(MessagesStore, {data: createMessages(3, 'b')});
        created.push(storeA, storeB);

        let list = Neo.create(MessageList, {
            appName,
            height: 300,
            store : storeA
        });
        created.push(list);

        let rows = list.getList();

        await list.scrollToMessage('a-0');
        expect(list.followEnd).toBe(false);

        storeA.add(createMessages(2, 'a-new'));
        expect(rows.unseenCount).toBe(2);

        list.store = storeB;

        expect(rows.store).toBe(storeB);
        expect(rows.unseenCount).toBe(0);
        expect(rows.geometry.count).toBe(3);
        expect(rows.mountedRange).toEqual([0, 3])
    });

    test('distinguishes tail appends from older prepends, fires reachStart once per top visit, and preserves anchor at scrollTop 0', async () => {
        let store = Neo.create(MessagesStore, {data: createMessages(100, 'm')});
        created.push(store);

        let reachStartEvents = [];

        let list = Neo.create(MessageList, {
            appName,
            height    : 300,
            listConfig: {bufferRowRange: 2, estimatedItemHeight: 60},
            listeners : {
                reachStart: data => reachStartEvents.push(data)
            },
            store
        });
        created.push(list);

        let rows = list.getList();

        await list.scrollToMessage('m-0');
        expect(list.followEnd).toBe(false);
        expect(rows.scrollTop).toBe(0);
        expect(rows.anchorRecordId).toBe('m-0');

        // Simulate real browser scroll reaching near top -> fires reachStart once.
        rows.onScrollCapture({
            clientHeight: 300,
            scrollTop   : 20,
            target      : {clientHeight: 300, id: rows.id, scrollHeight: 6000}
        });
        expect(reachStartEvents).toHaveLength(1);
        expect(reachStartEvents[0].component).toBe(list);

        // Prepend 50 older messages at index 0 -> anchor stays on m-0 and unseenCount remains 0.
        let older = createMessages(50, 'old');

        store.insert(0, older);

        expect(rows.unseenCount).toBe(0);
        expect(rows.anchorRecordId).toBe('m-0');
        expect(rows.scrollTop).toBe(50 * 60 + 20);

        // Appending 3 new messages at tail increments unseenCount and updates Jump to latest label.
        store.add(createMessages(3, 'tail'));

        expect(rows.unseenCount).toBe(3);
        expect(list.getReference('jumpToLatest').hidden).toBe(false);
        expect(list.getReference('jumpToLatest').text).toBe('Jump to latest (3 new)');

        await list.scrollToEnd();
        expect(list.followEnd).toBe(true);
        expect(rows.unseenCount).toBe(0);
        expect(list.getReference('jumpToLatest').hidden).toBe(true)
    });

    test('announces finished messages via polite live region without speaking streaming tokens', () => {
        let store = Neo.create(MessagesStore, {data: createMessages(2, 'seed')});
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height: 300,
            store
        });
        created.push(list);

        let announcer = list.getReference('announcer');

        expect(announcer.text || '').toBe('');

        // Add streaming message and append 5 token updates -> announcer must remain silent.
        let [streaming] = store.add({
            id    : 'stream-1',
            parts : [{id: 'p1', text: 'Hel', type: 'text'}],
            role  : 'assistant',
            status: 'streaming'
        });

        expect(announcer.text || '').toBe('');

        streaming.set({parts: [{id: 'p1', text: 'Hello world', type: 'text'}]});
        expect(announcer.text || '').toBe('');

        // Mark message complete -> announcer speaks the finished message once.
        streaming.set({status: 'complete'});
        expect(announcer.text).toBe('assistant: Hello world')
    });

    test('updates localized button and aria-label copy live via locale provider', async () => {
        let localeProvider = Neo.create(Localization, {
            appName,
            catalogs: {
                de: {
                    'neo.chat.messageList.ariaLabel'        : 'Nachrichtenverlauf',
                    'neo.chat.messageList.jumpToLatest'     : 'Zum Neuesten springen',
                    'neo.chat.messageList.jumpToLatestCount': {
                        one  : 'Zum Neuesten springen ({count} neu)',
                        other: 'Zum Neuesten springen ({count} neu)'
                    }
                }
            },
            locale: 'en'
        });
        created.push(localeProvider);

        let store = Neo.create(MessagesStore, {data: createMessages(10)});
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height        : 200,
            localeProvider,
            store
        });
        created.push(list);

        await list.scrollToMessage('msg-0');
        store.add(createMessages(2, 'extra'));

        expect(list.getReference('jumpToLatest').text).toBe('Jump to latest (2 new)');
        expect(list.getList().vdom['aria-label']).toBe('Conversation messages');

        localeProvider.locale = 'de';

        expect(list.getReference('jumpToLatest').text).toBe('Zum Neuesten springen (2 neu)');
        expect(list.getList().vdom['aria-label']).toBe('Nachrichtenverlauf')
    })
});
