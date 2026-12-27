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
import Component       from '../../../../src/component/Base.mjs';
import Container       from '../../../../src/container/Base.mjs';
import Controller      from '../../../../src/controller/Component.mjs';
import Effect          from '../../../../src/core/Effect.mjs';
import FitLayout       from '../../../../src/layout/Fit.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Label           from '../../../../src/component/Label.mjs';
import StateProvider   from '../../../../src/state/Provider.mjs';
import Toolbar         from '../../../../src/toolbar/Base.mjs';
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

    test('toJSON() stays the view for inspection', () => {
        const container = build({className: 'Neo.container.Base', items: [{text: 'A'}]});

        expect(container.toJSON().items).toEqual([container.items[0].id])
    })
});
