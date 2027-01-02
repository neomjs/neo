import Base from './Base.mjs';

/**
 * @summary Service for reading user profiles and following or unfollowing their authors.
 * @class RealWorld.api.Profile
 * @extends RealWorld.api.Base
 * @singleton
 */
class Profile extends Base {
    static config = {
        /**
         * @member {String} className='RealWorld.api.Profile'
         * @protected
         */
        className: 'RealWorld.api.Profile',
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
