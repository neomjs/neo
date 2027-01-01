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
import MessageView        from '../../../../src/chat/MessageView.mjs';
import MessagesStore      from '../../../../src/chat/store/Messages.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import {isDescriptor}     from '../../../../src/core/ConfigSymbols.mjs';

class CustomRow extends Component {
    static config = {
        className    : 'ChatMessageListUnitTest.CustomRow',
        expandedParts: null,
        record_      : {
            [isDescriptor]: true,
            isEqual       : () => false,
            value         : null
        }
    }

    updateCount = 0

    afterSetRecord(value) {
        let id       = value?.id || '',
            expanded = Boolean(this.expandedParts?.has(id)),
            body     = value?.parts?.[0]?.text || '';

        this.updateCount++;
        this.text = `${id}:${expanded ? 'open' : 'closed'}:${body}`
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

    test('renders keyed children and supports [mergeFrom] customization', () => {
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
        expect(rows.expandedParts).toBe(list.expandedParts)
    });

    test('beforeSetStore instantiates config objects and Store classes, owning lifecycle without destroying caller stores', () => {
        let list = Neo.create(MessageList, {
            appName,
            height: 300,
            store : {
                data  : createMessages(4, 'cfg'),
                module: MessagesStore
            }
        });
        created.push(list);

        let ownedStore1 = list.store;

        expect(ownedStore1).toBeInstanceOf(MessagesStore);
        expect(ownedStore1.count).toBe(4);
        expect(list.getList().store).toBe(ownedStore1);

        // Replace with a Store class -> destroys first owned store and constructs the new one
        list.store = MessagesStore;
        let ownedStore2 = list.store;

        expect(ownedStore1.isDestroyed).toBe(true);
        expect(ownedStore2).toBeInstanceOf(MessagesStore);
        expect(ownedStore2.isDestroyed).toBeFalsy();

        // Replace with caller-owned Store instance -> destroys ownedStore2, preserves external store on destroy
        let externalStore = Neo.create(MessagesStore, {data: createMessages(2, 'ext')});
        created.push(externalStore);

        list.store = externalStore;
        expect(ownedStore2.isDestroyed).toBe(true);

        list.destroy();
        expect(externalStore.isDestroyed).toBeFalsy();

        // Destroying a list that still owns its store destroys that owned store
        let listWithOwned = Neo.create(MessageList, {
            appName,
            height: 300,
            store : {
                data  : createMessages(2, 'own'),
                module: MessagesStore
            }
        });
        let ownedStore3 = listWithOwned.store;

        listWithOwned.destroy();
        expect(ownedStore3.isDestroyed).toBe(true)
    });

    test('10,000 messages keep mounted pool bounded, preserve staying slots by key, and reuse expandedParts across recycling', async () => {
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

        let slot500    = rows.recordSlotMap.get('msg-500'),
            slotId500  = rows.getSlotId(slot500),
            comp500    = rows.items[slot500],
            updates500 = comp500.updateCount;

        expect(slot500).toBeDefined();
        expect(comp500.text).toBe('msg-500:open:Message 500');

        // Shift the mounted range slightly while msg-500 stays mounted -> keeps exact same slot, stamped id, and zero re-binds
        let nextTop = rows.scrollTop + 200;

        rows.onScrollCapture({
            clientHeight: 400,
            scrollTop   : nextTop,
            target      : {clientHeight: 400, id: rows.id, scrollHeight: 500000}
        });

        expect(rows.recordSlotMap.get('msg-500')).toBe(slot500);
        expect(rows.getSlotId(slot500)).toBe(slotId500);
        expect(rows.items[slot500]).toBe(comp500);
        expect(comp500.updateCount).toBe(updates500);

        // Scroll far away so msg-500 recycles, then return -> slot gets a fresh stamped id and expandedParts survives
        await list.scrollToMessage('msg-9000');
        expect(rows.recordSlotMap.has('msg-500')).toBe(false);

        await list.scrollToMessage('msg-500');
        let returnedSlot = rows.recordSlotMap.get('msg-500');

        expect(returnedSlot).toBeDefined();
        expect(rows.getSlotId(returnedSlot)).not.toBe(slotId500);
        expect(rows.items[returnedSlot].text).toBe('msg-500:open:Message 500')
    });

    test('redraws only what changed: single-card token update skips list update, small scroll skips createItems, and plain row div keeps stable id', async () => {
        let store = Neo.create(MessagesStore, {data: createMessages(100, 'tok')});
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height    : 300,
            itemConfig: {module: CustomRow},
            listConfig: {bufferRowRange: 2, estimatedItemHeight: 60},
            store
        });
        created.push(list);
        await list.initVnode();

        let rows = list.getList();

        await list.scrollToMessage('tok-50');

        let slot50      = rows.recordSlotMap.get('tok-50'),
            slot51      = rows.recordSlotMap.get('tok-51'),
            comp50      = rows.items[slot50],
            comp51      = rows.items[slot51],
            updates50   = comp50.updateCount,
            updates51   = comp51.updateCount,
            listUpdates = 0,
            origUpdate  = rows.update.bind(rows);

        rows.update = (...args) => {
            listUpdates++;
            return origUpdate(...args)
        };

        // Mutating tok-50 updates ONLY comp50 without triggering a whole-list update or touching sibling comp51
        store.get('tok-50').set({parts: [{id: 'tok-50-p0', text: 'Streamed token', type: 'text'}]});

        expect(comp50.updateCount).toBe(updates50 + 1);
        expect(comp50.text).toBe('tok-50:closed:Streamed token');
        expect(comp51.updateCount).toBe(updates51);
        expect(listUpdates).toBe(0);

        // A 3 px scroll that leaves mountedRange unchanged skips createItems() and emits 0 list updates
        await rows.createItems();

        let createItemsCalls = 0,
            origCreateItems  = rows.createItems.bind(rows);

        listUpdates = 0;

        rows.createItems = (...args) => {
            createItemsCalls++;
            return origCreateItems(...args)
        };

        let totalHeight = rows.geometry.totalHeight;

        rows.onScrollCapture({
            clientHeight: rows.viewportHeight,
            scrollTop   : rows.scrollTop + 3,
            target      : {clientHeight: rows.viewportHeight, id: rows.id, scrollHeight: totalHeight}
        });

        expect(createItemsCalls).toBe(0);
        expect(listUpdates).toBe(0);

        // Plain-text list gives every row's inner div a stable stamped id
        let plainList = Neo.create(MessageList, {
            appName,
            height: 300,
            store : {data: createMessages(5, 'plain'), module: MessagesStore}
        });
        created.push(plainList);

        let plainRows = plainList.getList(),
            firstLi   = plainRows.getVdomRoot().cn[1];

        expect(firstLi.cn[0].id).toBe(`${firstLi.id}__text`)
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
        expect(list.getReference('announcer').text).toBe('Assistant: Message 1');

        list.store = storeB;

        expect(list.getReference('announcer').text).toBe('');
        expect(rows.store).toBe(storeB);
        expect(rows.unseenCount).toBe(0);
        expect(rows.geometry.count).toBe(3);
        expect(rows.mountedRange).toEqual([0, 3])
    });

    test('distinguishes tail appends from older prepends, fires reachStart on scroll/keyboard/short conversations, and preserves anchor at scrollTop 0', async () => {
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

        // Keyboard Home reaches top and fires reachStart again (re-armed after prepend)
        await rows.focusMessage(0);
        expect(reachStartEvents).toHaveLength(2);

        // Appending 3 new messages at tail increments unseenCount and updates Jump to latest label.
        store.add(createMessages(3, 'tail'));

        expect(rows.unseenCount).toBe(3);
        expect(list.getReference('jumpToLatest').hidden).toBe(false);
        expect(list.getReference('jumpToLatest').text).toBe('Jump to latest (3 new)');

        await list.scrollToEnd();
        expect(list.followEnd).toBe(true);
        expect(rows.unseenCount).toBe(0);
        expect(list.getReference('jumpToLatest').hidden).toBe(true);

        // Conversation shorter than the viewport fires reachStart automatically on load
        let shortEvents = [],
            shortList   = Neo.create(MessageList, {
                appName,
                height    : 400,
                listConfig: {estimatedItemHeight: 60},
                listeners : {
                    reachStart: data => shortEvents.push(data)
                },
                store: {data: createMessages(2, 'short'), module: MessagesStore}
            });
        created.push(shortList);

        await shortList.getList().onStoreLoad();
        expect(shortEvents.length).toBeGreaterThanOrEqual(1)
    });

    test('announces finished messages via polite live region with localized role labels without speaking streaming tokens', () => {
        let localeProvider = Neo.create(Localization, {
            appName,
            catalogs: {
                de: {
                    'neo.chat.messageView.role.assistant': 'Assistent',
                    'neo.chat.messageView.role.user'     : 'Sie'
                }
            },
            locale: 'en'
        });
        created.push(localeProvider);

        let store = Neo.create(MessagesStore, {data: createMessages(2, 'seed')});
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height: 300,
            localeProvider,
            store
        });
        created.push(list);

        let announcer = list.getReference('announcer');

        expect(announcer.text || '').toBe('');

        // Add streaming message and append token updates -> announcer must remain silent.
        let [streaming] = store.add({
            id    : 'stream-1',
            parts : [{id: 'p1', text: 'Hel', type: 'text'}],
            role  : 'assistant',
            status: 'streaming'
        });

        expect(announcer.text || '').toBe('');

        streaming.set({parts: [{id: 'p1', text: 'Hello world', type: 'text'}]});
        expect(announcer.text || '').toBe('');

        // Mark message complete -> announcer speaks localized role label + finished text once.
        streaming.set({status: 'complete'});
        expect(announcer.text).toBe('Assistant: Hello world');

        // German locale uses localized MessageView role label ("Assistent: Guten Tag")
        localeProvider.locale = 'de';

        let [germanStreaming] = store.add({
            id    : 'stream-de',
            parts : [{id: 'p2', text: 'Guten Tag', type: 'text'}],
            role  : 'assistant',
            status: 'streaming'
        });

        germanStreaming.set({status: 'complete'});
        expect(announcer.text).toBe('Assistent: Guten Tag')
    });

    test('each list cancels a pending repeat on Store change, a newer answer or teardown', async () => {
        let store  = Neo.create(MessagesStore),
            first  = Neo.create(MessageList, {appName, store}),
            second = Neo.create(MessageList, {appName, store}),
            left   = first.getReference('announcer'),
            right  = second.getReference('announcer'),
            reply  = (id, text) => ({id, parts: [{text, type: 'text'}], role: 'assistant', status: 'complete'}),
            clear  = Promise.withResolvers();

        created.push(store, first, second);
        await first.initVnode();
        await second.initVnode();

        // Hold only the render acknowledgement so both lists receive the same real Store events.
        for (const announcer of [left, right]) {
            announcer.mounted       = true;
            announcer.promiseUpdate = () => clear.promise
        }

        store.add(reply('one', 'Hello'));
        expect(left.text).toBe('Assistant: Hello');
        expect(right.text).toBe('Assistant: Hello');
        store.add(reply('two', 'Hello'));
        expect(right.text).toBe('');
        first.store = {module: MessagesStore, data: [reply('history', 'Earlier')]};
        clear.resolve();
        await clear.promise;
        expect(left.text).toBe('');
        expect(right.text).toBe('Assistant: Hello');

        clear = Promise.withResolvers();
        store.add(reply('three', 'Hello'));
        store.add(reply('four', 'Newer'));
        clear.resolve();
        await clear.promise;
        expect(right.text).toBe('Assistant: Newer');

        clear = Promise.withResolvers();
        store.add(reply('five', 'Newer'));
        second.destroy();
        clear.resolve();
        await clear.promise;
        expect(right.text).toBe('')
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
    });

    test('onFocusChange tracks focused nested controls, spares them from inert, and moves focus to list root on slot eviction', async () => {
        let store = Neo.create(MessagesStore, {data: createMessages(60)});
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height: 240,
            store
        });
        created.push(list);

        let rows         = list.getList(),
            focusedCalls = [],
            origFocus    = Neo.main?.DomAccess?.focus;

        rows.mounted       = true;
        rows.promiseUpdate = () => Promise.resolve();

        if (!Neo.main) Neo.main = {};
        if (!Neo.main.DomAccess) Neo.main.DomAccess = {};
        Neo.main.DomAccess.focus = opts => {
            focusedCalls.push(opts);
            return Promise.resolve()
        };

        try {
            await rows.scrollToMessage('msg-10');

            let slot10   = rows.recordSlotMap.get('msg-10'),
                slotId10 = rows.getSlotId(slot10);

            // Simulate Neo.manager.Focus reporting focus on a nested Copy button inside msg-10
            rows.onFocusChange({path: [{id: 'nested-copy-btn'}, {id: slotId10}, {id: rows.id}]});

            // Scroll 200 px down so msg-10 sits in the offscreen buffer while still mounted -> spared from inert
            rows.scrollTop = rows.geometry.offsetAt(13);
            await rows.syncRovingTabIndex();

            let row10Node = rows.getVdomRoot().cn.find(node => node?.data?.recordId === 'msg-10');

            expect(row10Node).toBeTruthy();
            expect(row10Node.inert).toBeUndefined();

            // Jump far away so msg-10 leaves the mounted pool -> focus moves to list root with preventScroll
            rows.vnodeInitialized = true;
            rows.scrollTop        = rows.geometry.offsetAt(50);
            await rows.createItems();

            expect(focusedCalls.some(call => call.id === rows.id && call.preventScroll === true)).toBe(true);

            // Focus leaving the list clears tracked focused record
            rows.onFocusChange({oldPath: [{id: rows.id}]});
            await rows.syncRovingTabIndex();
            expect(rows.vdom.tabIndex).toBe(-1)
        } finally {
            if (origFocus) Neo.main.DomAccess.focus = origFocus;
            else delete Neo.main.DomAccess.focus
        }
    });

    test('follows Store#updateKey in slot map, VDOM, expandedParts, and ignores replaced stores', async () => {
        let store = Neo.create(MessagesStore, {
            data: [
                {id: 'user-1', parts: [{text: 'Hi', type: 'text'}], role: 'user', status: 'complete'},
                {id: 'r-tmp', parts: [{id: 'p-1', startedAt: 1, text: 'Thinking...', type: 'reasoning'}], role: 'assistant', status: 'streaming'}
            ]
        });
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height    : 400,
            itemConfig: {module: MessageView},
            listConfig: {estimatedItemHeight: 60},
            store
        });
        created.push(list);

        let rows = list.getList();

        await rows.createItems();
        expect(rows.recordSlotMap.has('r-tmp')).toBe(true);

        // Mark a reasoning card expanded before its canonical id changes.
        let oldExpandedKey = JSON.stringify(['r-tmp', 'p-1']),
            newExpandedKey = JSON.stringify(['msg-final', 'p-1']);

        list.expandedParts.add(oldExpandedKey);

        let record = store.get('r-tmp');

        store.updateKey(record, 'msg-final');
        expect(rows.recordSlotMap.has('r-tmp')).toBe(false);
        expect(rows.recordSlotMap.has('msg-final')).toBe(true);
        expect(list.expandedParts.has(oldExpandedKey)).toBe(false);
        expect(list.expandedParts.has(newExpandedKey)).toBe(true);

        let slot = rows.recordSlotMap.get('msg-final');

        expect(rows.slotRecordIds[slot]).toBe('msg-final');

        let rowNode = rows.getVdomRoot().cn.find(node => node?.data?.poolIndex === slot);

        expect(rowNode.data.recordId).toBe('msg-final');

        // Replacing the store detaches listeners from the old store.
        let nextStore = Neo.create(MessagesStore, {
            data: [{id: 'other-1', parts: [{text: 'Next', type: 'text'}], role: 'user', status: 'complete'}]
        });
        created.push(nextStore);
        list.store = nextStore;
        await rows.createItems();

        store.updateKey(record, 'msg-stale');
        expect(rows.recordSlotMap.has('msg-stale')).toBe(false);
        expect(rows.recordSlotMap.has('other-1')).toBe(true)
    });

    test('toggling a mounted reasoning card after Store#updateKey before any parts update stores the new key', async () => {
        let store = Neo.create(MessagesStore, {
            data: [
                {id: 'r-tmp', parts: [{id: 'p-1', startedAt: 1, text: 'Thinking...', type: 'reasoning'}], role: 'assistant', status: 'streaming'}
            ]
        });
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height    : 400,
            itemConfig: {module: MessageView},
            listConfig: {estimatedItemHeight: 60},
            store
        });
        created.push(list);

        let rows = list.getList();

        await rows.createItems();

        let slot      = rows.recordSlotMap.get('r-tmp'),
            view      = rows.items[slot],
            reasoning = view.getPartsContainer().items[0],
            record    = store.get('r-tmp');

        // Rename record key without any subsequent parts update.
        store.updateKey(record, 'msg-final');

        // Open card -> must record under msg-final, not stale r-tmp.
        reasoning.onToggleClick();
        expect(list.expandedParts.has(JSON.stringify(['msg-final', 'p-1']))).toBe(true);
        expect(list.expandedParts.has(JSON.stringify(['r-tmp', 'p-1']))).toBe(false);

        // Close card -> must remove msg-final.
        reasoning.onToggleClick();
        expect(list.expandedParts.has(JSON.stringify(['msg-final', 'p-1']))).toBe(false);

        // Reverse path: open BEFORE updateKey, then close as the first toggle AFTER updateKey (no parts update).
        reasoning.onToggleClick();
        expect(list.expandedParts.has(JSON.stringify(['msg-final', 'p-1']))).toBe(true);

        store.updateKey(record, 'msg-final-2');
        expect(list.expandedParts.has(JSON.stringify(['msg-final-2', 'p-1']))).toBe(true);

        reasoning.onToggleClick();
        expect(list.expandedParts.has(JSON.stringify(['msg-final-2', 'p-1']))).toBe(false)
    });

    test('AC-3 & AC-5: offscreen updateKey keeps mounted pool unchanged, migrates expandedParts, and mounted focus survives updateKey + rebuild', async () => {
        let data = createMessages(40, 'msg');

        data[0].parts = [{id: 'p-off', startedAt: 1, text: 'Offscreen thinking', type: 'reasoning'}];

        let store = Neo.create(MessagesStore, {data});
        created.push(store);

        let list = Neo.create(MessageList, {
            appName,
            height    : 300,
            listConfig: {estimatedItemHeight: 60},
            store
        });
        created.push(list);

        let rows = list.getList();

        await rows.createItems();

        // Offscreen record msg-0 is not mounted while pinned at the end of 40 messages.
        expect(rows.recordSlotMap.has('msg-0')).toBe(false);
        list.expandedParts.add(JSON.stringify(['msg-0', 'p-off']));

        let mountedBefore = rows.recordSlotMap.size;

        store.updateKey(store.get('msg-0'), 'msg-0-final');
        expect(rows.recordSlotMap.size).toBe(mountedBefore);
        expect(rows.recordSlotMap.has('msg-0-final')).toBe(false);
        expect(list.expandedParts.has(JSON.stringify(['msg-0', 'p-off']))).toBe(false);
        expect(list.expandedParts.has(JSON.stringify(['msg-0-final', 'p-off']))).toBe(true);

        // Mounted focus survives Store#updateKey and a subsequent createItems() rebuild (e.g. resize).
        let lastKey    = 'msg-39',
            lastSlot   = rows.recordSlotMap.get(lastKey),
            slotId     = rows.getSlotId(lastSlot),
            focusCalls = [],
            origFocus  = Neo.main?.DomAccess?.focus;

        if (!Neo.main) Neo.main = {};
        if (!Neo.main.DomAccess) Neo.main.DomAccess = {};
        Neo.main.DomAccess.focus = opts => { focusCalls.push(opts); return Promise.resolve() };

        try {
            rows.mounted          = true;
            rows.promiseUpdate    = () => Promise.resolve();
            rows.vnodeInitialized = true;
            rows.onFocusChange({path: [{id: 'reasoning-btn'}, {id: slotId}, {id: rows.id}]});
            store.updateKey(store.get(lastKey), 'msg-39-final');
            await rows.createItems();

            // Focus must NOT fall back to list root because #focusedRecordId followed msg-39 -> msg-39-final.
            expect(focusCalls.some(call => call.id === rows.id)).toBe(false);
            expect(rows.recordSlotMap.has('msg-39-final')).toBe(true)
        } finally {
            if (origFocus) Neo.main.DomAccess.focus = origFocus;
            else delete Neo.main.DomAccess.focus
        }
    });

    test('store swaps remember each conversation expandedParts and failure history, default unseen stores, clear on null, adopt configured entries on late first bind, and keep two views independent', () => {
        let storeA = Neo.create(MessagesStore, {data: createMessages(2, 'm')}),
            storeB = Neo.create(MessagesStore, {data: createMessages(2, 'm')});
        created.push(storeA, storeB);

        let doneKey = JSON.stringify(['m-0', 'p-done']),
            failKey = JSON.stringify(['m-0', 'p-fail']),
            reasonKey = JSON.stringify(['m-0', 'p-reason']),
            initial   = new Set([doneKey]);

        let list = Neo.create(MessageList, {
            appName,
            expandedParts: initial,
            height       : 300,
            store        : storeA
        });
        created.push(list);

        let autoOpened = () => MessageView.autoOpenedByExpandedParts.get(list.expandedParts);

        // First bind adopts configured entries and keeps the configured Set identity
        expect(list.expandedParts).toBe(initial);
        expect(list.expandedParts.has(doneKey)).toBe(true);
        expect(autoOpened()).toEqual(new Set());

        // User choices in A: keep done open, manually closed failure, reasoning open
        list.expandedParts.add(reasonKey);
        autoOpened().add(failKey);

        list.store = storeB;

        // First visit to an unseen store starts fresh: no leaked choices and its failure history is unrecorded
        expect(list.expandedParts.size).toBe(0);
        expect(autoOpened().size).toBe(0);

        // Opposite choices in B
        list.expandedParts.add(failKey);
        autoOpened().add(failKey);
        list.expandedParts.add(reasonKey);

        list.store = storeA;
        expect([...list.expandedParts].sort()).toEqual([doneKey, reasonKey].sort());
        expect([...autoOpened()]).toEqual([failKey]);

        // A -> null -> unseen store -> A: the null transition leaves no old choices, a new store starts fresh,
        // and returning to A restores A's remembered choices
        let storeC = Neo.create(MessagesStore, {data: createMessages(2, 'm')});
        created.push(storeC);

        list.store = null;
        expect(list.expandedParts.size).toBe(0);
        expect(autoOpened().size).toBe(0);

        list.store = storeC;
        expect(list.expandedParts.size).toBe(0);
        expect(autoOpened().size).toBe(0);

        list.store = storeB;
        expect([...list.expandedParts].sort()).toEqual([failKey, reasonKey].sort());
        expect([...autoOpened()]).toEqual([failKey]);

        list.store = storeA;
        expect([...list.expandedParts].sort()).toEqual([doneKey, reasonKey].sort());
        expect([...autoOpened()]).toEqual([failKey]);

        // Delayed first bind after construction still adopts configured entries
        let late = Neo.create(MessageList, {
            appName,
            expandedParts: new Set([reasonKey]),
            height       : 200
        });
        created.push(late);
        late.store = storeA;
        expect(late.expandedParts.has(reasonKey)).toBe(true);

        // Two views of the same store keep independent choices across swaps
        let view2 = Neo.create(MessageList, {
            appName,
            height: 200,
            store : storeA
        });
        created.push(view2);

        list.expandedParts.clear();
        view2.expandedParts.add(failKey);
        list.store = storeB;
        view2.store = storeB;
        list.store = storeA;
        view2.store = storeA;

        expect(list.expandedParts.size).toBe(0);
        expect(view2.expandedParts.has(failKey)).toBe(true)
    })
});
