import {test, expect}    from '@playwright/test';
import {themeSheetHrefs} from '../../util/themeSheets.mjs';

let componentIds = [],
    sequence     = 0;

async function loadSliderStyles(page) {
    await page.evaluate(async hrefs => {
        for (const href of hrefs) {
            if (document.querySelector(`link[href="${href}"]`)) {
                continue
            }

            const link = document.createElement('link');

            link.rel  = 'stylesheet';
            link.href = href;

            await new Promise((resolve, reject) => {
                link.onload  = resolve;
                link.onerror = () => reject(new Error(`stylesheet did not load: ${href}`));
                document.head.appendChild(link)
            })
        }
    }, [
        '/dist/development/css/theme-base/Global.css',
        ...themeSheetHrefs(['neo-theme-neo-light', 'neo-theme-neo-dark'], ['component.Slider', 'tooltip.Base']),
        '/dist/development/css/src/component/Slider.css',
        '/dist/development/css/src/tooltip/Base.css'
    ])
}

async function mountSlider(page, config={}) {
    const id               = `slider-component-${++sequence}`,
          gesturePreloaded = await page.evaluate(() => {
              const addon = Neo.main?.addon?.Gesture;

              if (addon && !window.__sliderGestureHooked) {
                  const orig = addon.register.bind(addon);

                  window.__sliderGestureIds    = new Set();
                  window.__sliderGestureHooked = true;
                  addon.register               = data => {
                      const res = orig(data);

                      res && window.__sliderGestureIds.add(data.id);
                      return res
                  }
              }

              return Boolean(addon)
          }),
          result           = await page.evaluate(({config, id}) => Neo.worker.App.createNeoInstance({
              importPath: '../component/Slider.mjs',
              id,
              ntype     : 'slider',
              parentId  : 'component-test-viewport',
              ...config
          }), {config, id});

    if (!result.success) {
        throw new Error(`Slider creation failed: ${result.error.message}`)
    }

    componentIds.push(result.id);
    await page.locator(`#${result.id}`).waitFor({state: 'visible'});

    if (gesturePreloaded) {
        await expect.poll(() => page.evaluate(cid => window.__sliderGestureIds.has(cid), result.id)).toBe(true)
    } else {
        await expect.poll(() => page.evaluate(() => typeof Neo.main.addon?.Gesture?.register)).toBe('function');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }

    return result.id
}

test.beforeEach(async ({page}) => {
    componentIds = [];
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});
    await loadSliderStyles(page)
});

test.afterEach(async ({page}) => {
    for (const id of componentIds) {
        await page.evaluate(cid => Neo.worker.App.destroyNeoInstance(cid), id)
    }
});

