import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsExampleStageTest'}});

import {expect, test}        from '@playwright/test';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import Button                from '../../../../../../src/button/Base.mjs';
import ComponentManager      from '../../../../../../src/manager/Component.mjs';
import ConfigurationViewport from '../../../../../../examples/ConfigurationViewport.mjs';
import GridContainer         from '../../../../../../src/grid/Container.mjs';
import MainContainer         from '../../../../../../docs/app/view/MainContainer.mjs';
import ReferenceArticle      from '../../../../../../docs/app/view/ReferenceArticle.mjs';
import TabContainer          from '../../../../../../src/tab/Container.mjs';

const
    /**
     * @param {String} path
     * @param {String} view
     * @param {Object} [entry]
     * @returns {Object} An example, as the class index lists it
     */
    createExample = (path, view, entry) => ({path: `examples/${path}/index.html`, view: `Neo.examples.${view}`, ...entry}),
    accordion     = createExample('container/accordion', 'container.accordion.MainContainer'),
    button        = createExample('button/base',         'button.base.MainContainer'),
    dialog        = createExample('dialog',              'dialog.MainContainer'),
    grid          = createExample('grid/container',      'grid.container.MainContainer'),
    tab           = createExample('tab/container',       'tab.container.MainContainer'),
    windowId      = 'docsExampleStage';

let article, importApp, windowConfigs;

test.beforeEach(() => {
    ({importApp} = Neo.currentWorker);
    ({windowConfigs} = Neo);

    Neo.currentWorker.importApp = path => import(`../../../../../../${path}`);
    Neo.windowConfigs           = {[windowId]: {mainThreadAddons: ['DragDrop', 'Stylesheet']}};

    article = Neo.create(ReferenceArticle, {appName: 'DocsExampleStageTest', windowId});

    // The reader renders its page anew
    article.onExampleChange = () => {}
});

test.afterEach(() => {
    article.isDestroyed || article.destroy();

    Object.assign(Neo.currentWorker, {importApp});
    Object.assign(Neo, {windowConfigs})
});

/**
 * @summary Shows an example as the reader does, and waits for the stage to finish.
 * @param {Object} example
 * @param {Object} [config]
 * @returns {Promise<Neo.component.Base>} What stands on the stage
 */
async function show(example, config) {
    article.showExample(example, config);

    const [stage] = article.items;

    stage.mounted = true;
    await stage.ready();

    return stage.items[0]
}

test('a workbench puts its component on the stage, and stays away itself', async () => {
    const view      = await show(button),
          component = view.items[0].items[0];

    expect(component).toBeInstanceOf(Button);
    expect(view.items[0].items).toHaveLength(1);
    expect(view.cls).toContain('neo-stage-compact');
    expect(view.additionalThemeFiles).toEqual(['Neo.examples.ConfigurationViewport', button.view]);
    expect(ComponentManager.items.some(item => item instanceof ConfigurationViewport)).toBe(false)
});

test('a wide component fills the stage, unless it has a width of its own', async () => {
    let view = await show(grid);

    expect(view.items[0].items[0]).toBeInstanceOf(GridContainer);
    expect(view.cls).not.toContain('neo-stage-compact');

    article.clearExample();
    view = await show(tab);

    expect(view.items[0].items[0]).toBeInstanceOf(TabContainer);
    expect(view.items[0].items[0].width).toBe(500);
    expect(view.cls).toContain('neo-stage-compact')
});

test('any other view stands on the stage as a whole', async () => {
    expect((await show(dialog)).className).toBe(dialog.view)
});

