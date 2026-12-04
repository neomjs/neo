import {test, expect} from '@playwright/test';

let componentIds = [];

test.describe('Neo component vendor style keys', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached', timeout: 30000})
    });

    test.afterEach(async ({page}) => {
        await page.evaluate(async ids => {
            for (const id of ids) {
                await Neo.worker.App.destroyNeoInstance(id)
            }
        }, componentIds);
        componentIds = []
    });

    test('mounts and updates camel-cased vendor style keys', async ({page}) => {
        const result = await page.evaluate(async () => Neo.worker.App.createNeoInstance({
            importPath: '../component/Base.mjs',
            ntype     : 'component',
            parentId  : 'component-test-viewport',
            style     : {
                display          : '-webkit-box',
                WebkitLineClamp : 2,
                WebkitBoxOrient : 'vertical'
            }
        }));

        expect(result.success).toBe(true);
        componentIds.push(result.id);

        await expect(page.locator(`#${result.id}`)).toBeAttached();

        const initial = await page.locator(`#${result.id}`).evaluate(el => ({
            lineClamp : el.style.getPropertyValue('-webkit-line-clamp'),
            boxOrient : el.style.getPropertyValue('-webkit-box-orient'),
            attribute : el.getAttribute('style')
        }));

        expect(initial.lineClamp).toBe('2');
        expect(initial.boxOrient).toBe('vertical');
        expect(initial.attribute).toContain('-webkit-line-clamp: 2');

        await page.evaluate(id => {
            Neo.worker.App.setConfigs({
                id,
                style: {
                    display         : '-webkit-box',
                    WebkitLineClamp : 3,
                    WebkitBoxOrient : 'vertical'
                }
            })
        }, result.id);

        await expect.poll(() => page.locator(`#${result.id}`).evaluate(el =>
            el.style.getPropertyValue('-webkit-line-clamp')
        )).toBe('3');

        const attribute = await page.locator(`#${result.id}`).getAttribute('style');
        expect(attribute).toContain('-webkit-line-clamp: 3')
    });

    test('transitions from dashed to camel-cased vendor style key without removal', async ({page}) => {
        const result = await page.evaluate(async () => Neo.worker.App.createNeoInstance({
            importPath: '../component/Base.mjs',
            ntype     : 'component',
            parentId  : 'component-test-viewport',
            style     : {'-webkit-line-clamp': 2}
        }));

        expect(result.success).toBe(true);
        componentIds.push(result.id);

        await expect(page.locator(`#${result.id}`)).toBeAttached();

        await page.evaluate(id => {
            Neo.worker.App.setConfigs({
                id,
                style: {
                    display         : '-webkit-box',
                    WebkitLineClamp : 3,
                    WebkitBoxOrient : 'vertical'
                }
            })
        }, result.id);

        await expect.poll(() => page.locator(`#${result.id}`).evaluate(el =>
            el.style.getPropertyValue('-webkit-line-clamp')
        )).toBe('3');

        const attribute = await page.locator(`#${result.id}`).getAttribute('style');
        expect(attribute).toContain('-webkit-line-clamp: 3')
    });
});
