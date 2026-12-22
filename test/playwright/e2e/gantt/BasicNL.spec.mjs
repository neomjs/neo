import {checkTimelineKeyboardNavigation} from '../utils/timelineKeyboardNavigation.mjs';
import {test, expect}                    from '../../fixtures.mjs';
import {measureFinishStartLinks}         from '../utils/ganttLinkGeometry.mjs';

test('a linked project edit and a new dependency survive reload', async ({page, neuralLink}) => {
    await page.goto('/examples/gantt/basic/index.html');
    const survey          = page.locator('.neo-timeline-bar[data-event-id="survey"]');
    const design          = page.locator('.neo-timeline-bar[data-event-id="design"]');
    const materials       = page.locator('.neo-timeline-bar[data-event-id="materials"]');
    const build           = page.locator('.neo-timeline-bar[data-event-id="build"]');
    const arrow           = page.locator('[data-dependency-id="survey-design"]');
    const expectArrowEnds = async (id, vertical=false) => {
        await expect.poll(async () => {
            const measured = await page.evaluate(measureFinishStartLinks, {required:[id], only:[id]});
            return measured.checked === 1 && !measured.off.length && (!vertical || measured.vertical.includes(id))
        }).toBe(true)
    };
    await expect(survey).toBeVisible();
    await expect(design).toBeVisible();
    await expect(page.locator('.neo-gantt-bar-summary')).toHaveCount(3);
    await expect(page.locator('.neo-gantt-bar-milestone[data-event-id="water-ready"]')).toBeVisible();
    await expect(page.locator('.neo-gantt-dependency-arrow')).toHaveCount(9);
    const saveStatus = page.locator('.project-save-status');
    await expect(saveStatus).toHaveAttribute('role', 'status');
    await expect(saveStatus).toHaveAttribute('aria-live', 'polite');
    await expect(saveStatus).toHaveText('Edits stay on this device');
    const week    = page.getByRole('button', {name:'Week', exact:true});
    const day     = page.getByRole('button', {name:'Day', exact:true});
    const working = page.getByRole('button', {name:'Working time', exact:true});
    await expect(week).toHaveAttribute('aria-pressed', 'true');
    await expect(day).toHaveAttribute('aria-pressed', 'false');
    await working.click();
    await expect(working).toHaveAttribute('aria-pressed', 'true');
    await working.click();
    await expect(working).toHaveAttribute('aria-pressed', 'false');
    await day.click();
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    await week.click();
    await expect(week).toHaveAttribute('aria-pressed', 'true');
    await expect(arrow).toHaveAttribute('data-from-id', 'survey');
    await expect(arrow).toHaveAttribute('data-to-id', 'design');
    await expectArrowEnds('survey-design', true);

    const app     = await neuralLink.connectToApp('GanttBasic');
    const [gantt] = await app.findInstances({className:'Neo.gantt.Container'}, ['id']);
    expect(gantt.id).toBeTruthy();
    // Bars are measured right after moves: the cascade lands in one update (CascadeTransitionNL covers the motion)
    await app.setProperties(gantt.id, {animateCascade:false});

    // The link terminal and resize handle are separate targets.
    await survey.hover();
    const port   = survey.locator('.neo-gantt-link-terminal');
    const resize = survey.locator('.neo-resizable-end');
    await expect(port).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
    const gap = await port.evaluate(node => node.offsetLeft - node.parentElement.clientWidth);
    expect(gap).toBe(0);
    const portRect = await port.boundingBox(), resizeRect = await resize.boundingBox();
    expect(portRect.x).toBeGreaterThanOrEqual(resizeRect.x + resizeRect.width);
    const arrowY = await arrow.evaluate(path => path.getPointAtLength(0).matrixTransform(path.getScreenCTM()).y);
    expect(Math.abs(arrowY - (portRect.y + portRect.height / 2))).toBeLessThan(0.25);

    await survey.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect.poll(async () => {
        const task = await app.callMethod(gantt.id, 'resolveTaskRecord', ['survey']);
        return [task.startDate, task.endDate]
    }).toEqual(['2026-11-09T01:00:00.000Z', '2026-11-10T01:00:00.000Z']);
    await expect(page.getByText('Saved on this device')).toBeVisible();
    await expect(design).toHaveAttribute('aria-label', /01:00/);

    // The lower half of the finish edge resizes without moving the start.
    const beforeResize = await app.callMethod(gantt.id, 'resolveTaskRecord', ['design']);
    const designRect   = await design.boundingBox();
    const finish       = await design.locator('.neo-resizable-end').boundingBox();
    await page.mouse.move(finish.x + finish.width / 2, designRect.y + designRect.height * 0.8);
    await page.mouse.down();
    await page.mouse.move(finish.x + finish.width / 2 + 12, designRect.y + designRect.height * 0.8, {steps:12});
    await page.mouse.up();
    await expect.poll(async () => {
        const task = await app.callMethod(gantt.id, 'resolveTaskRecord', ['design']);
        return [task.startDate, new Date(task.endDate).getTime() > new Date(beforeResize.endDate).getTime()]
    }).toEqual([beforeResize.startDate, true]);
    const editedDesign = await app.callMethod(gantt.id, 'resolveTaskRecord', ['design']);
    const cascaded     = await app.callMethod(gantt.id, 'resolveTaskRecord', ['materials']);

    // The model can lead the DOM by one cascade. At this zoom a six-pixel shift puts the old
    // terminal centre inside the resize handle. Take the pointer target from the painted revision.
    const sourceLeft = await app.callMethod(gantt.id, 'timeAxis.dateToOffset', [cascaded.startDate]);
    await expect.poll(() => materials.evaluate(node => parseFloat(node.style.insetInlineStart))).toBeCloseTo(sourceLeft);
    await materials.hover();
    const linkPort   = materials.locator('.neo-gantt-link-terminal');
    const targetRect = await build.boundingBox();
    await linkPort.hover();
    await page.mouse.down();
    await page.mouse.move(targetRect.x + targetRect.width / 2, targetRect.y + targetRect.height / 2, {steps:16});
    await expect(build).toHaveClass(/neo-gantt-link-target/);
    await page.mouse.up();
    const newArrow = page.locator('[data-from-id="materials"][data-to-id="build"]');
    await expect(newArrow).toBeVisible();
    await expect(page.getByText('Saved on this device')).toBeVisible();
    await expect.poll(async () => page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('neo-examples-gantt-project-plan-v1') || '{}');
        return [saved.tasks?.find(row => row.id === 'survey')?.startDate,
            saved.tasks?.find(row => row.id === 'survey')?.endDate,
            saved.tasks?.find(row => row.id === 'design')?.endDate,
            saved.tasks?.find(row => row.id === 'materials')?.startDate,
            saved.dependencies?.some(row => row.fromId === 'materials' && row.toId === 'build')]
    })).toEqual(['2026-11-09T01:00:00.000Z', '2026-11-10T01:00:00.000Z',
        editedDesign.endDate, cascaded.startDate, true]);

    await page.reload();
    await expect(survey).toBeVisible();
    await expect(page.getByText('Edits stay on this device')).toBeVisible();
    const restored = await neuralLink.connectToApp('GanttBasic');
    const [chart]  = await restored.findInstances({className:'Neo.gantt.Container'}, ['id']);
    await expect.poll(async () => {
        const task = await restored.callMethod(chart.id, 'resolveTaskRecord', ['survey']);
        return [task.startDate, task.endDate]
    }).toEqual(['2026-11-09T01:00:00.000Z', '2026-11-10T01:00:00.000Z']);
    await expect.poll(async () => {
        const task      = await restored.callMethod(chart.id, 'resolveTaskRecord', ['design']);
        const successor = await restored.callMethod(chart.id, 'resolveTaskRecord', ['materials']);
        return [task.startDate, task.endDate, successor.startDate, successor.endDate]
    }).toEqual([editedDesign.startDate, editedDesign.endDate, cascaded.startDate, cascaded.endDate]);
    await expect(arrow).toHaveAttribute('data-from-id', 'survey');
    await expect(arrow).toHaveAttribute('data-to-id', 'design');
    await expect(newArrow).toHaveAttribute('data-from-id', 'materials');
    await expect(newArrow).toHaveAttribute('data-to-id', 'build');
    await expect(newArrow).toBeVisible();
    await expectArrowEnds('survey-design', true);
    await expectArrowEnds(await newArrow.getAttribute('data-dependency-id'));

    // Reset restores the original 15 seeded tasks and 9 dependencies, clears localStorage,
    // updates the polite live-region status without moving focus, and survives a reload.
    const reset = page.getByRole('button', {name: 'Reset', exact: true});
    await reset.focus();
    await reset.click();
    await expect(saveStatus).toHaveText('Original plan restored');
    await expect(reset).toBeFocused();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('neo-examples-gantt-project-plan-v1'))).toBeNull();
    await expect(page.locator('.neo-gantt-dependency-arrow')).toHaveCount(9);
    await expect(newArrow).toHaveCount(0);
    await expect.poll(async () => {
        const task = await restored.callMethod(chart.id, 'resolveTaskRecord', ['survey']);
        return [task.startDate, task.endDate, task.percentDone]
    }).toEqual(['2026-11-09T00:00:00.000Z', '2026-11-10T00:00:00.000Z', 100]);
    await expect.poll(async () => {
        const task = await restored.callMethod(chart.id, 'resolveTaskRecord', ['design']);
        return [task.startDate, task.endDate, task.percentDone]
    }).toEqual(['2026-11-10T00:00:00.000Z', '2026-11-11T00:00:00.000Z', 100]);

    await page.reload();
    await expect(survey).toBeVisible();
    await expect(saveStatus).toHaveAttribute('role', 'status');
    await expect(saveStatus).toHaveAttribute('aria-live', 'polite');
    await expect(saveStatus).toHaveText('Edits stay on this device');
    await expect(page.locator('.neo-gantt-dependency-arrow')).toHaveCount(9);
    await expect(newArrow).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('neo-examples-gantt-project-plan-v1'))).toBeNull();
    const afterReset = await neuralLink.connectToApp('GanttBasic');
    const [fresh]    = await afterReset.findInstances({className: 'Neo.gantt.Container'}, ['id']);
    await expect.poll(async () => {
        const task = await afterReset.callMethod(fresh.id, 'resolveTaskRecord', ['survey']);
        return [task.startDate, task.endDate, task.percentDone]
    }).toEqual(['2026-11-09T00:00:00.000Z', '2026-11-10T00:00:00.000Z', 100]);
    await expect.poll(async () => {
        const task = await afterReset.callMethod(fresh.id, 'resolveTaskRecord', ['design']);
        return [task.startDate, task.endDate, task.percentDone]
    }).toEqual(['2026-11-10T00:00:00.000Z', '2026-11-11T00:00:00.000Z', 100])
});

