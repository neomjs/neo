import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'ControllerComponentTest'
    }
});

import {test, expect}      from '@playwright/test';
import Neo                 from '../../../../src/Neo.mjs';
import * as core           from '../../../../src/core/_export.mjs';
import Component           from '../../../../src/component/Base.mjs';
import ComponentController from '../../../../src/controller/Component.mjs';
import Container           from '../../../../src/container/Base.mjs';
import {resolveCallback}   from '../../../../src/util/Function.mjs';

/**
 * @class Test.Unit.Controller.Component.ControllerA
 * @extends Neo.controller.Component
 */
class ControllerA extends ComponentController {
    static config = {
        className: 'Test.Unit.Controller.Component.ControllerA',
        ntype    : 'test-controller-component-a'
    }

    onActionA() {
        return 'A'
    }

    onSharedAction() {
        return 'shared-A'
    }
}

Neo.setupClass(ControllerA);

/**
 * @class Test.Unit.Controller.Component.ControllerB
 * @extends Neo.controller.Component
 */
class ControllerB extends ComponentController {
    static config = {
        className: 'Test.Unit.Controller.Component.ControllerB',
        ntype    : 'test-controller-component-b'
    }

    onActionB() {
        return 'B'
    }

    onSharedAction() {
        return 'shared-B'
    }
}

Neo.setupClass(ControllerB);

/**
 * @class Test.Unit.Controller.Component.ChildController
 * @extends Neo.controller.Component
 */
class ChildController extends ComponentController {
    static config = {
        className: 'Test.Unit.Controller.Component.ChildController',
        ntype    : 'test-controller-component-child'
    }

    onChildAction() {
        return 'child'
    }
}

Neo.setupClass(ChildController);

/**
 * @class Test.Unit.Controller.Component.ExplicitController
 * @extends Neo.controller.Component
 */
class ExplicitController extends ComponentController {
    static config = {
        className: 'Test.Unit.Controller.Component.ExplicitController',
        ntype    : 'test-controller-component-explicit'
    }

    onExplicitAction() {
        return 'explicit'
    }

    onSharedAction() {
        return 'shared-explicit'
    }
}

Neo.setupClass(ExplicitController);

