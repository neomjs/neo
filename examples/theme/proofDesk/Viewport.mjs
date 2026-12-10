import Button                                from '../../../src/button/Base.mjs';
import Component                             from '../../../src/component/Base.mjs';
import Container                             from '../../../src/container/Base.mjs';
import StateProvider                         from '../../../src/state/Provider.mjs';
import ThemeSwitcher                         from '../../../src/button/ThemeSwitcher.mjs';
import BaseViewport                          from '../../../src/container/Viewport.mjs';
import Paper                                 from './Paper.mjs';
import choice                                from './choice.mjs';
import {designCode, initialDraft, warpYarns} from './bookmark.mjs';

/**
 * @summary Edits one Dog-ear tie-up. Each desk owns its state, including the parent provider for its proof window.
 * @class Neo.examples.theme.proofDesk.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Neo.examples.theme.proofDesk.Viewport' */
        className: 'Neo.examples.theme.proofDesk.Viewport',
        /**
         * @member {String[]} cls=['loom-desk']
         */
        cls: ['loom-desk'],
        /** @member {Object[]} items Editor and separately themed proof sheet. */
        items: [{
            module: Container, cls: ['loom-mast'], layout: 'base',
            items : [
                {module: Component, tag: 'h1', text: 'Proof Desk'},
                {module: ThemeSwitcher, showText: false},
                {module: Button, text: 'At the loom', url: './index.html?view=loom',
                    bind     : {url: 'loomLink'},
                    ariaLabel: 'At the loom (opens a new tab)'}
            ]
        }, {
            module: Container, cls: ['loom-workspace'], layout: 'base',
            items : [{
                module: Container, cls: ['loom-tools'], layout: 'base',
                items : [
                    {module: Component, tag: 'h2', text: 'Edit tie-up'},
                    {module: Component, text: 'Each row is a treadle. Press a shaft to raise or lower it.'},
                    {module: Container, cls: ['loom-matrix'], layout: 'base',
                        items: Array.from({length: 4}, (_, row) => ({
                            module: Container, cls: ['loom-treadle-row'], layout: 'base',
                            items : [
                                {module: Component, cls: ['loom-treadle-name'], text: 'T' + (row+1)},
                                ...Array.from({length: 4}, (_, col) => {
                                    let index = row * 4 + col;
                                    return {
                                        module   : Button, cls: ['loom-shaft'], text: String(col+1),
                                        ariaLabel: `Treadle ${row+1}, shaft ${col+1}`,
                                        bind     : {pressed: data => data.draft[index] === '1'},
                                        handler  : ({component}) => component.up('viewport').toggleShaft(index)
                                    }
                                })
                            ]
                        }))
                    },
                    choice('Warp yarn', Object.keys(warpYarns), 'yarn'),
                    {module: Button, text: 'Detach proof', handler: 'up.openProof'},
                    {module: Component, role: 'status', bind: {text: 'windowMessage'}}
                ]
            }, {module: Paper}]
        }],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {Object} stateProvider Owns the editable tie-up and yarn shared with this desk's proof. */
        stateProvider: {
            module  : StateProvider, data: {draft: initialDraft, yarn: 'Indigo', loomPage: '', windowMessage: ''},
            formulas: {loomLink: data => data.loomPage + '?view=loom&design=' + designCode(data.draft, data.yarn)}
        }
    }

    /**
     * @summary Gives both papers the public address of this desk in its own distribution.
     */
    onConstructed() {
        super.onConstructed();

        let config = Neo.windowConfigs?.[this.windowId] || Neo.config;

        this.getStateProvider().setData('loomPage', new URL('index.html', config.url.href).href)
    }

    /**
     * @summary Opens a named companion for this desk using its verified light paper scheme.
     * @returns {Promise<void>}
     */
    async openProof() {
        let me         = this,
            {windowId} = me,
            name       = 'DogEarProof-' + windowId,
            opened     = await Neo.Main.windowOpen({
                url              : './index.html?view=proof&ownerWindowId=' + encodeURIComponent(windowId),
                stagedColorScheme: 'light',
                windowFeatures   : 'width=610,height=780',
                windowId,
                windowName       : name
            });

        if (!me.isDestroyed) {
            me.getStateProvider().setData('windowMessage', opened ? '' : 'Allow pop-ups to open the proof window.')
        }
    }

    /**
     * @summary Toggles one shaft in the tie-up used by both paper views.
     * @param {Number} index Zero-based crossing index.
     */
    toggleShaft(index) {
        let provider = this.getStateProvider(),
            draft    = provider.getData('draft');

        provider.setData('draft', draft.slice(0, index) + (draft[index] === '1' ? '0' : '1') + draft.slice(index + 1))
    }
}

export default Neo.setupClass(Viewport);
