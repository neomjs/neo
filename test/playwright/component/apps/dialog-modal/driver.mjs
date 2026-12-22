import Button from '../../../../../src/button/Base.mjs';
import Dialog from '../../../../../src/dialog/Base.mjs';

/**
 * @module test/playwright/component/apps/dialog-modal/driver
 * @summary Opens, hides or destroys the fixture's modal Dialog inside the App Worker, one action per import, named
 * by the module's `action` query parameter. The caller adds a counter to the query, so each call evaluates again.
 */
const {searchParams} = new URL(import.meta.url),
      id             = 'dialog-modal-under-test',
      action         = searchParams.get('action');

switch (action) {
    case 'open':
        // An animateTargetId makes init() show the dialog through its animated mount flight. A retained dialog
        // (closeAction 'hide') ends its hide in unmount(), the path a hide during that flight lands on.
        Neo.create(Dialog, {
            animateTargetId: 'dialog-modal-target',
            closeAction    : 'hide',
            height         : 200,
            id,
            modal          : true,
            title          : 'Probe',
            width          : 300
        });
        break;
    case 'hide':
        Neo.getComponent(id).hide();
        break;
    case 'open-second':
        Neo.create(Dialog, {
            appName  : 'DialogModalTestApp',
            height   : 180,
            id       : 'dialog-modal-second',
            modal    : true,
            parentId : 'document.body',
            title    : 'Second probe',
            trapFocus: true,
            width    : 280
        });
        break;
    case 'close-second':
        Neo.getComponent('dialog-modal-second')?.destroy(true);
        break;
    case 'open-nonmodal':
    case 'open-nonmodal-explicit':
        Neo.create(Dialog, {
            appName : 'DialogModalTestApp',
            id      : 'dialog-nonmodal',
            parentId: 'document.body',
            title   : 'Floating notes',
            ...(action.endsWith('explicit') ? {vdom: {'aria-label': 'Explicit notes name'}} : {})
        });
        break;
    case 'rename-nonmodal':
        Neo.getComponent('dialog-nonmodal').title = 'Revised notes';
        break;
    case 'open-owned-portal':
        Neo.create(Button, {
            appName        : 'DialogModalTestApp',
            autoInitVnode  : true,
            autoMount      : true,
            floating       : true,
            id             : 'dialog-owned-portal',
            parentComponent: Neo.getComponent(id),
            parentId       : 'document.body',
            text           : 'Owned action'
        });
        break;
    case 'close-owned-portal':
        Neo.getComponent('dialog-owned-portal')?.destroy(true);
        break;
    case 'detach-portal-owner':
        Neo.getComponent('dialog-owned-portal').parentComponent = null;
        break;
    case 'restore-portal-owner':
        Neo.getComponent('dialog-owned-portal').parentComponent = Neo.getComponent(id);
        break;
    case 'destroy':
        Neo.getComponent(id)?.destroy(true);
        Neo.getComponent('dialog-modal-second')?.destroy(true);
        Neo.getComponent('dialog-nonmodal')?.destroy(true);
        Neo.getComponent('dialog-owned-portal')?.destroy(true);
        break;
    default:
        throw new Error(`Unknown dialog-modal driver action: ${action}`)
}
