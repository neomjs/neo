import {expect, test} from '../../fixtures.mjs';

const PAGE = '/apps/workstation/index.html';

test.describe('Workstation cold launch', () => {
    for (const theme of ['dark', 'light']) {
        test(`${theme}: static status lasts until the engine renders`, async ({page}) => {
            let release;
            const gate = new Promise(resolve => { release = resolve });

            await page.route('**/src/MicroLoader.mjs', async route => {
                await gate;
                await route.continue()
            });

            try {
                await page.goto(`${PAGE}?theme=neo-theme-blue-slate-${theme}`, {waitUntil: 'commit'});
                const status = page.locator('#workstation-boot-status');

                await expect(status).toBeVisible();
                await expect(status).toHaveAttribute('role', 'status');
                await expect(status).toHaveText('Loading the Neo.mjs Workstation…');
                await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', theme);
                await expect(page.locator('.workstation-viewport')).toHaveCount(0);

                release();
                await expect(page.locator('.workstation-viewport')).toBeVisible({timeout: 30000});
                await expect(status).toBeHidden();
                await expect(page.getByRole('button', {name: 'Start tour'})).toBeVisible({timeout: 30000});
                await expect(page.getByText('Atlas 000001', {exact: true})).toBeVisible({timeout: 30000});
            } finally {
                release()
            }
        })
    }
});
