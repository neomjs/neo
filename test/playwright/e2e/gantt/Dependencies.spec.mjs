import {test, expect} from '../../fixtures.mjs';

const URL  = '/examples/gantt/dependencies/index.html';
const SEED = ['bugs>notes:FF', 'bugs>submit:FS', 'freeze>bugs:FS', 'golive>beta:SF', 'landing>golive:FS',
    'submit>golive:FS', 'video>landing:FF', 'video>landing:SS'];

/**
 * @summary Opens the launch plan once its links are drawn.
 * @param {Object} page
 */
async function openPlan(page) {
    await page.goto(URL);
    await expect(page.locator('.neo-gantt-dependency-arrow')).toHaveCount(8)
}

/**
 * @summary Reads the drawn links as `from>to:type`, sorted. Each arrow carries its record's endpoints and type.
 * @param {Object} page
 * @returns {Promise<String[]>}
 */
async function links(page) {
    return (await page.locator('.neo-gantt-dependency-arrow').evaluateAll(paths =>
        paths.map(({dataset}) => `${dataset.fromId}>${dataset.toId}:${dataset.type}`))).sort()
}

/**
 * @summary A task's bar.
 * @param {Object} page
 * @param {String} id
 * @returns {Object} Locator
 */
const bar = (page, id) => page.locator(`.neo-timeline-bar[data-event-id="${id}"]`);

/**
 * @summary Presses on a task's finish dot and moves the pointer over another task, without releasing.
 * @param {Object} page
 * @param {String} fromId
 * @param {String} toId
 */
async function dragLink(page, fromId, toId) {
    await bar(page, fromId).hover();
    const port = bar(page, fromId).locator('.neo-gantt-link-terminal');
    await expect(port).toBeVisible();
    const a = await port.boundingBox(), b = await bar(page, toId).boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, {steps: 16})
}

test('the plan opens with eight links in all four types, a legend of the four, and six tasks unlinked', async ({page}) => {
    await openPlan(page);
    expect(await links(page)).toEqual(SEED);

    await expect(page.locator('.launch-legend-item')).toHaveText(['Finish to start', 'Start to start', 'Finish to finish', 'Start to finish']);
    for (const id of ['translate', 'teaser', 'press', 'emails', 'support', 'retro']) {
        await expect(page.locator(`[data-from-id="${id}"], [data-to-id="${id}"]`)).toHaveCount(0)
    }
});

test('a drag from a finish dot to another task adds a finish-to-start link, and the next move of the first task moves the second', async ({page}) => {
    await openPlan(page);
    const emails = bar(page, 'emails'), translate = bar(page, 'translate');
    const before = await emails.boundingBox();

    await dragLink(page, 'translate', 'emails');
    await expect(emails).toHaveClass(/neo-gantt-link-target/);
    await expect(page.locator('.neo-gantt-link-preview')).toHaveCSS('border-top-style', 'solid');
    await page.mouse.up();

    await expect(page.locator('[data-from-id="translate"][data-to-id="emails"]')).toHaveAttribute('data-type', 'FS');
    expect(await links(page)).toEqual([...SEED, 'translate>emails:FS'].sort());
    await expect(page.locator('.launch-status')).toHaveText('Linked “Translate the app” to “Draft the emails”, finish to start.');
    // The new link moves nothing by itself: drafting the emails still starts before translating ends
    expect((await emails.boundingBox()).x).toBeCloseTo(before.x, 0);

    // A day later for translating: drafting the emails now starts where translating ends
    const label = await emails.getAttribute('aria-label');
    await translate.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect(emails).not.toHaveAttribute('aria-label', label);
    await expect.poll(async () => {
        const from = await translate.boundingBox(), to = await emails.boundingBox();
        return Math.abs(to.x - (from.x + from.width)) < 1.5
    }).toBe(true)
});

