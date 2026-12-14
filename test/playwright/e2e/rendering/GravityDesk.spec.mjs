import {expect, test} from '../../fixtures.mjs';

const url = '/examples/worker/gravityDesk/index.html?theme=neo-theme-neo-dark';

/**
 * @summary Reject a blank image even if it is a large, uniformly painted canvas.
 * @param {Object} page
 * @returns {Promise<Number>} Sampled brightness range
 */
async function contrast(page) {
    let bytes = await page.locator('.gravity-space').screenshot();

    // Keep the PNG binary so Playwright does not serialize one argument object per byte.
    return page.evaluate(async data => {
        let image = await createImageBitmap(new Blob([data], {type: 'image/png'})),
            probe = new OffscreenCanvas(96, 54),
            ctx   = probe.getContext('2d');

        ctx.drawImage(image, 0, 0, 96, 54);
        image.close();

        let pixels = ctx.getImageData(0, 0, 96, 54).data,
            low    = 255,
            high   = 0;

        for (let i = 0; i < pixels.length; i += 4) {
            low  = Math.min(low, pixels[i + 1]);
            high = Math.max(high, pixels[i + 1])
        }

        return high - low
    }, new Uint8Array(bytes))
}

/**
 * @summary The middle of the orbital canvas, clear of every overlay, as PNG bytes. Two equal reads mean no new frame
 * reached the screen, which a frozen last frame passes and a live one does not.
 * @param {Object} page
 * @returns {Promise<Buffer>}
 */
async function middle(page) {
    let box = await page.locator('canvas[aria-label^="Orbital field"]').boundingBox();

    return page.screenshot({clip: {height: box.height * .6, width: box.width * .4, x: box.x + box.width * .3, y: box.y + box.height * .2}})
}

/**
 * @summary Evaluates expressions in the page's Canvas Worker. It runs as a SharedWorker, which Playwright does not
 * expose, so this attaches to it through the DevTools protocol.
 * @param {Object} page
 * @returns {Promise<{detach: Function, evaluate: Function}>} `evaluate(expression)` resolves to the expression's value
 */
async function canvasWorker(page) {
    let browser = await page.context().browser().newBrowserCDPSession(),
        own     = await page.context().newCDPSession(page),
        context = (await own.send('Target.getTargetInfo')).targetInfo.browserContextId,
        target  = (await browser.send('Target.getTargets')).targetInfos.find(info => info.type === 'shared_worker' &&
            info.browserContextId === context && info.url.includes('/worker/Canvas.mjs')),
        {sessionId} = await browser.send('Target.attachToTarget', {flatten: false, targetId: target.targetId}),
        id          = 0;

    return {
        detach  : () => Promise.all([browser.detach(), own.detach()]),
        evaluate: expression => new Promise((resolve, reject) => {
            let messageId = ++id,
                onMessage = event => {
                    let data = JSON.parse(event.message);

                    if (event.sessionId === sessionId && data.id === messageId) {
                        browser.off('Target.receivedMessageFromTarget', onMessage);
                        data.result?.exceptionDetails || data.error
                            ? reject(new Error(JSON.stringify(data.result?.exceptionDetails || data.error)))
                            : resolve(data.result.result.value)
                    }
                };

            browser.on('Target.receivedMessageFromTarget', onMessage);
            browser.send('Target.sendMessageToTarget', {
                message: JSON.stringify({id: messageId, method: 'Runtime.evaluate', params: {expression, returnByValue: true}}),
                sessionId
            })
        })
    }
}

