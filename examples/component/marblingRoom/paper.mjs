/**
 * @module examples/component/marblingRoom/paper
 * @summary Both native arrangements use the same print edition and card anatomy. A caption
 * above the transparent foot stays legible when another card rises in front of this one.
 */
export const edition = 'https://raw.githubusercontent.com/neomjs/pages/c6cd0189a7ad4f8426595fd781b2292351325db8/resources_pub/website/examples/marbling-room/';

/**
 * @summary Formats the printed accession number.
 * @param {Number} id
 * @returns {String}
 */
export const number = id => String(id).padStart(3, '0');

/**
 * @summary Returns the image shared by a raised slip and the reader's close-up.
 * @param {Number} id
 * @returns {String}
 */
export const paperUrl = id => edition + 'paper-' + number(id) + '.webp';

/**
 * @summary Populates the native item wrapper without changing its perspective transform or selection id.
 * The thumbnail atlases each contain five ink columns by four pulls. Their full-resolution counterparts
 * are fetched individually by the detail view.
 * @param {Object} item A fresh template supplied by Gallery or Helix.
 * @param {Object} paper One entry in the printed edition.
 * @param {String} id The view-scoped selection id.
 * @returns {Object}
 */
export function paperCard(item, paper, id) {
    item.id = id;
    item['aria-label'] = paper.series + ', ' + paper.ink + ', paper ' + number(paper.id);
    item.cn = [{id: id + '_paper', cls: ['neo-item-wrapper', 'marbling-slip'], cn: [
        {cls: ['marbling-slip-title'], cn: [{tag: 'b', text: paper.series}, {tag: 'span', text: number(paper.id)}]},
        {cls: ['marbling-sample'], style: {
            '--marbling-atlas'   : `url("${edition}${paper.sheet}")`,
            '--marbling-position': `${paper.column * 25}% ${paper.row * 100 / 3}%`,
            '--marbling-original': `url("${paperUrl(paper.id)}")`
        }},
        {cls: ['marbling-slip-foot'], cn: [{tag: 'span', text: paper.ink}]}
    ]}];
    return item
}
