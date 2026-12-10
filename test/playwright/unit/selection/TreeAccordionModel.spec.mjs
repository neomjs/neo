import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: 'TreeAccordionModelUnitTest'
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import ComponentManager   from '../../../../src/manager/Component.mjs';
import TreeAccordionModel from '../../../../src/selection/TreeAccordionModel.mjs';

/**
 * @summary Keyboard navigation of `Neo.selection.TreeAccordionModel`.
 *
 * Drives the model with a mock view, as RowModelTreeKeys.spec does. The store holds the visible records in tree order,
 * the way `Neo.data.TreeStore` projects them.
 *
 * Fixture (`*` marks an expanded folder, `+` a collapsed one):
 *
 *     a*              root
 *       a1*             last child of a
 *         a1a             leaf, last child of a1
 *     b               root leaf
 *     c*              root, expanded, no children
 *     d+              last root, collapsed folder
 */
class MockView extends Neo.core.Base {
    static observable = true;

    static config = {
        className: 'Test.Unit.Selection.TreeAccordionModel.MockView'
    }

    domListeners = [];
    fired        = [];

    getItemId(id) {
        return 'item-' + id
    }

    getItemRecordId(itemId) {
        return itemId.slice(5)
    }

    getKeyProperty() {
        return 'id'
    }
}
MockView = Neo.setupClass(MockView);

const records = {
    a  : {id: 'a',   parentId: null, isLeaf: false, collapsed: false},
    a1 : {id: 'a1',  parentId: 'a',  isLeaf: false, collapsed: false},
    a1a: {id: 'a1a', parentId: 'a1', isLeaf: true},
    b  : {id: 'b',   parentId: null, isLeaf: true},
    c  : {id: 'c',   parentId: null, isLeaf: false, collapsed: false},
    d  : {id: 'd',   parentId: null, isLeaf: false, collapsed: true}
};

const fixtures = [];

/**
 * @param {Object[]} list Visible records in tree order
 * @returns {Object}
 */
function createFixture(list) {
    const store = {
              count: list.length,
              get  : id => list.find(r => r.id === id) || null,
              getAt: index => list[index]
          },
          view  = Neo.create(MockView, {store}),
          model = Neo.create(TreeAccordionModel),
          state = {selection: [], toggled: []};

    view.fire = name => view.fired.push(name);

    ComponentManager.register(view);
    model.view                    = view;
    model.getSelection            = () => state.selection;
    model.deselectAll             = () => {state.selection = []};
    model.selectAndScrollIntoView = itemId => {state.selection = [itemId]};
    model.toggleCollapsed         = (record, itemId, collapse) => state.toggled.push([record.id, collapse]);

    fixtures.push({model, view});

    return {fired: view.fired, model, state}
}

/**
 * @param {Object} fixture
 * @param {String} id Record id to select
 */
function selectRecord({state}, id) {
    state.selection = ['item-' + id]
}

