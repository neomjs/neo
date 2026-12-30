import {test, expect}                                                                       from '@playwright/test';
import {assertLandingAppearance, landingAppearance, landingReady, paintReady, trackNetwork} from '../../../../../buildScripts/docs/captureExamples.mjs';

test.use({launchOptions: {args: ['--enable-blink-features=WebMCP']}});

/**
 * @summary A page whose `<body>` carries its theme from the start, as Neo's stylesheet startup sets it, and whose view
 * mounts after `mountMs`, beside the main thread's hidden measuring node.
 * @param {Number} mountMs
 * @param {String} [startup=''] Script the page runs first
 * @returns {String}
 */
function lateMount(mountMs, startup='') {
    return `<!doctype html><html><head><style>body{margin:0}</style></head><body><script>
        ${startup}
        globalThis.Neo = {config: {themes: ['neo-theme-neo-dark', 'neo-theme-neo-light']}};
        document.body.classList.add('neo-theme-neo-dark');
        const probe = document.createElement('div');
        probe.style.cssText = 'height:1px;overflow:hidden;position:absolute;visibility:hidden;width:1px';
        document.body.appendChild(probe);
        setTimeout(() => {
            const view = document.createElement('div');
            view.className = 'neo-viewport';
            view.style.cssText = 'position:absolute;inset:0';
            document.body.appendChild(view)
        }, ${mountMs});
    </script></body></html>`
}

test('a landing capture waits for the view a themed page mounts late, then for the frame to hold still', async ({page}) => {
    await page.setViewportSize({width: 960, height: 540});
    const network = await trackNetwork(page);
    await page.setContent(lateMount(2000));
    await landingReady(page, network);
    expect(await page.locator('.neo-viewport').count()).toBe(1);
    const actual = await page.evaluate(landingAppearance);
    expect(actual).toEqual({openedTheme: 'neo-theme-neo-dark'});
    expect(() => assertLandingAppearance(actual, {id: 'pinned', accepts: ['neo-theme-dark']})).toThrow(/opened on neo-theme-neo-dark/)
});

test('an ordinary request left open keeps a mounted, still page from counting as a landing frame', async ({page}) => {
    test.setTimeout(40000);
    await page.setViewportSize({width: 960, height: 540});
    // Never answered: the request stays open, as a slow data load would
    await page.route('http://capture.test/held.json', () => {});
    const network = await trackNetwork(page);
    await page.setContent(lateMount(0, `fetch('http://capture.test/held.json').catch(() => {});`));
    await expect(landingReady(page, network)).rejects.toThrow('landing: the network never went quiet; open: http://capture.test/held.json')
});

test('capture readiness waits for a visible pixel of media after both the scroller and capture have clipped it', async ({page}) => {
    const clip = {x: 40, y: 0, width: 100, height: 50};
    await page.setContent(`<style>body{margin:0} section{width:100px;height:40px;position:relative;overflow:hidden}
        img{position:absolute;width:20px;height:10px;left:100px;top:10px}</style>
        <section><img loading="lazy" src="data:image/png,invalid" alt=""></section>`);
    const image = page.locator('img');
    await image.evaluate(el => el.decode().catch(() => {}));
    expect(await image.evaluate(el => el.naturalWidth)).toBe(0);

    // At x=100 the image touches the scroller's edge and its box overlaps the capture.
    await paintReady(page, clip, 1000);
    await image.evaluate(el => el.style.left = '99px');
    await expect(paintReady(page, clip, 600)).rejects.toThrow('inside the capture region');

    // One pixel inside the capture must also wait when the whole image is inside its scroller.
    await image.evaluate(el => el.style.left = '20px');
    await paintReady(page, clip, 1000);
    await image.evaluate(el => el.style.left = '21px');
    await expect(paintReady(page, clip, 600)).rejects.toThrow('inside the capture region');
    await image.evaluate(async el => {
        el.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>';
        await el.decode()
    });
    await paintReady(page, clip, 1000)
});

test('a clipped video cannot hold the capture, but a visible video with a source must paint', async ({page}) => {
    const clip = {x: 0, y: 0, width: 200, height: 100};
    await page.setContent(`<div style="width:80px;overflow:hidden">
        <video style="display:block;width:40px;height:20px;margin-left:81px"><source src="data:video/mp4,invalid"></video>
        </div>`);
    await paintReady(page, clip, 1000);
    await page.locator('video').evaluate(el => el.style.marginLeft = '79px');
    await expect(paintReady(page, clip, 600)).rejects.toThrow('inside the capture region')
});

test('the actual Sales Pipeline choice settles before any app request or consent', async ({page}) => {
    const network = await trackNetwork(page), requests = [];

    page.on('request', request => requests.push(new URL(request.url()).pathname.split('/').pop()));
    await page.setViewportSize({width: 960, height: 540});
    await page.goto('/examples/board/salesPipeline/browserReads/index.html?theme=neo-theme-neo-light');
    await landingReady(page, network);
    expect(await page.evaluate(landingAppearance)).toEqual({openedScheme: 'light'});
    await expect(page.getByRole('button', {name: 'Allow browser reads'})).toBeInViewport({ratio: 1});
    await expect(page.getByRole('link', {name: 'Open without sharing'})).toBeInViewport({ratio: 1});
    expect(await page.evaluate(async () => (await document.modelContext.getTools()).length)).toBe(0);
    expect(page.workers()).toHaveLength(0);
    expect(requests.sort()).toEqual(['choice.css', 'choice.js', 'index.html'])
});

test('only a declared choice with a visible heading, action and matching scheme can supply a static frame', async ({page}) => {
    const dark = {id: 'example', accepts: ['neo-theme-neo-dark', 'neo-theme-dark']};

    await page.setContent('<main style="color-scheme:light"><h1>Choose</h1><a href="/">Continue</a></main>');
    expect(await page.evaluate(landingAppearance)).toBeNull();
    await page.locator('main').evaluate(el => el.toggleAttribute('data-neo-landing-ready', true));
    const light = await page.evaluate(landingAppearance);
    expect(light).toEqual({openedScheme: 'light'});
    expect(() => assertLandingAppearance(light, dark)).toThrow(/scheme light/);
    expect(() => assertLandingAppearance(light, {id: 'pinned', accepts: ['neo-theme-neo-light']})).toThrow(/scheme light/);

    await page.locator('main').evaluate(el => el.style.colorScheme = 'dark');
    const actual = await page.evaluate(landingAppearance);
    expect(actual).toEqual({openedScheme: 'dark'});
    assertLandingAppearance(actual, dark);

    for (const html of [
        '', '<h1>Loading</h1>', '<h1 hidden>Choose</h1><a href="/">Continue</a>',
        '<h1>Choose</h1><button disabled>Open</button>',
        '<h1>Choose</h1><a href="/"> </a>',
        '<h1>Choose</h1><a href="">Open</a>',
        '<h1>Choose</h1><a href="/" aria-disabled="true">Open</a>',
        '<h1>Choose</h1><div inert><button>Open</button></div>',
        '<h1>Choose</h1><button style="opacity:0">Open</button>',
        '<h1>Choose</h1><a href="/" style="position:absolute;top:200vh">Open</a>'
    ]) {
        await page.locator('main').evaluate((el, html) => el.innerHTML = html, html);
        expect(await page.evaluate(landingAppearance), html).toBeNull()
    }

    await page.locator('main').evaluate(el => {
        el.innerHTML = '<h1>Choose</h1><button>Continue</button>';
        globalThis.Neo = {config: {themes: ['neo-theme-neo-dark']}}
    });
    expect(await page.evaluate(landingAppearance)).toBeNull()
});
