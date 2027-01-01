import {setup} from '../../../setup.mjs';

const appName = 'MarkdownVdomComponentTest';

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

import {test, expect}                      from '@playwright/test';
import Neo                                 from '../../../../../src/Neo.mjs';
import * as core                           from '../../../../../src/core/_export.mjs';
import DomApiVnodeCreator                  from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper                          from '../../../../../src/vdom/Helper.mjs';
import {resolveAction, STRUCTURAL_ACTIONS} from '../../../../../src/vdom/util/DeltaGrammar.mjs';
import deCatalog                           from '../../../../../src/localization/catalogs/de.mjs';
import esCatalog                           from '../../../../../src/localization/catalogs/es.mjs';
import frCatalog                           from '../../../../../src/localization/catalogs/fr.mjs';
import HighlightJs                         from '../../../../../src/util/HighlightJs.mjs';
import MarkdownComponent                   from '../../../../../src/component/markdown/Component.mjs';
import VDomUtil                            from '../../../../../src/util/VDom.mjs';
import realHljs                            from '../../../../../dist/highlight/highlight.custom.js';

class CustomCodeMarkdown extends MarkdownComponent {
    static config = {
        className: 'Test.Unit.Markdown.CustomCodeMarkdown'
    }

    createCodeHeader(language) {
        return {
            tag: 'div',
            cls: ['neo-md-code-header', 'custom-header'],
            cn : [{tag: 'span', cls: ['custom-lang'], cn: [{vtype: 'text', text: language || 'raw'}]}]
        }
    }

    highlightCode(text) {
        return [{tag: 'span', cls: ['custom-tok'], cn: [{vtype: 'text', text}]}]
    }
}

Neo.setupClass(CustomCodeMarkdown);

/**
 * @summary Pins the streaming delta contract of the markdown component against the REAL differ.
 *
 * The parser-level spec proves id stability structurally; this suite proves what the ticket's
 * ACs actually demand — the delta shapes the engine emits when a mounted component streams:
 * tail growth must be in-place mutation (`updateVtext` / action-less `updateNode`), a new block
 * must be insert-only, and NO structural delta may ever target a settled block's id. Delta
 * classification imports the grammar kernel (one vocabulary, never re-derived).
 *
 * Capture-API epoch windows replace the per-call return assertions here once the DeltaCapture
 * utility lands on dev — the per-call `promiseUpdate()` return is the same producer surface,
 * asserted the legacy way to keep this slice dev-only-dependent.
 */
