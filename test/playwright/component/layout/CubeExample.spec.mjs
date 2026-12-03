import {expect, test} from '@playwright/test';

const faceNames = ['Front', 'Back', 'Left', 'Right', 'Top', 'Bottom'];

for (const viewport of [{width: 960, height: 540}, {width: 1440, height: 900}]) {
    for (const scheme of ['dark', 'light']) {
        test(`Cube and face controls fit in the ${viewport.width} × ${viewport.height} ${scheme} opening`, async ({page}) => {
            const theme = `neo-theme-neo-${scheme}`;

            await page.setViewportSize(viewport);
            await page.goto(`/examples/layout/cube/index.html?theme=${theme}`);

            const stage = page.locator('.neo-workbench-stage');

            await expect(page.locator('.examples-layout-cube-maincontainer')).toHaveClass(new RegExp(theme));
            await expect(stage.locator('.neo-face')).toHaveCount(6);
            await expect(stage.getByRole('button')).toHaveText(faceNames);

            await expect.poll(() => stage.evaluate(node => {
                const frame    = node.getBoundingClientRect(),
                      contents = node.querySelector('.neo-example-container').getBoundingClientRect(),
                      faces    = Array.from(node.querySelectorAll('.neo-layout-cube .neo-face'), face => face.getBoundingClientRect()),
                      controls = Array.from(node.querySelectorAll('.neo-toolbar .neo-button'), button => button.getBoundingClientRect());

                const fits = box => box.width > 0 && box.height > 0 &&
                    box.left >= Math.max(frame.left, contents.left) && box.right <= Math.min(frame.right, contents.right) &&
                    box.top >= Math.max(frame.top, contents.top) && box.bottom <= Math.min(frame.bottom, contents.bottom);

                return {
                    faces        : faces.filter(fits).length,
                    controls     : controls.filter(fits).length,
                    beforeToolbar: Math.max(...faces.map(face => face.bottom)) <= Math.min(...controls.map(button => button.top))
                }
            })).toEqual({faces: 6, controls: 6, beforeToolbar: true})
        })
    }
}
