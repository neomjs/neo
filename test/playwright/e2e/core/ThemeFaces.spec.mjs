import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Theme Neo ships the faces it names. An example outside the Portal renders Source Sans 3 and Source Code Pro,
 * upright and italic, from the files the theme build copied beside the built CSS (`dist/<env>/resources/fonts`), and
 * asks no third-party host for a font. A script subset downloads only once text uses it, so the arm sets one Latin line
 * per face.
 */
const FACES = [
    {family: 'Source Sans 3',   role: 'sans', style: 'normal', file: 'source-sans-3/source-sans-3-latin.woff2'},
    {family: 'Source Sans 3',   role: 'sans', style: 'italic', file: 'source-sans-3/source-sans-3-latin-italic.woff2'},
    {family: 'Source Code Pro', role: 'mono', style: 'normal', file: 'source-code-pro/source-code-pro-latin.woff2'},
    {family: 'Source Code Pro', role: 'mono', style: 'italic', file: 'source-code-pro/source-code-pro-latin-italic.woff2'}
];

test('theme Neo renders its faces from the engine\'s own files', async ({page}) => {
    const fonts = [];

    page.on('response', response => {
        const request = response.request();

        if (request.resourceType() === 'font' || /fonts\.(googleapis|gstatic)\.com/.test(request.url())) {
            fonts.push({status: response.status(), url: request.url()})
        }
    });

    // The example boots its first configured theme
    await page.route('**/neo-config.json', async route => {
        const response = await route.fetch(),
              config   = await response.json();

        await route.fulfill({response, json: {...config, themes: ['neo-theme-neo-light']}})
    });

    await page.goto('/examples/theme/specimen/index.html');
    await page.locator('body.neo-theme-neo-light').waitFor();

    // One line per face, set through the role the theme binds, so the arm follows the theme's own names
    await page.evaluate(faces => {
        for (const {family, role, style} of faces) {
            const line = document.createElement('div');

            line.style.fontFamily = `var(--neo-font-family-${role})`;
            line.style.fontStyle  = style;
            line.textContent      = `${family} ${style}`;
            document.body.appendChild(line)
        }
    }, FACES);

    await expect.poll(() => page.evaluate(() =>
        [...document.fonts].filter(face => face.status === 'loaded').map(face => `${face.family.replace(/["']/g, '')} ${face.style}`)
    ), {timeout: 15000}).toEqual(expect.arrayContaining(FACES.map(({family, style}) => `${family} ${style}`)));

    for (const {file} of FACES) {
        expect(fonts.find(font => font.url.endsWith(`/resources/fonts/${file}`))?.status).toBe(200)
    }

    expect(fonts.filter(font => /fonts\.(googleapis|gstatic)\.com/.test(font.url))).toEqual([])
});
