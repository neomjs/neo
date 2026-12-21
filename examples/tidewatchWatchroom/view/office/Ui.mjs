import WatchroomBase from '../../../../src/core/Base.mjs';
import {d,e}         from '../Views.mjs';

/** @summary Owns the operations for Ui. */
class Ui extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.office.Ui'
    };

    /**
     * @summary text for this Watchroom module.
     * @param {*} copy The copy used by this operation.
     * @param {*} cls The cls used by this operation.
     */
    static text(copy, cls='office-muted') {return (e({tag: 'p',cls,content: copy}))}

    /**
     * @summary link for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.route The route used by this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.cls The cls used by this operation.
     */
    static link({route, label, cls=''}) {return (e({tag: 'a',cls: 'office-link '+cls,content: label,attrs: {href:'#/'+route}}))}

    /**
     * @summary badge for this Watchroom module.
     * @param {*} token The token used by this operation.
     * @param {*} tone The tone used by this operation.
     */
    static badge(token, tone='') {return (e({tag: 'span',cls: 'office-badge '+tone,content: token}))}

    /**
     * @summary metric for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.value The value used by this operation.
     * @param {*} options.detail The detail used by this operation.
     */
    static metric({label, value, detail}) {return (d('office-metric',e({tag: 'span',cls: 'eyebrow',content: label}),e({tag: 'strong',cls: '',content: value}),Ui.text(detail)))}

    /**
     * @summary card for this Watchroom module.
     * @param {*} title The title used by this operation.
     * @param {*} nodes The nodes used by this operation.
     */
    static card(title, ...nodes) {return (e({tag: 'section',cls: 'office-card',content: [e({tag: 'h2',cls: '',content: title}),...nodes]}))}

    /**
     * @summary columns for this Watchroom module.
     * @param {*} nodes The nodes used by this operation.
     */
    static columns(...nodes) {return (d('office-columns',...nodes))}

    /**
     * @summary tiles for this Watchroom module.
     * @param {*} nodes The nodes used by this operation.
     */
    static tiles(...nodes) {return (d('office-tiles',...nodes))}

    /**
     * @summary empty for this Watchroom module.
     * @param {*} copy The copy used by this operation.
     */
    static empty(copy) {return (Ui.text(copy,'office-empty'))}

    /**
     * @summary row for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.title The title used by this operation.
     * @param {*} options.copy The copy used by this operation.
     * @param {*} options.tail The tail used by this operation.
     */
    static row({title, copy, tail}) {return (d('office-row',d('',e({tag: 'strong',cls: '',content: title}),Ui.text(copy)),tail))}

    /**
     * @summary button for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.action The action used by this operation.
     * @param {*} options.attrs The attrs used by this operation.
     */
    static button({label, action, attrs={}}) {return (e({tag: 'button',cls: 'office-action',content: label,attrs: {type:'button',data:{action},...attrs}}))}

    /**
     * @summary field for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.key The key used by this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.type The type used by this operation.
     * @param {*} options.options The options used by this operation.
     * @param {*} options.attrs The attrs used by this operation.
     */
    static field({key, label, type='text', options=null, attrs={}}) {return ({key,label,type,options,attrs})}

    /**
     * @summary select for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.key The key used by this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.options The options used by this operation.
     */
    static select({key, label, options}) {return (Ui.field({key,label,type: 'select',options}))}

    /**
     * @summary options for this Watchroom module.
     * @param {*} values The values used by this operation.
     */
    static options(values) {return (values.map(value=>[value,value]))}

    /**
     * @summary table for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.caption The caption used by this operation.
     * @param {*} options.headers The headers used by this operation.
     * @param {*} options.rows The rows used by this operation.
     * @param {*} options.emptyMessage The empty message used by this operation.
     */
    static table({caption, headers, rows, emptyMessage='Nothing recorded here yet.'}) {
        if (!rows.length) return Ui.empty(emptyMessage);
        return d('office-table-scroll',e({tag: 'table',cls: 'office-table',content: [
            e({tag: 'caption',cls: 'office-sr',content: caption}),
            e({tag: 'thead',cls: '',content: [e({tag: 'tr',cls: '',content: headers.map(header=>e({tag: 'th',cls: '',content: header,attrs: {scope:'col',role:'columnheader'}})),attrs: {role:'row'}})],attrs: {role:'rowgroup'}}),
            e({tag: 'tbody',cls: '',content: rows.map(cells=>e({tag: 'tr',cls: '',content: cells.map((cell,index)=>e({tag: index===0?'th':'td',cls: '',content: [
                index===0?null:e({tag: 'span',cls: 'office-cell-label',content: headers[index],attrs: {'aria-hidden':'true'}}),
                cell && typeof cell==='object'?cell:e({tag: 'span',cls: 'office-cell-value',content: cell})
            ],attrs: index===0?{scope:'row',role:'rowheader'}:{role:'cell'}})),attrs: {role:'row'}})),attrs: {role:'rowgroup'}})
        ],attrs: {role:'table','aria-label':caption}}));
    }

    /**
     * @summary link List for this Watchroom module.
     * @param {*} items The items used by this operation.
     */
    static linkList(items) {
        return d('office-links',...items.map(([dest,label])=>Ui.link({route: dest,label})));
    }

    /**
     * @summary stat Tone for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static statTone(value) {return (/blocked|hold|fail|urgent|overdue|unavailable|withheld|open alert/i.test(value)?'caution':
    /ready|pass|cleared|returned|closed|accepted/i.test(value)?'success':'neutral')}

    /**
     * @summary stat for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static stat(value) {return (Ui.badge(value,Ui.statTone(value)))}
}
Neo.setupClass(Ui);

export const {text, link, badge, metric, card, columns, tiles, empty, row, button, field, select, options, table, linkList, statTone, stat} = Ui;

export {d,e};
