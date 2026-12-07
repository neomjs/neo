import {expect, test} from '@playwright/test';

/**
 * @summary Component witness verifying explicitly empty `data-*` attributes stay present (`""`) across fresh mount,
 * non-empty-to-empty update, repeat no-op diff, null/undefined removal, and remount in both rendering modes
 * (`useDomApiRenderer: true` and `false`), with real Chromium CSS presence-selector matching (`[data-sample]`)
 * while preserving input `value`, void-attribute, and non-data attribute removal behavior.
 */

const
    ACTIVE_COLOR   = 'rgb(12, 34, 56)',
    INACTIVE_COLOR = 'rgb(90, 91, 92)',
    NESTED_BG      = 'rgb(34, 56, 78)';

for (const useDomApiRenderer of [true, false]) {
    const modeLabel = useDomApiRenderer ? 'DomApiRenderer' : 'StringBasedRenderer';

    test.describe(`Empty data-* attribute consistency (${modeLabel})`, () => {
        test(`fresh mount, update, repeat no-op, null removal, remount, and non-data semantics agree (${modeLabel})`, async ({page}) => {
            await page.route('**/test/playwright/component/apps/empty-viewport/neo-config.json', async route => {
                const response = await route.fetch(),
                      json     = await response.json();

                json.useDomApiRenderer = useDomApiRenderer;
                await route.fulfill({response, body: JSON.stringify(json)})
            });

            await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
            await page.locator('#component-test-viewport').waitFor();

            await page.evaluate(({activeColor, inactiveColor, nestedBg, expectedRenderer}) => {
                if (Neo.config.useDomApiRenderer !== expectedRenderer) {
                    throw new Error(`Expected useDomApiRenderer=${expectedRenderer}, got ${Neo.config.useDomApiRenderer}`)
                }

                const style = document.createElement('style');
                style.textContent = [
                    `#empty-data-probe { color: ${inactiveColor}; }`,
                    `#empty-data-probe[data-sample] { color: ${activeColor}; }`,
                    `#empty-data-probe[data-book-flag] { background-color: ${nestedBg}; }`
                ].join('\n');
                document.head.appendChild(style);

                window.__recordedDeltaBatches = [];
                Neo.main.DeltaUpdates.on('update', data => {
                    const deltas = Array.isArray(data.deltas) ? data.deltas : [data.deltas];
                    window.__recordedDeltaBatches.push(structuredClone(deltas))
                })
            }, {activeColor: ACTIVE_COLOR, inactiveColor: INACTIVE_COLOR, nestedBg: NESTED_BG, expectedRenderer: useDomApiRenderer});

            const readDom = () => page.evaluate(() => {
                const el = document.getElementById('empty-data-probe');
                if (!el) {
                    return null
                }
                const style = getComputedStyle(el);
                return {
                    hasSample      : el.hasAttribute('data-sample'),
                    sample         : el.getAttribute('data-sample'),
                    datasetSample  : el.dataset.sample ?? null,
                    matchesSample  : el.matches('[data-sample]'),
                    hasBookFlag    : el.hasAttribute('data-book-flag'),
                    bookFlag       : el.getAttribute('data-book-flag'),
                    hasOmitted     : el.hasAttribute('data-omitted'),
                    hasMissing     : el.hasAttribute('data-missing'),
                    hasTitle       : el.hasAttribute('title'),
                    title          : el.getAttribute('title'),
                    color          : style.color,
                    backgroundColor: style.backgroundColor,
                    hasMarkerCls   : el.classList.contains('noop-marker')
                }
            });

            const readVnodeAttrs = () => page.evaluate(async () => {
                const vnode = await Neo.worker.App.getConfigs({id: 'empty-data-probe', keys: 'vnode'});
                return vnode?.attributes ?? null
            });

            const updateVdom = (id, nextVdom) => page.evaluate(({id, nextVdom}) => Neo.worker.App.setConfigs({
                id,
                _vdom: nextVdom,
                vdom : nextVdom
            }), {id, nextVdom});

            // 1. Fresh mount with explicit empty data-* attributes alongside null/undefined omissions
            const created = await page.evaluate(() => Neo.worker.App.createNeoInstance({
                importPath: '../component/Base.mjs',
                ntype     : 'component',
                id        : 'empty-data-probe',
                parentId  : 'component-test-viewport',
                hideMode  : 'removeDom',
                vdom      : {
                    tag  : 'div',
                    title: 'initial-tip',
                    data : {
                        sample : '',
                        book   : {flag: ''},
                        omitted: null,
                        missing: undefined
                    }
                }
            }));
            expect(created.success, JSON.stringify(created)).toBe(true);
            await page.locator('#empty-data-probe').waitFor();

            expect(await readDom()).toEqual({
                hasSample      : true,
                sample         : '',
                datasetSample  : '',
                matchesSample  : true,
                hasBookFlag    : true,
                bookFlag       : '',
                hasOmitted     : false,
                hasMissing     : false,
                hasTitle       : true,
                title          : 'initial-tip',
                color          : ACTIVE_COLOR,
                backgroundColor: NESTED_BG,
                hasMarkerCls   : false
            });
            expect(await readVnodeAttrs()).toEqual({
                'data-sample'   : '',
                'data-book-flag': '',
                title           : 'initial-tip'
            });

            // 2. Non-empty -> empty update keeps data-* present in DOM, CSS, and retained VNode, while title: '' removes title
            await updateVdom('empty-data-probe', {
                id   : 'empty-data-probe',
                tag  : 'div',
                title: 'updated-tip',
                data : {sample: 'x', book: {flag: 'on'}}
            });
            await expect.poll(() => readDom().then(s => s?.sample)).toBe('x');

            await updateVdom('empty-data-probe', {
                id   : 'empty-data-probe',
                tag  : 'div',
                title: '',
                data : {sample: '', book: {flag: ''}}
            });
            await expect.poll(() => readDom().then(s => s?.hasTitle)).toBe(false);

            expect(await readDom()).toMatchObject({
                hasSample      : true,
                sample         : '',
                datasetSample  : '',
                matchesSample  : true,
                hasBookFlag    : true,
                bookFlag       : '',
                hasTitle       : false,
                title          : null,
                color          : ACTIVE_COLOR,
                backgroundColor: NESTED_BG
            });
            expect(await readVnodeAttrs()).toEqual({
                'data-sample'   : '',
                'data-book-flag': ''
            });

            // 3. Repeat update keeping empty data-* unchanged emits zero attribute deltas for data-*
            await page.evaluate(() => {window.__recordedDeltaBatches.length = 0});
            await updateVdom('empty-data-probe', {
                id  : 'empty-data-probe',
                tag : 'div',
                cls : ['noop-marker'],
                data: {sample: '', book: {flag: ''}}
            });
            await expect.poll(() => readDom().then(s => s?.hasMarkerCls)).toBe(true);

            const repeatBatches   = await page.evaluate(() => window.__recordedDeltaBatches);
            const probeAttrDeltas = repeatBatches.flat().filter(d => d?.id === 'empty-data-probe' && d.attributes);
            expect(probeAttrDeltas).toEqual([]);
            expect(await readVnodeAttrs()).toEqual({
                'data-sample'   : '',
                'data-book-flag': ''
            });

            // 4. Null/undefined removes data-* cleanly, and absent -> empty restores it
            await updateVdom('empty-data-probe', {
                id  : 'empty-data-probe',
                tag : 'div',
                cls : ['noop-marker'],
                data: {sample: null, book: {flag: undefined}}
            });
            await expect.poll(() => readDom().then(s => s?.hasSample)).toBe(false);

            expect(await readDom()).toMatchObject({
                hasSample    : false,
                sample       : null,
                datasetSample: null,
                matchesSample: false,
                hasBookFlag  : false,
                bookFlag     : null,
                color        : INACTIVE_COLOR
            });
            expect(await readVnodeAttrs()).toEqual({});

            await updateVdom('empty-data-probe', {
                id  : 'empty-data-probe',
                tag : 'div',
                cls : ['noop-marker'],
                data: {sample: '', book: {flag: ''}}
            });
            await expect.poll(() => readDom().then(s => s?.hasSample)).toBe(true);
            expect(await readDom()).toMatchObject({
                hasSample      : true,
                sample         : '',
                matchesSample  : true,
                hasBookFlag    : true,
                bookFlag       : '',
                color          : ACTIVE_COLOR,
                backgroundColor: NESTED_BG
            });

            // 5. Remount (removeDom hide -> show) preserves empty data-* attributes identically
            await page.evaluate(() => Neo.worker.App.setConfigs({id: 'empty-data-probe', hidden: true}));
            await expect.poll(() => readDom()).toBe(null);

            await page.evaluate(() => Neo.worker.App.setConfigs({id: 'empty-data-probe', hidden: false}));
            await expect.poll(() => readDom().then(s => Boolean(s))).toBe(true);

            expect(await readDom()).toMatchObject({
                hasSample      : true,
                sample         : '',
                datasetSample  : '',
                matchesSample  : true,
                hasBookFlag    : true,
                bookFlag       : '',
                color          : ACTIVE_COLOR,
                backgroundColor: NESTED_BG
            });
            expect(await readVnodeAttrs()).toEqual({
                'data-sample'   : '',
                'data-book-flag': ''
            });

            // 6. AC-3 non-regression: input value clearing and void attributes remain intact
            const inputCreated = await page.evaluate(() => Neo.worker.App.createNeoInstance({
                importPath: '../component/Base.mjs',
                ntype     : 'component',
                id        : 'empty-data-input',
                parentId  : 'component-test-viewport',
                vdom      : {
                    tag     : 'input',
                    value   : 'seed',
                    disabled: true,
                    readonly: true
                }
            }));
            expect(inputCreated.success, JSON.stringify(inputCreated)).toBe(true);
            await page.locator('#empty-data-input').waitFor();

            await updateVdom('empty-data-input', {
                id      : 'empty-data-input',
                tag     : 'input',
                value   : '',
                disabled: false,
                readonly: false
            });
            await expect.poll(() => page.evaluate(() => {
                const input = document.getElementById('empty-data-input');
                return {
                    value      : input.value,
                    disabled   : input.disabled,
                    hasReadonly: input.hasAttribute('readonly')
                }
            })).toEqual({value: '', disabled: false, hasReadonly: false})
        })
    })
}
