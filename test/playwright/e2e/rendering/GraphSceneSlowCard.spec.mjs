import {test, expect} from '@playwright/test';

/**
 * @summary A graph scene on a graphics card that can't keep up with the display.
 *
 * Every run draws with software rendering, so a fast machine measures the same as our CI. The scene is made heavy enough that one
 * frame takes longer than the time between two animation slots, and then it keeps turning.
 */
test.use({
    deviceScaleFactor: 2,
    launchOptions    : {args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']},
    viewport         : {height: 700, width: 1000}
});

test.describe('Neo.canvas.GraphScene — a slow graphics card', () => {
    test('never has more than two frames on their way, and a moving scene stays with the hand', async ({page}) => {
        await page.goto('/examples/component/graphScene/index.html');
        await expect(page.locator('canvas')).toBeVisible({timeout: 30000});

        const worker = page.workers().find(item => item.url().includes('worker/Canvas'));

        await expect.poll(() => worker.evaluate(() =>
            Neo.examples?.component?.graphScene?.RendererRegistry?.instances.values().next().value?.frames > 0
        ), {message: 'the demo scene has drawn', timeout: 20000}).toBe(true);

        const {drawn, lag, most} = await worker.evaluate(async () => {
            const
                renderer = Neo.examples.component.graphScene.RendererRegistry.instances.values().next().value,
                {gl}     = renderer,
                clear    = gl.clear.bind(gl),
                count    = 20000,
                fence    = () => {const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); return sync},
                open     = list => list.filter(sync => gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED),
                slot     = () => new Promise(resolve => requestAnimationFrame(resolve)),
                // Spread over the picture by the golden angle, the same in every run
                points   = Array.from({length: count}, (_, i) => [Math.sqrt(i / count) * Math.cos(i * 2.39996), Math.sqrt(i / count) * Math.sin(i * 2.39996), (i % 97) / 97 - .5]);

            let drawn = 0, most = 0, waiting = [], end, until;

            renderer.setScene({positions: points.flat(), sizes: Array(count).fill(24)});
            await renderer.whenDrawn();

            // A frame begins with one clear, and its fence goes behind everything that follows in the same task
            gl.clear = mask => {
                waiting = open(waiting);
                most    = Math.max(most, waiting.length + 1);
                drawn++;
                queueMicrotask(() => waiting.push(fence()));
                clear(mask)
            };

            until = performance.now() + 1500;

            while (performance.now() < until) {
                renderer.camera.yaw += .01;
                renderer.requestFrame();
                await slot()
            }

            end = performance.now();

            while ((waiting = open(waiting)).length || renderer.animationId) {
                await slot()
            }

            delete gl.clear;

            return {drawn, lag: performance.now() - end, most}
        });

        expect(drawn, 'it moves').toBeGreaterThan(2);
        // Two, and one that only this test still counts: its own fence lies a moment behind the scene's
        expect(most, 'frames on their way at once').toBeLessThanOrEqual(3);
        // Three frames at most: the two on their way, and the last one owed
        expect(lag, `after ${drawn} frames the picture stands`).toBeLessThan(3.5 * 1500 / drawn + 250);
        // A display has 90 slots in this time. A slow machine has fewer, and may fill each of them
        expect(drawn, 'the scene was heavy enough to say something').toBeLessThan(80)
    })
});
