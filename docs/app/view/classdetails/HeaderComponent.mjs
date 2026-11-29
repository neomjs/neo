import Component           from '../../../../src/component/Base.mjs';
import SourceViewComponent from './SourceViewComponent.mjs';

/**
 * @class Docs.view.classdetails.HeaderComponent
 * @extends Neo.component.Base
 */
class HeaderComponent extends Component {
    static config = {
        /**
         * @member {String} className='Docs.view.classdetails.HeaderComponent'
         * @protected
         */
        className: 'Docs.view.classdetails.HeaderComponent',
        /**
         * @member {String} ntype='classdetails-headercomponent'
         * @protected
         */
        ntype: 'classdetails-headercomponent',
        /**
         * @member {String[]} baseCls=['neo-docs-classdetails-headercomponent']
         */
        baseCls: ['neo-docs-classdetails-headercomponent'],
        /**
         * @member {Object|null} record_=null
         * @reactive
         */
        record_: null,
        /**
         * @member {Object} domListeners
         */
        domListeners: {
            click: {
                fn      : 'onHeaderClick', // Docs.app.view.MainContainerController
                delegate: '.neo-docs-header-text'
            }
        },
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'span', cls: ['neo-docs-header-text']}
        ]}
    }

    /**
     * @summary Sets the class title before the member index arrives.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.vdom.cn[0].html = me.record.className;
        me.update()
    }

    /**
     * @summary Adds the class description and singleton label when the doclets arrive.
     */
    async initAsync() {
        await super.initAsync();

        if (this.isDestroyed) return;

        let me        = this,
            className = me.record.className,
            mainView  = me.up('main-container');

        await mainView.memberDocletsPromise;

        if (me.isDestroyed) return;

        let record    = mainView.store.find({$kind: className === 'Neo' ? 'module' : 'class', neoClassName: className})[0],
            singleton = record?.tags?.some(tag => tag.title === 'singleton');

        if (!singleton && !record?.description) return;

        if (singleton) {
            me.vdom.cn[0].html = className + ' → Singleton'
        }

        if (record?.description) {
            me.vdom.cn.push({
                cls : ['neo-docs-header-description'],
                html: record.description
            })
        }

        me.update()
    }
}

export default Neo.setupClass(HeaderComponent);
