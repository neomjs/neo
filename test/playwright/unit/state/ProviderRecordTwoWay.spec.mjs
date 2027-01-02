import {setup} from '../../setup.mjs';

const appName = 'StateProviderRecordTwoWayTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import CheckBox        from '../../../../src/form/field/CheckBox.mjs';
import Component       from '../../../../src/component/Base.mjs';
import Container       from '../../../../src/container/Base.mjs';
import DateField       from '../../../../src/form/field/Date.mjs';
import Effect          from '../../../../src/core/Effect.mjs';
import Label           from '../../../../src/component/Label.mjs';
import List            from '../../../../src/list/Base.mjs';
import Model           from '../../../../src/data/Model.mjs';
import NumberField     from '../../../../src/form/field/Number.mjs';
import RecordFactory   from '../../../../src/data/RecordFactory.mjs';
import SelectField     from '../../../../src/form/field/Select.mjs';
import StateProvider   from '../../../../src/state/Provider.mjs';
import Store           from '../../../../src/data/Store.mjs';
import TextField       from '../../../../src/form/field/Text.mjs';

class RecordBoundComponent extends Component {
    static config = {
        className: 'Test.Unit.State.ProviderRecordTwoWay.RecordBoundComponent',
        appName,
        city_    : null
    }
}
RecordBoundComponent = Neo.setupClass(RecordBoundComponent);

class MemberEditorView extends Container {
    static config = {
        className    : 'Test.Unit.State.ProviderRecordTwoWay.MemberEditorView',
        appName,
        layout       : {ntype: 'hbox', align: 'stretch'},
        stateProvider: {
            module: StateProvider,
            data  : {
                selected: null
            },
            stores: {
                members: {
                    module: Store,
                    data  : [
                        {id: 1, name: 'Emmy',   role: 'Architect', teamSize: 6, startDate: '2025-03-01', active: true},
                        {id: 2, name: 'Maryam', role: 'Lead',      teamSize: 4, startDate: '2025-07-15', active: true},
                        {id: 3, name: 'Sophie', role: 'Research',  teamSize: 3, startDate: '2026-01-10', active: false}
                    ]
                }
            }
        },
        items: [{
            module       : List,
            bind         : {store: 'stores.members'},
            displayField : 'name',
            reference    : 'member-list',
            selectedIndex: 0,
            listeners    : {
                itemClick: 'up.onMemberClick'
            }
        }, {
            module      : Container,
            layout      : {ntype: 'vbox', align: 'stretch'},
            itemDefaults: {flex: 'none', labelPosition: 'left', labelWidth: 100},
            items       : [{
                module   : TextField,
                bind     : {value: {key: 'selected.name', twoWay: true}},
                labelText: 'Name',
                reference: 'name-field'
            }, {
                module   : SelectField,
                bind     : {value: {key: 'selected.role', twoWay: true}},
                labelText: 'Role',
                options  : ['Architect', 'Lead', 'Research'],
                reference: 'role-field'
            }, {
                module   : NumberField,
                bind     : {value: {key: 'selected.teamSize', twoWay: true}},
                labelText: 'Team size',
                maxValue : 50,
                minValue : 1,
                reference: 'team-size-field'
            }, {
                module   : DateField,
                bind     : {value: {key: 'selected.startDate', twoWay: true}},
                labelText: 'Start date',
                reference: 'start-date-field'
            }, {
                module   : CheckBox,
                bind     : {checked: {key: 'selected.active', twoWay: true}},
                labelText: 'Active',
                reference: 'active-field'
            }]
        }]
    }

    onConstructed() {
        super.onConstructed();

        let provider = this.getStateProvider();

        provider.setData({selected: provider.getStore('members').getAt(0)})
    }

    onMemberClick({record}) {
        this.setState({selected: record})
    }
}
MemberEditorView = Neo.setupClass(MemberEditorView);

/**
 * @summary Verifies two-way binding and `setData()` writes against Record fields in `Neo.state.Provider`.
 */
