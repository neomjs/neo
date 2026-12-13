import {expect, test} from '../../fixtures.mjs';

// Two tiny silent webm clips. The route handler serves them locally.
// The test stays hermetic and needs no network or proprietary codec.
const firstClip =
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAR5EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZU' +
    'rmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggRj7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1M' +
    'YXZmNjIuMTIuMTAyV0GNTGF2ZjYyLjEyLjEwMkSJiECncAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYhZd6mVCly+1JyBACK1nIN1' +
    'bmSIgQCGhVZfVlA5g4EBI+ODhAX14QDgkLCBYLqBNpqBAlWwhFW5gQESVMNnQIBzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYy' +
    'LjEyLjEwMnNz2mPAi2PFiFl3qZUKXL7UZ8ilRaOHRU5DT0RFUkSHmExhdmM2Mi4yOC4xMDIgbGlidnB4LXZwOWfIoUWjiERVUkFU' +
    'SU9ORIeTMDA6MDA6MDMuMDAwMDAwMDAwAB9DtnVCsueBAKOvgQAAgIJJg0IABfADVgA4JBwYQgAAMGAAAGc///5plf////6Za///' +
    '//9imB1GKYCjlIEAZACGAECSnABJQAADIAAAWPYAo5SBAMgAhgBAkpwASsAAAyAAAFj2AKOUgQEsAIYAQJKcAEnAAAMgAABY9gCj' +
    'lIEBkACGAECSnABIoAADIAAAWPYAo5SBAfQAhgBAkpwAR4AAAyAAAFj2AKOUgQJYAIYAQJKcAEbgAAMgAABY9gCjlIECvACGAECS' +
    'nABGQAADIAAAWPYAo5SBAyAAhgBAkpwARcAAAyAAAFj2AKOUgQOEAIYAQJKcAEVAAAMgAABY9gCjlIED6ACGAMCSnABBwAADIAAA' +
    'WPYAo5SBBEwAhgBAkpwAROAAAyAAAFj2AKOUgQSwAIYAQJKcAERgAAMgAABY9gCjlIEFFACGAECSnABEAAADIAAAWPYAo5SBBXgA' +
    'hgBAkpwAQ6AAAyAAAFj2AKOUgQXcAIYAQJKcAENAAAMgAABY9gCjlIEGQACGAECSnABDAAADIAAAWPYAo5SBBqQAhgBAkpwAQsAA' +
    'AyAAAFj2AKOUgQcIAIYAQJKcAEKAAAMgAABY9gCjlIEHbACGAECSnABCQAADIAAAWPYAo5SBB9AAhgDAkpwAQCAAAyAAAFj2AKOU' +
    'gQg0AIYAQJKcAEIAAAMgAABY9gCjlIEImACGAECSnABB4AADIAAAWPYAo5SBCPwAhgBAkpwAQcAAAyAAAFj2AKOUgQlgAIYAQJKc' +
    'AEGAAAMgAABY9gCjlIEJxACGAECSnABBYAADIAAAWPYAo5SBCigAhgBAkpwAQSAAAyAAAFj2AKOUgQqMAIYAQJKcAEEAAAMgAABY' +
    '9gCjlIEK8ACGAECSnABA4AADIAAAWPYAo5SBC1QAhgBAkpwAQOAAAyAAAFj2ABxTu2uRu4+zgQC3iveBAfGCAavwgQM=' ;