test.describe('Neo.component.Slider browser contract (#23121)', () => {
    for (const [orientation, direction] of [['horizontal', 'ltr'], ['horizontal', 'rtl'], ['vertical', 'ltr']]) {
        test(`${orientation} ${direction} keeps both endpoints and their focus ring inside the allocated box`, async ({page}) => {
            const vertical = orientation === 'vertical',
                  id       = await mountSlider(page, {
                      orientation, marks: [50], step: 5, value: 50,
                      style: {position: 'absolute', width: vertical ? '44px' : '260px', margin: '40px', overflow: 'hidden'}
                  }),
                  root  = page.locator('#' + id),
                  thumb = root.getByRole('slider'),
                  track = root.locator('.neo-slider-track');

            await root.evaluate((el, dir) => {
                el.dir = dir;
                el.style.setProperty('--neo-slider-thumb-size', '26px');
                el.style.setProperty('--neo-slider-focus-ring-width', '3px');
                el.style.setProperty('--neo-slider-focus-ring-offset', '2px')
            }, direction);
            await thumb.focus();

            for (const [key, value] of [['Home', '0'], ['End', '100']]) {
                await thumb.press(key);
                await expect(thumb).toHaveAttribute('aria-valuenow', value);
                await expect(thumb).toHaveCSS('outline-width', '3px');
                await expect.poll(() => thumb.evaluate((el, vertical) => {
                    const box   = el.closest('.neo-slider').getBoundingClientRect(),
                          knob  = el.getBoundingClientRect(),
                          style = getComputedStyle(el),
                          ring  = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);

                    return vertical
                        ? Math.min(knob.top - box.top, box.bottom - knob.bottom) - ring
                        : Math.min(knob.left - box.left, box.right - knob.right) - ring
                }, vertical)).toBeGreaterThanOrEqual(-0.5)
            }

            const box = await track.boundingBox(), middle = await root.locator('.neo-slider-mark').boundingBox();
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await expect(thumb).toHaveAttribute('aria-valuenow', '50');
            const knob = await thumb.boundingBox();
            expect(vertical ? middle.y + middle.height / 2 : middle.x + middle.width / 2)
                .toBeCloseTo(vertical ? knob.y + knob.height / 2 : knob.x + knob.width / 2, 0);
            for (const [fraction, expected] of [[0, vertical || direction === 'rtl' ? '100' : '0'],
                [1, vertical || direction === 'rtl' ? '0' : '100']]) {
                await page.mouse.click(vertical ? box.x + box.width / 2 : box.x + fraction * (box.width - 1),
                    vertical ? box.y + fraction * (box.height - 1) : box.y + box.height / 2);
                await expect(thumb).toHaveAttribute('aria-valuenow', expected)
            }
            if (vertical) {
                expect((await root.boundingBox()).height).toBe(160)
            } else {
                expect((await root.boundingBox()).width).toBe(260);
                // In a collapsing pane even the focus ring may be wider than the allocation.
                await root.evaluate(el => {el.style.width = '20px'});
                expect((await root.boundingBox()).width).toBe(20);
                const remainder = await track.evaluate(el => el.getBoundingClientRect().width);
                expect(remainder).toBe(0)
            }
        })
    }

    test('supports track click, mark click, keyboard navigation, and focus retention across live set()', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel: 'Volume',
            marks    : [0, {label: 'Mid', value: 50}, 100],
            maxValue : 100,
            minValue : 0,
            step     : 5,
            style    : {margin: '24px', width: '240px'},
            value    : 20
        });

        const root  = page.locator(`#${id}`),
              thumb = root.getByRole('slider', {name: 'Volume'});

        await expect(thumb).toBeVisible();
        await expect(thumb).toHaveAttribute('aria-valuenow', '20');
        await expect(thumb).toHaveAttribute('aria-valuemin', '0');
        await expect(thumb).toHaveAttribute('aria-valuemax', '100');
        await expect(thumb).toHaveAttribute('aria-orientation', 'horizontal');

        // Verify structural touch-action: pan-y on horizontal slider
        expect(await root.evaluate(el => getComputedStyle(el).touchAction)).toBe('pan-y');

        // Click the Mid mark (50)
        await root.locator('.neo-slider-mark-label', {hasText: 'Mid'}).click();
        await expect(thumb).toHaveAttribute('aria-valuenow', '50');
        await expect(thumb).toBeFocused();

        // Keyboard navigation (ArrowRight, ArrowLeft, PageUp, End, Home)
        await page.keyboard.press('ArrowRight');
        await expect(thumb).toHaveAttribute('aria-valuenow', '55');
        await page.keyboard.press('PageUp');
        await expect(thumb).toHaveAttribute('aria-valuenow', '65');
        await page.keyboard.press('End');
        await expect(thumb).toHaveAttribute('aria-valuenow', '100');
        await page.keyboard.press('Home');
        await expect(thumb).toHaveAttribute('aria-valuenow', '0');

        // Two-operation consumer check: mutating reactive configs via set() preserves thumb DOM focus
        await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, maxValue: 200, value: 80}), id);
        await expect(thumb).toHaveAttribute('aria-valuemax', '200');
        await expect(thumb).toHaveAttribute('aria-valuenow', '80');
        await expect(thumb).toBeFocused()
    });

    test('supports continuous, step, and snap-on-release mouse dragging', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel: 'Gain',
            maxValue : 100,
            minValue : 0,
            snapMode : 'release',
            step     : 25,
            style    : {margin: '24px', width: '200px'},
            value    : 0
        });

        const root   = page.locator(`#${id}`),
              track  = root.locator('.neo-slider-track'),
              thumb  = root.getByRole('slider', {name: 'Gain'}),
              worker = page.workers().find(item => item.url().includes('/worker/App'));

        await expect(thumb).toBeVisible();
        await worker.evaluate(cid => {
            const cmp = Neo.getComponent(cid);

            globalThis.__releaseChanges = [];
            cmp.valueTextFormatter      = ({value}) => `${Math.round(value)}%`;
            cmp.on('change', e => globalThis.__releaseChanges.push(e.value))
        }, id);

        const box = await track.boundingBox();

        // Drag from 0% to ~62% in snapMode: 'release'
        await page.mouse.move(box.x + 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.62, box.y + box.height / 2, {steps: 10});

        // While dragging in release mode, committed model stays 0 while visual thumb, aria-valuenow, and aria-valuetext match live preview.
        // One thumb.evaluate snapshot per frame: separate awaited reads can sample two frames (56% then 62%) and fail the comparison.
        let preview;

        await expect.poll(async () => {
            preview = await thumb.evaluate(el => ({
                inset: el.style.insetInlineStart,
                now  : el.getAttribute('aria-valuenow'),
                text : el.getAttribute('aria-valuetext')
            }));

            return parseFloat(preview.inset)
        }, {message: 'the drag preview should reach the 62% drop point'}).toBeGreaterThanOrEqual(62 - 0.5);

        const previewState = await worker.evaluate(cid => ({
                  changes: globalThis.__releaseChanges,
                  value  : Neo.getComponent(cid).value
              }), id),
              previewNow  = Number(preview.now),
              previewText = preview.text;

        expect(previewState.value).toBe(0);
        expect(previewState.changes).toEqual([]);
        expect(previewNow).toBeGreaterThan(55);
        expect(parseFloat(preview.inset)).toBeCloseTo(previewNow, 0);
        expect(previewText).toBe(`${Math.round(previewNow)}%`);

        // Release snaps to nearest 25-step (50 or 75; 62% -> 50) and commits once
        await page.mouse.up();
        await expect(thumb).toHaveAttribute('aria-valuenow', '50');
        await expect(thumb).toHaveAttribute('aria-valuetext', '50%');
        expect(await thumb.evaluate(el => el.style.insetInlineStart)).toBe('50%');
        expect(await worker.evaluate(() => globalThis.__releaseChanges)).toEqual([50]);

        // Switch to continuous mode and verify unquantized drag value commits live
        await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, snapMode: 'continuous'}), id);
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.73, box.y + box.height / 2, {steps: 8});
        await page.mouse.up();

        const continuousVal = Number(await thumb.getAttribute('aria-valuenow'));

        expect(continuousVal).toBeGreaterThan(68);
        expect(continuousVal).toBeLessThan(78)
    });

    test('supports dual-thumb range dragging with minDistance and vertical orientation', async ({page}) => {
        const rangeId = await mountSlider(page, {
            ariaLabel  : ['Low', 'High'],
            maxValue   : 100,
            minDistance: 20,
            minValue   : 0,
            step       : 5,
            style      : {margin: '24px', width: '200px'},
            value      : [20, 80]
        });

        const rangeRoot = page.locator(`#${rangeId}`),
              lowThumb  = rangeRoot.getByRole('slider', {name: 'Low'}),
              highThumb = rangeRoot.getByRole('slider', {name: 'High'}),
              rangeBox  = await rangeRoot.locator('.neo-slider-track').boundingBox();

        await expect(lowThumb).toHaveAttribute('aria-valuemax', '60');
        await expect(highThumb).toHaveAttribute('aria-valuemin', '40');

        // Drag low thumb past high thumb -> clamped by minDistance (80 - 20 = 60)
        await page.mouse.move(rangeBox.x + rangeBox.width * 0.2, rangeBox.y + rangeBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(rangeBox.x + rangeBox.width * 0.9, rangeBox.y + rangeBox.height / 2, {steps: 8});
        await page.mouse.up();

        await expect(lowThumb).toHaveAttribute('aria-valuenow', '60');
        await expect(highThumb).toHaveAttribute('aria-valuenow', '80');

        // Vertical slider: bottom-to-top drag and touch-action: pan-x
        const vertId = await mountSlider(page, {
            ariaLabel  : 'Fader',
            maxValue   : 100,
            minValue   : 0,
            orientation: 'vertical',
            step       : 10,
            style      : {height: '200px', margin: '24px'},
            value      : 20
        });

        const vertRoot  = page.locator(`#${vertId}`),
              vertThumb = vertRoot.getByRole('slider', {name: 'Fader'}),
              vertBox   = await vertRoot.locator('.neo-slider-track').boundingBox();

        expect(vertBox.height).toBeGreaterThanOrEqual(160);
        await expect(vertThumb).toHaveAttribute('aria-orientation', 'vertical');
        expect(await vertRoot.evaluate(el => getComputedStyle(el).touchAction)).toBe('pan-x');

        // Drag upward from bottom 20% to top 80%
        await page.mouse.move(vertBox.x + vertBox.width / 2, vertBox.y + vertBox.height * 0.8);
        await page.mouse.down();
        await page.mouse.move(vertBox.x + vertBox.width / 2, vertBox.y + vertBox.height * 0.2, {steps: 8});
        await page.mouse.up();

        await expect(vertThumb).toHaveAttribute('aria-valuenow', '80')
    });

    test('enforces readOnly and disabled contracts and renders visible track/thumb in Light and Dark themes', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel: 'Threshold',
            readOnly : true,
            style    : {margin: '24px', width: '220px'},
            value    : 40
        });

        const root  = page.locator(`#${id}`),
              thumb = root.getByRole('slider', {name: 'Threshold'});

        await expect(thumb).toHaveAttribute('aria-readonly', 'true');
        await expect(thumb).toHaveAttribute('tabindex', '0');
        await thumb.focus();
        await page.keyboard.press('ArrowRight');
        await expect(thumb).toHaveAttribute('aria-valuenow', '40');

        await page.evaluate(cid => Neo.worker.App.setConfigs({disabled: true, id: cid, readOnly: false}), id);
        await expect(thumb).toHaveAttribute('aria-disabled', 'true');
        await expect(thumb).toHaveAttribute('tabindex', '-1');

        // Verify track, fill, and thumb resolve non-transparent computed paints in both Light and Dark themes
        for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
            await page.evaluate(({cid, theme}) => {
                document.body.className = theme;
                return Neo.worker.App.setConfigs({disabled: false, id: cid})
            }, {cid: id, theme});

            const styles = await root.evaluate(el => {
                const track = getComputedStyle(el.querySelector('.neo-slider-track')),
                      fill  = getComputedStyle(el.querySelector('.neo-slider-fill')),
                      knob  = getComputedStyle(el.querySelector('.neo-slider-thumb'));

                return {
                    fillBg   : fill.backgroundColor,
                    thumbBg  : knob.backgroundColor,
                    thumbBdr : knob.borderColor,
                    trackBg  : track.backgroundColor,
                    thumbSize: knob.width
                }
            });

            expect(styles.trackBg).not.toBe('rgba(0, 0, 0, 0)');
            expect(styles.fillBg).not.toBe('rgba(0, 0, 0, 0)');
            expect(styles.thumbBg).not.toBe('rgba(0, 0, 0, 0)');
            expect(styles.thumbBdr).not.toBe('rgba(0, 0, 0, 0)');
            expect(styles.thumbSize).toBe('20px')
        }
    })
});

