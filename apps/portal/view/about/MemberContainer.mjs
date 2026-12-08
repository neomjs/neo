import Container from '../../../../src/container/Base.mjs';
import Toolbar   from '../../../../src/toolbar/Base.mjs';

/**
 * @summary Renders a single maintainer or contributor card on the Portal About Us page.
 *
 * Displays a circular portrait (local team asset or external avatar URL), display name,
 * optional GitHub handle, role, optional geographic location, optional identity classification
 * and naming-record link, and top-right GitHub/LinkedIn icon links inside the shared Portal
 * glass card chrome.
 *
 * @class Portal.view.about.MemberContainer
 * @extends Neo.container.Base
 */
class MemberContainer extends Container {
    static config = {
        /**
         * @member {String} className='Portal.view.about.MemberContainer'
         * @protected
         */
        className: 'Portal.view.about.MemberContainer',
        /**
         * The shared glass card chrome, so #/about-us keeps the card surface once .portal-content-box
         * drops its legacy chrome.
         * @member {String[]} cls=['portal-about-member-container','portal-content-box','portal-glass-card']
         * @reactive
         */
        cls: ['portal-about-member-container', 'portal-content-box', 'portal-glass-card'],
        /**
         * Optional GitHub handle displayed beside the member name (e.g. '@tobiu').
         * @member {String|null} handle_=null
         * @reactive
         */
        handle_: null,
        /**
         * Optional identity classification from the README roster (e.g. 'Human' or 'Machine Account').
         * @member {String|null} identity_=null
         * @reactive
         */
        identity_: null,
        /**
         * @member {Object[]} items
         */
        items: [{
            module      : Toolbar,
            cls         : ['portal-profiles'],
            itemDefaults: {ntype: 'button', ui: 'ghost'},

            items: [{
                iconCls: 'portal-profile fa-brands fa-github'
            }, {
                iconCls: 'portal-profile fa-brands fa-linkedin'
            }]
        }, {
            cls : ['portal-profile-component'],
            flex: 'none',
            vdom:
            {cn: [
                {tag: 'img', cls: ['portal-profile-picture'], loading: 'lazy'},
                {cls: ['portal-profile-content'], cn: [
                    {cls: ['portal-profile-header'], cn: [
                        {tag: 'h2', cls: ['portal-profile-name', 'portal-content-box-headline']},
                        {tag: 'span', cls: ['portal-profile-handle'], removeDom: true}
                    ]},
                    {cls: ['portal-profile-role']},
                    {cls: ['portal-profile-location-row'], removeDom: true, cn: [
                        {tag: 'i', cls: ['portal-profile-location']},
                        {vtype: 'text'}
                    ]},
                    {cls: ['portal-profile-meta'], removeDom: true, cn: [
                        {tag: 'span', cls: ['portal-profile-identity'], removeDom: true},
                        {tag: 'a', cls: ['portal-profile-naming-link'], rel: 'noopener noreferrer', removeDom: true, target: '_blank', text: 'Naming record'}
                    ]}
                ]}
            ]}
        }],
        /**
         * @member {String|null} location_=null
         * @reactive
         */
        location_: null,
        /**
         * @member {String|null} name_=null
         * @reactive
         */
        name_: null,
        /**
         * Optional URL to the maintainer's public naming record discussion comment.
         * @member {String|null} namingUrl_=null
         * @reactive
         */
        namingUrl_: null,
        /**
         * Local filename under ./resources/images/team/ or full http(s) avatar URL.
         * @member {String|null} picture_=null
         * @reactive
         */
        picture_: null,
        /**
         * @member {String|null} profileGitHub_=null
         * @reactive
         */
        profileGitHub_: null,
        /**
         * @member {String|null} profileLinkedIn_=null
         * @reactive
         */
        profileLinkedIn_: null,
        /**
         * @member {String|null} teamRole_=null
         * @reactive
         */
        teamRole_: null
    }

    /**
     * Triggered after the handle config got changed
     * @param {String|null} value    New handle string or null
     * @param {String|null} oldValue Previous handle string or null
     * @protected
     */
    afterSetHandle(value, oldValue) {
        if (value || oldValue !== undefined) {
            let item = this.items[1],
                node = item.vdom.cn[1].cn[0].cn[1];

            node.removeDom = !value;
            node.text      = value || '';
            item.update?.()
        }
    }

