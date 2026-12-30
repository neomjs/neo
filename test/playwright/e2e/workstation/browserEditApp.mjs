import {onStart as startWorkstation} from '../../../../apps/workstation/app.mjs';

/**
 * @summary Isolated example of the two independent choices made by each Workstation application.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const app = startWorkstation();
    app.set({
        actionGrants: {person: ['set', 'create', 'remove'], agent: ['set', 'create', 'remove']},
        webMcp      : {
            view      : 'Workstation.view.ScalePane',
            store     : 'scale',
            filters   : [{property: 'status', value: 'healthy'}, {property: 'status', value: 'queued'}],
            sort      : 'value',
            directions: ['ASC', 'DESC'],
            parent    : 'approvalFooter',
            button    : {
                className: 'Neo.button.Base',
                reference: 'approval',
                labels   : ['Approve', 'Review offer', 'Confirm'],
                handler  : {set: {decision: 'approved'}, on: 'state'}
            }
        }
    });
    return app
};
