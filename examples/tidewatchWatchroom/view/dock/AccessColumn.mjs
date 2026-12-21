import GanttColumn from '../../../../src/gantt/Column.mjs';

/** @summary Access Column for the Tidewatch Watchroom. */
class AccessColumn extends GanttColumn {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.AccessColumn'
    };
    /**
     * @summary Cell renderer for this access column.
     * @param {*} data The data used by this operation.
     */
    cellRenderer(data){
        let cell    = super.cellRenderer(data), track=cell.cn[0], axis=this.timeAxis,
              start = data.record?.accessStart, end=data.record?.accessEnd;
        if(!axis||!start||!end)return cell;
        let x1 = axis.dateToOffset(new Date(start)), x2=axis.dateToOffset(new Date(end));
        if(!Number.isFinite(x1)||!Number.isFinite(x2)||x2<x1)return cell;
        track.cn.unshift({id:track.id+'__opening',cls:['tw-route-access'],'aria-hidden':'true',
            style:{insetInlineStart:x1+'px',width:(x2-x1)+'px'}});
        track.cn.push({id:track.id+'__cutoff',cls:['tw-route-cutoff'],'aria-hidden':'true',style:{insetInlineStart:x2+'px'}});
        return cell;
    }
}

export default Neo.setupClass(AccessColumn);
