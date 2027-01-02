import Base from './Base.mjs';

/**
 * @summary RealWorld2 service for favoriting and unfavoriting an article.
 * @class RealWorld2.api.Favorite
 * @extends RealWorld2.api.Base
 * @singleton
 */
class Favorite extends Base {
    static config = {
        /**
         * @member {String} className='RealWorld2.api.Favorite'
         * @protected
         */
        className: 'RealWorld2.api.Favorite',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @param {String} slug
     */
    add(slug) {
        return this.post({
            url: `/articles/${slug}/favorite`
        });
    }

    /**
     * @param {String} slug
     */
    remove(slug) {
        return this.delete({
            url: `/articles/${slug}/favorite`
        });
    }
}

export default Neo.setupClass(Favorite);
