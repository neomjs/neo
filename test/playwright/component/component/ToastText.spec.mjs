import {expect, test} from '@playwright/test';

/**
 * @summary Creates a sticky toast through the Toast Builder example, with the toast's own defaults for every field
 * left empty.
 * @param {import('@playwright/test').Page} page
 * @param {Object} options
 * @param {String} options.msg
 * @param {String} [options.title]
 * @returns {Promise<import('@playwright/test').Locator>} The toast
 */
async function createToast(page, {msg, title = ''}) {
    await page.locator('input[name="msg"]').fill(msg);
    await page.locator('input[name="title"]').fill(title);
    await page.locator('input[name="removeDelay"]').fill('0');
    await page.getByRole('button', {name: /create toast/i}).click();

    const toast = page.locator('.neo-toast', {hasText: msg});

    await expect(toast).toBeVisible();
    return toast
}

/**
 * @summary A toast's message and the toast itself: computed font sizes in px.
 * @param {import('@playwright/test').Locator} toast
 * @returns {Promise<{msg: Number, toast: Number}>}
 */
function toastSizes(toast) {
    return toast.evaluate(node => ({
        msg  : parseFloat(getComputedStyle(node.querySelector('.neo-toast-msg')).fontSize),
        toast: parseFloat(getComputedStyle(node).fontSize)
    }))
}

test.describe('Neo.component.Toast text sizes', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/examples/component/toast/index.html');
        await expect(page.locator('input[name="msg"]')).toBeVisible()
    });

    test('a toast without a title shows its message at the toast\'s size', async ({page}) => {
        const sizes = await toastSizes(await createToast(page, {msg: 'Saved to drawer B-04'}));

        expect(sizes.msg).toBe(sizes.toast)
    });

    test('under a title the message is the smaller second line', async ({page}) => {
        const sizes = await toastSizes(await createToast(page, {msg: 'Saved to drawer B-04', title: 'Deposited'}));

        expect(sizes.msg).toBeCloseTo(sizes.toast * 0.8, 1)
    });

    test('a message that wraps balances its lines, in a default box cut for the toast\'s size', async ({page}) => {
        const toast = await createToast(page, {msg: 'Could not open the popup. If your browser blocked it, allow pop-ups for this site and try the drag again.'});

        await expect(toast).toHaveCSS('max-width', '320px');
        await expect(toast.locator('.neo-toast-msg')).toHaveCSS('text-wrap-style', 'balance')
    })
});