test('a drop on the same task or on a predecessor is refused: the line turns dashed and no link is added', async ({page}) => {
    await openPlan(page);
    const preview = page.locator('.neo-gantt-link-preview');

    // Freezing the features already precedes fixing the bugs: the reverse link would close a cycle
    await dragLink(page, 'bugs', 'freeze');
    await expect(preview).toHaveCSS('border-top-style', 'dashed');
    await expect(bar(page, 'freeze')).not.toHaveClass(/neo-gantt-link-target/);
    await page.mouse.up();
    await expect(preview).toHaveCount(0);

    await dragLink(page, 'bugs', 'bugs');
    await expect(preview).toHaveCSS('border-top-style', 'dashed');
    await expect(bar(page, 'bugs')).not.toHaveClass(/neo-gantt-link-target/);
    await page.mouse.up();
    await expect(preview).toHaveCount(0);

    expect(await links(page)).toEqual(SEED)
});

for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-light', 'neo-theme-dark', 'neo-theme-cyberpunk']) {
    test(`${theme}: the plan, its links and a legend in the links' colour at 1440 × 900 and 390 × 844`, async ({page}) => {
        for (const size of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
            await page.setViewportSize(size);
            await page.goto(`${URL}?theme=${theme}`);
            await expect(page.locator(`.launch-viewport.${theme}`)).toHaveCount(1);
            await expect(page.locator('.neo-gantt-dependency-arrow').first()).toBeVisible();
            await expect(page.locator('.launch-legend-item')).toHaveCount(4);
            // The chart's and the example's theme sheets can arrive in either order: compare once both apply
            await expect.poll(async () => {
                const glyph = await page.locator('.launch-legend-glyph').first().evaluate(node => getComputedStyle(node).color),
                      arrow = await page.locator('.neo-gantt-dependency-arrow').first().evaluate(node => getComputedStyle(node).stroke);
                return arrow !== '' && arrow !== 'none' && glyph === arrow
            }).toBe(true)
        }
    })
}

/**
 * @summary Reads whether the chart's dependency store holds a link, in the App Worker.
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Boolean>}
 */
async function storeHasLink(page, id) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);
    return page.workers().find(worker => worker.url().includes('worker/App')).evaluate(id => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.ntype === 'gantt');
        return Boolean(gantt.dependencyStore.get(id))
    }, id)
}

/**
 * @summary Clicks the middle of a link's hit band, along its route: the centre of its box can lie off the route.
 * @param {Object} page
 * @param {Object} hit Locator of the hit path
 */
async function clickLink(page, hit) {
    const {x, y} = await hit.evaluate(path => {
        const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
        return {x: point.x, y: point.y}
    });
    await page.mouse.click(x, y)
}

test('lag is drawn as a label before the arrowhead of each link that has it', async ({page}) => {
    await openPlan(page);
    const labels = page.locator('.neo-gantt-dependency-lag');

    await expect(labels).toHaveCount(3);
    expect(Object.fromEntries(await labels.evaluateAll(nodes => nodes.map(node => [node.dataset.dependencyLag, node.textContent]))))
        .toEqual({'bugs-submit': '+1d', 'landing-golive': '+2d', 'submit-golive': '+1d'});

    // Above the arrow's last run, ending one stub before the start of go-live
    const label  = await page.locator('[data-dependency-lag="landing-golive"]').boundingBox(),
          golive = await bar(page, 'golive').boundingBox();
    expect(Math.abs(label.x + label.width - (golive.x - 12))).toBeLessThanOrEqual(1);
    expect(label.y + label.height).toBeLessThanOrEqual(golive.y + golive.height / 2)
});

