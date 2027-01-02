import Component from '../../../component/Base.mjs';

/**
 * @summary A grid cell's GitHub avatar, linked username and full name, rendered for `Neo.grid.column.GitHubUser`.
 * @class Neo.grid.column.component.GitHubUser
 * @extends Neo.component.Base
 */
class GitHubUser extends Component {
    static config = {
        /**
         * @member {String} className='Neo.grid.column.component.GitHubUser'
         * @protected
         */
        className: 'Neo.grid.column.component.GitHubUser',
        /**
         * Size in px for the avatar image request.
         * Recommended to use 2x the display size for high DPI screens.
         * @member {Number} avatarSize=64
         */
        avatarSize: 64,
        /**
         * @member {String|null} avatarUrl_=null
         * @reactive
         */
        avatarUrl_: null,
        /**
         * @member {String[]} baseCls=['neo-github-user']
         */
        baseCls: ['neo-github-user'],
        /**
         * @member {String|null} fullName_=null
         * @reactive
         */
        fullName_: null,
        /**
         * @member {String|null} username_=null
         * @reactive
         */
        username_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'img', cls: ['neo-avatar']},
            {cls: ['neo-user-info'], cn: [
                {tag: 'a',    cls: ['neo-username'], target: '_blank'},
                {tag: 'span', cls: ['neo-name']}
            ]}
        ]}
    }

    /**
     * @summary Points the avatar at the new user, or hides it when there is none.
     *
     * The `<img>` node stays in the VDOM for both cases: grid cells get recycled while scrolling, and a stable
     * structure avoids layout thrashing.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAvatarUrl(value, oldValue) {
        let me     = this,
            avatar = me.vdom.cn[0];

        if (value) {
            let urlStr = String(value);

            if (!urlStr.startsWith('http')) {
                urlStr = `https://avatars.githubusercontent.com/u/${value}?v=4&s=${me.avatarSize}`;
            } else {
                let url = new URL(value);
                url.searchParams.set('s', me.avatarSize);
                urlStr = url.toString();
            }

            avatar.src   = urlStr;
            avatar.style = null // Remove visibility: hidden
        } else {
            delete avatar.src;
            avatar.style = {visibility: 'hidden'}
        }

        me.update()
    }

    /**
     * @summary Shows the full name, or clears the previous one when there is none.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetFullName(value, oldValue) {
        let me = this;

        me.vdom.cn[1].cn[1].text = value || '';
        me.update()
    }

    /**
     * @summary Links the username to its GitHub profile, or clears the link and its label when there is none.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetUsername(value, oldValue) {
        let me   = this,
            link = me.vdom.cn[1].cn[0];

        if (value) {
            link.href = `https://github.com/${value}`
        } else {
            delete link.href
        }

        link.text = value || '';
        me.update()
    }
}

export default Neo.setupClass(GitHubUser);
