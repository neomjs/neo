import PageContainer from '../../../../../src/app/content/PageContainer.mjs';

/**
 * @summary Page container showing one selected pull request of the portal news view.
 * @class Portal.view.news.pulls.PageContainer
 * @extends Neo.app.content.PageContainer
 */
class PullPageContainer extends PageContainer {
    static config = {
        /**
         * @member {String} className='Portal.view.news.pulls.PageContainer'
         * @protected
         */
        className: 'Portal.view.news.pulls.PageContainer',
        /**
         * @member {Object} layout=null
         */
        layout: null,
        /**
         * @member {Object} style={flex:1,overflowY:'auto',position:'relative'}
         */
        style: {flex: 1, overflowY: 'auto', position: 'relative'}
    }
}

export default Neo.setupClass(PullPageContainer);