test.describe('Gravity Desk', () => {
    let errors;

    test.beforeEach(async ({page, neuralLink}) => {
        errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => {
            if (message.type() === 'error') {
                errors.push(message.text())
            }
        });
        await page.goto(url);
        await expect(page.locator('.gravity-readout')).toContainText('WebGL2', {timeout: 20000})
    });

    test.afterEach(() => {
        expect(errors).toEqual([])
    });

    test('renders both presets, launches a body, switches theme and restores the shared snapshot', async ({page, neuralLink}) => {
        let app    = await neuralLink.connectToApp('Neo.examples.worker.gravityDesk'),
            preset = page.locator('.gravity-preset select'),
            read   = async () => (await app.queryComponent({reference: 'space'}, ['scene', 'settings']))[0].properties,
            store  = async () => (await app.listStores()).stores.find(s => s.model.endsWith('.gravityDesk.Model')),
            rows   = async () => (await app.inspectStore((await store()).id, 32)).items,
            names  = async () => (await rows()).map(r => r.name);

        await expect.poll(names).toEqual(['Andromeda', 'Milky Way']);
        await expect.poll(() => contrast(page)).toBeGreaterThan(60);
        await preset.selectOption({label: 'Figure-8 Three-Body'});
        await expect.poll(async () => (await read()).scene.preset).toBe('eight');
        await expect.poll(names).toEqual(['Alpha', 'Beta', 'Gamma']);
        await preset.selectOption({label: 'Galactic Tidal Bridge'});
        await expect.poll(async () => (await read()).scene.preset).toBe('bridge');
        await expect.poll(names).toEqual(['Andromeda', 'Milky Way']);
        await page.getByRole('button', {name: 'Pause', exact: true}).click();

        let rect = await page.locator('.gravity-space').boundingBox(),
            x    = Math.round(rect.x + rect.width * .22),
            y    = Math.round(rect.y + rect.height * .52);

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 64, y - 30, {steps: 8});
        await page.mouse.up();
        await expect.poll(async () => (await rows()).length).toBe(3);

        let launched = (await rows())[2];

        expect(launched.type).toBe('planet');
        expect(launched.speed).toBeGreaterThan(0);
        await expect(page.locator('.gravity-grid-view')).toContainText(launched.name);
        await page.locator('.neo-themeswitcher').click();
        await expect(page.locator('.gravity-desk')).toHaveClass(/neo-theme-neo-light/);
        await page.locator('.neo-themeswitcher').click();
        await expect(page.locator('.gravity-desk')).toHaveClass(/neo-theme-neo-dark/);
        await page.getByRole('button', {name: 'Copy Share Link'}).click();
        await expect(page).toHaveURL(/#gravity=.{20,}/);
        await page.reload();
        await expect(page.locator('.gravity-readout')).toContainText('3 bodies', {timeout: 15000});
        app = await neuralLink.connectToApp('Neo.examples.worker.gravityDesk');
        await expect.poll(async () => (await read()).settings.playing).toBe(false);
        await expect.poll(async () => (await names())[2]).toBe(launched.name);
        expect((await rows())[2].speed).toBeCloseTo(launched.speed, 3)
    });

    test('a lost WebGL context stops the frames until it is restored, then the sky draws again', async ({page}) => {
        let worker   = await canvasWorker(page),
            renderer = 'Neo.examples.worker.gravityDesk.canvas.SpaceRenderer',
            previous;

        try {
            await expect.poll(() => contrast(page)).toBeGreaterThan(60);
            await worker.evaluate(`globalThis.lossProbe = ${renderer}.context.getExtension('WEBGL_lose_context'); lossProbe.loseContext(); true`);
            await expect.poll(() => worker.evaluate(`${renderer}.sky === null && ${renderer}.canRender === false`)).toBe(true);
            await worker.evaluate('lossProbe.restoreContext(); true');
            await expect.poll(() => worker.evaluate(`!!${renderer}.sky && ${renderer}.canRender`)).toBe(true);

            // A lost canvas keeps its last frame on screen, so only motion shows that drawing came back
            previous = await middle(page);
            await expect.poll(async () => {
                let current = await middle(page),
                    moved   = !current.equals(previous);

                previous = current;
                return moved
            }, {message: 'the canvas draws new frames after the restore'}).toBe(true)
        } finally {
            await worker.detach()
        }
    });

    test('sound requires a trusted click and releases the audio context on mute and hide', async ({page}) => {
        let sound = page.getByRole('button', {name: 'Sound', exact: true}),
            synth = page.locator('orbital-synth');

        await expect(sound).toHaveAttribute('aria-pressed', 'false');
        await expect(synth).toHaveAttribute('data-state', 'muted');
        await sound.evaluate(button => button.click());
        expect(await synth.evaluate(el => !!el.audio)).toBe(false);
        await sound.click();
        await expect(sound).toHaveAttribute('aria-pressed', 'true');
        await expect(synth).toHaveAttribute('data-state', 'active');
        await expect.poll(() => synth.evaluate(el => el.audio?.state)).toBe('running');
        await expect.poll(() => synth.evaluate(el => el.gain?.gain.value ?? 0)).toBeGreaterThan(0);

        // Sample the actual audio bus, downstream of the voices, their panners and the master gain.
        let channels = await synth.evaluateHandle(el => {
            let split = el.audio.createChannelSplitter(2);

            el.gain.connect(split);
            return [0, 1].map(index => {
                let analyser = el.audio.createAnalyser();

                split.connect(analyser, index);
                return analyser
            })
        });

        await expect.poll(() => channels.evaluate(nodes => {
            let [left, right] = nodes.map(node => {
                let values = new Float32Array(node.fftSize);

                node.getFloatTimeDomainData(values);
                return values
            });

            return left.some(value => Math.abs(value) > .001) && right.some(value => Math.abs(value) > .001) &&
                left.some((value, i) => Math.abs(value - right[i]) > .001)
        })).toBe(true);

        await page.getByRole('button', {name: 'Pause', exact: true}).click();
        await expect.poll(() => synth.evaluate(el => el.gain.gain.value)).toBeLessThan(.0001);
        await page.getByRole('button', {name: 'Play', exact: true}).click();
        await expect.poll(() => synth.evaluate(el => el.gain.gain.value)).toBeGreaterThan(.01);
        let audio = await synth.evaluateHandle(el => el.audio);

        await sound.click();
        await expect.poll(() => audio.evaluate(ctx => ctx.state)).toBe('closed');
        await expect(sound).toHaveAttribute('aria-pressed', 'false');
        await sound.click();
        await expect(synth).toHaveAttribute('data-state', 'active');
        audio = await synth.evaluateHandle(el => el.audio);
        await page.evaluate(() => {
            Object.defineProperty(document, 'hidden', {configurable: true, value: true});
            document.dispatchEvent(new Event('visibilitychange'));
            delete document.hidden
        });
        await expect.poll(() => audio.evaluate(ctx => ctx.state)).toBe('closed');
        await expect(sound).toHaveAttribute('aria-pressed', 'false')
    });

    test('the slingshot rings at closest approach and black holes bring in a lower voice', async ({page}) => {
        let synth  = page.locator('orbital-synth'),
            preset = page.locator('.gravity-preset select');

        await preset.selectOption({label: 'Slingshot Gravity Assist'});
        await page.getByRole('button', {name: 'Pause', exact: true}).click();
        await page.getByRole('button', {name: 'Reset', exact: true}).click();
        // Both encounters run at 4×. A slow renderer advances at most 100 ms per frame before scaling.
        await page.locator('.gravity-controls input[type=range]').nth(1).press('End');
        await page.getByRole('button', {name: 'Sound', exact: true}).click();
        await expect(synth).toHaveAttribute('data-state', 'active');
        await synth.evaluate(el => {
            let ring = el.ring.bind(el);

            el.passes = [];
            el.ring = (body, kind) => {
                if (kind === 'pass' || kind === 'merger') el.passes.push(kind + '-' + body.type);
                return ring(body, kind)
            }
        });
        await page.getByRole('button', {name: 'Play', exact: true}).click();
        await expect.poll(() => synth.evaluate(el => el.passes)).toEqual(['pass-planet']);
        await preset.selectOption({label: 'Binary Black Hole Merger'});
        await expect.poll(() => synth.evaluate(el => el.voices[0].osc.frequency.value)).toBeLessThan(80);
        await expect.poll(() => synth.evaluate(el => el.voices[0].level.gain.value)).toBeGreaterThan(.01);
        await expect.poll(() => synth.evaluate(el => el.passes), {timeout: 15000}).toContain('merger-blackHole');
        await expect.poll(() => synth.evaluate(el => el.voices[0].level.gain.value)).toBeLessThan(.005)
    });

    test('an unavailable audio device is silent and the simulator remains usable', async ({page}) => {
        await page.evaluate(() => {
            window.AudioContext = window.webkitAudioContext = undefined
        });
        await page.getByRole('button', {name: 'Sound', exact: true}).click();
        await expect(page.locator('orbital-synth')).toHaveAttribute('data-state', 'unavailable');
        await expect(page.locator('.gravity-sound')).toHaveAttribute('aria-pressed', 'false');
        await page.getByRole('button', {name: 'Pause', exact: true}).click();
        await expect(page.getByRole('button', {name: 'Play', exact: true})).toBeEnabled()
    });

    test('on a small screen the audio and freeze controls fit beside the clock and counter', async ({page}) => {
        await page.setViewportSize({width: 320, height: 680});
        let strip = page.locator('.gravity-instruments');

        await expect(strip).toBeVisible();
        await expect.poll(() => strip.evaluate(el => [...el.querySelectorAll('button, canvas, gravity-clock')].every(child => {
            let rect = child.getBoundingClientRect();

            return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && child.scrollWidth <= child.clientWidth + 1
        }))).toBe(true)
    });

    test('the main clock stalls for three seconds while the Canvas Worker paints and integrates', async ({page, neuralLink}) => {
        let app    = await neuralLink.connectToApp('Neo.examples.worker.gravityDesk'),
            clock  = page.locator('gravity-clock'),
            freeze = page.getByRole('button', {name: 'Freeze Main Thread (3s)', exact: true});

        await expect(clock).toHaveText(/\d\d:\d\d:\d\d\.\d/);
        await page.getByRole('button', {name: 'Pause', exact: true}).click();
        await expect(freeze).toBeDisabled();
        await page.getByRole('button', {name: 'Play', exact: true}).click();
        await expect(freeze).toBeEnabled();
        await page.evaluate(() => {
            let last = performance.now();

            window.gravityGap = 0;
            function tick(now) {
                window.gravityGap = Math.max(window.gravityGap, now - last);
                last = now;
                requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
        });
        await freeze.click();
        await expect(page.locator('.gravity-proof')).toContainText('frames', {timeout: 15000});
        let result = (await app.queryComponent({className: 'Neo.examples.worker.gravityDesk.Viewport'}, ['freezeResult']))[0].properties.freezeResult;

        expect(await page.evaluate(() => window.gravityGap)).toBeGreaterThan(2400);
        expect(result.blockedMs).toBeGreaterThanOrEqual(2900);
        expect(result.overlapMs).toBeGreaterThan(2400);
        expect(result.frames).toBeGreaterThan(0);
        expect(result.steps).toBeGreaterThan(0);
        expect(result.maxStepGapMs, 'no half of the verified stall can elapse without a draw advancing physics').toBeLessThan(result.overlapMs / 2);
        await expect(freeze).toBeEnabled()
    })
});
