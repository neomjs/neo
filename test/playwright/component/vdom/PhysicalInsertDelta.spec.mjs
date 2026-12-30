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
        });

        test(`unwrapping children from removed fragments and swapping siblings stay exact in Chromium (${modeLabel})`, async ({page}) => {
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
                id        : 'fragment-unwrap-probe',
                parentId  : 'component-test-viewport',
                vdom      : {
                    tag: 'div',
                    cn : [
                        {tag: 'div', id: 'case-bk', cn: [
                            {tag: 'fragment', id: 'bk-f', cn: [{tag: 'b', id: 'bk-b', text: 'B'}]},
                            {tag: 'b', id: 'bk-k', text: 'K'}
                        ]},
                        {tag: 'div', id: 'case-bck', cn: [
                            {tag: 'fragment', id: 'bck-f', cn: [
                                {tag: 'b', id: 'bck-b', text: 'B'},
                                {tag: 'b', id: 'bck-c', text: 'C'}
                            ]},
                            {tag: 'b', id: 'bck-k', text: 'K'}
                        ]},
                        {tag: 'div', id: 'case-bnk', cn: [
                            {tag: 'fragment', id: 'bnk-f', cn: [{tag: 'b', id: 'bnk-b', text: 'B'}]},
                            {tag: 'b', id: 'bnk-k', text: 'K'}
                        ]},
                        {tag: 'div', id: 'case-nested', cn: [
                            {tag: 'fragment', id: 'nest-f1', cn: [
                                {tag: 'fragment', id: 'nest-f2', cn: [{tag: 'b', id: 'nest-b', text: 'B'}]}
                            ]},
                            {tag: 'b', id: 'nest-k', text: 'K'}
                        ]},
                        {tag: 'div', id: 'case-inner-frag', cn: [
                            {tag: 'fragment', id: 'if-outer', cn: [
                                {tag: 'fragment', id: 'if-inner', cn: [
                                    {tag: 'b', id: 'if-b', text: 'B'},
                                    {tag: 'b', id: 'if-c', text: 'C'}
                                ]}
                            ]},
                            {tag: 'b', id: 'if-k', text: 'K'}
                        ]},
                        {tag: 'div', id: 'case-wrap', cn: [
                            {tag: 'fragment', id: 'wr-f', cn: [{tag: 'b', id: 'wr-b', text: 'B'}]},
                            {tag: 'b', id: 'wr-k', text: 'K'}
                        ]},
                        {tag: 'div', id: 'case-ba', cn: [
                            {vtype: 'text', id: 'ba-t', text: 'drop'},
                            {tag: 'fragment', id: 'ba-f', cn: [{tag: 'span', id: 'ba-x', text: 'X'}]},
                            {tag: 'b', id: 'ba-a', text: 'A'},
                            {tag: 'b', id: 'ba-b', text: 'B'}
                        ]},
                        {tag: 'span', id: 'unwrap-sentinel', text: 'before'}
                    ]
                }
            }));
            expect(created.success, JSON.stringify(created)).toBe(true);
            await page.locator('#unwrap-sentinel').waitFor();

            await page.evaluate(() => {
                window.__unwrapIds = [
                    'bk-b', 'bk-k', 'bck-b', 'bck-c', 'bck-k', 'bnk-b', 'bnk-k',
                    'nest-b', 'nest-k', 'if-b', 'if-c', 'if-k', 'wr-b', 'wr-k', 'ba-a', 'ba-b'
                ];
                window.__unwrapRefs = Object.fromEntries(window.__unwrapIds.map(id => [id, document.getElementById(id)]))
            });

            const nextVdom = {
                id : 'fragment-unwrap-probe',
                tag: 'div',
                cn : [
                    {tag: 'div', id: 'case-bk', cn: [
                        {tag: 'b', id: 'bk-b', text: 'B'},
                        {tag: 'b', id: 'bk-k', text: 'K'}
                    ]},
                    {tag: 'div', id: 'case-bck', cn: [
                        {tag: 'b', id: 'bck-b', text: 'B'},
                        {tag: 'b', id: 'bck-c', text: 'C'},
                        {tag: 'b', id: 'bck-k', text: 'K'}
                    ]},
                    {tag: 'div', id: 'case-bnk', cn: [
                        {tag: 'b', id: 'bnk-b', text: 'B'},
                        {tag: 'b', id: 'bnk-n', text: 'N'},
                        {tag: 'b', id: 'bnk-k', text: 'K'}
                    ]},
                    {tag: 'div', id: 'case-nested', cn: [
                        {tag: 'b', id: 'nest-b', text: 'B'},
                        {tag: 'b', id: 'nest-k', text: 'K'}
                    ]},
                    {tag: 'div', id: 'case-inner-frag', cn: [
                        {tag: 'fragment', id: 'if-inner', cn: [
                            {tag: 'b', id: 'if-b', text: 'B'},
                            {tag: 'b', id: 'if-c', text: 'C'}
                        ]},
                        {tag: 'b', id: 'if-n', text: 'N'},
                        {tag: 'b', id: 'if-k', text: 'K'}
                    ]},
                    {tag: 'div', id: 'case-wrap', cn: [
                        {tag: 'span', id: 'wr-w', cn: [{tag: 'b', id: 'wr-b', text: 'B'}]},
                        {tag: 'b', id: 'wr-n', text: 'N'},
                        {tag: 'b', id: 'wr-k', text: 'K'}
                    ]},
                    {tag: 'div', id: 'case-ba', cn: [
                        {tag: 'b', id: 'ba-b', text: 'B'},
                        {tag: 'b', id: 'ba-a', text: 'A'}
                    ]},
                    {tag: 'span', id: 'unwrap-sentinel', text: 'after'}
                ]
            };

            await page.evaluate(vdom => Neo.worker.App.setConfigs({
                id   : 'fragment-unwrap-probe',
                _vdom: vdom,
                vdom
            }), nextVdom);

            await expect(page.locator('#unwrap-sentinel')).toHaveText('after');

            const result = await page.evaluate(() => {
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
                    bk        : describe('case-bk'),
                    bck       : describe('case-bck'),
                    bnk       : describe('case-bnk'),
                    nested    : describe('case-nested'),
                    innerFrag : describe('case-inner-frag'),
                    wrap      : describe('case-wrap'),
                    ba        : describe('case-ba'),
                    identities: Object.fromEntries(window.__unwrapIds.map(id => [id, document.getElementById(id) === window.__unwrapRefs[id]]))
                }
            });

            expect(result.bk).toEqual({textContent: 'BK', childTypes: ['el:bk-b', 'el:bk-k']});
            expect(result.bck).toEqual({textContent: 'BCK', childTypes: ['el:bck-b', 'el:bck-c', 'el:bck-k']});
            expect(result.bnk).toEqual({textContent: 'BNK', childTypes: ['el:bnk-b', 'el:bnk-n', 'el:bnk-k']});
            expect(result.nested).toEqual({textContent: 'BK', childTypes: ['el:nest-b', 'el:nest-k']});
            expect(result.innerFrag).toEqual({
                textContent: 'BCNK',
                childTypes : ['comment:if-inner-start', 'el:if-b', 'el:if-c', 'comment:if-inner-end', 'el:if-n', 'el:if-k']
            });
            expect(result.wrap).toEqual({textContent: 'BNK', childTypes: ['el:wr-w', 'el:wr-n', 'el:wr-k']});
            expect(result.ba).toEqual({textContent: 'BA', childTypes: ['el:ba-b', 'el:ba-a']});
            expect(Object.values(result.identities).every(Boolean)).toBe(true)
        })
    })
}