test.describe('Neo.selection.TreeAccordionModel', () => {
    test.afterEach(() => {
        fixtures.splice(0).forEach(({model, view}) => {
            model.destroy();
            ComponentManager.unregister(view);
            view.destroy()
        })
    });

    test('checkNextParentSibling climbs more than one level to the next ancestor sibling', () => {
        const {model} = createFixture([records.a, records.a1, records.a1a, records.b]);

        // a1a -> a1 has no next sibling -> a has next sibling b
        expect(model.checkNextParentSibling(records.a1a)).toBe(records.b);
        expect(model.checkNextParentSibling(records.a1)).toBe(records.b)
    });

    test('checkNextParentSibling returns null at the root instead of throwing', () => {
        const {model} = createFixture([records.a, records.a1, records.a1a]);

        expect(model.checkNextParentSibling(records.a)).toBeNull();
        expect(model.checkNextParentSibling(records.a1a)).toBeNull()
    });

    test('checkNextParentSibling treats a parentId of 0 as a valid key', () => {
        const zero    = {id: 0,   parentId: null, isLeaf: false, collapsed: false},
              kid     = {id: 'k', parentId: 0,    isLeaf: false, collapsed: false},
              leaf    = {id: 'l', parentId: 'k',  isLeaf: true},
              next    = {id: 'n', parentId: null, isLeaf: true},
              {model} = createFixture([zero, kid, leaf, next]);

        expect(model.checkNextParentSibling(leaf)).toBe(next)
    });

    test('ArrowDown on the last leaf of a nested last folder selects the next root', () => {
        const fixture = createFixture([records.a, records.a1, records.a1a, records.b]);

        selectRecord(fixture, 'a1a');
        fixture.model.onNavKey({}, 1);

        expect(fixture.state.selection).toEqual(['item-b']);
        expect(fixture.fired).toEqual([])
    });

    test('ArrowDown on the last root leaf deselects and fires selectPostLastItem', () => {
        const fixture = createFixture([records.a, records.a1, records.a1a, records.b]);

        selectRecord(fixture, 'b');
        expect(() => fixture.model.onNavKey({}, 1)).not.toThrow();

        expect(fixture.state.selection).toEqual([]);
        expect(fixture.fired).toEqual(['selectPostLastItem'])
    });

    test('ArrowDown on the last root, a collapsed folder, deselects and fires selectPostLastItem', () => {
        const fixture = createFixture([records.b, records.d]);

        selectRecord(fixture, 'd');
        expect(() => fixture.model.onNavKey({}, 1)).not.toThrow();

        expect(fixture.state.selection).toEqual([]);
        expect(fixture.fired).toEqual(['selectPostLastItem'])
    });

    test('ArrowDown at the end of the last nested branch fires selectPostLastItem', () => {
        const fixture = createFixture([records.a, records.a1, records.a1a]);

        selectRecord(fixture, 'a1a');
        fixture.model.onNavKey({}, 1);

        expect(fixture.state.selection).toEqual([]);
        expect(fixture.fired).toEqual(['selectPostLastItem'])
    });

    test('ArrowDown on an expanded empty folder advances to the next sibling', () => {
        const fixture = createFixture([records.c, records.d]);

        selectRecord(fixture, 'c');
        fixture.model.onNavKey({}, 1);

        expect(fixture.state.selection).toEqual(['item-d']);
        expect(fixture.fired).toEqual([])
    });

    test('ArrowDown on an expanded empty folder advances to the next ancestor sibling', () => {
        const empty   = {id: 'e', parentId: 'a', isLeaf: false, collapsed: false},
              fixture = createFixture([records.a, empty, records.b]);

        selectRecord(fixture, 'e');
        fixture.model.onNavKey({}, 1);

        expect(fixture.state.selection).toEqual(['item-b'])
    });

    test('ArrowDown on the last expanded empty folder fires selectPostLastItem', () => {
        const fixture = createFixture([records.b, records.c]);

        selectRecord(fixture, 'c');
        fixture.model.onNavKey({}, 1);

        expect(fixture.state.selection).toEqual([]);
        expect(fixture.fired).toEqual(['selectPostLastItem'])
    });

    test('ArrowUp from a child of a folder with the key 0 selects that folder', () => {
        const zero    = {id: 0,   parentId: null, isLeaf: false, collapsed: false},
              kid     = {id: 'k', parentId: 0,    isLeaf: true},
              fixture = createFixture([zero, kid]);

        selectRecord(fixture, 'k');
        fixture.model.onNavKey({}, -1);

        expect(fixture.state.selection).toEqual(['item-0'])
    });

    test('ArrowDown on an expanded folder with children selects the first child', () => {
        const fixture = createFixture([records.a, records.a1, records.a1a, records.b]);

        selectRecord(fixture, 'a');
        fixture.model.onNavKey({}, 1);

        expect(fixture.state.selection).toEqual(['item-a1'])
    });

    test('ArrowUp selects the previous sibling, then the parent, then fires selectPreFirstItem', () => {
        const fixture = createFixture([records.a, records.a1, records.a1a, records.b]);

        selectRecord(fixture, 'b');
        fixture.model.onNavKey({}, -1);
        expect(fixture.state.selection).toEqual(['item-a']);

        selectRecord(fixture, 'a1a');
        fixture.model.onNavKey({}, -1);
        expect(fixture.state.selection).toEqual(['item-a1']);

        selectRecord(fixture, 'a');
        fixture.model.onNavKey({}, -1);
        expect(fixture.state.selection).toEqual([]);
        expect(fixture.fired).toEqual(['selectPreFirstItem'])
    });

    test('ArrowRight expands a collapsed folder and ArrowLeft collapses an expanded one', () => {
        const fixture = createFixture([records.a, records.a1, records.a1a, records.d]);

        selectRecord(fixture, 'd');
        fixture.model.onKeyDownRight({});
        expect(fixture.state.toggled).toEqual([['d', false]]);

        fixture.state.toggled.length = 0;
        selectRecord(fixture, 'a1');
        fixture.model.view.rootParentsAreCollapsible = true;
        fixture.model.onKeyDownLeft({});
        expect(fixture.state.toggled).toEqual([['a1', true]])
    });

    test('ArrowRight on an expanded folder and ArrowLeft on a leaf navigate instead of toggling', () => {
        const fixture = createFixture([records.a, records.a1, records.a1a, records.b]);

        selectRecord(fixture, 'a');
        fixture.model.onKeyDownRight({});
        expect(fixture.state.selection).toEqual(['item-a1']);

        selectRecord(fixture, 'a1a');
        fixture.model.onKeyDownLeft({});
        expect(fixture.state.selection).toEqual(['item-a1']);
        expect(fixture.state.toggled).toEqual([])
    })
});
