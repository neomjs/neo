import {expect, test} from '@playwright/test';

/**
 * @summary Creates a sticky toast through the Toast Builder example and returns its message's and the toast's
 * computed font sizes in px.
 * @param {import('@playwright/test').Page} page
 * @param {Object} options
 * @param {String} options.msg
 * @param {String} [options.title]
 * @returns {Promise<{msg: Number, toast: Number}>}
 */
async function toastSizes(page, {msg, title = ''}) {
    await page.locator('input[name="msg"]').fill(msg);
    await page.locator('input[name="title"]').fill(title);
    await page.locator('input[name="removeDelay"]').fill('0');
    await page.getByRole('button', {name: /create toast/i}).click();

    const toast = page.locator('.neo-toast', {hasText: msg});

    await expect(toast).toBeVisible();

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
        const sizes = await toastSizes(page, {msg: 'Saved to drawer B-04'});

        expect(sizes.msg).toBe(sizes.toast)
    });

    test('under a title the message is the smaller second line', async ({page}) => {
        const sizes = await toastSizes(page, {msg: 'Saved to drawer B-04', title: 'Deposited'});

        expect(sizes.msg).toBeCloseTo(sizes.toast * 0.8, 1)
    })
});
