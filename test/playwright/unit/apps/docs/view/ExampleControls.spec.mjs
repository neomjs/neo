import {setup} from '../../../../setup.mjs';

const appName = 'DocsExampleControlsTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true, useVdomWorker: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import '../../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import '../../../../../../src/vdom/Helper.mjs';
import ComponentManager from '../../../../../../src/manager/Component.mjs';
import MainContainer    from '../../../../../../docs/app/view/MainContainer.mjs';
import ReferenceArticle from '../../../../../../docs/app/view/ReferenceArticle.mjs';
import VNodeUtil        from '../../../../../../src/util/VNode.mjs';

const
    windowId = 'docsExampleControls',
    member   = (name, data) => ({kind: 'config', name, ...data}),
    button   = {
        id      : 'Neo.button.Base',
        examples: [{
            path   : 'examples/button/base/index.html',
            view   : 'Neo.examples.button.base.MainContainer',
            module : 'Neo.button.Base',
            configs: [
                {name: 'badgePosition', control: 'Radio', options: ['bottom-end', 'bottom-start', 'top-end', 'top-start']},
                {name: 'disabled', control: 'CheckBox'},
                {name: 'height', control: 'NumberField', min: 30, max: 300, step: 5},
                {name: 'size', control: 'Radio', options: [null, 'small', 'medium', 'large']},
                {name: 'text', control: 'TextField'},
                {name: 'tone', control: 'Radio'}
            ]
        }],
        members : [
            member('align'), member('badgePosition'), member('disabled', {declaringClass: 'Neo.component.Base'}),
            member('height', {declaringClass: 'Neo.component.Base'}), member('size'), member('text'), member('tone'),
            member('windowId', {declaringClass: 'Neo.core.Base'}), {kind: 'method', name: 'size'}
        ]
    },
    tab      = {
        id      : 'Neo.tab.Container',
        examples: [{
            path   : 'examples/tab/container/index.html',
            view   : 'Neo.examples.tab.container.MainContainer',
            module : 'Neo.tab.Container',
            configs: [{name: 'activeIndex', control: 'NumberField', min: 0, max: 2, step: 1}]
        }],
        members : [member('activeIndex')]
    },
    // Its example is the button, and a button does not have the configs of this class
    trigger  = {id: 'Neo.form.field.trigger.Clear', examples: button.examples, members: button.members};

let article, DomEvents, importApp, reader, windowConfigs;

test.beforeEach(() => {
    ({DomEvents}     = Neo.main);
    ({importApp}     = Neo.currentWorker);
    ({windowConfigs} = Neo);

    // A number field registers the keys it does not accept
    Neo.main.DomEvents          = {registerDisabledInputChars() {}, unregisterDisabledInputChars() {}};
    Neo.currentWorker.importApp = path => import(`../../../../../../${path}`);
    Neo.windowConfigs           = {[windowId]: {mainThreadAddons: ['DragDrop', 'Stylesheet']}};

    article = Neo.create(ReferenceArticle, {appName, windowId});
    reader  = Object.assign(Object.create(MainContainer.prototype), {
        article,
        pendingRoute   : 0,
        query          : '',
        routePrefix    : '#/reference/',
        showInherited  : true,
        exampleLink    : path => ({href: path}),
        loadClassRecord: id => ({[button.id]: button, [tab.id]: tab, [trigger.id]: trigger})[id],
        loadJson       : () => ({classes: [button, tab, trigger]}),
        set            : values => Object.assign(reader, values),
        renderNavigation() {},
        setBrowserOpen() {}
    });

    Object.defineProperties(reader, {
        id                 : {value: 'docs-reader'},
        mounted            : {value: false},
        referenceOutputBase: {value: new URL('http://localhost/docs/output/')}
    });

    article.onExampleChange = () => reader.onExampleChange()
});

test.afterEach(() => {
    article.isDestroyed || article.destroy();

    Object.assign(Neo.currentWorker, {importApp});
    DomEvents === undefined ? delete Neo.main.DomEvents : (Neo.main.DomEvents = DomEvents);
    Object.assign(Neo, {windowConfigs})
});