test.describe('Neo.component.Slider tooltip browser contract', () => {
    test.beforeEach(async ({page}) => {
        await page.evaluate(() => {
            document.body.className = 'neo-theme-neo-light'
        })
    });

    test('never mode omits bubble DOM and active mode reveals on hover, keyboard focus, and drag', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel  : 'Level',
            maxValue   : 100,
            minValue   : 0,
            step       : 5,
            style      : {margin: '48px', width: '240px'},
            tooltipMode: 'never',
            value      : 35
        });

        const root   = page.locator(`#${id}`),
              thumb  = root.getByRole('slider', {name: 'Level'}),
              bubble = root.locator('.neo-slider-tooltip');

        await expect(bubble).toHaveCount(0);

        // Switch to active mode: node exists in DOM, hidden by default
        await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, tooltipMode: 'active'}), id);
        await expect(bubble).toHaveCount(1);
        await expect(bubble).toHaveText('35');
        await expect(bubble).toBeHidden();

        // Hover reveals bubble; leaving hides it
        await thumb.hover();
        await expect(bubble).toBeVisible();
        await page.mouse.move(5, 5);
        await expect(bubble).toBeHidden();

        // Keyboard Tab + ArrowRight reveals and updates bubble; blur hides it
        await page.keyboard.press('Tab');
        await expect(thumb).toBeFocused();
        await expect(bubble).toBeVisible();
        await page.keyboard.press('ArrowRight');
        await expect(bubble).toHaveText('40');

        await thumb.evaluate(el => el.blur());
        await expect(bubble).toBeHidden();

        // Dragging reveals bubble during drag; blur after release hides it
        const box = await thumb.boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2, {steps: 6});
        await expect(bubble).toBeVisible();
        await page.mouse.up();
        await page.mouse.move(5, 5);
        await thumb.evaluate(el => el.blur());
        await expect(bubble).toBeHidden()
    });

    test('snapMode release updates lockstep bubble continuously mid-drag and snaps on release', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel  : 'Gain',
            maxValue   : 100,
            minValue   : 0,
            snapMode   : 'release',
            step       : 25,
            style      : {margin: '48px', width: '200px'},
            tooltipMode: 'active',
            value      : 0
        });

        const root   = page.locator(`#${id}`),
              track  = root.locator('.neo-slider-track'),
              bubble = root.locator('.neo-slider-tooltip'),
              worker = page.workers().find(item => item.url().includes('/worker/App'));

        await worker.evaluate(cid => {
            Neo.getComponent(cid).tooltipFormatter = ({rawValue}) => `${Math.round(rawValue)}%`
        }, id);

        const box = await track.boundingBox();

        await page.mouse.move(box.x + 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.62, box.y + box.height / 2, {steps: 10});

        await expect(bubble).toBeVisible();
        await expect.poll(async () => parseInt(await bubble.innerText(), 10)).toBeGreaterThan(55);

        const midText = await bubble.innerText();

        expect(midText).not.toBe('50%');
        expect(midText).not.toBe('0%');

        await page.mouse.up();
        await expect(bubble).toHaveText('50%')
    });

    test('renders rich VDOM tooltipFormatter nodes safely without innerHTML', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel  : 'Temperature',
            maxValue   : 100,
            minValue   : 0,
            style      : {margin: '48px', width: '240px'},
            tooltipMode: 'always',
            value      : 65
        });

        const root   = page.locator(`#${id}`),
              bubble = root.locator('.neo-slider-tooltip'),
              worker = page.workers().find(item => item.url().includes('/worker/App'));

        await worker.evaluate(cid => {
            Neo.getComponent(cid).tooltipFormatter = ({value}) => [
                {cls: ['test-swatch'], style: {backgroundColor: '#3e63dd', borderRadius: '50%', display: 'inline-block', height: '8px', width: '8px'}, tag: 'span'},
                {cls: ['test-reading'], tag: 'span', text: `${value}°C`}
            ]
        }, id);

        await expect(bubble).toBeVisible();
        await expect(bubble.locator('.test-swatch')).toHaveCount(1);
        await expect(bubble.locator('.test-reading')).toHaveText('65°C')
    });

    test('staggers dual-thumb closely spaced bubbles with zero bounding-box overlap', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel                : ['Min', 'Max'],
            maxValue                 : 100,
            minValue                 : 0,
            style                    : {margin: '72px 48px', width: '260px'},
            tooltipCollisionThreshold: 12,
            tooltipMode              : 'always',
            value                    : [48, 52]
        });

        const root    = page.locator(`#${id}`),
              bubbles = root.locator('.neo-slider-tooltip');

        await expect(bubbles).toHaveCount(2);
        await expect(bubbles.nth(0)).toBeVisible();
        await expect(bubbles.nth(1)).toBeVisible();
        await expect(bubbles.nth(0)).toHaveClass(/neo-slider-tooltip-collide-start/);
        await expect(bubbles.nth(1)).toHaveClass(/neo-slider-tooltip-collide-end/);
        await expect(bubbles.nth(1)).toHaveClass(/neo-slider-tooltip-stagger/);

        const assertDisjoint = async () => {
            const [rect0, rect1] = await bubbles.evaluateAll(nodes => nodes.map(node => {
                      const r = node.getBoundingClientRect();
                      return {bottom: r.bottom, height: r.height, left: r.left, right: r.right, top: r.top, width: r.width}
                  })),
                  noOverlap      = rect0.right <= rect1.left || rect1.right <= rect0.left || rect0.bottom <= rect1.top || rect1.bottom <= rect0.top;

            expect(noOverlap).toBe(true);
            return {rect0, rect1}
        };

        await assertDisjoint();

        // Multi-line VDOM formatter (three block lines, >50px tall) stays strictly disjoint on top, bottom, and equal values [50, 50]
        const worker = page.workers().find(item => item.url().includes('/worker/App'));

        await worker.evaluate(cid => {
            Neo.getComponent(cid).tooltipFormatter = ({thumbIndex, value}) => ({
                cn: [
                    {tag: 'div', text: thumbIndex === 0 ? 'Lower bound' : 'Upper bound'},
                    {tag: 'div', text: `${thumbIndex === 0 ? 'Bid' : 'Ask'} $${value.toFixed(2)}`},
                    {tag: 'div', text: 'per share'}
                ]
            })
        }, id);

        for (const scenario of [
            {tooltipPosition: 'top',    value: [48, 52]},
            {tooltipPosition: 'bottom', value: [48, 52]},
            {tooltipPosition: 'top',    value: [50, 50]},
            {tooltipPosition: 'bottom', value: [50, 50]},
            {tooltipPosition: 'left',   value: [48, 52]},
            {tooltipPosition: 'right',  value: [48, 52]}
        ]) {
            await page.evaluate(({cid, scenario}) => Neo.worker.App.setConfigs({id: cid, ...scenario}), {cid: id, scenario});
            await expect(bubbles.nth(0)).toContainText(`$${scenario.value[0].toFixed(2)}`);
            await expect(bubbles.nth(1)).toContainText(`$${scenario.value[1].toFixed(2)}`);

            const {rect0, rect1} = await assertDisjoint();

            expect(rect0.height).toBeGreaterThan(40);
            expect(rect1.height).toBeGreaterThan(40)
        }
    });

    test('keeps vertical right-positioned dual-thumb formatted currency bubbles strictly disjoint', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel      : ['Lower price', 'Upper price'],
            maxValue       : 100,
            minValue       : 0,
            orientation    : 'vertical',
            style          : {height: '260px', margin: '48px 140px'},
            tooltipMode    : 'always',
            tooltipPosition: 'right',
            value          : [48, 52]
        });

        const root    = page.locator(`#${id}`),
              bubbles = root.locator('.neo-slider-tooltip'),
              worker  = page.workers().find(item => item.url().includes('/worker/App'));

        await worker.evaluate(cid => {
            Neo.getComponent(cid).tooltipFormatter = ({value}) => `$${(value * 2500).toLocaleString('en-US', {
                maximumFractionDigits: 2,
                minimumFractionDigits: 2
            })}`
        }, id);

        await expect(bubbles).toHaveCount(2);
        await expect(bubbles.nth(0)).toHaveText('$120,000.00');
        await expect(bubbles.nth(1)).toHaveText('$130,000.00');
        await expect(bubbles.nth(0)).toHaveClass(/neo-slider-tooltip-collide-start/);
        await expect(bubbles.nth(1)).toHaveClass(/neo-slider-tooltip-collide-end/);

        const assertDisjoint = async () => {
            const [rect0, rect1] = await bubbles.evaluateAll(nodes => nodes.map(node => {
                      const r = node.getBoundingClientRect();
                      return {bottom: r.bottom, left: r.left, right: r.right, top: r.top, width: r.width}
                  })),
                  disjoint       = rect0.right <= rect1.left || rect1.right <= rect0.left || rect0.bottom <= rect1.top || rect1.bottom <= rect0.top;

            expect(rect0.width).toBeGreaterThan(60);
            expect(rect1.width).toBeGreaterThan(60);
            expect(disjoint).toBe(true)
        };

        await assertDisjoint();

        // Also stays disjoint on left placement and with identical thumb values [50, 50]
        await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, tooltipPosition: 'left', value: [50, 50]}), id);
        await expect(bubbles.nth(0)).toHaveText('$125,000.00');
        await expect(bubbles.nth(1)).toHaveText('$125,000.00');
        await assertDisjoint()
    });

    test('mounts opt-in tooltipConfig rich Neo.tooltip.Base, updates live on key/drag, and cleans up on destroy', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel    : 'Frequency',
            maxValue     : 100,
            minValue     : 0,
            step         : 10,
            style        : {margin: '64px', width: '240px'},
            tooltipConfig: {
                hideDelay: 0,
                showDelay: 0
            },
            value        : 30
        });

        const root    = page.locator(`#${id}`),
              thumb   = root.getByRole('slider', {name: 'Frequency'}),
              tooltip = page.locator('.neo-tooltip'),
              worker  = page.workers().find(item => item.url().includes('/worker/App'));

        await worker.evaluate(cid => {
            Neo.getComponent(cid).tooltipFormatter = ({value}) => `${value} Hz`
        }, id);

        // Wait for lazy import + delegation setup on the slider
        await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), id)).toBe(true);

        await thumb.hover();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveText('30 Hz');

        // Keyboard movement shifts the thumb out from under the cursor; tooltip stays pinned while focused
        await thumb.focus();
        await page.mouse.move(5, 5);
        await page.keyboard.press('ArrowRight');
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveText('40 Hz');

        // Destroy removes the owned floating .neo-tooltip cleanly from the DOM
        await page.evaluate(cid => Neo.worker.App.destroyNeoInstance(cid), id);
        componentIds = componentIds.filter(item => item !== id);
        await expect(tooltip).toHaveCount(0)
    });

    test('preserves consumer tooltipConfig.items identity and content across string and VDOM formatter switches', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel    : 'Exposure',
            maxValue     : 100,
            minValue     : 0,
            step         : 10,
            style        : {margin: '64px', width: '240px'},
            tooltipConfig: {
                hideDelay: 0,
                items    : [{
                    ntype    : 'label',
                    reference: 'consumerNote',
                    text     : 'Instrument note'
                }],
                showDelay: 0
            },
            value        : 30
        });

        const root    = page.locator(`#${id}`),
              thumb   = root.getByRole('slider', {name: 'Exposure'}),
              tooltip = page.locator('.neo-tooltip'),
              worker  = page.workers().find(item => item.url().includes('/worker/App'));

        await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), id)).toBe(true);

        const initial = await worker.evaluate(cid => {
            const note = Neo.getComponent(cid).richTooltip.getReference('consumerNote');
            globalThis.__sliderConsumerNoteRef = note;
            return {destroyed: Boolean(note?.isDestroyed), id: note?.id, text: note?.text}
        }, id);

        expect(initial.destroyed).toBe(false);
        expect(initial.text).toBe('Instrument note');

        await thumb.hover();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toContainText('30');
        await expect(tooltip).toContainText('Instrument note');

        // Focus keeps the tooltip pinned while value = 50 shifts the thumb away from the pointer
        await thumb.focus();

        // Switch to VDOM formatter and move value: consumer child retains identity and text
        await worker.evaluate(cid => {
            const slider = Neo.getComponent(cid);
            slider.tooltipFormatter = ({value}) => ({cls: ['vdom-reading'], tag: 'strong', text: `${value} EV`});
            slider.value            = 50
        }, id);

        await expect(tooltip.locator('.vdom-reading')).toHaveText('50 EV');
        await expect(tooltip).toContainText('Instrument note');

        const afterVdom = await worker.evaluate(cid => {
            const note = Neo.getComponent(cid).richTooltip.getReference('consumerNote');
            return {
                destroyed: Boolean(note?.isDestroyed),
                sameRef  : note === globalThis.__sliderConsumerNoteRef,
                text     : note?.text
            }
        }, id);

        expect(afterVdom).toEqual({destroyed: false, sameRef: true, text: 'Instrument note'});

        // Switch back to plain string formatter: consumer child still retains identity and text
        await worker.evaluate(cid => {
            Neo.getComponent(cid).tooltipFormatter = ({value}) => `${value}%`
        }, id);

        await expect(tooltip.locator('.neo-slider-tooltip-content')).toHaveText('50%');
        await expect(tooltip).toContainText('Instrument note');

        // Final destruction tears down tooltip and consumer child cleanly
        await page.evaluate(cid => Neo.worker.App.destroyNeoInstance(cid), id);
        componentIds = componentIds.filter(item => item !== id);
        await expect(tooltip).toHaveCount(0);

        const afterDestroy = await worker.evaluate(() => {
            const destroyed = Boolean(globalThis.__sliderConsumerNoteRef?.isDestroyed);
            delete globalThis.__sliderConsumerNoteRef;
            return destroyed
        });

        expect(afterDestroy).toBe(true)
    });

    test('anchors richTooltip with pointer arrow, tracks keyboard movement, runtime placement/orientation, and clears cleanly', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel    : 'Frequency',
            maxValue     : 100,
            minValue     : 0,
            step         : 10,
            style        : {margin: '96px 140px', width: '240px'},
            tooltipAnchor: true,
            tooltipConfig: {
                hideDelay: 0,
                items    : [{
                    ntype    : 'label',
                    reference: 'consumerNote',
                    text     : 'Rich note'
                }],
                showDelay: 0
            },
            value        : 30
        });

        const root    = page.locator(`#${id}`),
              thumb   = root.getByRole('slider', {name: 'Frequency'}),
              tooltip = page.locator('.neo-tooltip'),
              worker  = page.workers().find(item => item.url().includes('/worker/App'));

        const readAnchorMetrics = async (isHorizontalArrow) => {
            const box    = await thumb.boundingBox(),
                  center = isHorizontalArrow ? box.y + box.height / 2 : box.x + box.width / 2,
                  tip    = await tooltip.evaluate((node, horizontal) => {
                      const rect  = node.getBoundingClientRect(),
                            style = getComputedStyle(node, '::after');
                      return {
                          anchor : node.getAttribute('data-neo-align-anchor'),
                          clip   : style.clipPath,
                          content: style.content,
                          depth  : parseFloat(horizontal ? style.width : style.height),
                          point  : (horizontal ? rect.y + node.clientTop : rect.x + node.clientLeft) +
                              parseFloat(node.style.getPropertyValue('--neo-align-anchor-offset'))
                      }
                  }, isHorizontalArrow);

            return {center, ...tip}
        };

        await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), id)).toBe(true);

        // Hover / focus opens richTooltip ABOVE horizontal thumb with arrow aimed at thumb center
        await thumb.focus();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'top');

        await expect.poll(async () => {
            const m = await readAnchorMetrics(false);
            return m.clip.includes('polygon(') && m.depth > 0 && Math.abs(m.center - m.point) < 2
        }).toBe(true);

        // Keyboard ArrowRight keeps tooltip visible and tracks moved thumb center within < 2px
        await page.keyboard.press('ArrowRight');
        await expect(thumb).toHaveAttribute('aria-valuenow', '40');
        await expect(tooltip).toBeVisible();
        await expect.poll(async () => {
            const m = await readAnchorMetrics(false);
            return Math.abs(m.center - m.point)
        }).toBeLessThan(2);

        // Runtime tooltipPosition = 'bottom' switches to data-neo-align-anchor="bottom"
        await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, tooltipPosition: 'bottom'}), id);
        await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'bottom');
        await expect.poll(async () => {
            const m = await readAnchorMetrics(false);
            return m.clip.includes('polygon(') && m.depth > 0 && Math.abs(m.center - m.point) < 2
        }).toBe(true);

        // Runtime orientation = 'vertical' + tooltipPosition = null switches to data-neo-align-anchor="right"
        await page.evaluate(cid => Neo.worker.App.setConfigs({
            id             : cid,
            orientation    : 'vertical',
            style          : {height: '180px', margin: '96px 140px'},
            tooltipPosition: null
        }), id);
        await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'right');
        await expect.poll(async () => {
            const m = await readAnchorMetrics(true);
            return m.clip.includes('polygon(') && m.depth > 0 && Math.abs(m.center - m.point) < 2
        }).toBe(true);

        // Runtime tooltipAnchor = false clears data-neo-align-anchor and ::after pointer while preserving consumer items
        await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, tooltipAnchor: false}), id);
        await expect(tooltip).not.toHaveAttribute('data-neo-align-anchor', /.+/);
        expect(await tooltip.evaluate(node => getComputedStyle(node, '::after').content)).toBe('none');
        await expect(tooltip).toContainText('Rich note');

        const noteIntact = await worker.evaluate(cid => {
            const note = Neo.getComponent(cid).richTooltip.getReference('consumerNote');
            return Boolean(note && !note.isDestroyed && note.text === 'Rich note')
        }, id);

        expect(noteIntact).toBe(true)
    });

    test('retargets anchored richTooltip arrow cleanly between dual-thumb handles', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel    : ['Low', 'High'],
            maxValue     : 100,
            minValue     : 0,
            style        : {margin: '96px 80px', width: '280px'},
            tooltipConfig: {
                anchor   : true,
                hideDelay: 0,
                showDelay: 0
            },
            value        : [20, 80]
        });

        const root      = page.locator(`#${id}`),
              lowThumb  = root.getByRole('slider', {name: 'Low'}),
              highThumb = root.getByRole('slider', {name: 'High'}),
              tooltip   = page.locator('.neo-tooltip'),
              worker    = page.workers().find(item => item.url().includes('/worker/App'));

        await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), id)).toBe(true);

        for (const [thumb, expectedText] of [[lowThumb, '20'], [highThumb, '80']]) {
            await thumb.hover();
            await expect(tooltip).toBeVisible();
            await expect(tooltip).toHaveText(expectedText);
            await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'top');

            await expect.poll(async () => {
                const box    = await thumb.boundingBox(),
                      center = box.x + box.width / 2,
                      point  = await tooltip.evaluate(node => {
                          const rect = node.getBoundingClientRect();
                          return rect.x + node.clientLeft + parseFloat(node.style.getPropertyValue('--neo-align-anchor-offset'))
                      });

                return Math.abs(center - point)
            }).toBeLessThan(2)
        }
    });

    test('keeps wide anchored richTooltip clamped inside left viewport edge while aiming arrow at thumb center', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel    : 'Left Edge',
            maxValue     : 100,
            minValue     : 0,
            style        : {margin: '96px 12px', width: '240px'},
            tooltipAnchor: true,
            tooltipConfig: {
                hideDelay: 0,
                minWidth : 220,
                showDelay: 0
            },
            value        : 5
        });

        const root    = page.locator(`#${id}`),
              thumb   = root.getByRole('slider', {name: 'Left Edge'}),
              tooltip = page.locator('.neo-tooltip'),
              worker  = page.workers().find(item => item.url().includes('/worker/App'));

        await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), id)).toBe(true);

        await thumb.focus();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'top');

        const readClampingMetrics = async () => {
            const thumbBox = await thumb.boundingBox(),
                  center   = thumbBox.x + thumbBox.width / 2,
                  metrics  = await tooltip.evaluate(node => {
                      const rect = node.getBoundingClientRect();
                      return {
                          left : rect.left,
                          point: rect.x + node.clientLeft + parseFloat(node.style.getPropertyValue('--neo-align-anchor-offset')),
                          width: rect.width
                      }
                  });

            return {center, ...metrics}
        };

        await expect.poll(async () => (await readClampingMetrics()).left).toBeGreaterThanOrEqual(0);
        await expect.poll(async () => (await readClampingMetrics()).width).toBeGreaterThanOrEqual(220);
        await expect.poll(async () => {
            const m = await readClampingMetrics();
            return Math.abs(m.center - m.point)
        }).toBeLessThan(2)
    });

    test('renders anchored inline lockstep bubbles across all 4 placements, RTL, and dual-thumb collision suppression', async ({page}) => {
        const id = await mountSlider(page, {
            ariaLabel    : 'Anchored Inline',
            maxValue     : 100,
            minValue     : 0,
            style        : {margin: '96px 120px', width: '220px'},
            tooltipAnchor: true,
            tooltipMode  : 'always',
            value        : 50
        });

        const root   = page.locator(`#${id}`),
              bubble = root.locator('.neo-slider-tooltip');

        await expect(bubble).toBeVisible();
        await expect(bubble).toHaveClass(/neo-slider-tooltip-anchor/);

        const inspectCaret = () => bubble.evaluate(node => {
            const after = getComputedStyle(node, '::after');
            return {
                borderBottom: parseFloat(after.borderBottomWidth),
                borderLeft  : parseFloat(after.borderLeftWidth),
                borderRight : parseFloat(after.borderRightWidth),
                borderTop   : parseFloat(after.borderTopWidth),
                content     : after.content,
                display     : after.display,
                height      : parseFloat(after.height),
                width       : parseFloat(after.width)
            }
        });

        // LTR: verify all 4 placements
        const expectedBorders = {
            ltr: {
                bottom: {b: 0, l: 1, r: 0, t: 1},
                left  : {b: 0, l: 0, r: 1, t: 1},
                right : {b: 1, l: 1, r: 0, t: 0},
                top   : {b: 1, l: 0, r: 1, t: 0}
            },
            rtl: {
                bottom: {b: 0, l: 1, r: 0, t: 1},
                left  : {b: 1, l: 1, r: 0, t: 0},
                right : {b: 0, l: 0, r: 1, t: 1},
                top   : {b: 1, l: 0, r: 1, t: 0}
            }
        };

        for (const dir of ['ltr', 'rtl']) {
            await root.evaluate((el, d) => {el.dir = d}, dir);

            for (const [pos, orient] of [['top', 'horizontal'], ['bottom', 'horizontal'], ['right', 'vertical'], ['left', 'vertical']]) {
                await page.evaluate(({cid, orient, pos}) => Neo.worker.App.setConfigs({
                    id             : cid,
                    orientation    : orient,
                    style          : orient === 'vertical' ? {height: '180px', margin: '96px 120px'} : {margin: '96px 120px', width: '220px'},
                    tooltipPosition: pos
                }), {cid: id, orient, pos});

                await expect(bubble).toHaveClass(new RegExp(`neo-slider-tooltip-${pos}`));

                const caret = await inspectCaret(),
                      exp   = expectedBorders[dir][pos];

                expect(caret.content).not.toBe('none');
                expect(caret.display).not.toBe('none');
                expect(caret.width).toBeGreaterThan(0);
                expect(caret.height).toBeGreaterThan(0);
                expect(caret.borderBottom > 0 ? 1 : 0).toBe(exp.b);
                expect(caret.borderLeft   > 0 ? 1 : 0).toBe(exp.l);
                expect(caret.borderRight  > 0 ? 1 : 0).toBe(exp.r);
                expect(caret.borderTop    > 0 ? 1 : 0).toBe(exp.t)
            }
        }

        // Dual-thumb collision suppresses ::after caret
        const rangeId = await mountSlider(page, {
            ariaLabel                : ['Min', 'Max'],
            maxValue                 : 100,
            minValue                 : 0,
            style                    : {margin: '96px 80px', width: '240px'},
            tooltipAnchor            : true,
            tooltipCollisionThreshold: 12,
            tooltipMode              : 'always',
            value                    : [48, 52]
        });

        const rangeRoot    = page.locator(`#${rangeId}`),
              rangeBubbles = rangeRoot.locator('.neo-slider-tooltip');

        await expect(rangeBubbles.nth(0)).toHaveClass(/neo-slider-tooltip-collide-start/);
        await expect(rangeBubbles.nth(1)).toHaveClass(/neo-slider-tooltip-collide-end/);
        expect(await rangeBubbles.nth(0).evaluate(n => getComputedStyle(n, '::after').display)).toBe('none');
        expect(await rangeBubbles.nth(1).evaluate(n => getComputedStyle(n, '::after').display)).toBe('none')
    });

    test('aligns inline and rich tooltips to the same physical side in RTL, preserving explicit align and viewport flipping', async ({page}) => {
        await page.setViewportSize({width: 1100, height: 700});
        await page.evaluate(() => {document.querySelector('#component-test-viewport').dir = 'rtl'});

        try {
            const id = await mountSlider(page, {
                ariaLabel    : 'RTL Vertical',
                maxValue     : 100,
                minValue     : 0,
                orientation  : 'vertical',
                style        : {height: '180px', margin: '120px 520px'},
                tooltipAnchor: true,
                tooltipConfig: {hideDelay: 0, showDelay: 0},
                tooltipMode  : 'always',
                value        : 50
            });

            const root    = page.locator(`#${id}`),
                  thumb   = root.getByRole('slider', {name: 'RTL Vertical'}),
                  bubble  = root.locator('.neo-slider-tooltip'),
                  tooltip = page.locator('.neo-tooltip'),
                  worker  = page.workers().find(item => item.url().includes('/worker/App'));

            await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), id)).toBe(true);
            await thumb.focus();
            await expect(bubble).toBeVisible();
            await expect(tooltip).toBeVisible();

            const measureSides = async () => {
                const [t, b, r] = await Promise.all([thumb.boundingBox(), bubble.boundingBox(), tooltip.boundingBox()]);
                return {bubble: b, rich: r, thumb: t}
            };

            // Vertical automatic placement (tooltipPosition: null -> logical 'right' -> physical left in RTL)
            await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'left');
            await expect.poll(async () => {
                const {bubble: b, rich: r, thumb: t} = await measureSides();
                return b.x + b.width <= t.x + 1 && r.x + r.width <= t.x + 1
            }).toBe(true);

            // Explicit tooltipPosition: 'right' keeps both surfaces on physical left in RTL
            await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, tooltipPosition: 'right'}), id);
            await expect(bubble).toHaveClass(/neo-slider-tooltip-right/);
            await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'left');
            await expect.poll(async () => {
                const {bubble: b, rich: r, thumb: t} = await measureSides();
                return b.x + b.width <= t.x + 1 && r.x + r.width <= t.x + 1
            }).toBe(true);

            // Explicit tooltipPosition: 'left' moves both surfaces together to physical right in RTL
            await page.evaluate(cid => Neo.worker.App.setConfigs({id: cid, tooltipPosition: 'left'}), id);
            await expect(bubble).toHaveClass(/neo-slider-tooltip-left/);
            await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'right');
            await expect.poll(async () => {
                const {bubble: b, rich: r, thumb: t} = await measureSides();
                return b.x >= t.x + t.width - 1 && r.x >= t.x + t.width - 1
            }).toBe(true);

            // Explicit richTooltip align override continues to win in RTL
            await page.evaluate(cid => Neo.worker.App.destroyNeoInstance(cid), id);
            componentIds = componentIds.filter(cid => cid !== id);

            const overrideId = await mountSlider(page, {
                ariaLabel      : 'RTL Override',
                maxValue       : 100,
                minValue       : 0,
                orientation    : 'vertical',
                style          : {height: '180px', margin: '120px 520px'},
                tooltipAnchor  : true,
                tooltipConfig  : {align: {edgeAlign: 'l-r'}, hideDelay: 0, showDelay: 0},
                tooltipMode    : 'always',
                tooltipPosition: 'right',
                value          : 50
            });

            const ovRoot  = page.locator(`#${overrideId}`),
                  ovThumb = ovRoot.getByRole('slider', {name: 'RTL Override'}),
                  ovBub   = ovRoot.locator('.neo-slider-tooltip');

            await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), overrideId)).toBe(true);
            await ovThumb.focus();
            await expect(tooltip).toBeVisible();
            await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'right');
            await expect.poll(async () => {
                const [t, b, r] = await Promise.all([ovThumb.boundingBox(), ovBub.boundingBox(), tooltip.boundingBox()]);
                return b.x + b.width <= t.x + 1 && r.x >= t.x + t.width - 1
            }).toBe(true);

            // Viewport collision flipping stays intact when RTL default left side has no room
            await page.evaluate(cid => Neo.worker.App.destroyNeoInstance(cid), overrideId);
            componentIds = componentIds.filter(cid => cid !== overrideId);

            const edgeId = await mountSlider(page, {
                ariaLabel    : 'RTL Edge Flip',
                maxValue     : 100,
                minValue     : 0,
                orientation  : 'vertical',
                style        : {height: '180px', margin: '120px 1040px 120px 16px'},
                tooltipAnchor: true,
                tooltipConfig: {hideDelay: 0, minWidth: 180, showDelay: 0},
                tooltipMode  : 'always',
                value        : 50
            });

            const edgeRoot  = page.locator(`#${edgeId}`),
                  edgeThumb = edgeRoot.getByRole('slider', {name: 'RTL Edge Flip'});

            await expect.poll(async () => worker.evaluate(cid => Boolean(Neo.getComponent(cid).richTooltip), edgeId)).toBe(true);
            await edgeThumb.focus();
            await expect(tooltip).toBeVisible();
            await expect(tooltip).toHaveAttribute('data-neo-align-anchor', 'right');
            await expect.poll(async () => {
                const [t, r] = await Promise.all([edgeThumb.boundingBox(), tooltip.boundingBox()]);
                return r.x >= 0 && r.x >= t.x + t.width - 1
            }).toBe(true)
        } finally {
            await page.evaluate(() => {document.querySelector('#component-test-viewport')?.removeAttribute('dir')})
        }
    })
});