    /**
     * Triggered after the identity config got changed
     * @param {String|null} value    New identity classification or null
     * @param {String|null} oldValue Previous identity classification or null
     * @protected
     */
    afterSetIdentity(value, oldValue) {
        if (value || oldValue !== undefined) {
            let item = this.items[1],
                node = item.vdom.cn[1].cn[3].cn[0];

            node.removeDom = !value;
            node.text      = value || '';
            this.updateMetaVisibility(item);
            item.update?.()
        }
    }

    /**
     * Triggered after the location config got changed
     * @param {String|null} value    New location string or null
     * @param {String|null} oldValue Previous location string or null
     * @protected
     */
    afterSetLocation(value, oldValue) {
        if (value || oldValue !== undefined) {
            let item = this.items[1],
                row  = item.vdom.cn[1].cn[2];

            row.removeDom  = !value;
            row.cn[1].text = value || '';
            item.update?.()
        }
    }

    /**
     * Triggered after the name config got changed
     * @param {String|null} value    New display name or null
     * @param {String|null} oldValue Previous display name or null
     * @protected
     */
    afterSetName(value, oldValue) {
        if (value || oldValue !== undefined) {
            let item = this.items[1];

            item.vdom.cn[0].alt            = value || '';
            item.vdom.cn[1].cn[0].cn[0].text = value || '';
            item.update?.()
        }
    }

    /**
     * Triggered after the namingUrl config got changed
     * @param {String|null} value    New naming-record URL or null
     * @param {String|null} oldValue Previous naming-record URL or null
     * @protected
     */
    afterSetNamingUrl(value, oldValue) {
        if (value || oldValue !== undefined) {
            let item = this.items[1],
                node = item.vdom.cn[1].cn[3].cn[1];

            node.href      = value || null;
            node.removeDom = !value;
            this.updateMetaVisibility(item);
            item.update?.()
        }
    }

    /**
     * Triggered after the picture config got changed
     * @param {String|null} value    Local image filename or full http(s) URL
     * @param {String|null} oldValue Previous picture value
     * @protected
     */
    afterSetPicture(value, oldValue) {
        if (value || oldValue !== undefined) {
            let item = this.items[1];

            if (value) {
                item.vdom.cn[0].src = /^https?:\/\//.test(value) ? value : './resources/images/team/' + value
            } else {
                delete item.vdom.cn[0].src
            }

            item.update?.()
        }
    }

    /**
     * Triggered after the profileGitHub config got changed
     * @param {String|null} value    GitHub profile URL or null
     * @param {String|null} oldValue Previous GitHub profile URL or null
     * @protected
     */
    afterSetProfileGitHub(value, oldValue) {
        this.updateProfileButton(this.items[0].items[0], value)
    }

    /**
     * Triggered after the profileLinkedIn config got changed
     * @param {String|null} value    LinkedIn profile URL or null
     * @param {String|null} oldValue Previous LinkedIn profile URL or null
     * @protected
     */
    afterSetProfileLinkedIn(value, oldValue) {
        this.updateProfileButton(this.items[0].items[1], value)
    }

    /**
     * Triggered after the teamRole config got changed
     * @param {String|null} value    Role description string or null
     * @param {String|null} oldValue Previous role description string or null
     * @protected
     */
    afterSetTeamRole(value, oldValue) {
        if (value || oldValue !== undefined) {
            let item = this.items[1];

            item.vdom.cn[1].cn[1].text = value || '';
            item.update?.()
        }
    }

    /**
     * Keeps the metadata row hidden unless at least one of identity or namingUrl is set.
     * @param {Neo.component.Base|Object} item The profile component instance or config object
     * @protected
     */
    updateMetaVisibility(item) {
        item.vdom.cn[1].cn[3].removeDom = !this.identity && !this.namingUrl
    }

    /**
     * Depending on the lifecycle, we will either pass a button instance or a config object
     * @param {Neo.button.Base|Object} button Target toolbar button instance or config object
     * @param {String|null}            url    External profile URL or null to hide
     * @protected
     */
    updateProfileButton(button, url) {
        if (button.set) {
            button.set({hidden: !url, url})
        } else {
            // initial values
            button.hidden = !url;
            button.url    = url
        }
    }
}

export default Neo.setupClass(MemberContainer);