/**
 * @param {Object[]} nodes
 * @returns {Object[]} The nodes and everything inside them, in document order
 */
function flatten(nodes) {
    return nodes.flatMap(node => [node, ...flatten(node.cn || [])])
}

/**
 * @param {String} cls
 * @param {Object} [root=article.vdom]
 * @returns {Object[]} The nodes with this class
 */
function findAll(cls, root=article.vdom) {
    return flatten([root]).filter(node => node.cls?.includes(cls))
}

/**
 * @returns {Object[]} The nodes of the code: before the marked lines, these lines, and after them
 */
function getCodeNodes() {
    return flatten(findAll('stage-code')).find(node => node.tag === 'code').cn
}

/**
 * @returns {String[]} The names of the rows which are marked as changed
 */
function getMarkedRows() {
    return findAll('is-changed').map(row => row.id.split('/').pop())
}

/**
 * @summary Waits for the component and the fields of the class page.
 * @returns {Promise<Docs.view.ExampleStage>}
 */
async function getStage() {
    const [stage] = article.items;

    stage.mounted = true;
    await stage.ready();

    return stage
}

/**
 * @param {Object} record
 * @returns {Promise<Docs.view.ExampleStage>}
 */
async function open(record) {
    await reader.openMember({classId: record.id});

    return getStage()
}

test('each config with a control has its field, and these rows lead their group', async () => {
    const {controls, items: [view]} = await open(button),
          component                 = view.items[0].items[0],
          rows                      = findAll('member-card'),
          cells                     = rows.map(row => findAll('member-card-control', row)[0]),
          [live]                    = findAll('class-live');

    expect(rows.map(row => row.id.split('/').pop())).toEqual(
        ['badgePosition', 'size', 'text', 'tone', 'disabled', 'height', 'align', 'windowId', 'size']
    );
    expect(cells.map(cell => cell?.cn[0].componentId)).toEqual(
        ['badgePosition', 'size', 'text', 'tone', 'disabled', 'height', null, null, null].map(name => controls.fields.get(name)?.id)
    );

    // The stage stays on the screen inside their box
    expect(findAll('member-card', live)).toEqual(rows.slice(0, 6));
    expect(live.cn[0].cls).toEqual(['stage-dock']);

    expect(controls.fields.get('disabled').className).toBe('Neo.form.field.Switch');
    expect(controls.fields.get('height')).toMatchObject({
        className: 'Neo.form.field.Number', clearable: false, maxValue: 300, minValue: 30, required: true, stepSize: 5, value: component.height
    });
    expect(controls.fields.get('size').className).toBe('Neo.form.field.Select');
    expect(controls.fields.get('text').value).toBe(component.text);
    // The workbench states no options here, the class does. The way back to its start has a name
    expect(controls.fields.get('tone')).toMatchObject({options: component.constructor.tones, placeholderText: 'null', value: null})
});

test('a field changes the component, its row and the code', async () => {
    const {controls, items: [view]} = await open(button),
          component                 = view.items[0].items[0],
          getTexts                  = () => getCodeNodes().map(node => node.text),
          [before, marked, after]   = getTexts();

    expect(marked).toBe('');
    expect(getMarkedRows()).toEqual([]);

    controls.fields.get('text').value       = 'Save';
    controls.fields.get('disabled').checked = true;

    expect(component.text).toBe('Save');
    expect(component.disabled).toBe(true);
    expect(getMarkedRows()).toEqual(['text', 'disabled']);
    expect(getTexts()[1]).toMatch(/^ {4}disabled *: true,\n {4}text *: 'Save',\n$/);

    // The button copies what stands there
    expect(reader.codeBlocks).toEqual([getTexts().join('').trimEnd()]);

    controls.fields.get('text').value       = controls.startValues.text;
    controls.fields.get('disabled').checked = false;

    expect(getMarkedRows()).toEqual([]);
    expect(getTexts()).toEqual([before, '', after])
});

