import WatchroomBase                  from '../../../src/core/Base.mjs';

/** @summary Owns the operations for Views. */
class Views extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.view.Views'
    };

    /**
     * @param {Object} options
     */
    static e({tag, cls, content, attrs = {}}) {
        return {tag, ...(cls ? {cls:cls.split(' ')} : {}), ...(Array.isArray(content) ? {cn:content.filter(Boolean)} : {text:String(content ?? '')}), ...attrs};
    }

    /**
     * @param {*} cls
     * @param {*} nodes
     */
    static d(cls, ...nodes) {return (Views.e({tag: 'div',cls,content: nodes}))}

    /**
     * @param {Object} options
     */
    static btn({label, action, cls='quiet', attrs={}}) {return (Views.e({tag: 'button',cls: 'tw-action '+cls,content: label,attrs: {type:'button',data:{action},...attrs}}))}
}

export default Neo.setupClass(Views);
