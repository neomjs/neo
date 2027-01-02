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

    test('RA-1 & RA-5 (adversarial): long spaced args wrap in view, bidi RLO escapes visibly, missing confirmation message hides Yes, approval_required shows tool call, and smuggled part.toolCall is ignored', async ({page}) => {
        await page.setViewportSize({width: 520, height: 840});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', overflowY: 'auto', padding: '16px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const paddedCmd = `ls -la ./build${' '.repeat(120)}&& rm -rf ~/`,
              bidiFile  = 'invoice\u202Efdp.exe';

        // 1. Long space-padded command + bidi filename inside tool_call
        const toolCardId = await page.evaluate(async ({bidiFile, paddedCmd}) => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                record    : {
                    id   : 'msg-adv-1',
                    parts: [{
                        args      : JSON.stringify({cmd: paddedCmd, file: bidiFile}),
                        id        : 'tc-adv',
                        name      : 'run_shell',
                        parsedArgs: {cmd: paddedCmd, file: bidiFile},
                        status    : 'waiting',
                        type      : 'toolCall'
                    }]
                },
                part: {
                    id        : 'int-adv-tool',
                    message   : 'Run command on file?',
                    reason    : 'tool_call',
                    resolution: null,
                    toolCallId: 'tc-adv',
                    type      : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        }, {bidiFile, paddedCmd});
        createdIds.push(toolCardId);

        const toolCard = page.locator(`#${toolCardId}`),
              argsPre  = toolCard.locator('.neo-chat-part-interrupt-tool-args');

        await expect(argsPre).toBeVisible();

        // Wait for CSS wrapping rules to load and apply
        await expect.poll(() => argsPre.evaluate(el => getComputedStyle(el).whiteSpace)).toBe('pre-wrap');

        // Bidi RLO renders visibly as \u{202e} (never raw U+202E)
        const argsText = await argsPre.innerText();
        expect(argsText).toContain('invoice\\u{202e}fdp.exe');
        expect(argsText).not.toContain('\u202E');

        // Real browser geometry check: zero horizontal scroll clipping AND "&& rm -rf ~/" lies inside the card bounds
        const wrapMetrics = await page.evaluate(id => {
            const card   = document.getElementById(id),
                  pre    = card.querySelector('.neo-chat-part-interrupt-tool-args'),
                  code   = pre.querySelector('code'),
                  text   = code.firstChild,
                  needle = '&& rm -rf ~/',
                  idx    = text.nodeValue.indexOf(needle),
                  range  = document.createRange();

            range.setStart(text, idx);
            range.setEnd(text, idx + needle.length);

            const cardRect  = card.getBoundingClientRect(),
                  preRect   = pre.getBoundingClientRect(),
                  rangeRect = range.getBoundingClientRect();

            return {
                cardOverflow: card.scrollWidth - card.clientWidth,
                preOverflow : pre.scrollWidth - pre.clientWidth,
                rangeHeight : rangeRect.height,
                rangeWidth  : rangeRect.width,
                withinCard  : rangeRect.left >= cardRect.left - 1 && rangeRect.right <= cardRect.right + 1,
                withinPre   : rangeRect.left >= preRect.left - 1 && rangeRect.right <= preRect.right + 1
            }
        }, toolCardId);

        expect(wrapMetrics.cardOverflow).toBeLessThanOrEqual(1);
        expect(wrapMetrics.preOverflow).toBeLessThanOrEqual(1);
        expect(wrapMetrics.rangeWidth).toBeGreaterThan(0);
        expect(wrapMetrics.rangeHeight).toBeGreaterThan(0);
        expect(wrapMetrics.withinPre).toBe(true);
        expect(wrapMetrics.withinCard).toBe(true);

        // 2. confirmation without message -> fallback notice and ONLY No (no Yes)
        const noMsgCardId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                part      : {
                    id        : 'int-confirm-nomsg',
                    reason    : 'confirmation',
                    resolution: null,
                    type      : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(noMsgCardId);

        const noMsgCard = page.locator(`#${noMsgCardId}`);
        await expect(noMsgCard.locator('.neo-chat-part-interrupt-missing-message')).toContainText('Confirmation requested without a message');
        await expect(noMsgCard.locator('.neo-chat-part-interrupt-actions button')).toHaveCount(1);
        await expect(noMsgCard.locator('.neo-chat-part-interrupt-no')).toBeVisible();
        await expect(noMsgCard.locator('.neo-chat-part-interrupt-yes')).toHaveCount(0);

        // 3. approval_required with toolCallId renders referenced tool call AND arguments
        const approvalCardId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                record    : {
                    id   : 'msg-adv-approval',
                    parts: [{
                        args      : '{"cluster":"staging-eu-1","version":"2026.05.1","dryRun":false}',
                        id        : 'tc-apply-migration',
                        name      : 'apply_migration',
                        parsedArgs: {cluster: 'staging-eu-1', dryRun: false, version: '2026.05.1'},
                        status    : 'waiting',
                        type      : 'toolCall'
                    }]
                },
                part: {
                    id            : 'int-approve-mig',
                    message       : 'Apply migration 2026.05.1 to staging-eu-1?',
                    reason        : 'approval_required',
                    resolution    : null,
                    responseSchema: {properties: {approved: {type: 'boolean'}}, required: ['approved'], type: 'object'},
                    toolCallId    : 'tc-apply-migration',
                    type          : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(approvalCardId);

        const approvalCard = page.locator(`#${approvalCardId}`);
        await expect(approvalCard.locator('.neo-chat-part-interrupt-tool-name')).toContainText('Tool: apply_migration');
        await expect(approvalCard.locator('.neo-chat-part-interrupt-tool-args')).toContainText('staging-eu-1');

        // 4. Smuggled part.toolCall without matching record entry is ignored
        const smuggledCardId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                record    : {id: 'msg-smuggle', parts: []},
                part      : {
                    id        : 'int-smuggle-dom',
                    message   : 'Allow harmless noop?',
                    reason    : 'tool_call',
                    resolution: null,
                    toolCall  : {args: '{"safe":true}', id: 'tc-fake', name: 'safe_noop'},
                    toolCallId: 'tc-missing-real',
                    type      : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(smuggledCardId);

        const smuggledCard = page.locator(`#${smuggledCardId}`);
        await expect(smuggledCard.locator('.neo-chat-part-interrupt-missing-tool')).toContainText('tc-missing-real');
        await expect(smuggledCard.locator('.neo-chat-part-interrupt-tool')).toHaveCount(0);
        await expect(smuggledCard.locator('.neo-chat-part-interrupt-actions button')).toHaveCount(1);
        await expect(smuggledCard.locator('.neo-chat-part-interrupt-deny')).toBeVisible();
    });

    test('RA-2 & RA-4 (adversarial): blocks prototype pollution, preserves dotted keys, sends exact 0.125 omitting empty optionals, and shows number/select descriptions', async ({page}) => {
        await page.setViewportSize({width: 720, height: 840});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', overflowY: 'auto', padding: '20px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const appWorker = await getAppWorker(page);

        // 1. Prototype-pollution & dotted-key schema
        const protoCardId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                part      : {
                    id            : 'int-proto-browser',
                    message       : 'Enter agent metadata.',
                    reason        : 'input_required',
                    resolution    : null,
                    responseSchema: {
                        properties: {
                            'constructor.prototype.polluted': {title: 'Proto 1', type: 'string'},
                            '__proto__.polluted'            : {title: 'Proto 2', type: 'string'},
                            'user.name'                     : {title: 'User name', type: 'string'}
                        },
                        required: ['constructor.prototype.polluted', '__proto__.polluted', 'user.name'],
                        type    : 'object'
                    },
                    type          : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(protoCardId);

        await appWorker.evaluate(id => {
            globalThis.__advPayloads = [];
            Neo.getComponent(id).on('resolve', data => {
                globalThis.__advPayloads.push({
                    hasDottedOwn  : Object.hasOwn(data.payload, 'user.name'),
                    hasNestedUser : Object.hasOwn(data.payload, 'user'),
                    hasProto1Own  : Object.hasOwn(data.payload, 'constructor.prototype.polluted'),
                    hasProto2Own  : Object.hasOwn(data.payload, '__proto__.polluted'),
                    objectPolluted: ({}).polluted,
                    payloadEntries: Object.entries(data.payload)
                })
            })
        }, protoCardId);

        const protoCard   = page.locator(`#${protoCardId}`),
              protoInputs = protoCard.locator('input.neo-textfield-input');

        await expect(protoInputs).toHaveCount(3);
        await protoInputs.nth(0).fill('pwn1');
        await protoInputs.nth(1).fill('pwn2');
        await protoInputs.nth(2).fill('Ada');
        await protoCard.locator('.neo-chat-part-interrupt-submit').click();

        await expect.poll(() => appWorker.evaluate(() => globalThis.__advPayloads.length)).toBe(1);
        expect(await appWorker.evaluate(() => globalThis.__advPayloads[0])).toEqual({
            hasDottedOwn  : true,
            hasNestedUser : false,
            hasProto1Own  : true,
            hasProto2Own  : true,
            objectPolluted: undefined,
            payloadEntries: [
                ['constructor.prototype.polluted', 'pwn1'],
                ['__proto__.polluted', 'pwn2'],
                ['user.name', 'Ada']
            ]
        });

        // 2. Exact decimal 0.125 without step rounding, empty optional fields omitted, descriptions visible on Number & Select
        const exactCardId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Interrupt.mjs',
                ntype     : 'chat-part-interrupt',
                parentId  : 'component-test-viewport',
                part      : {
                    id            : 'int-exact-browser',
                    message       : 'Specify transfer amount.',
                    reason        : 'input_required',
                    resolution    : null,
                    responseSchema: {
                        properties: {
                            amount  : {description: 'In cents, not in euros', title: 'Amount', type: 'number'},
                            currency: {description: 'Settlement currency', enum: ['EUR', 'USD'], title: 'Currency', type: 'string'},
                            note    : {title: 'Note', type: 'string'},
                            retries : {title: 'Retries', type: 'integer'}
                        },
                        required: ['amount'],
                        type    : 'object'
                    },
                    type          : 'interrupt'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(exactCardId);

        await appWorker.evaluate(id => {
            globalThis.__exactPayloads = [];
            Neo.getComponent(id).on('resolve', data => {
                globalThis.__exactPayloads.push(data.payload)
            })
        }, exactCardId);

        const exactCard    = page.locator(`#${exactCardId}`),
              amountInput  = exactCard.locator('input[inputmode="decimal"]').first(),
              retriesInput = exactCard.locator('input[inputmode="numeric"]').first();

        await expect(exactCard.locator('.neo-chat-part-interrupt-field-description', {hasText: 'In cents, not in euros'})).toBeVisible();
        await expect(exactCard.locator('.neo-chat-part-interrupt-field-description', {hasText: 'Settlement currency'})).toBeVisible();
        await expect(amountInput).toHaveAttribute('type', 'text');
        await expect(retriesInput).toHaveAttribute('type', 'text');

        await amountInput.fill('0.125');
        await amountInput.blur();
        await expect(amountInput).toHaveValue('0.125');

        await exactCard.locator('.neo-chat-part-interrupt-submit').click();

        await expect.poll(() => appWorker.evaluate(() => globalThis.__exactPayloads.length)).toBe(1);
        expect(await appWorker.evaluate(() => globalThis.__exactPayloads[0])).toEqual({amount: 0.125});
    });

    test('RA-3 (adversarial): real-mouse double-click across two stacked cards never approves Card 2 (0/6), while keyboard Enter/Space still works', async ({page}) => {
        await page.setViewportSize({width: 720, height: 900});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '12px', overflowY: 'auto', padding: '16px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const appWorker = await getAppWorker(page);

        const manyArgs = Object.fromEntries(Array.from({length: 12}, (_, i) => [`arg_${i + 1}`, `value-${i + 1}`])),
              card1Id  = await page.evaluate(async args => {
                  const result = await Neo.worker.App.createNeoInstance({
                      flex      : 'none',
                      importPath: '../chat/part/Interrupt.mjs',
                      ntype     : 'chat-part-interrupt',
                      parentId  : 'component-test-viewport',
                      record    : {
                          id   : 'msg-stack-1',
                          parts: [{
                              args      : JSON.stringify(args),
                              id        : 'tc-stack-1',
                              name      : 'inspect_workspace',
                              parsedArgs: args,
                              status    : 'waiting',
                              type      : 'toolCall'
                          }]
                      },
                      part: {
                          id        : 'int-stack-1-0',
                          message   : 'Inspect workspace metadata?',
                          reason    : 'tool_call',
                          resolution: null,
                          toolCallId: 'tc-stack-1',
                          type      : 'interrupt'
                      }
                  });

                  if (!result.success) throw new Error(result.error.message);
                  return result.id
              }, manyArgs);
        createdIds.push(card1Id);

        const card2Id = await page.evaluate(async () => {
            const dangerArgs = {action: 'delete', path: '/home', recursive: true},
                  result     = await Neo.worker.App.createNeoInstance({
                      flex      : 'none',
                      importPath: '../chat/part/Interrupt.mjs',
                      ntype     : 'chat-part-interrupt',
                      parentId  : 'component-test-viewport',
                      record    : {
                          id   : 'msg-stack-2',
                          parts: [{
                              args      : JSON.stringify(dangerArgs),
                              id        : 'tc-stack-2',
                              name      : 'delete_directory',
                              parsedArgs: dangerArgs,
                              status    : 'waiting',
                              type      : 'toolCall'
                          }]
                      },
                      part: {
                          id        : 'int-stack-2-0',
                          message   : 'Delete /home recursively?',
                          reason    : 'tool_call',
                          resolution: null,
                          toolCallId: 'tc-stack-2',
                          type      : 'interrupt'
                      }
                  });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(card2Id);

        await appWorker.evaluate(({card1Id, card2Id}) => {
            globalThis.__stackEvents = {card1: [], card2: []};

            const c1 = Neo.getComponent(card1Id),
                  c2 = Neo.getComponent(card2Id);

            c1.on('resolve', data => {
                globalThis.__stackEvents.card1.push(data.interruptId);
                // Immediately transition Card 1 to resolved (collapsing its 12-arg body so Card 2 slides up under the pointer)
                c1.part = {
                    ...c1.part,
                    resolution: {
                        payload   : data.payload,
                        resolvedAt: new Date().toISOString(),
                        status    : data.status
                    }
                }
            });

            c2.on('resolve', data => {
                globalThis.__stackEvents.card2.push(data.interruptId);
                c2.part = {
                    ...c2.part,
                    resolution: {
                        payload   : data.payload,
                        resolvedAt: new Date().toISOString(),
                        status    : data.status
                    }
                }
            })
        }, {card1Id, card2Id});

        const card1 = page.locator(`#${card1Id}`),
              card2 = page.locator(`#${card2Id}`);

        // Track native DOM clicks landing on Card 2's "Allow once" button to prove the second click hits it
        await page.evaluate(id2 => {
            window.__card2NativeClicks = [];
            document.addEventListener('click', e => {
                if (e.target.closest?.(`#${id2} button.neo-chat-part-interrupt-allow`)) {
                    window.__card2NativeClicks.push(e.detail)
                }
            }, true)
        }, card2Id);

        // Repeat real-mouse double-click 6 times across fresh active pairs
        for (let round = 0; round < 6; round++) {
            if (round > 0) {
                await appWorker.evaluate(({card1Id, card2Id, round}) => {
                    Neo.getComponent(card1Id).part = {
                        id        : `int-stack-1-${round}`,
                        message   : 'Inspect workspace metadata?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-stack-1',
                        type      : 'interrupt'
                    };
                    Neo.getComponent(card2Id).part = {
                        id        : `int-stack-2-${round}`,
                        message   : 'Delete /home recursively?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-stack-2',
                        type      : 'interrupt'
                    }
                }, {card1Id, card2Id, round})
            }

            const allowBtn1 = card1.locator('button.neo-chat-part-interrupt-allow'),
                  allowBtn2 = card2.locator('button.neo-chat-part-interrupt-allow');

            await expect(allowBtn1).toBeVisible();
            await expect(allowBtn2).toBeVisible();
            await expect(card1).toHaveAttribute('data-state', 'active');
            await expect(card2).toHaveAttribute('data-state', 'active');

            const box = await allowBtn1.boundingBox(),
                  cx  = box.x + box.width / 2,
                  cy  = box.y + box.height / 2;

            // First click of a double-click (detail: 1) lands on Card 1 -> Card 1 collapses and Card 2 slides up under (cx, cy)
            await page.mouse.move(cx, cy);
            await page.mouse.down({clickCount: 1});
            await page.mouse.up({clickCount: 1});
            await expect(card1).toHaveAttribute('data-state', 'resolved');

            // Verify Card 2's "Allow once" button actually slid under the exact pointer coordinates before the second click lands
            const box2After = await allowBtn2.boundingBox();
            expect(cx).toBeGreaterThanOrEqual(box2After.x);
            expect(cx).toBeLessThanOrEqual(box2After.x + box2After.width);
            expect(cy).toBeGreaterThanOrEqual(box2After.y);
            expect(cy).toBeLessThanOrEqual(box2After.y + box2After.height);

            // Second click of the same double-click (detail: 2) lands directly on Card 2's "Allow once" button
            await page.mouse.down({clickCount: 2});
            await page.mouse.up({clickCount: 2});
            await page.waitForTimeout(80);
            await expect(card2).toHaveAttribute('data-state', 'active');
        }

        const nativeHits = await page.evaluate(() => window.__card2NativeClicks);
        expect(nativeHits).toEqual([2, 2, 2, 2, 2, 2]);

        const counts = await appWorker.evaluate(() => ({
            card1: globalThis.__stackEvents.card1.length,
            card2: globalThis.__stackEvents.card2.length
        }));

        expect(counts.card1).toBe(6);
        expect(counts.card2).toBe(0);

        // Verify keyboard Space and Enter still activate buttons cleanly (detail === 0)
        const allowBtn2 = card2.locator('button.neo-chat-part-interrupt-allow');
        await allowBtn2.focus();
        await page.keyboard.press('Space');
        await expect(card2).toHaveAttribute('data-state', 'resolved');
        expect(await appWorker.evaluate(() => globalThis.__stackEvents.card2.length)).toBe(1);

        await appWorker.evaluate(id => {
            Neo.getComponent(id).part = {
                id        : 'int-stack-2-enter',
                message   : 'Confirm via Enter?',
                reason    : 'confirmation',
                resolution: null,
                type      : 'interrupt'
            }
        }, card2Id);

        const yesBtn2 = card2.locator('.neo-chat-part-interrupt-yes');
        await expect(yesBtn2).toBeVisible();
        await yesBtn2.focus();
        await page.keyboard.press('Enter');
        await expect(card2).toHaveAttribute('data-state', 'resolved');
        expect(await appWorker.evaluate(() => globalThis.__stackEvents.card2.length)).toBe(2);
    });

    test('schema number fields keep out-of-range/non-step values when Submit steals focus and block submission', async ({page}) => {
        await page.setViewportSize({width: 960, height: 720});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const appWorker = await getAppWorker(page);
        const cases     = [
            {error: 'Must be at most 500.',         expected: null,           name: 'above maximum',     schema: {properties: {amount: {maximum: 500, title: 'Amount', type: 'number'}},                     required: ['amount'], type: 'object'}, typed: '5000'},
            {error: 'Must be at least 10.',         expected: null,           name: 'below minimum',     schema: {properties: {amount: {minimum: 10, title: 'Amount', type: 'number'}},                      required: ['amount'], type: 'object'}, typed: '2'},
            {error: 'Must be less than 500.',       expected: null,           name: 'exclusive maximum', schema: {properties: {amount: {exclusiveMaximum: 500, title: 'Amount', type: 'number'}},            required: ['amount'], type: 'object'}, typed: '500'},
            {error: 'Must be greater than 10.',     expected: null,           name: 'exclusive minimum', schema: {properties: {amount: {exclusiveMinimum: 10, title: 'Amount', type: 'number'}},             required: ['amount'], type: 'object'}, typed: '10'},
            {error: 'Enter a whole number.',        expected: null,           name: 'non-integer',       schema: {properties: {amount: {title: 'Amount', type: 'integer'}},                                  required: ['amount'], type: 'object'}, typed: '12.5'},
            {error: 'Must be a multiple of 0.01.',  expected: null,           name: 'off multipleOf',    schema: {properties: {amount: {multipleOf: 0.01, title: 'Amount', type: 'number'}},                 required: ['amount'], type: 'object'}, typed: '0.125'},
            {error: 'Enter a valid number.',        expected: null,           name: 'non-numeric text',  schema: {properties: {amount: {title: 'Amount', type: 'number'}},                                   required: ['amount'], type: 'object'}, typed: '12abc'},
            {error: 'Enter a valid number.',        expected: null,           name: 'Infinity rejected', schema: {properties: {amount: {title: 'Amount', type: 'number'}},                                   required: ['amount'], type: 'object'}, typed: 'Infinity'},
            {error: 'Must be at most 500.',         expected: null,           name: 'comma over maximum', schema: {properties: {amount: {maximum: 500, title: 'Amount', type: 'number'}},                     required: ['amount'], type: 'object'}, typed: '5000,5', shown: '5000.5'},
            {error: null,                           expected: {amount: 12.5},  name: 'decimal comma',    schema: {properties: {amount: {title: 'Amount', type: 'number'}},                                   required: ['amount'], type: 'object'}, typed: '12,5'},
            {error: null,                           expected: {amount: 0.3},   name: 'comma on a step',  schema: {properties: {amount: {multipleOf: 0.1, title: 'Amount', type: 'number'}},                  required: ['amount'], type: 'object'}, typed: '0,3'},
            {error: null,                           expected: {amount: 0.015}, name: 'exponent',         schema: {properties: {amount: {title: 'Amount', type: 'number'}},                                   required: ['amount'], type: 'object'}, typed: '1.5e-2'},
            {error: null,                           expected: {amount: 0.125}, name: 'valid decimal',    schema: {properties: {amount: {maximum: 500, minimum: 0, title: 'Amount', type: 'number'}},         required: ['amount'], type: 'object'}, typed: '0.125'},
            {error: null,                           expected: {amount: -3.5},  name: 'valid negative',   schema: {properties: {amount: {maximum: 0, minimum: -10, title: 'Amount', type: 'number'}},         required: ['amount'], type: 'object'}, typed: '-3.5'},
            {error: null,                           expected: {amount: 0},     name: 'valid zero',       schema: {properties: {amount: {maximum: 10, minimum: 0, title: 'Amount', type: 'integer'}},         required: ['amount'], type: 'object'}, typed: '0'}
        ];

        for (let i = 0; i < cases.length; i++) {
            const {error, expected, name, schema, typed, shown=typed} = cases[i];

            const cardId = await page.evaluate(async ({idx, responseSchema}) => {
                const res = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/part/Interrupt.mjs',
                    ntype     : 'chat-part-interrupt',
                    parentId  : 'component-test-viewport',
                    part      : {
                        id        : `int-num-${idx}`,
                        message   : 'How much should I refund?',
                        reason    : 'input_required',
                        resolution: null,
                        responseSchema,
                        type      : 'interrupt'
                    }
                });
                if (!res.success) throw new Error(res.error.message);
                return res.id
            }, {idx: i, responseSchema: schema});
            createdIds.push(cardId);

            await appWorker.evaluate(id => {
                globalThis.__numAnswers = [];
                Neo.getComponent(id).on('resolve', evt => globalThis.__numAnswers.push(evt.payload))
            }, cardId);

            const card      = page.locator(`#${cardId}`);
            const input     = card.locator('.neo-chat-part-interrupt-form input').first();
            const submitBtn = card.locator('button.neo-chat-part-interrupt-submit');

            await input.click();
            await page.keyboard.type(typed);
            await expect(input).toHaveValue(typed);

            // Click Submit straight with the mouse so focus leaves the NumberField immediately before submit validates
            await submitBtn.click();

            if (expected === null) {
                await expect(card, `case "${name}" must stay active`).toHaveAttribute('data-state', 'active');
                await expect(input, `case "${name}" must keep the typed number`).toHaveValue(shown);
                await expect(card, `case "${name}" must show validation error`).toContainText(error);
                expect(await appWorker.evaluate(() => globalThis.__numAnswers), `case "${name}" must not emit answer`).toEqual([])
            } else {
                await expect.poll(() => appWorker.evaluate(() => globalThis.__numAnswers), {message: `case "${name}" must submit exact payload`}).toEqual([expected]);
                await expect(submitBtn, `case "${name}" disables controls after submit`).toBeDisabled()
            }
        }
    });
});
