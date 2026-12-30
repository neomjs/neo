/**
 * @summary Shared `create_component` / `remove_component` argument fixtures pinning the server and worker shapes.
 *
 * The dedicated App Worker adapter's tool dispatch (the server boundary in the Engine repo) and
 * `Neo.ai.client.InstanceService`'s dispatch + replay pre-flight both read this table. Each entry carries the exact
 * wire arguments and either `valid: true` or the `error` message both owners throw, so a shape check that drifts on
 * either side fails the matching test. The messages are plain strings so a Brain-side test can consume the same table.
 */
export const createComponentArgCases = [
    {
        name : 'ntype config',
        args : {parentId: 'neo-container-1', config: {ntype: 'button', text: 'Typed ntype'}},
        valid: true
    },
    {
        name : 'className config',
        args : {parentId: 'neo-container-1', config: {className: 'Neo.button.Base', text: 'Typed className'}},
        valid: true
    },
    {
        name : 'missing parentId',
        args : {config: {ntype: 'button'}},
        error: 'create_component: `parentId` (the target container id) is required.'
    },
    {
        name : 'missing config',
        args : {parentId: 'neo-container-1'},
        error: 'create_component: `config` must be a component configuration object.'
    },
    {
        name : 'array config',
        args : {parentId: 'neo-container-1', config: []},
        error: 'create_component: `config` must be a component configuration object.'
    },
    {
        name : 'non-class module',
        args : {parentId: 'neo-container-1', config: {module: 'Neo.button.Base'}},
        error: 'create_component: `module` must be a class reference, which cannot cross the Neural Link wire — declare `ntype` (e.g. "button") or `className` (e.g. "Neo.button.Base") instead.'
    },
    {
        name : 'missing type',
        args : {parentId: 'neo-container-1', config: {text: 'Legacy without type'}},
        error: 'create_component: `config` must declare a `module`, `ntype`, or `className` to instantiate.'
    }
];

export const removeComponentArgCases = [
    {
        name : 'componentId',
        args : {componentId: 'neo-child-1'},
        valid: true
    },
    {
        name : 'missing componentId',
        args : {},
        error: 'remove_component: `componentId` (the component to destroy) is required.'
    }
];
