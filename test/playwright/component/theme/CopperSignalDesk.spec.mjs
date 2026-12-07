import {expect, test} from '@playwright/test';

const route     = '/examples/theme/copperSignalDesk/index.html',
      wakeDraft = 'Keep the wake crest. Leave the railing click in its own cue.',
      wakeSaved = 'The wake builds slowly. Keep the crest and leave space for the fade.',
      windDraft = 'Leave the wind as a separate draft.',
      windSaved = 'Low wind and a steady wash. Keep this as the opening bed.';

test.describe('Copper Signal Desk', () => {
    for (const [initial, next, width, height] of [['light', 'dark', 1440, 900], ['dark', 'light', 430, 932]]) {
        test(`keeps cue drafts and editor selection through the ${initial} scheme at ${width}px`, async ({page}) => {
            await page.setViewportSize({width, height});
            await page.goto(route + '?theme=neo-theme-sophie-' + initial);

            const view  = page.locator('.signal-desk'),
                  notes = view.getByRole('textbox', {name: 'Notes'}),
                  save  = view.getByRole('button', {name: 'Save note'}),
                  wake  = view.getByRole('button', {name: /Passing wake/}),
                  wind  = view.getByRole('button', {name: /Wind bed/});

            await expect(view).toHaveClass(new RegExp(`\\bneo-theme-sophie-${initial}\\b`));
            await expect(view.getByRole('img', {name: /Passing wake selected/})).toBeVisible();
            await expect(notes).toHaveValue(wakeSaved);
            await expect(save).toBeDisabled();
            await expectGeometry(view);

            await notes.fill(wakeDraft);
            await expect(notes).toHaveValue(wakeDraft);
            await expect(save).toBeEnabled();
            await wind.focus();
            await page.keyboard.press('Enter');
            await expect(view.getByRole('heading', {name: 'Wind bed'})).toBeVisible();
            await expect(notes).toHaveValue(windSaved);
            await expect(save).toBeDisabled();
            await notes.fill(windDraft);
            await expect(notes).toHaveValue(windDraft);
            await expect(save).toBeEnabled();

            await wake.click();
            await expect(notes).toHaveValue(wakeDraft);
            await notes.evaluate(input => {
                window.signalOriginalEditor = input;
                input.setSelectionRange(5, 14)
            });

            const scheme = view.getByRole('button', {name: next === 'light' ? 'Light' : 'Dark', exact: true});
            await scheme.focus();
            await page.keyboard.press('Enter');
            await expect(view).toHaveClass(new RegExp(`\\bneo-theme-sophie-${next}\\b`));
            await expect(scheme).toBeFocused();
            await expect(notes).toHaveValue(wakeDraft);
            expect(await notes.evaluate(input => ({
                sameInput: input === window.signalOriginalEditor,
                range    : [input.selectionStart, input.selectionEnd]
            }))).toEqual({sameInput: true, range: [5, 14]});
            await expect(view.getByRole('img', {name: /Passing wake selected/})).toBeVisible();
            await expectGeometry(view);

            await save.click();
            await expect(save).toBeDisabled();
            await wind.click();
            await expect(notes).toHaveValue(windDraft);
            await expect(save).toBeEnabled();
            await wake.click();
            await expect(notes).toHaveValue(wakeDraft);
            await expect(save).toBeDisabled()
        })
    }
});

async function expectGeometry(view) {
    const {aligned, cues, overflow} = await view.evaluate(root => {
        const range  = root.querySelector('.signal-wave-range').getBoundingClientRect(),
              active = [...root.querySelectorAll('.signal-wave-bar-active')],
              cues   = [...root.querySelectorAll('.signal-cue-row')].map(row => {
                  const bounds = row.getBoundingClientRect(),
                        button = row.querySelector('.signal-cue-button').getBoundingClientRect(),
                        time   = row.querySelector('.signal-cue-time').getBoundingClientRect();

                  return {
                      fitsRow  : button.left >= bounds.left - 0.5 && button.right <= bounds.right + 0.5,
                      timeInset: Math.min(time.top - button.top, button.bottom - time.bottom)
                  }
              });

        return {
            aligned: active.length > 0 && active.every(bar => {
                const box = bar.getBoundingClientRect(), center = box.left + box.width / 2;
                return center >= range.left && center <= range.right
            }),
            cues,
            overflow: root.scrollWidth > root.clientWidth
        }
    });

    expect(aligned).toBe(true);
    expect(overflow).toBe(false);
    expect(cues).toHaveLength(4);
    for (const {fitsRow, timeInset} of cues) {
        expect(fitsRow).toBe(true);
        expect(timeInset).toBeGreaterThanOrEqual(3.5)
    }
}
