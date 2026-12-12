import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'HtmlTemplateTest'
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import FunctionalBase from '../../../../src/functional/component/Base.mjs';
import VdomHelper     from '../../../../src/vdom/Helper.mjs';
import {html}         from '../../../../src/functional/util/html.mjs';

Neo.vdom.Helper = VdomHelper;

const appName = 'HtmlTemplateTest';

/**
 * @class TestComponent
 * @extends Neo.functional.component.Base
 */
class TestComponent extends FunctionalBase {
    static config = {
        className          : 'TestComponent',
        enableHtmlTemplates: true,
        testText_          : 'Hello from Template!'
    }

    render(config) {
        return html`
            <div id="my-template-div">
                <p>${config.testText}</p>
                <span>Another element</span>
            </div>
        `;
    }
}

TestComponent = Neo.setupClass(TestComponent);

/**
 * @class TestComponentWithChildren
 * @extends Neo.functional.component.Base
 */
class TestComponentWithChildren extends FunctionalBase {
    static config = {
        className          : 'TestComponentWithChildren',
        enableHtmlTemplates: true,
        childText_         : 'Inner Content'
    }

    render(config) {
        return html`
            <div id="parent-div">
                <${TestComponent} id="child-comp" testText="${config.childText}" />
            </div>
        `;
    }
}

TestComponentWithChildren = Neo.setupClass(TestComponentWithChildren);

/**
 * @class TestConditionalComponent
 * @extends Neo.functional.component.Base
 */
class TestConditionalComponent extends FunctionalBase {
    static config = {
        className          : 'TestConditionalComponent',
        enableHtmlTemplates: true,
        showDetails_       : false,
        detailsText_       : 'Here are the details!'
    }

    render(config) {
        return html`
            <div id="conditional-div">
                <h1>Title</h1>
                ${config.showDetails && html`<p id="details-p">${config.detailsText}</p>`}
            </div>
        `;
    }
}

TestConditionalComponent = Neo.setupClass(TestConditionalComponent);


/**
 * @summary Verifies the functionality of functional components using html-tagged template literals.
 *
 * This test suite ensures that functional components with `enableHtmlTemplates: true`
 * can correctly parse an `html` template literal in their `render()` method to create a VDOM structure.
 * It validates initial rendering, reactive updates from config changes, support for nested components
 * within a template, and proper handling of conditional rendering logic.
 */
