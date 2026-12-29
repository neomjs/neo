import {test, expect} from '@playwright/test';

let createdIds = [];

test.beforeEach(async ({page}) => {
    createdIds = [];
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});
});

test.afterEach(async ({page}) => {
    for (const id of createdIds.reverse()) {
        const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        expect(result.success).toBe(true)
    }
});

/**
 * Resolves the App worker handle for the mounted Playwright test page.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<import('@playwright/test').Worker>}
 */
async function getAppWorker(page) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
    return page.workers().find(worker => worker.url().includes('/worker/App'))
}

/**
 * Computes WCAG contrast ratios on the rendered light/dark DOM tree.
 * @param {import('@playwright/test').Page} page
 * @param {Object<String, String>} selectors
 * @returns {Promise<Object<String, Number>>}
 */
async function measureContrast(page, selectors) {
    return page.evaluate(targets => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d', {willReadFrequently: true});

        const parseColor = str => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = str;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
            return [r, g, b, a / 255]
        };
        const effectiveBg = node => {
            const layers = [];

            for (let cur = node; cur; cur = cur.parentElement) {
                const rgba = parseColor(getComputedStyle(cur).backgroundColor);
                layers.push(rgba);
                if (rgba[3] >= 1) break
            }

            let [r, g, b] = [255, 255, 255];

            for (let i = layers.length - 1; i >= 0; i--) {
                const [lr, lg, lb, la] = layers[i];
                r = lr * la + r * (1 - la);
                g = lg * la + g * (1 - la);
                b = lb * la + b * (1 - la)
            }

            return [r, g, b, 1]
        };
        const lum = ([r, g, b]) => {
            const ch = v => {
                v /= 255;
                return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
            };
            return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
        };
        const contrast = (fg, bg) => {
            const l1 = lum(fg), l2 = lum(bg);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
        };

        const out = {};

        for (const [key, selector] of Object.entries(targets)) {
            const el = document.querySelector(selector);
            const bg = effectiveBg(el);
            const fg = parseColor(getComputedStyle(el).color);
            out[key] = contrast(fg, bg)
        }

        return out
    }, selectors)
}

