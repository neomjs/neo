import {expect, test} from '../../fixtures.mjs';

const asArray = value => Array.isArray(value) ? value : [value];

test.beforeEach(async ({page}) => {
    await page.addInitScript(() => {
        const start = document.startViewTransition?.bind(document);
        if (start) {
            document.startViewTransition = callback => {
                const transition = start(callback);
                window.headerGroupsTransition = transition;
                return transition
            }
        }
    })
});

/**
 * @summary The standalone Header Groups demo switches modern skins on its existing grid without changing columns.
 */
test('Header Groups exposes modern light and dark themes without changing its grid', async ({page, neuralLink}, testInfo) => {
    await page.goto('/examples/grid/headerGroups/index.html');
    await expect(page.locator('.neo-grid-header-group-cell')).toHaveCount(5);
    await expect(page.getByRole('button', {name: 'Dark theme', exact: true})).toBeVisible();

    const app     = await neuralLink.connectToApp('Neo.examples.grid.headerGroups'),
          view    = asArray(await app.queryComponent({className: 'Neo.examples.grid.headerGroups.MainContainer'}, ['id']))[0],
          grid    = asArray(await app.queryComponent({className: 'Neo.grid.Container'}, ['id']))[0],
          columns = () => page.locator('.neo-grid-header-toolbar .neo-grid-header-button').evaluateAll(nodes =>
              nodes.map(node => ({id: node.id, text: node.textContent.trim(), width: Math.round(node.getBoundingClientRect().width)}))),
          before = await columns();

    expect(await app.callMethod(view.id, 'getTheme', [])).toBe('neo-theme-neo-light');
    for (const [button, theme, nextButton] of [
        ['Dark theme', 'neo-theme-neo-dark', 'Light theme'],
        ['Light theme', 'neo-theme-neo-light', 'Dark theme']
    ]) {
        await page.getByRole('button', {name: button, exact: true}).click();
        await expect.poll(() => app.callMethod(view.id, 'getTheme', [])).toBe(theme);
        await expect(page.locator('.neo-examples-grid-header-groups')).toHaveClass(new RegExp(theme));
        await expect(page.getByRole('button', {name: nextButton, exact: true})).toBeVisible();
        await page.evaluate(() => window.headerGroupsTransition?.finished);
        expect(asArray(await app.queryComponent({className: 'Neo.grid.Container'}, ['id']))[0].id).toBe(grid.id);
        expect(await columns()).toEqual(before);
        await expect.poll(() => page.locator('.neo-grid-container').first().evaluate(node =>
            Math.round(node.getBoundingClientRect().width))).toBe((await page.viewportSize()).width);
        await page.mouse.move(0, 0);
        await expect(page.locator('.header-groups-toolbar .neo-button-ripple-wrapper')).toHaveCount(0);
        await testInfo.attach(`${theme}.png`, {body: await page.screenshot(), contentType: 'image/png'})
    }

    await page.setViewportSize({width: 640, height: 720});
    await expect.poll(() => page.locator('.header-groups-toolbar').evaluate(node => ({
        width: Math.round(node.getBoundingClientRect().width),
        fits : node.scrollWidth === node.clientWidth
    }))).toEqual({width: 640, fits: true});
    const instruction = await page.locator('.header-groups-instruction').boundingBox(),
          header      = await page.locator('.neo-grid-header-group-row').first().boundingBox();
    expect(instruction.y + instruction.height).toBeLessThanOrEqual(header.y);
    await expect(page.locator('.header-groups-toolbar')).toHaveCount(1);
    await expect.poll(() => page.locator('.neo-grid-container').evaluate(node =>
        Math.round(node.getBoundingClientRect().bottom))).toBe(720);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await testInfo.attach('narrow.png', {body: await page.screenshot(), contentType: 'image/png'})
});

