import {test, expect} from '@playwright/test';

/**
 * In a real App Worker, theme sheets on their way hold a first render before its VNode attempt begins. Closing one
 * component must settle its caller while they are still held, without removing the sibling's pending mount.
 */
test('destroying a theme-deferred component leaves no render and does not strand a live sibling', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error' && /App Worker:|initVnode error/.test(message.text())) errors.push(message.text())
    });

    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await expect(page.locator('#component-test-viewport')).toBeVisible();
    const worker = page.workers().find(worker => worker.url().includes('/worker/App'));
    expect(worker).toBeTruthy();

    const result = await worker.evaluate(async () => {
        const {windowId, appName} = Neo.getComponent('component-test-viewport'),
              parent              = 'document.body', worker = Neo.currentWorker,
              Component           = Neo.component.Base,
              retired             = Neo.create(Component, {windowId, appName, id: 'theme-deferred-retired', parentId: parent, html: 'Never render'}),
              live                = Neo.create(Component, {windowId, appName, id: 'theme-deferred-live', parentId: parent, html: 'Live render'}),
              registry            = worker.getThemeRegistry(windowId),
              sheets              = registry.get('Neo.Global');
        let retiredSettled = false, liveSettled = false;

        // Nothing appears before these sheets
        registry.set('Neo.Global', new Map([['src', {holdsMounts: true, state: 'pending'}]]));
        worker.countLoadingThemeFiles++;
        const abandoned = retired.initVnode(true).then(() => {retiredSettled = true}),
              kept      = live.initVnode(true).then(() => {liveSettled = true});
        const before = {retired: retired.isVnodeInitializing, live: live.isVnodeInitializing};
        retired.destroy();
        const settledWhileHeld = await Promise.race([abandoned.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 500))]);
        const during           = {retiredSettled, liveSettled, count: worker.countLoadingThemeFiles};
        registry.set('Neo.Global', sheets);
        worker.countLoadingThemeFiles--;
        await kept;
        return {before, during, settledWhileHeld, liveMounted: live.mounted, retiredRegistered: !!Neo.getComponent('theme-deferred-retired')}
    });

    expect(result.before).toEqual({retired: false, live: false});
    expect(result.during).toEqual({retiredSettled: true, liveSettled: false, count: 1});
    expect(result.settledWhileHeld).toBe(true);
    expect(result.liveMounted).toBe(true);
    expect(result.retiredRegistered).toBe(false);
    await expect(page.locator('#theme-deferred-retired')).toHaveCount(0);
    await expect(page.locator('#theme-deferred-live')).toHaveText('Live render');
    expect(errors).toEqual([])
});
