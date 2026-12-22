import {expect, test} from '../../fixtures.mjs';

/**
 * @summary A modal Dialog's mask leaves the page together with the dialog, including when a hide() lands with an
 * animated show's mount flight. The real App Worker, DOM and `Neo.main.DomAccess#syncModalMask` run here, so the
 * order of node removal and mask sync is observed rather than modeled.
 */
const DIALOG = '#dialog-modal-under-test',
      MASK   = '.neo-dialog-modal-mask';

let driverCount = 0;

/**
 * Runs one `driver.mjs` action inside the App Worker; the counter makes every call a new module URL.
 * @param {import('@playwright/test').Page} page
 * @param {String} action
 * @returns {Promise<void>}
 */
async function drive(page, action) {
    const {success} = await page.evaluate(path => Neo.worker.App.loadModule({path}),
        `../../test/playwright/component/apps/dialog-modal/driver.mjs?action=${action}&n=${++driverCount}`);

    expect(success, `the ${action} action reached the App Worker`).toBe(true)
}

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String>} The class of the element at the viewport's center, which an orphan mask covers
 */
const centerHit = page => page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.className || '');

/**
 * @summary Uses Chromium's native accessibility tree, not the DOM-based getByRole implementation.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>}
 */
async function axNames(page) {
    const session = await page.context().newCDPSession(page);

    try {
        const {nodes} = await session.send('Accessibility.getFullAXTree');
        return nodes.filter(node => !node.ignored).map(node => node.name?.value).filter(Boolean).map(name => name.toLowerCase())
    } finally {
        await session.detach()
    }
}

