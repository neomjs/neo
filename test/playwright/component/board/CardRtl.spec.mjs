import {test, expect} from '@playwright/test';

const CARD = '[id="board-card-rtl-board__card__rtl-card"]';

for (const direction of ['ltr', 'rtl']) {
    test(`board card inline edges follow ${direction.toUpperCase()} direction`, async ({page}) => {
        await page.goto('/test/playwright/component/apps/board-card-rtl/index.html');
        const card = page.locator(CARD);

        await expect(card).toBeVisible();
        await page.locator('html').evaluate((node, dir) => { node.dir = dir }, direction);
        await card.evaluate(node => node.classList.add('neo-selected'));
        await expect(card).toHaveClass(/neo-board-card-overdue/);
        await card.hover();

        const geometry = await card.evaluate(node => {
            const rect = element => {
                const {left, right, width} = element.getBoundingClientRect();
                return {left, right, width}
            };
            const style = selector => getComputedStyle(node.querySelector(selector));
            const due   = node.querySelector('.neo-board-card-due-date'),
                  avatars = node.querySelector('.neo-board-card-avatars'),
                  title = node.querySelector('.neo-board-card-title'),
                  button = node.querySelector('.neo-board-card-menu-button'),
                  cardRect = node.getBoundingClientRect(),
                  buttonRect = button.getBoundingClientRect(),
                  cardStyle = getComputedStyle(node),
                  titleRect = title.getBoundingClientRect();

            const stack = document.createElement('div');
            stack.className = 'neo-board-stack';
            Object.assign(stack.style, {height: '80px', width: '120px'});
            const count = document.createElement('span');
            count.className = 'neo-board-stack-count';
            count.textContent = '2';
            stack.append(count);
            document.body.append(stack);
            const stackRect  = stack.getBoundingClientRect(),
                  countRect  = count.getBoundingClientRect(),
                  stackCount = {
                      insetEnd: getComputedStyle(count).insetInlineEnd,
                      endGap  : getComputedStyle(stack).direction === 'rtl'
                          ? stackRect.left - countRect.left
                          : countRect.right - stackRect.right
                  };
            stack.remove();

            const accentColor = getComputedStyle(node).borderInlineStartColor;
            node.parentElement.classList.add('neo-dragproxy');
            const dragProxyAccentColor = getComputedStyle(node).borderInlineStartColor;
            node.parentElement.classList.remove('neo-dragproxy');

            return {
                accentColor,
                dragProxyAccentColor,
                accentWidth : getComputedStyle(node).borderInlineStartWidth,
                buttonEndGap: getComputedStyle(node).direction === 'rtl'
                    ? buttonRect.left - cardRect.left
                    : cardRect.right - buttonRect.right,
                buttonInsetEnd: getComputedStyle(button).insetInlineEnd,
                title         : {
                    paddingEnd    : style('.neo-board-card-title').paddingInlineEnd,
                    paddingStart  : style('.neo-board-card-title').paddingInlineStart,
                    inlineStartGap: cardStyle.direction === 'rtl' ? cardRect.right - titleRect.right : titleRect.left - cardRect.left
                },
                dueAccentWidth    : getComputedStyle(due).borderInlineStartWidth,
                dueRect           : rect(due),
                avatarsRect       : rect(avatars),
                avatarsMarginStart: getComputedStyle(avatars).marginInlineStart,
                isSelected        : node.classList.contains('neo-selected'),
                isOverdue         : node.classList.contains('neo-board-card-overdue'),
                stackCount,
                cardStart         : getComputedStyle(node).direction === 'rtl' ? cardRect.right : cardRect.left,
                slot              : (() => {
                    const clone = node.cloneNode(false);
                    clone.classList.add('neo-board-card-slot');
                    node.parentElement.append(clone);
                    const pseudo = getComputedStyle(clone, '::after');
                    const result = {left: pseudo.left, right: pseudo.right};
                    clone.remove();
                    return result
                })()
            }
        });

        expect(geometry.buttonInsetEnd).toBe('8px');
        expect(geometry.buttonEndGap).toBeCloseTo(9, 0); // 8px inset plus the 1px inline-end card border
        expect(geometry.title.paddingEnd).toBe('22px');
        expect(geometry.title.paddingStart).toBe('0px');
        expect(geometry.title.inlineStartGap).toBe(15);
        expect(geometry.accentWidth).toBe('3px');
        expect(geometry.accentColor).toBe('rgb(220, 38, 38)');
        expect(geometry.dragProxyAccentColor).toBe('rgb(220, 38, 38)');
        expect(geometry.isSelected).toBe(true);
        expect(geometry.isOverdue).toBe(true);
        expect(geometry.dueAccentWidth).toBe('3px');
        expect(geometry.stackCount.insetEnd).toBe('-10px');
        expect(geometry.stackCount.endGap).toBeCloseTo(10, 0);
        expect(parseFloat(geometry.avatarsMarginStart)).toBeGreaterThan(0);
        expect(geometry.slot.left).toBe(direction === 'rtl' ? '-1px' : '-3px');
        expect(geometry.slot.right).toBe(direction === 'rtl' ? '-3px' : '-1px');
        if (direction === 'rtl') {
            expect(geometry.avatarsRect.right).toBeLessThan(geometry.dueRect.left)
        } else {
            expect(geometry.avatarsRect.left).toBeGreaterThan(geometry.dueRect.right)
        }

        await card.locator('.neo-board-card-title').dblclick();
        const editor = card.locator('.neo-board-card-inline-editor');
        await expect(editor).toBeVisible();
        await expect(editor).toHaveCSS('padding-inline-end', '22px');
        await expect(editor).toHaveCSS('margin-inline-start', '-5px');
        await page.keyboard.press('Escape');
    });
}
