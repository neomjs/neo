import {setup} from '../../setup.mjs';

const appName = 'ChatMessageViewTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Catalog        from '../../../../src/localization/Catalog.mjs';
import LocaleProvider from '../../../../src/localization/Provider.mjs';
import MessageModel   from '../../../../src/chat/model/Message.mjs';
import MessagesStore  from '../../../../src/chat/store/Messages.mjs';
import MessageView    from '../../../../src/chat/MessageView.mjs';
import ReasoningPart  from '../../../../src/chat/part/Reasoning.mjs';
import TextPart       from '../../../../src/chat/part/Text.mjs';
import ToolCallPart   from '../../../../src/chat/part/ToolCall.mjs';
import UnknownPart    from '../../../../src/chat/part/Unknown.mjs';

class BookingPart extends Component {
    static config = {
        className: 'ChatMessageViewTest.BookingPart',
        ntype    : 'test-chat-booking-part',
        baseCls  : ['neo-test-booking-part'],
        part_    : null,
        record   : null
    }

    afterSetPart(value) {
        this.text = value ? `Booking ${value.code} (${value.hotel})` : ''
    }
}

Neo.setupClass(BookingPart);

class CaptionCardPart extends Component {
    static config = {
        className: 'ChatMessageViewTest.CaptionCardPart',
        ntype    : 'test-chat-caption-card-part',
        baseCls  : ['neo-test-caption-card-part'],
        caption_ : 'Default caption',
        part_    : null,
        record   : null
    }

    afterSetCaption() {
        this.syncText()
    }

    afterSetPart() {
        this.syncText()
    }

    syncText() {
        this.text = `${this.caption}: ${this.part?.label ?? ''}`
    }
}

Neo.setupClass(CaptionCardPart);

/**
 * Helper to collect all text strings inside a VDOM subtree.
 * @param {Object|null} node
 * @returns {String}
 */
function collectVdomText(node) {
    if (!node) {
        return ''
    }

    let out = typeof node.text === 'string' ? node.text : '';

    if (Array.isArray(node.cn)) {
        for (const child of node.cn) {
            out += collectVdomText(child)
        }
    }

    return out
}

/**
 * @summary Unit tests for Neo.chat.MessageView, Neo.chat.part.Text, and Neo.chat.part.Unknown.
 */
