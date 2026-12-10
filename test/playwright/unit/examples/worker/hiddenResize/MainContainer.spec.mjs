import {test, expect} from '@playwright/test';
import {setup}        from '../../../../setup.mjs';
import Neo            from '../../../../../../src/Neo.mjs';
import '../../../../../../src/core/_export.mjs';
import '../../../../../../src/manager/Instance.mjs';
import MainContainer  from '../../../../../../examples/worker/hiddenResize/MainContainer.mjs';

const appName = 'HiddenResizeHistoryTest';

setup({appConfig: {name: appName}});

test.describe('Hidden Resize example history', () => {
    let view, controller;

    function observe(width, height) {
        controller.onTargetResize({borderBoxSize: {inlineSize: width, blockSize: height}})
    }

    test.beforeEach(() => {
        view       = Neo.create(MainContainer, {appName, applyBodyCls: false});
        controller = view.getController();

        controller.onVisibleResizeClick();
        observe(380, 180);
        controller.onResetClick();
    });

    test.afterEach(() => view.destroy());

    test('a coalesced reset cannot swallow a later observation at the reset size', () => {
        // The target stays at 380 × 180 across Reset and Resize, so neither write produces a callback.
        controller.onVisibleResizeClick();
        expect(controller.history).toHaveLength(0);

        controller.onVisibleResizeClick();
        observe(240, 120);
        expect(controller.history).toHaveLength(1);
        expect(controller.history[0]).toMatchObject({seq: 1, width: 240, height: 120});

        observe(240, 120);
        expect(controller.history).toHaveLength(1)
    });

    test('only the current request can add an observation to history', () => {
        observe(240, 120);
        expect(controller.history).toHaveLength(0);

        controller.onVisibleResizeClick();
        controller.onVisibleResizeClick();
        observe(380, 180); // Late receipt for the superseded request.
        expect(controller.history).toHaveLength(0);

        observe(240, 120);
        expect(controller.history).toHaveLength(1);
        expect(controller.history[0]).toMatchObject({seq: 1, width: 240, height: 120})
    });
});