test('the events of each instance of the class are listed, but not those of its parts', async () => {
    const count = ComponentManager.getCount(),
          list  = async (example, classId) => {
              article.clearExample();
              await show(example, {classId});
              return [...article.items[0].eventList.components].map(({className}) => className)
          };

    expect(await list(button, 'Neo.button.Base')).toEqual(['Neo.button.Base']);
    // Both are containers of containers, and the view around a workbench is one as well
    expect(await list(tab,  'Neo.container.Base')).toEqual(['Neo.tab.Container']);
    expect(await list(grid, 'Neo.container.Base')).toEqual(['Neo.grid.Container']);
    expect(await list(tab,  'Neo.tab.header.Button')).toEqual(['Neo.tab.header.Button', 'Neo.tab.header.Button', 'Neo.tab.header.Button']);

    expect(await list(button, 'Neo.grid.Container')).toEqual([]);
    // The example can load it later
    expect(await list(button, 'Neo.button.Missing')).toEqual([]);

    article.clearExample();
    expect(ComponentManager.getCount()).toBe(count)
});

test('the component leaves for another window only where the host has a page for it and a shared worker', async () => {
    const {isSharedWorker} = Neo.currentWorker,
          canLeave         = async (config, example=button) => {
              article.clearExample();
              await show(example, config);
              return article.items[0].getPlugin('popout') !== null
          };

    Neo.windowConfigs[windowId].mainThreadAddons.push('MonacoEditor');

    try {
        Neo.currentWorker.isSharedWorker = false;
        expect(await canLeave({windowUrl: './preview.html'})).toBe(false);

        Neo.currentWorker.isSharedWorker = true;
        expect(await canLeave()).toBe(false);
        expect(await canLeave({windowUrl: './preview.html'})).toBe(true);
        // That page loads no code editor
        expect(await canLeave({windowUrl: './preview.html'}, {...button, needs: ['MonacoEditor']})).toBe(false)
    } finally {
        Neo.currentWorker.isSharedWorker = isSharedWorker
    }
});

test('a host without what the example needs, and a compiled workspace, keep the link', () => {
    const {[windowId]: config} = Neo.windowConfigs,
          shows                = entry => {
              article.showExample(entry);
              const {length} = article.items;
              article.clearExample();
              return length > 0
          };

    expect(shows(undefined)).toBe(false);
    expect(shows({path: button.path})).toBe(false);
    expect(shows({...button, needs: ['Popover']})).toBe(false);
    expect(shows({...button, needs: ['useCanvasWorker']})).toBe(false);

    config.mainThreadAddons.push('Popover');
    config.useCanvasWorker = true;
    expect(shows({...button, needs: ['Popover', 'useCanvasWorker']})).toBe(true);

    config.docsUseLiveExamples = true;
    expect(shows(button)).toBe(false)
});

test('a page which is left before its example has loaded gets nothing', async () => {
    const {error} = console,
          before  = ComponentManager.getCount(),
          errors  = [];

    let release;

    console.error               = (...args) => errors.push(args);
    Neo.currentWorker.importApp = () => new Promise(resolve => {release = resolve});

    try {
        article.showExample(button);

        const [stage] = article.items;

        stage.mounted = true;
        await expect.poll(() => release).toBeDefined();
        article.clearExample();
        release();
        await stage.ready();

        expect(stage.isDestroyed).toBe(true);
        expect(ComponentManager.getCount()).toBe(before);
        expect(errors).toEqual([])
    } finally {
        console.error = error
    }
});

test('an example which does not load leaves its link', async () => {
    const {error} = console,
          reader  = Object.create(MainContainer.prototype, {article: {value: article}}),
          renders = [];

    article.onExampleError = () => reader.onExampleError();
    reader.renderReference = () => renders.push(article.items.length);
    console.error          = () => {};

    try {
        article.showExample(createExample('button/none', 'button.none.MainContainer'));

        const [stage] = article.items;

        stage.mounted = true;
        await stage.ready();

        expect(renders).toEqual([0])
    } finally {
        console.error = error
    }
});

test('no component of a left page stays alive', async () => {
    const before = ComponentManager.getCount();

    for (const example of [button, tab, accordion, dialog, button]) {
        await show(example);
        expect(ComponentManager.getCount()).toBeGreaterThan(before);

        article.clearExample();
        expect(ComponentManager.getCount(), example.path).toBe(before)
    }
});
