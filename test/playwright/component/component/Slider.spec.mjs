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
        ...themeSheetHrefs(['neo-theme-neo-light', 'neo-theme-neo-dark'], ['component.Slider']),
        '/dist/development/css/src/component/Slider.css'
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

        // While dragging in release mode, committed model stays 0 while visual thumb, aria-valuenow, and aria-valuetext match live preview
        await expect.poll(async () => {
            const leftPct = await thumb.evaluate(el => parseFloat(el.style.insetInlineStart));
            return leftPct
        }).toBeGreaterThan(55);

        const previewState = await worker.evaluate(cid => ({
                  changes: globalThis.__releaseChanges,
                  value  : Neo.getComponent(cid).value
              }), id),
              previewNow   = Number(await thumb.getAttribute('aria-valuenow')),
              previewText  = await thumb.getAttribute('aria-valuetext');

        expect(previewState.value).toBe(0);
        expect(previewState.changes).toEqual([]);
        expect(previewNow).toBeGreaterThan(55);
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