test('a link takes the pointer on a band wider than its stroke, stays selected while the chart scrolls, and Delete removes it', async ({page}) => {
    // Narrow enough that a scroll leaves the layer's projected window (the viewport plus 400 px on each side)
    await page.setViewportSize({width: 700, height: 800});
    await openPlan(page);
    const id     = 'submit-golive',
          arrow  = page.locator(`.neo-gantt-dependency-arrow[data-dependency-id="${id}"]`),
          halo   = page.locator(`.neo-gantt-dependency-halo[id$="__dep__${id}__halo"]`),
          hit    = page.locator(`[data-dependency-hit="string:${id}"]`),
          scroll = left => page.evaluate(left => { document.querySelector('.neo-grid-horizontal-scrollbar').scrollLeft = left }, left);

    await scroll(10_000);
    await expect.poll(() => bar(page, 'golive').evaluate(node => node.getBoundingClientRect().right <= innerWidth)).toBe(true);

    const restingStroke = await arrow.evaluate(node => getComputedStyle(node).stroke);
    expect(await arrow.evaluate(node => getComputedStyle(node).strokeWidth)).toBe('1.35px');
    expect(parseFloat(await hit.evaluate(node => getComputedStyle(node).strokeWidth))).toBeGreaterThanOrEqual(8);
    await expect(hit).toHaveAttribute('role', 'img');
    await expect(hit).toHaveAttribute('aria-label', /^Link from .+ to .+$/);

    // A point 3.5 px beside the route, 20 px after the start of its hit band (its end it shares with the link from
    // the landing page): outside the stroke, inside the hit band
    const point = await hit.evaluate(path => {
        const matrix = path.getScreenCTM(), at = 20,
              a      = path.getPointAtLength(at).matrixTransform(matrix), b = path.getPointAtLength(at + 1).matrixTransform(matrix),
              length = Math.hypot(b.x - a.x, b.y - a.y);
        return {x: a.x - (b.y - a.y) / length * 3.5, y: a.y + (b.x - a.x) / length * 3.5}
    });
    // The grid takes the pointer from its rows' content until a scroll settles: move until the band is hovered.
    // The pointer target stays transparent while the dedicated halo paints the full rounded route.
    let nudge = 0;
    await expect.poll(async () => {
        nudge = 0.5 - nudge;
        await page.mouse.move(point.x, point.y + nudge);
        return hit.evaluate(node => {
            const haloNode = node.nextElementSibling;
            return node.matches(':hover') &&
                getComputedStyle(node).stroke === 'rgba(0, 0, 0, 0)' &&
                haloNode?.classList.contains('neo-gantt-dependency-halo') &&
                getComputedStyle(haloNode).stroke !== 'rgba(0, 0, 0, 0)'
        })
    }).toBe(true);
    // Hovering promotes the arrow stroke from muted resting slate (1.35px) to prominent active accent (2px)
    // and switches to the dedicated active marker (compatible across Chromium, Safari/WebKit, and Firefox)
    await expect.poll(() => arrow.evaluate((node, resting) => {
        const style = getComputedStyle(node);
        return style.strokeWidth === '2px' && style.stroke !== resting && style.markerEnd.includes('__arrowhead-active')
    }, restingStroke)).toBe(true);
    await page.mouse.click(point.x, point.y);
    await expect(arrow).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('[data-selected="true"]')).toHaveCount(1);
    // Selection keeps the full rounded halo in the top selected SVG overlay (above lag labels), transparent hit band,
    // 2px active stroke, active marker, and resolved non-black marker fills
    await expect(hit).toHaveClass(/neo-selected/);
    await expect(halo).toHaveClass(/neo-selected/);
    const stacking = await page.evaluate(depId => {
        const arrowEl     = document.querySelector(`.neo-gantt-dependency-arrow[data-dependency-id="${depId}"]`),
              haloEl      = document.querySelector(`.neo-gantt-dependency-halo[id$="__dep__${depId}__halo"]`),
              hitEl       = document.querySelector(`[data-dependency-hit="string:${depId}"]`),
              selectedSvg = arrowEl?.closest('.neo-gantt-dependency-svg-selected'),
              baseSvg     = document.querySelector('.neo-gantt-dependency-svg:not(.neo-gantt-dependency-svg-selected)'),
              lagEl       = document.querySelector(`.neo-gantt-dependency-lag[data-dependency-lag="${depId}"]`);
        return {
            arrowD          : arrowEl?.getAttribute('d'),
            baseZ           : Number(getComputedStyle(baseSvg).zIndex),
            haloD           : haloEl?.getAttribute('d'),
            haloStroke      : getComputedStyle(haloEl).stroke,
            hitStroke       : getComputedStyle(hitEl).stroke,
            inSelectedSvg   : Boolean(selectedSvg),
            lagZ            : Number(getComputedStyle(lagEl).zIndex),
            selectedAfterLag: Boolean(selectedSvg && lagEl && (lagEl.compareDocumentPosition(selectedSvg) & Node.DOCUMENT_POSITION_FOLLOWING)),
            selectedZ       : selectedSvg ? Number(getComputedStyle(selectedSvg).zIndex) : -1
        }
    }, id);
    expect(stacking.inSelectedSvg).toBe(true);
    expect(stacking.selectedAfterLag).toBe(true);
    expect(stacking.selectedZ).toBeGreaterThan(stacking.lagZ);
    expect(stacking.lagZ).toBeGreaterThan(stacking.baseZ);
    expect(stacking.haloD).toBe(stacking.arrowD);
    expect(stacking.haloD).toContain(' Q ');
    expect(stacking.haloStroke).not.toBe('rgba(0, 0, 0, 0)');
    expect(stacking.hitStroke).toBe('rgba(0, 0, 0, 0)');
    await expect.poll(() => arrow.evaluate(node => {
        const style      = getComputedStyle(node),
              restHead   = document.querySelector('.neo-gantt-dependency-arrowhead:not(.neo-gantt-dependency-arrowhead-active):not(.neo-gantt-dependency-arrowhead-highlighted)'),
              activeHead = document.querySelector('.neo-gantt-dependency-arrowhead-active');
        return {
            activeFill: getComputedStyle(activeHead).fill,
            markerEnd : style.markerEnd,
            restFill  : getComputedStyle(restHead).fill,
            width     : style.strokeWidth
        }
    })).toMatchObject({
        activeFill: expect.not.stringMatching(/^rgb\(0, 0, 0\)$/),
        markerEnd : expect.stringContaining('__arrowhead-active'),
        restFill  : restingStroke,
        width     : '2px'
    });

    // Hovering a different link keeps the already-selected link at full opacity (never dimmed to 0.35)
    const siblingHit   = page.locator('[data-dependency-hit="string:landing-golive"]'),
          siblingPoint = await siblingHit.evaluate(path => {
              const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
              return {x: p.x, y: p.y}
          });
    await page.mouse.move(siblingPoint.x, siblingPoint.y);
    await expect.poll(() => siblingHit.evaluate(node => node.matches(':hover'))).toBe(true);
    await expect.poll(() => arrow.evaluate(node => getComputedStyle(node).opacity)).toBe('1');

    // Scroll out of the projected window and back: the layer redraws its links from the stores
    await arrow.evaluate(node => { node.dataset.before = 'true' });
    await scroll(0);
    await expect(page.locator('[data-before="true"]')).toHaveCount(0);
    await scroll(10_000);
    await expect(arrow).toBeVisible();
    await expect(arrow).toHaveAttribute('data-selected', 'true');

    await page.keyboard.press('Delete');
    await expect(arrow).toHaveCount(0);
    await expect(page.locator('[data-dependency-id="landing-golive"]')).toBeVisible();
    expect(await storeHasLink(page, id)).toBe(false);
    expect(await storeHasLink(page, 'landing-golive')).toBe(true)
});

