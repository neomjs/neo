import {setup} from '../../setup.mjs';

const appName = 'MixinDescriptorsTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';

/**
 * @summary A mixin declares how its configs get cloned, compared and merged. The class that uses the mixin follows it.
 */
class RulesMixin extends core.Base {
    static config = {
        className: 'Neo.test.RulesMixin',
        settings_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {color: 'red', size: {width: 1}}
        },
        tree_: {
            [isDescriptor]: true,
            clone         : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        }
    }
}

RulesMixin = Neo.setupClass(RulesMixin);

class RulesUser extends core.Base {
    static config = {
        className: 'Neo.test.RulesUser',
        mixins   : [RulesMixin]
    }

    treeChanges = 0

    afterSetTree(value, oldValue) {
        oldValue !== undefined && this.treeChanges++
    }
}

RulesUser = Neo.setupClass(RulesUser);

test.describe('Mixin config descriptors', () => {
    test('a class clones and compares a config of its mixin as the mixin declares', () => {
        const user = Neo.create(RulesUser), first = {id: 1}, twin = {id: 1};

        user.tree = first;
        expect(user.tree).toBe(first);

        user.tree = twin;
        expect(user.tree).toBe(twin);
        expect(user.treeChanges).toBe(2);

        user.destroy()
    });

    test('a class merges a config of its mixin as the mixin declares, and leaves the default alone', () => {
        const user = Neo.create(RulesUser, {settings: {size: {height: 2}}});

        expect(user.settings).toEqual({color: 'red', size: {height: 2, width: 1}});
        expect(RulesUser.config.settings).toEqual({color: 'red', size: {width: 1}});
        expect(RulesMixin.config.settings).toEqual({color: 'red', size: {width: 1}});

        user.destroy()
    });

    test('a subclass adds to the rules of the mixin', () => {
        let SubUser = Neo.setupClass(class extends RulesUser {
            static config = {
                className: 'Neo.test.RulesSubUser',
                tree     : {
                    [isDescriptor]: true,
                    cloneOnGet    : 'shallow',
                    value         : null
                }
            }
        });

        expect(SubUser.configDescriptors.tree).toMatchObject({clone: 'none', cloneOnGet: 'shallow'});
        expect(RulesUser.configDescriptors.tree.cloneOnGet).toBeUndefined();
        expect(RulesMixin.configDescriptors.tree.cloneOnGet).toBeUndefined()
    });

    test('a component does not deep-copy the vnode tree it is given', () => {
        const component = Neo.create(Component, {appName}),
              row       = {attributes: {role: 'row'}, childNodes: [], className: [], id: 'mixin-row', nodeName: 'div', style: {}},
              vnode     = {attributes: {}, childNodes: [row], className: [], id: component.id, nodeName: 'div', style: {}};

        component.vnode = vnode;

        // Replacing child components by references renews the nodes themselves. What they hold is still the same.
        expect(component.vnode.childNodes[0].attributes).toBe(row.attributes);

        component.vnode = null;
        component.destroy()
    });

    test('listeners of an instance join the listeners of its class', () => {
        let calls    = [],
            Listener = Neo.setupClass(class extends Component {
                static config = {
                    className: 'Neo.test.ClassListener',
                    listeners: {moved: 'onMoved'}
                }

                onMoved() {
                    calls.push('class')
                }
            }),
            component = Neo.create(Listener, {appName, listeners: {moved2: () => calls.push('instance')}});

        component.fire('moved');
        component.fire('moved2');
        expect(calls).toEqual(['class', 'instance']);

        component.destroy()
    });
});