test.describe('Neo.state.Provider two-way Record field writes', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(instance => instance && !instance.isDestroyed && instance.destroy())
    });

    const track = instance => {
        owned.push(instance);
        return instance
    };

    test('two-way binding writes back into the underlying Record and fires one Store recordChange', () => {
        const store = track(Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'}
                ]
            },
            data: [{id: 1, name: 'Emmy'}]
        }));

        const events = [];
        store.on('recordChange', data => events.push(data));

        const component = track(Neo.create(RecordBoundComponent, {
            stateProvider: {module: StateProvider, data: {selected: null}},
            bind         : {text: {key: 'selected.name', twoWay: true}}
        }));

        const provider = component.getStateProvider();

        provider.setData({selected: store.get(1)});
        expect(component.text).toBe('Emmy');
        expect(events).toHaveLength(0);

        component.text = 'Maryam';

        expect(provider.getData('selected')).toBe(store.get(1));
        expect(provider.getData('selected.name')).toBe('Maryam');
        expect(store.get(1).name).toBe('Maryam');
        expect(events).toHaveLength(1);
        expect(events[0].record).toBe(store.get(1));
        expect(events[0].fields).toEqual([{name: 'name', oldValue: 'Emmy', value: 'Maryam'}])
    });

    test('multi-field setData targeting the same Record coalesces into one record.set() and one recordChange', () => {
        const store = track(Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'},
                    {name: 'role', type: 'String'}
                ]
            },
            data: [
                {id: 1, name: 'Emmy',  role: 'Member'},
                {id: 2, name: 'Grace', role: 'Member'}
            ]
        }));

        const first  = store.get(1),
              second = store.get(2),
              events = [];

        store.on('recordChange', ({fields, record}) => events.push({fields, record}));

        let firstSetCalls  = 0,
            secondSetCalls = 0;

        const origFirstSet  = first.set.bind(first),
              origSecondSet = second.set.bind(second);

        first.set  = fields => {firstSetCalls++;  return origFirstSet(fields)};
        second.set = fields => {secondSetCalls++; return origSecondSet(fields)};

        const provider = track(Neo.create(StateProvider, {
            data: {
                alias   : first,
                other   : second,
                selected: first
            }
        }));

        // 1. Flat dotted keys targeting the same record
        const versionBefore = first.version;
        provider.setData({'selected.name': 'Maryam', 'selected.role': 'Lead'});

        expect(firstSetCalls).toBe(1);
        expect(first.version).toBe(versionBefore + 1);
        expect(first.name).toBe('Maryam');
        expect(first.role).toBe('Lead');
        expect(provider.getData('selected.name')).toBe('Maryam');
        expect(provider.getData('selected.role')).toBe('Lead');
        expect(provider.getData('alias.name')).toBe('Maryam');
        expect(events).toHaveLength(1);
        expect(events[0].fields.map(f => f.name)).toEqual(['name', 'role']);

        // 2. Nested object syntax targeting the same record
        events.length = 0;
        firstSetCalls = 0;

        provider.setData({selected: {name: 'Ada', role: 'Architect'}});

        expect(firstSetCalls).toBe(1);
        expect(first.name).toBe('Ada');
        expect(first.role).toBe('Architect');
        expect(events).toHaveLength(1);
        expect(events[0].fields.map(f => f.name)).toEqual(['name', 'role']);

        // 3. Two distinct paths to the SAME record + a second record in one setData call
        events.length  = 0;
        firstSetCalls  = 0;
        secondSetCalls = 0;

        provider.setData({
            'selected.name': 'Sophie',
            'alias.role'   : 'Research',
            'other.name'   : 'Julia'
        });

        expect(firstSetCalls).toBe(1);
        expect(secondSetCalls).toBe(1);
        expect(first.name).toBe('Sophie');
        expect(first.role).toBe('Research');
        expect(second.name).toBe('Julia');
        expect(events).toHaveLength(2)
    });

    test('nested record fields write through record.set() while preserving sibling nested properties', () => {
        const store = track(Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'},
                    {name: 'meta', type: 'Object'},
                    {
                        name  : 'address',
                        fields: [
                            {name: 'city', type: 'String'},
                            {name: 'zip',  type: 'String'}
                        ]
                    }
                ]
            },
            data: [
                {id: 1, name: 'Emmy', meta: {tag: 'v1'}, address: {city: 'Berlin', zip: '10115'}},
                {id: 2, name: 'Bare'}
            ]
        }));

        const record = store.get(1),
              bare   = store.get(2),
              events = [];

        store.on('recordChange', ({fields, record: changed}) => events.push({fields, record: changed}));

        const component = track(Neo.create(RecordBoundComponent, {
            stateProvider: {
                module: StateProvider,
                data  : {
                    bare,
                    selected: record,
                    wrapper : {nested: record}
                }
            },
            bind: {
                city: {key: 'selected.address.city', twoWay: true}
            }
        }));

        const provider = component.getStateProvider();

        expect(component.city).toBe('Berlin');

        // Two-way edit on nested record field
        component.city = 'Munich';

        expect(record.get('address.city')).toBe('Munich');
        expect(record.get('address.zip')).toBe('10115');
        expect(provider.getData('selected')).toBe(record);
        expect(provider.getData('selected.address.city')).toBe('Munich');
        expect(provider.getData('selected.address.zip')).toBe('10115');
        expect(provider.getData('selected.address')).toEqual({city: 'Munich', zip: '10115'});
        expect(events).toHaveLength(1);
        expect(events[0].fields).toEqual([{name: 'address.city', oldValue: 'Berlin', value: 'Munich'}]);

        // Nested object syntax preserves sibling zip too
        events.length = 0;
        provider.setData({selected: {address: {city: 'Hamburg'}}});

        expect(record.get('address.city')).toBe('Hamburg');
        expect(record.get('address.zip')).toBe('10115');
        expect(component.city).toBe('Hamburg');
        expect(events).toHaveLength(1);

        // Object-typed field (not nested fields[]) passes whole object directly to record.set()
        events.length = 0;
        provider.setData('selected.meta', {tag: 'v2', level: 3});

        expect(record.meta).toEqual({tag: 'v2', level: 3});
        expect(provider.getData('selected.meta')).toEqual({tag: 'v2', level: 3});
        expect(events).toHaveLength(1);

        // Record stored inside a nested plain object path (`wrapper.nested`)
        events.length = 0;
        provider.setData('wrapper.nested.name', 'Maryam');

        expect(record.name).toBe('Maryam');
        expect(provider.getData('wrapper.nested')).toBe(record);
        expect(provider.getData('selected.name')).toBe('Maryam');
        expect(events).toHaveLength(1);

        // Initially absent nested scope on a record creates cleanly on write
        events.length = 0;
        provider.setData('bare.address.city', 'Bonn');

        expect(bare.get('address.city')).toBe('Bonn');
        expect(provider.getData('bare.address.city')).toBe('Bonn');
        expect(provider.getData('bare.address')).toEqual({city: 'Bonn'});
        expect(events).toHaveLength(1)
    });

    test('form fields (text, number, date, select, checkbox) edit a Record via twoWay with no handler and siblings follow', () => {
        const store = track(Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',        type: 'Integer'},
                    {name: 'name',      type: 'String'},
                    {name: 'age',       type: 'Integer'},
                    {name: 'startDate', type: 'String'},
                    {name: 'role',      type: 'String'},
                    {name: 'active',    type: 'Boolean'}
                ]
            },
            data: [
                {id: 1, name: 'Emmy', age: 32, startDate: '2025-03-01', role: 'member', active: true}
            ]
        }));

        const record = store.get(1),
              events = [];

        store.on('recordChange', ({fields}) => events.push(fields.map(f => f.name)));

        const container = track(Neo.create(Container, {
            appName,
            stateProvider: {
                module: StateProvider,
                data  : {selected: record}
            },
            items: [{
                module   : TextField,
                bind     : {value: {key: 'selected.name', twoWay: true}},
                reference: 'name'
            }, {
                module   : NumberField,
                bind     : {value: {key: 'selected.age', twoWay: true}},
                maxValue : 120,
                minValue : 0,
                reference: 'age'
            }, {
                module   : DateField,
                bind     : {value: {key: 'selected.startDate', twoWay: true}},
                reference: 'startDate'
            }, {
                module   : SelectField,
                bind     : {value: {key: 'selected.role', twoWay: true}},
                options  : ['member', 'lead', 'architect'],
                reference: 'role'
            }, {
                module   : CheckBox,
                bind     : {checked: {key: 'selected.active', twoWay: true}},
                reference: 'active'
            }, {
                module   : Label,
                bind     : {text: data => `${data['selected.name']} (${data['selected.role']}, ${data['selected.age']}, ${data['selected.startDate']}, ${data['selected.active']})`},
                reference: 'summary'
            }]
        }));

        const nameField      = container.getReference('name'),
              ageField       = container.getReference('age'),
              startDateField = container.getReference('startDate'),
              roleField      = container.getReference('role'),
              activeField    = container.getReference('active'),
              summaryLabel   = container.getReference('summary');

        expect([nameField.value, ageField.value, startDateField.value, roleField.value, activeField.checked])
            .toEqual(['Emmy', 32, '2025-03-01', 'member', true]);
        expect(summaryLabel.text).toBe('Emmy (member, 32, 2025-03-01, true)');

        nameField.value      = 'Maryam';
        ageField.value       = 36;
        startDateField.value = '2026-06-15';
        roleField.value      = 'lead';
        activeField.checked  = false;

        expect(record.name).toBe('Maryam');
        expect(record.age).toBe(36);
        expect(record.startDate).toBe('2026-06-15');
        expect(record.role).toBe('lead');
        expect(record.active).toBe(false);
        expect(summaryLabel.text).toBe('Maryam (lead, 36, 2026-06-15, false)');
        expect(events).toEqual([['name'], ['age'], ['startDate'], ['role'], ['active']])
    });

    test('guide example: List + 5-field form edits the selected Store record with zero form change handlers', () => {
        const view          = track(Neo.create(MemberEditorView)),
              provider      = view.getStateProvider(),
              store         = provider.getStore('members'),
              list          = view.getReference('member-list'),
              nameField     = view.getReference('name-field'),
              roleField     = view.getReference('role-field'),
              teamSizeField = view.getReference('team-size-field'),
              dateField     = view.getReference('start-date-field'),
              activeField   = view.getReference('active-field');

        // Initial selection is row 0 (Emmy)
        expect(nameField.value).toBe('Emmy');
        expect(roleField.value).toBe('Architect');
        expect(teamSizeField.value).toBe(6);
        expect(dateField.value).toBe('2025-03-01');
        expect(activeField.checked).toBe(true);

        // Edit row 0 through the 5 bound fields — no handlers on any field
        nameField.value     = 'Emmy Noether';
        roleField.value     = 'Lead';
        teamSizeField.value = 8;
        dateField.value     = '2025-04-01';
        activeField.checked = false;

        expect(store.get(1).toJSON()).toEqual({
            id       : 1,
            name     : 'Emmy Noether',
            role     : 'Lead',
            teamSize : 8,
            startDate: '2025-04-01',
            active   : false
        });
        expect(list.vdom.cn[0].html).toBe('Emmy Noether');

        // Select row 2 via List itemClick -> form switches to Maryam and edits row 2 only
        list.fire('itemClick', {record: store.get(2)});
        expect(nameField.value).toBe('Maryam');
        expect(roleField.value).toBe('Lead');

        nameField.value = 'Maryam Mirzakhani';
        expect(store.get(2).name).toBe('Maryam Mirzakhani');
        expect(store.get(1).name).toBe('Emmy Noether');
        expect(list.vdom.cn[1].html).toBe('Maryam Mirzakhani')
    });

    test('replacing or clearing a Record detaches old listeners and late writes never mutate the old Record', () => {
        const store = track(Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'}
                ]
            },
            data: [
                {id: 1, name: 'Emmy'},
                {id: 2, name: 'Grace'}
            ]
        }));

        const recordA = store.get(1),
              recordB = store.get(2);

        const component = track(Neo.create(RecordBoundComponent, {
            stateProvider: {module: StateProvider, data: {selected: recordA}},
            bind         : {text: {key: 'selected.name', twoWay: true}}
        }));

        const provider = component.getStateProvider();

        expect(component.text).toBe('Emmy');

        // Replace recordA with recordB
        provider.setData({selected: recordB});
        expect(component.text).toBe('Grace');

        // External write to detached recordA must not affect component or provider
        recordA.set({name: 'GhostA'});
        expect(component.text).toBe('Grace');
        expect(provider.getData('selected.name')).toBe('Grace');

        // Late two-way write reaches recordB and never mutates recordA
        component.text = 'Grace Hopper';
        expect(recordB.name).toBe('Grace Hopper');
        expect(recordA.name).toBe('GhostA');

        // Clear selected to null: detaches recordB, clears component, and late writes never touch recordB
        provider.setData({selected: null});
        expect(component.text).toBeNull();

        recordB.set({name: 'GhostB'});
        expect(component.text).toBeNull();

        component.text = 'DraftWhileUnselected';
        expect(recordB.name).toBe('GhostB');
        expect(recordA.name).toBe('GhostA');

        // Replace + field write in the same setData call writes to the new record
        provider.setData({selected: recordA, 'selected.name': 'Emmy Updated'});
        expect(recordA.name).toBe('Emmy Updated');
        expect(recordB.name).toBe('GhostB');
        expect(component.text).toBe('Emmy Updated')
    });

    test('two Providers sharing one Record stay synchronized on either write with zero infinite loop', () => {
        const store = track(Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'}
                ]
            },
            data: [{id: 1, name: 'Emmy'}]
        }));

        const record = store.get(1);

        const compA = track(Neo.create(RecordBoundComponent, {
            stateProvider: {module: StateProvider, data: {selected: record}},
            bind         : {text: {key: 'selected.name', twoWay: true}}
        }));

        const compB = track(Neo.create(RecordBoundComponent, {
            stateProvider: {module: StateProvider, data: {current: record}},
            bind         : {text: {key: 'current.name', twoWay: true}}
        }));

        const providerA = compA.getStateProvider(),
              providerB = compB.getStateProvider();

        let recordSetCalls = 0,
            recordChanges  = 0,
            setDataACalls  = 0,
            setDataBCalls  = 0;

        const origRecordSet = record.set.bind(record),
              origSetDataA  = providerA.setData.bind(providerA),
              origSetDataB  = providerB.setData.bind(providerB);

        record.set        = fields => {recordSetCalls++; return origRecordSet(fields)};
        providerA.setData = (...args) => {setDataACalls++; return origSetDataA(...args)};
        providerB.setData = (...args) => {setDataBCalls++; return origSetDataB(...args)};

        store.on('recordChange', () => recordChanges++);

        // Edit from compA -> propagates to record, providerA, providerB, compB without echo
        compA.text = 'Maryam';

        expect(record.name).toBe('Maryam');
        expect(compA.text).toBe('Maryam');
        expect(compB.text).toBe('Maryam');
        expect(providerA.getData('selected.name')).toBe('Maryam');
        expect(providerB.getData('current.name')).toBe('Maryam');
        expect(recordSetCalls).toBe(1);
        expect(recordChanges).toBe(1);
        expect(setDataACalls).toBe(1);
        expect(setDataBCalls).toBe(0);

        // Edit from compB -> propagates back to record, providerB, providerA, compA without echo
        recordSetCalls = recordChanges = setDataACalls = setDataBCalls = 0;

        compB.text = 'Sophie';

        expect(record.name).toBe('Sophie');
        expect(compA.text).toBe('Sophie');
        expect(compB.text).toBe('Sophie');
        expect(providerA.getData('selected.name')).toBe('Sophie');
        expect(providerB.getData('current.name')).toBe('Sophie');
        expect(recordSetCalls).toBe(1);
        expect(recordChanges).toBe(1);
        expect(setDataACalls).toBe(0);
        expect(setDataBCalls).toBe(1)
    });

    test('read-only, validation-refused, converted, frozen, and store-less records match record.set() with no divergence', () => {
        const {warn} = console,
              warns  = [];

        console.warn = (...args) => warns.push(args.join(' '));

        try {
            const model = track(Neo.create(Model, {
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'code',  type: 'String',  minLength: 2, nullable: false},
                    {name: 'count', type: 'Integer'},
                    {name: 'label', calculate: data => `Code:${data.code}`},
                    {name: 'virt',  virtual: true, calculate: data => `${data.code}!`}
                ]
            }));

            // Store-less record
            const storelessA = RecordFactory.createRecord(model, {id: 1, code: 'AB', count: 5}),
                  storelessB = RecordFactory.createRecord(model, {id: 2, code: 'CD', count: 10});

            const comp1 = track(Neo.create(RecordBoundComponent, {
                stateProvider: {module: StateProvider, data: {selected: storelessA}},
                bind         : {text: {key: 'selected.code', twoWay: true}}
            }));

            const comp2 = track(Neo.create(RecordBoundComponent, {
                stateProvider: {module: StateProvider, data: {selected: storelessA}},
                bind         : {text: {key: 'selected.code', twoWay: true}}
            }));

            const provider1 = comp1.getStateProvider(),
                  provider2 = comp2.getStateProvider();

            // 1. Store-less record writes cleanly and syncs across two providers
            comp1.text = 'EF';
            expect(storelessA.code).toBe('EF');
            expect(storelessA.label).toBe('Code:EF');
            expect(provider1.getData('selected.code')).toBe('EF');
            expect(provider1.getData('selected.label')).toBe('Code:EF');
            expect(comp2.text).toBe('EF');
            expect(provider2.getData('selected.code')).toBe('EF');

            // 2. Validation-refused writes keep state and record aligned (zero divergence)
            provider1.setData('selected.code', 'X');
            expect(storelessA.code).toBe('EF');
            expect(provider1.getData('selected.code')).toBe('EF');

            provider1.setData('selected.code', null);
            expect(storelessA.code).toBe('EF');
            expect(provider1.getData('selected.code')).toBe('EF');

            // 3. Calculated and virtual (read-only) fields ignore direct writes identically to record.set()
            provider1.setData('selected.label', 'Hacked');
            expect(storelessA.label).toBe('Code:EF');
            expect(provider1.getData('selected.label')).toBe('Code:EF');

            provider1.setData('selected.virt', 'Hacked');
            expect(storelessA.virt).toBe('EF!');
            expect(provider1.getData('selected.virt')).toBeUndefined();

            // 4. Converted field coerces through RecordFactory and reflects canonical value in state
            provider1.setData('selected.count', '42');
            expect(storelessA.count).toBe(42);
            expect(provider1.getData('selected.count')).toBe(42);

            // 5. Undeclared fields stay in provider state beside the Record without mutating the Record
            provider1.setData('selected.isEditing', true);
            expect(provider1.getData('selected')).toBe(storelessA);
            expect(provider1.getData('selected.isEditing')).toBe(true);
            expect('isEditing' in storelessA).toBe(false);

            // 6. Frozen record data throws TypeError identically to record.set(), leaves zero divergence,
            //    and leaves subsequent writes working cleanly (local per-call write map)
            const frozenRecord = RecordFactory.createRecord(model, {id: 3, code: 'LOCKED', count: 1});
            Object.freeze(frozenRecord[Symbol.for('data')]);

            provider1.setData({frozen: frozenRecord, other: storelessB});

            expect(() => provider1.setData('frozen.code', 'MUTATED')).toThrow(TypeError);
            expect(frozenRecord.code).toBe('LOCKED');
            expect(provider1.getData('frozen.code')).toBe('LOCKED');

            // Subsequent writes after a thrown record.set() must continue working cleanly
            provider1.setData('other.code', 'OK');
            expect(storelessB.code).toBe('OK');
            expect(provider1.getData('other.code')).toBe('OK');

            expect(warns.length).toBeGreaterThanOrEqual(2)
        } finally {
            console.warn = warn
        }
    });

    test('hierarchical child providers, re-entrant listeners, and active Effects handle Record writes cleanly', () => {
        const store = track(Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',     type: 'Integer'},
                    {name: 'name',   type: 'String'},
                    {name: 'status', type: 'String'}
                ]
            },
            data: [{id: 1, name: 'Emmy', status: 'idle'}]
        }));

        const record         = store.get(1),
              parentProvider = track(Neo.create(StateProvider, {data: {selected: record, trigger: 1}})),
              childProvider  = track(Neo.create(StateProvider, {parent: parentProvider}));

        // 1. Child provider writes to parent-owned Record without creating a child shadow
        childProvider.setData({'selected.name': 'Maryam', 'selected.status': 'active'});

        expect(record.name).toBe('Maryam');
        expect(record.status).toBe('active');
        expect(parentProvider.getData('selected.name')).toBe('Maryam');
        expect(childProvider.getData('selected.name')).toBe('Maryam');
        expect(childProvider.getDataConfig('selected.name')).toBeNull();

        // 2. Re-entrant setData inside a recordChange listener starts an independent flush cleanly
        const onRecordChange = ({fields}) => {
            if (fields.some(f => f.name === 'name' && f.value === 'TriggerCascade')) {
                parentProvider.setData('selected.status', 'cascaded')
            }
        };

        store.on('recordChange', onRecordChange);
        parentProvider.setData('selected.name', 'TriggerCascade');
        store.un('recordChange', onRecordChange);

        expect(record.name).toBe('TriggerCascade');
        expect(record.status).toBe('cascaded');
        expect(parentProvider.getData('selected.status')).toBe('cascaded');

        // 3. Writing a Record field inside an active Effect adds zero false dependencies
        let effectRuns = 0;

        const effect = track(new Effect(() => {
            effectRuns++;
            const step = parentProvider.getData('trigger');
            parentProvider.setData('selected.name', `Step-${step}`)
        }));

        expect(effectRuns).toBe(1);
        expect(record.name).toBe('Step-1');
        expect(effect.dependencies.size).toBe(1);

        // External mutations to record must not re-run the write-only effect
        record.set({name: 'External', status: 'changed'});
        expect(effectRuns).toBe(1);

        parentProvider.setData('trigger', 2);
        expect(effectRuns).toBe(2);
        expect(record.name).toBe('Step-2');
        expect(effect.dependencies.size).toBe(1)
    })
});
