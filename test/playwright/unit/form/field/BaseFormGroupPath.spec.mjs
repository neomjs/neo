import {setup} from '../../../setup.mjs';

const appName = 'FormFieldBaseFormGroupPathTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import BaseContainer      from '../../../../../src/container/Base.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import FormContainer      from '../../../../../src/form/Container.mjs';
import CheckBox           from '../../../../../src/form/field/CheckBox.mjs';
import Text               from '../../../../../src/form/field/Text.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';

let runId = 0;

/**
 * @summary Unit tests for dynamic `formGroup`, `getPath()`, and input `name` synchronization on `Neo.form.field.Base`.
 */
test.describe('Neo.form.field.Base formGroup, getPath(), and input name sync (#25033)', () => {
    test('changing field.name updates getPath() and inputEl.name without stale path cache', () => {
        const field = Neo.create(Text, {
            appName,
            formGroup: 'profile',
            name     : 'email'
        });

        expect(field.getPath()).toBe('profile.email');
        expect(field.getInputEl().name).toBe('profile.email');

        field.name = 'primaryEmail';

        expect(field.getPath()).toBe('profile.primaryEmail');
        expect(field.getInputEl().name).toBe('profile.primaryEmail');

        field.name = null;

        expect(field.getPath()).toBeNull();
        expect(Object.hasOwn(field.getInputEl(), 'name')).toBe(false);

        field.name = 'contactEmail';

        expect(field.getPath()).toBe('profile.contactEmail');
        expect(field.getInputEl().name).toBe('profile.contactEmail');

        field.destroy()
    });

    test('changing field.formGroup updates formGroup, getPath(), and inputEl.name without stale formGroupString cache', () => {
        const field = Neo.create(Text, {
            appName,
            formGroup: 'shipping',
            name     : 'city'
        });

        expect(field.formGroup).toBe('shipping');
        expect(field.getPath()).toBe('shipping.city');
        expect(field.getInputEl().name).toBe('shipping.city');

        field.formGroup = 'billing';

        expect(field.formGroup).toBe('billing');
        expect(field.getPath()).toBe('billing.city');
        expect(field.getInputEl().name).toBe('billing.city');

        field.formGroup = null;

        expect(field.formGroup).toBe('');
        expect(field.getPath()).toBe('city');
        expect(field.getInputEl().name).toBe('city');

        field.destroy()
    });

    test('changing an ancestor container formGroup updates descendant field.formGroup and getPath()', async () => {
        runId++;

        const form = Neo.create(FormContainer, {
            appName,
            id   : `test-ancestor-fg-form-${runId}`,
            items: [{
                module   : BaseContainer,
                id       : `test-ancestor-fg-outer-${runId}`,
                formGroup: 'account',
                items    : [{
                    module   : BaseContainer,
                    id       : `test-ancestor-fg-inner-${runId}`,
                    formGroup: 'shipping',
                    items    : [{
                        module: Text,
                        id    : `test-ancestor-fg-field-${runId}`,
                        name  : 'zip',
                        value : '10001'
                    }]
                }]
            }]
        });

        const outer = Neo.getComponent(`test-ancestor-fg-outer-${runId}`),
              inner = Neo.getComponent(`test-ancestor-fg-inner-${runId}`),
              field = Neo.getComponent(`test-ancestor-fg-field-${runId}`);

        expect(field.formGroup).toBe('account.shipping');
        expect(field.getPath()).toBe('account.shipping.zip');
        expect(field.getInputEl().name).toBe('account.shipping.zip');

        inner.formGroup = 'billing';

        expect(field.formGroup).toBe('account.billing');
        expect(field.getPath()).toBe('account.billing.zip');
        expect(field.getInputEl().name).toBe('account.billing.zip');

        outer.formGroup = 'organization';

        expect(field.formGroup).toBe('organization.billing');
        expect(field.getPath()).toBe('organization.billing.zip');
        expect(field.getInputEl().name).toBe('organization.billing.zip');

        outer.formGroup = null;

        expect(field.formGroup).toBe('billing');
        expect(field.getInputEl().name).toBe('billing.zip');
        expect(await form.getSubmitValues()).toEqual({
            billing: {
                zip: '10001'
            }
        });

        form.destroy()
    });

    test('reparenting a container updates descendant input names', () => {
        runId++;

        const shippingBox = Neo.create(BaseContainer, {
            appName,
            id       : `test-nested-reparent-shipping-${runId}`,
            formGroup: 'shipping',
            items    : []
        });
        const billingBox = Neo.create(BaseContainer, {
            appName,
            id       : `test-nested-reparent-billing-${runId}`,
            formGroup: 'billing',
            items    : []
        });
        const nested = Neo.create(BaseContainer, {
            appName,
            id   : `test-nested-reparent-container-${runId}`,
            items: [{module: Text, name: 'street'}]
        });
        const field         = nested.items[0];
        const fieldParentId = field.parentId;

        shippingBox.add(nested);

        expect(nested.parentId).toBe(shippingBox.id);
        expect(field.parentId).toBe(nested.id);
        expect(field.getInputEl().name).toBe('shipping.street');

        billingBox.add(nested);

        expect(nested.parentId).toBe(billingBox.id);
        expect(field.parentId).toBe(fieldParentId);
        expect(field.getInputEl().name).toBe('billing.street');

        nested.destroy();
        shippingBox.destroy();
        billingBox.destroy()
    });

    test('reparenting a field into, between, and out of formGroup containers updates formGroup, getPath(), and inputEl.name', async () => {
        runId++;

        const shippingBox = Neo.create(BaseContainer, {
            appName,
            id       : `test-reparent-shipping-${runId}`,
            formGroup: 'shipping',
            items    : []
        });
        const billingBox = Neo.create(BaseContainer, {
            appName,
            id       : `test-reparent-billing-${runId}`,
            formGroup: 'billing',
            items    : []
        });
        const field = Neo.create(Text, {
            appName,
            id  : `test-reparent-field-${runId}`,
            name: 'street'
        });

        expect(field.formGroup).toBe('');
        expect(field.getPath()).toBe('street');
        expect(field.getInputEl().name).toBe('street');

        shippingBox.add(field);

        expect(field.formGroup).toBe('shipping');
        expect(field.getPath()).toBe('shipping.street');
        expect(field.getInputEl().name).toBe('shipping.street');

        billingBox.add(field);

        expect(field.formGroup).toBe('billing');
        expect(field.getPath()).toBe('billing.street');
        expect(field.getInputEl().name).toBe('billing.street');

        billingBox.remove(field, false);

        expect(field.formGroup).toBe('');
        expect(field.getPath()).toBe('street');
        expect(field.getInputEl().name).toBe('street');

        field.destroy();
        shippingBox.destroy();
        billingBox.destroy()
    });

    test('toggling renderName adds and removes inputEl.name while honoring renderPath and CheckBox override', () => {
        const field = Neo.create(Text, {
            appName,
            formGroup: 'profile',
            name     : 'username'
        });

        expect(field.getInputEl().name).toBe('profile.username');

        field.renderName = false;

        expect(Object.hasOwn(field.getInputEl(), 'name')).toBe(false);

        field.name = 'handle';

        expect(field.getPath()).toBe('profile.handle');
        expect(Object.hasOwn(field.getInputEl(), 'name')).toBe(false);

        field.renderName = true;

        expect(field.getInputEl().name).toBe('profile.handle');

        runId++;

        const ancestor = Neo.create(BaseContainer, {
            appName,
            id       : `test-render-flags-ancestor-${runId}`,
            formGroup: 'profile',
            items    : [{module: BaseContainer, items: [
                {module: Text, name: 'nickname', renderPath: false},
                {module: Text, name: 'privateValue', renderName: false}
            ]}]
        });
        const nestedContainer = ancestor.items[0],
              rawNameField    = nestedContainer.items[0],
              noNameField     = nestedContainer.items[1];

        expect(rawNameField.getPath()).toBe('profile.nickname');
        expect(rawNameField.getInputEl().name).toBe('nickname');
        expect(Object.hasOwn(noNameField.getInputEl(), 'name')).toBe(false);

        rawNameField.renderName = false;

        expect(Object.hasOwn(rawNameField.getInputEl(), 'name')).toBe(false);

        rawNameField.renderName = true;

        expect(rawNameField.getInputEl().name).toBe('nickname');

        ancestor.formGroup = 'account';

        expect(rawNameField.getPath()).toBe('account.nickname');
        expect(rawNameField.getInputEl().name).toBe('nickname');
        expect(Object.hasOwn(noNameField.getInputEl(), 'name')).toBe(false);

        const checkBox = Neo.create(CheckBox, {
            appName,
            formGroup: 'prefs',
            name     : 'alerts'
        });

        expect(checkBox.getInputEl().name).toBe('prefs.alerts');

        checkBox.renderName = false;

        expect(checkBox.renderName).toBe(true);
        expect(checkBox.getInputEl().name).toBe('prefs.alerts');

        checkBox.formGroup = 'notifications';

        expect(checkBox.getPath()).toBe('notifications.alerts');
        expect(checkBox.getInputEl().name).toBe('notifications.alerts');

        field.destroy();
        ancestor.destroy();
        checkBox.destroy()
    })
});