test('Escape and a click beside the links clear the selection, and Delete then removes nothing', async ({page}) => {
    await openPlan(page);
    const arrow = page.locator('[data-dependency-id="bugs-submit"]'),
          hit   = page.locator('[data-dependency-hit="string:bugs-submit"]');

    await clickLink(page, hit);
    await expect(arrow).toHaveAttribute('data-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-selected="true"]')).toHaveCount(0);

    await clickLink(page, hit);
    await expect(arrow).toHaveAttribute('data-selected', 'true');
    await bar(page, 'press').click();
    await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
    await page.keyboard.press('Delete');
    expect(await links(page)).toEqual(SEED)
});

test('the status line names the selected link, and returns to the hint when Escape, Delete or Reset clears it', async ({page}) => {
    await openPlan(page);
    const status = page.locator('.launch-status'),
          hit    = id => page.locator(`[data-dependency-hit="string:${id}"]`),
          select = async id => {
              await clickLink(page, hit(id));
              await expect(page.locator(`.neo-gantt-dependency-arrow[data-dependency-id="${id}"]`)).toHaveAttribute('data-selected', 'true')
          };

    await expect(status).toHaveAttribute('role', 'status');

    // The two links from the video to the landing page share a name: the status line tells them apart by type, and
    // keeps saying so once the pointer leaves the link
    await select('video-landing-ss');
    await page.mouse.move(1, 1);
    await expect(status).toHaveText('Selected link: “Shoot the video” to “Build landing page”, start to start. Press Delete to remove it.');
    await select('video-landing-ff');
    await expect(status).toHaveText('Selected link: “Shoot the video” to “Build landing page”, finish to finish. Press Delete to remove it.');
    await select('bugs-submit');
    await expect(status).toHaveText('Selected link: “Fix the beta bugs” to “Submit to stores”, finish to start, with a 1-day lag. Press Delete to remove it.');

    await page.keyboard.press('Escape');
    await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
    await expect(status).toContainText('Drag the dot at a task');

    await select('bugs-submit');
    await page.keyboard.press('Delete');
    await expect(page.locator('[data-dependency-id="bugs-submit"]')).toHaveCount(0);
    await expect(status).toContainText('Drag the dot at a task');

    await page.getByRole('button', {name: 'Reset', exact: true}).click();
    await expect.poll(() => links(page)).toEqual(SEED);
    await select('video-landing-ss');
    await page.getByRole('button', {name: 'Reset', exact: true}).click();
    await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
    await expect(status).toContainText('Drag the dot at a task');

    // A link added while another is selected is confirmed as before, and clearing the selection afterwards keeps
    // the confirmation
    await select('freeze-bugs');
    await bar(page, 'press').focus();
    await page.keyboard.press('l');
    await bar(page, 'retro').focus();
    await page.keyboard.press('l');
    await expect(status).toHaveText('Linked “Brief the press” to “Retrospective”, finish to start.');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
    await expect(status).toHaveText('Linked “Brief the press” to “Retrospective”, finish to start.')
});

