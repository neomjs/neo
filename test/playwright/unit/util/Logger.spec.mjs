import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'LoggerTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Logger         from '../../../../src/util/Logger.mjs';

test.describe('Neo.util.Logger', () => {
    test('resolveArgs handles 1-arg string and structured {msg, data} objects', () => {
        expect(Logger.resolveArgs('hello')).toEqual({msg: 'hello'});

        let structured = {msg: 'hello', data: {count: 2}};
        expect(Logger.resolveArgs(structured)).toBe(structured);

        expect(Logger.resolveArgs()).toEqual({});
    });

    test('resolveArgs handles single Error instances without dropping payload', () => {
        let err    = new Error('boom'),
            result = Logger.resolveArgs(err);

        expect(result.msg).toBe('boom');
        expect(result.data).toBe(err);

        let emptyErr    = new Error(),
            emptyResult = Logger.resolveArgs(emptyErr);

        expect(emptyResult.msg).toBe('Error');
        expect(emptyResult.data).toBe(emptyErr);
    });

    test('resolveArgs handles 2-argument and 3+-argument calls', () => {
        let detail = {code: 500};

        expect(Logger.resolveArgs('failed', detail)).toEqual({
            msg : 'failed',
            data: detail
        });

        expect(Logger.resolveArgs('failed', 'a', 'b')).toEqual({
            msg : 'failed',
            data: ['a', 'b']
        });
    });

    test('resolveArgs handles non-string single arguments cleanly', () => {
        let plain = {foo: 'bar'};

        expect(Logger.resolveArgs(plain)).toEqual({
            msg : '[object Object]',
            data: plain
        });
        expect(Logger.resolveArgs(42)).toEqual({msg: '42'});
        expect(Logger.resolveArgs(false)).toEqual({msg: 'false'});
        expect(Logger.resolveArgs(null)).toEqual({msg: 'null'});
    });

    test('write respects log level gating and outputs message and data', () => {
        let originalLevel    = Logger.level,
            originalLog      = console.log,
            originalGroup    = console.groupCollapsed,
            originalGroupEnd = console.groupEnd,
            logged           = [],
            grouped          = [],
            groupEndCount    = 0;

        console.log            = (...args) => logged.push(args);
        console.groupCollapsed = (...args) => grouped.push(args);
        console.groupEnd       = () => {groupEndCount++};

        try {
            Logger.level = 'warn';
            Logger.info('suppressed');
            Logger.log('also suppressed');
            expect(logged.length).toBe(0);
            expect(grouped.length).toBe(0);

            let detail = {reason: 'timeout'};
            Logger.logError('request failed', detail);

            expect(grouped.length).toBe(1);
            expect(grouped[0][0]).toContain('request failed');
            expect(logged.some(call => call[0] === detail)).toBe(true);
            expect(groupEndCount).toBe(1);

            let err = new Error('crash');
            Logger.logError(err);
            expect(grouped.length).toBe(2);
            expect(grouped[1][0]).toContain('crash');
            expect(logged.some(call => call[0] === err)).toBe(true);
            expect(groupEndCount).toBe(2);
            expect(logged.some(call => call[0] === '#')).toBe(false);
        } finally {
            Logger.level           = Logger.logLevels[originalLevel];
            console.log            = originalLog;
            console.groupCollapsed = originalGroup;
            console.groupEnd       = originalGroupEnd;
        }
    });

    test('write enforces the production policy synchronously without clobbering the method', () => {
        let originalEnvironment            = Neo.config.environment,
            originalEnableLogsInProduction = Neo.config.enableLogsInProduction,
            originalLevel                  = Logger.level,
            originalLog                    = console.log,
            originalGroup                  = console.groupCollapsed,
            originalGroupEnd               = console.groupEnd,
            logged                         = [],
            grouped                        = [],
            groupEndCount                  = 0;

        console.log            = (...args) => logged.push(args);
        console.groupCollapsed = (...args) => grouped.push(args);
        console.groupEnd       = () => {groupEndCount++};

        try {
            Logger.level                      = 'info';
            Neo.config.environment            = 'dist/production';
            Neo.config.enableLogsInProduction = false;
            Logger.logError('prod muted', {code: 1});

            expect(grouped.length).toBe(0);
            expect(logged.length).toBe(0);
            expect(groupEndCount).toBe(0);
            expect(Object.hasOwn(Logger, 'write')).toBe(false);

            Neo.config.enableLogsInProduction = true;
            Logger.logError('prod enabled', {code: 2});

            expect(grouped.length).toBe(1);
            expect(grouped[0][0]).toContain('prod enabled');
            expect(groupEndCount).toBe(1);

            Neo.config.environment            = 'development';
            Neo.config.enableLogsInProduction = false;
            Logger.logError('dev restored', {code: 3});

            expect(grouped.length).toBe(2);
            expect(grouped[1][0]).toContain('dev restored');
            expect(groupEndCount).toBe(2)
        } finally {
            Neo.config.environment            = originalEnvironment;
            Neo.config.enableLogsInProduction = originalEnableLogsInProduction;
            Logger.level                      = Logger.logLevels[originalLevel];
            console.log                       = originalLog;
            console.groupCollapsed            = originalGroup;
            console.groupEnd                  = originalGroupEnd
        }
    });

    test('onContextMenu follows the component logger production policy', () => {
        let originalEnvironment            = Neo.config.environment,
            originalEnableLogsInProduction = Neo.config.enableLogsInProduction,
            originalEnableComponentLogger  = Neo.config.enableComponentLogger,
            originalGetComponent           = Neo.getComponent,
            originalLog                    = console.log,
            originalGroup                  = console.group,
            originalGroupEnd               = console.groupEnd,
            logged                         = [],
            grouped                        = [],
            groupEndCount                  = 0;

        Neo.getComponent = () => ({ntype: 'test-component'});
        console.log       = (...args) => logged.push(args);
        console.group     = (...args) => grouped.push(args);
        console.groupEnd  = () => {groupEndCount++};

        try {
            Neo.config.enableComponentLogger = true;
            Neo.config.enableLogsInProduction = false;
            Neo.config.environment = 'development';
            Logger.onContextMenu({path: [{id: 'development-component'}]});

            expect(grouped.length).toBe(1);
            expect(logged.length).toBe(1);
            expect(groupEndCount).toBe(1);

            logged.length = 0;
            grouped.length = 0;
            groupEndCount = 0;
            Neo.config.environment = 'dist/production';
            Logger.onContextMenu({path: [{id: 'production-component'}]});

            expect(grouped.length).toBe(0);
            expect(logged.length).toBe(0);
            expect(groupEndCount).toBe(0);

            Neo.config.enableLogsInProduction = true;
            Logger.onContextMenu({path: [{id: 'enabled-production-component'}]});

            expect(grouped.length).toBe(1);
            expect(logged.length).toBe(1);
            expect(groupEndCount).toBe(1);
        } finally {
            Neo.config.environment = originalEnvironment;
            Neo.config.enableLogsInProduction = originalEnableLogsInProduction;
            Neo.config.enableComponentLogger = originalEnableComponentLogger;
            Neo.getComponent = originalGetComponent;
            console.log = originalLog;
            console.group = originalGroup;
            console.groupEnd = originalGroupEnd;
        }
    });
});
