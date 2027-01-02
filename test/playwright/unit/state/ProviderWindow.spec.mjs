import {setup} from '../../setup.mjs';

const appName = 'StateProviderWindowTest';

setup({appConfig: {name: appName}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import '../../../../src/manager/Instance.mjs';

class StateWindowReader extends Component {
    static config = {
        className: 'Test.Unit.State.ProviderWindow.Reader'
    }

    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (value) {
            this.seenProvider   = this.getStateProvider();
            this.seenValue      = this.getState('x');
            this.seenWindowId   = this.seenProvider.windowId
        }
    }
}

Neo.setupClass(StateWindowReader);

class WindowReaderProvider extends StateProvider {
    static config = {
        className: 'Test.Unit.State.ProviderWindow.WindowReaderProvider'
    }

    onConstructed() {
        super.onConstructed();
        this.setData({startWindow: this.windowId})
    }
}

Neo.setupClass(WindowReaderProvider);

class WindowFirstOrderReader extends StateWindowReader {
    static config = {
        className: 'Test.Unit.State.ProviderWindow.WindowFirstOrderReader'
    }

    mergeConfig(config, preventOriginalConfig) {
        let merged              = super.mergeConfig(config, preventOriginalConfig),
            {windowId, ...rest} = merged;

        return {windowId, ...rest}
    }
}

Neo.setupClass(WindowFirstOrderReader);

test.describe('A state provider in a window (#25312)', () => {
    for (const windowFirst of [false, true]) {
        test(`afterSetWindowId sees an initialized StateProvider with ${windowFirst ? 'windowId' : 'stateProvider'} declared first`, () => {
            const stateProvider = {data: {x: 42}},
                  windowId      = 1,
                  reader        = Neo.create(
                      StateWindowReader,
                      windowFirst ? {appName, windowId, stateProvider} : {appName, stateProvider, windowId}
                  ),
                  provider      = reader.stateProvider;

            try {
                expect(reader.seenProvider).toBeInstanceOf(StateProvider);
                expect(reader.seenProvider).toBe(provider);
                expect(reader.seenValue).toBe(42);
                expect(reader.seenWindowId).toBe(1);
                expect(reader.getState('x')).toBe(42);
                expect(provider.windowId).toBe(1)
            } finally {
                reader.destroy()
            }

            expect(provider.isDestroyed).toBe(true)
        })
    }

    test('afterSetWindowId sees an initialized StateProvider even when mergeConfig applies windowId first', () => {
        const reader   = Neo.create(WindowFirstOrderReader, {appName, windowId: 1, stateProvider: {data: {x: 42}}}),
              provider = reader.stateProvider;

        try {
            expect(reader.seenProvider).toBeInstanceOf(StateProvider);
            expect(reader.seenProvider).toBe(provider);
            expect(reader.seenValue).toBe(42);
            expect(reader.seenWindowId).toBe(1);
            expect(provider.windowId).toBe(1)
        } finally {
            reader.destroy()
        }

        expect(provider.isDestroyed).toBe(true)
    });

    test('stateProvider mirrors window moves, runtime replacement, explicit windowId, and teardown', () => {
        const comp  = Neo.create(Component, {appName, windowId: 1, stateProvider: {data: {x: 1}}}),
              first = comp.stateProvider;

        try {
            expect(first.windowId).toBe(1);
            expect(comp.getState('x')).toBe(1);

            comp.windowId = 2;
            expect(first.windowId).toBe(2);

            comp.stateProvider = {data: {x: 99}};
            const second = comp.stateProvider;

            expect(first.isDestroyed).toBe(true);
            expect(second).toBeInstanceOf(StateProvider);
            expect(second.windowId).toBe(2);
            expect(comp.getStateProvider()).toBe(second);
            expect(comp.getState('x')).toBe(99);

            comp.stateProvider = {data: {x: 7}, windowId: 7};
            const explicit = comp.stateProvider;

            expect(second.isDestroyed).toBe(true);
            expect(explicit.windowId).toBe(7);
            expect(comp.getState('x')).toBe(7);

            comp.set({stateProvider: {data: {x: 50}}, windowId: 3});
            const batched = comp.stateProvider;

            expect(explicit.isDestroyed).toBe(true);
            expect(batched).toBeInstanceOf(StateProvider);
            expect(batched.windowId).toBe(3);
            expect(comp.getStateProvider()).toBe(batched);
            expect(comp.getState('x')).toBe(50);

            comp.stateProvider = null;
            expect(batched.isDestroyed).toBe(true);
            expect(comp.getStateProvider()).toBeNull()
        } finally {
            !comp.isDestroyed && comp.destroy()
        }
    });

    test('a StateProvider subclass reads the owning windowId during onConstructed on initial creation and runtime assignment', () => {
        for (const windowFirst of [false, true]) {
            const comp = Neo.create(
                      Component,
                      windowFirst
                          ? {appName, windowId: 5, stateProvider: WindowReaderProvider}
                          : {appName, stateProvider: WindowReaderProvider, windowId: 5}
                  ),
                  provider = comp.stateProvider;

            try {
                expect(provider).toBeInstanceOf(WindowReaderProvider);
                expect(comp.getState('startWindow')).toBe(5);
                expect(provider.windowId).toBe(5)
            } finally {
                comp.destroy()
            }

            expect(provider.isDestroyed).toBe(true)
        }

        const ordered = Neo.create(WindowFirstOrderReader, {
            appName,
            windowId     : 5,
            stateProvider: {module: WindowReaderProvider, data: {x: 42}}
        });

        try {
            expect(ordered.seenProvider).toBeInstanceOf(WindowReaderProvider);
            expect(ordered.seenValue).toBe(42);
            expect(ordered.seenWindowId).toBe(5);
            expect(ordered.getState('startWindow')).toBe(5);
            expect(ordered.stateProvider.windowId).toBe(5)
        } finally {
            ordered.destroy()
        }

        const late = Neo.create(Component, {appName, windowId: 5});

        try {
            late.stateProvider = WindowReaderProvider;

            expect(late.stateProvider).toBeInstanceOf(WindowReaderProvider);
            expect(late.getState('startWindow')).toBe(5);
            expect(late.stateProvider.windowId).toBe(5)
        } finally {
            late.destroy()
        }
    });

    test('a component without a stateProvider keeps null during window hooks', () => {
        const comp = Neo.create(Component, {appName, windowId: 1});

        try {
            expect(comp.stateProvider).toBeNull();
            expect(comp.getStateProvider()).toBeNull()
        } finally {
            comp.destroy()
        }
    })
});
