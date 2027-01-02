import {expect, test} from '../../fixtures.mjs';

const pageUrl = '/examples/chat/fiftyAgents/index.html';

// A trace keeps every change of the DOM. Here that means hundreds of megabytes, and work for the thread we measure.
test.use({trace: 'off'});

/** @returns {import('@playwright/test').Locator} The tile of one agent on the wall */
function getTile(page, name) {
    return page.locator('.fifty-agents-tile').filter({has: page.getByRole('button', {name: new RegExp(`^${name},`)})})
}

/** @returns {import('@playwright/test').Locator} One number of the meter */
function getStat(page, label) {
    return page.locator('.fifty-agents-stat').filter({hasText: label}).locator('dd')
}

/** Counts the moments in which the text on the wall changes. */
async function countSteps(page, ms) {
    return page.locator('.fifty-agents-wall').evaluate((wall, ms) => new Promise(resolve => {
        let last  = 0,
            steps = 0;

        const observer = new MutationObserver(() => {
            const now = performance.now();

            now - last > 50 && steps++;
            last = now
        });

        observer.observe(wall, {characterData: true, childList: true, subtree: true});

        setTimeout(() => {
            observer.disconnect();
            resolve(steps)
        }, ms)
    }), ms)
}

test.describe('examples/chat/fiftyAgents', () => {
    let errors;

    test.beforeEach(async ({page}) => {
        errors = [];
        page.on('pageerror', ({message}) => errors.push(message));
        await page.setViewportSize({height: 900, width: 1440})
    });

    test.afterEach(() => {
        expect(errors).toEqual([])
    });

    test('fifty agents write for 20 seconds while the wall scrolls and a visitor types, without a long task', async ({page}) => {
        await page.goto(pageUrl);
        await expect(page.locator('.fifty-agents-tile')).toHaveCount(50);

        // It runs without a click, and says what is real about it.
        await expect(page.getByRole('heading', {level: 1})).toHaveText('50 agents at once');
        await expect(page.getByText('The answers are recorded, no model is connected.')).toBeVisible();
        await expect.poll(async () => Number(await getStat(page, 'Running').textContent())).toBeGreaterThan(30);
        await expect(getStat(page, 'Waiting for you')).toHaveText('3');

        // A stall on purpose. A meter that sees nothing would call every page smooth.
        await page.evaluate(() => {
            window.longTasks = [];

            new PerformanceObserver(list => {
                window.longTasks.push(...list.getEntries().map(({duration}) => Math.round(duration)))
            }).observe({type: 'longtask'});

            setTimeout(() => {
                const end = performance.now() + 150;
                while (performance.now() < end) {}
            }, 100)
        });

        await expect.poll(() => page.evaluate(() => Math.max(...window.longTasks))).toBeGreaterThanOrEqual(150);
        await expect(getStat(page, 'Long tasks')).not.toHaveText(/^[0–]$/);

        await page.getByRole('button', {name: 'Measure again'}).click();
        await expect(getStat(page, 'Measured for')).toHaveText('0:01');
        await page.evaluate(() => {window.longTasks = []});

        const composer  = page.locator('.neo-chat-composer textarea'),
              end       = Date.now() + 20000,
              positions = new Set(),
              wall      = page.locator('.fifty-agents-wall');

        let step  = 0,
            typed = '';

        await composer.focus();
        await wall.hover();

        while (Date.now() < end) {
            await page.mouse.wheel(0, step % 80 < 40 ? 50 : -50);

            if (++step % 20 === 0) {
                positions.add(await wall.evaluate(node => Math.round(node.scrollTop)));
                await page.keyboard.type('a');
                typed += 'a'
            }
        }

        const longTasks = await page.evaluate(() => window.longTasks),
              measured  = `${longTasks.length} long tasks (${longTasks.join(', ') || 'none'} ms), slowest frame ` +
                          `${await getStat(page, 'Slowest frame').textContent()}, ` +
                          `${await getStat(page, 'Words per second').textContent()} words per second`;

        console.log(`50 agents, 20 seconds: ${measured}`);
        test.info().annotations.push({type: 'measured', description: measured});

        expect(positions.size).toBeGreaterThan(5);
        await expect(composer).toHaveValue(typed);
        expect(Number(await getStat(page, 'Words per second').textContent())).toBeGreaterThan(200);

        // 50 ms is the definition of a long task. The machines of CI are slow, so they get twice that.
        expect(Math.max(0, ...longTasks)).toBeLessThanOrEqual(100)
    });

    test('a question is answered on its tile, once, by mouse and by keyboard', async ({page}) => {
        await page.goto(pageUrl);

        const allowed = getTile(page, 'Returns 1'),
              denied  = getTile(page, 'Product texts 2');

        await expect(allowed).toContainText(/Refund \d+ € to/);
        await allowed.getByRole('button', {name: 'Allow once'}).click();

        await expect(allowed.getByRole('button', {name: 'Allow once'})).toHaveCount(0);
        await expect(allowed.getByRole('button', {name: 'Returns 1, Running'})).toBeFocused();
        await expect(allowed).toContainText('are on their way and arrive within three days');

        // The answer opened nobody's conversation.
        await expect(page.locator('.fifty-agents-conversation-name')).toHaveText('Customers 1');

        // Fewer columns, while everybody writes. Down leads one row further, then Tab into the question.
        await page.setViewportSize({height: 900, width: 1000});
        await page.getByRole('button', {name: /^Customers 1,/}).focus();

        await expect.poll(() => page.locator('.fifty-agents-wall').evaluate(wall => getComputedStyle(wall).gridTemplateColumns.split(' ').length)).toBe(3);
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('.fifty-agents-tile').nth(3).locator('.fifty-agents-open')).toBeFocused();

        await denied.getByRole('button', {name: /^Product texts 2,/}).focus();
        await page.keyboard.press('Tab');
        await expect(denied.getByRole('button', {name: 'Deny'})).toBeFocused();
        await page.keyboard.press('Enter');

        await expect(denied).toContainText('Then it stays a draft.');
        await expect(denied).not.toContainText('It’s online');
        await expect(getTile(page, 'Invoices 2').getByRole('button', {name: 'Deny'})).toBeVisible()
    });

    test('a conversation goes on in its own window, while another one opens at home', async ({page}) => {
        await page.goto(pageUrl);

        const name = page.locator('.fifty-agents-conversation-name');

        await expect(name).toHaveText('Customers 1');

        const [popup] = await Promise.all([
            page.waitForEvent('popup'),
            page.getByRole('button', {name: 'Open in its own window'}).click()
        ]);

        popup.on('pageerror', ({message}) => errors.push(message));

        const answer = popup.locator('.neo-chat-part-text').last();

        await expect(page.getByText('Conversation is open in its own window')).toBeVisible();
        await expect(answer).toBeVisible();

        // The meter starts again, because opening a window holds this one for a moment.
        await expect(getStat(page, 'Measured for')).toHaveText(/^0:0[0-3]$/);

        await getTile(page, 'Stock 1').locator('.fifty-agents-open').click();
        await expect(name).toHaveText('Stock 1');
        await expect(page.getByRole('button', {name: /^Stock 1,/})).toHaveAttribute('aria-current', 'true');
        await expect(page.locator('.fifty-agents [aria-current]')).toHaveCount(1);

        const before = await answer.textContent();
        await expect.poll(() => answer.textContent()).not.toBe(before);

        await getTile(page, 'Customers 1').locator('.fifty-agents-open').click();
        await expect(page.getByText('Conversation is open in its own window')).toBeVisible();

        await getTile(page, 'Stock 1').locator('.fifty-agents-open').click();
        await popup.close();

        // The open one stays at home, and the other one is there again when somebody asks for it.
        await expect(name).toHaveText('Stock 1');
        await getTile(page, 'Customers 1').locator('.fifty-agents-open').click();
        await expect(name).toHaveText('Customers 1');
        await expect(page.locator('.fifty-agents-conversation .neo-chat-part-text').last()).toBeVisible()
    });

    test('a text nobody sent yet stays with its agent, whichever window shows it', async ({page}) => {
        await page.goto(pageUrl);

        const composer = page.locator('.neo-chat-composer textarea'),
              name     = page.locator('.fifty-agents-conversation-name');

        const openAgent = async agentName => {
            await getTile(page, agentName).locator('.fifty-agents-open').click();
            await expect(name).toHaveText(agentName)
        };

        await openAgent('Stock 1');
        await composer.fill('How many are left?');
        await openAgent('Customers 1');
        await expect(composer).toHaveValue('');
        await composer.fill('Who is it?');

        const [popup] = await Promise.all([
            page.waitForEvent('popup'),
            page.getByRole('button', {name: 'Open in its own window'}).click()
        ]);

        popup.on('pageerror', ({message}) => errors.push(message));

        const away = popup.locator('.neo-chat-composer textarea');

        await expect(away).toHaveValue('Who is it?');
        await away.fill('Who is it, and where?');

        // Another conversation at home now, and it knows what was written in the one that left
        await openAgent('Stock 1');
        await expect(composer).toHaveValue('How many are left?');

        await popup.close();
        await openAgent('Customers 1');
        await expect(composer).toHaveValue('Who is it, and where?');
        await openAgent('Stock 1');
        await expect(composer).toHaveValue('How many are left?')
    });

    test('a pause counts, also while the jobs are still on their way', async ({context, page}) => {
        const tiles = page.locator('.fifty-agents-tile'),
              words = getStat(page, 'Words per second');
        let release, report;

        const asked    = new Promise(resolve => {report = resolve}),
              released = new Promise(resolve => {release = resolve});

        // The requests of a SharedWorker can't be held back from here, so this page gets a worker of its own
        await context.route('**/fiftyAgents/neo-config.json*', async route => {
            const response = await route.fetch();

            await route.fulfill({json: {...await response.json(), useSharedWorkers: false}, response})
        });

        await context.route('**/fiftyAgents/resources/jobs.json', async route => {
            report();
            await released;
            await route.continue()
        });

        await page.goto(pageUrl);
        await asked;
        await page.getByRole('button', {name: 'Pause'}).click();
        await expect(page.getByRole('button', {name: 'Go on'})).toBeVisible();
        await expect(tiles).toHaveCount(0);
        release();

        await expect(tiles).toHaveCount(50);
        await expect(getStat(page, 'Measured for')).toHaveText('0:02');
        await expect(words).toHaveText('0');
        expect(await countSteps(page, 1000)).toBe(0);

        await page.getByRole('button', {name: 'Go on'}).click();
        await expect(page.getByRole('button', {name: 'Pause'})).toBeVisible();
        await expect.poll(async () => Number(await words.textContent())).toBeGreaterThan(200)
    });

    test('the slider calls agents in and sends them home, also those who are open', async ({page}) => {
        await page.goto(pageUrl);

        const slider = page.getByRole('slider'),
              tiles  = page.locator('.fifty-agents-tile');

        await expect(tiles).toHaveCount(50);
        await slider.focus();
        await page.keyboard.press('End');
        await expect(tiles).toHaveCount(200);

        await getTile(page, 'Photos 20').locator('.fifty-agents-open').click();
        await expect(page.locator('.fifty-agents-conversation-name')).toHaveText('Photos 20');

        await slider.focus();
        await page.keyboard.press('Home');
        await expect(tiles).toHaveCount(1);
        await expect(page.getByRole('heading', {level: 1})).toHaveText('One agent');
        await expect(page.locator('.fifty-agents-conversation-name')).toHaveText('Customers 1')
    });

    test('a phone shows the list and one conversation, and no wall', async ({page}) => {
        await page.setViewportSize({height: 844, width: 390});
        await page.goto(pageUrl);

        const conversation = page.locator('.fifty-agents-conversation'),
              row          = page.locator('.neo-chat-thread-row').first();

        await expect(row).toContainText('Returns 1');
        await expect(page.locator('.fifty-agents-wall')).toBeHidden();
        await expect(conversation).toBeHidden();

        await row.click();
        await expect(conversation).toBeVisible();
        await expect(conversation).toContainText('Warehouse');
        await expect(conversation).toContainText('Refund');

        // The same agent again, after the way back
        await page.getByRole('button', {name: 'All agents'}).click();
        await expect(conversation).toBeHidden();
        await row.click();
        await expect(conversation).toBeVisible();

        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    });

    test('with the keyboard a phone opens a conversation and comes back to the same row', async ({page}) => {
        await page.setViewportSize({height: 844, width: 390});
        await page.goto(pageUrl);

        const conversation = page.locator('.fifty-agents-conversation'),
              back         = page.getByRole('button', {name: 'All agents'});

        // The page loads in a worker, and the list of threads comes a few seconds after the shell
        await expect(page.locator('.neo-chat-thread-row').first()).toContainText('Returns 1', {timeout: 30000});

        // Tab until the first row of the list has the focus
        for (let i = 0; i < 10 && !await page.evaluate(() => !!document.activeElement.closest('.neo-chat-thread-list')); i++) {
            await page.keyboard.press('Tab')
        }
        await expect(page.locator(':focus')).toContainText('Returns 1');

        await page.keyboard.press('Enter');
        await expect(conversation).toBeVisible({timeout: 15000});
        await expect(back).toBeFocused({timeout: 15000});

        // Neither Tab nor Shift+Tab reaches the list, the header or the meter behind the conversation
        const behind = () => page.evaluate(() => !!document.activeElement.closest('.fifty-agents-header, .fifty-agents-meter, .neo-chat-thread-list'));

        for (let i = 0; i < 8; i++) {
            await page.keyboard.press('Tab');
            expect(await behind()).toBe(false)
        }
        for (let i = 0; i < 12 && !await back.evaluate(el => el === document.activeElement); i++) {
            await page.keyboard.press('Shift+Tab');
            expect(await behind()).toBe(false)
        }
        await expect(back).toBeFocused();

        await page.keyboard.press('Enter');
        await expect(conversation).toBeHidden();
        await expect(page.locator(':focus')).toContainText('Returns 1')
    });

    test('a detached conversation does not take the focus of the one a phone opens', async ({page}) => {
        await page.goto(pageUrl);

        const name = page.locator('.fifty-agents-conversation-name');

        await expect(name).toHaveText('Customers 1');

        // Customers 1 goes to a window of its own and stays there
        const [popup] = await Promise.all([
            page.waitForEvent('popup'),
            page.getByRole('button', {name: 'Open in its own window'}).click()
        ]);

        popup.on('pageerror', ({message}) => errors.push(message));
        await expect(page.getByText('Conversation is open in its own window')).toBeVisible();

        await page.setViewportSize({height: 844, width: 390});

        // Tab until the list has the focus, then open Returns 1 with Enter
        await expect(page.locator('.neo-chat-thread-row').first()).toContainText('Returns 1', {timeout: 30000});

        for (let i = 0; i < 10 && !await page.evaluate(() => !!document.activeElement.closest('.neo-chat-thread-list')); i++) {
            await page.keyboard.press('Tab')
        }
        await expect(page.locator(':focus')).toContainText('Returns 1');

        await page.keyboard.press('Enter');

        const conversation = page.locator('.fifty-agents-conversation:visible'),
              back         = page.getByRole('button', {name: 'All agents'});

        await expect(conversation).toBeVisible({timeout: 15000});
        await expect(conversation.locator('.fifty-agents-conversation-name')).toHaveText('Returns 1');
        await expect(back).toBeFocused({timeout: 15000});

        // The way back on the visible button returns the focus to the row of Returns 1
        await page.keyboard.press('Enter');
        await expect(conversation).toBeHidden();
        await expect(page.locator(':focus')).toContainText('Returns 1');

        await popup.close()
    });

    test('with reduced motion the wall moves about once a second', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto(pageUrl);
        await expect(page.locator('.fifty-agents-tile')).toHaveCount(50);

        const reduced = await countSteps(page, 4000);

        await page.emulateMedia({reducedMotion: 'no-preference'});
        await page.reload();
        await expect(page.locator('.fifty-agents-tile')).toHaveCount(50);

        expect(reduced).toBeGreaterThan(0);
        expect(reduced).toBeLessThanOrEqual(5);
        expect(await countSteps(page, 4000)).toBeGreaterThan(15)
    })
});