test('a change redraws its row and the code, and nothing else of the page', async () => {
    const {controls, items: [view]} = await open(button),
          field                     = controls.fields.get('height'),
          changed                   = new Set();

    await article.initVnode();
    article.mounted = true;
    article.on('vnodeSync', ({deltas}) => deltas.forEach(delta => changed.add(delta.id)));

    field.value += 5;
    await article.promiseUpdate();

    const [, marked, after] = getCodeNodes();

    expect(changed).toEqual(new Set([
        view.items[0].items[0].id, `${button.id}/config/height`, field.id, field.getInputElId(), marked.id, after.id
    ]))
});

test('a value on the way to a valid one stays in the field', async () => {
    const {controls, items: [view]} = await open(button),
          component                 = view.items[0].items[0],
          field                     = controls.fields.get('height'),
          {height}                  = component;

    for (const value of [4, 301, null]) {
        field.value = value;
        expect(component.height).toBe(height);
        expect(field.value).toBe(value)
    }

    field.value = 45;
    expect(component.height).toBe(45)
});

test('a field follows its config, whoever changes it', async () => {
    const {controls, items: [view]} = await open(tab);

    view.items[0].items[0].activeIndex = 1;

    expect(controls.fields.get('activeIndex').value).toBe(1);
    expect(controls.getCode().code).toMatch(/\n {4}activeIndex *: 1,\n/);
    expect(getMarkedRows()).toEqual(['activeIndex'])
});

test('a component which refuses a value takes it back from the field', async () => {
    const {controls, items: [view]} = await open(button),
          {error}                   = console,
          component                 = view.items[0].items[0],
          field                     = controls.fields.get('text');

    component.beforeSetText = (value, oldValue) => oldValue;

    try {
        console.error = () => {};
        field.value   = 'Save'
    } finally {
        console.error = error
    }

    expect(field.value).toBe(component.text);
    expect(controls.isChanged('text')).toBe(false)
});

test('Reset runs the example anew', async () => {
    const {controls, items: [view]} = await open(button),
          component                 = view.items[0].items[0],
          count                     = ComponentManager.getCount(),
          {code}                    = controls.getCode();

    controls.fields.get('text').value = 'Save';
    component.addCls('left-behind');

    reader.onResetExample();
    expect(findAll('member-card-control').every(cell => !cell.cn.length)).toBe(true);

    const next = await getStage();

    expect(component.isDestroyed).toBe(true);
    expect(next.items[0].items[0].items[0].cls).not.toContain('left-behind');
    expect(next.controls.getCode().code).toBe(code);
    expect(getMarkedRows()).toEqual([]);
    expect(ComponentManager.getCount()).toBe(count)
});

test('the page of another class has no fields, and a left page leaves none', async () => {
    const before = ComponentManager.getCount();

    await open(button);
    await open(trigger);

    expect(article.items[0].controls).toBe(null);
    expect(findAll('member-card-control')).toEqual([]);
    expect(findAll('stage-code')).toEqual([]);

    article.clearExample();
    expect(ComponentManager.getCount()).toBe(before)
});

test('a page whose fields have left does not name them any more', async () => {
    await open(button);
    await article.initVnode();
    article.mounted = true;

    article.clearExample();

    // An update of a component around the page walks through this tree before the page itself renders again
    expect(() => VNodeUtil.createMap(article.vnode)).not.toThrow()
});


test('an experiment validates the complete input and reads the final native config state', async () => {
    const {controls} = await open(button),
          component  = controls.component;

    // A bad sibling must not apply a valid value first.
    expect(controls.restoreExperiment([['disabled', true], ['height', 999]])).toBe(false);
    expect(component.disabled).toBe(false);

    // A later setting can change a previously accepted value. The recipe is not fully restored.
    controls.observeConfig(component, 'height', () => {component.disabled = false});
    expect(controls.restoreExperiment([['disabled', true], ['height', 200]])).toBe(false);
    expect(component.disabled).toBe(false);
    expect(component.height).toBe(200)
});
