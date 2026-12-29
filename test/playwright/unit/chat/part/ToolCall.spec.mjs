import {setup} from '../../../setup.mjs';

const appName = 'ChatPartToolCallTest';

setup({
    appConfig: {
        name: appName
    }
});

import fs                  from 'node:fs';
import path                from 'node:path';
import {fileURLToPath}     from 'node:url';
import {test, expect}      from '@playwright/test';
import Neo                 from '../../../../../src/Neo.mjs';
import * as core           from '../../../../../src/core/_export.mjs';
import Component           from '../../../../../src/component/Base.mjs';
import ComponentController from '../../../../../src/controller/Component.mjs';
import Container           from '../../../../../src/container/Base.mjs';
import Catalog             from '../../../../../src/localization/Catalog.mjs';
import LocaleProvider      from '../../../../../src/localization/Provider.mjs';
import EventReducer        from '../../../../../src/chat/EventReducer.mjs';
import MessagesStore       from '../../../../../src/chat/store/Messages.mjs';
import MessageView         from '../../../../../src/chat/MessageView.mjs';
import ToolCall            from '../../../../../src/chat/part/ToolCall.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url)),
      REPO_ROOT = path.resolve(__dirname, '../../../../..');

class SummaryController extends ComponentController {
    static config = {
        className: 'ChatPartToolCallTest.SummaryController'
    }

    summarizeMetricCall(part) {
        return `Controller summary: ${part.name} (${part.parsedArgs?.cluster ?? 'unknown'})`
    }
}

Neo.setupClass(SummaryController);

class CustomRowsRenderer extends Component {
    static config = {
        className: 'ChatPartToolCallTest.CustomRowsRenderer',
        ntype    : 'test-chat-custom-rows-renderer',
        baseCls  : ['neo-test-custom-rows-renderer'],
        part_    : null,
        record   : null,
        rows_    : null
    }

    afterSetPart(value) {
        if (value && !this.rows) {
            this.text = `Custom part: ${value.name}`
        }
    }

    afterSetRows(value) {
        if (Array.isArray(value)) {
            this.text = `Rows: ${value.length}`
        }
    }
}

Neo.setupClass(CustomRowsRenderer);

/**
 * Recursively walks a VDOM tree collecting text and verifying no `html` property was injected.
 * @param {Object|null} node
 * @param {Object}      [acc]
 * @returns {{hasHtml: Boolean, text: String}}
 */
function inspectVdom(node, acc={hasHtml: false, text: ''}) {
    if (!node || typeof node !== 'object') {
        return acc
    }

    if (node.componentId) {
        const cmp = Neo.getComponent(node.componentId);
        if (cmp) {
            inspectVdom(cmp.vdom, acc)
        }
        return acc
    }

    if (node.html !== undefined && node.html !== null) {
        acc.hasHtml = true
    }

    if (typeof node.text === 'string') {
        acc.text += `${node.text}\n`
    }

    if (Array.isArray(node.cn)) {
        for (const child of node.cn) {
            inspectVdom(child, acc)
        }
    }

    return acc
}

/**
 * @summary Unit tests for Neo.chat.part.ToolCall and its MessageView integration seams.
 */
