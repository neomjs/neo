import {expect, test} from '../../fixtures.mjs';

/**
 * A theme load the user supersedes before it finishes must leave nothing behind on the theme specimen. Boot loads
 * only the theme a window paints first, so a second theme's sheets
 * arrive while the scene is live. Every Neo pair keeps both schemes in one folder, so the specimen's own `?light=` and
 * `?dark=` pair takes its Dark from another folder: Grace's sheets are the ones held back.
 */

const SPECIMEN = '/examples/theme/specimen/index.html',
      LIGHT    = 'neo-theme-neo-light',
      DARK     = 'neo-theme-grace-dark';

for (const reducedMotion of ['no-preference', 'reduce']) {
    test(`a Dark load superseded by the painted Light leaves the screen, the choice, a typed Note and an open Toast on Light (${reducedMotion})`, async ({page}) => {
        const held     = [],
              finished = [];

        let release;

        const gate = new Promise(resolve => {release = resolve});

        await page.emulateMedia({reducedMotion});

        await page.route('**/css/theme-grace/**', async route => {
            held.push(new URL(route.request().url()).pathname);
            await gate;
            await route.continue()
        });

        page.on('requestfinished', request => {
            request.url().includes('/css/theme-grace/') && finished.push(request.url())
        });

        await page.goto(`${SPECIMEN}?theme=${LIGHT}&light=${LIGHT}&dark=${DARK}`);

        const body     = page.locator('body'),
              viewport = page.locator('.neo-viewport').first(),
              note     = page.locator('#specimen-note input'),
              themes   = page.locator('.neo-specimen-themes'),
              lightBtn = themes.getByRole('button', {name: 'Neo Light', exact: true}),
              darkBtn  = themes.getByRole('button', {name: 'Pair Dark', exact: true});

        // Light has painted before anything waits on Dark
        await expect(viewport).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));
        await expect(body).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));
        expect(held, 'boot requested nothing of Dark').toEqual([]);

        await note.fill('Typed while Dark loads');
        await page.getByRole('button', {name: 'Show toast', exact: true}).click();

        const toast = page.locator('.neo-toast').first();

        await expect(toast).toBeVisible();

        await darkBtn.click();
        await expect.poll(() => held.length, 'the Dark request starts').toBeGreaterThan(0);
        await lightBtn.click();

        release();

        // Settled: every held sheet arrived, Main attached it, and the App Worker answered after its reply
        await expect.poll(() => finished.length).toBe(held.length);
        await expect.poll(() => page.evaluate(() =>
            [...document.styleSheets].filter(sheet => sheet.href?.includes('/css/theme-grace/')).length
        )).toBe(held.length);

        const viewportId = await viewport.getAttribute('id'),
              theme      = await page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'theme'}), viewportId);

        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

        expect(theme, 'the viewport config stays on Light').toBe(LIGHT);

        for (const surface of [body, viewport]) {
            await expect(surface).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));
            await expect(surface).not.toHaveClass(new RegExp(`\\b${DARK}\\b`))
        }

        // The toast carries no theme of its own: it paints the body's, so the body's Light is its Light
        await expect(toast).not.toHaveClass(/\bneo-theme-/);
        await expect(toast).toHaveCSS('background-color', await page.evaluate(() => {
            const probe = document.createElement('div');

            probe.style.backgroundColor = 'var(--neo-toast-background-color)';
            document.body.appendChild(probe);

            const colour = getComputedStyle(probe).backgroundColor;

            probe.remove();
            return colour
        }));

        await expect(lightBtn).toHaveAttribute('aria-pressed', 'true');
        await expect(darkBtn).toHaveAttribute('aria-pressed', 'false');
        await expect(note).toHaveValue('Typed while Dark loads')
    })
}