test.describe('on a touch screen, without hover', () => {
    test.use({hasTouch: true, isMobile: true});

    test('every finish dot takes the pointer, a crossed one at compact rows too, and a tap selects a compact link', async ({page}) => {
        await page.setViewportSize({width: 1280, height: 800});
        await openPlan(page);
        expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);

        // Every bar's finish dot inside the chart body, above its scrollbar, linked or crossed by a link or neither:
        // the points of a 5 × 5 grid over the dot that something other than the dot takes
        const dots = () => page.evaluate(() => {
            const body   = document.querySelector('.neo-grid-body:has(> .neo-gantt-dependency-layer)').getBoundingClientRect(),
                  bottom = Math.min(body.bottom, document.querySelector('.neo-grid-horizontal-scrollbar')?.getBoundingClientRect().top ?? Infinity),
                  found  = {checked: 0, taken: []};
            for (const terminal of document.querySelectorAll('.neo-timeline-bar > .neo-gantt-link-terminal')) {
                const dot = terminal.getBoundingClientRect();
                if (dot.left < body.left || dot.top < body.top || dot.right > body.right || dot.bottom > bottom) continue;
                found.checked++;
                for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
                    const node = document.elementFromPoint(dot.x + dot.width * (i + 0.5) / 5, dot.y + dot.height * (j + 0.5) / 5);
                    if (node?.closest('.neo-gantt-link-terminal') !== terminal) {
                        found.taken.push(`${terminal.parentElement.dataset.eventId} by ${node?.closest('.neo-gantt-dependency-hit') ? 'a link' : 'another node'}`)
                    }
                }
            }
            return found
        });

        let found = await dots();
        expect(found.checked).toBeGreaterThan(2);
        expect([...new Set(found.taken)]).toEqual([]);

        // Compact rows without margin bring the links up against the dots. A finish-to-finish link from "Fix the beta
        // bugs" to "Translate the app" runs down past the finish dot of "Release notes", between them
        await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);
        await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.ntype === 'gantt');
            gantt.set({barMarginPct: 0, rowHeight: 20});
            gantt.dependencyStore.add({id: 'bugs-translate', fromId: 'bugs', toId: 'translate', type: 'FF'})
        });
        await expect.poll(() => bar(page, 'submit').evaluate(node => node.closest('.neo-grid-row').getBoundingClientRect().height)).toBe(20);
        await expect(page.locator('[data-dependency-id="bugs-translate"]')).toHaveCount(1);
        // The new route passes over the dot: without the cut in its band, the band would take part of it
        expect(await page.evaluate(() => {
            const dot  = document.querySelector('.neo-timeline-bar[data-event-id="notes"] > .neo-gantt-link-terminal').getBoundingClientRect(),
                  path = document.querySelector('[data-dependency-id="bugs-translate"]').getBoundingClientRect();
            return path.left < dot.right + 4 && path.right > dot.left - 4 && path.top < dot.top && path.bottom > dot.bottom
        })).toBe(true);
        found = await dots();
        expect(found.checked).toBeGreaterThan(2);
        expect([...new Set(found.taken)]).toEqual([]);

        // "Freeze features" ends where "Fix the beta bugs", in the next row, starts: a tap on what is left of that
        // compact link's band, beside its arrowhead, selects it
        const hit    = page.locator('[data-dependency-hit="string:freeze-bugs"]'),
              {x, y} = await hit.evaluate(path => {
                  const point = path.getPointAtLength(path.getTotalLength() - 1).matrixTransform(path.getScreenCTM());
                  return {x: point.x, y: point.y}
              });
        await expect(hit).toHaveAttribute('aria-label', 'Link from Freeze features to Fix the beta bugs');
        expect(await page.evaluate(({x, y}) => document.elementFromPoint(x, y)?.dataset.dependencyHit, {x, y})).toBe('string:freeze-bugs');
        await page.touchscreen.tap(x, y);
        await expect(page.locator('[data-dependency-id="freeze-bugs"]')).toHaveAttribute('data-selected', 'true')
    })
});

