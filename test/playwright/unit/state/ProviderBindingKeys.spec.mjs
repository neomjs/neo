import {setup} from '../../setup.mjs';

const appName = 'StateProviderBindingKeysTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import Store          from '../../../../src/data/Store.mjs';

class BindingKeysComponent extends Component {
    static config = {
        className: 'Test.Unit.State.ProviderBindingKeys.Component',
        appName,
        name_    : null,
        store_   : null
    }
}
BindingKeysComponent = Neo.setupClass(BindingKeysComponent);

const deals = {module: Store, model: {fields: [{name: 'id', type: 'Integer'}]}, data: [{id: 1}, {id: 2}]};

/**
 * @summary Creates a component with a provider, and collects what gets logged as an error until it is destroyed.
 * @param {Object} config
 * @returns {{component: Neo.component.Base, destroy: Function, errors: String[], provider: Neo.state.Provider}}
 */
function create({bind, data={}, formulas=null, stores=null}) {
    const {error} = console, errors = [];

    console.error = (...args) => errors.push(args.join(' '));

    const component = Neo.create(BindingKeysComponent, {bind, stateProvider: {module: StateProvider, data, formulas, stores}});

    return {
        component,
        errors,
        provider: component.getStateProvider(),
        destroy() {
            console.error = error;
            component.destroy()
        }
    }
}

test.describe('What a binding can name', () => {
    test('every name that the state or its stores have, not only the ones that would do for a variable', () => {
        const {component, destroy, errors, provider} = create({
            bind  : {name: 'two words', store: 'stores.my-deals', text: 'my-key', title: 'Q1 (2026)'},
            data  : {'my-key': 'a', 'Q1 (2026)': 'first quarter', 'two words': 'b'},
            stores: {'my-deals': deals}
        });

        try {
            expect([component.text, component.name, component.title]).toEqual(['a', 'b', 'first quarter']);
            expect(component.store.count).toBe(2);

            provider.setData('my-key', 'c');
            expect(component.text).toBe('c');
            expect(errors).toEqual([])
        } finally {
            destroy()
        }
    });

    test('a field of a record, by its path', () => {
        const model                = Neo.create(Model, {fields: [{name: 'firstName', type: 'String'}]}),
              record               = RecordFactory.createRecord(model, {firstName: 'Emmy'}),
              {component, destroy} = create({bind: {text: 'user.firstName'}, data: {user: record}});

        try {
            expect(component.text).toBe('Emmy');

            record.set({firstName: 'Maryam'});
            expect(component.text).toBe('Maryam')
        } finally {
            destroy();
            model.destroy()
        }
    });

    test('a number as a name, which is not the number', () => {
        const {component, destroy} = create({bind: {text: '2026'}, data: {2026: 'this year'}});

        try {
            expect(component.text).toBe('this year')
        } finally {
            destroy()
        }
    });

    test('a name that the state gets later, read and written by the component', () => {
        const {component, destroy, errors, provider} = create({bind: {name: {key: 'last-name', twoWay: true}, text: 'my-key'}});

        try {
            provider.setData({'last-name': 'Noether', 'my-key': 'later'});
            expect([component.name, component.text]).toEqual(['Noether', 'later']);

            component.name = 'Mirzakhani';
            expect(provider.getData('last-name')).toBe('Mirzakhani');
            expect(errors).toEqual([])
        } finally {
            destroy()
        }
    })
});

test.describe('What a binding cannot name', () => {
    test('a condition or a template binds nothing, says once what to write instead, and leaves the others alone', () => {
        const {component, destroy, errors, provider} = create({
            bind: {hidden: '!ready', name: '{title}, {count} times', text: 'title'},
            data: {count: 2, ready: false, title: 'a'}
        });

        try {
            expect([component.hidden, component.name, component.text]).toEqual([false, null, 'a']);
            expect(errors).toHaveLength(2);
            expect(errors[0]).toBe(`${component.id}.hidden: the state has no "!ready". To compute a value, bind a function: data => …`);
            expect(errors[1]).toContain(`${component.id}.name: the state has no "{title}, {count} times"`);

            provider.setData({ready: true, title: 'b'});
            expect([component.hidden, component.text]).toEqual([false, 'b'])
        } finally {
            destroy()
        }
    });

    test('a two-way binding needs data to write into: a function and a store are refused, and nothing is written', () => {
        const {component, destroy, errors, provider} = create({
            bind: {
                name : {key: data => data.title, twoWay: true},
                store: {key: 'stores.deals', twoWay: true},
                text : {key: 'title', twoWay: true}
            },
            data  : {title: 'a'},
            stores: {deals}
        });

        try {
            expect([component.name, component.store, component.text]).toEqual([null, null, 'a']);
            expect(errors).toEqual(['name', 'store'].map(key => `${component.id}.${key}: \`twoWay\` needs the path of a data property as its \`key\``));

            component.name = 'typed';
            expect(provider.data).toEqual({title: 'a'});

            component.text = 'typed';
            expect(provider.getData('title')).toBe('typed')
        } finally {
            destroy()
        }
    });

    test('a formula written as text is reported, and the others run', () => {
        const {destroy, errors, provider} = create({
            data    : {price: 12, quantity: 3},
            formulas: {label: '{quantity} pieces', total: data => data.price * data.quantity}
        });

        try {
            expect(errors).toEqual([`${provider.id}.formulas.label: a formula has to be a function`]);
            expect(provider.getData('label')).toBeUndefined();
            expect(provider.getData('total')).toBe(36)
        } finally {
            destroy()
        }
    })
});

test('Binding a config again ends its old binding, also when the new one is refused', () => {
    const {component, destroy, errors, provider} = create({
        bind: {name: {key: 'label', twoWay: true}, text: 'label'},
        data: {label: 'a', other: 'b'}
    });

    try {
        component.bind = {name: {key: data => data.label, twoWay: true}, text: 'other'};
        provider.createBindings(component);

        expect(errors).toHaveLength(1);
        expect(component.text).toBe('b');

        component.name = component.text = 'typed';
        provider.setData('label', 'c');

        expect([component.name, component.text]).toEqual(['typed', 'typed']);
        expect(provider.getData('label')).toBe('c');

        provider.setData('other', 'd');
        expect(component.text).toBe('d')
    } finally {
        destroy()
    }
});