test('task and link previews follow the pointer without mutating the plan until release', async ({page, neuralLink}) => {
    await page.goto('/examples/gantt/basic/index.html');
    const survey    = page.locator('.neo-timeline-bar[data-event-id="survey"]');
    const design    = page.locator('.neo-timeline-bar[data-event-id="design"]');
    const materials = page.locator('.neo-timeline-bar[data-event-id="materials"]');
    const build     = page.locator('.neo-timeline-bar[data-event-id="build"]');
    await expect(survey).toBeVisible();
    await expect(page.getByText('Edits stay on this device')).toBeVisible();
    const app     = await neuralLink.connectToApp('GanttBasic');
    const [gantt] = await app.findInstances({className:'Neo.gantt.Container'}, ['id']);
    const read    = id => app.callMethod(gantt.id, 'resolveTaskRecord', [id]);
    // Bars are measured right after moves: the cascade lands in one update (CascadeTransitionNL covers the motion)
    await app.setProperties(gantt.id, {animateCascade:false});

    const beforeMove = await read('survey'), source = await survey.boundingBox();
    const proxy      = page.locator('.neo-dragproxy');
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 18, source.y + source.height / 2, {steps:12});
    await expect(proxy).toBeVisible();
    await expect(survey).toHaveClass(/neo-gantt-task-source/);
    await expect(survey.locator('.neo-timeline-bar-label')).toBeHidden();
    await expect(design).not.toHaveClass(/neo-gantt-task-source/);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(proxy).toHaveCount(0);
    await expect(survey).not.toHaveClass(/neo-gantt-task-source/);
    expect([(await read('survey')).startDate, (await read('survey')).endDate])
        .toEqual([beforeMove.startDate, beforeMove.endDate]);

    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 36, source.y + source.height / 2, {steps:12});
    await expect(proxy).toBeVisible();
    await expect(survey).toHaveClass(/neo-gantt-task-source/);
    await expect(proxy.locator('.neo-timeline-bar')).toContainText('Survey the site');
    await expect.poll(async () => (await proxy.boundingBox())?.x).toBeGreaterThan(source.x + 20);
    const movePreview = await proxy.boundingBox();
    expect([(await read('survey')).startDate, (await read('survey')).endDate])
        .toEqual([beforeMove.startDate, beforeMove.endDate]);
    await page.mouse.up();
    await expect(proxy).toHaveCount(0);
    await expect(survey).not.toHaveClass(/neo-gantt-task-source/);
    await expect.poll(async () => (await survey.boundingBox())?.x).toBeCloseTo(movePreview.x, 0);

    const beforeResize = await read('design'), designRect = await design.boundingBox();
    const edge         = await design.locator('.neo-resizable-end').boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, designRect.y + designRect.height * .8);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 + 18, designRect.y + designRect.height * .8, {steps:12});
    await expect(proxy).toBeVisible();
    await expect(design).toHaveClass(/neo-gantt-task-source/);
    await expect.poll(async () => (await proxy.boundingBox())?.width).toBeGreaterThan(designRect.width + 10);
    const resizePreview = await proxy.boundingBox();
    expect([(await read('design')).startDate, (await read('design')).endDate])
        .toEqual([beforeResize.startDate, beforeResize.endDate]);
    await page.mouse.up();
    await expect(proxy).toHaveCount(0);
    await expect(design).not.toHaveClass(/neo-gantt-task-source/);
    await expect.poll(async () => (await design.boundingBox())?.width).toBeCloseTo(resizePreview.width, 0);
    expect((await read('design')).startDate).toBe(beforeResize.startDate);

    const startLink = async () => {
        await materials.hover();
        const port = materials.locator('.neo-gantt-link-terminal');
        await expect(port).toBeVisible();
        const a = await port.boundingBox(), b = await build.boundingBox();
        await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, {steps:16});
        await expect(build).toHaveClass(/neo-gantt-link-target/)
    };
    await startLink();
    await expect(page.locator('[data-from-id="materials"][data-to-id="build"]')).toHaveCount(0);
    // Returning to a predecessor would make a cycle; it must not retain an eligible highlight.
    const invalid = await design.boundingBox();
    await page.mouse.move(invalid.x + invalid.width / 2, invalid.y + invalid.height / 2, {steps:12});
    await expect(build).not.toHaveClass(/neo-gantt-link-target/);
    await expect(design).not.toHaveClass(/neo-gantt-link-target/);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.neo-gantt-link-target')).toHaveCount(0);
    await expect(page.locator('.neo-gantt-link-preview')).toHaveCount(0);
    await startLink();
    await page.mouse.up();
    await expect(page.locator('[data-from-id="materials"][data-to-id="build"]')).toBeVisible();
    await expect(page.locator('.neo-gantt-link-target')).toHaveCount(0);
    await expect(page.locator('.neo-gantt-link-preview')).toHaveCount(0);

    // Destroying an active zone must retire the floating preview without committing.
    const beforeDestroy = await read('build'), last = await build.boundingBox();
    await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
    await page.mouse.down();
    await page.mouse.move(last.x + last.width / 2 + 36, last.y + last.height / 2, {steps:12});
    await expect(proxy).toBeVisible();
    await expect(build).toHaveClass(/neo-gantt-task-source/);
    const [zone] = await app.findInstances({className:'Neo.gantt.EventDragZone'}, ['id']);
    await app.callMethod(zone.id, 'destroy', []);
    await page.mouse.up();
    await expect(proxy).toHaveCount(0);
    await expect(build).not.toHaveClass(/neo-gantt-task-source/);
    await expect(page.locator('.neo-gantt')).not.toHaveClass(/neo-is-dragging/);
    expect([(await read('build')).startDate, (await read('build')).endDate])
        .toEqual([beforeDestroy.startDate, beforeDestroy.endDate])
});

