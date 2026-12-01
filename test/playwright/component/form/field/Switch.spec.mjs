import {test, expect} from '@playwright/test';

let componentId;

/**
 * @param {Object} page
 * @param {Object} config
 * @returns {Promise<String>} the created component's id
 */
async function createSwitch(page, config) {
    const result = await page.evaluate(async config => Neo.worker.App.createNeoInstance({
        importPath: '../form/field/Switch.mjs',
        ntype     : 'switchfield',
        parentId  : 'component-test-viewport',
        labelText : 'Enable notifications',
        labelWidth: 140,
        width     : 300,
        ...config
    }), config);

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`);
    }

    return result.id
}

/**
 * @param {Object} page
 * @param {String} id
 * @returns {Object} the label locator
 */
function clickTarget(page, id) {
    return page.locator(`#${id} label`)
}

/**
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Boolean>}
 */
function domChecked(page, id) {
    return page.locator(`#${id} input.neo-switchfield-input`).evaluate(node => node.checked)
}

/**
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Boolean>}
 */
function configChecked(page, id) {
    return page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'checked'}), id)
}

test('Material omits stock state marks and keeps the thumb centered as the track resizes', async ({page}) => {
    const themes = ['neo-theme-material-light', 'neo-theme-material-dark', 'neo-theme-neo-light'];
    await page.route('**/empty-viewport/neo-config.json', async route => {
        const response = await route.fetch();
        await route.fulfill({json: {...await response.json(), themes}})
    });
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await expect(page.locator('#component-test-viewport')).toBeAttached();
    const id    = await createSwitch(page, {checked: false}),
          input = page.locator('#' + id + ' input');
    const geometry = () => input.evaluate(el => {
        const track = el.getBoundingClientRect(),
              thumb = getComputedStyle(el, '::before'),
              mark  = getComputedStyle(el, '::after'),
              width = parseFloat(thumb.width),
              x     = parseFloat(thumb.left) + new DOMMatrix(thumb.transform === 'none' ? undefined : thumb.transform).m41,
              gap   = part => parseFloat(part.top) + parseFloat(part.marginTop);
        return {
            diameter: width,
            edge    : Math.round(el.checked ? track.width - x - width : x),
            mark    : mark.display === 'none' ? null : gap(mark) + (parseFloat(mark.height) + parseFloat(mark.borderTopWidth) + parseFloat(mark.borderBottomWidth)) / 2,
            thumb   : gap(thumb) + parseFloat(thumb.height) / 2
        }
    });

    await expect(input).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(input).toBeFocused();
    for (const [theme, height, width] of [[themes[0], 32, 40], [themes[1], 32, 40], [themes[2], 24, 40], [themes[0], 18, 150]]) {
        await page.evaluate(({id, theme}) => Neo.worker.App.setConfigs({id, theme}), {id, theme});
        if (width === 150) {
            await input.evaluate(el => {
                el.style.setProperty('--neo-switchfield-height', '18px');
                el.style.setProperty('--neo-switchfield-width', '50%')
            })
        }
        await expect(input).toHaveCSS('width', width + 'px');
        await expect(input).toBeFocused();
        await expect(input).toHaveCSS('outline-style', 'solid');
        for (const checked of [true, false]) {
            await page.keyboard.press('Space');
            await expect.poll(() => configChecked(page, id)).toBe(checked);
            await expect.poll(geometry).toEqual({
                diameter: Math.min(20, height - 4),
                edge    : 2,
                mark    : theme === 'neo-theme-neo-light' ? height / 2 : null,
                thumb   : height / 2
            })
        }
    }
});

