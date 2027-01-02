import {setup} from '../../../setup.mjs';

const appName = 'ChatPartReasoningTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../../src/Neo.mjs';
import * as core         from '../../../../../src/core/_export.mjs';
import Catalog           from '../../../../../src/localization/Catalog.mjs';
import LocaleProvider    from '../../../../../src/localization/Provider.mjs';
import MarkdownComponent from '../../../../../src/component/markdown/Component.mjs';
import MessageView       from '../../../../../src/chat/MessageView.mjs';
import {internalId}      from '../../../../../src/core/ConfigSymbols.mjs';
import Reasoning         from '../../../../../src/chat/part/Reasoning.mjs';

class CustomLabelReasoning extends Reasoning {
    static config = {
        className: 'Test.Unit.Chat.Part.CustomLabelReasoning'
    }

    getLabel(part) {
        if (!part) {
            return ''
        }

        const seconds = this.getElapsedSeconds(part);

        return this.isActive(part)
            ? (seconds === null ? 'Deliberating' : `Deliberating (${seconds}s)`)
            : (seconds === null ? 'Deliberated'  : `Deliberated (${seconds}s)`)
    }
}

Neo.setupClass(CustomLabelReasoning);

class FixedClockReasoning extends Reasoning {
    static config = {
        className: 'Test.Unit.Chat.Part.FixedClockReasoning'
    }

    nowMs = Date.parse('2026-12-29T10:00:12.400Z')

    getNow() {
        return this.nowMs
    }
}

Neo.setupClass(FixedClockReasoning);

/**
 * Reads the toggle button, label, ellipsis, and live region VDOM nodes from a Reasoning instance.
 * @param {Neo.chat.part.Reasoning} instance
 * @returns {Object}
 */
function readHeaderNodes(instance) {
    const root         = instance.getReference('header').getVdomRoot(),
          toggleNode   = root.cn[0],
          liveNode     = root.cn[1],
          labelNode    = toggleNode.cn[1],
          ellipsisNode = toggleNode.cn[2];

    return {ellipsisNode, labelNode, liveNode, toggleNode}
}

/**
 * @summary Unit tests for Neo.chat.part.Reasoning and its MessageView integration.
 */
