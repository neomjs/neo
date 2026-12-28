import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'ClassSystemUtilTest'
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Base            from '../../../../src/core/Base.mjs';
import ClassSystemUtil from '../../../../src/util/ClassSystem.mjs';

class TestInstanceClass extends Base {
    static observable = true

    static config = {
        className: 'Test.Unit.Util.ClassSystem.TestInstanceClass',
        ntype    : 'test-unit-util-classsystem-instance',
        label_   : 'default-label',
        count_   : 0
    }
}

TestInstanceClass = Neo.setupClass(TestInstanceClass);

test.describe('Neo.util.ClassSystem', () => {
    test.describe('beforeSetInstance', () => {
        test('returns a new DefaultClass instance built with defaultValues when config is null and DefaultClass is a class', () => {
            const instance = ClassSystemUtil.beforeSetInstance(null, TestInstanceClass, {
                count: 7,
                label: 'from-defaults'
            });

            expect(instance).toBeInstanceOf(TestInstanceClass);
            expect(instance.className).toBe('Test.Unit.Util.ClassSystem.TestInstanceClass');
            expect(instance.label).toBe('from-defaults');
            expect(instance.count).toBe(7);

            instance.destroy();
        });

        test('resolves a DefaultClass name string via Neo.ns() and builds an instance with defaultValues when config is null', () => {
            const instance = ClassSystemUtil.beforeSetInstance(
                null,
                'Test.Unit.Util.ClassSystem.TestInstanceClass',
                {count: 11, label: 'from-class-name'}
            );

            expect(instance).toBeInstanceOf(TestInstanceClass);
            expect(instance.label).toBe('from-class-name');
            expect(instance.count).toBe(11);

            instance.destroy();
        });

        test('resolves a DefaultClass name string for a plain-object config without ntype', () => {
            const instance = ClassSystemUtil.beforeSetInstance(
                {label: 'plain-object-with-class-name'},
                'Test.Unit.Util.ClassSystem.TestInstanceClass',
                {count: 13}
            );

            expect(instance).toBeInstanceOf(TestInstanceClass);
            expect(instance.label).toBe('plain-object-with-class-name');
            expect(instance.count).toBe(13);

            instance.destroy();
        });

        test('creates an instance with defaultValues when config is a Neo class', () => {
            const instance = ClassSystemUtil.beforeSetInstance(TestInstanceClass, null, {
                count: 19,
                label: 'from-config-class'
            });

            expect(instance).toBeInstanceOf(TestInstanceClass);
            expect(instance.label).toBe('from-config-class');
            expect(instance.count).toBe(19);

            instance.destroy();
        });

        test('creates an instance via Neo.ntype when config has an ntype, with config keys winning over defaultValues', () => {
            const instance = ClassSystemUtil.beforeSetInstance(
                {
                    ntype: 'test-unit-util-classsystem-instance',
                    label: 'config-wins'
                },
                null,
                {
                    count: 23,
                    label: 'default-loses'
                }
            );

            expect(instance).toBeInstanceOf(TestInstanceClass);
            expect(instance.label).toBe('config-wins');
            expect(instance.count).toBe(23);

            instance.destroy();
        });

        test('creates a DefaultClass instance when config is a plain object without ntype, merging defaultValues and config', () => {
            const instance = ClassSystemUtil.beforeSetInstance(
                {
                    label: 'plain-object-override'
                },
                TestInstanceClass,
                {
                    count: 31,
                    label: 'default-label-value'
                }
            );

            expect(instance).toBeInstanceOf(TestInstanceClass);
            expect(instance.label).toBe('plain-object-override');
            expect(instance.count).toBe(31);

            instance.destroy();
        });

        test('returns an existing Neo instance unchanged and attaches defaultValues.listeners via on()', () => {
            const existing = Neo.create(TestInstanceClass, {label: 'existing-instance'});
            const received = [];

            const returned = ClassSystemUtil.beforeSetInstance(existing, null, {
                listeners: {
                    ping(data) {
                        received.push(data.value);
                    }
                }
            });

            expect(returned).toBe(existing);
            expect(returned).toBeInstanceOf(TestInstanceClass);

            returned.fire('ping', {value: 'pong'});
            expect(received).toEqual(['pong']);

            existing.destroy();
        });

        test('returns null unchanged when both config and DefaultClass are null', () => {
            const result = ClassSystemUtil.beforeSetInstance(null);

            expect(result).toBeNull();
        });

        test('takes the name of a loaded class like the class, and passes any other string through', () => {
            const instance = ClassSystemUtil.beforeSetInstance('Test.Unit.Util.ClassSystem.TestInstanceClass', null, {count: 17});

            expect(instance).toBeInstanceOf(TestInstanceClass);
            expect(instance.count).toBe(17);
            instance.destroy();

            ['Test.Unit.Util.ClassSystem', 'Neo.unloaded.SampleProvider', '->', ''].forEach(text => {
                expect(ClassSystemUtil.beforeSetInstance(text)).toBe(text)
            })
        });

        test('leaves the defaultValues of the caller as they are', () => {
            [null, TestInstanceClass, {label: 'own'}, {ntype: 'test-unit-util-classsystem-instance'}].forEach(config => {
                const defaultValues = {count: 5, label: 'given', size: 3};

                ClassSystemUtil.beforeSetInstance(config, TestInstanceClass, defaultValues).destroy();
                expect(defaultValues).toEqual({count: 5, label: 'given', size: 3})
            })
        });

        test('logs an actionable workspace-relative import hint and returns null when a Neo.* string DefaultClass is not loaded', () => {
            const originalError = console.error,
                  errors        = [],
                  config        = {data: {count: 1}};

            console.error = (...args) => errors.push(args);

            try {
                const result = ClassSystemUtil.beforeSetInstance(config, 'Neo.unloaded.SampleProvider', {windowId: 1});

                expect(result).toBeNull();
                expect(errors.length).toBe(1);
                expect(errors[0][0]).toContain('Neo.unloaded.SampleProvider');
                expect(errors[0][0]).toContain("import SampleProvider from '../../../node_modules/neo.mjs/src/unloaded/SampleProvider.mjs';");
                expect(errors[0][0]).toContain('adjusting "../" to your file depth');
                expect(errors[0][0]).toContain('module: SampleProvider');
                expect(errors[0][1]).toBe(config);
            } finally {
                console.error = originalError;
            }
        });

        test('logs an actionable error and returns null when a non-Neo string DefaultClass is not loaded', () => {
            const originalError = console.error,
                  errors        = [],
                  config        = {data: {count: 2}};

            console.error = (...args) => errors.push(args);

            try {
                const result = ClassSystemUtil.beforeSetInstance(config, 'CustomApp.MissingProvider');

                expect(result).toBeNull();
                expect(errors.length).toBe(1);
                expect(errors[0][0]).toContain('CustomApp.MissingProvider');
                expect(errors[0][0]).toContain('"module"');
                expect(errors[0][1]).toBe(config);
            } finally {
                console.error = originalError;
            }
        });

        test('still creates an instance when explicit module or ntype is provided alongside an unloaded string DefaultClass', () => {
            const fromModule = ClassSystemUtil.beforeSetInstance(
                {module: TestInstanceClass, label: 'explicit-module'},
                'Neo.unloaded.SampleProvider',
                {count: 5}
            );

            expect(fromModule).toBeInstanceOf(TestInstanceClass);
            expect(fromModule.label).toBe('explicit-module');
            expect(fromModule.count).toBe(5);

            const fromNtype = ClassSystemUtil.beforeSetInstance(
                {ntype: 'test-unit-util-classsystem-instance', label: 'explicit-ntype'},
                'Neo.unloaded.SampleProvider',
                {count: 6}
            );

            expect(fromNtype).toBeInstanceOf(TestInstanceClass);
            expect(fromNtype.label).toBe('explicit-ntype');
            expect(fromNtype.count).toBe(6);

            fromModule.destroy();
            fromNtype.destroy();
        });

        test('preserves module and className selectors supplied through defaultValues alongside an unloaded string DefaultClass', () => {
            const originalError = console.error,
                  errors        = [];

            console.error = (...args) => errors.push(args);

            let fromDefaultModule, fromDefaultClassName;

            try {
                fromDefaultModule = ClassSystemUtil.beforeSetInstance(
                    {label: 'caller-label-module'},
                    'Neo.unloaded.SampleProvider',
                    {count: 8, label: 'default-label', module: TestInstanceClass}
                );

                fromDefaultClassName = ClassSystemUtil.beforeSetInstance(
                    {label: 'caller-label-classname'},
                    'Neo.unloaded.SampleProvider',
                    {className: 'Test.Unit.Util.ClassSystem.TestInstanceClass', count: 9, label: 'default-label'}
                );

                expect(errors).toEqual([]);
                expect(fromDefaultModule).toBeInstanceOf(TestInstanceClass);
                expect(fromDefaultModule.label).toBe('caller-label-module');
                expect(fromDefaultModule.count).toBe(8);

                expect(fromDefaultClassName).toBeInstanceOf(TestInstanceClass);
                expect(fromDefaultClassName.label).toBe('caller-label-classname');
                expect(fromDefaultClassName.count).toBe(9);
            } finally {
                fromDefaultModule?.destroy();
                fromDefaultClassName?.destroy();
                console.error = originalError;
            }
        });
    });
});
