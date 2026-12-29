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
import MessageView    from '../../../../src/chat/MessageView.mjs';
import TextPart       from '../../../../src/chat/part/Text.mjs';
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
        expect(children[0]).toBeInstanceOf(UnknownPart);
        expect(children[1]).toBeInstanceOf(TextPart);
        expect(children[2]).toBeInstanceOf(UnknownPart);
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

        // Swap to mismatched slot types: [Unknown, Text]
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
        expect(partsContainer.items[0]).toBeInstanceOf(UnknownPart);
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
                  parts : [{id: 'tc-a', name: 'search', payload: {q: 'neo'}, type: 'toolCall'}],
                  role  : 'assistant',
                  status: 'complete'
              },
              recordB       = {
                  id    : 'msg-exp-b',
                  parts : [{id: 'tc-b', name: 'fetch', payload: {id: 7}, type: 'toolCall'}],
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
        expect(expandedParts.has('msg-exp-a:tc-a')).toBe(true);
        expect(unknownPart.vdom.cn[1].removeDom).toBe(false);
        expect(unknownPart.vdom.cn[1].cn[0].text).toContain('"search"');

        // Swap to recordB: reused Unknown part collapses, recordA key remains preserved in expandedParts
        view.record = recordB;

        expect(view.getPartsContainer().items[0]).toBe(unknownPart);
        expect(unknownPart.expanded).toBe(false);
        expect(unknownPart.vdom.cn[1].removeDom).toBe(true);
        expect(expandedParts.has('msg-exp-a:tc-a')).toBe(true);
        expect(expandedParts.has('msg-exp-b:tc-b')).toBe(false);

        // Swap back to recordA: expanded state automatically restores
        view.record = recordA;

        expect(unknownPart.expanded).toBe(true);
        expect(unknownPart.vdom.cn[1].removeDom).toBe(false);

        // Collapse again removes key from Set
        unknownPart.expanded = false;
        expect(expandedParts.has('msg-exp-a:tc-a')).toBe(false)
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
            expandedParts: new Set(['msg-bp:u-1']),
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
