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
        instance = null;
        ToolCall.announcedStates.clear()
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

    test('truncates 5 MB multi-line and single-line results to 200 lines in a single pass while Copy copies the full result', async () => {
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

        const truncateText = instance.truncateText.bind(instance);
        let   passes       = 0;

        instance.truncateText = (...args) => {
            passes++;
            return truncateText(...args)
        };

        instance.expanded = true;
        expect(passes).toBe(1);

        const resultSlot = instance.getReference('result-slot'),
              preview    = resultSlot.items[0],
              codeText   = preview.vdom.cn[0].cn[0].text,
              noticeText = preview.vdom.cn[1].text;

        expect(codeText.split('\n')).toHaveLength(200);
        expect(codeText).toContain('00001 ');
        expect(codeText).toContain('00200 ');
        expect(codeText).not.toContain('00201 ');
        expect(noticeText).toContain('200');
        expect(noticeText).toContain((54800).toLocaleString());
        expect(noticeText).toContain('MB');

        // Also test a 5 MB single-line string (no newlines) — char-capped in one more pass
        const singleLine5Mb = 'x'.repeat(5 * 1024 * 1024 + 128);

        instance.part = {
            id    : 'tc-big-single',
            name  : 'dump_blob',
            result: singleLine5Mb,
            status: 'done',
            type  : 'toolCall'
        };

        expect(passes).toBe(2);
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

    test('renders untrusted markup via text exclusively and resists prototype-property tool names', () => {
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
        expect(resultInfo.text).toContain(xss);

        // Prototype-chain tool names never resolve Object.prototype properties, never throw,
        // preserve part.id intact, and fall back to the default result preview
        for (const protoName of ['constructor', 'valueOf', '__proto__']) {
            const part = {
                args      : '{"ok":true}',
                id        : `tc-proto-${protoName}`,
                name      : protoName,
                parsedArgs: {ok: true},
                result    : `safe result for ${protoName}`,
                status    : 'done',
                type      : 'toolCall'
            };

            instance.part     = part;
            instance.expanded = true;

            expect(part.id).toBe(`tc-proto-${protoName}`);
            const preview = instance.getReference('result-slot').items[0];
            expect(preview).toBeTruthy();
            expect(inspectVdom(preview.vdom).text).toContain(`safe result for ${protoName}`)
        }

        // Custom renderer factory returning an object with id/reference must not mutate caller object
        const callerConfig = {id: 'keep-caller-id', module: CustomRowsRenderer, reference: 'keep-ref', rows: [1, 2, 3]};
        instance.renderers = {safe_factory: () => callerConfig};
        instance.part      = {id: 'tc-factory-no-mutate', name: 'safe_factory', result: '[]', status: 'done', type: 'toolCall'};

        expect(callerConfig.id).toBe('keep-caller-id');
        expect(callerConfig.reference).toBe('keep-ref');
        expect(instance.getReference('result-slot').items[0]).toBeInstanceOf(CustomRowsRenderer);
        expect(instance.getReference('result-slot').items[0].id).not.toBe('keep-caller-id')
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

    test('elapsed timer ticks while running with null endedAt, keeps accessible button name stable across ticks, freezes on terminal, and cleans up on destroy()', () => {
        const origSetInterval   = globalThis.setInterval,
              origClearInterval = globalThis.clearInterval,
              activeTimers      = new Map();

        let nextTimerId = 1000,
            clearCalls  = 0,
            nowMs       = Date.parse('2026-12-29T10:00:03.200Z');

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

        /**
         * Computes accessible text of a VDOM subtree by omitting nodes with `aria-hidden="true"` or `removeDom: true`.
         * @param {Object|null} node
         * @returns {String}
         */
        const accessibleText = node => {
            if (!node || typeof node !== 'object' || node.removeDom || node['aria-hidden'] === 'true') {
                return ''
            }
            if (node.componentId) {
                const cmp = Neo.getComponent(node.componentId);
                return cmp && !cmp.hidden ? accessibleText(cmp.vdom) : ''
            }
            const parts = [];
            if (typeof node.text === 'string' && node.text.trim()) parts.push(node.text.trim());
            if (Array.isArray(node.cn)) {
                for (const child of node.cn) {
                    const t = accessibleText(child);
                    if (t) parts.push(t)
                }
            }
            return parts.join(' ')
        };

        try {
            const startedAt = '2026-12-29T10:00:00.000Z';

            instance = Neo.create(ToolCall, {
                appName,
                part: {
                    args      : '{"path":"src/chat/part/ToolCall.mjs"}',
                    endedAt   : null,
                    id        : 'tc-run',
                    name      : 'read_file',
                    parsedArgs: {path: 'src/chat/part/ToolCall.mjs'},
                    startedAt,
                    status    : 'running',
                    type      : 'toolCall'
                }
            });
            instance.getNow = () => nowMs;
            instance.syncDuration();

            const header   = instance.getReference('header'),
                  duration = instance.getReference('duration');

            // Live 1-second timer is active while running with null endedAt
            expect(activeTimers.size).toBe(1);
            expect([...activeTimers.values()][0].delay).toBe(1000);
            expect(duration.text).toBe('3s');
            expect(duration.vdom['aria-hidden']).toBe('true');

            const nameBeforeTick = accessibleText(header.vdom);
            expect(nameBeforeTick).toBe('read_file src/chat/part/ToolCall.mjs Running');

            // Advance 3 timer ticks: visible duration ticks 4s -> 5s -> 6s, accessible name stays identical
            const tickFn = [...activeTimers.values()][0].fn;
            for (const expectedSec of ['4s', '5s', '6s']) {
                nowMs += 1000;
                tickFn();
                expect(duration.text).toBe(expectedSec);
                expect(duration.vdom['aria-hidden']).toBe('true');
                expect(accessibleText(header.vdom)).toBe(nameBeforeTick)
            }

            // Transition to terminal 'done' freezes strictly at endedAt - startedAt, clears timer,
            // and removes aria-hidden so final duration is exposed in the accessible name
            instance.part = {
                ...instance.part,
                endedAt: '2026-12-29T10:00:01.380Z',
                status : 'done'
            };

            expect(activeTimers.size).toBe(0);
            expect(clearCalls).toBe(1);
            expect(duration.text).toBe('1.4s');
            expect(duration.vdom['aria-hidden']).toBeUndefined();
            expect(accessibleText(header.vdom)).toBe('read_file src/chat/part/ToolCall.mjs 1.4s Done');

            // Recycled row swap to another active call starts fresh timer, destroy() clears it deterministically
            instance.part = {
                endedAt  : null,
                id       : 'tc-run-2',
                name     : 'second_query',
                startedAt: '2026-12-29T10:00:01.000Z',
                status   : 'streaming',
                type     : 'toolCall'
            };
            expect(activeTimers.size).toBe(1);
            expect(duration.vdom['aria-hidden']).toBe('true');

            instance.destroy();
            instance = null;
            expect(activeTimers.size).toBe(0);
            expect(clearCalls).toBe(2)
        } finally {
            globalThis.setInterval   = origSetInterval;
            globalThis.clearInterval = origClearInterval
        }
    });

    test('row-recycling across part types does not re-announce running tool call on return, and announces subsequent done/failed once', () => {
        const runningPart = {
                  endedAt  : null,
                  id       : 'tc-recycle-live',
                  name     : 'read_file',
                  startedAt: '2026-12-29T10:00:00.000Z',
                  status   : 'running',
                  type     : 'toolCall'
              },
              toolMsg = {
                  id    : 'msg-tool-running',
                  parts : [runningPart],
                  role  : 'assistant',
                  status: 'streaming'
              },
              textMsg = {
                  id    : 'msg-text-only',
                  parts : [{id: 't-only', text: 'Interim plain text message', type: 'text'}],
                  role  : 'assistant',
                  status: 'complete'
              };

        instance = Neo.create(MessageView, {appName, record: toolMsg});

        const firstTool = instance.getPartsContainer().items[0];
        expect(firstTool).toBeInstanceOf(ToolCall);
        expect(firstTool.getReference('live-region').text).toBe('read_file: Running');

        // Swap row to text part (destroys ToolCall) and back to the same running toolCall 3 times
        let currentTool = firstTool;
        for (let cycle = 0; cycle < 3; cycle++) {
            const prevTool = currentTool;
            instance.record = textMsg;
            expect(prevTool.isDestroyed).toBe(true);

            instance.record = toolMsg;
            currentTool     = instance.getPartsContainer().items[0];
            expect(currentTool).toBeInstanceOf(ToolCall);
            expect(currentTool).not.toBe(prevTool);
            expect(currentTool.getReference('live-region').text || '').toBe('')
        }

        // Subsequent genuine transition running -> done announces exactly once
        const liveRegion = currentTool.getReference('live-region'),
              origUpdate = liveRegion.update.bind(liveRegion),
              emitted    = [];

        liveRegion.update = (...args) => {
            emitted.push(liveRegion.text);
            return origUpdate(...args)
        };

        const doneMsg = {
            ...toolMsg,
            parts : [{...runningPart, endedAt: '2026-12-29T10:00:05.000Z', status: 'done'}],
            status: 'complete'
        };

        instance.record = doneMsg;
        expect(liveRegion.text).toBe('read_file: Done');
        expect(emitted).toEqual(['read_file: Done']);

        // Recycling the completed part again emits zero duplicate announcements
        instance.record = textMsg;
        instance.record = doneMsg;
        expect(instance.getPartsContainer().items[0].getReference('live-region').text || '').toBe('')
    });

    test('failed and stopped runs after TOOL_CALL_END render true execution duration instead of argument-streaming time', () => {
        const t0      = 1770004000000,
              store   = Neo.create(MessagesStore, {}),
              reducer = Neo.create(EventReducer, {store});

        try {
            reducer.apply([
                {type: 'RUN_STARTED', runId: 'run-fail-dur', timestamp: t0},
                {type: 'TOOL_CALL_START', toolCallId: 'tc-fail-13s', toolCallName: 'run_tests', parentMessageId: 'm-fail-13s', timestamp: t0},
                {type: 'TOOL_CALL_ARGS', toolCallId: 'tc-fail-13s', delta: '{"suite":"unit"}'},
                {type: 'TOOL_CALL_END', toolCallId: 'tc-fail-13s', timestamp: t0 + 914},
                {type: 'RUN_ERROR', code: 'ETIMEOUT', message: 'Timed out', timestamp: t0 + 13000}
            ]);

            const failedPart = store.get('m-fail-13s').parts[0];
            expect(failedPart.status).toBe('failed');
            expect(failedPart.endedAt).toBe(new Date(t0 + 13000).toISOString());

            instance = Neo.create(ToolCall, {appName, part: failedPart});
            expect(instance.getReference('duration').text).toBe('13s');

            // Stopped call also renders true stop duration
            instance.part = {
                ...failedPart,
                endedAt: new Date(t0 + 13000).toISOString(),
                id     : 'tc-stop-13s',
                status : 'stopped'
            };
            expect(instance.getReference('duration').text).toBe('13s')
        } finally {
            instance?.destroy();
            instance = null;
            reducer.destroy();
            store.destroy()
        }
    });

    test('counts the hidden suffix exactly without allocating an encoded copy of the log', () => {
        instance = Neo.create(ToolCall, {appName});

        const encoder = ToolCall.textEncoder,
              limit   = 32768,
              sizes   = [];

        ToolCall.textEncoder = {
            encode(text) {
                const bytes = encoder.encode(text);
                sizes.push(bytes.byteLength);
                return bytes
            },
            encodeInto(text, buffer) {
                expect(text.length).toBeLessThanOrEqual(buffer.length);
                sizes.push(buffer.byteLength);
                return encoder.encodeInto(text, buffer)
            }
        };
        try {
            for (const suffix of [
                'x'.repeat(5 * 1024 * 1024),
                'x'.repeat(limit * 3) + '🌍',
                'α'.repeat(limit - 1) + '🌍漢',
                'α'.repeat(limit) + '🌍漢',
                'α'.repeat(limit + 1) + '🌍漢',
                '🌍'.repeat(limit) + '\ud800',
                '\udc00x\ud800',
                'line\n'.repeat(201000)
            ]) {
                const info = instance.truncateText('show' + suffix, {maxChars: 4});

                expect(info.text).toBe('show');
                expect(info.remainingBytes).toBe(Buffer.byteLength(suffix))
            }
            const split = instance.truncateText('🌍', {maxChars: 1});

            expect(split.remainingBytes).toBe(3);
            expect(sizes.length).toBeGreaterThan(0);
            expect(Math.max(...sizes)).toBeLessThanOrEqual(limit)
        } finally {
            ToolCall.textEncoder = encoder
        }
    });

    test('truncation reports UTF-8 byte length for multi-byte text and respects LocaleProvider formatting', () => {
        const greek    = 'α'.repeat(2000),
              provider = Neo.create(LocaleProvider, {locale: 'de'});

        try {
            instance = Neo.create(ToolCall, {
                appName,
                expanded      : true,
                localeProvider: provider,
                maxResultChars: 1000,
                part          : {
                    id    : 'tc-utf8',
                    name  : 'read_greek',
                    result: greek,
                    status: 'done',
                    type  : 'toolCall'
                }
            });

            // 1,000 remaining 'α' characters occupy 2,000 UTF-8 bytes (2.0 KB), not 1,000 B
            const info = instance.truncateText(greek, {maxChars: 1000});
            expect(info.truncated).toBe(true);
            expect(info.shownChars).toBe(1000);
            expect(info.remainingBytes).toBe(2000);

            const noticeText = instance.getReference('result-slot').items[0].vdom.cn[1].text;
            expect(noticeText).toContain('2.0 KB');
            expect(noticeText).toContain((1000).toLocaleString('de'))
        } finally {
            instance?.destroy();
            instance = null;
            provider.destroy()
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

            // Track expandedChange payload contract ({component, expanded, part, record})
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
                part     : toolParts[1].part,
                record   : store.get('msg-tools-1')
            });
            expect(Object.hasOwn(expandedEvents[0], 'value')).toBe(false);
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

    test('ADR 0046, [mergeFrom], and null part safety', () => {
        expect(Catalog.getDefinition('neo.chat.part.toolCall.status.failed')).toBeTruthy();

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