test('a keyboard user links two tasks with L on each, and Reset restores the starting plan', async ({page}) => {
    await openPlan(page);

    await bar(page, 'press').focus();
    await page.keyboard.press('l');
    await expect(page.locator('.neo-gantt-link-status')).toHaveText('Link from Brief the press. Focus the destination and press L, or press Escape to cancel.');
    await bar(page, 'retro').focus();
    await page.keyboard.press('l');
    await expect(page.locator('[data-from-id="press"][data-to-id="retro"]')).toHaveAttribute('data-type', 'FS');
    await expect(page.locator('.launch-status')).toHaveText('Linked “Brief the press” to “Retrospective”, finish to start.');

    await page.getByRole('button', {name: 'Reset', exact: true}).click();
    await expect.poll(() => links(page)).toEqual(SEED);
    await expect(page.locator('.launch-status')).toContainText('Drag the dot at a task')
});

const MENU = '.neo-gantt-task-context-menu:visible';

/** @summary Reads the text of the row that holds focus. */
const focusedText = page => page.evaluate(() => document.activeElement?.textContent?.trim() || '');

/** @summary Opens the task context menu on a bar from the keyboard. */
async function openTaskMenu(page, taskId) {
    await bar(page, taskId).focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.locator(MENU)).toBeVisible()
}

/** @summary Arrows down until the focused row starts with `prefix`. */
async function arrowTo(page, prefix) {
    for (let i = 0; i < 10; i++) {
        if ((await focusedText(page)).startsWith(prefix)) return;
        await page.keyboard.press('ArrowDown')
    }
    throw new Error(`menu row "${prefix}" not reached`)
}

/** @summary Opens the focused row's submenu and focuses its first row, waiting for the async mount. */
async function enterSubMenu(page, firstRow) {
    if ((await focusedText(page)) === firstRow) return;
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.neo-list-item:visible').filter({hasText: firstRow}).first()).toBeVisible();
    if ((await focusedText(page)) !== firstRow) await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedText(page)).toBe(firstRow)
}

/** @summary Runs `fn` inside the App Worker. */
async function inApp(page, fn) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);
    return page.workers().find(worker => worker.url().includes('worker/App')).evaluate(fn)
}

test('the task menu lists same-endpoint links by type, cancels, selects one, and Delete removes exactly it', async ({page}) => {
    await openPlan(page);
    await openTaskMenu(page, 'landing');
    await arrowTo(page, 'Dependencies (3)');
    await enterSubMenu(page, 'Incoming: Shoot the video → Build landing page (Start-to-start)');

    // Same endpoints, read apart by type; the next row carries its lag
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedText(page)).toBe('Incoming: Shoot the video → Build landing page (Finish-to-finish)');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedText(page)).toBe('Outgoing: Build landing page → Launch day (Finish-to-start, lag +2d)');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');

    // Escape leaves the link list for its parent row; re-entering keeps the first link first
    await page.keyboard.press('Escape');
    await expect.poll(() => focusedText(page)).toBe('Dependencies (3)');
    await enterSubMenu(page, 'Incoming: Shoot the video → Build landing page (Start-to-start)');
    await enterSubMenu(page, 'Select link');
    await page.keyboard.press('Enter');

    await expect(page.locator(MENU)).toHaveCount(0);
    await expect(page.locator('[data-dependency-id="video-landing-ss"]')).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('.neo-gantt-link-status')).toHaveText('Selected link from Shoot the video to Build landing page.');
    await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.eventId || null)).toBe('landing');

    // Delete removes the selected link, and only it
    await page.keyboard.press('Delete');
    await expect(page.locator('[data-dependency-id="video-landing-ss"]')).toHaveCount(0);
    await expect(page.locator('[data-dependency-id="video-landing-ff"]')).toHaveCount(1)
});

