import {setup} from '../../../../setup.mjs';

const appName = 'GitHubUserComponentTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../../src/Neo.mjs';
import * as core        from '../../../../../../src/core/_export.mjs';
import InstanceManager  from '../../../../../../src/manager/Instance.mjs';
import GitHubUser       from '../../../../../../src/grid/column/component/GitHubUser.mjs';
import GitHubUserColumn from '../../../../../../src/grid/column/GitHubUser.mjs';
import Model            from '../../../../../../src/data/Model.mjs';
import RecordFactory    from '../../../../../../src/data/RecordFactory.mjs';

const alice = {avatarUrl: '12345', fullName: 'Alice Smith', username: 'alice'};

/**
 * @summary Reads the nodes of the cell which depend on the record.
 * @param {Neo.grid.column.component.GitHubUser} component
 * @returns {Object}
 */
function getNodes(component) {
    let [avatar, info] = component.vdom.cn,
        [link, name]   = info.cn;

    return {avatar, link, name}
}

/**
 * @summary Counts the update() calls of a component from now on.
 * @param {Neo.grid.column.component.GitHubUser} component
 * @returns {Object}
 */
function countUpdates(component) {
    let counter = {calls: 0},
        update  = component.update;

    component.update = function(...args) {
        counter.calls++;
        return update.apply(this, args)
    };

    return counter
}

/**
 * @summary Unit tests for the recycling of Neo.grid.column.component.GitHubUser.
 *
 * Grid rows reuse their cell components while scrolling. An empty record field has to clear what the previous
 * record left behind, while the `<img>` node itself stays in place.
 */
test.describe('Neo.grid.column.component.GitHubUser', () => {
    let component;

    test.beforeEach(() => {
        component = Neo.create(GitHubUser, {appName, ...alice})
    });

    test.afterEach(() => {
        component.destroy()
    });

    test('renders a populated user', () => {
        let {avatar, link, name} = getNodes(component);

        expect(avatar.src).toBe('https://avatars.githubusercontent.com/u/12345?v=4&s=64');
        expect(avatar.style).toBeFalsy();
        expect(link.href).toBe('https://github.com/alice');
        expect(link.text).toBe('alice');
        expect(name.text).toBe('Alice Smith');

        component.avatarUrl = 'https://avatars.githubusercontent.com/u/99?v=4';
        expect(avatar.src).toBe('https://avatars.githubusercontent.com/u/99?v=4&s=64')
    });

    for (const empty of [null, '']) {
        const label = JSON.stringify(empty);

        test(`avatarUrl ${label} hides the avatar, a new one shows it again`, () => {
            let {avatar} = getNodes(component),
                counter  = countUpdates(component);

            component.avatarUrl = empty;

            expect(getNodes(component).avatar).toBe(avatar);
            expect(avatar.tag).toBe('img');
            expect(avatar.removeDom).toBeUndefined();
            expect(avatar).not.toHaveProperty('src');
            expect(avatar.style).toEqual({visibility: 'hidden'});
            expect(counter.calls).toBe(1);

            component.avatarUrl = '678';

            expect(avatar.src).toBe('https://avatars.githubusercontent.com/u/678?v=4&s=64');
            expect(avatar.style).toBeNull();
            expect(counter.calls).toBe(2)
        });

        test(`fullName ${label} clears the name`, () => {
            let {name}  = getNodes(component),
                counter = countUpdates(component);

            component.fullName = empty;

            expect(name.text).toBe('');
            expect(counter.calls).toBe(1)
        });

        test(`username ${label} clears the link and its label`, () => {
            let {link}  = getNodes(component),
                counter = countUpdates(component);

            component.username = empty;

            expect(link).not.toHaveProperty('href');
            expect(link.text).toBe('');
            expect(counter.calls).toBe(1)
        })
    }
});

test.describe('Neo.grid.column.GitHubUser recycling', () => {
    test('cellRenderer() leaves nothing of the previous record behind', () => {
        const
            column = Neo.create(GitHubUserColumn, {dataField: 'login'}),
            model  = Neo.create(Model, {
                fields: [{name: 'id'}, {name: 'login'}, {name: 'name'}, {name: 'avatarUrl'}]
            }),
            data   = {
                gridContainer: {appName, body: {getStateProvider: () => null}, windowId: 'win-1'},
                row          : {id: 'row-1'}
            },
            render = (values, component) => column.cellRenderer({
                ...data,
                component,
                record: RecordFactory.createRecord(model, values)
            });

        // Populated
        const component = render({id: '1', login: 'alice', name: 'Alice Smith', avatarUrl: '12345'});

        const {avatar, link, name} = getNodes(component);

        expect(avatar.src).toContain('/u/12345');
        expect(name.text).toBe('Alice Smith');

        // Sparse: no avatar, and a name which equals the login
        expect(render({id: '2', login: 'bob', name: 'bob', avatarUrl: null}, component)).toBe(component);

        expect(avatar).not.toHaveProperty('src');
        expect(avatar.style).toEqual({visibility: 'hidden'});
        expect(link.href).toBe('https://github.com/bob');
        expect(link.text).toBe('bob');
        expect(name.text).toBe('');

        // Empty
        render({id: '3', login: null, name: null, avatarUrl: ''}, component);

        expect(avatar).not.toHaveProperty('src');
        expect(avatar.style).toEqual({visibility: 'hidden'});
        expect(link).not.toHaveProperty('href');
        expect(link.text).toBe('');
        expect(name.text).toBe('');

        // Populated again
        render({id: '4', login: 'carol', name: 'Carol Jones', avatarUrl: '678'}, component);

        expect(avatar.src).toBe('https://avatars.githubusercontent.com/u/678?v=4&s=64');
        expect(avatar.style).toBeNull();
        expect(link.href).toBe('https://github.com/carol');
        expect(link.text).toBe('carol');
        expect(name.text).toBe('Carol Jones');

        component.destroy();
        column.destroy()
    })
});
