import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'VariablesViewportControllerTest'}});

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import ViewportController from '../../../../../examples/theme/variables/ViewportController.mjs';

test.describe('Neo.examples.theme.variables.ViewportController', () => {
    test('is registered under its own class name', () => {
        expect(ViewportController.prototype.className).toBe('Neo.examples.theme.variables.ViewportController');
        expect(Neo.ns('Neo.examples.theme.variables.ViewportController')).toBe(ViewportController)
    })
});
