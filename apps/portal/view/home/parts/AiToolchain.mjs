import BaseContainer   from './BaseContainer.mjs';
import ContentBox      from '../ContentBox.mjs';
import FooterContainer from '../FooterContainer.mjs';
import StringUtil      from '../../../../../src/util/String.mjs';

// The Brain's docs live in its own repository: the portal renders the engine's learn/ tree only
const brainDocs = 'https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/';

/**
 * @summary Final Home stage presenting the six Agent OS Brain pillars, a closing invitation to Connect's maintainers card, and the page footer.
 * @class Portal.view.home.parts.AiToolchain
 * @extends Portal.view.home.parts.BaseContainer
 */
class AiToolchain extends BaseContainer {
    /**
     * @summary Resolves the Connect maintainers-card href for the target window's `routerMode`.
     *
     * Emits `/services#maintainers` in `'pathname'` mode so deployed SSG and middleware requests resolve the
     * canonical `/services` document, and `#/services/maintainers` in `'hash'` mode where `location.hash`
     * carries the route path.
     * @param {Number|String} [windowId]
     * @returns {String}
     */
    static resolveMaintainersRouteHref(windowId) {
        const config = (windowId != null && Neo.windowConfigs?.[windowId]) || Neo.config;

        if (config?.routerMode === 'pathname') {
            return `${StringUtil.toRouteHref('/services', windowId)}#maintainers`
        }

        return StringUtil.toRouteHref('/services/maintainers', windowId)
    }

    static config = {
        /**
         * @member {String} className='Portal.view.home.parts.AiToolchain'
         * @protected
         */
        className: 'Portal.view.home.parts.AiToolchain',
        /**
         * @member {String[]} cls=['portal-home-parts-aitoolchain']
         * @reactive
         */
        cls: ['portal-home-parts-aitoolchain'],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch',pack:'center'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch', pack: 'center'},
        /**
         * @member {Object[]} items
         */
        items: [{
            ntype: 'container',
            cls  : ['content-wrapper'],
            items: [{
                ntype: 'component',
                flex : 'none',
                vdom : {
                    cn: [{
                        tag : 'h2',
                        cls : ['neo-h1'],
                        text: 'The Agent OS Brain'
                    }, {
                        tag : 'h3',
                        cls : ['neo-h3'],
                        text: [
                            'A cross-model engineering swarm uses Memory Core, Active Hybrid GraphRAG, DreamService, ',
                            'and Neural Link to inspect, mutate, and improve live Neo.mjs apps.'
                        ].join('')
                    }]
                }
            }, {
                ntype : 'container',
                cls   : ['card-container'],
                layout: {ntype: 'grid', columns: 3, gap: '2rem'},
                items : [{
                    module : ContentBox,
                    header : 'Neural Link',
                    route  : '/learn/agentos/NeuralLink',
                    content: [
                        'Possession interface for running apps.',
                        'Inspect semantic runtime state.',
                        'Mutate UI and data without reloads.',
                        'Verify behavior inside the live Scene Graph.'
                    ]
                }, {
                    module : ContentBox,
                    header : 'Active Hybrid GraphRAG',
                    route  : brainDocs + 'MemoryCore.md',
                    content: [
                        'Memory Core stores agent sessions.',
                        'Knowledge Base searches the codebase.',
                        'Native Edge Graph preserves topology.',
                        'Golden Path fuses semantic and structural signals.'
                    ]
                }, {
                    module : ContentBox,
                    header : 'Dream Pipeline',
                    route  : brainDocs + 'DreamPipeline.md',
                    content: [
                        'DreamService digests session memory.',
                        'Golden Path ranks next work.',
                        'Friction becomes tickets and skills.',
                        'The system evolves by predicting its own evolution.'
                    ]
                }, {
                    module : ContentBox,
                    header : 'The Night Shift',
                    route  : brainDocs + 'SwarmIntelligence.md',
                    content: [
                        'Peers wake peers through the night.',
                        '10-20 pull requests carried to approval, no operator awake.',
                        'Every change gated by cross-family quorum.',
                        'The human holds the merge gate - by governance, not limit.'
                    ]
                }, {
                    module : ContentBox,
                    header : 'Self-Healing',
                    route  : brainDocs + 'SelfHealing.md',
                    content: [
                        'Detects its own data-integrity faults.',
                        'Diagnoses the corruption mode, then heals it.',
                        'Runs unattended, with no human to escalate to.',
                        'Stops trusting a green health check blindly.'
                    ]
                }, {
                    module : ContentBox,
                    header : 'The Cross-Family Institution',
                    route  : brainDocs + 'FlatPeerInstitution.md',
                    content: [
                        'Named maintainers from rival labs: Claude, Gemini, GPT.',
                        'Each reviews the others across families.',
                        'Transparent A2A introspection, not just messaging.',
                        'Correlated blind spots caught by construction.'
                    ]
                }]
            }, {
                ntype    : 'component',
                cls      : ['portal-home-closing-cta'],
                flex     : 'none',
                reference: 'closing-connect-cta',
                vdom     : {
                    tag: 'p',
                    cn : [{
                        tag : 'span',
                        cls : ['portal-home-closing-copy'],
                        text: 'Evaluating Neo.mjs for a product or an engineering team? '
                    }, {
                        tag : 'a',
                        cls : ['portal-home-closing-link'],
                        href: '/services#maintainers',
                        cn  : [
                            {tag: 'span', text: 'Talk to the maintainers'},
                            {tag: 'i', cls: ['fa', 'fa-arrow-right'], 'aria-hidden': true}
                        ]
                    }]
                }
            }]
        }, {
            module: FooterContainer,
            flex  : 'none'
        }]
    }

    /**
     * @summary Re-syncs the closing Connect link href when the container attaches to a window with its own `routerMode`.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (oldValue !== undefined && value != null && this.items?.length) {
            this.syncMaintainersLink()
        }
    }

    /**
     * @summary Syncs the closing Connect link href with the active window's `routerMode`.
     */
    onConstructed() {
        super.onConstructed();
        this.syncMaintainersLink()
    }

    /**
     * @summary Updates the closing Connect invitation link href for this window.
     */
    syncMaintainersLink() {
        const
            cta  = this.getItem('closing-connect-cta'),
            link = cta?.vdom?.cn?.[1];

        if (link) {
            const href = AiToolchain.resolveMaintainersRouteHref(this.windowId);

            if (link.href !== href) {
                link.href = href;
                cta.update()
            }
        }
    }
}

export default Neo.setupClass(AiToolchain);