test.describe('Neo.chat.part.ToolCall', () => {
    let instance;

    test.afterEach(() => {
        instance?.destroy();
        instance = null
    });

    test('renders all 6 lifecycle states with distinct non-color glyphs, labels, and single AT announcements per transition', () => {
        const statuses      = ['streaming', 'running', 'waiting', 'done', 'failed', 'stopped'],
              seenIcons     = new Set(),
              seenLabels    = new Set(),
              announcements = [];

        instance = Neo.create(ToolCall, {
            appName,
            part: {
                args     : '{"q":',
                endedAt  : null,
                id       : 'tc-states',
                name     : 'search_docs',
                startedAt: '2026-12-29T10:00:00.000Z',
                status   : 'streaming',
                type     : 'toolCall'
            }
        });

        const liveRegion = instance.getReference('live-region'),
              statusCmp  = instance.getReference('status'),
              origUpdate = liveRegion.update.bind(liveRegion);

        let liveUpdateCalls = 0;

        liveRegion.update = (...args) => {
            liveUpdateCalls++;
            announcements.push(liveRegion.text);
            return origUpdate(...args)
        };

        // Initial streaming state already announced once
        expect(liveRegion.vdom['aria-live']).toBe('polite');
        expect(liveRegion.vdom.role).toBe('status');
        expect(liveRegion.text).toBe('search_docs: Streaming');
        seenIcons.add(statusCmp.iconCls);
        seenLabels.add(statusCmp.text);

        // Repeated argument chunks with identical status emit ZERO extra AT announcements
        instance.part = {...instance.part, args: '{"q":"neo'};
        instance.part = {...instance.part, args: '{"q":"neo.mjs"}'};
        expect(liveUpdateCalls).toBe(0);
        expect(announcements).toEqual([]);

        // Transition through every remaining state
        for (const nextStatus of statuses.slice(1)) {
            instance.part = {
                ...instance.part,
                endedAt: '2026-12-29T10:00:02.000Z',
                status : nextStatus
            };

            expect(instance.cls).toContain(`neo-chat-part-tool-call-status-${nextStatus}`);
            expect(instance.vdom['data-status']).toBe(nextStatus);
            expect(statusCmp.hidden).toBe(false);
            seenIcons.add(statusCmp.iconCls);
            seenLabels.add(statusCmp.text)
        }

        // Every one of the 6 states has a unique icon and a unique text label (readable without color)
        expect(seenIcons.size).toBe(6);
        expect(seenLabels.size).toBe(6);

        // Exactly 1 AT announcement per status transition (5 transitions after initial streaming)
        expect(announcements).toEqual([
            'search_docs: Running',
            'search_docs: Waiting',
            'search_docs: Done',
            'search_docs: Failed',
            'search_docs: Stopped'
        ]);

        // Swapping to a different part resets AT tracking without spuriously announcing historical calls
        const countBeforeSwap = liveUpdateCalls;
        instance.part = {
            id    : 'tc-other',
            name  : 'other_tool',
            status: 'done',
            type  : 'toolCall'
        };
        expect(liveRegion.text).toBe('');
        expect(liveUpdateCalls).toBeLessThanOrEqual(countBeforeSwap + 1)
    });

    test('streams raw argument fragments without calling JSON.parse mid-stream and switches to key/value pairs once completed', () => {
        const origParse  = JSON.parse;
        let   parseCalls = 0;

        JSON.parse = (...args) => {
            parseCalls++;
            return origParse(...args)
        };

        try {
            instance = Neo.create(ToolCall, {
                appName,
                expanded: true,
                part    : {
                    args  : '{"branch":',
                    id    : 'tc-stream',
                    name  : 'check_build',
                    status: 'streaming',
                    type  : 'toolCall'
                }
            });

            const argsContent = instance.getReference('args-content');

            expect(parseCalls).toBe(0);
            expect(argsContent.vdom.cn[0].tag).toBe('pre');
            expect(argsContent.vdom.cn[0].cls).toContain('neo-chat-part-tool-call-args-stream');
            expect(argsContent.vdom.cn[0].cn[0].text).toBe('{"branch":');

            // Additional streaming fragments never call JSON.parse
            parseCalls    = 0;
            instance.part = {...instance.part, args: '{"branch":"release-candidate", "dryRun":true}'};
            const streamingParseCalls = parseCalls;
            expect(streamingParseCalls).toBe(0);
            expect(argsContent.vdom.cn[0].tag).toBe('pre');
            expect(argsContent.vdom.cn[0].cn[0].text).toBe('{"branch":"release-candidate", "dryRun":true}');

            // Transition to running parses once (or uses parsedArgs) and renders structured <dl> key/value rows
            instance.part = {
                ...instance.part,
                parsedArgs: {branch: 'release-candidate', dryRun: true},
                status    : 'running'
            };

            expect(argsContent.vdom.cn[0].tag).toBe('dl');
            expect(argsContent.vdom.cn[0].cn).toHaveLength(2);
            expect(argsContent.vdom.cn[0].cn[0].cn[0].text).toBe('branch');
            expect(argsContent.vdom.cn[0].cn[0].cn[1].text).toBe('release-candidate');
            expect(argsContent.vdom.cn[0].cn[1].cn[0].text).toBe('dryRun');
            expect(argsContent.vdom.cn[0].cn[1].cn[1].text).toBe('true')
        } finally {
            JSON.parse = origParse
        }
    });

    test('truncates 5 MB multi-line and single-line results to 200 lines in < 50 ms while Copy copies the full result', async () => {
        // Build a > 5 MB multi-line log string (~55,000 lines * ~96 chars)
        const line  = '2026-12-29T10:00:00.000Z [INFO] worker=app subsystem=chat payload=0123456789abcdef0123456789abc';
        const lines = new Array(55000);
        for (let i = 0; i < lines.length; i++) {
            lines[i] = `${String(i + 1).padStart(5, '0')} ${line}`
        }
        const bigOutput = lines.join('\n');

        expect(bigOutput.length).toBeGreaterThan(5 * 1024 * 1024);

        instance = Neo.create(ToolCall, {
            appName,
            part: {
                id    : 'tc-big',
                name  : 'dump_logs',
                result: bigOutput,
                status: 'done',
                type  : 'toolCall'
            }
        });

        // Collapsed card does not instantiate body children at all
        expect(instance.getReference('body').items).toHaveLength(0);

        const t0 = performance.now();
        instance.expanded = true;
        const elapsedMs = performance.now() - t0;

        expect(elapsedMs).toBeLessThan(50);

        const resultSlot = instance.getReference('result-slot'),
              preview    = resultSlot.items[0],
              codeText   = preview.vdom.cn[0].cn[0].text,
              noticeText = preview.vdom.cn[1].text;

        expect(codeText.split('\n')).toHaveLength(200);
        expect(codeText).toContain('00001 ');
        expect(codeText).toContain('00200 ');
        expect(codeText).not.toContain('00201 ');
        expect(noticeText).toContain('200');
        expect(noticeText).toContain('54,800');
        expect(noticeText).toContain('MB');

        // Also test a 5 MB single-line string (no newlines) — char-capped in < 50 ms
        const singleLine5Mb = 'x'.repeat(5 * 1024 * 1024 + 128),
              t1            = performance.now();

        instance.part = {
            id    : 'tc-big-single',
            name  : 'dump_blob',
            result: singleLine5Mb,
            status: 'done',
            type  : 'toolCall'
        };

        const singleElapsed = performance.now() - t1;
        expect(singleElapsed).toBeLessThan(50);
        expect(preview.vdom.cn[0].cn[0].text.length).toBe(instance.maxResultChars);
        expect(preview.vdom.cn[1].text).toContain('MB');

        // Copy result copies the FULL untruncated 5 MB result (not the truncated preview)
        const prevMain = Neo.main,
              written  = [],
              copyLog  = [];

        Neo.main = {
            ...(prevMain || {}),
            DomAccess: {
                ...(prevMain?.DomAccess || {}),
                writeClipboardText: async payload => {
                    written.push(payload);
                    return true
                }
            }
        };

        try {
            instance.on('copy', data => copyLog.push(data));
            const copied = await instance.onCopyResultClick();

            expect(copied).toBe(true);
            expect(written[0].text.length).toBe(singleLine5Mb.length);
            expect(copyLog[0]).toMatchObject({
                component: instance,
                copied   : true,
                target   : 'result'
            })
        } finally {
            Neo.main = prevMain
        }
    });

    test('renders untrusted markup via text exclusively (zero html injection in VDOM)', () => {
        const xss = '<img src=x onerror="window.__xss=1"><script>alert(1)</script>';

        instance = Neo.create(ToolCall, {
            appName,
            expanded: true,
            part    : {
                args      : JSON.stringify({[xss]: xss}),
                id        : 'tc-xss',
                name      : xss,
                parsedArgs: {[xss]: xss},
                result    : xss,
                status    : 'done',
                type      : 'toolCall'
            }
        });

        const headerInfo = inspectVdom(instance.getReference('header').vdom),
              argsInfo   = inspectVdom(instance.getReference('args-content').vdom),
              resultInfo = inspectVdom(instance.getReference('result-slot').items[0].vdom);

        expect(headerInfo.hasHtml).toBe(false);
        expect(argsInfo.hasHtml).toBe(false);
        expect(resultInfo.hasHtml).toBe(false);
        expect(headerInfo.text).toContain(xss);
        expect(argsInfo.text).toContain(xss);
        expect(resultInfo.text).toContain(xss)
    });

    test('summarize supports function, controller method name, and default shortened first text argument', () => {
        const longText = 'A'.repeat(120),
              part     = {
                  id        : 'tc-sum',
                  name      : 'query_staging_metrics',
                  parsedArgs: {cluster: 'staging-eu-1', count: 5, note: longText},
                  status    : 'done',
                  type      : 'toolCall'
              };

        // 1. Default fallback picks first non-empty string argument
        instance = Neo.create(ToolCall, {appName, part});
        expect(instance.getReference('summary').text).toBe('staging-eu-1');

        // Long string gets shortened with ellipsis
        instance.part = {...part, parsedArgs: {count: 5, note: longText}};
        expect(instance.getReference('summary').text.length).toBe(instance.maxSummaryLength);
        expect(instance.getReference('summary').text.endsWith('…')).toBe(true);
        instance.destroy();

        // 2. Direct function
        instance = Neo.create(ToolCall, {
            appName,
            part,
            summarize: (p, cmp) => `${p.name}::${cmp.ntype}`
        });
        expect(instance.getReference('summary').text).toBe('query_staging_metrics::chat-part-tool-call');
        instance.destroy();

        // 3. Controller method name resolved via getController()
        const wrapper = Neo.create(Container, {
            appName,
            controller: SummaryController,
            items     : [{
                module   : ToolCall,
                part,
                reference: 'tool-card',
                summarize: 'summarizeMetricCall'
            }]
        });

        instance = wrapper;
        expect(wrapper.getReference('tool-card').getReference('summary').text)
            .toBe('Controller summary: query_staging_metrics (staging-eu-1)')
    });

    test('renderers_ deep-merges custom result renderers, mounts lazily on first open, and swaps cleanly', () => {
        let factoryCalls = 0;

        instance = Neo.create(ToolCall, {
            appName,
            part: {
                id    : 'tc-rows',
                name  : 'query_rows',
                result: JSON.stringify([{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}]),
                status: 'done',
                type  : 'toolCall'
            },
            renderers: {
                query_rows: part => {
                    factoryCalls++;
                    return {
                        module: CustomRowsRenderer,
                        rows  : JSON.parse(part.result)
                    }
                }
            }
        });

        // Lazy body: custom renderer is NOT invoked before first open
        expect(factoryCalls).toBe(0);
        expect(instance.getReference('body').items).toHaveLength(0);

        // First open invokes factory and mounts CustomRowsRenderer
        instance.expanded = true;
        expect(factoryCalls).toBe(1);

        const resultSlot = instance.getReference('result-slot');
        expect(resultSlot.items[0]).toBeInstanceOf(CustomRowsRenderer);
        expect(resultSlot.items[0].text).toBe('Rows: 2');

        // Runtime deep-merge preserves query_rows while adding second_tool
        instance.renderers = {
            second_tool: {module: CustomRowsRenderer}
        };
        expect(typeof instance.renderers.query_rows).toBe('function');
        expect(instance.renderers.second_tool.module).toBe(CustomRowsRenderer);

        // Switching to second_tool mounts the static config renderer with part injected
        instance.part = {
            id    : 'tc-second',
            name  : 'second_tool',
            result: 'ok',
            status: 'done',
            type  : 'toolCall'
        };
        expect(resultSlot.items[0]).toBeInstanceOf(CustomRowsRenderer);
        expect(resultSlot.items[0].text).toBe('Custom part: second_tool');

        // Switching to an unregistered tool restores the built-in text preview cleanly
        instance.part = {
            id    : 'tc-plain',
            name  : 'plain_tool',
            result: 'plain output',
            status: 'done',
            type  : 'toolCall'
        };
        expect(resultSlot.items[0]).not.toBeInstanceOf(CustomRowsRenderer);
        expect(resultSlot.items[0].vdom.cn[0].cn[0].text).toBe('plain output')
    });

    test('elapsed timer gates strictly on active status (ignoring EventReducer endedAt while running), freezes on terminal, and cleans up on destroy()', () => {
        const origSetInterval   = globalThis.setInterval,
              origClearInterval = globalThis.clearInterval,
              activeTimers      = new Map();

        let nextTimerId = 1000,
            clearCalls  = 0;

        globalThis.setInterval = (fn, delay) => {
            const id = nextTimerId++;
            activeTimers.set(id, {delay, fn});
            return id
        };
        globalThis.clearInterval = id => {
            if (activeTimers.delete(id)) {
                clearCalls++
            }
        };

        try {
            const startedAt = new Date(Date.now() - 3200).toISOString();

            // EventReducer#onToolCallEnd sets endedAt while status is still 'running'
            instance = Neo.create(ToolCall, {
                appName,
                part: {
                    endedAt: new Date(Date.now() - 3000).toISOString(),
                    id     : 'tc-run',
                    name   : 'slow_query',
                    startedAt,
                    status : 'running',
                    type   : 'toolCall'
                }
            });

            // Live 1-second timer MUST be active while status === 'running' despite endedAt being set
            expect(activeTimers.size).toBe(1);
            expect([...activeTimers.values()][0].delay).toBe(1000);
            expect(instance.getReference('duration').text).toMatch(/^\d+s$/);

            // Transition to terminal 'done' freezes strictly at endedAt - startedAt and clears timer
            instance.part = {
                endedAt  : '2026-12-29T10:00:01.380Z',
                id       : 'tc-run',
                name     : 'slow_query',
                startedAt: '2026-12-29T10:00:00.000Z',
                status   : 'done',
                type     : 'toolCall'
            };

            expect(activeTimers.size).toBe(0);
            expect(clearCalls).toBe(1);
            expect(instance.getReference('duration').text).toBe('1.4s');

            // Recycled row swap to another active call starts fresh timer, destroy() clears it deterministically
            instance.part = {
                endedAt  : null,
                id       : 'tc-run-2',
                name     : 'second_query',
                startedAt: new Date(Date.now() - 5000).toISOString(),
                status   : 'streaming',
                type     : 'toolCall'
            };
            expect(activeTimers.size).toBe(1);

            instance.destroy();
            instance = null;
            expect(activeTimers.size).toBe(0);
            expect(clearCalls).toBe(2)
        } finally {
            globalThis.setInterval   = origSetInterval;
            globalThis.clearInterval = origClearInterval
        }
    });

    test('MessageView integration: EventReducer tool-calls.jsonl replay, failed auto-open once, user collapse respected, and recycled-row survival', () => {
        const jsonlPath     = path.join(REPO_ROOT, 'resources/examples/chat/tool-calls.jsonl'),
              events        = fs.readFileSync(jsonlPath, 'utf8').trim().split('\n').map(line => JSON.parse(line)),
              store         = Neo.create(MessagesStore, {}),
              reducer       = Neo.create(EventReducer, {store}),
              expandedParts = new Set();

        try {
            // Apply events up to TOOL_CALL_END (all 3 tool calls running, none failed yet)
            const preResultEvents = events.slice(0, 19);
            reducer.apply(preResultEvents);

            const msg = store.get('msg-tools-1');
            expect(msg).toBeTruthy();

            instance = Neo.create(MessageView, {
                appName,
                expandedParts,
                record: msg
            });

            const toolParts = instance.getPartsContainer().items.filter(item => item instanceof ToolCall);
            expect(toolParts).toHaveLength(3);

            // All 3 start collapsed while running
            expect(toolParts.map(item => item.expanded)).toEqual([false, false, false]);
            expect(expandedParts.size).toBe(0);

            // Track expandedChange payload contract ({component, expanded, value})
            const expandedEvents = [];
            toolParts[1].on('expandedChange', data => expandedEvents.push(data));

            // Apply TOOL_CALL_RESULT events: tc-metrics fails (isError: true)!
            reducer.apply(events.slice(19));
            instance.record = store.get('msg-tools-1');

            // tc-build (done) stays collapsed, tc-metrics (failed) AUTO-OPENS ONCE, tc-migrations (done) stays collapsed
            expect(toolParts[0].expanded).toBe(false);
            expect(toolParts[1].expanded).toBe(true);
            expect(toolParts[2].expanded).toBe(false);
            expect(expandedEvents).toHaveLength(1);
            expect(expandedEvents[0]).toMatchObject({
                component: toolParts[1],
                expanded : true,
                value    : true
            });
            expect(expandedParts.has(JSON.stringify(['msg-tools-1', 'tc-metrics']))).toBe(true);

            // Frozen durations match exact endedAt - startedAt from tool-calls.jsonl
            expect(toolParts[0].getReference('duration').text).toBe('1.1s');
            expect(toolParts[1].getReference('duration').text).toBe('1.4s');
            expect(toolParts[2].getReference('duration').text).toBe('1.3s');

            // User opens tc-build, collapses failed tc-metrics
            toolParts[0].expanded = true;
            toolParts[1].expanded = false;

            expect(expandedParts.has(JSON.stringify(['msg-tools-1', 'tc-build']))).toBe(true);
            expect(expandedParts.has(JSON.stringify(['msg-tools-1', 'tc-metrics']))).toBe(false);

            // Re-assigning the same record does NOT re-open the user-collapsed failed tc-metrics
            instance.record = store.get('msg-tools-1');
            expect(toolParts[0].expanded).toBe(true);
            expect(toolParts[1].expanded).toBe(false);

            // Pooled row swap to another message with matching slot layout reuses toolParts[0] in place
            // and swapping back preserves tc-build open, tc-metrics collapsed, and exact durations
            const otherMsg = {
                id   : 'msg-other',
                parts: [
                    {id: 'r-other', text: 'Other thought', type: 'reasoning'},
                    {text: 'Other message', type: 'text'},
                    {endedAt: '2026-12-29T10:00:05.000Z', id: 'tc-x', name: 'ping', startedAt: '2026-12-29T10:00:00.000Z', status: 'done', type: 'toolCall'}
                ],
                role  : 'assistant',
                status: 'complete'
            };

            instance.record = otherMsg;
            const swappedTool = instance.getPartsContainer().items[2];
            expect(swappedTool).toBe(toolParts[0]);
            expect(swappedTool.expanded).toBe(false);
            expect(swappedTool.getReference('duration').text).toBe('5s');

            // Swap back to msg-tools-1
            instance.record = store.get('msg-tools-1');
            const restoredTools = instance.getPartsContainer().items.filter(item => item instanceof ToolCall);
            expect(restoredTools[0].expanded).toBe(true);
            expect(restoredTools[0].getReference('duration').text).toBe('1.1s');
            expect(restoredTools[1].expanded).toBe(false);
            expect(restoredTools[1].getReference('duration').text).toBe('1.4s')
        } finally {
            instance?.destroy();
            instance = null;
            reducer.destroy();
            store.destroy()
        }
    });

    test('ADR 0050, ADR 0046, [mergeFrom], and null part safety', () => {
        expect(Catalog.getDefinition('neo.chat.part.toolCall.status.failed')).toBeTruthy();
        expect(ToolCall.configDescriptors.part.blueprint).toBe(false);
        expect(ToolCall.configDescriptors.record.blueprint).toBe(false);
        expect(ToolCall.configDescriptors.expanded.blueprint).toBe(false);

        const provider = Neo.create(LocaleProvider, {
            catalogs: {
                de: {
                    'neo.chat.part.toolCall.action.copyArgs'  : 'Argumente kopieren',
                    'neo.chat.part.toolCall.section.arguments': 'Argumente',
                    'neo.chat.part.toolCall.status.done'      : 'Fertig'
                }
            },
            locale: 'en'
        });

        try {
            // Null part renders safe minimal empty card without throwing
            instance = Neo.create(ToolCall, {
                appName,
                bodyConfig    : {cls: ['custom-body-cls']},
                headerConfig  : {cls: ['custom-header-cls']},
                localeProvider: provider,
                part          : null
            });

            expect(instance.cls).toContain('neo-chat-part-tool-call-empty');
            expect(instance.getReference('header').cls).toContain('custom-header-cls');
            expect(instance.getReference('body').cls).toContain('custom-body-cls');
            expect(instance.getAuthoredItems()).toBeUndefined();

            const blueprint = instance.toConfig();
            expect(blueprint.part).toBeUndefined();
            expect(blueprint.record).toBeUndefined();
            expect(blueprint.expanded).toBeUndefined();
            expect(blueprint.items).toBeUndefined();

            // Live locale switch updates status badge & expanded section headings
            instance.part     = {args: '{"a":1}', id: 'tc-i18n', name: 'run_check', parsedArgs: {a: 1}, status: 'done', type: 'toolCall'};
            instance.expanded = true;

            expect(instance.getReference('status').text).toBe('Done');
            expect(instance.getReference('args-title').text).toBe('Arguments');
            expect(instance.getReference('copy-args-button').text).toBe('Copy arguments');

            provider.locale = 'de';

            expect(instance.getReference('status').text).toBe('Fertig');
            expect(instance.getReference('args-title').text).toBe('Argumente');
            expect(instance.getReference('copy-args-button').text).toBe('Argumente kopieren')
        } finally {
            instance?.destroy();
            instance = null;
            provider.destroy()
        }
    })
});
