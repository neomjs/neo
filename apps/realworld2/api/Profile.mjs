import Base from './Base.mjs';

/**
 * @summary RealWorld2 service for loading profiles and following or unfollowing users.
 * @class RealWorld2.api.Profile
 * @extends RealWorld2.api.Base
 * @singleton
 */
class Profile extends Base {
    static config = {
        /**
         * @member {String} className='RealWorld2.api.Profile'
         * @protected
         */
        className: 'RealWorld2.api.Profile',
        /**
         * @member {String} resource='/profiles'
         */
        resource: '/profiles',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @param {String} slug
     */
    follow(slug) {
        return this.post({
            url: `/profiles/${slug}/follow`
        });
    }

    /**
     * @param {String} slug
     */
    unfollow(slug) {
        return this.delete({
            url: `/profiles/${slug}/follow`
        });
    }
}

export default Neo.setupClass(Profile);
