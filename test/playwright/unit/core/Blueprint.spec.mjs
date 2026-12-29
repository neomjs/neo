import {setup} from '../../setup.mjs';

const appName = 'BlueprintTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Button          from '../../../../src/button/Base.mjs';
import ClassSystemUtil from '../../../../src/util/ClassSystem.mjs';
import Component       from '../../../../src/component/Base.mjs';
import Container       from '../../../../src/container/Base.mjs';
import Controller      from '../../../../src/controller/Component.mjs';
import Effect          from '../../../../src/core/Effect.mjs';
import FitLayout       from '../../../../src/layout/Fit.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Label           from '../../../../src/component/Label.mjs';
import StateProvider   from '../../../../src/state/Provider.mjs';
import Toolbar         from '../../../../src/toolbar/Base.mjs';
import TreeBuilder     from '../../../../src/util/vdom/TreeBuilder.mjs';
import VDomUtil        from '../../../../src/util/VDom.mjs';
import Viewport        from '../../../../src/container/Viewport.mjs';
import {isDescriptor}  from '../../../../src/core/ConfigSymbols.mjs';

/**
 * @summary A class of an app with its own children, written as an object, and a layout of its own.
 */
class OrderView extends Container {
    static config = {
        className: 'Test.Unit.Core.Blueprint.OrderView',
        items    : {
            header: {ntype: 'label', text: 'Orders'},
            tools : {ntype: 'toolbar', items: [{text: 'Add'}, {disabled: true, text: 'Remove'}]}
        },
        layout: {ntype: 'hbox', align: 'center'}
    }
}

OrderView = Neo.setupClass(OrderView);

/**
 * @summary Values which JSON has no type for, and a config that the runtime owns.
 */
class Values extends core.Base {
    static config = {
        className : 'Test.Unit.Core.Blueprint.Values',
        changes   : {[isDescriptor]: true, blueprint: false, value: 0},
        itemClass_: null,
        limits_   : {[isDescriptor]: true, merge: 'deep', value: {max: 10, min: 0}},
        partner_  : null,
        renderer  : null,
        startDate_: null
    }

    afterSetItemClass(value, oldValue) {
        this.changes++
    }
}

Values = Neo.setupClass(Values);

let instances = [];

/**
 * @summary Creates a component as an app does with data it has loaded. It gets destroyed after the test.
 * @param {Object} data
 * @param {Object} [config]
 * @returns {Neo.component.Base}
 */
function build(data, config) {
    const instance = Neo.create({...JSON.parse(JSON.stringify(data)), appName, ...config});

    instances.push(instance);

    return instance
}

test.beforeEach(() => {
    Neo.main ??= {};
    Neo.main.DomAccess = {...Neo.main.DomAccess, applyBodyCls() {}, async setBodyCls() {}}
});

test.afterEach(() => {
    instances.forEach(instance => !instance.isDestroyed && instance.destroy());
    instances = []
});

