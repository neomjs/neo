import {test, expect} from '@playwright/test';

test.describe('Neo.main.DomAccess direct style writes', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeAttached()
    });

    test('preserves custom property spelling across writes, priority changes and removal', async ({page}) => {
        const actual = await page.evaluate(() => {
            const id      = 'dom-access-style-probe',
                  element = document.createElement('div'),
                  {style} = element,
                  write   = values => Neo.main.DomAccess.setStyle({id, style: values}),
                  read    = key => [style.getPropertyValue(key), style.getPropertyPriority(key)];

            element.id = id;
            document.body.append(element);

            const result = write({'--brandTint': 'red', '--brand-tint': 'blue', backgroundColor: 'white'}),
                  first  = [read('--brandTint'), read('--brand-tint'), read('background-color')];

            write({'--brandTint': 'green !important', backgroundColor: 'black !important'});
            const important = [read('--brandTint'), read('--brand-tint'), read('background-color')];

            write({'--brandTint': null});
            const cleared = [read('--brandTint'), read('--brand-tint')];

            element.remove();
            return {result, first, important, cleared}
        });

        expect(actual).toEqual({
            result   : {id: 'dom-access-style-probe'},
            first    : [['red', ''], ['blue', ''], ['white', '']],
            important: [['green', 'important'], ['blue', ''], ['black', 'important']],
            cleared  : [['', ''], ['blue', '']]
        })
    });

    test('clears the document body cursor as the drag caller does', async ({page}) => {
        const actual = await page.evaluate(() => {
            const id = 'document.body';
            Neo.main.DomAccess.setStyle({id, style: {cursor: 'grabbing'}});
            const before = document.body.style.cursor,
                  result = Neo.main.DomAccess.setStyle({id, style: {cursor: null}});

            return {before, result, after: document.body.style.cursor}
        });

        expect(actual).toEqual({before: 'grabbing', result: {id: 'document.body'}, after: ''})
    })
});