const secondClip =
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAR4EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZU' +
    'rmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggRi7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1M' +
    'YXZmNjIuMTIuMTAyV0GNTGF2ZjYyLjEyLjEwMkSJiECncAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYi4IklWeCthrJyBACK1nIN1' +
    'bmSIgQCGhVZfVlA5g4EBI+ODhAX14QDgkLCBYLqBNpqBAlWwhFW5gQESVMNnQIBzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYy' +
    'LjEyLjEwMnNz2mPAi2PFiLgiSVZ4K2GsZ8ilRaOHRU5DT0RFUkSHmExhdmM2Mi4yOC4xMDIgbGlidnB4LXZwOWfIoUWjiERVUkFU' +
    'SU9ORIeTMDA6MDA6MDMuMDAwMDAwMDAwAB9DtnVCseeBAKOugQAAgIJJg0IABfADVgA4JBwYQgAAMGAAAGc///81M3/////sUwf/' +
    '///jp1GKYKOUgQBkAIYAQJKcAElAAAMgAABY9gCjlIEAyACGAECSnABKwAADIAAAWPYAo5SBASwAhgBAkpwAScAAAyAAAFj2AKOU' +
    'gQGQAIYAQJKcAEigAAMgAABY9gCjlIEB9ACGAECSnABHgAADIAAAWPYAo5SBAlgAhgBAkpwARuAAAyAAAFj2AKOUgQK8AIYAQJKc' +
    'AEZAAAMgAABY9gCjlIEDIACGAECSnABFwAADIAAAWPYAo5SBA4QAhgBAkpwARUAAAyAAAFj2AKOUgQPoAIYAwJKcAEHAAAMgAABY' +
    '9gCjlIEETACGAECSnABE4AADIAAAWPYAo5SBBLAAhgBAkpwARGAAAyAAAFj2AKOUgQUUAIYAQJKcAEQAAAMgAABY9gCjlIEFeACG' +
    'AECSnABDoAADIAAAWPYAo5SBBdwAhgBAkpwAQ0AAAyAAAFj2AKOUgQZAAIYAQJKcAEMAAAMgAABY9gCjlIEGpACGAECSnABCwAAD' +
    'IAAAWPYAo5SBBwgAhgBAkpwAQoAAAyAAAFj2AKOUgQdsAIYAQJKcAEJAAAMgAABY9gCjlIEH0ACGAMCSnABAIAADIAAAWPYAo5SB' +
    'CDQAhgBAkpwAQgAAAyAAAFj2AKOUgQiYAIYAQJKcAEHgAAMgAABY9gCjlIEI/ACGAECSnABBwAADIAAAWPYAo5SBCWAAhgBAkpwA' +
    'QYAAAyAAAFj2AKOUgQnEAIYAQJKcAEFgAAMgAABY9gCjlIEKKACGAECSnABBIAADIAAAWPYAo5SBCowAhgBAkpwAQQAAAyAAAFj2' +
    'AKOUgQrwAIYAQJKcAEDgAAMgAABY9gCjlIELVACGAECSnABA4AADIAAAWPYAHFO7a5G7j7OBALeK94EB8YIBq/CBAw==' ;

/**
 * @summary Verifies that changing url while a video plays loads the new clip.
 * Clearing url then ends playback. The old clip must not stay on screen.
 */
test('loads a new clip when url changes while playing and stops when url clears', async ({page}) => {
    const errors = [];

    page.on('pageerror', error => errors.push(error.message));

    await page.route('**/big-buck-bunny-trailer.mp4*', route => route.abort());
    await page.route('**/first.webm', route => route.fulfill({
        body       : Buffer.from(firstClip, 'base64'),
        contentType: 'video/webm'
    }));
    await page.route('**/second.webm', route => route.fulfill({
        body       : Buffer.from(secondClip, 'base64'),
        contentType: 'video/webm'
    }));

    await page.goto('/examples/component/video/index.html');

    const video = page.locator('video.neo-video-media');

    await expect(video).toBeVisible();
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    const origin    = new URL(page.url()).origin,
          setUrl    = url => page.workers()
              .find(worker => worker.url().includes('worker/App'))
              .evaluate(value => {
                  const component = Neo.manager.Component.getFirst('video');

                  component.type = 'video/webm';
                  component.url  = value
              }, url),
          readState = () => video.evaluate(node => ({
              currentSrc: node.currentSrc,
              paused    : node.paused,
              sources   : node.querySelectorAll('source').length,
              token     : node.__neoIdentityToken || null
          }));

    await setUrl(origin + '/first.webm');
    await expect.poll(async () => (await readState()).currentSrc).toContain('/first.webm');
    await expect.poll(async () => (await readState()).paused).toBe(false);

    await video.evaluate(node => { node.__neoIdentityToken = 'first-element' });

    await setUrl(origin + '/second.webm');
    await expect.poll(async () => (await readState()).currentSrc).toContain('/second.webm');
    await expect.poll(async () => (await readState()).paused).toBe(false);
    expect((await readState()).token).toBeNull();

    await setUrl(null);
    await expect.poll(async () => (await readState()).sources).toBe(0);
    await expect.poll(async () => (await readState()).currentSrc).toBe('');
    await expect.poll(async () => (await readState()).paused).toBe(true);

    expect(errors).toEqual([])
});
