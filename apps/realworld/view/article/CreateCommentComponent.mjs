import Component from '../../../../src/component/Base.mjs';

/**
 * @summary Form for posting a new comment under an article.
 * @class RealWorld.view.article.CreateCommentComponent
 * @extends Neo.component.Base
 */
class CreateCommentComponent extends Component {
    static config = {
        /**
         * @member {String} className='RealWorld.view.article.CreateCommentComponent'
         * @protected
         */
        className: 'RealWorld.view.article.CreateCommentComponent',
        /**
         * @member {String[]} baseCls=['card','comment-form']
         */
        baseCls: ['card', 'comment-form'],
        /**
         * @member {String|null} userImage_=null
         * @reactive
         */
        userImage_: null,
        /**
         * @member {String|null} userName_=null
         * @reactive
         */
        userName_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'form', cn: [
            {cls: ['card-block'], cn: [
                {tag: 'textarea', cls: ['form-control'], placeholder: 'Write a comment...', rows: 3}
            ]},
            {cls: ['card-footer'], cn: [
                {tag: 'img', cls: ['comment-author-img'], src: 'https://cdn.jsdelivr.net/gh/realworld-apps/realworld@ebbcdeb8d55b42a3a613c787560498b8ef10003f/assets/media/default-avatar.svg'},
                {vtype: 'text', html: '&nbsp;'},
                {tag: 'span', cls: ['comment-author']},
                {tag: 'button', cls: ['btn', 'btn-sm', 'btn-primary'], text: 'Post Comment', type: 'button'}
            ]}
        ]}
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            click: {
                fn      : me.onSubmitButtonClick,
                delegate: '.btn-primary',
                scope   : me
            }
        });

        me.vdom.cn[0].cn[0].id = me.getInputElId();
        me.update();

        me.getController().on({
            afterSetCurrentUser: me.onCurrentUserChange,
            scope              : me
        });
    }

    /**
     * Triggered after the userImage config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetUserImage(value, oldValue) {
        if (value) {
            this.vdom.cn[1].cn[0].src = value;
            this.update();
        }
    }

    /**
     * Triggered after the userName config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetUserName(value, oldValue) {
        if (value) {
            this.vdom.cn[1].cn[2].text = value;
            this.update()
        }
    }

    /**
     * @returns {String}
     */
    getInputElId() {
        return this.id + '__input';
    }

    /**
     * @param {Object} value
     */
    onCurrentUserChange(value) {
        this.set({
            userImage: value.image,
            userName : value.username
        });
    }

    /**
     * @param {Object} data
     */
    onSubmitButtonClick(data) {
        let me = this;

        // read the input values from the main thread
        // we could register an oninput event to this view as well and store the changes
        Neo.main.DomAccess.getAttributes({
            id        : me.getInputElId(),
            attributes: 'value',
            windowId  : me.windowId
        }).then(data => {
            me.getController().postComment({
                data: JSON.stringify({
                    comment: {
                        body: data.value
                    }
                })
            }).then(data => {
                me.vdom.cn[0].cn[0].value = ''; // reset the textarea value
                me.update()
            })
        })
    }
}

export default Neo.setupClass(CreateCommentComponent);