test.describe('Neo.chat.part.Interrupt browser contract', () => {
    test('AC-1 & AC-3: role="alert", preserves typing focus elsewhere, Tab reaches Deny before Allow, and quarantines hostile HTML', async ({page}) => {
        await page.setViewportSize({width: 960, height: 720});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        // Mount an external composer input and focus it before the interrupt appears
        const composerId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../form/field/Text.mjs',
                labelText : 'Composer',
                ntype     : 'textfield',
                parentId  : 'component-test-viewport',
                value     : 'Typing a message'
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(composerId);

        const composerInput = page.locator(`#${composerId} input.neo-textfield-input`);
        await composerInput.click();
        await expect(composerInput).toBeFocused();

        const hostileText = '<img src=x onerror="window.__interruptXss=true"><button type="button">Fake Allow</button>';

        const interruptId = await page.evaluate(async message => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                record    : {
                    id   : 'msg-tool-1',
                    parts: [{
                        args      : '{"cluster":"staging-eu-1","version":"2026.05.1"}',
                        id        : 'tc-migrate',
                        name      : 'apply_migration',
                        parsedArgs: {cluster: 'staging-eu-1', version: '2026.05.1'},
                        status    : 'waiting',
                        type      : 'toolCall'
                    }]
                },
                part: {
                    id        : 'int-tool-1',
                    message,
                    reason    : 'tool_call',
                    resolution: null,
                    toolCallId: 'tc-migrate',
                    type      : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        }, hostileText);
        createdIds.push(interruptId);

        const card = page.locator(`#${interruptId}`);
        await expect(card).toBeVisible();
        await expect(card).toHaveAttribute('role', 'alert');

        // Focus MUST remain in the composer input (never stolen by the interrupt card)
        await expect(composerInput).toBeFocused();
        await page.keyboard.type(' still here');
        await expect(composerInput).toHaveValue('Typing a message still here');

        // Anti-spoofing & XSS check: no img/button created inside the prompt frame, text rendered literally
        const xssTriggered = await page.evaluate(() => Boolean(window.__interruptXss));
        expect(xssTriggered).toBe(false);
        await expect(card.locator('.neo-chat-part-interrupt-prompt img')).toHaveCount(0);
        await expect(card.locator('.neo-chat-part-interrupt-prompt button')).toHaveCount(0);
        await expect(card.locator('.neo-chat-part-interrupt-prompt-label')).toHaveText('Agent request');
        await expect(card.locator('.neo-chat-part-interrupt-prompt-text')).toHaveText(hostileText);

        // Every button inside the interrupt card (including SplitButton's main button) carries type="button"
        const buttonTypes = await card.locator('button').evaluateAll(btns => btns.map(b => b.getAttribute('type')));
        expect(buttonTypes).toEqual(['button', 'button', 'button']);

        // Tab from composer reaches Deny strictly BEFORE Allow once
        const denyBtn  = card.locator('.neo-chat-part-interrupt-deny'),
              allowBtn = card.locator('button.neo-chat-part-interrupt-allow');

        let reached = null;
        for (let i = 0; i < 6; i++) {
            await page.keyboard.press('Tab');
            const activeInfo = await page.evaluate(id => {
                const el = document.activeElement;
                if (!el || !document.getElementById(id)?.contains(el)) return null;
                return el.textContent.trim()
            }, interruptId);

            if (activeInfo) {
                reached = activeInfo;
                break
            }
        }

        expect(reached).toBe('Deny');
        await expect(denyBtn).toBeFocused();

        await page.keyboard.press('Tab');
        await expect(allowBtn).toBeFocused()
    });

    test('AC-2: Enter in a one-line form input never triggers Submit or Allow unless the button has focus', async ({page}) => {
        await page.setViewportSize({width: 820, height: 640});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const interruptId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                part      : {
                    id        : 'int-enter-1',
                    message   : 'Provide the release branch name.',
                    reason    : 'input_required',
                    resolution: null,
                    type      : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(interruptId);

        const appWorker = await getAppWorker(page);
        await appWorker.evaluate(id => {
            globalThis.__interruptResolveEvents = [];
            Neo.getComponent(id).on('resolve', data => {
                globalThis.__interruptResolveEvents.push({
                    interruptId: data.interruptId,
                    payload    : data.payload,
                    status     : data.status
                })
            })
        }, interruptId);

        const card      = page.locator(`#${interruptId}`),
              textInput = card.locator('input.neo-textfield-input'),
              submitBtn = card.locator('.neo-chat-part-interrupt-submit');

        await expect(card).toBeVisible();
        await expect(textInput).toBeVisible();

        // Actions container stands outside the <form>
        const actionsInsideForm = await page.evaluate(id => {
            const root    = document.getElementById(id),
                  actions = root.querySelector('.neo-chat-part-interrupt-actions');
            return Boolean(actions.closest('form'))
        }, interruptId);
        expect(actionsInsideForm).toBe(false);

        // Press Enter inside the one-line text input -> MUST NOT submit!
        await textInput.click();
        await textInput.fill('release/v14.3');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(150);

        expect(await appWorker.evaluate(() => globalThis.__interruptResolveEvents)).toEqual([]);

        // Focusing Submit and pressing Enter DOES submit with the typed text
        await submitBtn.focus();
        await page.keyboard.press('Enter');

        await expect.poll(() => appWorker.evaluate(() => globalThis.__interruptResolveEvents)).toEqual([{
            interruptId: 'int-enter-1',
            payload    : {text: 'release/v14.3'},
            status     : 'resolved'
        }])
    });

    test('AC-4, AC-5, AC-6 & AC-7: double-click lock, split menu, recycled answered immutability, live expiresAt, missing tool_call, and JSON error', async ({page}) => {
        await page.setViewportSize({width: 820, height: 720});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const interruptId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                record    : {
                    id   : 'msg-cycle',
                    parts: [{
                        args      : '{"env":"staging"}',
                        id        : 'tc-run',
                        name      : 'run_check',
                        parsedArgs: {env: 'staging'},
                        status    : 'waiting',
                        type      : 'toolCall'
                    }]
                },
                part: {
                    id        : 'int-dbl',
                    message   : 'Allow running check?',
                    reason    : 'tool_call',
                    resolution: null,
                    toolCallId: 'tc-run',
                    type      : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(interruptId);

        const appWorker = await getAppWorker(page);
        await appWorker.evaluate(id => {
            globalThis.__resolveLog = [];
            Neo.getComponent(id).on('resolve', data => {
                globalThis.__resolveLog.push({
                    interruptId: data.interruptId,
                    payload    : data.payload,
                    status     : data.status
                })
            })
        }, interruptId);

        const card = page.locator(`#${interruptId}`);

        // 1. Rapid double-click emits strictly ONE resolve event (AC-6)
        await card.locator('.neo-chat-part-interrupt-deny').dblclick();
        await page.waitForTimeout(150);
        expect(await appWorker.evaluate(() => globalThis.__resolveLog)).toEqual([{
            interruptId: 'int-dbl',
            payload    : {approved: false},
            status     : 'resolved'
        }]);

        // 2. Recycle to a new tool_call and open SplitButton menu -> "Allow for this conversation"
        await appWorker.evaluate(id => {
            const cmp = Neo.getComponent(id);
            cmp.part  = {
                id        : 'int-split-conv',
                message   : 'Allow for conversation?',
                reason    : 'tool_call',
                resolution: null,
                toolCallId: 'tc-run',
                type      : 'interrupt'
            }
        }, interruptId);

        const triggerBtn = card.locator('.neo-split-button .neo-trigger-button');
        await expect(triggerBtn).toBeVisible();
        await triggerBtn.click();

        const menuOption = page.locator('.neo-menu-list .neo-list-item', {hasText: 'Allow for this conversation'});
        await expect(menuOption).toBeVisible();
        await menuOption.click();

        await expect.poll(() => appWorker.evaluate(() => globalThis.__resolveLog.length)).toBe(2);
        expect(await appWorker.evaluate(() => globalThis.__resolveLog[1])).toEqual({
            interruptId: 'int-split-conv',
            payload    : {approved: true, scope: 'conversation'},
            status     : 'resolved'
        });

        // 3. Answered state + pooled row recycling back to answered card stays immutable (AC-4)
        await appWorker.evaluate(id => {
            const cmp = Neo.getComponent(id);
            globalThis.__answeredPart = {
                id        : 'int-answered-dom',
                message   : 'Allow for conversation?',
                reason    : 'tool_call',
                resolution: {
                    payload   : {approved: true, scope: 'conversation'},
                    resolvedAt: '2026-12-29T10:30:00.000Z',
                    status    : 'resolved'
                },
                toolCallId: 'tc-run',
                type      : 'interrupt'
            };
            cmp.part = globalThis.__answeredPart
        }, interruptId);

        await expect(card).toHaveAttribute('data-state', 'resolved');
        await expect(card.locator('.neo-chat-part-interrupt-resolution-label')).toHaveText('Allowed for this conversation');
        await expect(card.locator('time.neo-chat-part-interrupt-resolution-time')).toBeVisible();
        await expect(card.locator('.neo-chat-part-interrupt-actions button')).toHaveCount(0);

        // Recycle to an unanswered missing-tool card (AC-7) and verify ONLY Deny
        await appWorker.evaluate(id => {
            Neo.getComponent(id).part = {
                id        : 'int-missing-dom',
                message   : 'Run unknown tool?',
                reason    : 'tool_call',
                resolution: null,
                toolCallId: 'tc-missing-99',
                type      : 'interrupt'
            }
        }, interruptId);

        await expect(card.locator('.neo-chat-part-interrupt-missing-tool')).toContainText('tc-missing-99');
        await expect(card.locator('.neo-chat-part-interrupt-actions button')).toHaveCount(1);
        await expect(card.locator('.neo-chat-part-interrupt-deny')).toBeVisible();
        await expect(card.locator('.neo-chat-part-interrupt-allow')).toHaveCount(0);

        // Recycle back to answered card -> still resolved with zero action buttons
        await appWorker.evaluate(id => {
            Neo.getComponent(id).part = globalThis.__answeredPart
        }, interruptId);

        await expect(card).toHaveAttribute('data-state', 'resolved');
        await expect(card.locator('.neo-chat-part-interrupt-actions button')).toHaveCount(0);

        // 4. Live expiresAt wall-clock expiry transition while mounted (AC-5)
        await appWorker.evaluate(id => {
            Neo.getComponent(id).part = {
                expiresAt : new Date(Date.now() + 350).toISOString(),
                id        : 'int-live-browser-exp',
                message   : 'Respond within 350ms',
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            }
        }, interruptId);

        await expect(card).toHaveAttribute('data-state', 'active');
        await expect(card.locator('.neo-chat-part-interrupt-yes')).toBeVisible();

        // Do NOT click anything — card switches live at expiresAt
        await expect(card).toHaveAttribute('data-state', 'expired', {timeout: 3000});
        await expect(card.locator('.neo-chat-part-interrupt-expired-notice')).toBeVisible();
        await expect(card.locator('.neo-chat-part-interrupt-actions button')).toHaveCount(1);
        await expect(card.locator('.neo-chat-part-interrupt-continue')).toHaveText('Go on without it');

        await card.locator('.neo-chat-part-interrupt-continue').click();
        await expect.poll(() => appWorker.evaluate(() => globalThis.__resolveLog.length)).toBe(3);
        expect(await appWorker.evaluate(() => globalThis.__resolveLog[2])).toEqual({
            interruptId: 'int-live-browser-exp',
            status     : 'cancelled'
        });

        // 5. Complex JSON schema inline validation error then valid JSON submission
        await appWorker.evaluate(id => {
            Neo.getComponent(id).part = {
                id            : 'int-json-browser',
                message       : 'Provide structured deployment overrides.',
                reason        : 'input_required',
                resolution    : null,
                responseSchema: {
                    properties: {targets: {items: {type: 'string'}, type: 'array'}},
                    type      : 'object'
                },
                type          : 'interrupt'
            }
        }, interruptId);

        const jsonInput = card.locator('textarea.neo-textfield-input'),
              submitBtn = card.locator('.neo-chat-part-interrupt-submit');

        await jsonInput.fill('{bad');
        await submitBtn.click();
        await expect(card.locator('.neo-textfield-error')).toContainText('Enter valid JSON.');
        expect(await appWorker.evaluate(() => globalThis.__resolveLog.length)).toBe(3);

        await jsonInput.fill('{"targets":["eu-1"]}');
        await submitBtn.click();

        await expect.poll(() => appWorker.evaluate(() => globalThis.__resolveLog.length)).toBe(4);
        expect(await appWorker.evaluate(() => globalThis.__resolveLog[3])).toEqual({
            interruptId: 'int-json-browser',
            payload    : {targets: ['eu-1']},
            status     : 'resolved'
        })
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${theme}: WCAG AA contrast, reduced motion, and 390px phone zero horizontal overflow`, async ({page}) => {
            await page.setViewportSize({width: 390, height: 844});

            await page.evaluate(async activeTheme => {
                await Neo.worker.App.setConfigs({
                    id    : 'component-test-viewport',
                    layout: {align: 'stretch', ntype: 'vbox'},
                    style : {gap: '12px', overflowY: 'auto', padding: '12px'},
                    theme : activeTheme
                })
            }, theme);

            const toolCardId = await page.evaluate(async () => {
                const result = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/part/Interrupt.mjs',
                    ntype     : 'chat-part-interrupt',
                    parentId  : 'component-test-viewport',
                    record    : {
                        id   : 'msg-phone-1',
                        parts: [{
                            args      : '{"cluster":"staging-eu-1","version":"2026.05.1","dryRun":false}',
                            id        : 'tc-phone',
                            name      : 'apply_migration',
                            parsedArgs: {cluster: 'staging-eu-1', dryRun: false, version: '2026.05.1'},
                            status    : 'waiting',
                            type      : 'toolCall'
                        }]
                    },
                    part: {
                        id        : 'int-phone-tool',
                        message   : 'Approve applying migration 2026.05.1 to staging-eu-1?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-phone',
                        type      : 'interrupt'
                    }
                });

                if (!result.success) throw new Error(result.error.message);
                return result.id
            });
            createdIds.push(toolCardId);

            const resolvedCardId = await page.evaluate(async () => {
                const result = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/part/Interrupt.mjs',
                    ntype     : 'chat-part-interrupt',
                    parentId  : 'component-test-viewport',
                    part      : {
                        id        : 'int-phone-res',
                        message   : 'Confirm staging deployment?',
                        reason    : 'confirmation',
                        resolution: {
                            payload   : {approved: true},
                            resolvedAt: '2026-12-29T10:30:00.000Z',
                            status    : 'resolved'
                        },
                        type      : 'interrupt'
                    }
                });

                if (!result.success) throw new Error(result.error.message);
                return result.id
            });
            createdIds.push(resolvedCardId);

            await expect(page.locator(`#${toolCardId}`)).toBeVisible();
            await expect(page.locator(`#${resolvedCardId}`)).toBeVisible();

            // Wait for Interrupt.css + theme-base to apply
            await expect.poll(() => page.evaluate(id => {
                const el = document.getElementById(id);
                return el ? parseFloat(getComputedStyle(el).borderInlineStartWidth) : 0
            }, toolCardId)).toBeGreaterThanOrEqual(3);

            // Zero horizontal overflow at 390px phone width
            const overflow = await page.evaluate(([id1, id2]) => {
                const el1 = document.getElementById(id1),
                      el2 = document.getElementById(id2);

                return {
                    card1Overflow: el1.scrollWidth - el1.clientWidth,
                    card2Overflow: el2.scrollWidth - el2.clientWidth,
                    docOverflow  : document.documentElement.scrollWidth - document.documentElement.clientWidth
                }
            }, [toolCardId, resolvedCardId]);

            expect(overflow.docOverflow).toBeLessThanOrEqual(1);
            expect(overflow.card1Overflow).toBeLessThanOrEqual(1);
            expect(overflow.card2Overflow).toBeLessThanOrEqual(1);

            const ratios = await measureContrast(page, {
                heading        : `#${toolCardId} .neo-chat-part-interrupt-heading`,
                promptLabel    : `#${toolCardId} .neo-chat-part-interrupt-prompt-label`,
                promptText     : `#${toolCardId} .neo-chat-part-interrupt-prompt-text`,
                resolutionLabel: `#${resolvedCardId} .neo-chat-part-interrupt-resolution-label`,
                toolName       : `#${toolCardId} .neo-chat-part-interrupt-tool-name`
            });

            expect(ratios.heading).toBeGreaterThanOrEqual(4.5);
            expect(ratios.promptLabel).toBeGreaterThanOrEqual(4.5);
            expect(ratios.promptText).toBeGreaterThanOrEqual(4.5);
            expect(ratios.toolName).toBeGreaterThanOrEqual(4.5);
            expect(ratios.resolutionLabel).toBeGreaterThanOrEqual(4.5);

            // Reduced motion collapses card transitions to 0s
            await page.emulateMedia({reducedMotion: 'reduce'});

            const reduced = await page.evaluate(id => {
                const styles = getComputedStyle(document.getElementById(id));
                return {
                    durationToken     : styles.getPropertyValue('--neo-duration-fast').trim(),
                    transitionDuration: styles.transitionDuration
                }
            }, toolCardId);

            expect(reduced.durationToken).toBe('0ms');
            expect(reduced.transitionDuration.split(',').every(part => part.trim() === '0s')).toBe(true)
        })
    }
});