test.describe('Neo.dialog.Base: the modal mask follows the dialog', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('test/playwright/component/apps/dialog-modal/index.html');
        await page.waitForSelector('#dialog-modal-target', {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        await drive(page, 'destroy')
    });

    test('control: a hide after the animated show settled removes the dialog and its mask', async ({page}) => {
        await drive(page, 'open');
        // The settled show is what inserts the mask
        await expect(page.locator(MASK)).toHaveCount(1);

        await drive(page, 'hide');

        await expect(page.locator(DIALOG)).toHaveCount(0);
        await expect(page.locator(MASK)).toHaveCount(0);
        expect(await centerHit(page)).not.toContain('neo-dialog-modal-mask')
    });

    test('a hide while the animated show is in flight removes the dialog and its mask', async ({page}) => {
        await drive(page, 'open');
        await page.waitForSelector(DIALOG, {state: 'attached'});

        await drive(page, 'hide');

        await expect(page.locator(DIALOG)).toHaveCount(0);
        await expect(page.locator(MASK)).toHaveCount(0);
        expect(await centerHit(page)).not.toContain('neo-dialog-modal-mask')
    });

    test('only the top modal and its owned floating controls remain in the accessibility tree', async ({page}) => {
        await page.evaluate(() => {
            const inert = document.createElement('button');
            inert.id = 'already-inert';
            inert.inert = true;
            inert.textContent = 'Previously unavailable';
            document.body.append(inert)
        });
        await drive(page, 'open');
        const dialog = page.getByRole('dialog', {name: 'Probe', exact: true}),
              target = page.locator('#dialog-modal-target');

        await expect(dialog).toHaveAttribute('aria-modal', 'true');
        await expect.poll(() => axNames(page)).not.toContain('target');
        await target.evaluate(node => node.focus());
        await expect(target).not.toBeFocused();
        await page.evaluate(() => {
            const late = document.createElement('button');
            late.id = 'late-background';
            late.textContent = 'Late unrelated';
            document.body.append(late)
        });
        await expect(page.locator('#late-background')).toHaveAttribute('inert', '');
        await expect.poll(() => axNames(page)).not.toContain('late unrelated');

        await drive(page, 'open-owned-portal');
        const portal = page.getByRole('button', {name: 'Owned action'});
        await expect(portal).toBeVisible();
        await expect(dialog).toHaveAttribute('aria-owns', 'dialog-owned-portal');
        await expect.poll(() => axNames(page)).toContain('owned action');
        await expect(portal).toBeFocused();
        await drive(page, 'detach-portal-owner');
        await expect(portal).toHaveAttribute('inert', '');
        await expect.poll(() => axNames(page)).not.toContain('owned action');
        await expect(dialog).not.toHaveAttribute('aria-owns', 'dialog-owned-portal');
        await drive(page, 'restore-portal-owner');
        await expect(portal).not.toHaveAttribute('inert', '');
        await expect(dialog).toHaveAttribute('aria-owns', 'dialog-owned-portal');
        await drive(page, 'close-owned-portal');
        await expect(portal).toHaveCount(0);
        await expect(dialog).not.toHaveAttribute('aria-owns', 'dialog-owned-portal');

        await drive(page, 'open-second');
        const second = page.getByRole('dialog', {name: 'Second probe'});
        await expect(second).toHaveAttribute('aria-modal', 'true');
        await expect.poll(() => axNames(page)).not.toContain('probe');
        await drive(page, 'close-second');
        await expect(second).toHaveCount(0);
        await expect(dialog).toHaveAttribute('aria-modal', 'true');
        await expect.poll(() => axNames(page)).not.toContain('target');

        await drive(page, 'hide');
        await expect(dialog).toHaveCount(0);
        await expect.poll(() => axNames(page)).toContain('target');
        await expect(page.locator('#already-inert')).toHaveAttribute('inert', '');
        await expect(page.locator('#late-background')).not.toHaveAttribute('inert', '')
    });

    test('data-neo-id modal and owned portal retain their native accessibility relationship', async ({page}) => {
        await page.evaluate(() => {
            Neo.config.useDomIds = false;
            const dialog = document.createElement('section'),
                  portal = document.createElement('button'),
                  caller = document.createElement('button');
            dialog.dataset.neoId = 'scope-data-dialog';
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-label', 'Data ID dialog');
            portal.dataset.neoId = 'scope-data-portal';
            portal.dataset.neoDialogOwner = 'scope-data-dialog';
            portal.textContent = 'Data ID portal';
            caller.id = 'caller-native-id';
            caller.dataset.neoId = 'scope-caller-portal';
            caller.dataset.neoDialogOwner = 'scope-data-dialog';
            caller.textContent = 'Caller owned portal';
            document.body.append(dialog, portal, caller);
            Neo.main.DomAccess.syncModalMask({id: dialog.dataset.neoId, modal: true})
        });

        const dialog = page.locator('[data-neo-id="scope-data-dialog"]'),
              portal = page.locator('[data-neo-id="scope-data-portal"]');

        try {
            await expect(dialog).toHaveAttribute('aria-modal', 'true');
            await expect(portal).not.toHaveAttribute('inert', '');
            const id = await portal.getAttribute('id');
            expect(id).toBeTruthy();
            await expect(dialog).toHaveAttribute('aria-owns', id + ' caller-native-id');
            await expect.poll(() => axNames(page)).toContain('data id portal');
            await expect.poll(() => axNames(page)).toContain('caller owned portal');
            await expect.poll(() => axNames(page)).not.toContain('target');

            await page.evaluate(() => {
                const node = document.querySelector('[data-neo-id="scope-data-portal"]');
                delete node.dataset.neoDialogOwner
            });
            await expect(portal).toHaveAttribute('inert', '');
            await expect(portal).not.toHaveAttribute('id', id);
            await expect(dialog).toHaveAttribute('aria-owns', 'caller-native-id');
            await expect.poll(() => axNames(page)).not.toContain('data id portal');
            const caller = page.locator('[data-neo-id="scope-caller-portal"]');
            await expect(caller).toHaveAttribute('id', 'caller-native-id');
            await caller.evaluate(node => delete node.dataset.neoDialogOwner);
            await expect(caller).toHaveAttribute('inert', '');
            await expect(caller).toHaveAttribute('id', 'caller-native-id');
        } finally {
            await page.evaluate(() => {
                Neo.main.DomAccess.syncModalMask({id: 'scope-data-dialog', modal: false});
                document.querySelector('[data-neo-id="scope-data-dialog"]').remove();
                document.querySelector('[data-neo-id="scope-data-portal"]').remove();
                document.querySelector('[data-neo-id="scope-caller-portal"]').remove();
                Neo.config.useDomIds = true
            })
        }

        await expect.poll(() => axNames(page)).toContain('target')
    });

    test('the real App Worker projects owned floating roots with useDomIds disabled', async ({browser, page: controlPage}) => {
        const context = await browser.newContext({serviceWorkers: 'block'}),
              page    = await context.newPage();

        try {
            await page.route('**/neo-config.json*', async route => {
                const response = await route.fetch();
                await route.fulfill({response, json: {...await response.json(), useDomIds: false, useDomApiRenderer: false}})
            });
            await page.goto(controlPage.url());
            await page.waitForSelector('[data-neo-id="dialog-modal-target"]');
            await drive(page, 'open');

            const dialog = page.getByRole('dialog', {name: 'Probe', exact: true});

            await expect(dialog).toHaveAttribute('aria-modal', 'true');
            await expect.poll(() => axNames(page)).not.toContain('target');
            await drive(page, 'open-owned-portal');

            const portal     = page.getByRole('button', {name: 'Owned action'}),
                  internalId = await portal.getAttribute('data-neo-id'),
                  nativeId   = await portal.getAttribute('id');

            expect(internalId).toBe('dialog-owned-portal');
            expect(nativeId).toBeTruthy();
            expect(nativeId).not.toBe(internalId);
            await expect(dialog).toHaveAttribute('aria-owns', nativeId);
            await expect.poll(() => axNames(page)).toContain('owned action');
            await drive(page, 'detach-portal-owner');
            await expect(portal).toHaveAttribute('inert', '');
            await expect(portal).not.toHaveAttribute('id', nativeId);
            await expect.poll(() => axNames(page)).not.toContain('owned action');
            await drive(page, 'restore-portal-owner');
            await expect(portal).not.toHaveAttribute('inert', '');
            await expect.poll(() => axNames(page)).toContain('owned action');
            await drive(page, 'close-owned-portal');
            await drive(page, 'hide');
            await expect(dialog).toHaveCount(0);
            await expect.poll(() => axNames(page)).toContain('target')
        } finally {
            await context.close()
        }
    });

    test('a nonmodal dialog keeps its accessible name current without hiding the background', async ({page}) => {
        await drive(page, 'open-nonmodal');
        const dialog = page.getByRole('dialog', {name: 'Floating notes'});
        await expect(dialog).toBeVisible();
        await expect(dialog).not.toHaveAttribute('aria-modal', 'true');
        await expect(page.getByRole('button', {name: 'Target'})).toBeVisible();
        await drive(page, 'rename-nonmodal');
        await expect(page.getByRole('dialog', {name: 'Revised notes'})).toBeVisible();
        await expect(dialog).toHaveCount(0)
    });

    test('an explicitly supplied accessible name is not overwritten by a title change', async ({page}) => {
        await drive(page, 'open-nonmodal-explicit');
        const dialog = page.getByRole('dialog', {name: 'Explicit notes name'});
        await expect(dialog).toBeVisible();
        await drive(page, 'rename-nonmodal');
        await expect(dialog).toContainText('Revised notes');
        await expect(dialog).toHaveAttribute('aria-label', 'Explicit notes name')
    });
});