test('reset stays authoritative when the initial saved-plan read resolves afterwards', async ({page, neuralLink}) => {
    await page.goto('/examples/gantt/basic/index.html');
    const survey     = page.locator('.neo-timeline-bar[data-event-id="survey"]');
    const saveStatus = page.locator('.project-save-status');
    await expect(survey).toBeVisible();
    await expect(saveStatus).toHaveText('Edits stay on this device');

    // Persist a real edit so the next reload has a saved plan to restore from localStorage.
    await survey.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect(saveStatus).toHaveText('Saved on this device');
    await expect.poll(() => page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('neo-examples-gantt-project-plan-v1') || '{}');
        return saved.tasks?.find(row => row.id === 'survey')?.startDate
    })).toBe('2026-11-09T01:00:00.000Z');

    // Hold the initial LocalStorage.readLocalStorageItem reply on reload until after Reset completes.
    await page.addInitScript(() => {
        const held  = [];
        let   armed = true;
        const wrap  = proto => {
            const original = proto?.postMessage;
            if (!original) return;
            proto.postMessage = function(...args) {
                const msg = args[0];
                if (armed && msg?.action === 'reply' && msg?.data?.key === 'neo-examples-gantt-project-plan-v1' && typeof msg.data.value === 'string') {
                    armed = false;
                    held.push({target: this, args, original});
                    return
                }
                return original.apply(this, args)
            }
        };
        wrap(Worker.prototype);
        wrap(MessagePort.prototype);
        window.__heldReadCount   = () => held.length;
        window.__releaseHeldRead = () => {
            while (held.length) {
                const {target, args, original} = held.shift();
                original.apply(target, args)
            }
        }
    });

    await page.reload();
    const reset = page.getByRole('button', {name: 'Reset', exact: true});
    await expect(reset).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__heldReadCount())).toBe(1);
    await expect(saveStatus).toHaveText('');

    // Click Reset while the initial read reply is still held in flight.
    await reset.focus();
    await reset.click();
    await expect(saveStatus).toHaveText('Original plan restored');
    await expect(reset).toBeFocused();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('neo-examples-gantt-project-plan-v1'))).toBeNull();

    // Release the stale initial read reply and verify it cannot overwrite the reset plan or status.
    await page.evaluate(() => window.__releaseHeldRead());
    const app     = await neuralLink.connectToApp('GanttBasic');
    const [gantt] = await app.findInstances({className: 'Neo.gantt.Container'}, ['id']);
    await expect.poll(async () => {
        const task = await app.callMethod(gantt.id, 'resolveTaskRecord', ['survey']);
        return [task.startDate, task.endDate, task.percentDone]
    }).toEqual(['2026-11-09T00:00:00.000Z', '2026-11-10T00:00:00.000Z', 100]);
    await expect(saveStatus).toHaveText('Original plan restored');
    await expect(page.locator('.neo-gantt-dependency-arrow')).toHaveCount(9);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('neo-examples-gantt-project-plan-v1'))).toBeNull();

    // Post-reset edits must still persist cleanly after an early reset.
    await survey.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect(saveStatus).toHaveText('Saved on this device');
    await expect.poll(() => page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('neo-examples-gantt-project-plan-v1') || '{}');
        return saved.tasks?.find(row => row.id === 'survey')?.startDate
    })).toBe('2026-11-09T01:00:00.000Z')
});


test('gantt/basic: native keyboard navigation does not write, and editing is explicit', async ({page, neuralLink}) => {
    await checkTimelineKeyboardNavigation({page, neuralLink}, {route: 'gantt/basic', appName: 'GanttBasic', className: 'Neo.gantt.Container', store: 'store', tree: true})
});


test('gantt/taskTree: native keyboard navigation does not write, and editing is explicit', async ({page, neuralLink}) => {
    await checkTimelineKeyboardNavigation({page, neuralLink}, {route: 'gantt/taskTree', appName: 'GanttTaskTree', className: 'Neo.gantt.Container', store: 'store', tree: true})
});