test.describe('Neo.controller.Component dynamic parent and controller lookup', () => {
    let created = [];

    const track = instance => {
        created.push(instance);
        return instance
    };

    test.afterEach(() => {
        for (const instance of created.reverse()) {
            !instance.isDestroyed && instance.destroy()
        }

        created = []
    });

    test('detached child with own controller resolves parent controller after parentContainer.add(child)', () => {
        const parentContainer = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerA,
            windowId  : 1
        }));

        const child = track(Neo.create(Component, {
            appName   : 'ControllerComponentTest',
            controller: ChildController,
            windowId  : 1
        }));

        expect(child.controller.getParent()).toBeNull();
        expect(child.controller.getHandlerScope('onActionA')).toBeNull();
        expect(child.controller.getHandlerScope('onChildAction')).toBe(child.controller);

        parentContainer.add(child);

        expect(child.controller.getParent()).toBe(parentContainer.controller);
        expect(child.controller.getHandlerScope('onActionA')).toBe(parentContainer.controller);
        expect(child.controller.getHandlerScope('onActionA', null)).toBe(parentContainer.controller);
        expect(child.controller.getHandlerScope('onActionA', child)).toBe(true);
        expect(resolveCallback('onActionA', child)).toEqual({
            fn   : parentContainer.controller.onActionA,
            scope: parentContainer.controller
        })
    });

    test('reparenting and detaching a component without its own controller updates getController() across descendants', () => {
        const leaf = track(Neo.create(Component, {
            appName : 'ControllerComponentTest',
            windowId: 1
        }));

        const branch = track(Neo.create(Container, {
            appName : 'ControllerComponentTest',
            items   : [leaf],
            windowId: 1
        }));

        const containerA = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerA,
            items     : [branch],
            windowId  : 1
        }));

        const containerB = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerB,
            windowId  : 1
        }));

        // Populate any controller lookup path while attached under containerA
        expect(branch.getController()).toBe(containerA.controller);
        expect(leaf.getController()).toBe(containerA.controller);

        // Reparent branch (with deep descendant leaf) to containerB
        containerB.add(branch);

        expect(branch.getController()).toBe(containerB.controller);
        expect(leaf.getController()).toBe(containerB.controller);
        expect(leaf.getController('test-controller-component-b')).toBe(containerB.controller);
        expect(leaf.getController('test-controller-component-a')).toBeNull();
        expect(resolveCallback('onActionB', leaf)).toEqual({
            fn   : containerB.controller.onActionB,
            scope: containerB.controller
        });

        // Detach without destroying: neither branch nor leaf should retain stale controllerB
        containerB.remove(branch, false);

        expect(branch.getController()).toBeNull();
        expect(leaf.getController()).toBeNull()
    });

    test('reparenting and detaching a component with its own controller updates getParent() and getHandlerScope()', () => {
        const containerA = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerA,
            items     : [{
                module    : Component,
                controller: ChildController
            }],
            windowId  : 1
        }));

        const containerB = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerB,
            windowId  : 1
        }));

        const child = track(containerA.items[0]);

        expect(child.controller.getParent()).toBe(containerA.controller);
        expect(child.controller.getHandlerScope('onActionA')).toBe(containerA.controller);
        expect(child.controller.getHandlerScope('onSharedAction')).toBe(containerA.controller);
        expect(child.controller.getHandlerScope('onActionB')).toBeNull();

        containerB.add(child);

        expect(child.controller.getParent()).toBe(containerB.controller);
        expect(child.controller.getHandlerScope('onActionB')).toBe(containerB.controller);
        expect(child.controller.getHandlerScope('onSharedAction')).toBe(containerB.controller);
        expect(child.controller.getHandlerScope('onActionA')).toBeNull();
        expect(resolveCallback('onSharedAction', child)).toEqual({
            fn   : containerB.controller.onSharedAction,
            scope: containerB.controller
        });

        containerB.remove(child, false);

        expect(child.controller.getParent()).toBeNull();
        expect(child.controller.getHandlerScope('onSharedAction')).toBeNull();
        expect(child.controller.getHandlerScope('onChildAction')).toBe(child.controller)
    });

    test('explicit parent override wins over dynamic tree parent and falls back when cleared', () => {
        const explicitOwner = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ExplicitController,
            windowId  : 1
        }));

        const treeOwner = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerA,
            items     : [{
                module    : Component,
                controller: {
                    module: ChildController,
                    parent: explicitOwner.controller
                }
            }],
            windowId  : 1
        }));

        const nextTreeOwner = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerB,
            windowId  : 1
        }));

        const child = track(treeOwner.items[0]);

        expect(child.controller.getParent()).toBe(explicitOwner.controller);
        expect(child.controller.getHandlerScope('onExplicitAction')).toBe(explicitOwner.controller);
        expect(child.controller.getHandlerScope('onSharedAction')).toBe(explicitOwner.controller);
        expect(child.controller.getHandlerScope('onActionA')).toBeNull();
        expect(resolveCallback('onSharedAction', child)).toEqual({
            fn   : explicitOwner.controller.onSharedAction,
            scope: explicitOwner.controller
        });

        // Clearing explicit override resumes dynamic tree traversal (never re-freezes treeOwner.controller)
        child.controller.parent = null;

        expect(child.controller.getParent()).toBe(treeOwner.controller);
        expect(child.controller.getHandlerScope('onActionA')).toBe(treeOwner.controller);
        expect(child.controller.getHandlerScope('onSharedAction')).toBe(treeOwner.controller);
        expect(child.controller.getHandlerScope('onExplicitAction')).toBeNull();

        nextTreeOwner.add(child);

        expect(child.controller.getParent()).toBe(nextTreeOwner.controller);
        expect(child.controller.getHandlerScope('onActionB')).toBe(nextTreeOwner.controller);
        expect(child.controller.getHandlerScope('onActionA')).toBeNull()
    });

    test('reassigning container.controller at runtime immediately reflects across descendants', () => {
        const leaf = track(Neo.create(Component, {
            appName : 'ControllerComponentTest',
            windowId: 1
        }));

        const controlledLeaf = track(Neo.create(Component, {
            appName   : 'ControllerComponentTest',
            controller: ChildController,
            windowId  : 1
        }));

        const wrapper = track(Neo.create(Container, {
            appName : 'ControllerComponentTest',
            items   : [leaf, controlledLeaf],
            windowId: 1
        }));

        const container = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerA,
            items     : [wrapper],
            windowId  : 1
        }));

        const initialController = container.controller;

        expect(container.getController()).toBe(initialController);
        expect(wrapper.getController()).toBe(initialController);
        expect(leaf.getController()).toBe(initialController);
        expect(controlledLeaf.controller.getParent()).toBe(initialController);

        container.controller = ControllerB;

        const replacementController = container.controller;

        expect(replacementController).not.toBe(initialController);
        expect(initialController.isDestroyed).toBe(true);
        expect(container.getController()).toBe(replacementController);
        expect(wrapper.getController()).toBe(replacementController);
        expect(leaf.getController()).toBe(replacementController);
        expect(controlledLeaf.controller.getParent()).toBe(replacementController);
        expect(controlledLeaf.controller.getHandlerScope('onActionB')).toBe(replacementController);
        expect(controlledLeaf.controller.getHandlerScope('onActionA')).toBeNull();

        container.controller = null;

        expect(container.getController()).toBeNull();
        expect(leaf.getController()).toBeNull();
        expect(controlledLeaf.controller.getParent()).toBeNull()
    });

    test('moving a view with its own controller into a container without a controller preserves the previous controller', () => {
        let calledWith = null;

        const explicitOwner = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ExplicitController,
            windowId  : 1
        }));

        const containerA = track(Neo.create(Container, {
            appName   : 'ControllerComponentTest',
            controller: ControllerA,
            items     : [{
                module    : Component,
                controller: ChildController
            }, {
                module: Component
            }, {
                module    : Component,
                controller: {
                    module: ChildController,
                    parent: explicitOwner.controller
                }
            }],
            windowId  : 1
        }));

        const popoutContainer = track(Neo.create(Container, {
            appName : 'ControllerComponentTest',
            windowId: 1
        }));

        const child         = track(containerA.items[0]),
              plainChild    = track(containerA.items[1]),
              explicitChild = track(containerA.items[2]);

        containerA.controller.onActionA = function(data) {
            calledWith = data;
            return 'A'
        };

        child.on('customAction', 'onActionA');

        popoutContainer.add([child, plainChild, explicitChild]);

        expect(child.controller.getParent()).toBe(containerA.controller);
        expect(child.controller.getHandlerScope('onActionA')).toBe(containerA.controller);
        expect(child.controller.getHandlerScope('onChildAction')).toBe(child.controller);
        expect(resolveCallback('onActionA', child)).toEqual({
            fn   : containerA.controller.onActionA,
            scope: containerA.controller
        });

        child.fire('customAction', {tag: 'popout'});
        expect(calledWith).toMatchObject({tag: 'popout'});

        expect(plainChild.getController().getParent()).toBe(containerA.controller);
        expect(resolveCallback('onActionA', plainChild)).toEqual({
            fn   : containerA.controller.onActionA,
            scope: containerA.controller
        });

        expect(explicitChild.controller.getParent()).toBe(explicitOwner.controller)
    });

    test('getParent() returns null safely when controller has no component reference', () => {
        const component = track(Neo.create(Component, {
            appName   : 'ControllerComponentTest',
            controller: ChildController,
            windowId  : 1
        }));

        const {controller} = component;

        controller.component = null;

        expect(controller.getParent()).toBeNull();
        expect(controller.getHandlerScope('onActionA')).toBeNull();
        expect(controller.getHandlerScope('onChildAction')).toBe(controller)
    })
});
