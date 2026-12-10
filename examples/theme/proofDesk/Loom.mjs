import Button                                         from '../../../src/button/Base.mjs';
import Component                                      from '../../../src/component/Base.mjs';
import Container                                      from '../../../src/container/Base.mjs';
import ThemeSwitcher                                  from '../../../src/button/ThemeSwitcher.mjs';
import StateProvider                                  from '../../../src/state/Provider.mjs';
import Viewport                                       from '../../../src/container/Viewport.mjs';
import {initialDraft, pickCount, shaftsAt, treadleAt} from './bookmark.mjs';

/**
 * @summary Shows the next pick on a phone. Local storage records completed picks, so resuming at
 * the fold means pick 72 is finished and the next treadle is 3.
 * @class Neo.examples.theme.proofDesk.Loom
 * @extends Neo.container.Viewport
 */
class Loom extends Viewport {
    static config = {
        /** @member {String} className='Neo.examples.theme.proofDesk.Loom' */
        className: 'Neo.examples.theme.proofDesk.Loom',
        /**
         * @member {String[]} cls=['loom-counter']
         */
        cls: ['loom-counter'],
        /** @member {Object|null} design Validated tie-up, warp yarn and device-local progress key. */
        design: null,
        /** @member {Object[]} items Current treadle and one-pick controls. */
        items: [{
            module: Container, cls: ['loom-counter-mast'], layout: 'base',
            items : [
                {module: Button, text: 'Proof Desk', url: './index.html', urlTarget: '_self'},
                {module: ThemeSwitcher, showText: false}
            ]
        }, {
            module: Container, cls: ['loom-counter-card'], layout: 'base',
            items : [
                {module: Component, tag: 'h1', text: 'Dog-ear'},
                {module: Component, bind: {text: data => data.yarn + ' warp · amber ends 4 and 8 · ivory weft'}},
                {module: Component, cls: ['loom-pick'], bind: {text: data => !data.ready ? 'Loading position…' :
                    data.completed === pickCount ? '144 of 144 picks woven' : `Pick ${data.completed+1} of ${pickCount}`}},
                {module: Component, cls: ['loom-treadle'], role: 'status', bind: {text: data => !data.ready ? '…' :
                    data.completed === pickCount ? 'Done' : String(treadleAt(data.completed+1))}},
                {module: Component, cls: ['loom-action-caption'], bind: {text: data => data.completed === pickCount ?
                    'Hemstitch both edges before cutting off.' : 'Treadle to press · Raised shafts: ' +
                    shaftsAt(data.draft, treadleAt(data.completed + 1))}},
                {module: Button, ui: 'primary', text: 'Finish pick', handler: ({component}) => component.up('viewport').step(1),
                    bind: {disabled: data => !data.ready || data.saving || data.completed >= pickCount}},
                {module: Button, text: 'Undo one pick', handler: ({component}) => component.up('viewport').step(-1),
                    bind: {disabled: data => !data.ready || data.saving || data.completed <= 0}},
                {module: Component, role: 'status', cls: ['loom-notice'], bind: {text: 'notice'}},
                {module: Component, tag: 'h2', text: 'Tie-up'},
                ...[1, 2, 3, 4].map(treadle => ({
                    module: Component, cls: ['loom-counter-tie'],
                    bind  : {text: data => 'T' + treadle + '   /   ' + shaftsAt(data.draft, treadle)}
                }))
            ]
        }],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {Object} stateProvider Publishes a completed pick after its save settles. */
        stateProvider: {module: StateProvider, data: {draft: initialDraft, yarn: 'Indigo', completed: 0, ready: false, saving: false, notice: ''}}
    }

    /**
     * @summary Restores the bounded integer before enabling the first tap.
     * @returns {Promise<void>}
     */
    async onConstructed() {
        super.onConstructed();

        let me                 = this,
            {design, windowId} = me,
            completed          = 0,
            notice             = '';

        me.getStateProvider().setData({draft: design.draft, yarn: design.yarn});

        try {
            me.storage = await Neo.currentWorker.getAddon('LocalStorage', windowId);

            let {value} = await me.storage.readLocalStorageItem({key: design.positionKey, windowId}),
                count   = Number(value);

            if (value !== null) {
                if (String(count) === value && Number.isInteger(count) && count >= 0 && count <= pickCount) {
                    completed = count
                } else {
                    notice = 'Saved position could not be read. Starting at pick 1.'
                }
            }
        } catch {
            notice = 'Storage unavailable. Keep this page open to retain your place.'
        }

        if (!me.isDestroyed) me.getStateProvider().setData({completed, notice, ready: true})
    }

    /**
     * @summary Advances the visible counter after storage acknowledges the pick. If saving fails,
     * keep counting in this tab and show the loss of reload protection.
     * @param {Number} direction 1 to complete the next pick or -1 to undo.
     * @returns {Promise<void>}
     */
    async step(direction) {
        let me        = this,
            provider  = me.getStateProvider(),
            completed = provider.getData('completed') + direction,
            notice;

        if (!provider.getData('ready') || provider.getData('saving') || completed < 0 || completed > pickCount) return;

        provider.setData('saving', true);
        notice = provider.getData('notice');

        if (me.storage) {
            try {
                await me.storage.updateLocalStorageItem({key: me.design.positionKey, value: String(completed), windowId: me.windowId});
                notice = ''
            } catch {
                notice = 'Position could not be saved. Keep this page open.'
            }
        }

        if (!me.isDestroyed) provider.setData({completed, notice, saving: false})
    }
}

export default Neo.setupClass(Loom);
