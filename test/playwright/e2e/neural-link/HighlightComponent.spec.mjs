import {expect, test} from '../../fixtures.mjs';

const LIGHT = '.neo-agent-light';

/**
 * @summary `highlight_component` in a browser: a light beside the app, in the window of the component it points at.
 *
 * Subject app: `apps/shareddialog`, whose "Open docked Window" button opens a second window on the same App Worker.
 * What reaches the addon, and that the component's style stays the app's, is covered by the unit spec.
 */
test.describe('Neural Link highlight_component', () => {
    test.setTimeout(90000);

    let app, button, id;

    test.beforeEach(async ({neuralLink, page}) => {
        await page.goto('/apps/shareddialog/index.html');
        app    = await neuralLink.connectToApp('SharedDialog');
        button = page.getByRole('button', {name: 'Create Dialog'});
        await expect(button).toBeVisible({timeout: 60000});
        id = await button.getAttribute('id')
    });

    /**
     * @summary How far the light's edges are from the box it should cover, at most, in px.
     * @param {Object} page
     * @param {String} targetId
     * @param {Object} [clip] A selector whose box cuts the target
     * @returns {Promise<Number>}
     */
    const offset = (page, targetId, clip) => page.evaluate(([light, targetId, clip]) => {
        const node = document.querySelector(light);

        if (!node || node.hidden) {
            return Infinity
        }

        const target = document.getElementById(targetId).getBoundingClientRect(),
              cut    = clip ? document.querySelector(clip).getBoundingClientRect() : target,
              box    = node.getBoundingClientRect();

        return Math.max(
            Math.abs(box.left   - Math.max(target.left,   cut.left)),
            Math.abs(box.top    - Math.max(target.top,    cut.top)),
            Math.abs(box.right  - Math.min(target.right,  cut.right)),
            Math.abs(box.bottom - Math.min(target.bottom, cut.bottom))
        )
    }, [LIGHT, targetId, clip]);

    test('an app nobody highlights loads neither the addon nor its sheet', async ({page}) => {
        const loaded = () => page.evaluate(() => ({
            addon: Boolean(Neo.main.addon.AgentLight),
            sheet: [...document.styleSheets].some(({href}) => href?.includes('AgentLight'))
        }));

        expect(await loaded()).toEqual({addon: false, sheet: false});
        await app.highlightComponent(id, {duration: 100});
        await expect.poll(loaded).toEqual({addon: true, sheet: true})
    });

    test('the light covers its target, stays on it while it moves, and leaves nothing behind', async ({page}) => {
        // Away from the window's edges, where a light keeps a gap for its frame
        await button.evaluate(node => Object.assign(node.style, {left: '40px', position: 'relative', top: '40px'}));

        expect(await app.highlightComponent(id, {color: 'rgb(239, 177, 70)', duration: 4000, style: 'box-shadow'})).toEqual({success: true});
        await expect(page.locator(LIGHT)).toHaveCSS('outline-color', 'rgb(239, 177, 70)');
        await expect.poll(() => offset(page, id)).toBeLessThan(1);

        await button.evaluate(node => {node.style.transform = 'translate(120px, 90px) scale(1.5)'});
        await expect.poll(() => offset(page, id)).toBeLessThan(1);

        // A second light on the same target renews the first one
        await app.highlightComponent(id, {duration: 1500});
        await expect(page.locator(LIGHT)).toHaveCount(1);
        await expect(page.locator(LIGHT)).toHaveCSS('outline-color', 'rgb(255, 0, 0)');

        await expect(page.locator(LIGHT)).toHaveCount(0, {timeout: 6000});
        expect((await app.getComponent(id)).style ?? null, 'the component never had a style of its own').toBeNull()
    });

    test('an ancestor that clips the target cuts the light, and a target out of sight gets none', async ({page}) => {
        await button.evaluate(node => {
            const clip = document.createElement('div');

            clip.className = 'clip';
            Object.assign(clip.style, {height: '20px', left: '200px', overflow: 'auto', position: 'fixed', top: '200px', width: '60px'});
            node.after(clip);
            clip.append(node);
            Object.assign(node.style, {flexShrink: 0, height: '60px', width: '160px'})
        });

        await app.highlightComponent(id, {duration: 4000});
        await expect.poll(() => offset(page, id, '.clip')).toBeLessThan(1);

        await page.locator('.clip').evaluate(node => {node.scrollLeft = 130});
        await expect.poll(() => offset(page, id, '.clip')).toBeLessThan(1);

        await page.locator('.clip').evaluate(node => {node.style.left = '-500px'});
        await expect(page.locator(LIGHT)).toBeHidden();
        expect(await app.highlightComponent(id, {duration: 100}), 'the agent learns that nobody saw it').toEqual({success: false})
    });

    test('a click on a lit button reaches the button', async ({page}) => {
        await app.highlightComponent(id, {duration: 4000, style: 'box-shadow'});
        await expect(page.locator(LIGHT)).toBeVisible();

        const {height, width, x, y} = await button.boundingBox();

        await page.mouse.click(x + width / 2, y + height / 2);
        await expect(page.locator('.neo-dialog')).toBeVisible()
    });

    test('a light shows in the window of its component and in no other', async ({page}) => {
        const [popup] = await Promise.all([
            page.waitForEvent('popup'),
            page.getByRole('button', {name: 'Open docked Window'}).click()
        ]);

        const target = popup.locator('.neo-button').first();

        await expect(target).toBeVisible({timeout: 30000});
        await expect.poll(async () => (await app.highlightComponent(await target.getAttribute('id'), {duration: 4000})).success).toBe(true);
        await expect(popup.locator(LIGHT)).toBeVisible();
        await expect(page.locator(LIGHT)).toHaveCount(0);

        await popup.close()
    });

    test('with reduced motion a light arrives without movement', async ({page}) => {
        const arrivals = () => page.locator(LIGHT).evaluate(node => getComputedStyle(node).animationName);

        await app.highlightComponent(id, {duration: 4000});
        expect(await arrivals()).toBe('neo-agent-light-arrive');
        await page.emulateMedia({reducedMotion: 'reduce'});
        expect(await arrivals()).toBe('none')
    })
});
