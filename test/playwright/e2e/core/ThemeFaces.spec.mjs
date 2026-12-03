import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Shipped themes render the faces they name from the files the theme build copied beside the built CSS
 * (`dist/<env>/resources/fonts`), and ask no third-party host for a font. A script subset downloads only once text
 * uses it, so each arm sets one Latin line per declared face.
 */
const
    NEO_FACES = [
        {family: 'Source Sans 3',   role: 'sans', style: 'normal', file: 'source-sans-3/source-sans-3-latin.woff2'},
        {family: 'Source Sans 3',   role: 'sans', style: 'italic', file: 'source-sans-3/source-sans-3-latin-italic.woff2'},
        {family: 'Source Code Pro', role: 'mono', style: 'normal', file: 'source-code-pro/source-code-pro-latin.woff2'},
        {family: 'Source Code Pro', role: 'mono', style: 'italic', file: 'source-code-pro/source-code-pro-latin-italic.woff2'}
    ],
    MARYAM_FACES = [
        {family: 'DM Sans',   role: 'sans', style: 'normal', file: 'dm-sans/dm-sans-latin.woff2'},
        {family: 'DM Sans',   role: 'sans', style: 'italic', file: 'dm-sans/dm-sans-latin-italic.woff2'},
        {family: 'Fira Code', role: 'mono', style: 'normal', file: 'fira-code/fira-code-latin.woff2'}
    ],
    JULIA_FACES = [
        {family: 'Plus Jakarta Sans', role: 'sans', style: 'normal', file: 'plus-jakarta-sans/plus-jakarta-sans-latin.woff2'},
        {family: 'Plus Jakarta Sans', role: 'sans', style: 'italic', file: 'plus-jakarta-sans/plus-jakarta-sans-latin-italic.woff2'},
        {family: 'JetBrains Mono',    role: 'mono', style: 'normal', file: 'jetbrains-mono/jetbrains-mono-latin.woff2'},
        {family: 'JetBrains Mono',    role: 'mono', style: 'italic', file: 'jetbrains-mono/jetbrains-mono-latin-italic.woff2'}
    ],
    GRACE_FACES = [
        {family: 'IBM Plex Sans', role: 'sans', style: 'normal', file: 'ibm-plex-sans/ibm-plex-sans-latin.woff2'},
        {family: 'IBM Plex Sans', role: 'sans', style: 'italic', file: 'ibm-plex-sans/ibm-plex-sans-latin-italic.woff2'},
        {family: 'IBM Plex Mono', role: 'mono', style: 'normal', file: 'ibm-plex-mono/ibm-plex-mono-latin-400.woff2'},
        {family: 'IBM Plex Mono', role: 'mono', style: 'italic', file: 'ibm-plex-mono/ibm-plex-mono-latin-400-italic.woff2'}
    ];

/**
 * @summary Boots the specimen example with `theme`, renders one Latin line per face via CSS role tokens, and asserts
 * every declared face loads with HTTP 200 from `/resources/fonts/` with zero third-party font requests.
 * @param {Object} page
 * @param {String} theme
 * @param {Array<{family: String, role: String, style: String, file: String}>} faces
 */
async function verifyThemeFaces(page, theme, faces) {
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

        await route.fulfill({response, json: {...config, themes: [theme]}})
    });

    await page.goto('/examples/theme/specimen/index.html');
    await page.locator(`body.${theme}`).waitFor();

    // One line per face, set through the role the theme binds, so the arm follows the theme's own names
    await page.evaluate(declaredFaces => {
        for (const {family, role, style} of declaredFaces) {
            const line = document.createElement('div');

            line.style.fontFamily = `var(--neo-font-family-${role})`;
            line.style.fontStyle  = style;
            line.textContent      = `${family} ${style}`;
            document.body.appendChild(line)
        }
    }, faces);

    await expect.poll(() => page.evaluate(() =>
        [...document.fonts].filter(face => face.status === 'loaded').map(face => `${face.family.replace(/["']/g, '')} ${face.style}`)
    ), {timeout: 15000}).toEqual(expect.arrayContaining(faces.map(({family, style}) => `${family} ${style}`)));

    for (const {file} of faces) {
        expect(fonts.find(font => font.url.endsWith(`/resources/fonts/${file}`))?.status).toBe(200)
    }

    expect(fonts.filter(font => /fonts\.(googleapis|gstatic)\.com/.test(font.url))).toEqual([])
}

test('theme Neo renders its faces from the engine\'s own files', async ({page}) => {
    await verifyThemeFaces(page, 'neo-theme-neo-light', NEO_FACES)
});

test('theme Maryam (Floor Sheet) renders its faces from the engine\'s own files', async ({page}) => {
    await verifyThemeFaces(page, 'neo-theme-maryam-light', MARYAM_FACES)
});

test('theme Julia (Campanile) renders its faces from the engine\'s own files', async ({page}) => {
    await verifyThemeFaces(page, 'neo-theme-julia-light', JULIA_FACES)
});

test('theme Grace (Moth Light) renders its faces from the engine\'s own files', async ({page}) => {
    await verifyThemeFaces(page, 'neo-theme-grace-light', GRACE_FACES)
});