test('Cyberpunk draws a 40 × 24 track, centered 20 px thumb, and opaque fills in both positions', async ({page}) => {
    await page.route('**/empty-viewport/neo-config.json', async route => {
        const response = await route.fetch();
        await route.fulfill({json: {...await response.json(), themes: ['neo-theme-cyberpunk', 'neo-theme-neo-light']}})
    });
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await expect(page.locator('#component-test-viewport')).toBeAttached();

    const id    = await createSwitch(page, {checked: false, theme: 'neo-theme-cyberpunk'}),
          input = page.locator(`#${id} input.neo-switchfield-input`),
          read  = () => input.evaluate(el => {
              const track = el.getBoundingClientRect(),
                    style = getComputedStyle(el),
                    thumb = getComputedStyle(el, '::before'),
                    width = parseFloat(thumb.width),
                    x     = parseFloat(thumb.left) + new DOMMatrix(thumb.transform === 'none' ? undefined : thumb.transform).m41;

              return {
                  diameter : width,
                  edge     : Math.round(el.checked ? track.width - x - width : x),
                  height   : track.height,
                  thumb    : parseFloat(thumb.top) + parseFloat(thumb.marginTop) + parseFloat(thumb.height) / 2,
                  thumbFill: thumb.backgroundColor,
                  trackFill: style.backgroundColor,
                  width    : track.width
              }
          });

    await expect(input).toHaveCSS('width', '40px');
    await expect(input).toHaveCSS('height', '24px');
    await page.keyboard.press('Tab');
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS('outline-style', 'solid');

    const offState = await read();
    expect(offState).toMatchObject({diameter: 20, edge: 2, height: 24, thumb: 12, width: 40});
    expect(offState.trackFill).not.toBe('rgba(0, 0, 0, 0)');
    expect(offState.thumbFill).not.toBe('rgba(0, 0, 0, 0)');

    await page.keyboard.press('Space');
    await expect.poll(() => configChecked(page, id)).toBe(true);
    await expect.poll(read).toMatchObject({diameter: 20, edge: 2, height: 24, thumb: 12, width: 40});

    const onState = await read();
    expect(onState.trackFill).not.toBe('rgba(0, 0, 0, 0)');
    expect(onState.trackFill).not.toBe(offState.trackFill);
    expect(onState.thumbFill).toBe(offState.thumbFill)
});

test.describe('Neo.form.field.Switch', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        if (componentId) {
            await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
            componentId = null
        }
    });

    test('renders with switchfield classes, switch input, and omits the checkbox icon node', async ({page}) => {
        componentId = await createSwitch(page, {checked: false, valueLabel: 'Off'});

        const field      = page.locator(`#${componentId}`),
              input      = field.locator('input.neo-switchfield-input'),
              icon       = field.locator('.neo-switchfield-icon'),
              valueLabel = field.locator('.neo-checkbox-value-label');

        await expect(field).toHaveClass(/neo-switchfield/);
        await expect(field).toHaveClass(/neo-checkboxfield/);
        await expect(input).toHaveAttribute('type', 'checkbox');
        await expect(icon).toHaveCount(0);
        await expect(valueLabel).toHaveText('Off')
    });

    test('toggles checked state between DOM and App Worker on click and config updates', async ({page}) => {
        componentId = await createSwitch(page, {checked: false});

        expect(await domChecked(page, componentId),    'starts unchecked in the DOM').toBe(false);
        expect(await configChecked(page, componentId), 'and in its config').toBe(false);

        await clickTarget(page, componentId).click();

        await expect.poll(() => configChecked(page, componentId), {message: 'click reaches the App Worker'}).toBe(true);
        expect(await domChecked(page, componentId), 'and updates the DOM input property').toBe(true);

        await page.evaluate(id => Neo.worker.App.setConfigs({id, checked: false}), componentId);

        await expect.poll(() => domChecked(page, componentId), {message: 'config change updates the DOM property'}).toBe(false);
        expect(await configChecked(page, componentId)).toBe(false)
    });

    test('updates labelPosition, valueLabel, and required validation state', async ({page}) => {
        componentId = await createSwitch(page, {checked: true, required: true, valueLabel: 'Active'});

        const field        = page.locator(`#${componentId}`),
              valueLabel   = field.locator('.neo-checkbox-value-label'),
              errorWrapper = field.locator('.neo-error-wrapper');

        await expect(valueLabel).toHaveText('Active');
        await expect(errorWrapper).toHaveCount(0);

        await page.evaluate(id => Neo.worker.App.setConfigs({
            id,
            checked      : false,
            labelPosition: 'top',
            valueLabel   : 'Inactive'
        }), componentId);

        await expect(field).toHaveClass(/neo-label-top/);
        await expect(field).toHaveClass(/neo-invalid/);
        await expect(valueLabel).toHaveText('Inactive');
        await expect(errorWrapper).toBeVisible();
        await expect(errorWrapper.locator('.neo-error')).toHaveText('Required')
    })
});
