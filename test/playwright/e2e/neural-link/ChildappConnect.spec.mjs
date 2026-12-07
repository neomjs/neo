import {test, expect} from '../../fixtures.mjs';

/**
 * @summary Regression proof: `neuralLink.connectToApp` works for a childapp on a shared SharedWorker.
 *
 * A childapp that joins an existing SharedWorker resolves `getWorkerId()` to a remote-reply ENVELOPE
 * (`{action:'reply', data:<id>, ...}`) rather than a string, which used to leave `targetId` non-string and
 * make `connectToApp` throw `target.toLowerCase is not a function` in `ConnectionService.waitForSession`.
 * The fixture now treats a non-string worker id as absent and falls back to the appName (which
 * `waitForSession` matches on `meta.appName`). This boots the ColorsWidget childapp, connects, and reads
 * back each live viewport from the same worker, using its generated ID.
 *
 * @see test/playwright/fixtures.mjs (connectToApp targetId resolution)
 * @see test/playwright/e2e/neural-link/CreateGrid.spec.mjs (the top-level-app counterpart)
 */
test.describe('Neural Link — childapp connect (SharedWorker topology)', () => {
    test.setTimeout(90000);
    test.use({viewport: {width: 1280, height: 720}});

    test('connectToApp reads two child viewport instances in one worker', async ({context, page, neuralLink}) => {
        const url = '/apps/colors/childapps/widget/index.html';

        await page.goto(url);
        const first = page.locator('.neo-viewport');
        await expect(first).toBeAttached({timeout: 30000});

        const secondWindow = await context.newPage();
        await secondWindow.goto(url);
        const second = secondWindow.locator('.neo-viewport');
        await expect(second).toBeAttached({timeout: 30000});

        const ids = await Promise.all([first.getAttribute('id'), second.getAttribute('id')]);
        expect(ids.every(Boolean)).toBe(true);
        expect(new Set(ids).size).toBe(2);

        // a childapp joins the parent SharedWorker session; `ColorsWidget` is a WINDOW within it,
        // so the session is reached via the worker appName.
        const app = await neuralLink.connectToApp('colors');
        expect(app.sessionId, 'connectToApp must resolve the childapp worker session').toBeTruthy();

        for (const id of ids) {
            const viewport = await app.getComponent(id, ['className', 'ntype']);

            expect(viewport.className).toBe('ColorsWidget.view.Viewport');
            expect(viewport.ntype).toBe('viewport')
        }
    });
});
