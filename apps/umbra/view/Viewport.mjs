import Button             from '../../../src/button/Base.mjs';
import ThemeSwitcher      from '../../../src/button/ThemeSwitcher.mjs';
import Component          from '../../../src/component/Base.mjs';
import Container          from '../../../src/container/Base.mjs';
import BaseViewport       from '../../../src/container/Viewport.mjs';
import Desk               from '../state/Desk.mjs';
import CommissionBook     from './CommissionBook.mjs';
import ProofArchive       from './ProofArchive.mjs';
import Studio             from './Studio.mjs';
import ToolTrials         from './ToolTrials.mjs';
import ViewportController from './ViewportController.mjs';

/**
 * @class Umbra.view.Viewport
 * @extends Neo.container.Viewport
 * @summary A routed atelier, with independent studio state for every originating window.
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Umbra.view.Viewport' */
        className: 'Umbra.view.Viewport',
        /**
         * @member {String[]} cls=['umbra-app']
         */
        cls: ['umbra-app'],
        /** @member {Object} controller The studio's routing and interaction controller. */
        controller: ViewportController,
        /** @member {Object[]} items Navigation and route pages. */
        items: [
            {
                module: Container,
                cls   : ['umbra-mast'],
                layout: 'base',
                items : [
                    {module: Component, tag: 'h1', text: 'Umbra'},
                    {module: Component, cls: ['umbra-subtitle'], text: 'Shadow atelier'},
                    {
                        module: Container,
                        cls   : ['umbra-nav'],
                        layout: 'base',
                        items : [
                            {
                                module   : Button,
                                text     : 'Commissions',
                                url      : '#/commissions',
                                urlTarget: '_self',
                                bind     : {pressed: (data) => data.page === 'commissions'}
                            },
                            {
                                module   : Button,
                                text     : 'Studio',
                                urlTarget: '_self',
                                bind     : {
                                    url    : (data) => '#/studio/' + data.briefId,
                                    pressed: (data) => data.page === 'studio'
                                }
                            },
                            {
                                module   : Button,
                                text     : 'Proofs',
                                url      : '#/proofs',
                                urlTarget: '_self',
                                bind     : {pressed: (data) => data.page === 'proofs' || data.page === 'trials'}
                            },
                            {module: ThemeSwitcher, showText: false}
                        ]
                    }
                ]
            },
            {
                module   : Container,
                reference: 'pages',
                cls      : ['umbra-pages'],
                layout   : {ntype: 'card'},
                items    : [{module: CommissionBook}, {module: Studio}, {module: ProofArchive}, {module: ToolTrials}]
            }
        ],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {Object} stateProvider Owns this desk. */
        stateProvider: {module: Desk}
    };

    /**
     * @summary Hydrates the proof register independently from URL routing.
     */
    onConstructed() {
        super.onConstructed();
        this.getStateProvider().loadProofs(this.windowId)
    }
}
export default Neo.setupClass(Viewport);
