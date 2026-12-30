import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';

/**
 * `Neo.ns()` and `Neo.nsWithArrays()` create the levels of a path. A path can come from data: a form field's
 * `name` is one, and a form can be built from a schema which somebody else has sent. The arms below assert the
 * identity of `Object.prototype` as well as its content, because a walk which hands it out has already lost.
 */
test.describe('Neo.ns() and Neo.nsWithArrays(): a created path stays inside of its scope', () => {
    test.afterEach(() => {
        // An arm which did pollute must not fail every later spec of this worker
        delete Object.prototype.nsProbe
    });

    for (const method of ['ns', 'nsWithArrays']) {
        for (const path of [['constructor', 'prototype'], ['__proto__'], ['a', '__proto__'], ['toString']]) {
            test(`${method}: ${path.join('.')} becomes a level of the scope`, () => {
                const scope = {},
                      level = Neo[method]([...path], true, scope);

                level.nsProbe = 'reached';

                expect(level).not.toBe(Object.prototype);
                expect(({}).nsProbe).toBeUndefined();
                expect(Object.getPrototypeOf(scope)).toBe(Object.prototype);
                expect(path.reduce((parent, key) => Object.getOwnPropertyDescriptor(parent, key)?.value, scope)).toBe(level)
            })
        }

        test(`${method}: an existing level is reused, a new one is created beside it`, () => {
            const button = {},
                  scope  = {Neo: {button}};

            expect(Neo[method]('Neo.button', true, scope)).toBe(button);
            expect(Neo[method]('Neo.button.Base', true, scope)).toBe(button.Base);
            expect(Object.keys(button)).toEqual(['Base'])
        });

        test(`${method}: without create, a missing path stays missing`, () => {
            const scope = {};

            expect(Neo[method]('a.b', false, scope)).toBeUndefined();
            expect(scope).toEqual({})
        })
    }

    test('nsWithArrays: an array level with an inherited name belongs to the scope', () => {
        const scope = {},
              level = Neo.nsWithArrays(['constructor[0]'], true, scope);

        level.nsProbe = 'reached';

        expect(Object.nsProbe).toBeUndefined();
        expect(Object.hasOwn(Object, 0)).toBe(false);
        expect(Object.hasOwn(scope, 'constructor')).toBe(true);
        expect(scope.constructor[0]).toBe(level)
    });

    test('nsWithArrays: array levels are created and reused as before', () => {
        const scope = {},
              level = Neo.nsWithArrays('user.phones[1]', true, scope);

        level.number = '123';

        expect(Array.isArray(scope.user.phones)).toBe(true);
        expect(scope.user.phones[1]).toBe(level);
        expect(Neo.nsWithArrays('user.phones[1]', true, scope)).toBe(level)
    })
});