test.describe('functional/HtmlTemplateComponent', () => {
    let component;

    test.beforeEach(async () => {
        Neo.vdom.Helper = VdomHelper; // Ensure VdomHelper is available
        component = Neo.create(TestComponent, {
            appName,
            id: 'my-test-component'
        });
        // The initial initVnode() call is synchronous and returns the HtmlTemplate object.
        // The actual VDOM is built asynchronously after this.
        component.initVnode();
        component.mounted = true; // Manually mount to enable updates in the test env
        component.vdomEffect.run();
    });

    test.afterEach(() => {
        component?.destroy();
        component = null;
    });

    test('should create initial vdom correctly using html template', async () => {
        // Wait for the async VDOM update to complete
        await test.step('wait for vdom to be created', async () => {
            while (component.vdom.tag !== 'div') {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        const vdom = component.vdom;

        expect(vdom.id).toBe('my-test-component'); // The component's own ID
        expect(vdom.tag).toBe('div');
        expect(vdom.cn.length).toBe(2);

        const pNode = vdom.cn[0];
        expect(pNode.tag).toBe('p');
        expect(pNode.text).toBe('Hello from Template!');

        const spanNode = vdom.cn[1];
        expect(spanNode.tag).toBe('span');
        expect(spanNode.text).toBe('Another element');
    });

    test('should update vdom when reactive config changes', async () => {
        // Wait for the initial render to finish
        await test.step('wait for initial vdom render', async () => {
            while (component.vdom.tag !== 'div') {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        const initialVdom = {...component.vdom};

        // Update the component
        component.testText = 'Updated Text!';

        // Wait for the async VDOM update to complete after the change
        await test.step('wait for vdom update', async () => {
            while (component.vdom.cn?.[0]?.text !== 'Updated Text!') {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        const updatedVdom = component.vdom;

        expect(updatedVdom.cn[0].text).toBe('Updated Text!');
        // Ensure the rest of the VDOM structure remains the same
        expect(updatedVdom.tag).toBe(initialVdom.tag);
        expect(updatedVdom.cn.length).toBe(initialVdom.cn.length);
    });

    test('should handle nested components defined in a template', async () => {
        const parentComponent = Neo.create(TestComponentWithChildren, {
            appName,
            id: 'my-parent-component'
        });

        parentComponent.vdomEffect.run();
        parentComponent.mounted = true;

        // Wait for the parent component's VDOM to be created and child components to be initialized
        await test.step('wait for parent and child vdom to be created', async () => {
            while (!parentComponent.childComponents?.get('child-comp')) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        const parentVdom = parentComponent.vdom;
        expect(parentVdom.id).toBe('my-parent-component');
        expect(parentVdom.tag).toBe('div');

        // 1. Check that the parent's VDOM contains the correct reference
        const childVdomRef = parentVdom.cn[0];
        expect(childVdomRef.componentId).toBe('child-comp');

        // 2. Get the child instance and check its properties
        const childInstance = parentComponent.childComponents.get('child-comp').instance;

        expect(childInstance.constructor).toBe(TestComponent); // t.is -> expect().toBe()

        expect(childInstance.testText).toBe('Inner Content');

        // 3. Check the child's own VDOM directly
        const childVdom = childInstance.vdom;

        expect(childVdom.tag).toBe('div');
        expect(childVdom.cn[0].tag).toBe('p');
        expect(childVdom.cn[0].text).toBe('Inner Content');

        parentComponent.destroy();
    });

    test('should handle camelCase attributes correctly', async () => {
        const parentComponent = Neo.create(TestComponentWithChildren, {
            appName,
            id: 'my-parent-component',
            childText: 'Custom Text for camelCase'
        });

        parentComponent.vdomEffect.run();
        parentComponent.mounted = true;

        await test.step('wait for child component to be available', async () => {
            while (!parentComponent.childComponents?.get('child-comp')) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        const childInstance = parentComponent.childComponents.get('child-comp').instance;

        await test.step('wait for child vdom to update with custom text', async () => {
            while (childInstance.vdom.cn?.[0]?.text !== 'Custom Text for camelCase') {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        expect(childInstance.testText).toBe('Custom Text for camelCase');
        expect(childInstance.vdom.cn[0].text).toBe('Custom Text for camelCase');

        parentComponent.destroy();
    });

    test('should handle conditional rendering correctly', async () => {
        const conditionalComponent = Neo.create(TestConditionalComponent, {
            appName,
            id: 'my-conditional-component'
        });

        conditionalComponent.vdomEffect.run();
        conditionalComponent.mounted = true;

        // 1. Initial state: details should NOT be rendered
        await test.step('wait for initial conditional vdom render', async () => {
            while (!conditionalComponent.vdom?.cn) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        let vdom = conditionalComponent.vdom;
        expect(vdom.cn.length).toBe(1); // Only the h1
        expect(vdom.cn[0].tag).toBe('h1');
        expect(vdom.cn.find(n => n && n.id === 'details-p')).toBeFalsy(); // t.toBeFalsy -> expect().toBeFalsy()

        // 2. Update state: show the details
        conditionalComponent.showDetails = true;

        // 3. Wait for update and assert new state
        await test.step('wait for details to be rendered', async () => {
            while (conditionalComponent.vdom.cn.length <= 1) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        vdom = conditionalComponent.vdom;
        expect(vdom.cn.length).toBe(2); // h1 and the new p
        const detailsNode = vdom.cn.find(n => n.id === 'details-p');
        expect(detailsNode).toBeTruthy(); // t.ok -> expect().toBeTruthy()
        expect(detailsNode.tag).toBe('p');
        expect(detailsNode.text).toBe('Here are the details!');

        // 4. Update state again: hide the details
        conditionalComponent.showDetails = false;

        // 5. Wait for update and assert final state
        await test.step('wait for details to be removed', async () => {
            while (conditionalComponent.vdom.cn.length !== 1) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        });

        vdom = conditionalComponent.vdom;
        expect(vdom.cn.length).toBe(1); // Back to just the h1
        expect(vdom.cn.find(n => n && n.id === 'details-p')).toBeFalsy();

        conditionalComponent.destroy();
    });

    test('should parse uncompiled render() templates in built environments while keeping compiled components zero-parse5', async () => {
        const previousEnv = Neo.config.environment;

        class RuntimeBuiltEnvTemplate extends FunctionalBase {
            static config = {
                className          : 'Test.Unit.Functional.RuntimeBuiltEnvTemplate',
                enableHtmlTemplates: true,
                label_             : 'Live Preview'
            }

            render(config) {
                return html`<section><p>${config.label}</p></section>`
            }
        }

        class CompiledBuiltEnvTemplate extends FunctionalBase {
            static config = {
                className          : 'Test.Unit.Functional.CompiledBuiltEnvTemplate',
                enableHtmlTemplates: true
            }

            createVdom() {
                return {tag: 'div', text: 'Pre-compiled'}
            }
        }

        RuntimeBuiltEnvTemplate  = Neo.setupClass(RuntimeBuiltEnvTemplate);
        CompiledBuiltEnvTemplate = Neo.setupClass(CompiledBuiltEnvTemplate);

        try {
            for (const env of ['dist/production', 'dist/esm', 'dist/development']) {
                Neo.config.environment = env;

                const runtimeComp = Neo.create(RuntimeBuiltEnvTemplate,  {appName, id: `runtime-${env.replace(/\//g, '-')}`}),
                      compiledComp = Neo.create(CompiledBuiltEnvTemplate, {appName, id: `compiled-${env.replace(/\//g, '-')}`});

                try {
                    await Promise.all([runtimeComp.ready(), compiledComp.ready()]);

                    expect(runtimeComp.enableHtmlTemplates, `${env}: runtime render() keeps enableHtmlTemplates`).toBe(true);
                    expect(runtimeComp.vdom.tag, `${env}: runtime render() parses template`).toBe('section');
                    expect(runtimeComp.vdom.cn[0].text, `${env}: runtime render() interpolates config`).toBe('Live Preview');

                    expect(compiledComp.enableHtmlTemplates, `${env}: compiled createVdom() disables enableHtmlTemplates`).toBe(false);
                    expect(compiledComp.vdom.tag, `${env}: compiled createVdom() renders directly`).toBe('div');
                    expect(compiledComp.vdom.text).toBe('Pre-compiled')
                } finally {
                    runtimeComp.destroy();
                    compiledComp.destroy()
                }
            }
        } finally {
            Neo.config.environment = previousEnv
        }
    });

    test('should bind htmlTemplateProcessor for staggered initAsync() instances constructed before registration', async () => {
        const savedProcessor = Neo.ns('Neo.functional.util.HtmlTemplateProcessor');
        let   releaseSlow;
        const slowGate       = new Promise(resolve => {releaseSlow = resolve});

        class StaggeredSlowTemplate extends FunctionalBase {
            static config = {
                className          : 'Test.Unit.Functional.StaggeredSlowTemplate',
                enableHtmlTemplates: true
            }

            async initAsync() {
                await slowGate;
                await super.initAsync()
            }

            render() {
                return html`<article><span>Staggered</span></article>`
            }
        }

        StaggeredSlowTemplate = Neo.setupClass(StaggeredSlowTemplate);

        try {
            delete Neo.functional.util.HtmlTemplateProcessor;

            // Constructed before HtmlTemplateProcessor is registered on Neo.functional.util
            const slowComp = Neo.create(StaggeredSlowTemplate, {appName, id: 'staggered-slow-template'});

            try {
                expect(slowComp.htmlTemplateProcessor).toBeUndefined();

                // Simulate another component finishing registration before slowComp enters super.initAsync()
                Neo.functional.util.HtmlTemplateProcessor = savedProcessor;
                releaseSlow();

                await slowComp.ready();

                expect(slowComp.htmlTemplateProcessor).toBe(savedProcessor);
                expect(slowComp.vdom.tag).toBe('article');
                expect(slowComp.vdom.cn[0].text).toBe('Staggered')
            } finally {
                slowComp.destroy()
            }
        } finally {
            Neo.functional.util.HtmlTemplateProcessor = savedProcessor
        }
    });

    test('should maintain runtime and compile-time VDOM parity for mapped lists, conditionals, and sole primitives', async () => {
        const {processFileContent} = await import('../../../../buildScripts/util/astTemplateProcessor.mjs');

        const items = [{id: 1, name: 'First'}, {id: 2, name: 'Second'}];

        class RuntimeParityComponent extends FunctionalBase {
            static config = {
                className          : 'Test.Unit.Functional.RuntimeParityComponent',
                count_             : 0,
                enableHtmlTemplates: true,
                items_             : items,
                show_              : true
            }

            render(config) {
                return html`
                    <div>
                        <section>
                            <h1>Title</h1>
                            ${config.items.map(item => html`<p id="row-${item.id}">${item.name}</p>`)}
                        </section>
                        <ul>${config.items.map(item => html`<li id="item-${item.id}">${item.name}</li>`)}</ul>
                        <aside>${config.show && html`<em>Visible</em>`}</aside>
                        <span>${config.count}</span>
                    </div>
                `
            }
        }

        const compiledSource = processFileContent(`
            export default {
                render(config) {
                    return html\`
                        <div>
                            <section>
                                <h1>Title</h1>
                                \${config.items.map(item => html\`<p id="row-\${item.id}">\${item.name}</p>\`)}
                            </section>
                            <ul>\${config.items.map(item => html\`<li id="item-\${item.id}">\${item.name}</li>\`)}</ul>
                            <aside>\${config.show && html\`<em>Visible</em>\`}</aside>
                            <span>\${config.count}</span>
                        </div>
                    \`;
                }
            };
        `, 'parity-test.mjs');

        const compiledObj = new Function(`${compiledSource.content.replace('export default ', 'return ')}`)();

        class CompiledParityComponent extends FunctionalBase {
            static config = {
                className: 'Test.Unit.Functional.CompiledParityComponent',
                count_   : 0,
                items_   : items,
                show_    : true
            }

            createVdom(config) {
                return compiledObj.createVdom(config)
            }
        }

        class ExplicitEmptyCnComponent extends FunctionalBase {
            static config = {
                className: 'Test.Unit.Functional.ExplicitEmptyCnComponent'
            }

            createVdom() {
                return {tag: 'ul', cn: []}
            }
        }

        RuntimeParityComponent   = Neo.setupClass(RuntimeParityComponent);
        CompiledParityComponent  = Neo.setupClass(CompiledParityComponent);
        ExplicitEmptyCnComponent = Neo.setupClass(ExplicitEmptyCnComponent);

        const runtimeComp  = Neo.create(RuntimeParityComponent,   {appName, id: 'parity-comp'}),
              compiledComp = Neo.create(CompiledParityComponent,  {appName, id: 'parity-comp-compiled'}),
              emptyCnComp  = Neo.create(ExplicitEmptyCnComponent, {appName, id: 'explicit-empty-cn'});

        try {
            await Promise.all([runtimeComp.ready(), compiledComp.ready(), emptyCnComp.ready()]);

            const stripIds = node => {
                if (!node || typeof node !== 'object') return node;
                const copy = {...node};
                if (typeof copy.id === 'string' && copy.id.startsWith('parity-comp')) {
                    delete copy.id
                }
                if (Array.isArray(copy.cn)) {
                    copy.cn = copy.cn.map(stripIds)
                }
                return copy
            };

            expect(stripIds(compiledComp.vdom)).toEqual(stripIds(runtimeComp.vdom));
            expect(compiledComp.vdom.cn[1].cn.map(n => n.text)).toEqual(['First', 'Second']);
            expect(compiledComp.vdom.cn[2].cn[0].text).toBe('Visible');
            expect(compiledComp.vdom.cn[3].text).toBe('0');
            expect(emptyCnComp.vdom.cn).toEqual([]);

            runtimeComp.show  = false;
            compiledComp.show = false;

            expect(stripIds(compiledComp.vdom)).toEqual(stripIds(runtimeComp.vdom));
            expect(compiledComp.vdom.cn[2].cn).toBeUndefined();
        } finally {
            runtimeComp.destroy();
            compiledComp.destroy();
            emptyCnComp.destroy()
        }
    });

    test('should preserve attribute arrays, adjacent structural expressions, plain VDOM objects, primitive arrays, and keyed text VNodes across runtime and compiled modes', async () => {
        const {processFileContent} = await import('../../../../buildScripts/util/astTemplateProcessor.mjs');

        const initialItems  = [{id: 1, name: 'First'}, {id: 2, name: 'Second'}],
              rows          = [{tag: 'li', id: 'sq-1', text: 'One'}, {tag: 'li', id: 'sq-2', text: 'Two'}],
              plainObjects  = [{id: 'plain-1', text: 'Alpha'}],
              keyedTextNode = [{vtype: 'text', id: 'label-keyed', text: 'hi'}],
              childKeyed    = {vtype: 'text', id: 'child-keyed', text: 'hello'};

        class RuntimeBoundaryComponent extends FunctionalBase {
            static config = {
                className    : 'Test.Unit.Functional.RuntimeBoundaryComponent',
                enableHtmlTemplates: true,
                first_       : 'Jane',
                items_       : initialItems,
                keyedText_   : keyedTextNode,
                childKeyed_  : childKeyed,
                last_        : 'Doe',
                plainObjects_: plainObjects,
                rows_        : rows,
                show_        : true
            }

            render(config) {
                return html`
                    <div title="IDs ${[1, 2]}">
                        <ul cn='${config.rows}'></ul>
                        <ul cn="${[]}">  </ul>
                        <ul>
                            ${config.items.map(item => html`<li id="adj-${item.id}">${item.name}</li>`)}
                            ${[false, null, undefined, [html`<li id="adj-3">Third</li>`]]}
                        </ul>
                        <ul>
                            ${config.items.map(item => html`<li id="clr-${item.id}">${item.name}</li>`)}
                            ${config.show && html`<li id="clr-extra">Extra</li>`}
                        </ul>
                        <ul>${config.plainObjects}</ul>
                        <div>${[0, false, null, [1, 2]]}</div>
                        <div cn="${config.keyedText}"></div>
                        <div>${config.childKeyed}</div>
                        <span>${config.first} ${config.last}</span>
                    </div>
                `
            }
        }

        const compiledSource = processFileContent(`
            export default {
                render(config) {
                    return html\`
                        <div title="IDs \${[1, 2]}">
                            <ul cn='\${config.rows}'></ul>
                            <ul cn="\${[]}">  </ul>
                            <ul>
                                \${config.items.map(item => html\`<li id="adj-\${item.id}">\${item.name}</li>\`)}
                                \${[false, null, undefined, [html\`<li id="adj-3">Third</li>\`]]}
                            </ul>
                            <ul>
                                \${config.items.map(item => html\`<li id="clr-\${item.id}">\${item.name}</li>\`)}
                                \${config.show && html\`<li id="clr-extra">Extra</li>\`}
                            </ul>
                            <ul>\${config.plainObjects}</ul>
                            <div>\${[0, false, null, [1, 2]]}</div>
                            <div cn="\${config.keyedText}"></div>
                            <div>\${config.childKeyed}</div>
                            <span>\${config.first} \${config.last}</span>
                        </div>
                    \`;
                }
            };
        `, 'boundary-parity-test.mjs');

        const compiledObj = new Function(`${compiledSource.content.replace('export default ', 'return ')}`)();

        class CompiledBoundaryComponent extends FunctionalBase {
            static config = {
                className    : 'Test.Unit.Functional.CompiledBoundaryComponent',
                first_       : 'Jane',
                items_       : initialItems,
                keyedText_   : keyedTextNode,
                childKeyed_  : childKeyed,
                last_        : 'Doe',
                plainObjects_: plainObjects,
                rows_        : rows,
                show_        : true
            }

            createVdom(config) {
                return compiledObj.createVdom(config)
            }
        }

        RuntimeBoundaryComponent  = Neo.setupClass(RuntimeBoundaryComponent);
        CompiledBoundaryComponent = Neo.setupClass(CompiledBoundaryComponent);

        const runtimeComp  = Neo.create(RuntimeBoundaryComponent,  {appName, id: 'boundary-comp'}),
              compiledComp = Neo.create(CompiledBoundaryComponent, {appName, id: 'boundary-comp-compiled'});

        try {
            await Promise.all([runtimeComp.ready(), compiledComp.ready()]);

            const stripIds = node => {
                if (!node || typeof node !== 'object') return node;
                const copy = {...node};
                if (typeof copy.id === 'string' && copy.id.startsWith('boundary-comp')) {
                    delete copy.id
                }
                if (Array.isArray(copy.cn)) {
                    copy.cn = copy.cn.map(stripIds)
                }
                return copy
            };

            expect(stripIds(compiledComp.vdom)).toEqual(stripIds(runtimeComp.vdom));

            // Mixed attribute array, single-quoted cn attribute, and whitespace-only body preserving cn=[]
            expect(compiledComp.vdom.title).toBe('IDs 1,2');
            expect(compiledComp.vdom.cn[0].cn.map(n => n.id)).toEqual(['sq-1', 'sq-2']);
            expect(compiledComp.vdom.cn[1].cn).toEqual([]);

            // Adjacent structural expressions produce 3 li nodes (not stringified text)
            expect(compiledComp.vdom.cn[2].cn.map(n => n.id)).toEqual(['adj-1', 'adj-2', 'adj-3']);
            expect(compiledComp.vdom.cn[3].cn.map(n => n.id)).toEqual(['clr-1', 'clr-2', 'clr-extra']);

            // Plain {id, text} object stays a VDOM node, primitive array coalesces to '012', keyed text VNodes retain id in cn
            expect(compiledComp.vdom.cn[4].cn).toEqual([{id: 'plain-1', text: 'Alpha'}]);
            expect(compiledComp.vdom.cn[5].text).toBe('012');
            expect(compiledComp.vdom.cn[5].cn).toBeUndefined();
            expect(compiledComp.vdom.cn[6].cn).toEqual([{vtype: 'text', id: 'label-keyed', text: 'hi'}]);
            expect(compiledComp.vdom.cn[6].text).toBeUndefined();
            expect(compiledComp.vdom.cn[7].cn).toEqual([{vtype: 'text', id: 'child-keyed', text: 'hello'}]);
            expect(compiledComp.vdom.cn[7].text).toBeUndefined();
            expect(compiledComp.vdom.cn[8].text).toBe('Jane Doe');

            // Clearing both adjacent list and conditional leaves empty ul (no literal 'false')
            runtimeComp.set({items: [], show: false});
            compiledComp.set({items: [], show: false});

            expect(stripIds(compiledComp.vdom)).toEqual(stripIds(runtimeComp.vdom));
            expect(compiledComp.vdom.cn[3].cn).toBeUndefined();
            expect(compiledComp.vdom.cn[3].text).toBeUndefined();
        } finally {
            runtimeComp.destroy();
            compiledComp.destroy()
        }
    });
});
