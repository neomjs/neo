import {expect, test} from '@playwright/test';

/**
 * @summary Real-browser verification in both `DomApiRenderer` and `StringBasedRenderer` that replacing
 * `vtype: 'text'` or `fragment` children with elements (and elements with `vtype: 'text'`) preserves the
 * inserted DOM node, surviving sibling order/identity, and leaves zero stale text or orphaned comment anchors.
 */
for (const useDomApiRenderer of [true, false]) {
    const modeLabel = useDomApiRenderer ? 'DomApiRenderer' : 'StringBasedRenderer';

    test.describe(`VDOM physical insertDelta DOM transitions (${modeLabel})`, () => {
        test(`vtype:text, fragment, and surviving-sibling replacements stay exact in Chromium (${modeLabel})`, async ({page}) => {
            await page.route('**/test/playwright/component/apps/empty-viewport/neo-config.json', async route => {
                const response = await route.fetch(),
                      json     = await response.json();

                json.useDomApiRenderer = useDomApiRenderer;
                await route.fulfill({response, body: JSON.stringify(json)})
            });

            await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
            await page.locator('#component-test-viewport').waitFor();

            const created = await page.evaluate(() => Neo.worker.App.createNeoInstance({
                importPath: '../component/Base.mjs',
                ntype     : 'component',
                id        : 'physical-delta-probe',
                parentId  : 'component-test-viewport',
                vdom      : {
                    tag: 'div',
                    cn : [
                        {tag: 'p', id: 'case-standalone', cn: [
                            {vtype: 'text', id: 'standalone-t0', text: '![Harbour](http://localhost:9234/harbour'}
                        ]},
                        {tag: 'p', id: 'case-text-before-keep', cn: [
                            {vtype: 'text', id: 'before-keep-t0', text: 'stale-prefix'},
                            {tag: 'b', id: 'keep-after-text', text: 'Keep'}
                        ]},
                        {tag: 'div', id: 'case-fragment', cn: [
                            {tag: 'fragment', id: 'drop-frag', cn: [
                                {tag: 'i', id: 'drop-frag-i', text: 'frag-item'},
                                {vtype: 'text', id: 'drop-frag-t', text: 'frag-text'}
                            ]}
                        ]},
                        {tag: 'p', id: 'case-elem-to-text', cn: [
                            {tag: 'span', id: 'drop-elem', text: 'Old'},
                            {tag: 'b', id: 'keep-after-elem', text: 'Anchor'}
                        ]}
                    ]
                }
            }));
            expect(created.success, JSON.stringify(created)).toBe(true);
            await page.locator('#physical-delta-probe').waitFor();

            // Mark surviving DOM nodes so we can assert physical DOM identity is preserved without move/recreation
            await page.evaluate(() => {
                window.__keepAfterText = document.getElementById('keep-after-text');
                window.__keepAfterElem = document.getElementById('keep-after-elem')
            });

            await page.evaluate(() => Neo.worker.App.setConfigs({
                id   : 'physical-delta-probe',
                _vdom: {
                    id : 'physical-delta-probe',
                    tag: 'div',
                    cn : [
                        {tag: 'p', id: 'case-standalone', cn: [
                            {tag: 'span', id: 'standalone-ph', cls: ['placeholder'], cn: [
                                {tag: 'button', id: 'standalone-btn', type: 'button', text: 'Load image'}
                            ]}
                        ]},
                        {tag: 'p', id: 'case-text-before-keep', cn: [
                            {tag: 'span', id: 'new-before-keep', text: 'Replaced'},
                            {tag: 'b', id: 'keep-after-text', text: 'Keep'}
                        ]},
                        {tag: 'div', id: 'case-fragment', cn: [
                            {tag: 'span', id: 'frag-after', text: 'Fragment replaced'}
                        ]},
                        {tag: 'p', id: 'case-elem-to-text', cn: [
                            {vtype: 'text', id: 'new-leading-t', text: 'Fresh '},
                            {tag: 'b', id: 'keep-after-elem', text: 'Anchor'}
                        ]}
                    ]
                },
                vdom: {
                    id : 'physical-delta-probe',
                    tag: 'div',
                    cn : [
                        {tag: 'p', id: 'case-standalone', cn: [
                            {tag: 'span', id: 'standalone-ph', cls: ['placeholder'], cn: [
                                {tag: 'button', id: 'standalone-btn', type: 'button', text: 'Load image'}
                            ]}
                        ]},
                        {tag: 'p', id: 'case-text-before-keep', cn: [
                            {tag: 'span', id: 'new-before-keep', text: 'Replaced'},
                            {tag: 'b', id: 'keep-after-text', text: 'Keep'}
                        ]},
                        {tag: 'div', id: 'case-fragment', cn: [
                            {tag: 'span', id: 'frag-after', text: 'Fragment replaced'}
                        ]},
                        {tag: 'p', id: 'case-elem-to-text', cn: [
                            {vtype: 'text', id: 'new-leading-t', text: 'Fresh '},
                            {tag: 'b', id: 'keep-after-elem', text: 'Anchor'}
                        ]}
                    ]
                }
            }));

            await expect(page.locator('#standalone-btn')).toHaveText('Load image');

            const snapshot = await page.evaluate(() => {
                const describe = id => {
                    const el = document.getElementById(id);
                    return {
                        textContent: el.textContent,
                        childTypes : Array.from(el.childNodes, node =>
                            node.nodeType === Node.ELEMENT_NODE ? `el:${node.id}` :
                            node.nodeType === Node.TEXT_NODE    ? `text:${node.nodeValue}` :
                            node.nodeType === Node.COMMENT_NODE ? `comment:${node.nodeValue.trim()}` :
                            `other:${node.nodeType}`
                        )
                    }
                };

                return {
                    standalone    : describe('case-standalone'),
                    textBeforeKeep: describe('case-text-before-keep'),
                    fragment      : describe('case-fragment'),
                    elemToText    : describe('case-elem-to-text'),
                    keptTextSame  : document.getElementById('keep-after-text') === window.__keepAfterText,
                    keptElemSame  : document.getElementById('keep-after-elem') === window.__keepAfterElem
                }
            });

            expect(snapshot.standalone).toEqual({
                textContent: 'Load image',
                childTypes : ['el:standalone-ph']
            });
            expect(snapshot.textBeforeKeep).toEqual({
                textContent: 'ReplacedKeep',
                childTypes : ['el:new-before-keep', 'el:keep-after-text']
            });
            expect(snapshot.fragment).toEqual({
                textContent: 'Fragment replaced',
                childTypes : ['el:frag-after']
            });
            expect(snapshot.elemToText.textContent).toBe('Fresh Anchor');
            expect(snapshot.elemToText.childTypes).toEqual([
                'comment:new-leading-t',
                'text:Fresh ',
                'comment:/neo-vtext',
                'el:keep-after-elem'
            ]);
            expect(snapshot.keptTextSame).toBe(true);
            expect(snapshot.keptElemSame).toBe(true)
        })
    })
}