test('the relationship list removes one link through the chart path and keeps the other', async ({page}) => {
    await openPlan(page);
    await openTaskMenu(page, 'landing');
    await arrowTo(page, 'Dependencies (3)');
    await enterSubMenu(page, 'Incoming: Shoot the video → Build landing page (Start-to-start)');
    await page.keyboard.press('ArrowDown');
    await enterSubMenu(page, 'Select link');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedText(page)).toBe('Remove link');
    await page.keyboard.press('Enter');

    await expect(page.locator(MENU)).toHaveCount(0);
    await expect(page.locator('[data-dependency-id="video-landing-ff"]')).toHaveCount(0);
    await expect(page.locator('[data-dependency-id="video-landing-ss"]')).toHaveCount(1);
    await expect(page.locator('.neo-gantt-link-status')).toHaveText('Removed link from Shoot the video to Build landing page.');
    await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.eventId || null)).toBe('landing')
});

test('a link to a row outside the viewport is listed by name, and remove is disabled while the chart refuses link edits', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 500});
    await openPlan(page);
    await inApp(page, () => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.ntype === 'gantt');
        gantt.dependencyStore.add({id: 'translate-retro', fromId: 'translate', toId: 'retro', type: 'FS'});
        gantt.dependencyCreation = false
    });

    // Retrospective's row is below the fold: the menu reads it from the store, not the DOM
    await openTaskMenu(page, 'translate');
    await arrowTo(page, 'Dependencies (1)');
    await enterSubMenu(page, 'Outgoing: Translate the app → Retrospective (Finish-to-start)');
    await enterSubMenu(page, 'Select link');
    await expect(page.locator('.neo-list-item.neo-disabled:visible').filter({hasText: 'Remove link'})).toHaveCount(1)
});

test('the Dependencies row takes the documented overrides', async ({page}) => {
    await openPlan(page);
    await inApp(page, () => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.ntype === 'gantt');
        gantt.taskContextMenu = {actions: {
            addTask     : {disabled: true, text: 'New step'},
            dependencies: {disabled: true, text: 'Links'}
        }}
    });
    await openTaskMenu(page, 'landing');

    const disabledRow = text => page.locator('.neo-list-item.neo-disabled:visible').filter({hasText: text});
    await expect(disabledRow('New step')).toHaveCount(1);
    await expect(disabledRow('Links')).toHaveCount(1)
});

test('a chart without link creation has its status region before a command can speak', async ({page}) => {
    await page.goto('/examples/gantt/cascade/index.html');
    await openTaskMenu(page, 'lease');
    await expect(page.locator('.neo-gantt-link-status')).toHaveCount(1);
    await expect(page.locator('.neo-gantt-link-status')).toHaveText('')
});

test('a link removed while its command is open is reported stale and removes nothing', async ({page}) => {
    await openPlan(page);
    await openTaskMenu(page, 'landing');
    await arrowTo(page, 'Dependencies (3)');
    await enterSubMenu(page, 'Incoming: Shoot the video → Build landing page (Start-to-start)');
    await enterSubMenu(page, 'Select link');
    await inApp(page, () => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.ntype === 'gantt');
        gantt.dependencyStore.remove('video-landing-ss')
    });
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedText(page)).toBe('Remove link');
    await page.keyboard.press('Enter');

    await expect(page.locator('.neo-gantt-link-status')).toHaveText('That link is no longer in the chart.');
    await expect(page.locator('[data-dependency-id="video-landing-ff"]')).toHaveCount(1)
});
