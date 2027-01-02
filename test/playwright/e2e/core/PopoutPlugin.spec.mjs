import {expect, test} from '../../fixtures.mjs';

const APP_URL = '/test/playwright/component/apps/popout-plugin/index.html';

test.describe('Neo.plugin.Popout multi-window lifecycle (#25705)', () => {
    test.setTimeout(90000);

    test('AC-1: reloading the first window closes its popped-out window, and clicking popout again opens exactly one', async ({context, page}) => {
        const errors = {child: [], parent: []};
        let   popup1 = null,
            popup2   = null;

        page.on('pageerror', error => errors.parent.push(error.message));

        try {
            await page.setViewportSize({height: 640, width: 1024});
            await page.goto(APP_URL);

            const popoutABtn = page.getByRole('button', {name: 'Pop out A'}),
                  paneA      = page.locator('.popout-pane-a');

            await expect(popoutABtn).toBeVisible({timeout: 30000});
            await expect(paneA.locator('.pane-a-counter')).toHaveText('Pane A count: 0');
            expect(await page.evaluate(() => Neo.config.useSharedWorkers)).toBe(true);

            // Pop out Pane A and interact inside the popped-out window
            const [opened1] = await Promise.all([
                page.waitForEvent('popup'),
                popoutABtn.click()
            ]);
            popup1 = opened1;
            popup1.on('pageerror', error => errors.child.push(error.message));

            await expect(popup1.locator('.pane-a-counter')).toBeVisible({timeout: 15000});
            await popup1.locator('.pane-a-counter').click();
            await expect(popup1.locator('.pane-a-counter')).toHaveText('Pane A count: 1');

            // Reload first window -> popped-out window MUST close (no blank second window left behind)
            await page.reload();
            await expect(popoutABtn).toBeVisible({timeout: 15000});
            await expect.poll(() => popup1.isClosed(), {timeout: 15000}).toBe(true);
            popup1 = null;
            expect(context.pages().filter(candidate => !candidate.isClosed())).toHaveLength(1);

            // Clicking the popout button after reload opens exactly one fresh popup
            const [opened2] = await Promise.all([
                page.waitForEvent('popup'),
                popoutABtn.click()
            ]);
            popup2 = opened2;
            popup2.on('pageerror', error => errors.child.push(error.message));

            await expect(popup2.locator('.pane-a-counter')).toBeVisible({timeout: 15000});
            await expect(popup2.locator('.pane-a-counter')).toHaveText('Pane A count: 0');
            expect(context.pages().filter(candidate => !candidate.isClosed())).toHaveLength(2);
            expect(errors).toEqual({child: [], parent: []})
        } finally {
            popup1 && !popup1.isClosed() && await popup1.close();
            popup2 && !popup2.isClosed() && await popup2.close()
        }
    });

    test('AC-2: closing the first window closes its popped-out window so no blank window stays', async ({context}) => {
        const errors    = {child: [], parent: []};
        let   firstPage = null,
            popup       = null;

        try {
            firstPage = await context.newPage();
            firstPage.on('pageerror', error => errors.parent.push(error.message));

            await firstPage.setViewportSize({height: 640, width: 1024});
            await firstPage.goto(APP_URL);

            const popoutABtn = firstPage.getByRole('button', {name: 'Pop out A'});
            await expect(popoutABtn).toBeVisible({timeout: 30000});

            const [opened] = await Promise.all([
                firstPage.waitForEvent('popup'),
                popoutABtn.click()
            ]);
            popup = opened;
            popup.on('pageerror', error => errors.child.push(error.message));

            await expect(popup.locator('.pane-a-counter')).toBeVisible({timeout: 15000});

            // Close the first window -> popped-out window MUST close cleanly
            await firstPage.close();
            firstPage = null;

            await expect.poll(() => popup.isClosed(), {timeout: 15000}).toBe(true);
            popup = null;
            expect(errors).toEqual({child: [], parent: []})
        } finally {
            popup     && !popup.isClosed()     && await popup.close();
            firstPage && !firstPage.isClosed() && await firstPage.close()
        }
    });

    test('refusal fallback: when the browser refuses window.close() after opener reload, the second window shows a plain-text notice instead of staying blank', async ({page}) => {
        let popup = null;

        try {
            await page.setViewportSize({height: 640, width: 1024});
            await page.goto(APP_URL);

            const popoutABtn = page.getByRole('button', {name: 'Pop out A'});
            await expect(popoutABtn).toBeVisible({timeout: 30000});

            const [opened] = await Promise.all([
                page.waitForEvent('popup'),
                popoutABtn.click()
            ]);
            popup = opened;
            await expect(popup.locator('.pane-a-counter')).toBeVisible({timeout: 15000});

            // Simulate browser refusing window.close() inside the popped-out window
            await popup.evaluate(() => {
                window.close = () => {}
            });

            await page.reload();
            await expect(popoutABtn).toBeVisible({timeout: 15000});

            const notice = popup.locator('.neo-popout-opener-closed');
            await expect(notice).toBeVisible({timeout: 10000});
            await expect(notice).toHaveAttribute('role', 'status');
            await expect(notice).toContainText('Main window closed or reloaded.')
        } finally {
            popup && !popup.isClosed() && await popup.close()
        }
    });

    test('AC-3: closing the second window brings items home with state, and clicking a docked button works after five rounds', async ({page}) => {
        const errors = {child: [], parent: []};
        let   popup  = null;

        page.on('pageerror', error => errors.parent.push(error.message));

        try {
            await page.setViewportSize({height: 640, width: 1024});
            await page.goto(APP_URL);

            const popoutABtn   = page.getByRole('button', {name: 'Pop out A'}),
                  dockedButton = page.locator('.popout-pane-a .pane-a-counter');

            await expect(dockedButton).toBeVisible({timeout: 30000});
            await dockedButton.click();
            await expect(dockedButton).toHaveText('Pane A count: 1');

            let expectedCount = 1;

            for (let round = 1; round <= 5; round++) {
                const [opened] = await Promise.all([
                    page.waitForEvent('popup'),
                    popoutABtn.click()
                ]);
                popup = opened;
                popup.on('pageerror', error => errors.child.push(error.message));

                const popupButton = popup.locator('.pane-a-counter');
                await expect(popupButton).toBeVisible({timeout: 15000});
                await expect(popupButton).toHaveText(`Pane A count: ${expectedCount}`);

                await popupButton.click();
                expectedCount++;
                await expect(popupButton).toHaveText(`Pane A count: ${expectedCount}`);

                await popup.close();
                popup = null;

                await expect(dockedButton).toBeVisible({timeout: 15000});
                await expect(dockedButton).toHaveText(`Pane A count: ${expectedCount}`);

                await dockedButton.click();
                expectedCount++;
                await expect(dockedButton).toHaveText(`Pane A count: ${expectedCount}`)
            }

            // One extra docked click after all five rounds
            await dockedButton.click();
            expectedCount++;
            await expect(dockedButton).toHaveText(`Pane A count: ${expectedCount}`);
            expect(errors).toEqual({child: [], parent: []})
        } finally {
            popup && !popup.isClosed() && await popup.close()
        }
    });

    test('AC-4: two plugins in one app with two windows open — closing one leaves the other alone', async ({page}) => {
        const errors = {child: [], parent: []};
        let   popupA = null,
            popupB   = null;

        page.on('pageerror', error => errors.parent.push(error.message));

        try {
            await page.setViewportSize({height: 640, width: 1024});
            await page.goto(APP_URL);

            const popoutABtn = page.getByRole('button', {name: 'Pop out A'}),
                  popoutBBtn = page.getByRole('button', {name: 'Pop out B'});

            await expect(popoutABtn).toBeVisible({timeout: 30000});
            await expect(popoutBBtn).toBeVisible();

            const [openedA] = await Promise.all([
                page.waitForEvent('popup'),
                popoutABtn.click()
            ]);
            popupA = openedA;
            popupA.on('pageerror', error => errors.child.push(error.message));
            await expect(popupA.locator('.pane-a-counter')).toBeVisible({timeout: 15000});
            await popupA.locator('.pane-a-counter').click();
            await expect(popupA.locator('.pane-a-counter')).toHaveText('Pane A count: 1');

            const [openedB] = await Promise.all([
                page.waitForEvent('popup'),
                popoutBBtn.click()
            ]);
            popupB = openedB;
            popupB.on('pageerror', error => errors.child.push(error.message));
            await expect(popupB.locator('.pane-b-counter')).toBeVisible({timeout: 15000});
            await popupB.locator('.pane-b-counter').click();
            await expect(popupB.locator('.pane-b-counter')).toHaveText('Pane B count: 1');

            // Close popup A -> Pane A returns home; popup B stays open and interactive
            await popupA.close();
            popupA = null;

            await expect(page.locator('.popout-pane-a .pane-a-counter')).toBeVisible({timeout: 15000});
            await expect(page.locator('.popout-pane-a .pane-a-counter')).toHaveText('Pane A count: 1');

            expect(popupB.isClosed()).toBe(false);
            await expect(popupB.locator('.pane-b-counter')).toHaveText('Pane B count: 1');
            await popupB.locator('.pane-b-counter').click();
            await expect(popupB.locator('.pane-b-counter')).toHaveText('Pane B count: 2');

            // Close popup B -> Pane B returns home with updated state
            await popupB.close();
            popupB = null;

            await expect(page.locator('.popout-pane-b .pane-b-counter')).toBeVisible({timeout: 15000});
            await expect(page.locator('.popout-pane-b .pane-b-counter')).toHaveText('Pane B count: 2');
            expect(errors).toEqual({child: [], parent: []})
        } finally {
            popupA && !popupA.isClosed() && await popupA.close();
            popupB && !popupB.isClosed() && await popupB.close()
        }
    });

    for (const mode of ['chat-owned', 'chat-supplied']) {
        test(`AC-6 (${mode}): Neo.chat.Container keeps its end screen after both reload and close`, async ({context}) => {
            const url      = `${APP_URL}?mode=${mode}`;
            let   mainPage = null,
                popup    = null;

            try {
                // 1. Reload main window
                mainPage = await context.newPage();
                await mainPage.setViewportSize({height: 640, width: 1024});
                await mainPage.goto(url);

                const popoutBtn = mainPage.getByRole('button', {name: 'Open in its own window'});
                await expect(popoutBtn).toBeVisible({timeout: 30000});

                const [openedOnReload] = await Promise.all([
                    mainPage.waitForEvent('popup'),
                    popoutBtn.click()
                ]);
                popup = openedOnReload;
                await expect(popup.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});

                await mainPage.reload();
                await expect(mainPage.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});
                await expect(popup.locator('.neo-chat-container-detached-ended')).toBeVisible({timeout: 10000});
                await expect(popup.locator('.neo-chat-container-detached-ended')).toContainText('Main window closed or reloaded');
                expect(popup.isClosed()).toBe(false);

                await popup.close();
                popup = null;

                // 2. Close main window
                const [openedOnClose] = await Promise.all([
                    mainPage.waitForEvent('popup'),
                    mainPage.getByRole('button', {name: 'Open in its own window'}).click()
                ]);
                popup = openedOnClose;
                await expect(popup.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});

                await mainPage.close();
                mainPage = null;

                await expect(popup.locator('.neo-chat-container-detached-ended')).toBeVisible({timeout: 10000});
                await expect(popup.locator('.neo-chat-container-detached-ended')).toContainText('Main window closed or reloaded');
                expect(popup.isClosed()).toBe(false)
            } finally {
                popup    && !popup.isClosed()    && await popup.close();
                mainPage && !mainPage.isClosed() && await mainPage.close()
            }
        })
    }
});
