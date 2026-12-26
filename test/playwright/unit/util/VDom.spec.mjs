import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'VDomUtilTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import VDom           from '../../../../src/util/VDom.mjs';

test.describe('Neo.util.VDom', () => {
    test('getById skips missing child slots while keeping strict component reference checks', () => {
        const inner = {id: 'vdom-getbyid-inner'};
        // eslint-disable-next-line no-sparse-arrays
        const sparse = [, inner];

        expect(VDom.getById(null, 'vdom-getbyid-inner')).toBeNull();
        expect(VDom.getById(undefined, 'vdom-getbyid-inner')).toBeNull();

        expect(VDom.getById({id: 'wrapper', cn: [null, inner]}, 'vdom-getbyid-inner')).toBe(inner);
        expect(VDom.getById({id: 'wrapper', cn: [undefined, inner]}, 'vdom-getbyid-inner')).toBe(inner);
        expect(VDom.getById({id: 'wrapper', cn: sparse}, 'vdom-getbyid-inner')).toBe(inner);
        expect(VDom.getById({id: 'wrapper', cn: [false, inner]}, 'vdom-getbyid-inner')).toBe(inner);
        expect(VDom.getById({id: 'wrapper', cn: [{id: 'other'}, inner]}, 'vdom-getbyid-inner')).toBe(inner);

        expect(VDom.getById({id: 'wrapper', cn: [null, undefined, inner]}, 'missing-id')).toBeNull();

        expect(() => VDom.getById({id: 'wrapper', cn: [{componentId: 'missing-comp'}]}, 'vdom-getbyid-inner'))
            .toThrow('util.VDom.getVdom: Component not found for id: missing-comp');
    });

    test('Component.onScrollCapture stores scroll offsets when VDOM contains missing child slots', () => {
        const component = Neo.create(Component, {
            id   : 'scroll-wrapper',
            _vdom: {
                id: 'scroll-wrapper-root',
                cn: [null, {id: 'scroll-target'}]
            }
        });

        try {
            component.onScrollCapture({
                target    : {id: 'scroll-target'},
                scrollLeft: 12,
                scrollTop : 24
            });

            const target = VDom.getById(component.vdom, 'scroll-target');

            expect(target.scrollLeft).toBe(12);
            expect(target.scrollTop).toBe(24);
        } finally {
            component.destroy();
        }
    });
});