test.describe('Neo.component.markdown.Component — streaming deltas', () => {
    let component, runId = 0;

    const effectiveActions = deltas => deltas.map(delta => resolveAction(delta));

    const structuralTargets = deltas => deltas
        .filter(delta => STRUCTURAL_ACTIONS.has(resolveAction(delta)))
        .map(delta => delta.id ?? delta.vnode?.id ?? null);

    test.beforeEach(async () => {
        await Promise.resolve();
        runId++;
        component = Neo.create(MarkdownComponent, {
            appName,
            id        : `markdown-vdom-test-${runId}`,
            value     : '# Title\n\nStreaming wor',
            // This suite pins the PARSE-layer delta contract on raw block children;
            // windowed mode (spacers + eviction) has its own dedicated spec.
            virtualize: false
        });

        await component.initVnode();
        component.mounted = true
    });

    test.afterEach(() => {
        component.destroy();
        component = null
    });

    test('renders the initial value as block subtrees under the component root', () => {
        const cn = component.vdom.cn;

        expect(cn).toHaveLength(2);
        expect(cn[0].tag).toBe('h1');
        expect(cn[1].tag).toBe('p');
        cn.forEach(block => expect(block.id.startsWith(component.id)).toBe(true))
    });

    test('open-tail growth diffs as in-place mutation — never structural churn', async () => {
        component.setSilent({value: '# Title\n\nStreaming words arriving'});

        const {deltas} = await component.promiseUpdate();

        expect(deltas.length).toBeGreaterThan(0);
        // Every delta is in-place: updateVtext (text growth) or action-less updateNode.
        effectiveActions(deltas).forEach(action => {
            expect(['updateVtext', 'updateNode']).toContain(action)
        });
        expect(structuralTargets(deltas)).toEqual([])
    });

    test('a new block appends as insert-only; settled ids are never structurally touched', async () => {
        const settledIds = new Set();

        const collect = nodes => nodes.forEach(node => {
            node.id && settledIds.add(node.id);
            node.cn && collect(node.cn)
        });
        collect(component.vdom.cn);

        component.setSilent({value: '# Title\n\nStreaming wor\n\nA brand new paragraph'});

        const {deltas} = await component.promiseUpdate();

        const structural = deltas.filter(delta => STRUCTURAL_ACTIONS.has(resolveAction(delta)));

        // The new block arrives via insertNode; nothing structural targets a settled id.
        expect(structural.length).toBeGreaterThan(0);
        structural.forEach(delta => {
            expect(resolveAction(delta)).toBe('insertNode');
            const bornId = delta.vnode?.id;
            expect(bornId && settledIds.has(bornId)).toBe(false)
        })
    });

    test('a fence streaming across three value states settles without structural churn on close', async () => {
        component.setSilent({value: '# Title\n\nStreaming wor\n\n```js\nconst a = 1;'});
        await component.promiseUpdate();

        const codeBlock = component.vdom.cn.at(-1);

        expect(codeBlock.tag).toBe('div');
        expect(codeBlock.cls).toEqual(['neo-md-code-block']);
        expect(codeBlock.cn[1].tag).toBe('pre');

        component.setSilent({value: '# Title\n\nStreaming wor\n\n```js\nconst a = 1;\nconst b = 2;\n```'});

        const {deltas} = await component.promiseUpdate();

        // The fence closes by mutating the SAME code-block root in place.
        expect(component.vdom.cn.at(-1).id).toBe(codeBlock.id);
        structuralTargets(deltas).forEach(id => {
            expect(id).not.toBe(codeBlock.id)
        })
    });

    test('clearing the value empties the block set', async () => {
        component.setSilent({value: null});
        await component.promiseUpdate();

        expect(component.vdom.cn).toEqual([])
    });

    test('clear-then-replay of the IDENTICAL source births fresh ids — null is a reset boundary', async () => {
        const beforeIds = new Set();

        const collect = (nodes, bucket) => nodes.forEach(node => {
            node.id && bucket.add(node.id);
            node.cn && collect(node.cn, bucket)
        });
        collect(component.vdom.cn, beforeIds);

        expect(beforeIds.size).toBeGreaterThan(0);

        // The wipe: a nullish value resets the parser ledger along with the rendered blocks.
        component.setSilent({value: null});
        await component.promiseUpdate();

        // Replaying the EXACT same source must not resurrect the cleared ids — the stale-memo
        // path would re-emit the memoized blocks reference-identically.
        component.setSilent({value: '# Title\n\nStreaming wor'});
        await component.promiseUpdate();

        const afterIds = new Set();

        collect(component.vdom.cn, afterIds);

        expect(afterIds.size).toBeGreaterThan(0);
        expect([...afterIds].filter(id => beforeIds.has(id))).toEqual([]);
        expect(component.vdom.cn).toHaveLength(2)
    });
});

