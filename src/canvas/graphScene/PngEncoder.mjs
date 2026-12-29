import Base from '../../core/Base.mjs';

const
    PNG_SIGNATURE  = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    PNG_STRIP_ROWS = 128;

/**
 * @summary Chunked asynchronous lossless RGBA PNG encoder built on `CompressionStream('deflate')`
 * so multi-megapixel Canvas Worker exports yield between row strips and stay well under the
 * 100 ms worker-responsiveness budget.
 *
 * @class Neo.canvas.graphScene.PngEncoder
 * @extends Neo.core.Base
 */
class PngEncoder extends Base {
    static config = {
        /**
         * @member {String} className='Neo.canvas.graphScene.PngEncoder'
         * @protected
         */
        className: 'Neo.canvas.graphScene.PngEncoder'
    }

    /**
     * @summary Computes the IEEE 802.3 CRC-32 checksum of a byte slice for PNG chunk framing.
     * @param {Uint8Array} bytes
     * @returns {Number}
     */
    static crc32(bytes) {
        let table = this.crcTable;

        if (!table) {
            table = new Uint32Array(256);

            for (let n = 0; n < 256; n++) {
                let c = n;

                for (let k = 0; k < 8; k++) {
                    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
                }

                table[n] = c >>> 0
            }

            this.crcTable = table
        }

        let crc = 0xffffffff;

        for (let i = 0; i < bytes.length; i++) {
            crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
        }

        return (crc ^ 0xffffffff) >>> 0
    }

    /**
     * @summary Encodes a 2D canvas into a lossless RGBA PNG `Blob` in bounded row strips via
     * `CompressionStream('deflate')`, yielding between strips so the worker never blocks past 100 ms.
     * @param {Object} options
     * @param {OffscreenCanvasRenderingContext2D} options.ctx Source 2D canvas context
     * @param {Number} options.height Image height in pixels
     * @param {Number} [options.stripRows=128] Rows processed per worker chunk
     * @param {Number} options.width Image width in pixels
     * @param {Function} [options.yieldTask] Optional async macrotask yield invoked after each strip
     * @returns {Promise<Blob>}
     */
    static async encodeAsync({ctx, height, stripRows = PNG_STRIP_ROWS, width, yieldTask}) {
        let me         = this,
            stream     = new CompressionStream('deflate'),
            writer     = stream.writable.getWriter(),
            reader     = stream.readable.getReader(),
            idatChunks = [],
            drain      = (async () => {
                while (true) {
                    let {done, value} = await reader.read();

                    if (done) {
                        break
                    }

                    if (value?.byteLength) {
                        idatChunks.push(me.pngChunk({data: value, type: 'IDAT'}))
                    }
                }
            })(),
            rowBytes   = width * 4,
            stride     = rowBytes + 1;

        for (let y = 0; y < height; y += stripRows) {
            let rows = Math.min(stripRows, height - y),
                rgba = ctx.getImageData(0, y, width, rows).data,
                raw  = new Uint8Array(rows * stride);

            for (let row = 0; row < rows; row++) {
                let dst = row * stride,
                    src = row * rowBytes;

                raw[dst] = 0;
                raw.set(rgba.subarray(src, src + rowBytes), dst + 1)
            }

            await writer.write(raw);

            if (yieldTask) {
                await yieldTask()
            }
        }

        await writer.close();
        await drain;

        let ihdrData = new Uint8Array(13),
            ihdrView = new DataView(ihdrData.buffer);

        ihdrView.setUint32(0, width, false);
        ihdrView.setUint32(4, height, false);
        ihdrData[8] = 8;
        ihdrData[9] = 6;

        let ihdr = me.pngChunk({data: ihdrData, type: 'IHDR'}),
            iend = me.pngChunk({data: new Uint8Array(0), type: 'IEND'});

        return new Blob([PNG_SIGNATURE, ihdr, ...idatChunks, iend], {type: 'image/png'})
    }

    /**
     * @summary Wraps a payload in a standard PNG chunk (`length`, 4-byte ASCII `type`, `data`, CRC-32).
     * @param {Object} options
     * @param {Uint8Array} options.data Chunk payload bytes
     * @param {String} options.type Four-character ASCII chunk type
     * @returns {Uint8Array}
     */
    static pngChunk({data, type}) {
        let out  = new Uint8Array(12 + data.length),
            view = new DataView(out.buffer);

        view.setUint32(0, data.length, false);
        out[4] = type.charCodeAt(0);
        out[5] = type.charCodeAt(1);
        out[6] = type.charCodeAt(2);
        out[7] = type.charCodeAt(3);
        out.set(data, 8);
        view.setUint32(8 + data.length, this.crc32(out.subarray(4, 8 + data.length)), false);

        return out
    }
}

export default Neo.setupClass(PngEncoder);