test.describe('Neo.chat.part.Reasoning', () => {
    let owned = [];

    const track = instance => {
        owned.push(instance);
        return instance
    };

    test.afterEach(() => {
        while (owned.length > 0) {
            const inst = owned.pop();

            if (inst && !inst.isDestroyed) {
                inst.destroy()
            }
        }

        Reasoning.announcedStarts.clear();
        Reasoning.announcedEnds.clear()
    });

    test('composes keyed header, preview, and body slots via [mergeFrom] without overriding createItems()', () => {
        expect(Object.prototype.hasOwnProperty.call(Reasoning.prototype, 'createItems')).toBe(false);

        const part = {
            endedAt  : null,
            id       : 'r-slots',
            startedAt: '2026-12-29T10:00:00.000Z',
            text     : 'Checking route\nVerifying dependencies',
            type     : 'reasoning'
        };

        const cmp = track(Neo.create(FixedClockReasoning, {
            appName,
            bodyConfig   : {cls: ['custom-reasoning-body']},
            headerConfig : {cls: ['custom-reasoning-header']},
            part,
            previewConfig: {cls: ['custom-reasoning-preview']}
        }));

        const header  = cmp.getReference('header'),
              preview = cmp.getReference('preview'),
              body    = cmp.getReference('body');

        expect(cmp.items).toEqual([header, preview, body]);
        expect(header.cls).toContain('custom-reasoning-header');
        expect(preview.cls).toContain('custom-reasoning-preview');
        expect(body.cls).toContain('custom-reasoning-body');
        expect(preview.hidden).toBe(false);
        expect(preview.text).toBe('Verifying dependencies');
        expect(body.hidden).toBe(true);

        const {toggleNode, labelNode, ellipsisNode} = readHeaderNodes(cmp);

        expect(toggleNode.tag).toBe('button');
        expect(toggleNode.type).toBe('button');
        expect(toggleNode['aria-expanded']).toBe('false');
        expect(toggleNode['aria-controls']).toBeUndefined();
        expect(toggleNode['aria-label']).toBe('Thinking');
        expect(labelNode['aria-hidden']).toBe('true');
        expect(labelNode.text).toBe('Thinking for 12 s');
        expect(ellipsisNode.removeDom).toBe(false);

        // Subclass getLabel(part) seam works without copying methods
        const custom = track(Neo.create(CustomLabelReasoning, {
            appName,
            part: {
                endedAt  : '2026-12-29T10:00:48.000Z',
                id       : 'r-custom',
                startedAt: '2026-12-29T10:00:00.000Z',
                text     : 'Done',
                type     : 'reasoning'
            }
        }));

        expect(readHeaderNodes(custom).labelNode.text).toBe('Deliberated (48s)');
        expect(readHeaderNodes(custom).toggleNode['aria-label']).toBeUndefined();
        expect(readHeaderNodes(custom).labelNode['aria-hidden']).toBeUndefined()
    });

    test('AC-1 & AC-2: 100 closed streaming updates keep preview single-line and never instantiate Markdown until first open', () => {
        const startedAt = '2026-12-29T10:00:00.000Z',
              cmp       = track(Neo.create(FixedClockReasoning, {
                  appName,
                  part: {endedAt: null, id: 'r-stream', startedAt, text: '', type: 'reasoning'}
              })),
              body      = cmp.getReference('body'),
              preview   = cmp.getReference('preview');

        let accumulated = '';

        for (let i = 1; i <= 100; i++) {
            accumulated += (i === 1 ? '' : '\n') + `Step ${i}: inspecting candidate ${i} with trailing whitespace   \n\n`;
            cmp.part     = {endedAt: null, id: 'r-stream', startedAt, text: accumulated, type: 'reasoning'};

            expect(preview.hidden).toBe(false);
            expect(preview.text).toBe(`Step ${i}: inspecting candidate ${i} with trailing whitespace`);
            expect(body.hidden).toBe(true);
            expect(body.items).toHaveLength(0)
        }

        // First open lazily creates exactly one Markdown component with virtualize: false
        const events = [];
        cmp.on('expandedChange', data => events.push(data));

        cmp.onToggleClick();

        expect(cmp.expanded).toBe(true);
        expect(preview.hidden).toBe(true);
        expect(body.hidden).toBe(false);
        expect(body.items).toHaveLength(1);
        expect(body.items[0]).toBeInstanceOf(MarkdownComponent);
        expect(body.items[0].virtualize).toBe(false);
        expect(body.items[0].value).toBe(accumulated);

        const firstMarkdown = body.items[0],
              {toggleNode}  = readHeaderNodes(cmp);

        expect(toggleNode['aria-expanded']).toBe('true');
        expect(toggleNode['aria-controls']).toBe(body.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            component: cmp,
            expanded : true
        });
        expect(Object.hasOwn(events[0], 'value')).toBe(false);

        // Closing hides body without destroying the lazy Markdown; reopening reuses the same instance
        cmp.onToggleClick();
        expect(cmp.expanded).toBe(false);
        expect(body.hidden).toBe(true);
        expect(preview.hidden).toBe(false);
        expect(events).toHaveLength(2);
        expect(events[1]).toMatchObject({component: cmp, expanded: false});
        expect(Object.hasOwn(events[1], 'value')).toBe(false);

        const nextText = accumulated + '\nStep 101: finalized while collapsed';
        cmp.part       = {endedAt: null, id: 'r-stream', startedAt, text: nextText, type: 'reasoning'};

        // Markdown does not re-parse while closed
        expect(firstMarkdown.value).toBe(accumulated);

        // Reopening syncs latest text into the same Markdown instance
        cmp.expanded = true;
        expect(body.items).toHaveLength(1);
        expect(body.items[0]).toBe(firstMarkdown);
        expect(firstMarkdown.value).toBe(nextText)
    });

    test('AC-3 & AC-4: elapsed seconds derive strictly from startedAt/endedAt, handle hidden-window completion, and omit numbers without startedAt', () => {
        const cmp = track(Neo.create(FixedClockReasoning, {
            appName,
            part: {
                endedAt  : null,
                id       : 'r-no-start',
                startedAt: null,
                text     : 'Working without timestamp',
                type     : 'reasoning'
            }
        }));

        // AC-4: missing startedAt says "Thinking" without a number
        expect(readHeaderNodes(cmp).labelNode.text).toBe('Thinking');
        expect(readHeaderNodes(cmp).ellipsisNode.removeDom).toBe(false);

        // Ended without startedAt says "Thought" without a number
        cmp.part = {
            endedAt  : '2026-12-29T10:00:48.000Z',
            id       : 'r-no-start',
            startedAt: null,
            text     : 'Finished without start',
            type     : 'reasoning'
        };
        expect(readHeaderNodes(cmp).labelNode.text).toBe('Thought');
        expect(readHeaderNodes(cmp).ellipsisNode.removeDom).toBe(true);
        expect(cmp.getReference('preview').hidden).toBe(true);

        // AC-3: startedAt + endedAt 48 s apart (e.g. completed while window was hidden, zero ticks counted)
        const hiddenEnd = track(Neo.create(FixedClockReasoning, {
            appName,
            part: {
                endedAt  : '2026-12-29T10:00:48.000Z',
                id       : 'r-hidden',
                startedAt: '2026-12-29T10:00:00.000Z',
                text     : 'Full reasoning computed while tab was backgrounded',
                type     : 'reasoning'
            }
        }));

        expect(readHeaderNodes(hiddenEnd).labelNode.text).toBe('Thought for 48 s');
        expect(hiddenEnd.getReference('preview').hidden).toBe(true);
        expect(hiddenEnd.getReference('body').items).toHaveLength(0);

        // Wall-clock advancement updates elapsed time directly from startedAt (not tick counting)
        const timed = track(Neo.create(FixedClockReasoning, {
            appName,
            part: {
                endedAt  : null,
                id       : 'r-timed',
                startedAt: '2026-12-29T10:00:00.000Z',
                text     : 'Step 1',
                type     : 'reasoning'
            }
        }));

        expect(readHeaderNodes(timed).labelNode.text).toBe('Thinking for 12 s');

        timed.nowMs = Date.parse('2026-12-29T10:00:39.900Z');
        timed.syncHeader();
        expect(readHeaderNodes(timed).labelNode.text).toBe('Thinking for 39 s');

        // Sub-second finished thoughts and negative clock skew clamp to at least 1 s once ended
        timed.part = {
            endedAt  : '2026-12-29T10:00:00.400Z',
            id       : 'r-subsec',
            startedAt: '2026-12-29T10:00:00.000Z',
            text     : 'Quick thought',
            type     : 'reasoning'
        };
        expect(readHeaderNodes(timed).labelNode.text).toBe('Thought for 1 s');

        timed.part = {
            endedAt  : 1_700_000_000_000,
            id       : 'r-skew',
            startedAt: 1_700_000_005_000,
            text     : 'Skewed',
            type     : 'reasoning'
        };
        expect(readHeaderNodes(timed).labelNode.text).toBe('Thought for 1 s')
    });

    test('strips Markdown syntax marks from the single-line preview including unclosed streaming bold and code fences', () => {
        const cmp = track(Neo.create(FixedClockReasoning, {appName, part: null}));

        expect(cmp.getLastLine('**Weighing the cache key')).toBe('Weighing the cache key');
        expect(cmp.getLastLine('**Weighing the cache key**')).toBe('Weighing the cache key');
        expect(cmp.getLastLine('- the lockfile')).toBe('the lockfile');
        expect(cmp.getLastLine('### Checking `foo_bar` in *src/Neo.mjs*')).toBe('Checking foo_bar in src/Neo.mjs');
        expect(cmp.getLastLine('> 1. Reviewing [spec](https://example.test) line\n```js\n')).toBe('Reviewing spec line')
    });

    test('AC-5: polite live region announces once on start and once on end, and never in between', () => {
        const startedAt     = '2026-12-29T10:00:00.000Z',
              cmp           = track(Neo.create(FixedClockReasoning, {appName, part: null})),
              announcements = [];

        let lastObserved = readHeaderNodes(cmp).liveNode.text || '';

        const observe = () => {
            const current = readHeaderNodes(cmp).liveNode.text || '';

            if (current !== lastObserved) {
                announcements.push(current);
                lastObserved = current
            }
        };

        expect(readHeaderNodes(cmp).liveNode['aria-live']).toBe('polite');
        expect(readHeaderNodes(cmp).liveNode.role).toBe('status');
        expect(lastObserved).toBe('');

        // Start reasoning -> announced once
        cmp.part = {endedAt: null, id: 'r-live', startedAt, text: 'First thought', type: 'reasoning'};
        observe();
        expect(announcements).toEqual(['Thinking']);

        // 100 intermediate streaming updates + wall-clock ticks -> zero announcements
        for (let i = 1; i <= 100; i++) {
            cmp.nowMs = Date.parse('2026-12-29T10:00:00.000Z') + i * 1000;
            cmp.part  = {
                endedAt: null,
                id     : 'r-live',
                startedAt,
                text   : `First thought\nIntermediate line ${i}`,
                type   : 'reasoning'
            };
            observe()
        }

        expect(announcements).toEqual(['Thinking']);

        // End reasoning -> announced once with final label
        cmp.part = {
            endedAt: '2026-12-29T10:00:48.000Z',
            id     : 'r-live',
            startedAt,
            text   : 'First thought\nFinal thought',
            type   : 'reasoning'
        };
        observe();
        expect(announcements).toEqual(['Thinking', 'Thought for 48 s']);

        // Expand/collapse and subsequent redraws -> never re-announced
        cmp.expanded = true;
        observe();
        cmp.expanded = false;
        observe();
        cmp.syncHeader();
        observe();
        expect(announcements).toEqual(['Thinking', 'Thought for 48 s']);

        // Swapping to an already-ended historical reasoning part emits no announcement
        cmp.record = {id: 'msg-history'};
        cmp.part   = {
            endedAt  : '2026-12-29T09:00:10.000Z',
            id       : 'r-history',
            startedAt: '2026-12-29T09:00:00.000Z',
            text     : 'Historical reasoning',
            type     : 'reasoning'
        };
        expect(readHeaderNodes(cmp).liveNode.text).toBe('');

        // Pooled row recycling: swapping away from an active thinking part and returning three times never re-announces "Thinking"
        const activeRecord = {id: 'msg-active-recycle'},
              activePart   = {endedAt: null, id: 'r-recycle', startedAt, text: 'Still reasoning', type: 'reasoning'},
              otherRecord  = {id: 'msg-other-recycle'},
              otherPart    = {endedAt: '2026-12-29T09:30:05.000Z', id: 'r-other', startedAt: '2026-12-29T09:30:00.000Z', text: 'Done', type: 'reasoning'},
              recycleLog   = [];

        cmp.record = activeRecord;
        cmp.part   = activePart;
        if (readHeaderNodes(cmp).liveNode.text) recycleLog.push(readHeaderNodes(cmp).liveNode.text);

        for (let i = 0; i < 3; i++) {
            cmp.record = otherRecord;
            cmp.part   = otherPart;
            if (readHeaderNodes(cmp).liveNode.text) recycleLog.push(readHeaderNodes(cmp).liveNode.text);

            cmp.record = activeRecord;
            cmp.part   = {...activePart, text: `Still reasoning step ${i}`};
            if (readHeaderNodes(cmp).liveNode.text) recycleLog.push(readHeaderNodes(cmp).liveNode.text)
        }

        expect(recycleLog).toEqual(['Thinking']);

        // When that returned active part finishes, completion still announces once
        cmp.part = {...activePart, endedAt: '2026-12-29T10:00:25.000Z'};
        expect(readHeaderNodes(cmp).liveNode.text).toBe('Thought for 25 s')
    });

    test('supports static i18n, runtime i18nOverrides, and LocaleProvider locale switches', () => {
        const provider = track(Neo.create(LocaleProvider, {
            appName,
            catalogs: {
                de: {
                    'neo.chat.part.reasoning.thinkingFor': 'Denkt seit {seconds} Sek.',
                    'neo.chat.part.reasoning.thoughtFor' : 'Dachte {seconds} Sek. lang'
                }
            },
            locale: 'en'
        }));

        const cmp = track(Neo.create(FixedClockReasoning, {
            appName,
            localeProvider: provider,
            part          : {
                endedAt  : '2026-12-29T10:00:48.000Z',
                id       : 'r-i18n',
                startedAt: '2026-12-29T10:00:00.000Z',
                text     : 'Localized reasoning',
                type     : 'reasoning'
            }
        }));

        expect(Catalog.getDefinition('neo.chat.part.reasoning.thinkingFor')?.default).toBe('Thinking for {seconds} s');
        expect(readHeaderNodes(cmp).labelNode.text).toBe('Thought for 48 s');

        provider.locale = 'de';
        expect(readHeaderNodes(cmp).labelNode.text).toBe('Dachte 48 Sek. lang');

        cmp.i18nOverrides = {
            'neo.chat.part.reasoning.thoughtFor': 'Reasoned ({seconds}s)'
        };
        expect(readHeaderNodes(cmp).labelNode.text).toBe('Reasoned (48s)')
    });

    test('integrates with MessageView default partModules and preserves expandedParts across pooled swaps', () => {
        const expandedParts = new Set(),
              record1       = {
                  id   : 'msg-1',
                  parts: [
                      {
                          endedAt  : '2026-12-29T10:00:14.000Z',
                          id       : 'r-1',
                          startedAt: '2026-12-29T10:00:00.000Z',
                          text     : 'Checking **record 1** reasoning',
                          type     : 'reasoning'
                      },
                      {id: 't-1', text: 'Final answer 1', type: 'text'}
                  ],
                  role  : 'assistant',
                  status: 'complete'
              },
              record2 = {
                  id   : 'msg-2',
                  parts: [
                      {
                          endedAt  : '2026-12-29T10:01:05.000Z',
                          id       : 'r-2',
                          startedAt: '2026-12-29T10:01:00.000Z',
                          text     : 'Checking **record 2** reasoning',
                          type     : 'reasoning'
                      }
                  ],
                  role  : 'assistant',
                  status: 'complete'
              };

        const view = track(Neo.create(MessageView, {
            appName,
            expandedParts,
            record: record1
        }));

        const reasoning = view.getPartsContainer().items[0];

        expect(reasoning).toBeInstanceOf(Reasoning);
        expect(reasoning.expanded).toBe(false);
        expect(reasoning.getReference('body').items).toHaveLength(0);

        // Opening records key in MessageView#expandedParts and lazily creates Markdown
        reasoning.onToggleClick();
        expect(reasoning.expanded).toBe(true);
        expect(expandedParts.size).toBe(1);
        expect(reasoning.getReference('body').items).toHaveLength(1);
        expect(reasoning.getReference('body').items[0].value).toBe('Checking **record 1** reasoning');

        // Swapping to record2 collapses without destroying reasoning instance
        view.record = record2;
        expect(view.getPartsContainer().items[0]).toBe(reasoning);
        expect(reasoning.expanded).toBe(false);
        expect(reasoning.getReference('body').hidden).toBe(true);

        // Swapping back to record1 restores expanded state and resets parser cleanly
        view.record = record1;
        expect(reasoning.expanded).toBe(true);
        expect(reasoning.getReference('body').hidden).toBe(false);
        expect(reasoning.getReference('body').items[0].value).toBe('Checking **record 1** reasoning')
    });

    test('keeps announcement identity stable when record.id changes while internalId stays the same', () => {
        const activePart = {
                  endedAt  : null,
                  id       : 'r-stream',
                  startedAt: '2026-12-29T10:00:00.000Z',
                  text     : 'Thinking...',
                  type     : 'reasoning'
              },
              finishedPart = {
                  endedAt  : '2026-12-29T10:00:04.000Z',
                  id       : 'r-stream',
                  startedAt: '2026-12-29T10:00:00.000Z',
                  text     : 'Done thinking',
                  type     : 'reasoning'
              },
              record = {
                  [internalId]: 'record-internal-1',
                  id          : 'tmp-1',
                  parts       : [activePart],
                  role        : 'assistant',
                  status      : 'streaming'
              };

        const cmp = track(Neo.create(FixedClockReasoning, {
            appName,
            part  : activePart,
            record
        }));

        const keyBefore = cmp.getIdentityKey(activePart);

        record.id = 'msg-final';
        cmp.part  = finishedPart;

        const keyAfter = cmp.getIdentityKey(finishedPart);

        expect(keyAfter).toBe(keyBefore);
        expect(readHeaderNodes(cmp).labelNode.text).toBe('Thought for 4 s');
        expect(readHeaderNodes(cmp).liveNode.text).toBe('Thought for 4 s')
    })
});