test.describe('Neo.component.markdown.Component — syntax highlighting, copy, and localization', () => {
    let component, originalHljs, originalWriteClipboardDescriptor, runId = 0;

    const restoreDescriptor = (target, key, descriptor) => {
        if (descriptor) {
            Object.defineProperty(target, key, descriptor)
        } else {
            delete target[key]
        }
    };

    const textOf = nodes => nodes.map(node =>
        node.vtype === 'text' ? node.text : textOf(node.cn ?? [])
    ).join('');

    const flattenEmitter = node => {
        if (typeof node === 'string') {
            return node
        }

        return (node.children ?? []).map(flattenEmitter).join('')
    };

    const collectRawHtml = (nodes, hits = []) => {
        for (const node of nodes) {
            if ('html' in node || 'innerHTML' in node) {
                hits.push(node)
            }

            node.cn && collectRawHtml(node.cn, hits)
        }

        return hits
    };

    const assertNoHtml = nodes => {
        expect(collectRawHtml(nodes)).toEqual([])
    };

    const findCopyButton = node => VDomUtil.find(node, {cls: 'neo-md-code-copy'}, false)?.vdom;

    const getCodeNode = block => block.cn[1].cn[0];

    test.beforeEach(async () => {
        await Promise.resolve();
        runId++;
        originalHljs                     = HighlightJs.hljs;
        originalWriteClipboardDescriptor = Object.getOwnPropertyDescriptor(Neo.main.DomAccess, 'writeClipboardText');
        HighlightJs.hljs                 = realHljs
    });

    test.afterEach(() => {
        component?.destroy();
        component        = null;
        HighlightJs.hljs = originalHljs;
        restoreDescriptor(Neo.main.DomAccess, 'writeClipboardText', originalWriteClipboardDescriptor)
    });

    test('1,000-line streaming highlight stays linear and under 200ms on public value path across chunk cadences', async () => {
        const lines = Array.from({length: 1000}, (_, i) =>
            `export function compute_${i}(value) { return value * ${i + 1} + "row_${i}"; }`
        );
        const fullCode = lines.join('\n');

        // 1. Cadence-forced path (every 100-line chunk triggers a live highlight — mirrors >=200ms LLM cadence)
        component = Neo.create(MarkdownComponent, {
            appName,
            highlightThrottleMs: 0,
            id                 : `markdown-perf-cadence-${runId}`,
            value              : '',
            virtualize         : false
        });

        await component.initVnode();
        component.mounted = true;

        let cadenceMs    = 0,
            cadenceChars = 0,
            cadenceCalls = 0;

        const origCadence = component.highlightCode.bind(component);

        component.highlightCode = (text, lang) => {
            const start = performance.now(),
                  out   = origCadence(text, lang);

            cadenceMs    += performance.now() - start;
            cadenceChars += text.length;
            cadenceCalls++;
            return out
        };

        let source = '```javascript\n';

        for (let chunk = 0; chunk < 10; chunk++) {
            source += lines.slice(chunk * 100, (chunk + 1) * 100).join('\n') + '\n';
            component.value = source;
            await component.promiseUpdate();
            expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe(lines.slice(0, (chunk + 1) * 100).join('\n') + '\n')
        }

        source += '```\n';
        component.value = source;
        await component.promiseUpdate();

        console.log(
            `[25210 perf cadence] 10x100 lines + close: ${cadenceMs.toFixed(2)}ms across ${cadenceCalls} calls (${cadenceChars} chars vs ${fullCode.length} source)`
        );

        expect(cadenceMs).toBeLessThan(200);
        expect(cadenceCalls).toBe(11);
        expect(cadenceChars).toBe(fullCode.length * 2);
        expect(getCodeNode(component.vdom.cn[0]).cls).toEqual(['language-javascript', 'hljs']);
        expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe(fullCode);
        assertNoHtml(component.vdom.cn);

        const stripIds = node => node.vtype === 'text'
            ? {vtype: 'text', text: node.text}
            : {tag: node.tag, cls: node.cls, cn: (node.cn ?? []).map(stripIds)};

        const expectedFinal = origCadence(fullCode, 'javascript'),
              actualFinal   = getCodeNode(component.vdom.cn[0]).cn.map(stripIds),
              firstDiffIdx  = actualFinal.findIndex((node, idx) => JSON.stringify(node) !== JSON.stringify(expectedFinal[idx]));

        expect(actualFinal.length).toBe(expectedFinal.length);
        expect(firstDiffIdx, firstDiffIdx === -1 ? '' : `diff@${firstDiffIdx}: ${JSON.stringify(actualFinal[firstDiffIdx])} vs ${JSON.stringify(expectedFinal[firstDiffIdx])}`).toBe(-1);

        // 2. Single-pass open + close with identical text must not highlight the 1,000 lines twice
        component.destroy();
        component = Neo.create(MarkdownComponent, {
            appName,
            id        : `markdown-perf-single-${runId}`,
            value     : '',
            virtualize: false
        });

        await component.initVnode();
        component.mounted = true;

        let singleMs    = 0,
            singleChars = 0,
            singleCalls = 0;

        const origSingle = component.highlightCode.bind(component);

        component.highlightCode = (text, lang) => {
            const start = performance.now(),
                  out   = origSingle(text, lang);

            singleMs    += performance.now() - start;
            singleChars += text.length;
            singleCalls++;
            return out
        };

        component.value = '```javascript\n' + fullCode + '\n';
        await component.promiseUpdate();
        component.value = '```javascript\n' + fullCode + '\n```\n';
        await component.promiseUpdate();

        console.log(
            `[25210 perf single-pass close] 1,000 lines open->close: ${singleMs.toFixed(2)}ms across ${singleCalls} call (${singleChars} chars)`
        );

        expect(singleCalls).toBe(1);
        expect(singleChars).toBe(fullCode.length);
        expect(singleMs).toBeLessThan(200);
        expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe(fullCode)
    });

    test('incremental streaming preserves multi-line comments, template strings, and cross-line lookbacks on close', async () => {
        component = Neo.create(MarkdownComponent, {
            appName,
            highlightThrottleMs: 0,
            id                 : `markdown-multiline-${runId}`,
            value              : '',
            virtualize         : false
        });

        await component.initVnode();
        component.mounted = true;

        const inputs        = [];
        const origHighlight = component.highlightCode.bind(component);

        component.highlightCode = (text, lang) => {
            inputs.push(text);
            return origHighlight(text, lang)
        };

        // Chunk 1: ground state — sets checkpoint
        const c1 = 'const stable = 1;\n';
        // Chunk 2: opens a multi-line comment (non-ground state)
        const c2 = '/* open comment\nstill inside comment\n';
        // Chunk 3: closes the comment + opens template + cross-line extends lookback
        const c3 = 'end comment */\nconst tpl = `a\n${stable + 1}`;\nclass Child extends\n';
        // Chunk 4: finishes class + closes fence
        const c4 = '    Parent {}\n';

        let source = '```javascript\n' + c1;
        component.value = source;
        await component.promiseUpdate();

        source += c2;
        component.value = source;
        await component.promiseUpdate();

        // While open comment is live, lines inside it carry comment scope
        const openCommentNodes = getCodeNode(component.vdom.cn[0]).cn;

        expect(openCommentNodes.some(n => n.cls?.includes('hljs-comment') && textOf([n]).includes('still inside comment'))).toBe(true);

        source += c3;
        component.value = source;
        await component.promiseUpdate();

        // Chunk 3 re-highlighted from checkpoint (c2+c3), never re-processing c1
        expect(inputs[2]).not.toContain('const stable = 1;');
        expect(inputs[2]).toContain('/* open comment');
        expect(inputs[2]).toContain('end comment */');

        source += c4 + '```\n';
        component.value = source;
        await component.promiseUpdate();

        const fullCode = (c1 + c2 + c3 + c4).slice(0, -1),
              stripIds = node => node.vtype === 'text'
                  ? {vtype: 'text', text: node.text}
                  : {tag: node.tag, cls: node.cls, cn: (node.cn ?? []).map(stripIds)};

        // Final closed block reconciles cross-line lookback (`extends\n    Parent`) bit-identically
        expect(getCodeNode(component.vdom.cn[0]).cn.map(stripIds)).toEqual(origHighlight(fullCode, 'javascript'));
        expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe(fullCode);

        // Also verify YAML block scalars (including mid-line open splits and close-only splits),
        // XML multi-line tags, and Markdown Setext lookbacks match one-shot highlighting on close.
        for (const [lang, chunks, expectedCode] of [
            ['yaml',     ['service:\n  desc: |\n', '    line 1\n    line 2\n  name: neo\n'], 'service:\n  desc: |\n    line 1\n    line 2\n  name: neo'],
            ['yaml',     ['run: |\n  echo 1\n  ec', 'ho 2 3\n'],                              'run: |\n  echo 1\n  echo 2 3'],
            ['yaml',     ['run: |\n  echo 1\n', '  echo 2 3\n'],                             'run: |\n  echo 1\n  echo 2 3'],
            ['xml',      ['<div\n', '  class="a"\n  data-x="1"\n>\n  <span>ok</span>\n</div>\n'], '<div\n  class="a"\n  data-x="1"\n>\n  <span>ok</span>\n</div>'],
            ['markdown', ['# Heading\n\nFoo\n', '===\n\nTail\n'],                            '# Heading\n\nFoo\n===\n\nTail']
        ]) {
            component.value = '';
            await component.promiseUpdate();

            let s = `\`\`\`${lang}\n`;

            for (const ch of chunks) {
                s += ch;
                component.value = s;
                await component.promiseUpdate()
            }

            s += '```\n';
            component.value = s;
            await component.promiseUpdate();

            expect(getCodeNode(component.vdom.cn[0]).cn.map(stripIds)).toEqual(origHighlight(expectedCode, lang));
            expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe(expectedCode)
        }

        // Exact 2-step YAML repro: open chunk stops mid-line after first block-scalar line,
        // closing chunk finishes the line and closes the fence in the same assignment.
        component.value = '```yaml\nrun: |\n  echo 1\n  ec';
        await component.promiseUpdate();
        component.value = '```yaml\nrun: |\n  echo 1\n  echo 2 3\n```\n';
        await component.promiseUpdate();

        const yamlReproCode = 'run: |\n  echo 1\n  echo 2 3';

        expect(getCodeNode(component.vdom.cn[0]).cn.map(stripIds)).toEqual(origHighlight(yamlReproCode, 'yaml'));
        expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe(yamlReproCode)
    });

    test('10-language exact text fidelity, _emitter.root shape pin, scope mapping, and zero html/innerHTML', async () => {
        const samples = {
            bash      : '#!/usr/bin/env bash\nNAME="neo"\necho "Hello $NAME" | wc -c',
            css       : '.neo-md-code-block {\n    color: var(--neo-color-text-default);\n    margin: 0;\n}',
            javascript: 'class Child extends Parent {\n    // comment\n    greet(name) {\n        return `Hi ${name}` + 42;\n    }\n}',
            json      : '{\n  "name": "neo.mjs",\n  "count": 10,\n  "active": true\n}',
            markdown  : '# Heading\n\nA **bold** line with `inline` and [link](https://neomjs.com).',
            plaintext : 'Plain text with <script>alert(1)</script> & entities.',
            ruby      : 'class Greeter < Base\n  def hi(name)\n    puts "Hi #{name}"\n  end\nend',
            scss      : '$gap: 8px;\n.card {\n  &:hover { padding: $gap; }\n}',
            xml       : '<div class="box" data-id="1"><!-- note --><span>Hi &amp; bye</span></div>',
            yaml      : 'service:\n  name: neo-engine\n  replicas: 3\n  enabled: true'
        };

        component = Neo.create(MarkdownComponent, {
            appName,
            id        : `markdown-10lang-test-${runId}`,
            value     : '',
            virtualize: false
        });

        await component.initVnode();
        component.mounted = true;

        for (const [lang, code] of Object.entries(samples)) {
            // Pin private highlight.js _emitter.root shape directly.
            const result = realHljs.highlight(code, {language: lang});

            expect(result._emitter).toBeTruthy();
            expect(Array.isArray(result._emitter.root?.children)).toBe(true);
            expect(flattenEmitter(result._emitter.root)).toBe(code);

            component.value = '```' + lang + '\n' + code + '\n```\n';
            await component.promiseUpdate();

            const block    = component.vdom.cn[0],
                  codeNode = getCodeNode(block);

            expect(codeNode.cls).toEqual([`language-${lang}`, 'hljs']);
            expect(textOf(codeNode.cn), `exact text fidelity for ${lang}`).toBe(code);
            assertNoHtml(component.vdom.cn)
        }

        // Verify exact highlight.js scopeToCSSClass rules.
        expect(component.scopeToClasses('keyword')).toEqual(['hljs-keyword']);
        expect(component.scopeToClasses('title.function')).toEqual(['hljs-title', 'function_']);
        expect(component.scopeToClasses('title.class.inherited')).toEqual(['hljs-title', 'class_', 'inherited__']);
        expect(component.scopeToClasses('language:xml')).toEqual(['language-xml'])
    });

    test('settled block preserves identity after coloring, lazy load rebuilds in place, and highlight toggles cleanly', async () => {
        HighlightJs.hljs = null;

        let resolveLoad;
        const loadDescriptor = Object.getOwnPropertyDescriptor(HighlightJs, 'load');

        HighlightJs.load = () => new Promise(resolve => {
            resolveLoad = () => {
                HighlightJs.hljs = realHljs;
                resolve()
            }
        });

        try {
            component = Neo.create(MarkdownComponent, {
                appName,
                id        : `markdown-lazy-test-${runId}`,
                value     : '# Intro\n\n```js\nconst a = 1;\n```\n\n',
                virtualize: false
            });

            await component.initVnode();
            component.mounted = true;

            const [headBefore, codeBefore] = component.vdom.cn;

            expect(getCodeNode(codeBefore).cls).toEqual(['language-js']);

            // Finish lazy load: code block rebuilds under its EXISTING id; non-code settled block keeps identity.
            resolveLoad();
            await component.ensureHighlightLoaded();
            await component.promiseUpdate();

            const [headAfterLoad, codeAfterLoad] = component.vdom.cn;

            expect(headAfterLoad).toBe(headBefore);
            expect(codeAfterLoad.id).toBe(codeBefore.id);
            expect(getCodeNode(codeAfterLoad).cls).toEqual(['language-js', 'hljs']);

            // Subsequent streaming append preserves exact object identity of the colored settled block.
            component.setSilent({value: component.value + 'Streaming tail'});
            await component.promiseUpdate();

            expect(component.vdom.cn[0]).toBe(headBefore);
            expect(component.vdom.cn[1]).toBe(codeAfterLoad);

            // Toggle highlight off & back on: same block id, untouched heading identity.
            component.highlight = false;
            await component.promiseUpdate();

            expect(component.vdom.cn[0]).toBe(headBefore);
            expect(component.vdom.cn[1].id).toBe(codeBefore.id);
            expect(getCodeNode(component.vdom.cn[1]).cls).toEqual(['language-js']);

            component.highlight = true;
            await component.promiseUpdate();

            expect(component.vdom.cn[0]).toBe(headBefore);
            expect(component.vdom.cn[1].id).toBe(codeBefore.id);
            expect(getCodeNode(component.vdom.cn[1]).cls).toEqual(['language-js', 'hljs'])
        } finally {
            restoreDescriptor(HighlightJs, 'load', loadDescriptor)
        }
    });

    test('copy works for open streaming, settled top-level, and nested list code blocks without disturbing settled block identity', async () => {
        const written = [];

        Neo.main.DomAccess.writeClipboardText = async payload => {
            written.push(payload);
            return true
        };

        component = Neo.create(MarkdownComponent, {
            appName,
            copyFeedbackDuration: 40,
            id                  : `markdown-copy-test-${runId}`,
            value               : '# Notes\n\n```js\nconst settled = 1;\n```\n\n- Step\n  ```js\n  const nested = 3;\n  ```\n\n```js\nconst streaming = 2;\nconst partial',
            virtualize          : false
        });

        await component.initVnode();
        component.mounted = true;

        const [headRef, settledCodeRef, listRef, openCodeRef] = component.vdom.cn,
              nestedCodeRef                                   = listRef.cn[0].cn.find(node => node.cls?.includes('neo-md-code-block'));

        // 1. Copy the OPEN streaming code block.
        const openCopied = await component.onCopyCodeClick({
            path: [{cls: ['neo-md-code-copy']}, {cls: ['neo-md-code-block'], id: openCodeRef.id}]
        });

        expect(openCopied).toBe(true);
        expect(written.at(-1).text).toBe('const streaming = 2;\nconst partial');
        expect(component.vdom.cn[0]).toBe(headRef);
        expect(component.vdom.cn[1]).toBe(settledCodeRef);
        expect(textOf(findCopyButton(component.vdom.cn[3]).cn)).toBe('Copied');

        // 2. Copy the SETTLED top-level code block: preserves exact settled block object identity!
        const settledCopied = await component.onCopyCodeClick({
            path: [{cls: ['neo-md-code-copy']}, {cls: ['neo-md-code-block'], id: settledCodeRef.id}]
        });

        expect(settledCopied).toBe(true);
        expect(written.at(-1).text).toBe('const settled = 1;');
        expect(component.vdom.cn[0]).toBe(headRef);
        expect(component.vdom.cn[1]).toBe(settledCodeRef);
        expect(textOf(findCopyButton(settledCodeRef).cn)).toBe('Copied');

        // 3. Copy the NESTED code block inside the list item: copies raw source and updates button in place.
        const nestedCopied = await component.onCopyCodeClick({
            path: [{cls: ['neo-md-code-copy']}, {cls: ['neo-md-code-block'], id: nestedCodeRef.id}]
        });

        expect(nestedCopied).toBe(true);
        expect(written.at(-1).text).toBe('const nested = 3;');
        expect(component.vdom.cn[2]).toBe(listRef);
        expect(textOf(findCopyButton(nestedCodeRef).cn)).toBe('Copied');

        // Wait for copyFeedbackDuration revert.
        await expect.poll(() => textOf(findCopyButton(settledCodeRef).cn)).toBe('Copy');
        await expect.poll(() => textOf(findCopyButton(nestedCodeRef).cn)).toBe('Copy')
    });

    test('unknown languages and failed highlight.js loads fall back cleanly to plain text without throwing', async () => {
        HighlightJs.hljs = null;

        const loadDescriptor = Object.getOwnPropertyDescriptor(HighlightJs, 'load');

        HighlightJs.load = async () => {
            throw new Error('simulated bundle load failure')
        };

        try {
            component = Neo.create(MarkdownComponent, {
                appName,
                id        : `markdown-fallback-test-${runId}`,
                value     : '```c++\nint main() { return 0; }\n```\n\n```js\nconst a = 1;\n```\n',
                virtualize: false
            });

            await component.initVnode();
            component.mounted = true;
            await component.ensureHighlightLoaded();

            expect(getCodeNode(component.vdom.cn[0]).cls).toEqual(['language-c++']);
            expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe('int main() { return 0; }');
            expect(getCodeNode(component.vdom.cn[1]).cls).toEqual(['language-js']);
            expect(textOf(getCodeNode(component.vdom.cn[1]).cn)).toBe('const a = 1;');

            // Even with real hljs loaded, unregistered languages (c++, python) fall back cleanly.
            HighlightJs.hljs    = realHljs;
            component.highlight = false;
            component.highlight = true;
            await component.promiseUpdate();

            expect(getCodeNode(component.vdom.cn[0]).cls).toEqual(['language-c++']);
            expect(getCodeNode(component.vdom.cn[1]).cls).toEqual(['language-js', 'hljs'])
        } finally {
            restoreDescriptor(HighlightJs, 'load', loadDescriptor)
        }
    });

    test('live locale switching updates code-block Copy labels across en, de, es, and fr under existing block ids', async () => {
        component = Neo.create(MarkdownComponent, {
            appName,
            id            : `markdown-locale-test-${runId}`,
            localeProvider: {
                catalogs: {de: deCatalog, es: esCatalog, fr: frCatalog},
                locale  : 'en'
            },
            value     : 'Lead paragraph.\n\n```js\nconst x = 1;\n```\n',
            virtualize: false
        });

        await component.initVnode();
        component.mounted = true;

        const [paraRef, codeBlock] = component.vdom.cn,
              codeBlockId          = codeBlock.id,
              copyLabel            = () => textOf(findCopyButton(component.vdom.cn[1]).cn);

        expect(copyLabel()).toBe('Copy');

        for (const [locale, expected] of [['de', 'Kopieren'], ['es', 'Copiar'], ['fr', 'Copier'], ['en', 'Copy']]) {
            component.getLocaleProvider().locale = locale;
            await component.promiseUpdate();

            expect(component.vdom.cn[0]).toBe(paraRef);
            expect(component.vdom.cn[1].id).toBe(codeBlockId);
            expect(copyLabel()).toBe(expected)
        }
    });

    test('virtualize: true keeps the mounted tail or reader window intact when lazy highlighting completes', async () => {
        HighlightJs.hljs = null;

        let resolveLoad;
        const loadDescriptor = Object.getOwnPropertyDescriptor(HighlightJs, 'load');

        HighlightJs.load = () => new Promise(resolve => {
            resolveLoad = () => {
                HighlightJs.hljs = realHljs;
                resolve()
            }
        });

        try {
            const filler = Array.from({length: 120}, (_, i) => `Paragraph ${i}`).join('\n\n'),
                  source = `\`\`\`js\nconst head = 1;\n\`\`\`\n\n${filler}\n\n\`\`\`js\nconst tail = 2;\n\`\`\`\n\n`;

            component = Neo.create(MarkdownComponent, {
                appName,
                id   : `markdown-virt-hl-${runId}`,
                value: source
            });

            await component.initVnode();
            component.mounted = true;

            // Tail mode (followMode: true, scrollTop: 0): lazy load must keep the tail mounted.
            const tailBefore = component.vdom.cn.at(-2);

            expect(textOf(getCodeNode(tailBefore).cn)).toBe('const tail = 2;');

            resolveLoad();
            await component.ensureHighlightLoaded();
            await component.promiseUpdate();

            expect(component.followMode).toBe(true);
            expect(component.vdom.cn.at(-2).id).toBe(tailBefore.id);
            expect(getCodeNode(component.vdom.cn.at(-2)).cls).toEqual(['language-js', 'hljs'])
        } finally {
            restoreDescriptor(HighlightJs, 'load', loadDescriptor)
        }
    });

    test('subclassing createCodeHeader and highlightCode customizes header and coloring without copying methods', async () => {
        component = Neo.create(CustomCodeMarkdown, {
            appName,
            id        : `markdown-subclass-${runId}`,
            value     : '```js\nconst x = 1;\n```\n',
            virtualize: false
        });

        await component.initVnode();
        component.mounted = true;

        const [block] = component.vdom.cn;

        expect(block.cn[0].cls).toEqual(['neo-md-code-header', 'custom-header']);
        expect(textOf(block.cn[0].cn)).toBe('js');
        expect(getCodeNode(block).cn[0].cls).toEqual(['custom-tok']);
        expect(textOf(getCodeNode(block).cn)).toBe('const x = 1;')
    });

    test('character-by-character CRLF streaming closes fences cleanly and keeps getCodeText isolated for info strings, c++, and c#', async () => {
        const cases = [
            {
                code  : 'first\nlast',
                lang  : 'js',
                source: ['```js title.txt', 'first', 'last', '```', '', 'next'].join('\r\n')
            },
            {
                code  : 'int main() { return 0; }',
                lang  : 'c++',
                source: ['```c++', 'int main() { return 0; }', '```', '', 'next'].join('\r\n')
            },
            {
                code  : 'var x = 1;',
                lang  : 'c#',
                source: ['```c#', 'var x = 1;', '```', '', 'next'].join('\r\n')
            }
        ];

        for (const {code, lang, source} of cases) {
            component?.destroy();
            component = Neo.create(MarkdownComponent, {
                appName,
                id        : `markdown-crlf-${lang.replace(/[^a-z]/g, 'x')}-${runId}`,
                value     : '',
                virtualize: false
            });

            await component.initVnode();
            component.mounted = true;

            let initialBlockId = null;

            for (let i = 1; i <= source.length; i++) {
                component.value = source.slice(0, i);
                await component.promiseUpdate();

                if (!initialBlockId && component.vdom.cn[0]?.cls?.includes('neo-md-code-block')) {
                    initialBlockId = component.vdom.cn[0].id
                }
            }

            expect(component.vdom.cn).toHaveLength(2);
            expect(component.vdom.cn[0].cls).toEqual(['neo-md-code-block']);
            expect(component.vdom.cn[0].id).toBe(initialBlockId);
            expect(component.parser.getCodeText(component.vdom.cn[0].id)).toBe(code);
            expect(textOf(getCodeNode(component.vdom.cn[0]).cn)).toBe(code);
            expect(component.vdom.cn[1].tag).toBe('p');
            expect(textOf(component.vdom.cn[1].cn)).toBe('next')
        }

        // A trailing CR followed by non-LF characters on a candidate closing fence must not settle early
        component.destroy();
        component = Neo.create(MarkdownComponent, {
            appName,
            id        : `markdown-cr-non-lf-${runId}`,
            value     : '',
            virtualize: false
        });

        await component.initVnode();
        component.mounted = true;

        component.value = '```js\nfirst\n```\r';
        await component.promiseUpdate();
        component.value = '```js\nfirst\n```\rx\n```\n';
        await component.promiseUpdate();

        expect(component.vdom.cn).toHaveLength(1);
        expect(component.parser.getCodeText(component.vdom.cn[0].id)).toBe('first\n```\rx')
    });
});
