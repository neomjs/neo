import {readFile}     from 'node:fs/promises';
import {expect, test} from '../../fixtures.mjs';
import {layout}       from '../../../../examples/worker/paperMusicBox/layout.mjs';

const route = '/examples/worker/paperMusicBox/index.html';

/** @summary Reads actual note-on times from a downloaded type-zero MIDI file, independently of the score writer. */
function readMidi(bytes) {
    expect(bytes.toString('ascii', 0, 4)).toBe('MThd');
    expect(bytes.readUInt16BE(12)).toBe(96);
    expect(bytes.toString('ascii', 14, 18)).toBe('MTrk');
    expect(bytes.readUInt32BE(18)).toBe(bytes.length - 22);
    let pos   = 22,
        tick  = 0,
        notes = [],
        end;
    while (pos < bytes.length) {
        let d = 0,
            v;
        do {
            v = bytes[pos++];
            d = d * 128 + (v & 127);
        } while (v & 128);
        tick += d;
        let status = bytes[pos++];
        if (status === 255) {
            let kind   = bytes[pos++],
                length = bytes[pos++];
            if (kind === 47) end = tick;
            pos += length;
        } else if (status === 192) pos++;
        else {
            expect([128, 144]).toContain(status);
            let note     = bytes[pos++],
                velocity = bytes[pos++];
            if (status === 144 && velocity > 0) notes.push([tick, note]);
        }
    }
    expect(end).toBe(24 * 48);
    return notes;
}

/** @summary Turns the pictured grip through one complete revolution, letting the real gesture recognizer sample it. */
async function crank(page, direction, touch = false) {
    let box = await page.locator('.pm-canvas').boundingBox(),
        l   = layout(box.width, box.height),
        cx  = box.x + l.left + l.wheelX * l.scale,
        cy  = box.y + l.top + l.wheelY * l.scale,
        r   = l.radius * 0.83 * l.scale;
    let cdp = touch ? await page.context().newCDPSession(page) : null;
    if (touch) await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: cx + r, y: cy}]});
    else {
        await page.mouse.move(cx + r, cy);
        await page.mouse.down();
    }
    for (let step = 1; step <= 32; step++) {
        let angle = (direction * step * Math.PI) / 16;
        let x     = cx + Math.cos(angle) * r,
            y = cy + Math.sin(angle) * r;
        if (touch) await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x, y}]});
        else await page.mouse.move(x, y);
        await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    if (touch) {
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
        await cdp.detach();
    } else await page.mouse.up();
}

test('the actual crank rings the eight crossed columns in both directions, including a chord and a rest', async ({
    page
}) => {
    let roll     = [1, 2, 4, 0, 9, 16, 32, 64, ...Array(16).fill(0)],
        notes    = [60, 64, 67, 60, 69, 72, 74, 76],
        reversed = [76, 74, 72, 60, 69, 67, 64, 60];
    await page.addInitScript(() => {
        window.rung = [];
        let start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (...args) {
            let midi = 69 + 12 * Math.log2(this.frequency.value / 440);
            if (Math.abs(midi - Math.round(midi)) < 0.0001) window.rung.push(Math.round(midi));
            return start.apply(this, args);
        };
    });
    await page.goto(route + '?roll=' + Buffer.from(roll).toString('base64url'));
    await expect(page.locator('canvas[data-drawn=true]')).toBeVisible();
    expect(await page.evaluate(() => window.rung)).toEqual([]);
    await crank(page, 1);
    await expect.poll(() => page.evaluate(() => window.rung)).toEqual(notes);
    await crank(page, -1);
    await expect.poll(() => page.evaluate(() => window.rung)).toEqual([...notes, ...reversed]);
    await expect(page.getByRole('button', {name: 'Play forward'})).toBeVisible();
});

