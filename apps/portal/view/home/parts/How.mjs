import FeatureSection from '../FeatureSection.mjs';

/**
 * @summary Home page section explaining how Neo.mjs runs an app in several web workers.
 * @class Portal.view.home.parts.How
 * @extends Portal.view.home.FeatureSection
 */
class How extends FeatureSection {
    static config = {
        /**
         * @member {String} className='Portal.view.home.parts.How'
         * @protected
         */
        className: 'Portal.view.home.parts.How',
        /**
         * @member {String[]} cls=['portal-home-parts-how']
         * @reactive
         */
        cls: ['portal-home-parts-how'],
        /**
         * @member {Object[]} contentItems
         */
        contentItems: [{
            ntype : 'container',
            cls   : 'portal-content-container',
            layout: 'fit',
            items : [{
                cls : 'neo-worker-setup',
                tag : 'element-loader',
                vdom: {src: './resources/images/workers-focus.svg'}
            }]
        }],
        /**
         * @member {String} headline='How?'
         * @reactive
         */
        headline: 'How?',
        /**
         * @member {String} learnMoreRoute='/learn/benefits/body/OffTheMainThread'
         * @reactive
         */
        learnMoreRoute: '/learn/benefits/body/OffTheMainThread',
        /**
         * @member {String} paragraph
         */
        paragraph: [
            'When a Neo.mjs app launches 3+ webworkers are spawned: one that holds App logic, one for calculating delta DOM ',
            'updates, and one for backend calls. Each webworker runs in its own thread, and thus, in its own processor core. ',
            'This means these processes run in parallel: DOM updates and transitions are not affected by your App logic ',
            'and always run smooth. Every processor-intensive task runs outside the Main Thread.'
        ].join(''),
        /**
         * @member {String} subHeadline='How does Neo.mjs do it?'
         * @reactive
         */
        subHeadline: 'How does Neo.mjs do it?'
    }
}

export default Neo.setupClass(How);
