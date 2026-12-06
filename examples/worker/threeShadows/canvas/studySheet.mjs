import {carve, encodeMasks, size, surface} from '../sculpture.mjs'
import {paintStudio}                       from './studio.mjs'

/** @summary Prints a binary mask on a square ruling without mirroring its rows or columns. */
function printMask(ctx, rows, left, top, cell) {
    ctx.fillStyle = '#ece8da'
    ctx.fillRect(left, top, size * cell, size * cell)
    rows.forEach((row, y) => {
        for (let x = 0; x < size; x++) {
            if (row & (1 << x)) {
                ctx.fillStyle = '#293936'
                ctx.fillRect(left + x * cell, top + y * cell, cell, cell)
            }
        }
    })
    ctx.lineWidth = 1
    ctx.strokeStyle = '#b7b7a3'
    ctx.strokeRect(left, top, size * cell, size * cell)
}

/**
 * @summary Creates a portable 1600 × 1200 PNG from the clicked edition: one studio photograph, three measured
 * projections and seven horizontal sections in build order, bottom first and x increasing to the right.
 * @param {Number[][]} masks Three seven-row silhouette masks
 * @returns {Promise<ArrayBuffer>} Encoded PNG bytes, released to the file-download bridge by the App Worker
 */
export async function studySheet(masks) {
    const sheet                               = new OffscreenCanvas(1600, 1200),
        ctx                                   = sheet.getContext('2d'),
        frame                                 = new OffscreenCanvas(984, 642),
        {cells, missing, pieces, projections} = carve(masks),
        faces                                 = surface(cells),
        layers                                = Array.from({length: size}, () => Array(size).fill(0))
    for (const [x, y, z] of cells) layers[y][z] |= 1 << x
    paintStudio(frame.getContext('2d'), {
        axis  : 0,
        faces,
        height: 642,
        pitch : 0.42,
        projections,
        theme : 'light',
        width : 984,
        yaw   : 0.66
    })

    ctx.fillStyle = '#f9f6ec'
    ctx.fillRect(0, 0, 1600, 1200)
    ctx.fillStyle = '#223431'
    ctx.font = '74px Georgia, serif'
    ctx.fillText('Three Shadows', 76, 110)
    ctx.font = '23px monospace'
    ctx.textAlign = 'right'
    ctx.fillText(
        cells.length + ' bronze blocks  /  ' + pieces + (pieces === 1 ? ' connected piece' : ' separate pieces'),
        1524,
        101
    )
    ctx.textAlign = 'left'
    ctx.fillStyle = '#9b6039'
    ctx.fillRect(76, 142, 1448, 3)
    ctx.drawImage(frame, 76, 178)
    for (const [i, name] of ['Front', 'Right', 'Top'].entries()) {
        const top = 184 + 215 * i
        printMask(ctx, projections[i], 1130, top, 24)
        ctx.fillStyle = '#263532'
        ctx.font = '31px Georgia, serif'
        ctx.fillText(name, 1324, top + 92)
    }
    ctx.font = '25px Georgia, serif'
    ctx.fillText('Horizontal sections, bottom to top', 76, 882)
    for (const [i, rows] of layers.entries()) {
        const x = 77 + i * 215
        printMask(ctx, rows, x, 910, 22)
        ctx.fillStyle = '#263532'
        ctx.font = '19px monospace'
        ctx.fillText('LAYER ' + (i + 1), x, 1098)
    }
    ctx.fillStyle = '#9b6039'
    ctx.fillRect(76, 1130, 1448, 2)
    ctx.font = '18px monospace'
    ctx.fillStyle = '#41544e'
    ctx.fillText('Neo.mjs  /  Edition ' + encodeMasks(masks), 76, 1167)
    ctx.textAlign = 'right'
    ctx.fillText(
        missing ? missing + ' requested shadow squares missing' : 'All requested shadows reproduced',
        1524,
        1167
    )
    const blob = await sheet.convertToBlob({type: 'image/png'})
    return blob.arrayBuffer()
}