test.describe('Neo.core.Base#toConfig()', () => {
    [Button, Component, Container, Label, OrderView, Toolbar, Viewport].forEach(cls => {
        const {className} = cls.config;

        test(`a fresh ${className} reports only its class`, () => {
            const missing = [];

            expect(build({className}).toConfig({missing})).toEqual({className});
            expect(missing).toEqual([])
        })
    });

    Object.entries({
        'a component with styles, classes and a size': {
            className: 'Neo.component.Base',
            cls      : ['order-hint', 'is-new'],
            hidden   : true,
            id       : 'order-hint',
            style    : {color: 'red', marginTop: '1em'},
            text     : 'New',
            width    : 200
        },
        'a component with markup of its own': {
            className: 'Neo.component.Base',
            cls      : ['order-card'],
            vdom     : {
                cn : [{tag: 'h2', text: 'Order 4711'}, {cls: ['order-card-lines'], cn: [{text: '3 lines'}]}],
                tag: 'section'
            }
        },
        'nested containers with layouts, references and items that take up space': {
            className: 'Neo.container.Base',
            items    : [{
                className: 'Neo.toolbar.Base',
                flex     : 'none',
                items    : [
                    {handler: 'onAdd', iconCls: ['fa', 'fa-plus'], reference: 'add', text: 'Add'},
                    {className: 'Neo.component.Base', flex: 1},
                    {className: 'Neo.component.Label', text: '3 orders'}
                ]
            }, {
                className: 'Neo.container.Base',
                items    : [
                    {className: 'Neo.component.Label', text: 'Left'},
                    {className: 'Neo.container.Base', items: [{text: 'Right'}], layout: {className: 'Neo.layout.Fit'}}
                ],
                layout   : {className: 'Neo.layout.HBox', align: 'center', gap: '1em'},
                reference: 'body',
                theme    : 'neo-theme-neo-dark'
            }]
        },
        'a container whose items share defaults': {
            className   : 'Neo.container.Base',
            itemDefaults: {ntype: 'button', ui: 'secondary'},
            items       : [{text: 'A'}, {text: 'B', ui: 'primary'}, {className: 'Neo.component.Label', text: 'C'}]
        }
    }).forEach(([name, data]) => {
        test(`${name} comes back as the data that built it`, () => {
            const missing = [];

            expect(build(data).toConfig({missing})).toEqual(data);
            expect(missing).toEqual([])
        })
    });

    test('the result is JSON', () => {
        const data = build({className: 'Neo.container.Base'}, {items: [{module: Label, text: undefined}, Button, null].filter(Boolean)}).toConfig();

        expect(JSON.parse(JSON.stringify(data))).toEqual(data);
        expect(data.items).toEqual([{className: 'Neo.component.Label'}, {className: 'Neo.button.Base'}])
    });

    test('a class in the defaults of a container keeps its meaning', () => {
        const container = build({className: 'Neo.container.Base'}, {
            itemDefaults: {module: Button, ui: 'secondary'},
            items       : [{text: 'A'}, {ntype: 'label', text: 'B'}, Label]
        }), data = container.toConfig();

        expect(data).toEqual({
            className   : 'Neo.container.Base',
            itemDefaults: {className: 'Neo.button.Base', ui: 'secondary'},
            items       : [{text: 'A'}, {className: 'Neo.component.Label', text: 'B'}, {className: 'Neo.component.Label'}]
        });
        expect(build(data).items.map(item => item.constructor)).toEqual([Button, Label, Label]);
        expect(build(data).toConfig()).toEqual(data)
    });

    test('a class with its own children reports them once somebody changes one', () => {
        const
            {className} = OrderView.config,
            view        = build({className}),
            items       = [
                {className: 'Neo.component.Label',  reference: 'header', text: 'Open orders'},
                {className: 'Neo.toolbar.Base', items: [{text: 'Add'}, {disabled: true, text: 'Remove'}], reference: 'tools'}
            ];

        view.items[0].text = 'Open orders';
        expect(view.toConfig()).toEqual({className, items});
        expect(build(view.toConfig()).toConfig()).toEqual({className, items});

        view.items[0].text = 'Orders';
        expect(view.toConfig()).toEqual({className})
    });

    test('changes at runtime show, and what the Engine adds does not', () => {
        const button = build({className: 'Neo.button.Base', iconCls: ['fa', 'fa-plus'], text: 'Add'});

        button.set({cls: [...button.cls, 'is-new'], disabled: true, hidden: true, pressed: true, text: 'Added', width: 90});
        button.style = {...button.style, color: 'red', margin: 0};
        button.style = {...button.style, margin: null};

        expect(button.cls).toEqual(expect.arrayContaining(['icon-start', 'neo-button', 'neo-disabled', 'pressed']));
        expect(button.toConfig()).toEqual({
            className: 'Neo.button.Base',
            cls      : ['is-new'],
            disabled : true,
            hidden   : true,
            iconCls  : ['fa', 'fa-plus'],
            pressed  : true,
            style    : {color: 'red'},
            text     : 'Added',
            width    : 90
        });

        button.set({cls: button.cls.filter(name => name !== 'is-new'), disabled: false, hidden: false, iconCls: null, pressed: null, style: {}, text: null, width: null});
        expect(button.toConfig()).toEqual({className: 'Neo.button.Base'})
    });

    test('the space an item takes shows when somebody changes it, and not when its layout gives it', () => {
        const container = build({
            className: 'Neo.container.Base',
            items    : [{text: 'A'}, {flex: 2, text: 'B'}, {text: 'C', width: 100}],
            layout   : {className: 'Neo.layout.HBox', gap: '1em'}
        }), {items} = container;

        expect(items.map(({wrapperStyle}) => wrapperStyle.flex)).toEqual(['0 1 auto', '2 1 0%', undefined]);
        expect(container.toConfig().items).toEqual([{text: 'A'}, {flex: 2, text: 'B'}, {text: 'C', width: 100}]);

        items[0].wrapperStyle = {...items[0].wrapperStyle, flex: 'none'};
        items[1].width = 300;

        expect(container.toConfig().items).toEqual([
            {text: 'A', wrapperStyle: {flex: 'none'}},
            {flex: 2, text: 'B', width: 300, wrapperStyle: {flex: '2 1 0%'}},
            {text: 'C', width: 100}
        ]);
        expect(build(container.toConfig()).items.map(({wrapperStyle}) => wrapperStyle.flex)).toEqual(['none', '2 1 0%', undefined])
    });

    test('a colour that a child took away from its default stays away', () => {
        const
            colors    = container => container.items.map(item => item.getVdomRoot().style?.color ?? null),
            red       = {className: 'Neo.container.Base', itemDefaults: {className: 'Neo.component.Label', style: {color: 'red'}}},
            container = build({...red, items: [{text: 'Never', style: {}}, {text: 'Inherits'}, {text: 'Own', style: {color: 'green'}}, {text: 'Later'}]}, {windowId: 17}),
            other     = build({className: 'Neo.container.Base', items: [{className: 'Neo.component.Label', text: 'Moved'}]}, {windowId: 17});

        container.items[3].style = {color: null};
        container.add(other.items[0]);

        const before = colors(container), data = container.toConfig();

        expect(before).toEqual([null, 'red', 'green', null, null]);
        container.destroy();

        const copy = build(data, {windowId: 18});

        expect(colors(copy)).toEqual(before);
        expect(copy.toConfig()).toEqual(data);
        expect(data.items[1]).toEqual({text: 'Inherits'})
    });

    test('a default style of the class is gone when the page has lost it', () => {
        let Notice = Neo.setupClass(class extends Component {
            static config = {className: 'Test.Unit.Core.Blueprint.Notice', style: {color: 'red', margin: '1px'}}
        });

        const {className} = Notice.config, change = style => {
            const notice = build({className});

            notice.style = style;

            return [notice, build(notice.toConfig())]
        };

        // `null` removes a style. A new object without the key does not, as the JSDoc of `style_` says
        [[{color: null}, {color: null}], [{padding: '2px'}, {padding: '2px'}], [{}, undefined], [null, undefined]].forEach(([style, expected]) => {
            const [notice, copy] = change(style);

            expect(notice.toConfig().style, JSON.stringify(style)).toEqual(expected);
            expect(copy.vdom.style, JSON.stringify(style)).toEqual(notice.vdom.style)
        });

        expect(build({className, style: null}).toConfig()).toEqual({className, style: {color: null, margin: null}})
    });

    test('the same goes for every other default of a slot, and for the items of a class', () => {
        const defaults = {
            cls: ['card'], flex: 2, maxWidth: 300, style: {color: 'red'}, text: 'given', width: 100, wrapperCls: ['frame'], wrapperStyle: {opacity: 0.5}
        };

        let Row = Neo.setupClass(class extends Container {
            static config = {className: 'Test.Unit.Core.Blueprint.Row', items: [{module: Component, ...defaults}]}
        });

        Object.keys(defaults).forEach(key => {
            const
                slot  = {className: 'Neo.container.Base', itemDefaults: {[key]: defaults[key]}},
                draw  = ({items: [item]}) => ({cls: item.vdom.cls || [], style: item.vdom.style, text: item.vdom.text}),
                moved = build(slot),
                named = build({className: Row.config.className});

            moved.add(build({className: 'Neo.container.Base', items: [{}]}).items[0]);
            named.items[0][key] = null;

            [moved, named].forEach(container => {
                const data = container.toConfig(), before = draw(container);

                expect(draw(build(data)), `${key}: ${JSON.stringify(data)}`).toEqual(before)
            })
        })
    });

    test('markup that an item took away from the default of its slot stays away', () => {
        const container = build({className: 'Neo.container.Base', itemDefaults: {vdom: {title: 'given'}}, items: [{}, {}]});

        delete container.items[1].vdom.title;
        expect(build(container.toConfig()).items.map(({vdom}) => vdom.title)).toEqual(['given', undefined])
    });

    test('children which are added, moved and removed show', () => {
        const
            container = build({className: 'Neo.container.Base', items: [{text: 'A'}, {text: 'B'}, {text: 'C'}]}),
            getTexts  = () => container.toConfig().items.map(({text}) => text);

        container.add({text: 'D'});
        expect(getTexts()).toEqual(['A', 'B', 'C', 'D']);

        container.moveTo(3, 0);
        expect(getTexts()).toEqual(['D', 'A', 'B', 'C']);

        container.removeAt(1);
        expect(getTexts()).toEqual(['D', 'B', 'C']);
        expect(build(container.toConfig()).toConfig()).toEqual(container.toConfig())
    });

    test('an item whose module loads later says what was written, and its module is missing', () => {
        const
            item      = {html: 'Later', module: () => import('../../../../src/toolbar/Base.mjs'), reference: 'later'},
            container = build({className: 'Neo.container.Base', layout: {ntype: 'card', activeIndex: 0}}, {items: [{text: 'Now'}, item], windowId: 17}),
            missing   = [];

        expect(container.items[1]).toHaveProperty('parentId', container.id);
        expect(container.toConfig({missing}).items).toEqual([{text: 'Now'}, {html: 'Later', reference: 'later'}]);
        expect(missing).toEqual(['items[1].module'])
    });

    test('a theme belongs to the component that chose it', () => {
        const
            data = {
                className: 'Neo.container.Base',
                items    : [{text: 'A'}, {className: 'Neo.button.Base', text: 'B'}, {text: 'C', theme: 'neo-theme-neo-light'}],
                theme    : 'neo-theme-neo-dark'
            },
            container = build(data);

        expect(container.items.map(({theme}) => theme)).toEqual(['neo-theme-neo-dark', 'neo-theme-neo-dark', 'neo-theme-neo-light']);
        expect(container.toConfig()).toEqual(data);

        container.theme = 'neo-theme-neo-light';
        expect(container.items[1].theme).toBe('neo-theme-neo-light');
        expect(container.toConfig()).toEqual({...data, theme: 'neo-theme-neo-light'})
    });

    test('a language stays with who set it: the locale provider or the component', () => {
        const
            labels = [{}, {dir: 'ltr', lang: 'de-DE'}].map(own => build({className: 'Neo.component.Label', text: 'Price', ...own})),
            follow = {className: 'Neo.localization.Provider', dir: 'auto', locale: 'de-DE'};

        labels.forEach(label => {label.localeProvider = {dir: 'auto', locale: 'de-DE'}});
        expect(labels.map(({dir, lang}) => [dir, lang])).toEqual([['ltr', 'de-DE'], ['ltr', 'de-DE']]);

        const saved = labels.map(label => label.toConfig()), copies = saved.map(data => build(data));

        expect(saved).toEqual([
            {className: 'Neo.component.Label', localeProvider: follow, text: 'Price'},
            {className: 'Neo.component.Label', dir: 'ltr', lang: 'de-DE', localeProvider: follow, text: 'Price'}
        ]);

        copies.forEach(label => {label.localeProvider.locale = 'ar-EG'});
        expect(copies.map(({dir, lang}) => [dir, lang])).toEqual([['rtl', 'ar-EG'], ['ltr', 'de-DE']])
    });

    test('a binding stays a binding, without the value it has written', () => {
        const
            data  = {className: 'Neo.component.Label', bind: {text: 'title'}},
            label = build(data, {stateProvider: {module: StateProvider, data: {title: 'Orders'}}});

        expect(label.text).toBe('Orders');
        expect(label.toConfig()).toMatchObject(data);
        expect(label.toConfig()).not.toHaveProperty('text')
    });

    test('a state provider reports the data it holds now, and nothing of its window', () => {
        const
            data  = {
                className    : 'Neo.component.Label',
                bind         : {text: 'price'},
                stateProvider: {className: 'Neo.state.Provider', data: {price: 1, user: {name: 'Ann', role: 'admin'}}}
            },
            label = build(data, {windowId: 17}),
            copy  = build(label.toConfig(), {windowId: 18});

        expect(label.toConfig()).toEqual(data);
        expect(copy.toConfig()).toEqual(data);

        copy.setState({price: 7, user: {name: 'Bob'}});

        expect(copy.text).toBe(7);
        expect(copy.toConfig().stateProvider.data).toEqual({price: 7, user: {name: 'Bob', role: 'admin'}});
        expect(label.toConfig()).toEqual(data)
    });

    test('a computed value comes back with its formula, unless the provider declares the key', () => {
        const
            formulas = {double: ({price}) => price * 2, total: ({price}) => price + 1},
            provider = Neo.create(StateProvider, {data: {price: 2, total: 0}, formulas}),
            missing  = [];

        expect(provider.getData('double')).toBe(4);
        expect(provider.toConfig({missing})).toEqual({className: 'Neo.state.Provider', data: {price: 2, total: 3}});
        expect(missing).toEqual(['formulas.double', 'formulas.total']);

        provider.destroy()
    });

    test('a parent which exists already is missing, and no part of it gets copied', () => {
        const
            parent = Neo.create(StateProvider, {data: {price: 2}}),
            label  = build({className: 'Neo.component.Label', bind: {text: 'price'}}, {
                stateProvider: {module: StateProvider, data: {own: 1}, parent}
            }),
            missing = [];

        expect(label.text).toBe(2);
        expect(label.toConfig({missing}).stateProvider).toEqual({className: 'Neo.state.Provider', data: {own: 1}});
        expect(missing).toEqual(['stateProvider.parent']);

        parent.destroy()
    });

    test('a controller reports its class, also after it has looked up a component', () => {
        const
            controller = Neo.setupClass(class extends Controller {
                static config = {className: 'Test.Unit.Core.Blueprint.LookupController'}
            }),
            container  = build({className: 'Neo.container.Base', items: [{reference: 'add', text: 'Add'}]}, {controller, windowId: 17}),
            missing    = [];

        expect(container.controller.getReference('add')).toBe(container.items[0]);
        expect(container.toConfig({missing}).controller).toEqual({className: 'Test.Unit.Core.Blueprint.LookupController'});
        expect(missing).toEqual([])
    });

    test('an id stays when somebody chose it, and not when the Engine built it', () => {
        const
            {id}  = build({className: 'Neo.button.Base'}),
            getId = id => build({className: 'Neo.component.Base', id}).toConfig().id;

        expect(['order-hint', 'neo-order-12'].map(getId)).toEqual(['order-hint', 'neo-order-12']);
        expect([`${id}-trigger-clear`, `${id}__people`].map(getId)).toEqual([undefined, undefined])
    });

    test('markup keeps every word somebody wrote, and loses the ids that the Engine made', () => {
        const
            {id}    = build({className: 'Neo.button.Base'}),
            release = 'neo-release-2026-12',
            data    = {
                className: 'Neo.component.Base',
                id       : 'orders',
                vdom     : {
                    'aria-description': `Belongs to ${id}`,
                    'aria-label'      : release,
                    'aria-labelledby' : 'orders__title neo-order-12',
                    'data-value'      : release,
                    title             : release,

                    cn: [
                        {tag: 'h2', id: 'orders__title', text: 'Orders'},
                        {tag: 'p', cn: [{tag: 'span', 'aria-describedby': 'order-hint', id: 'neo-order-12', text: 'December'}]},
                        {vtype: 'text', text: 'Open'}
                    ]
                }
            },
            view   = build(data),
            {vdom} = view;

        // An app refers to the button, and a node without an id gets one when it is drawn
        Object.assign(vdom,             {'aria-controls': `${id}__menu`, 'aria-labelledby': `${id} ${vdom['aria-labelledby']}`, 'data-target': id});
        Object.assign(vdom.cn[1].cn[0], {'aria-controls': id, 'aria-describedby': `order-hint ${id}`});
        TreeBuilder.getVdomTree(vdom);
        expect([vdom.cn[1].id, vdom.cn[2].id]).toEqual([expect.stringMatching(/^neo-vnode-/), expect.stringMatching(/^neo-vtext-/)]);

        const saved = view.toConfig();

        expect(saved).toEqual(data);
        view.destroy();

        const copy = build(saved);

        expect(copy.vdom['aria-labelledby'].split(' ').map(id => VDomUtil.getById(copy.vdom, id)?.text)).toEqual(['Orders', 'December'])
    });

    test('a class with a node around its root says the id of neither', () => {
        const
            Framed = Neo.setupClass(class extends Component {
                static config = {className: 'Test.Unit.Core.Blueprint.Framed'}

                getVdomRoot() {return this.vdom.cn[0]}
            }),
            framed = build({className: Framed.config.className, id: 'orders', vdom: {cn: [{tag: 'p'}], title: 'Frame'}});

        expect([framed.vdom.id, framed.vdom.cn[0].id]).toEqual(['orders__wrapper', 'orders']);
        expect(framed.toConfig().id).toBe('orders');
        expect(JSON.stringify(framed.toConfig().vdom)).not.toContain('orders')
    });

    test('a component that scrolls says so once', () => {
        [true, 'x', 'y'].forEach(scrollable => {
            expect(build({className: 'Neo.component.Base', scrollable}).toConfig()).toEqual({className: 'Neo.component.Base', scrollable})
        });

        const data = {className: 'Neo.component.Base', scrollable: 'y', style: {overflowX: 'hidden'}};

        expect(build(data).toConfig()).toEqual(data)
    });

    test('what an owner adds to an instance stays out, and so does an instance that nobody asked for', () => {
        class Helper extends core.Base {
            static config = {className: 'Test.Unit.Core.Blueprint.Helper', limit_: 5, owner: null}
        }

        Helper = Neo.setupClass(Helper);

        class Owner extends core.Base {
            static config = {className: 'Test.Unit.Core.Blueprint.Owner', chosen_: null, helper_: null}

            beforeSetChosen(value) {return value && ClassSystemUtil.beforeSetInstance(value, Helper, {owner: this})}
            beforeSetHelper(value) {return ClassSystemUtil.beforeSetInstance(value, Helper, {limit: 7, owner: this})}
        }

        Owner = Neo.setupClass(Owner);

        const
            missing     = [],
            {className} = Owner.config,
            helper      = Helper.config.className,
            owner       = Neo.create(Owner);

        expect(owner.toConfig({missing})).toEqual({className});

        owner.helper.limit = 9;
        expect(owner.toConfig({missing})).toEqual({className, helper: {className: helper, limit: 9}});

        // `null` means none here, so a helper that somebody asked for has to be said, even if it says nothing else
        owner.chosen = {};
        expect(owner.toConfig({missing})).toEqual({chosen: {className: helper}, className, helper: {className: helper, limit: 9}});
        expect(missing).toEqual([]);

        const copy = Neo.create(owner.toConfig());

        expect([copy.chosen.limit, copy.helper.limit, copy.helper.owner]).toEqual([5, 9, copy])
    });

    test('a child that a container makes for a config of its own is measured by that config, not as one of its items', () => {
        class Shell extends Container {
            static config = {className: 'Test.Unit.Core.Blueprint.Shell', view_: null}

            beforeSetView(value) {return ClassSystemUtil.beforeSetInstance(value, Button, {text: 'Main'})}
            getAuthoredItems()   {}

            onConstructed() {
                super.onConstructed();
                this.add(this.view)
            }
        }

        Shell = Neo.setupClass(Shell);

        const {className} = Shell.config, shell = build({className});

        expect(shell.items).toEqual([shell.view]);
        expect(shell.toConfig()).toEqual({className});

        shell.view.text = 'Orders';
        expect(shell.toConfig()).toEqual({className, view: {className: 'Neo.button.Base', text: 'Orders'}})
    });

    test('a handler keeps its name, also after a click has resolved it', () => {
        const
            calls      = [],
            controller = Neo.setupClass(class extends Controller {
                static config = {className: 'Test.Unit.Core.Blueprint.Controller'}
                onAdd()       {calls.push('add')}
            }),
            container  = build({className: 'Neo.container.Base'}, {controller, items: [{module: Button, handler: 'onAdd', text: 'Add'}]}),
            [button]   = container.items;

        button.onClick({component: button});
        expect(calls).toEqual(['add']);
        expect(button.toConfig()).toEqual({className: 'Neo.button.Base', handler: 'onAdd', text: 'Add'})
    });

    test('a function is named as missing, and the rest still builds', () => {
        const missing = [], container = build({className: 'Neo.container.Base'}, {
            items: [{module: Button, handler: () => {}, text: 'A'}, {module: Container, items: [{
                domListeners: {click: () => {}, scope: InstanceManager},
                module      : Label,
                text        : 'B'
            }]}]
        });

        const data = container.toConfig({missing});

        expect(missing).toEqual([
            'items[0].handler',
            'items[1].items[0].domListeners[0].click',
            'items[1].items[0].domListeners[0].scope'
        ]);
        expect(data.items).toEqual([
            {className: 'Neo.button.Base', text: 'A'},
            {className: 'Neo.container.Base', items: [{className: 'Neo.component.Label', text: 'B'}]}
        ]);
        expect(build(data).toConfig()).toEqual(data)
    });

    test('an instance, a class and a date become JSON, and an instance around the value is missing', () => {
        const
            {className} = Values.config,
            inner       = Neo.create(Values, {limits: {max: 20}, startDate: new Date(Date.UTC(2027, 0, 2))}),
            outer       = Neo.create(Values, {itemClass: Button, partner: inner}),
            missing     = [];

        inner.partner = outer;

        expect(outer.changes).toBeGreaterThan(0);
        expect(outer.toConfig({missing})).toEqual({
            className,
            itemClass: 'Neo.button.Base',
            partner  : {className, limits: {max: 20, min: 0}, startDate: '2027-01-02T00:00:00.000Z'}
        });
        expect(missing).toEqual(['partner.partner']);

        inner.destroy();
        outer.destroy()
    });

    test('reading registers no dependency and creates no instance', () => {
        const
            container = build({className: 'Neo.container.Base', items: [{text: 'A'}], layout: {className: 'Neo.layout.Fit'}}),
            ids       = InstanceManager.items.map(({id}) => id);

        let effect = new Effect({fn: () => container.toConfig()}),
            runs   = 0;

        expect(effect.dependencies.size).toBe(0);
        expect(InstanceManager.items.map(({id}) => id)).toEqual(ids);
        effect.destroy();

        effect = new Effect({fn: () => {runs++; container.toConfig(); return container.width}});
        container.items[0].text = 'B';
        expect(runs).toBe(1);
        container.width = 100;
        expect(runs).toBe(2);
        effect.destroy()
    });

    test('a descriptor without a value adds a rule to an inherited config and keeps its default', () => {
        const Fixed = Neo.setupClass(class extends Button {
            static config = {
                className: 'Test.Unit.Core.Blueprint.Fixed',
                text     : 'Fixed',
                ui       : {[isDescriptor]: true, blueprint: false}
            }
        });

        expect(Fixed.config.ui).toBe(Button.config.ui);
        expect(build({className: Fixed.config.className, text: 'Free', ui: 'ghost'}).toConfig())
            .toEqual({className: Fixed.config.className, text: 'Free'});
        expect(build({className: 'Neo.button.Base', ui: 'ghost'}).toConfig()).toEqual({className: 'Neo.button.Base', ui: 'ghost'})
    });

    test('a plain non-config field holding a NeoInstance goes to missing and rebuilds cleanly', () => {
        const
            Collaborator = Neo.setupClass(class extends core.Base {
                static config = {className: 'Test.Unit.Core.Blueprint.Collaborator', label: 'aux'}
            }),
            Host = Neo.setupClass(class extends Component {
                static config = {className: 'Test.Unit.Core.Blueprint.Host'}

                helper = null
            }),
            host    = build({className: Host.config.className, text: 'Ready'}),
            helper  = Neo.create(Collaborator, {label: 'live'}),
            missing = [];

        instances.push(helper);
        host.set({helper});

        const data = host.toConfig({missing});

        expect(missing).toEqual(['helper']);
        expect(data).toEqual({className: Host.config.className, text: 'Ready'});
        expect(data.helper).toBeUndefined();

        const rebuilt = build(data);

        expect(rebuilt.text).toBe('Ready');
        expect(rebuilt.helper).toBeNull()
    });

    test('toJSON() stays the view for inspection', () => {
        const container = build({className: 'Neo.container.Base', items: [{text: 'A'}]});

        expect(container.toJSON().items).toEqual([container.items[0].id])
    })
});
