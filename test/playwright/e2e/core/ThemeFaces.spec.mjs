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
    ADA_FACES = [
        {family: 'Atkinson Hyperlegible Next', role: 'sans', style: 'normal', file: 'atkinson-hyperlegible-next/atkinson-hyperlegible-next-latin.woff2'},
        {family: 'Atkinson Hyperlegible Next', role: 'sans', style: 'italic', file: 'atkinson-hyperlegible-next/atkinson-hyperlegible-next-latin-italic.woff2'},
        {family: 'Atkinson Hyperlegible Mono', role: 'mono', style: 'normal', file: 'atkinson-hyperlegible-mono/atkinson-hyperlegible-mono-latin.woff2'},
        {family: 'Atkinson Hyperlegible Mono', role: 'mono', style: 'italic', file: 'atkinson-hyperlegible-mono/atkinson-hyperlegible-mono-latin-italic.woff2'}
    ],
    GRACE_FACES = [
        {family: 'IBM Plex Sans', role: 'sans', style: 'normal', file: 'ibm-plex-sans/ibm-plex-sans-latin.woff2'},
        {family: 'IBM Plex Sans', role: 'sans', style: 'italic', file: 'ibm-plex-sans/ibm-plex-sans-latin-italic.woff2'},
        {family: 'IBM Plex Mono', role: 'mono', style: 'normal', file: 'ibm-plex-mono/ibm-plex-mono-latin-400.woff2'},
        {family: 'IBM Plex Mono', role: 'mono', style: 'italic', file: 'ibm-plex-mono/ibm-plex-mono-latin-400-italic.woff2'}
    ],
    MNEMOSYNE_FACES = [
        {family: 'Source Serif 4',  role: 'display', style: 'normal', file: 'source-serif-4/source-serif-4-latin.woff2'},
        {family: 'Source Serif 4',  role: 'display', style: 'italic', file: 'source-serif-4/source-serif-4-latin-italic.woff2'},
        {family: 'Source Sans 3',   role: 'sans',    style: 'normal', file: 'source-sans-3/source-sans-3-latin.woff2'},
        {family: 'Source Sans 3',   role: 'sans',    style: 'italic', file: 'source-sans-3/source-sans-3-latin-italic.woff2'},
        {family: 'Source Code Pro', role: 'mono',    style: 'normal', file: 'source-code-pro/source-code-pro-latin.woff2'},
        {family: 'Source Code Pro', role: 'mono',    style: 'italic', file: 'source-code-pro/source-code-pro-latin-italic.woff2'}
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

test('theme Ada (Two Pans) renders its faces from the engine\'s own files', async ({page}) => {
    await verifyThemeFaces(page, 'neo-theme-ada-light', ADA_FACES)
});

test('theme Grace (Moth Light) renders its faces from the engine\'s own files', async ({page}) => {
    await verifyThemeFaces(page, 'neo-theme-grace-light', GRACE_FACES)
});

test('theme Mnemosyne renders its faces from the engine\'s own files', async ({page}) => {
    await verifyThemeFaces(page, 'neo-theme-mnemosyne-light', MNEMOSYNE_FACES)
});

// Chrome's console message for a preload nothing used within a few seconds of the load event
const UNUSED_PRELOAD = /preloaded using link preload but not used/;

/**
 * @summary Resolves once the page is 4 s past its load event, when Chrome has reported any preload nothing used.
 * @param {Object} page
 * @returns {Promise<void>}
 */
async function afterUnusedPreloadWindow(page) {
    await expect.poll(() => page.evaluate(() => {
        const [navigation] = performance.getEntriesByType('navigation');

        return navigation?.loadEventEnd > 0 && performance.now() > navigation.loadEventEnd + 4000
    }), {intervals: [250], timeout: 30000}).toBe(true)
}

/**
 * @summary Boots the specimen in theme Neo dark on a throttled link and traces the width of its heading's text on
 * every animation frame from the start. A face that lands after the first paint swaps the fallback out, which
 * changes the width; a face in place from the first paint never does.
 * @param {Object}  page
 * @param {Boolean} [dropPreloads=false] Drops each preload `<link>` boot appends: the trace before boot preloaded faces
 * @returns {Promise<{preloads: String[], warnings: String[], widths: Number[]}>}
 */
async function traceHeadingWidth(page, dropPreloads=false) {
    const warnings = [],
          cdp      = await page.context().newCDPSession(page);

    page.on('console', message => UNUSED_PRELOAD.test(message.text()) && warnings.push(message.text()));

    // The main thread's sheets and faces travel a slow link; the App worker's modules do not
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {downloadThroughput: 200 * 1024, latency: 300, offline: false, uploadThroughput: 100 * 1024});

    await page.route('**/neo-config.json', async route => {
        const response = await route.fetch();

        await route.fulfill({response, json: {...await response.json(), themes: ['neo-theme-neo-dark']}})
    });

    await page.addInitScript(drop => {
        const widths = globalThis.headingWidths = [],
              append = Node.prototype.appendChild;

        drop && (Node.prototype.appendChild = function(node) {
            return node.rel === 'preload' ? node : append.call(this, node)
        });

        // The text's own extent, not the heading's block box, which spans its container
        const sample = () => {
            const heading = document.querySelector('.neo-specimen h1');

            if (heading?.textContent) {
                const range = document.createRange();

                range.selectNodeContents(heading);
                widths.push(Math.round(range.getBoundingClientRect().width * 100) / 100)
            }

            requestAnimationFrame(sample)
        };

        requestAnimationFrame(sample)
    }, dropPreloads);

    await page.goto('/examples/theme/specimen/index.html');

    // The trace ends once the face has loaded and a frame has painted with it
    await expect.poll(() => page.evaluate(() =>
        [...document.fonts].some(face => face.family.replace(/["']/g, '') === 'Source Sans 3' && face.status === 'loaded')
    ), {timeout: 60000}).toBe(true);

    const painted = await page.evaluate(() => globalThis.headingWidths.length);

    await expect.poll(() => page.evaluate(() => globalThis.headingWidths.length), {timeout: 5000}).toBeGreaterThan(painted + 5);
    await afterUnusedPreloadWindow(page);

    return {
        preloads: await page.evaluate(() => [...document.querySelectorAll('link[rel="preload"]')].map(link => new URL(link.href).pathname)),
        warnings,
        widths  : await page.evaluate(() => globalThis.headingWidths)
    }
}

test.describe('Boot preloads the faces of the theme it paints first (#23318)', () => {
    test('control: without the preload, the heading first paints in a fallback face and reflows when its own lands', async ({page}) => {
        const {preloads, widths} = await traceHeadingWidth(page, true);

        test.info().annotations.push({type: 'frame trace', description: widths.join(', ')});

        expect(preloads).toEqual([]);
        expect(widths[0], `frame trace ${widths.join(', ')}`).not.toBe(widths.at(-1))
    });

    test('a cold boot on a slow link paints the heading in its theme\'s own face from the first frame', async ({page}) => {
        const {preloads, warnings, widths} = await traceHeadingWidth(page);

        test.info().annotations.push({type: 'frame trace', description: widths.join(', ')});

        expect(preloads).toEqual(['/dist/development/resources/fonts/source-sans-3/source-sans-3-latin.woff2']);
        expect(new Set(widths).size, `frame trace ${widths.join(', ')}`).toBe(1);
        expect(warnings).toEqual([])
    });

    test('the Portal boots with its first theme\'s text face preloaded, and uses it', async ({page}) => {
        const warnings = [];

        page.on('console', message => UNUSED_PRELOAD.test(message.text()) && warnings.push(message.text()));

        await page.goto('/apps/portal/index.html');
        await expect.poll(() => page.evaluate(() => document.querySelectorAll('link[rel="preload"][as="font"]').length), {timeout: 30000}).toBeGreaterThan(0);
        await afterUnusedPreloadWindow(page);

        expect(warnings).toEqual([])
    })
});