for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
    test(`Header Groups keeps its live leaf and full-group proxies painted in ${theme}`, async ({page, neuralLink}, testInfo) => {
        await page.setViewportSize({width: 1991, height: 1000});
        await page.goto('/examples/grid/headerGroups/index.html');
        await expect(page.locator('.neo-grid-header-group-cell.neo-draggable')).toHaveCount(5);
        const app  = await neuralLink.connectToApp('Neo.examples.grid.headerGroups'),
              view = asArray(await app.queryComponent({className: 'Neo.examples.grid.headerGroups.MainContainer'}, ['id']))[0];

        if (theme === 'neo-theme-neo-dark') {
            await page.getByRole('button', {name: 'Dark theme', exact: true}).click();
            await expect(page.getByRole('button', {name: 'Light theme', exact: true})).toBeVisible()
        }
        await expect.poll(() => app.callMethod(view.id, 'getTheme', [])).toBe(theme);
        await page.evaluate(() => window.headerGroupsTransition?.finished);
        // Boot inherits the body's theme; the switch sets an explicit viewport theme.
        await expect(page.locator(theme === 'neo-theme-neo-light' ? 'body' : '.neo-examples-grid-header-groups'))
            .toHaveClass(new RegExp(theme));

        const toolbar = page.locator('.neo-grid-container .neo-grid-header-toolbar').nth(1),
              proxy   = page.locator('.neo-dragproxy'),
              scroll  = async value => {
                  await page.locator('.neo-grid-horizontal-scrollbar').evaluate((node, x) => {
                      node.scrollLeft = x;
                      node.dispatchEvent(new Event('scroll'))
                  }, value);
                  await expect.poll(() => toolbar.evaluate(node => node.scrollLeft)).toBe(value)
              };

        await scroll(230);
        const leafNames = ['Oct', 'Sep', 'Nov', 'Oct', 'Sep', 'Oct'];
        for (let i = 0; i < leafNames.length; i++) {
            const name  = leafNames[i],
                  leaf  = toolbar.locator('.neo-grid-header-button').filter({hasText: new RegExp(`^${name}$`)}),
                  from  = await leaf.boundingBox(),
                  color = await leaf.evaluate(node => getComputedStyle(node).backgroundColor),
                  y     = from.y + from.height / 2;
            await page.mouse.move(from.x + from.width / 2, y);
            await page.mouse.down();
            await page.mouse.move(from.x + from.width / 2 + 25, y, {steps: 4});
            await page.mouse.move(from.x + from.width / 2 + 260, y + 35, {steps: 20});
            const header = proxy.locator('.neo-grid-header-button');
            await expect(header).toHaveText(name);
            await expect(proxy).toHaveClass(new RegExp(theme));
            await expect(header).toHaveCSS('background-color', color);
            // The slot the leaf vacates shows its toolbar, which must read as header, not as the stock toolbar color
            await expect(toolbar).toHaveClass(/neo-is-dragging/);
            await expect(toolbar).toHaveCSS('background-color', color);
            await expect.poll(() => header.evaluate(node => {
                const rect   = node.getBoundingClientRect(),
                      parent = node.closest('.neo-grid-header-toolbar').getBoundingClientRect();
                return [Math.round(rect.left - parent.left), Math.round(rect.top - parent.top)]
            })).toEqual([0, 0]);
            if (name === 'Nov') {
                await testInfo.attach(`${theme}-leaf.png`, {body: await page.screenshot(), contentType: 'image/png'})
            }
            if (i === leafNames.length - 1) {
                // Hold the tested grid's Main->App scroll(0) notifications until SortZone#processDragEnd's
                // terminal header scroll restoration has executed on Main, proving scroll(0) remained in flight.
                await page.evaluate(() => {
                    const domAccess  = Neo.main.DomAccess,
                          domEvents  = Neo.main.DomEvents,
                          scrollSync = Neo.main.addon.GridHorizontalScrollSync,
                          gridEl     = document.querySelector('.neo-grid-container'),
                          headerEl   = gridEl.querySelectorAll('.neo-grid-header-toolbar')[1],
                          barEl      = gridEl.querySelector('.neo-grid-horizontal-scrollbar'),
                          origSend   = domEvents.sendMessageToApp.bind(domEvents),
                          origScroll = domAccess.scrollTo.bind(domAccess),
                          origSync   = scrollSync.sync?.bind(scrollSync),
                          held       = [];
                    let restoring = false;

                    window.__dragEndRestoreWitness = {heldAtRestore: 0, settled: false};

                    const finishRestore = () => {
                        if (restoring) return;
                        restoring = true;
                        domEvents.sendMessageToApp = origSend;
                        domAccess.scrollTo         = origScroll;
                        if (origSync) scrollSync.sync = origSync;

                        window.__dragEndRestoreWitness.heldAtRestore = held.length;

                        requestAnimationFrame(() => {
                            requestAnimationFrame(() => {
                                while (held.length) origSend(held.shift());
                                window.__dragEndRestoreWitness.settled = true
                            })
                        })
                    };

                    domAccess.scrollTo = data => {
                        const result = origScroll(data);
                        if (data?.id === headerEl.id) finishRestore();
                        return result
                    };

                    if (origSync) {
                        scrollSync.sync = data => {
                            const matchesBar = scrollSync.registrations.get(data?.id)?.scrollerId === barEl.id,
                                  result     = origSync(data);
                            if (matchesBar) finishRestore();
                            return result
                        }
                    }

                    const observer = new MutationObserver(() => {
                        if (!document.querySelector('.neo-dragproxy')) {
                            observer.disconnect();
                            barEl.scrollLeft = 0;
                            barEl.dispatchEvent(new Event('scroll'))
                        }
                    });

                    domEvents.sendMessageToApp = data => {
                        const inTestedGrid = data?.target?.id === barEl.id ||
                            data?.target?.id === headerEl.id ||
                            data?.path?.some(entry => entry.id === gridEl.id);

                        if (!restoring && data?.type === 'scroll' && inTestedGrid && data.scrollLeft === 0) {
                            held.push(data);
                            return
                        }
                        return origSend(data)
                    };

                    observer.observe(document.body, {childList: true, subtree: true})
                })
            }
            await page.keyboard.press('Escape');
            await page.mouse.up();
            await expect(proxy).toHaveCount(0)
        }

        const restoreWitness = await page.waitForFunction(() => window.__dragEndRestoreWitness?.settled ? window.__dragEndRestoreWitness : null)
            .then(handle => handle.jsonValue());
        expect(restoreWitness.heldAtRestore).toBeGreaterThan(0);
        expect(await page.evaluate(() => ({
            header   : document.querySelectorAll('.neo-grid-container .neo-grid-header-toolbar')[1].scrollLeft,
            scrollbar: document.querySelector('.neo-grid-horizontal-scrollbar').scrollLeft
        }))).toEqual({header: 0, scrollbar: 0});
        await scroll(0);
        const group  = page.locator('.neo-grid-container .neo-grid-header-group-cell').filter({hasText: /^Q2$/}),
              from   = await group.boundingBox(),
              target = await page.locator('.neo-grid-container .neo-grid-header-group-cell').filter({hasText: /^Q1$/}).boundingBox(),
              color  = await group.evaluate(node => getComputedStyle(node).backgroundColor),
              ink    = await group.evaluate(node => getComputedStyle(node).color),
              leaf   = await toolbar.locator('.neo-grid-header-button').first().evaluate(node => getComputedStyle(node).backgroundColor),
              y      = from.y + from.height / 2;
        await page.mouse.move(from.x + from.width / 2, y);
        await page.mouse.down();
        await page.mouse.move(from.x + from.width / 2 - 25, y, {steps: 4});
        await page.mouse.move(target.x + 20, y, {steps: 20});
        await expect(proxy).toHaveClass(new RegExp(theme));
        await expect(proxy.locator('.neo-grid-header-group-cell')).toHaveText('Q2');
        await expect(proxy.locator('.neo-grid-header-group-cell')).toHaveCSS('background-color', color);
        await expect(proxy.locator('.neo-grid-header-group-cell')).toHaveCSS('color', ink);
        await expect(proxy.locator('.neo-grid-header-button')).toHaveText(['Apr', 'May', 'Jun']);
        await expect(proxy.locator('.neo-grid-row').first()).toBeVisible();
        // The group's vacated leaf slots show the same toolbar
        await expect(toolbar).toHaveClass(/neo-is-dragging/);
        await expect(toolbar).toHaveCSS('background-color', leaf);
        await testInfo.attach(`${theme}-group.png`, {body: await page.screenshot(), contentType: 'image/png'});
        await page.mouse.up();
        await expect(proxy).toHaveCount(0);
        await expect(toolbar.locator('.neo-grid-header-button')).toHaveText(
            ['Apr', 'May', 'Jun', 'Jan', 'Feb', 'Mar', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Id']
        )
    })
}

