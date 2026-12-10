import {setup} from '../../setup.mjs';

const appName = 'MarkdownLivePreviewFallbackUnitTest';

setup({
    appConfig: {
        name: appName
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    }
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Markdown           from '../../../../src/component/Markdown.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import StringFromVnode    from '../../../../src/vdom/util/StringFromVnode.mjs';

const baseApply = Neo.applyDeltas;

class FastMarkdown extends Markdown {
    static config = {className: 'Test.Unit.Component.MarkdownLivePreviewFallback.FastMarkdown'}

    processReadonlyCodeBlocks(code) {
        return Promise.resolve(code)
    }

    timeout(time, options) {
        if (time === 10) {
            return Promise.resolve()
        }

        return super.timeout(time, options)
    }
}

Neo.setupClass(FastMarkdown);

class DelayedMarkdown extends Markdown {
    static config = {className: 'Test.Unit.Component.MarkdownLivePreviewFallback.DelayedMarkdown'}

    mountDelays = []

    processReadonlyCodeBlocks(code) {
        return Promise.resolve(code)
    }

    timeout(time, options) {
        if (time === 10) {
            return new Promise(resolve => this.mountDelays.push(resolve))
        }

        return super.timeout(time, options)
    }
}

Neo.setupClass(DelayedMarkdown);

const sampleJs = [
    "import Container from '../container/Base.mjs';",
    '',
    'class MainView extends Container {',
    '    static config = {',
    "        className: 'Guides.vm1.MainView',",
    "        html     : '</pre></code><script>alert(1)</script>',",
    '        label    : `${data.hello} $& $\' $` $1`',
    '    }',
    '}',
    'export default Neo.setupClass(MainView);'
].join('\n');

const sampleArticle = [
    '# State Providers',
    '',
    'Alpha sentinel-marker appears once.',
    '',
    '```javascript live-preview',
    sampleJs,
    '```',
    '',
    '```mermaid live-preview',
    'graph TD',
    '    A[State] --> B[View]',
    '```'
].join('\n');

test.describe('Neo.component.Markdown live-preview SSR fallback (#23956)', () => {
    let deltas, markdown, nativeEditor, nativeResizeObserver;

    test.beforeAll(() => {
        Neo.main       ??= {};
        Neo.main.addon ??= {};
        nativeEditor         = Neo.main.addon.MonacoEditor;
        nativeResizeObserver = Neo.main.addon.ResizeObserver;

        // Unit tests run without a Main thread; stub native MonacoEditor / ResizeObserver addons cleanly.
        Neo.main.addon.MonacoEditor = {
            createInstance : async () => ({}),
            destroyInstance: Neo.emptyFn,
            layout         : Neo.emptyFn,
            setValue       : Neo.emptyFn,
            updateOptions  : Neo.emptyFn
        };
        Neo.main.addon.ResizeObserver = {
            register  : Neo.emptyFn,
            unregister: Neo.emptyFn
        }
    });

    test.afterAll(() => {
        if (nativeEditor === undefined) {
            delete Neo.main.addon.MonacoEditor
        } else {
            Neo.main.addon.MonacoEditor = nativeEditor
        }

        if (nativeResizeObserver === undefined) {
            delete Neo.main.addon.ResizeObserver
        } else {
            Neo.main.addon.ResizeObserver = nativeResizeObserver
        }
    });

    test.beforeEach(() => {
        deltas          = [];
        Neo.applyDeltas = async (windowId, payload) => {
            deltas.push(...[payload].flat());
            return {}
        }
    });

    test.afterEach(() => {
        markdown?.destroy();
        markdown        = null;
        Neo.applyDeltas = baseApply
    });

    test('preserves HTML-escaped live-preview code in initial/SSR HTML without marked or $-token corruption', async () => {
        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);
        markdown.mounted = false;
        deltas           = [];

        await markdown.render({code: sampleArticle});

        expect(markdown.mounted).toBe(false);
        expect(deltas.filter(d => d.action === 'removeNode')).toEqual([]);

        const {html}  = markdown,
              ssrHtml = StringFromVnode.create(VdomHelper.create({vdom: markdown.vdom}).vnode);

        expect(ssrHtml).toContain('Guides.vm1.MainView');
        expect(ssrHtml).toContain('neo-live-preview-fallback');
        expect(ssrHtml).toContain('${data.hello} $&amp; $&#39; $` $1');
        expect(html.split('sentinel-marker').length - 1,
            'restoring live-preview code must not splice preceding HTML via $` / $&').toBe(1);
        expect(html).toContain('<div class="neo-markdown-live-preview" id="neo-pre-live-preview-');
        expect(html).toContain('<pre class="neo-live-preview-fallback" id="neo-pre-live-preview-');
        expect(html).toContain('<code class="language-javascript">');
        expect(html).toContain('<code class="language-mermaid">');
        expect(html).toContain('Guides.vm1.MainView');
        expect(html).toContain('${data.hello} $&amp; $&#39; $` $1');
        expect(html).toContain('&lt;/pre&gt;&lt;/code&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).not.toContain('</pre></code><script>');
        expect(html).not.toContain('&dollar;');
        expect(html).toContain('A[State] --&gt; B[View]');
        expect(html).not.toContain('<p><div class="neo-markdown-live-preview"')
    });

    test('removes the static fallback via removeNode delta when LivePreview mounts and again after remount', async () => {
        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);
        await markdown.render({code: sampleArticle});

        expect(markdown.activeComponents).toHaveLength(2);
        expect(markdown.activeComponents.every(c => c.className === 'Neo.code.LivePreview')).toBe(true);

        const [jsPreview, mermaidPreview] = markdown.activeComponents;

        expect(jsPreview.language).toBe('neomjs');
        expect(jsPreview.value).toBe(sampleJs);
        expect(mermaidPreview.language).toBe('mermaid');

        await expect.poll(() => jsPreview.mounted && mermaidPreview.mounted).toBe(true);
        await expect.poll(() => deltas.filter(d => d.action === 'removeNode').map(d => d.id).sort()).toEqual([
            `${jsPreview.parentId}-fallback`,
            `${mermaidPreview.parentId}-fallback`
        ].sort());

        // Simulate leaving and returning to the document (tab switch / route return)
        deltas = [];
        markdown.mounted = false;
        expect(jsPreview.mounted).toBe(false);
        expect(mermaidPreview.mounted).toBe(false);

        markdown.mounted = true;
        await expect.poll(() => jsPreview.mounted && mermaidPreview.mounted).toBe(true);
        await expect.poll(() => deltas.filter(d => d.action === 'removeNode').map(d => d.id).sort()).toEqual([
            `${jsPreview.parentId}-fallback`,
            `${mermaidPreview.parentId}-fallback`
        ].sort())
    });

    test('rapid article replacement drops stale live-preview mounts and emits no stale removeNode delta', async () => {
        const flush = () => new Promise(resolve => setImmediate(resolve));

        markdown = Neo.create(DelayedMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);

        const firstRender = markdown.render({code: sampleArticle});
        await expect.poll(() => markdown.mountDelays.length).toBe(1);

        const secondRender = markdown.render({code: '# Fresh Article\n\nNo live previews here.'});
        await expect.poll(() => markdown.mountDelays.length).toBe(2);

        markdown.mountDelays[1]();
        markdown.mountDelays[0]();
        await Promise.all([firstRender, secondRender]);
        await flush();

        expect(markdown.activeComponents).toEqual([]);
        expect(markdown.html).toContain('Fresh Article');
        expect(markdown.html).not.toContain('neo-live-preview-fallback');
        expect(deltas.filter(d => d.action === 'removeNode')).toEqual([])
    })
});