test('punching a chord survives a shared window, a MIDI download and Undo', async ({page, context}) => {
    await page.goto(route + '?roll=' + Buffer.alloc(24).toString('base64url'));
    let c = page.getByRole('button', {name: 'C4, column 2', exact: true}),
        e = page.getByRole('button', {name: 'E4, column 2', exact: true});
    await expect(c).toBeVisible();
    await page.evaluate(() => {
        let score = document.querySelector('.pm-score');

        window.__pmElementMutations = 0;
        window.__pmE4Button         = document.querySelector('[aria-label="E4, column 2"]');
        window.__pmScoreObserver    = new MutationObserver(records => {
            for (let record of records) {
                for (let node of [...record.addedNodes, ...record.removedNodes]) {
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        window.__pmElementMutations++
                    }
                }
            }
        });
        window.__pmScoreObserver.observe(score, {childList: true, subtree: true})
    });
    await c.click();
    await c.press('ArrowUp');
    await expect(e).toBeFocused();
    expect(await e.getAttribute('tabindex')).toBe('0');
    await page.keyboard.press('Space');
    await expect(e).toHaveAttribute('aria-pressed', 'true');
    let domStability = await page.evaluate(() => {
        window.__pmScoreObserver.disconnect();
        let current = document.querySelector('[aria-label="E4, column 2"]');
        return {
            elementMutations: window.__pmElementMutations,
            focused         : document.activeElement === window.__pmE4Button,
            sameElement     : current !== null && current === window.__pmE4Button
        }
    });
    expect(domStability).toEqual({
        elementMutations: 0,
        focused         : true,
        sameElement     : true
    });
    let owner  = await page.locator('.paper-music-box').getAttribute('id'),
        worker = page.workers().find(entry => entry.url().includes('/worker/App'));
    // A second writer adds a high note through the same mounted config that the Neural Link can set.
    await worker.evaluate(id => {
        let player = Neo.getComponent(id),
            roll   = player.roll.slice();
        roll[17] = 128;
        player.set({roll});
    }, owner);
    await expect(page.getByRole('button', {name: 'G5, column 18', exact: true})).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    let destination = await page.getByRole('link', {name: /Share this roll/}).getAttribute('href'),
        fresh       = await context.newPage();
    await fresh.goto(destination);
    await expect(fresh.locator('.pm-punched')).toHaveCount(3);
    await expect(fresh.getByRole('button', {name: 'C4, column 2', exact: true})).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    await expect(fresh.getByRole('button', {name: 'E4, column 2', exact: true})).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    let pending = page.waitForEvent('download');
    await page.getByRole('link', {name: 'Download MIDI'}).click();
    let file = await pending;
    expect(file.suggestedFilename()).toBe('paper-music-box.mid');
    expect(readMidi(await readFile(await file.path()))).toEqual([
        [48, 60],
        [48, 64],
        [816, 79]
    ]);
    await page.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(page.locator('.pm-punched')).toHaveCount(2);
    await expect(fresh.locator('.pm-punched')).toHaveCount(3);
});

test('on a phone every bar has six reachable columns, and the motor can reverse and stop', async ({
    browser,
    baseURL
}) => {
    let context = await browser.newContext({
            baseURL,
            viewport: {width: 390, height: 844},
            hasTouch: true,
            isMobile: true
        }),
        page = await context.newPage();
    try {
        await page.goto(route);
        await expect(page.locator('canvas[data-drawn=true]')).toBeVisible();
        await crank(page, 1, true);
        await expect(page.locator('.pm-reading')).toContainText('09 / 24');
        await expect(page.locator('.pm-hole:visible')).toHaveCount(48);
        let fourthBar = page.getByRole('button', {name: 'Bar 4', exact: true});
        await fourthBar.tap();
        await expect(fourthBar).toHaveAttribute('aria-pressed', 'true');
        let last = page.getByRole('button', {name: 'G5, column 24', exact: true});
        await expect(last).toBeInViewport();
        await last.tap();
        await expect(last).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', {name: 'Play in reverse', exact: true}).tap();
        await expect
            .poll(() =>
                page.locator('paper-reeds').evaluate(el => JSON.parse(el.getAttribute('data-strikes')).length)
            )
            .toBeGreaterThan(1);
        await page.getByRole('button', {name: 'Pause reverse playback', exact: true}).tap();
        await expect(page.getByRole('button', {name: 'Play in reverse', exact: true})).toBeVisible();
        await page.getByRole('button', {name: 'Mute instrument'}).tap();
        await expect(page.locator('paper-reeds')).toHaveAttribute('data-muted', 'true');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    } finally {
        await context.close();
    }
});