test.describe('Neo.chat.MessageView', () => {
    let view;

    test.afterEach(() => {
        view?.destroy();
        view = null
    });

    test('AC-1: streaming growth on the last part updates only that part child (0 updates on untouched siblings)', () => {
        const part0  = {id: 'r-1', text: 'Thinking through the request', type: 'reasoning'},
              part1  = {id: 't-1', text: 'Checking your flight options.', type: 'text'},
              part2  = {id: 'tc-1', name: 'search_flights', status: 'done', type: 'toolCall'},
              part3  = {id: 't-2', text: 'Draft answer', type: 'text'},
              record = {
                  createdAt: '2026-12-29T10:15:00.000Z',
                  id       : 'msg-1',
                  parts    : [part0, part1, part2, part3],
                  role     : 'assistant',
                  status   : 'streaming'
              };

        view = Neo.create(MessageView, {appName, record});

        const partsContainer = view.getPartsContainer(),
              children       = [...partsContainer.items];

        expect(children).toHaveLength(4);
        expect(children[0]).toBeInstanceOf(ReasoningPart);
        expect(children[1]).toBeInstanceOf(TextPart);
        expect(children[2]).toBeInstanceOf(ToolCallPart);
        expect(children[3]).toBeInstanceOf(TextPart);

        const counters = children.map(child => {
            const count        = {afterSetPart: 0, update: 0, updateVdom: 0},
                  origAfterSet = child.afterSetPart.bind(child),
                  origUpdate   = child.update.bind(child),
                  origUpdVdom  = child.updateVdom.bind(child);

            child.afterSetPart = (...args) => {
                count.afterSetPart++;
                return origAfterSet(...args)
            };
            child.update = (...args) => {
                count.update++;
                return origUpdate(...args)
            };
            child.updateVdom = (...args) => {
                count.updateVdom++;
                return origUpdVdom(...args)
            };

            return count
        });

        let   containerUpdateCalls = 0;
        const origContainerUpdate  = partsContainer.update.bind(partsContainer);

        partsContainer.update = (...args) => {
            containerUpdateCalls++;
            return origContainerUpdate(...args)
        };

        // Grow only the last text part, preserving === identity on parts 0, 1, 2
        record.parts = [part0, part1, part2, {...part3, text: 'Draft answer with streamed continuation.'}];
        view.record  = record;

        expect(partsContainer.items).toHaveLength(4);
        expect(partsContainer.items[0]).toBe(children[0]);
        expect(partsContainer.items[1]).toBe(children[1]);
        expect(partsContainer.items[2]).toBe(children[2]);
        expect(partsContainer.items[3]).toBe(children[3]);

        // Strictly zero work on untouched parts 0, 1, 2 and zero structural updates on parts container
        expect(counters[0]).toEqual({afterSetPart: 0, update: 0, updateVdom: 0});
        expect(counters[1]).toEqual({afterSetPart: 0, update: 0, updateVdom: 0});
        expect(counters[2]).toEqual({afterSetPart: 0, update: 0, updateVdom: 0});
        expect(containerUpdateCalls).toBe(0);

        // Only child 3 updated
        expect(counters[3].afterSetPart).toBe(1);
        expect(counters[3].update).toBeGreaterThanOrEqual(1);
        expect(children[3].value).toBe('Draft answer with streamed continuation.');

        // Also verify immutable record snapshot updates for the same message ID skip untouched parts
        const clonedPart3 = {...part3, text: 'Draft answer with streamed continuation and final sentence.'};
        view.record       = {...record, parts: [part0, part1, part2, clonedPart3]};

        expect(counters[0]).toEqual({afterSetPart: 0, update: 0, updateVdom: 0});
        expect(counters[1]).toEqual({afterSetPart: 0, update: 0, updateVdom: 0});
        expect(counters[2]).toEqual({afterSetPart: 0, update: 0, updateVdom: 0});
        expect(containerUpdateCalls).toBe(0);
        expect(counters[3].afterSetPart).toBe(2);
        expect(children[3].value).toBe('Draft answer with streamed continuation and final sentence.')
    });

    test('AC-2: pooled row swap reuses same-type children in place, replaces mismatched slots, and destroys surplus children', () => {
        const recordA = {
            id   : 'msg-a',
            parts: [
                {text: 'First text', type: 'text'},
                {id: 'tc-1', name: 'lookup', type: 'toolCall'},
                {text: 'Trailing text', type: 'text'},
                {id: 'tc-2', name: 'save', type: 'toolCall'}
            ],
            role  : 'assistant',
            status: 'complete'
        };

        view = Neo.create(MessageView, {appName, record: recordA});

        const partsContainer   = view.getPartsContainer(),
              [c0, c1, c2, c3] = partsContainer.items;

        expect(partsContainer.items).toHaveLength(4);

        // Swap to shorter record with matching slot 0 (text) and slot 1 (Unknown)
        const recordB = {
            id   : 'msg-b',
            parts: [
                {text: 'Second message text', type: 'text'},
                {id: 'tc-9', name: 'verify', type: 'toolCall'}
            ],
            role  : 'user',
            status: 'complete'
        };

        view.record = recordB;

        expect(partsContainer.items).toHaveLength(2);
        expect(partsContainer.items[0]).toBe(c0);
        expect(partsContainer.items[1]).toBe(c1);
        expect(c0.record).toBe(recordB);
        expect(c1.record).toBe(recordB);
        expect(c0.value).toBe('Second message text');
        expect(c2.isDestroyed).toBe(true);
        expect(c3.isDestroyed).toBe(true);
        expect(view.cls).toContain('neo-chat-role-user');
        expect(view.cls).not.toContain('neo-chat-role-assistant');

        // Swap to mismatched slot types: [Reasoning, Text]
        const recordC = {
            id   : 'msg-c',
            parts: [
                {id: 'r-1', text: 'Plan', type: 'reasoning'},
                {text: 'Answer', type: 'text'}
            ],
            role  : 'assistant',
            status: 'complete'
        };

        view.record = recordC;

        expect(partsContainer.items).toHaveLength(2);
        expect(partsContainer.items[0]).toBeInstanceOf(ReasoningPart);
        expect(partsContainer.items[1]).toBeInstanceOf(TextPart);
        expect(partsContainer.items[0]).not.toBe(c0);
        expect(partsContainer.items[1]).not.toBe(c1);
        expect(c0.isDestroyed).toBe(true);
        expect(c1.isDestroyed).toBe(true);

        // Clearing record removes & destroys remaining parts and renders an empty row
        const [d0, d1] = partsContainer.items;
        view.record    = null;

        expect(partsContainer.items).toHaveLength(0);
        expect(d0.isDestroyed).toBe(true);
        expect(d1.isDestroyed).toBe(true);
        expect(view.getReference('header').hidden).toBe(true);
        expect(view.getReference('footer').hidden).toBe(true);
        expect(view.getReference('role').text).toBe('');
        expect(view.vdom['data-role']).toBeUndefined();
        expect(view.cls).toContain('neo-chat-empty');

        // Re-assigning a record restores header and footer chrome
        view.record = recordB;
        expect(view.getReference('header').hidden).toBe(false);
        expect(view.getReference('footer').hidden).toBe(false);
        expect(view.cls).not.toContain('neo-chat-empty')
    });

    test('AC-3: apps register custom part types in a single config entry alongside built-in text and Unknown fallback', () => {
        view = Neo.create(MessageView, {
            appName,
            partModules: {
                booking: {id: 'must-strip', module: BookingPart, reference: 'must-strip-ref'}
            },
            record: {
                id   : 'msg-booking',
                parts: [
                    {text: 'Here is your reservation:', type: 'text'},
                    {code: 'BK-42', hotel: 'Hotel Nord', type: 'booking'},
                    {source: 'policy.pdf', type: 'citation'}
                ],
                role  : 'assistant',
                status: 'complete'
            }
        });

        const parts = view.getPartsContainer().items;

        expect(parts).toHaveLength(3);
        expect(parts[0]).toBeInstanceOf(TextPart);
        expect(parts[1]).toBeInstanceOf(BookingPart);
        expect(parts[1].text).toBe('Booking BK-42 (Hotel Nord)');
        expect(parts[1].id).not.toBe('must-strip');
        expect(parts[1].reference).not.toBe('must-strip-ref');

        // Unregistered type renders collapsed Unknown fallback with raw type label
        expect(parts[2]).toBeInstanceOf(UnknownPart);
        expect(parts[2].expanded).toBe(false);
        expect(parts[2].vdom.cn[0]['aria-expanded']).toBe('false');
        expect(parts[2].vdom.cn[0].cn[1].text).toContain('citation');
        expect(parts[2].vdom.cn[1].removeDom).toBe(true);

        // getPartConfig strips id/reference even if supplied in partModules
        const cfg = view.getPartConfig({type: 'booking'});
        expect(cfg.module).toBe(BookingPart);
        expect(cfg.id).toBeUndefined();
        expect(cfg.reference).toBeUndefined()
    });

    test('AC-4: Neo.chat.part.Text disables virtualization, preserves streaming appends, and never retains previous message text across swaps', () => {
        const msgA = {
            id    : 'msg-a',
            parts : [{id: 'p-1', text: 'First paragraph\n\nSecond line', type: 'text'}],
            role  : 'assistant',
            status: 'streaming'
        };

        view = Neo.create(MessageView, {appName, record: msgA});

        const textPart = view.getPartsContainer().items[0];

        expect(textPart).toBeInstanceOf(TextPart);
        expect(textPart.virtualize).toBe(false);
        expect(collectVdomText(textPart.vdom)).toContain('First paragraph');

        // 1. Streaming append on the SAME message keeps the settled first block object & id
        const settledBlockBefore = textPart.vdom.cn[0];

        msgA.parts  = [{id: 'p-1', text: 'First paragraph\n\nSecond line continues', type: 'text'}];
        view.record = msgA;

        expect(textPart.vdom.cn[0]).toBe(settledBlockBefore);
        expect(collectVdomText(textPart.vdom)).toContain('Second line continues');

        // 2. Pooled swap to a DIFFERENT message whose text happens to start with msgA's prefix resets parser cleanly
        const msgB = {
            id    : 'msg-b',
            parts : [{id: 'p-2', text: 'First paragraph\n\nSecond line continues in message B', type: 'text'}],
            role  : 'assistant',
            status: 'complete'
        };

        view.record = msgB;

        expect(view.getPartsContainer().items[0]).toBe(textPart);
        expect(textPart.vdom.cn[0].id).not.toBe(settledBlockBefore.id);
        expect(collectVdomText(textPart.vdom)).toContain('in message B');

        // 3. Pooled swap to an empty/starting streaming message immediately wipes previous text (never lingers 1 frame)
        const msgC = {
            id    : 'msg-c',
            parts : [{id: 'p-3', text: '', type: 'text'}],
            role  : 'assistant',
            status: 'streaming'
        };

        view.record = msgC;

        expect(textPart.value).toBeNull();
        expect(textPart.vdom.cn).toEqual([]);
        expect(collectVdomText(textPart.vdom)).toBe('');

        // 4. Pooled swap to a short unrelated message shows ONLY the new text
        const msgD = {
            id    : 'msg-d',
            parts : [{id: 'p-4', text: 'Fresh message', type: 'text'}],
            role  : 'user',
            status: 'complete'
        };

        view.record = msgD;

        expect(collectVdomText(textPart.vdom)).toBe('Fresh message');
        expect(collectVdomText(textPart.vdom)).not.toContain('First paragraph')
    });

    test('AC-5: Copy writes Markdown source via DomAccess.writeClipboardText, Retry fires retry event, and actions can be omitted', async () => {
        const prevMain = Neo.main,
              calls    = [];

        Neo.main = {
            ...(prevMain || {}),
            DomAccess: {
                ...(prevMain?.DomAccess || {}),
                writeClipboardText: async payload => {
                    calls.push(payload);
                    return true
                }
            }
        };

        try {
            const record = {
                id   : 'msg-actions',
                parts: [
                    {text: '# Summary', type: 'text'},
                    {id: 'tc-1', name: 'noop', type: 'toolCall'},
                    {text: 'Final **Markdown** body.', type: 'text'}
                ],
                role  : 'assistant',
                status: 'complete'
            };

            view = Neo.create(MessageView, {
                appName,
                record,
                windowId: 'win-test'
            });

            const copyEvents  = [],
                  retryEvents = [];

            view.on('copy',  data => copyEvents.push(data));
            view.on('retry', data => retryEvents.push(data));

            const copied = await view.onCopyButtonClick();

            expect(copied).toBe(true);
            expect(calls).toEqual([{
                text    : '# Summary\n\nFinal **Markdown** body.',
                windowId: 'win-test'
            }]);
            expect(copyEvents).toHaveLength(1);
            expect(copyEvents[0]).toMatchObject({
                component: view,
                copied   : true,
                record,
                text     : '# Summary\n\nFinal **Markdown** body.'
            });

            view.onRetryButtonClick();

            expect(retryEvents).toHaveLength(1);
            expect(retryEvents[0]).toMatchObject({
                component: view,
                record
            });

            // Disabling both actions hides buttons and auto-hides the empty footer
            view.set({
                showCopyAction : false,
                showRetryAction: false
            });

            expect(view.getReference('copy-button').hidden).toBe(true);
            expect(view.getReference('retry-button').hidden).toBe(true);
            expect(view.getReference('footer').hidden).toBe(true);

            view.showCopyAction = true;

            expect(view.getReference('copy-button').hidden).toBe(false);
            expect(view.getReference('retry-button').hidden).toBe(true);
            expect(view.getReference('footer').hidden).toBe(false)
        } finally {
            Neo.main = prevMain
        }
    });

    test('expandedParts tracks Unknown part disclosure across pooled row swaps without leaking between messages', () => {
        const expandedParts = new Set(),
              expandedLog   = [],
              recordA       = {
                  id    : 'msg-exp-a',
                  parts : [{id: 'cw-a', name: 'search', payload: {q: 'neo'}, type: 'customWidget'}],
                  role  : 'assistant',
                  status: 'complete'
              },
              recordB       = {
                  id    : 'msg-exp-b',
                  parts : [{id: 'cw-b', name: 'fetch', payload: {id: 7}, type: 'customWidget'}],
                  role  : 'assistant',
                  status: 'complete'
              };

        view = Neo.create(MessageView, {
            appName,
            expandedParts,
            record: recordA
        });

        const unknownPart = view.getPartsContainer().items[0];
        unknownPart.on('expandedChange', data => expandedLog.push(data));

        expect(unknownPart.expanded).toBe(false);
        expect(expandedParts.size).toBe(0);

        // Expand part in recordA
        unknownPart.expanded = true;

        expect(expandedLog).toHaveLength(1);
        expect(expandedLog[0]).toMatchObject({
            component: unknownPart,
            expanded : true,
            part     : recordA.parts[0],
            record   : recordA
        });
        expect(expandedParts.has(JSON.stringify(['msg-exp-a', 'cw-a']))).toBe(true);
        expect(unknownPart.vdom.cn[1].removeDom).toBe(false);
        expect(unknownPart.vdom.cn[1].cn[0].text).toContain('"search"');

        // Swap to recordB: reused Unknown part collapses, recordA key remains preserved in expandedParts
        view.record = recordB;

        expect(view.getPartsContainer().items[0]).toBe(unknownPart);
        expect(unknownPart.expanded).toBe(false);
        expect(unknownPart.vdom.cn[1].removeDom).toBe(true);
        expect(expandedParts.has(JSON.stringify(['msg-exp-a', 'cw-a']))).toBe(true);
        expect(expandedParts.has(JSON.stringify(['msg-exp-b', 'cw-b']))).toBe(false);

        // Swap back to recordA: expanded state automatically restores
        view.record = recordA;

        expect(unknownPart.expanded).toBe(true);
        expect(unknownPart.vdom.cn[1].removeDom).toBe(false);

        // Collapse again removes key from Set
        unknownPart.expanded = false;
        expect(expandedParts.has(JSON.stringify(['msg-exp-a', 'cw-a']))).toBe(false)
    });

    test('reusing a same-class slot across different partModules entries reapplies effective config and resets omitted keys', () => {
        const store = Neo.create(MessagesStore, {
            data: [{
                id    : 'msg-offer',
                parts : [{id: 'p-offer', text: 'Hidden offer details', type: 'offer'}],
                role  : 'assistant',
                status: 'complete'
            }, {
                id    : 'msg-booking',
                parts : [{id: 'p-booking', text: 'Visible booking details', type: 'booking'}],
                role  : 'assistant',
                status: 'complete'
            }]
        });

        let freshView = null;

        try {
            const offerRecord   = store.get('msg-offer'),
                  bookingRecord = store.get('msg-booking'),
                  partModules   = {
                      booking: {module: TextPart},
                      offer  : {hidden: true, module: TextPart}
                  };

            view      = Neo.create(MessageView, {appName, partModules, record: offerRecord});
            freshView = Neo.create(MessageView, {appName, partModules, record: bookingRecord});

            const reusedChild = view.getPartsContainer().items[0],
                  freshChild  = freshView.getPartsContainer().items[0];

            expect(reusedChild).toBeInstanceOf(TextPart);
            expect(reusedChild.hidden).toBe(true);
            expect(reusedChild.vdom.removeDom).toBe(true);

            // Reassign slot to booking (same class TextPart, hidden key omitted)
            view.record = bookingRecord;

            expect(view.getPartsContainer().items[0]).toBe(reusedChild);
            expect(reusedChild.record).toBe(bookingRecord);
            expect(reusedChild.value).toBe('Visible booking details');
            expect(reusedChild.hidden).toBe(false);
            expect(reusedChild.vdom.removeDom).toBeUndefined();
            expect(reusedChild.hidden).toBe(freshChild.hidden);
            expect(reusedChild.vdom.removeDom).toBe(freshChild.vdom.removeDom);

            // Reassign back to offer re-applies hidden: true
            view.record = offerRecord;

            expect(view.getPartsContainer().items[0]).toBe(reusedChild);
            expect(reusedChild.hidden).toBe(true);
            expect(reusedChild.vdom.removeDom).toBe(true);

            // Custom card config key omitted on reuse resets back to its class default
            view.destroy();
            freshView.destroy();
            view      = null;
            freshView = null;

            const cardModules = {
                      booking: {module: CaptionCardPart},
                      offer  : {caption: 'Special Offer', module: CaptionCardPart}
                  },
                  cardOffer   = {
                      id    : 'msg-card-1',
                      parts : [{id: 'c-1', label: 'Suite', type: 'offer'}],
                      role  : 'assistant',
                      status: 'complete'
                  },
                  cardBooking = {
                      id    : 'msg-card-2',
                      parts : [{id: 'c-2', label: 'Confirmed', type: 'booking'}],
                      role  : 'assistant',
                      status: 'complete'
                  };

            view      = Neo.create(MessageView, {appName, partModules: cardModules, record: cardOffer});
            freshView = Neo.create(MessageView, {appName, partModules: cardModules, record: cardBooking});

            const reusedCard = view.getPartsContainer().items[0],
                  freshCard  = freshView.getPartsContainer().items[0];

            expect(reusedCard.caption).toBe('Special Offer');
            expect(reusedCard.text).toBe('Special Offer: Suite');

            view.record = cardBooking;

            expect(view.getPartsContainer().items[0]).toBe(reusedCard);
            expect(reusedCard.caption).toBe('Default caption');
            expect(reusedCard.caption).toBe(freshCard.caption);
            expect(reusedCard.text).toBe(freshCard.text)
        } finally {
            freshView?.destroy();
            store.destroy()
        }
    });

    test('disclosure keys never collide across colon boundaries and shared-set policy agrees on construction and reuse', () => {
        const expandedParts = new Set(),
              recordA       = {
                  id    : 'm:1',
                  parts : [{id: 'p', payload: {from: 'm:1'}, type: 'customWidget'}],
                  role  : 'assistant',
                  status: 'complete'
              },
              recordB       = {
                  id    : 'm',
                  parts : [{id: '1:p', payload: {from: 'm'}, type: 'customWidget'}],
                  role  : 'assistant',
                  status: 'complete'
              };

        view = Neo.create(MessageView, {
            appName,
            expandedParts,
            record: recordA
        });

        const unknownPart = view.getPartsContainer().items[0];

        expect(view.getPartKey({index: 0, part: recordA.parts[0], record: recordA}))
            .not.toBe(view.getPartKey({index: 0, part: recordB.parts[0], record: recordB}));

        // Explicit string id '0' also stays distinct from numeric index fallback 0
        expect(view.getPartKey({index: 1, part: {id: '0', type: 'customWidget'}, record: recordB}))
            .not.toBe(view.getPartKey({index: 0, part: {type: 'customWidget'}, record: recordB}));

        // Opening m:1 / p must NOT open m / 1:p
        unknownPart.expanded = true;
        expect(unknownPart.expanded).toBe(true);

        view.record = recordB;
        expect(view.getPartsContainer().items[0]).toBe(unknownPart);
        expect(unknownPart.expanded).toBe(false);

        // Returning to m:1 / p restores its original open state
        view.record = recordA;
        expect(unknownPart.expanded).toBe(true);

        view.destroy();
        view = null;

        // With {module: UnknownPart, expanded: true} and an empty shared set, construction and reuse agree
        const sharedSet = new Set(),
              rec1      = {
                  id    : 'msg-policy-1',
                  parts : [{id: 'u-1', payload: {v: 1}, type: 'customWidget'}],
                  role  : 'assistant',
                  status: 'complete'
              },
              rec2      = {
                  id    : 'msg-policy-2',
                  parts : [{id: 'u-2', payload: {v: 2}, type: 'customWidget'}],
                  role  : 'assistant',
                  status: 'complete'
              };

        view = Neo.create(MessageView, {
            appName,
            expandedParts: sharedSet,
            partModules  : {
                customWidget: {expanded: true, module: UnknownPart}
            },
            record: rec1
        });

        const partChild = view.getPartsContainer().items[0];

        expect(partChild.expanded).toBe(false);

        // Reassigning the same record agrees identically with construction
        view.record = view.record;
        expect(partChild.expanded).toBe(false);

        // User opens rec1's part, swaps to rec2, and returns to rec1 -> original disclosure preserved
        partChild.expanded = true;
        expect(partChild.expanded).toBe(true);

        view.record = rec2;
        expect(partChild.expanded).toBe(false);

        view.record = rec1;
        expect(partChild.expanded).toBe(true)
    });

    test('Copy binds its copy event payload to the initiating record even if record changes or clears mid-flight', async () => {
        const prevMain  = Neo.main,
              resolvers = [];

        Neo.main = {
            ...(prevMain || {}),
            DomAccess: {
                ...(prevMain?.DomAccess || {}),
                writeClipboardText: () => new Promise(resolve => {
                    resolvers.push(resolve)
                })
            }
        };

        try {
            const recordA = {
                      id    : 'msg-copy-a',
                      parts : [{text: 'Source from message A', type: 'text'}],
                      role  : 'assistant',
                      status: 'complete'
                  },
                  recordB = {
                      id    : 'msg-copy-b',
                      parts : [{text: 'Source from message B', type: 'text'}],
                      role  : 'assistant',
                      status: 'complete'
                  },
                  events  = [];

            view = Neo.create(MessageView, {appName, record: recordA, windowId: 'win-copy'});
            view.on('copy', data => events.push(data));

            // Case 1: swap to recordB before clipboard promise resolves
            const firstCopy = view.onCopyButtonClick();
            view.record     = recordB;

            resolvers.shift()(true);
            expect(await firstCopy).toBe(true);
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                component: view,
                copied   : true,
                record   : recordA,
                text     : 'Source from message A'
            });

            // Case 2: clear record to null before clipboard promise resolves
            view.record      = recordA;
            const secondCopy = view.onCopyButtonClick();
            view.record      = null;

            resolvers.shift()(true);
            expect(await secondCopy).toBe(true);
            expect(events).toHaveLength(2);
            expect(events[1]).toMatchObject({
                component: view,
                copied   : true,
                record   : recordA,
                text     : 'Source from message A'
            });

            // Case 3: destroying view before clipboard promise resolves suppresses event cleanly
            view.record     = recordB;
            const thirdCopy = view.onCopyButtonClick();
            view.destroy();
            view            = null;

            resolvers.shift()(true);
            expect(await thirdCopy).toBe(true);
            expect(events).toHaveLength(2)
        } finally {
            Neo.main = prevMain
        }
    });

    test('ADR 0050: runtime record/part/value configs stay out of blueprints and getAuthoredItems() returns undefined', () => {
        const record = {
            id   : 'msg-bp',
            parts: [
                {text: 'Secret runtime transcript', type: 'text'},
                {id: 'u-1', payload: {a: 1}, type: 'customUnregistered'}
            ],
            role  : 'assistant',
            status: 'complete'
        };

        view = Neo.create(MessageView, {
            appName,
            expandedParts: new Set([JSON.stringify(['msg-bp', 'u-1'])]),
            record
        });

        const [textPart, unknownPart] = view.getPartsContainer().items;

        expect(MessageView.configDescriptors.record.blueprint).toBe(false);
        expect(MessageView.configDescriptors.expandedParts.blueprint).toBe(false);
        expect(TextPart.configDescriptors.part.blueprint).toBe(false);
        expect(TextPart.configDescriptors.record.blueprint).toBe(false);
        expect(UnknownPart.configDescriptors.part.blueprint).toBe(false);
        expect(UnknownPart.configDescriptors.record.blueprint).toBe(false);
        expect(UnknownPart.configDescriptors.expanded.blueprint).toBe(false);

        expect(view.getAuthoredItems()).toBeUndefined();
        expect(textPart.getAuthoredValue()).toBeUndefined();

        const viewBlueprint = view.toConfig(),
              textBlueprint = textPart.toConfig(),
              unkBlueprint  = unknownPart.toConfig();

        expect(viewBlueprint.record).toBeUndefined();
        expect(viewBlueprint.expandedParts).toBeUndefined();
        expect(viewBlueprint.items).toBeUndefined();

        expect(textBlueprint.part).toBeUndefined();
        expect(textBlueprint.record).toBeUndefined();
        expect(textBlueprint.value).toBeUndefined();

        expect(unkBlueprint.part).toBeUndefined();
        expect(unkBlueprint.record).toBeUndefined();
        expect(unkBlueprint.expanded).toBeUndefined()
    });

    test('ADR 0046 & [mergeFrom]: static i18n responds to live locale switches and headerConfig/footerConfig merge declaratively', () => {
        expect(Catalog.getDefinition('neo.chat.messageView.role.user')).toBeTruthy();
        expect(Catalog.getDefinition('neo.chat.part.unknown.label')).toBeTruthy();

        const provider = Neo.create(LocaleProvider, {
            catalogs: {
                de: {
                    'neo.chat.messageView.action.copy'     : 'Kopieren',
                    'neo.chat.messageView.action.retry'    : 'Erneut versuchen',
                    'neo.chat.messageView.role.assistant'  : 'Assistent',
                    'neo.chat.messageView.status.streaming': 'Wird gestreamt',
                    'neo.chat.part.unknown.label'          : 'Teil: {type}',
                    'neo.chat.part.unknown.toggleExpand'   : 'JSON anzeigen'
                }
            },
            locale: 'en'
        });

        try {
            view = Neo.create(MessageView, {
                appName,
                footerConfig  : {cls: ['custom-footer-cls']},
                headerConfig  : {cls: ['custom-header-cls']},
                localeProvider: provider,
                record        : {
                    createdAt: '2026-12-29T10:15:00.000Z',
                    id       : 'msg-i18n',
                    parts    : [{id: 'u-1', type: 'widget'}],
                    role     : 'assistant',
                    status   : 'streaming'
                }
            });

            expect(view.getReference('header').cls).toContain('custom-header-cls');
            expect(view.getReference('footer').cls).toContain('custom-footer-cls');
            expect(view.getReference('role').text).toBe('Assistant');
            expect(view.getReference('status').text).toBe('Streaming');
            expect(view.getReference('copy-button').text).toBe('Copy');
            expect(view.getReference('retry-button').text).toBe('Try again');
            expect(view.getPartsContainer().items[0].vdom.cn[0].cn[1].text).toBe('Part: widget');

            provider.locale = 'de';

            expect(view.getReference('role').text).toBe('Assistent');
            expect(view.getReference('status').text).toBe('Wird gestreamt');
            expect(view.getReference('copy-button').text).toBe('Kopieren');
            expect(view.getReference('retry-button').text).toBe('Erneut versuchen');
            expect(view.getPartsContainer().items[0].vdom.cn[0].cn[1].text).toBe('Teil: widget');
            expect(view.getPartsContainer().items[0].vdom.cn[0].cn[2].text).toBe('JSON anzeigen')
        } finally {
            view?.destroy();
            view = null;
            provider.destroy()
        }
    })
});
