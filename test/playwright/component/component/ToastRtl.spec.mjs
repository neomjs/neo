import {expect, test} from '@playwright/test';

const VIEWPORT = {width: 1280, height: 800};

/**
 * @summary Selects an option inside a named Toast Builder ComboBox by clicking its trigger and matching item.
 * @param {import('@playwright/test').Page} page
 * @param {String} name
 * @param {String} value
 */
async function selectComboOption(page, name, value) {
    const field = page.locator('.neo-combobox', {has: page.locator(`input[name="${name}"]`)});

    await field.locator('.fa-caret-down').click();

    const option = page.locator('.neo-combobox-list .neo-list-item', {hasText: new RegExp(`^${value}$`)});

    await expect(option).toBeVisible();
    await option.click()
}

/**
 * @summary Creates a sticky Toast through the live Toast Builder app (`Neo.toast`) and waits for its entry animation.
 * @param {import('@playwright/test').Page} page
 * @param {Object} options
 * @param {String} options.dir
 * @param {String} options.msg
 * @param {String} [options.position]
 * @param {String} [options.slideDirection]
 * @returns {Promise<import('@playwright/test').Locator>}
 */
async function showToast(page, {dir, msg, position, slideDirection}) {
    await page.evaluate(value => {
        document.documentElement.dir = value
    }, dir);

    await page.locator('input[name="msg"]').fill(msg);
    await page.locator('input[name="removeDelay"]').fill('0');

    if (position) {
        await selectComboOption(page, 'position', position)
    }

    if (slideDirection) {
        await selectComboOption(page, 'slideDirection', slideDirection)
    }

    const createButton = page.getByRole('button', {name: /create toast/i});

    await expect(createButton).toBeEnabled();
    await createButton.click();

    const toast = page.locator('.neo-toast').last();

    await expect(toast).toBeVisible();
    await expect.poll(() => toast.evaluate(node =>
        !node.getAnimations().some(animation => animation.playState === 'running') &&
        getComputedStyle(node).transform === 'none'
    ), {message: 'toast slide-in animation settles before geometry read'}).toBe(true);

    return toast
}

/**
 * @summary Reads the live toast's computed animationName and physical viewport bounding rect.
 * @param {import('@playwright/test').Locator} toast
 * @returns {Promise<Object>}
 */
function readToastState(toast) {
    return toast.evaluate(node => {
        const rect = node.getBoundingClientRect();

        return {
            animationName: getComputedStyle(node).animationName,
            bottom       : rect.bottom,
            left         : rect.left,
            right        : rect.right,
            top          : rect.top
        }
    })
}

test.describe('Neo.component.Toast logical positions and RTL slide direction', () => {
    test.beforeEach(async ({page}) => {
        await page.setViewportSize(VIEWPORT);
        await page.goto('/examples/component/toast/index.html');
        await expect(page.locator('input[name="msg"]')).toBeVisible()
    });

    test.afterEach(async ({page}) => {
        const ids = await page.locator('.neo-toast').evaluateAll(nodes => nodes.map(node => node.id).filter(Boolean));

        for (const id of ids) {
            await page.evaluate(toastId => Neo.worker.App.destroyNeoInstance(toastId), id)
        }

        await expect(page.locator('.neo-toast')).toHaveCount(0);
        await page.evaluate(() => {
            document.documentElement.removeAttribute('dir')
        })
    });

    test('default toast under dir="ltr" spawns at physical top-right with neo-toast-slide-end-in', async ({page}) => {
        const toast = await showToast(page, {dir: 'ltr', msg: 'LTR default toast'});

        await expect(toast).toHaveClass(/neo-toast-top-end/);
        await expect(toast).toHaveClass(/neo-toast-slide-end-in/);

        const state = await readToastState(toast);

        expect(state.animationName).toBe('neo-toast-slide-end-in');
        expect(Math.abs(state.right - (VIEWPORT.width - 16))).toBeLessThanOrEqual(2);
        expect(state.left).toBeGreaterThan(VIEWPORT.width / 2);
        expect(Math.abs(state.top - 16)).toBeLessThanOrEqual(2)
    });

    test('default toast under dir="rtl" spawns at physical top-left and mirrors slide-in from the left', async ({page}) => {
        const toast = await showToast(page, {dir: 'rtl', msg: 'RTL default toast'});

        await expect(toast).toHaveClass(/neo-toast-top-end/);
        await expect(toast).toHaveClass(/neo-toast-slide-end-in/);

        const state = await readToastState(toast);

        expect(state.animationName).toBe('neo-toast-slide-start-in');
        expect(Math.abs(state.left - 16)).toBeLessThanOrEqual(2);
        expect(state.right).toBeLessThan(VIEWPORT.width / 2);
        expect(Math.abs(state.top - 16)).toBeLessThanOrEqual(2)
    });

    test('top-start and slideDirection="start" under dir="rtl" spawns at physical top-right with neo-toast-slide-end-in', async ({page}) => {
        const toast = await showToast(page, {
            dir           : 'rtl',
            msg           : 'RTL top-start toast',
            position      : 'top-start',
            slideDirection: 'start'
        });

        await expect(toast).toHaveClass(/neo-toast-top-start/);
        await expect(toast).toHaveClass(/neo-toast-slide-start-in/);

        const state = await readToastState(toast);

        expect(state.animationName).toBe('neo-toast-slide-end-in');
        expect(Math.abs(state.right - (VIEWPORT.width - 16))).toBeLessThanOrEqual(2);
        expect(state.left).toBeGreaterThan(VIEWPORT.width / 2);
        expect(Math.abs(state.top - 16)).toBeLessThanOrEqual(2)
    });

    test('bottom-end under dir="rtl" spawns at physical bottom-left', async ({page}) => {
        const toast = await showToast(page, {
            dir     : 'rtl',
            msg     : 'RTL bottom-end toast',
            position: 'bottom-end'
        });

        await expect(toast).toHaveClass(/neo-toast-bottom-end/);

        const state = await readToastState(toast);

        expect(Math.abs(state.left - 16)).toBeLessThanOrEqual(2);
        expect(state.right).toBeLessThan(VIEWPORT.width / 2);
        expect(Math.abs(state.bottom - (VIEWPORT.height - 16))).toBeLessThanOrEqual(2)
    });

    test('rejects legacy physical position ("tr") and slideDirection ("right") on live Toast config updates', async ({page}) => {
        const toast   = await showToast(page, {dir: 'ltr', msg: 'Legacy rejection guard'}),
              toastId = await toast.getAttribute('id');

        await page.evaluate(id => Neo.worker.App.setConfigs({
            id,
            position      : 'tr',
            slideDirection: 'right'
        }), toastId);

        const configs = await page.evaluate(id => Neo.worker.App.getConfigs({
            id,
            keys: ['position', 'slideDirection']
        }), toastId);

        expect(configs).toEqual(['top-end', 'end']);
        await expect(toast).toHaveClass(/neo-toast-top-end/);
        await expect(toast).toHaveClass(/neo-toast-slide-end-in/)
    })
});