test('the theme reveal grows from the click with the old skin outside the circle', async ({page}, testInfo) => {
    await page.goto('/examples/grid/headerGroups/index.html');
    await expect(page.getByRole('button', {name: 'Dark theme', exact: true})).toBeVisible();
    expect(await page.evaluate(() => typeof document.startViewTransition)).toBe('function');
    await page.evaluate(() => {
        // A theme colour can compute as oklch(): a canvas resolves it to the sRGB channels a screenshot holds
        const rgb = node => {
            const context = document.createElement('canvas').getContext('2d');
            context.fillStyle = getComputedStyle(node).backgroundColor;
            context.fillRect(0, 0, 1, 1);
            return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
        };
        const animate = document.documentElement.animate.bind(document.documentElement),
              start   = document.startViewTransition.bind(document),
              color   = () => rgb(document.querySelector('.neo-examples-grid-header-groups'));
        window.headerGroupsRgb    = rgb;
        window.headerGroupsReveal = {calls: [], effects: []};
        document.startViewTransition = callback => start(() => {
            window.headerGroupsReveal.beforeCapture = color();
            return callback()
        });
        document.addEventListener('click', event => {
            window.headerGroupsReveal.pointer = {x: event.clientX, y: event.clientY}
        }, {capture: true});
        document.documentElement.animate = (keyframes, options) => {
            const effect = animate(keyframes, options);
            if (options.pseudoElement?.startsWith('::view-transition-')) {
                window.headerGroupsReveal.calls.push({keyframes, options});
                window.headerGroupsReveal.effects.push(effect);
                effect.pause();
                effect.currentTime = 250
            }
            return effect
        }
    });

    const root       = page.locator('.neo-examples-grid-header-groups'),
          background = () => root.evaluate(node => window.headerGroupsRgb(node));

    for (const [label, nextLabel] of [['Dark theme', 'Light theme'], ['Light theme', 'Dark theme']]) {
        const button = page.getByRole('button', {name: label, exact: true}),
              box    = await button.boundingBox(),
              old    = await background();
        await button.click({position: {x: 16, y: box.height / 2}});
        await expect(page.getByRole('button', {name: nextLabel, exact: true})).toBeVisible();
        await page.waitForFunction(() => window.headerGroupsReveal.calls.length === 2);
        const {call, pointer} = await page.evaluate(() => ({
            call   : window.headerGroupsReveal.calls.find(item => item.options.pseudoElement === '::view-transition-new(root)'),
            pointer: window.headerGroupsReveal.pointer
        }));
        const origin = call.keyframes[0].clipPath.match(/at ([\d.]+)% ([\d.]+)%/),
              size   = page.viewportSize();
        expect(Number(origin[1]) * size.width / 100).toBeCloseTo(pointer.x, 1);
        expect(Number(origin[2]) * size.height / 100).toBeCloseTo(pointer.y, 1);

        const current = await background(),
              shot    = await page.screenshot({scale: 'css'}),
              pixels  = await page.evaluate(async ({image, points}) => {
                  const img = new Image();
                  img.src = `data:image/png;base64,${image}`;
                  await img.decode();
                  const canvas = document.createElement('canvas');
                  canvas.width = img.width;
                  canvas.height = img.height;
                  const context = canvas.getContext('2d');
                  context.drawImage(img, 0, 0);
                  return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3))
              }, {image: shot.toString('base64'), points: [[8, 8], [size.width - 8, 8]]});
        const captured = await page.evaluate(() => window.headerGroupsReveal.beforeCapture);
        await testInfo.attach(`${label}-reveal.png`, {body: shot, contentType: 'image/png'});
        expect(captured, 'the old theme remains when native capture enters its update callback').toEqual(old);
        expect(current).not.toEqual(old);
        expect(pixels, 'old skin outside the circle; new skin inside it').toEqual([old, current]);
        await page.evaluate(async () => {
            window.headerGroupsReveal.effects.forEach(effect => effect.finish());
            await window.headerGroupsTransition.finished;
            window.headerGroupsReveal = {calls: [], effects: []}
        })
    }
});
