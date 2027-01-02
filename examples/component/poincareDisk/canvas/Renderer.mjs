import Base            from '../../../../src/canvas/Base.mjs';
import HyperbolicAtlas from '../HyperbolicAtlas.mjs';

/**
 * @summary OffscreenCanvas 2D renderer running in the Neo Canvas SharedWorker that draws synchronized
 * conformal Poincaré Disk (`D`) and projective Beltrami–Klein Disk (`K`) models side by side.
 *
 * Dragging inside either disk applies an exact `PSU(1,1)` Möbius translation in lockstep across both models.
 * Clicking tiles assigns `(source, target)` endpoints for live minimum-total-length internally vertex-disjoint
 * geodesic pairs `(P1, P2)`, or punches topological obstacle cuts that recompute Balanced Forman curvature
 * (`Ric_B`) and reroute the pair in real time.
 *
 * @class Neo.examples.component.poincareDisk.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class Renderer extends Base {
    /**
     * Built-in light and dark visual palettes for the dual hyperbolic plates.
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            background    : '#09100c',
            blockedFill   : 'rgba(12, 16, 15, 0.88)',
            blockedStroke : 'rgba(255, 118, 118, 0.55)',
            bridgeGlow    : 'rgba(130, 224, 255, 0.36)',
            diskFill      : '#0f1b16',
            diskRim       : '#3f685a',
            dualEdge      : 'rgba(176, 212, 200, 0.24)',
            hoverStroke   : '#e8f5ee',
            p1Color       : '#3ee8ff',
            p2Color       : '#ffbe4d',
            rimGlow       : 'rgba(62, 232, 255, 0.16)',
            sourceColor   : '#3ee8ff',
            sourceLabelInk: '#07100c',
            subtitleInk   : '#8fa99f',
            targetColor   : '#ffbe4d',
            targetLabelInk: '#07100c',
            tileFillEven  : 'rgba(28, 52, 43, 0.72)',
            tileFillOdd   : 'rgba(19, 36, 30, 0.78)',
            tileStroke    : 'rgba(116, 168, 148, 0.34)',
            titleInk      : '#f0f4f1'
        },
        light: {
            background    : '#f3f0e7',
            blockedFill   : 'rgba(60, 56, 52, 0.24)',
            blockedStroke : 'rgba(192, 46, 46, 0.62)',
            bridgeGlow    : 'rgba(0, 111, 184, 0.28)',
            diskFill      : '#fcfaf5',
            diskRim       : '#425951',
            dualEdge      : 'rgba(34, 62, 54, 0.24)',
            hoverStroke   : '#09100c',
            p1Color       : '#006fb8',
            p2Color       : '#c96a00',
            rimGlow       : 'rgba(0, 111, 184, 0.10)',
            sourceColor   : '#006fb8',
            sourceLabelInk: '#ffffff',
            subtitleInk   : '#4d5d56',
            targetColor   : '#c96a00',
            targetLabelInk: '#ffffff',
            tileFillEven  : 'rgba(222, 234, 228, 0.76)',
            tileFillOdd   : 'rgba(238, 244, 240, 0.84)',
            tileStroke    : 'rgba(54, 86, 76, 0.30)',
            titleInk      : '#121c17'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.poincareDisk.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.poincareDisk.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'getTelemetry',
                'initGraph',
                'pause',
                'recenter',
                'resetObstacles',
                'resume',
                'setInteractionMode',
                'setOverlays',
                'setPalette',
                'setTheme',
                'setTiling',
                'updateMouseState',
                'updateSize'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Active tiling structure built by {@link Neo.examples.component.poincareDisk.HyperbolicAtlas#buildTiling}.
     * @member {Object|null} atlas=null
     * @protected
     */
    atlas = null
    /**
     * Removed/cut tile ids used to study topological choke points and second-road detours.
     * @member {Set<Number>} blockedTiles=new Set()
     * @protected
     */
    blockedTiles = new Set()
    /**
     * Cached Balanced Forman curvature result for the current tiling and obstacle set.
     * @member {Object|null} curvature=null
     * @protected
     */
    curvature = null
    /**
     * Active pointer drag state when translating the hyperbolic plane.
     * @member {Object|null} dragState=null
     * @protected
     */
    dragState = null
    /**
     * Hovered tile id, or `-1` when pointer is outside all tiles.
     * @member {Number} hoverTile=-1
     * @protected
     */
    hoverTile = -1
    /**
     * Active pointer interaction mode: `'explore'` or `'cut'`.
     * @member {String} interactionMode='explore'
     * @protected
     */
    interactionMode = 'explore'
    /**
     * True while the next click sets the target endpoint (`false` sets source).
     * @member {Boolean} nextRouteIsTarget=false
     * @protected
     */
    nextRouteIsTarget = false
    /**
     * Overlay visibility flags.
     * @member {Object} overlays={curvature: true, dualGraph: true, geodesics: true}
     * @protected
     */
    overlays = {curvature: true, dualGraph: true, geodesics: true}
    /**
     * Cached layout geometry of the Poincaré (`poincare`) and Beltrami–Klein (`klein`) disks in CSS pixels.
     * @member {Object|null} plates=null
     * @protected
     */
    plates = null
    /**
     * Current tiling preset id.
     * @member {String} presetId='7-3'
     * @protected
     */
    presetId = '7-3'
    /**
     * Active second-road route result `{p1, p2, d1, d2, stretch, reachable}`.
     * @member {Object|null} route=null
     * @protected
     */
    route = null
    /**
     * Active source tile id for `(P1, P2)` second-road routing.
     * @member {Number} sourceTile=0
     * @protected
     */
    sourceTile = 0
    /**
     * Active target tile id for `(P1, P2)` second-road routing.
     * @member {Number} targetTile=1
     * @protected
     */
    targetTile = 1
    /**
     * Target view isometry for smooth animated recentering.
     * @member {Object|null} targetView=null
     * @protected
     */
    targetView = null
    /**
     * Active `PSU(1,1)` camera isometry `{a: {x, y}, theta}`.
     * @member {Object} view={a: {x: 0, y: 0}, theta: 0}
     * @protected
     */
    view = {a: {x: 0, y: 0}, theta: 0}

    /**
     * @summary Builds the initial `{7, 3}` atlas upon construction.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.loadTiling('7-3')
    }

    /**
     * @summary Applies the active primary-button Möbius drag from the latest pointer report relative to its anchor.
     * @protected
     */
    applyDrag() {
        let me = this;

        if (!(me.mouse.pressedButtons & 1) || !me.dragState?.active) {
            return
        }

        let plate = me.plates?.[me.dragState.disk],
            dist  = Math.hypot(me.mouse.x - me.dragState.startX, me.mouse.y - me.dragState.startY);

        if (dist > 4) {
            me.dragState.moved = true
        }

        if (plate && me.dragState.moved) {
            let nx = (me.mouse.x - plate.cx) / plate.r,
                ny = (plate.cy - me.mouse.y) / plate.r,
                r  = Math.hypot(nx, ny);

            if (r > 0.94) {
                nx = (nx / r) * 0.94;
                ny = (ny / r) * 0.94
            }

            let currZ = me.dragState.disk === 'klein' ? HyperbolicAtlas.kleinToPoincare({x: nx, y: ny}) : {x: nx, y: ny},
                delta = HyperbolicAtlas.mobiusCompose(
                    {a: {x: -currZ.x, y: -currZ.y}, theta: 0},
                    {a: me.dragState.startZ,        theta: 0}
                );

            me.view = HyperbolicAtlas.mobiusCompose(delta, me.dragState.startView)
        }
    }

    /**
     * @summary Computes the side-by-side (or stacked on narrow viewports) disk centers and radii in CSS pixels.
     * @param {Number} width  Canvas width in CSS pixels.
     * @param {Number} height Canvas height in CSS pixels.
     * @returns {Object} `{klein: {cx, cy, r}, poincare: {cx, cy, r}, stacked: Boolean}`.
     * @protected
     */
    computePlates(width, height) {
        let padTop  = 54,
            padBot  = width < 640 ? 44 : 34,
            padSide = 28,
            availW  = Math.max(120, width - padSide * 2),
            availH  = Math.max(120, height - padTop - padBot),
            stacked = width < 720 && height > width;

        if (stacked) {
            let gap = 46,
                r   = Math.max(40, Math.min(availW * 0.44, (availH - gap) * 0.24));

            return {
                klein   : {cx: width * 0.5, cy: padTop + r * 3 + gap, r},
                poincare: {cx: width * 0.5, cy: padTop + r,           r},
                stacked : true
            }
        }

        let gap = Math.min(72, Math.max(28, width * 0.055)),
            r   = Math.max(48, Math.min((availW - gap) * 0.25, availH * 0.48)),
            cy  = padTop + availH * 0.5;

        return {
            klein   : {cx: width * 0.5 + gap * 0.5 + r, cy, r},
            poincare: {cx: width * 0.5 - gap * 0.5 - r, cy, r},
            stacked : false
        }
    }

    /**
     * @summary Converts a Balanced Forman curvature value `ric` into a perceptually legible fill color.
     * @param {Number}  ric    Curvature value.
     * @param {Boolean} isDark Whether dark scheme is active.
     * @returns {String}
     * @protected
     */
    curvatureFill(ric, isDark) {
        // Map [-1.5, +0.5] into [0, 1]: deep negative = crimson/magenta choke, mild negative = teal/indigo, positive = emerald
        let t = Math.max(0, Math.min(1, (ric + 1.5) / 2.0));

        if (isDark) {
            let r = Math.round(168 * (1 - t) + 22 * t),
                g = Math.round(34 * (1 - t) + 120 * t),
                b = Math.round(78 * (1 - t) + 102 * t);

            return `rgba(${r}, ${g}, ${b}, 0.56)`
        }

        let r = Math.round(212 * (1 - t) + 56 * t),
            g = Math.round(74 * (1 - t) + 156 * t),
            b = Math.round(92 * (1 - t) + 128 * t);

        return `rgba(${r}, ${g}, ${b}, 0.34)`
    }

    /**
     * @summary Draws either the conformal Poincaré Disk (`'poincare'`) or projective Beltrami–Klein Disk (`'klein'`).
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {String}                            data.model     `'poincare'` or `'klein'`.
     * @param {Object}                            data.palette   Active theme colors.
     * @param {Object}                            data.plate     `{cx, cy, r}`.
     * @param {Object[]}                          data.projected Transformed tile coordinates in `D` and `K`.
     * @protected
     */
    drawDisk({ctx, model, palette, plate, projected}) {
        let me          = this,
            isDark      = me.theme === 'dark',
            isKlein     = model === 'klein',
            {cx, cy, r} = plate,
            compact     = (me.canvasSize?.width ?? 1000) < 480,
            toScreen    = pt => ({x: cx + pt.x * r, y: cy - pt.y * r});

        // Plate header & subtitle
        ctx.save();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle    = palette.titleInk;
        ctx.font         = compact
            ? '600 13px system-ui, -apple-system, sans-serif'
            : '600 14px system-ui, -apple-system, sans-serif';
        ctx.fillText(isKlein ? 'Beltrami–Klein Disk  𝕂  (Projective)' : 'Poincaré Disk  𝔻  (Conformal)', cx, cy - r - 24);
        ctx.fillStyle    = palette.subtitleInk;
        ctx.font         = compact
            ? '10px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '11.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(isKlein ? 'geodesics → straight chords · k(z) = 2z / (1 + |z|²)' : 'geodesics → 90° orthogonal arcs · angles exact', cx, cy - r - 8);
        ctx.restore();

        // Disk background + clip
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = palette.diskFill;
        ctx.fill();
        ctx.clip();

        // Draw tiles
        for (let item of projected) {
            let {id, layer} = item,
                pts         = isKlein ? item.kleinVerts : item.poincareVerts,
                isBlocked   = me.blockedTiles.has(id),
                p0          = toScreen(pts[0]);

            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);

            if (isKlein) {
                for (let i = 1; i < pts.length; i++) {
                    let pi = toScreen(pts[i]);
                    ctx.lineTo(pi.x, pi.y)
                }
            } else {
                for (let i = 0; i < pts.length; i++) {
                    let z1 = pts[i],
                        z2 = pts[(i + 1) % pts.length];

                    me.tracePoincareSegment({ctx, cx, cy, r, z1, z2})
                }
            }

            ctx.closePath();

            let ric = me.curvature ? me.curvature.nodeCurvature[id] : NaN;

            if (isBlocked) {
                ctx.fillStyle = palette.blockedFill
            } else if (me.overlays.curvature && Number.isFinite(ric)) {
                ctx.fillStyle = me.curvatureFill(ric, isDark)
            } else {
                ctx.fillStyle = layer % 2 === 0 ? palette.tileFillEven : palette.tileFillOdd
            }

            ctx.fill();

            ctx.lineWidth   = id === me.hoverTile ? 2.1 : isBlocked ? 1.4 : 0.9;
            ctx.strokeStyle = id === me.hoverTile
                ? palette.hoverStroke
                : isBlocked ? palette.blockedStroke : palette.tileStroke;
            ctx.stroke();

            // Subtle cross-hatch on cut obstacle tiles
            if (isBlocked) {
                let c = toScreen(isKlein ? item.kleinCenter : item.poincareCenter);
                ctx.beginPath();
                ctx.moveTo(c.x - 5, c.y - 5);
                ctx.lineTo(c.x + 5, c.y + 5);
                ctx.moveTo(c.x + 5, c.y - 5);
                ctx.lineTo(c.x - 5, c.y + 5);
                ctx.strokeStyle = palette.blockedStroke;
                ctx.lineWidth   = 1.4;
                ctx.stroke()
            }
        }

        // Draw dual graph skeleton
        if (me.overlays.dualGraph && me.atlas) {
            ctx.beginPath();

            for (let {source, target} of me.atlas.edges) {
                if (me.blockedTiles.has(source) || me.blockedTiles.has(target)) {
                    continue
                }

                let a = projected[source],
                    b = projected[target];

                if (isKlein) {
                    let pa = toScreen(a.kleinCenter),
                        pb = toScreen(b.kleinCenter);

                    ctx.moveTo(pa.x, pa.y);
                    ctx.lineTo(pb.x, pb.y)
                } else {
                    let pa = toScreen(a.poincareCenter);
                    ctx.moveTo(pa.x, pa.y);
                    me.tracePoincareSegment({ctx, cx, cy, r, z1: a.poincareCenter, z2: b.poincareCenter})
                }
            }

            ctx.strokeStyle = palette.dualEdge;
            ctx.lineWidth   = 1;
            ctx.stroke()
        }

        // Draw Second-Road Geodesics: P1 (cyan) and vertex-disjoint P2 (amber)
        if (me.overlays.geodesics && me.route) {
            let drawPath = (path, color, width, dash) => {
                if (!path || path.length < 2) {
                    return
                }

                ctx.save();
                ctx.strokeStyle = color;
                ctx.lineWidth   = width;
                ctx.lineCap     = 'round';
                ctx.lineJoin    = 'round';
                ctx.shadowColor = color;
                ctx.shadowBlur  = isDark ? 10 : 4;
                dash && ctx.setLineDash(dash);

                ctx.beginPath();

                for (let i = 0; i < path.length - 1; i++) {
                    let a = projected[path[i]],
                        b = projected[path[i + 1]];

                    if (isKlein) {
                        let pa = toScreen(a.kleinCenter),
                            pb = toScreen(b.kleinCenter);

                        if (i === 0) {
                            ctx.moveTo(pa.x, pa.y)
                        }

                        ctx.lineTo(pb.x, pb.y)
                    } else {
                        let pa = toScreen(a.poincareCenter);

                        if (i === 0) {
                            ctx.moveTo(pa.x, pa.y)
                        }

                        me.tracePoincareSegment({ctx, cx, cy, r, z1: a.poincareCenter, z2: b.poincareCenter})
                    }
                }

                ctx.stroke();

                // Animated pulse bead travelling along geodesic
                let segCount = path.length - 1,
                    phase    = ((me.time * (dash ? 0.35 : 0.5)) % segCount),
                    segIdx   = Math.floor(phase),
                    frac     = phase - segIdx,
                    a        = projected[path[segIdx]],
                    b        = projected[path[segIdx + 1]],
                    zStart   = a.poincareCenter,
                    zEnd     = b.poincareCenter,
                    rel      = HyperbolicAtlas.mobiusTranslate(zEnd, zStart),
                    relNorm  = Math.hypot(rel.x, rel.y),
                    dist     = 2 * Math.atanh(Math.min(0.999999, relNorm)),
                    stepR    = Math.tanh(0.5 * dist * frac),
                    stepRel  = relNorm > 1e-9 ? {x: (rel.x / relNorm) * stepR, y: (rel.y / relNorm) * stepR} : {x: 0, y: 0},
                    beadD    = HyperbolicAtlas.mobiusInverse(stepRel, zStart),
                    beadPt   = toScreen(isKlein ? HyperbolicAtlas.poincareToKlein(beadD) : beadD);

                ctx.setLineDash([]);
                ctx.beginPath();
                ctx.arc(beadPt.x, beadPt.y, 4.2, 0, Math.PI * 2);
                ctx.fillStyle = color;
                ctx.fill();
                ctx.restore()
            };

            drawPath(me.route.p2, palette.p2Color, 2.8, [7, 5]);
            drawPath(me.route.p1, palette.p1Color, 3.2, null);

            // Highlight source (S) and target (T) endpoints
            for (let [tileId, label, color, labelInk] of [
                [me.sourceTile, 'S', palette.sourceColor, palette.sourceLabelInk],
                [me.targetTile, 'T', palette.targetColor, palette.targetLabelInk]
            ]) {
                let item = projected[tileId];
                if (!item) {
                    continue
                }

                let pt = toScreen(isKlein ? item.kleinCenter : item.poincareCenter);

                ctx.save();
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 9.5, 0, Math.PI * 2);
                ctx.fillStyle   = color;
                ctx.fill();
                ctx.strokeStyle = palette.diskFill;
                ctx.lineWidth   = 2;
                ctx.stroke();

                ctx.fillStyle    = labelInk || (isDark ? '#07100c' : '#ffffff');
                ctx.font         = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
                ctx.textAlign    = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(label, pt.x, pt.y + 0.5);
                ctx.restore()
            }
        }

        ctx.restore();

        // Ideal boundary circle ∂D / ∂K
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = palette.diskRim;
        ctx.lineWidth   = 2;
        ctx.shadowColor = palette.rimGlow;
        ctx.shadowBlur  = 14;
        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Draws the bottom legend bar, wrapping cleanly onto two compact lines on narrow viewports.
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Number}                            data.height  Canvas CSS height.
     * @param {Object}                            data.palette Active theme colors.
     * @param {Number}                            data.width   Canvas CSS width.
     * @protected
     */
    drawLegend({ctx, height, palette, width}) {
        ctx.save();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle    = palette.subtitleInk;

        if (width < 640) {
            ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillText('P₁ · P₂ min-total disjoint pair (d₁ ≤ d₂)', width * 0.5, height - 24);
            ctx.fillText('drag either disk · scroll to rotate', width * 0.5, height - 10)
        } else {
            ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillText(
                'P₁ · P₂ min-total disjoint pair (d₁ ≤ d₂)  ·  drag either disk · scroll to rotate',
                width * 0.5,
                height - 12
            )
        }

        ctx.restore()
    }

    /**
     * @summary Returns current mathematical telemetry for the App Worker status readout.
     * @returns {Object}
     */
    getTelemetry() {
        let me          = this,
            preset      = HyperbolicAtlas.getPreset(me.presetId),
            hoverTile   = me.hoverTile >= 0 && me.atlas ? me.atlas.tiles[me.hoverTile] : null,
            rawHoverRic = hoverTile && me.curvature ? me.curvature.nodeCurvature[me.hoverTile] : null,
            hoverRic    = Number.isFinite(rawHoverRic) ? rawHoverRic : null,
            hoverDist   = hoverTile ? HyperbolicAtlas.hyperbolicDistance({x: 0, y: 0}, HyperbolicAtlas.mobiusApply(hoverTile.center, me.view)) : null;

        return {
            blockedCount: me.blockedTiles.size,
            d1          : me.route?.d1 ?? null,
            d2          : me.route?.d2 ?? null,
            edgeCount   : me.atlas?.edges.length ?? 0,
            hoverDist,
            hoverRic,
            hoverTile   : me.hoverTile,
            meanRic     : me.curvature?.mean ?? 0,
            minRic      : me.curvature?.min ?? 0,
            presetLabel : preset.label,
            stretch     : me.route?.stretch ?? null,
            tileCount   : me.atlas?.tiles.length ?? 0
        }
    }

    /**
     * @summary Maps a CSS-pixel pointer position `(x, y)` into `{disk, z}` where `z` is always in Poincaré-disk
     * coordinates `D`, or `null` if the pointer lies outside both disks.
     * @param {Number} x Canvas-relative CSS X.
     * @param {Number} y Canvas-relative CSS Y.
     * @returns {Object|null}
     * @protected
     */
    hitTestDisk(x, y) {
        let {plates} = this;

        if (!plates) {
            return null
        }

        for (let disk of ['poincare', 'klein']) {
            let plate = plates[disk],
                nx    = (x - plate.cx) / plate.r,
                ny    = (plate.cy - y) / plate.r,
                rSq   = nx * nx + ny * ny;

            if (rSq < 0.985) {
                let z = disk === 'klein' ? HyperbolicAtlas.kleinToPoincare({x: nx, y: ny}) : {x: nx, y: ny};
                return {disk, z}
            }
        }

        return null
    }

    /**
     * @summary Finds the tile containing point `z` (screen-space Poincaré `D`) via exact convex polygon inclusion
     * in the Beltrami–Klein model `K`, returning `-1` for uncovered space near the ideal rim.
     * @param {{x: Number, y: Number}} z Screen-space Poincaré coordinate.
     * @returns {Number} Tile id, or `-1`.
     * @protected
     */
    hitTestTile(z) {
        let me = this;

        if (!me.atlas) {
            return -1
        }

        let worldZ = HyperbolicAtlas.mobiusApplyInverse(z, me.view),
            worldK = HyperbolicAtlas.poincareToKlein(worldZ);

        for (let tile of me.atlas.tiles) {
            if (HyperbolicAtlas.pointInKleinPolygon(worldK, tile.kleinVertices)) {
                return tile.id
            }
        }

        return -1
    }

    /**
     * @summary Loads a `{p, q}` Coxeter preset and recomputes curvature and second-road geodesics.
     * @param {String} presetId Preset identifier (`'7-3'`, `'5-4'`, `'6-4'`, `'4-5'`, `'5-5'`).
     * @protected
     */
    loadTiling(presetId) {
        let me     = this,
            preset = HyperbolicAtlas.getPreset(presetId),
            atlas  = HyperbolicAtlas.buildTiling({
                maxLayers: preset.layers,
                maxTiles : preset.maxTiles,
                p        : preset.p,
                q        : preset.q
            });

        me.set({
            atlas,
            blockedTiles     : new Set(),
            hoverTile        : -1,
            nextRouteIsTarget: false,
            presetId         : preset.id,
            sourceTile       : atlas.defaultSource,
            targetTile       : atlas.defaultTarget,
            targetView       : null,
            view             : {a: {x: 0, y: 0}, theta: 0}
        });

        me.recomputeGraph()
    }

    /**
     * @summary Handles tile clicks according to `interactionMode`: selects `(S, T)` route endpoints in `'explore'`
     * mode (when pointer did not drag), or toggles topological obstacle cuts in `'cut'` mode.
     * @param {Object} data Forwarded mouse event payload.
     */
    onMouseClick(data) {
        let me    = this,
            moved = Boolean(me.dragState?.moved);

        me.dragState = null;

        if (moved) {
            return
        }

        let hit = me.hitTestDisk(data.x, data.y);

        if (!hit) {
            return
        }

        let tileId = me.hitTestTile(hit.z);

        if (tileId < 0) {
            return
        }

        if (me.interactionMode === 'cut' || data.shiftKey) {
            if (tileId !== me.sourceTile && tileId !== me.targetTile) {
                if (me.blockedTiles.has(tileId)) {
                    me.blockedTiles.delete(tileId)
                } else {
                    me.blockedTiles.add(tileId)
                }

                me.recomputeGraph()
            }

            return
        }

        if (me.blockedTiles.has(tileId)) {
            return
        }

        if (me.nextRouteIsTarget) {
            if (tileId !== me.sourceTile) {
                me.targetTile        = tileId;
                me.nextRouteIsTarget = false
            }
        } else {
            if (tileId !== me.targetTile) {
                me.sourceTile        = tileId;
                me.nextRouteIsTarget = true
            }
        }

        me.recomputeGraph()
    }

    /**
     * @summary Begins a Möbius translation drag anchored at the clicked point inside either disk, or clears any
     * stale drag state when pressing outside both disks.
     * @param {Object} data Forwarded pointer payload.
     */
    onMouseDown(data) {
        let me = this;

        if (!(me.mouse.pressedButtons & 1)) {
            me.dragState = null;
            return
        }

        let hit = me.hitTestDisk(data.x, data.y);

        if (!hit) {
            me.dragState = null;
            return
        }

        me.targetView = null;
        me.dragState  = {
            active   : true,
            disk     : hit.disk,
            moved    : false,
            startView: {a: {x: me.view.a.x, y: me.view.a.y}, theta: me.view.theta},
            startX   : data.x,
            startY   : data.y,
            startZ   : hit.z
        }
    }

    /**
     * @summary Releases an active Möbius drag gesture while retaining `moved` for the paired click event.
     * @param {Object} data Forwarded pointer payload.
     */
    onMouseUp(data) {
        if (this.dragState) {
            this.dragState.active = false
        }
    }

    /**
     * @summary Rotates the hyperbolic plane smoothly on wheel input.
     * @param {Object} data Forwarded wheel payload.
     */
    onWheel(data) {
        let me     = this,
            deltaY = data.wheel?.deltaY ?? 0;

        me.targetView = null;
        me.view       = HyperbolicAtlas.mobiusCompose({a: {x: 0, y: 0}, theta: deltaY * 0.0018}, me.view)
    }

    /**
     * @summary Smoothly eases the hyperbolic isometry back to the identity `(a = 0, theta = 0)`.
     */
    recenter() {
        this.targetView = {a: {x: 0, y: 0}, theta: 0}
    }

    /**
     * @summary Recomputes Balanced Forman curvature (bulk interior edges) and vertex-disjoint geodesic pair
     * after any tiling, endpoint, or obstacle change.
     * @protected
     */
    recomputeGraph() {
        let me = this;

        if (!me.atlas) {
            return
        }

        me.curvature = HyperbolicAtlas.computeBalancedForman({
            blocked      : me.blockedTiles,
            edges        : me.atlas.edges,
            interiorNodes: me.atlas.interiorTiles,
            nodeCount    : me.atlas.tiles.length
        });

        me.route = HyperbolicAtlas.findSecondRoad({
            adj      : me.atlas.adj,
            blocked  : me.blockedTiles,
            nodeCount: me.atlas.tiles.length,
            source   : me.sourceTile,
            target   : me.targetTile
        })
    }

    /**
     * @summary Main 60 fps `OffscreenCanvas` render loop in the Canvas SharedWorker.
     */
    render() {
        let me = this;

        if (!me.canRender) {
            me.animationId = null;
            return
        }

        let ctx     = me.context,
            width   = me.canvasSize?.width || ctx.canvas.width,
            height  = me.canvasSize?.height || ctx.canvas.height,
            dpr     = me.canvasSize?.devicePixelRatio || 1,
            palette = me.getColors();

        me.time += 0.016;

        // Smooth animated recenter easing
        if (me.targetView) {
            let ax = me.view.a.x * 0.84,
                ay = me.view.a.y * 0.84,
                th = me.view.theta * 0.84;

            if (Math.hypot(ax, ay) < 1e-4 && Math.abs(th) < 1e-4) {
                me.view       = {a: {x: 0, y: 0}, theta: 0};
                me.targetView = null
            } else {
                me.view = {a: {x: ax, y: ay}, theta: th}
            }
        }

        me.plates = me.computePlates(width, height);

        // Update active drag or hover state from latest forwarded pointer report
        if ((me.mouse.pressedButtons & 1) && me.dragState?.active) {
            me.applyDrag()
        } else if (!(me.mouse.pressedButtons & 1)) {
            let hit = me.hitTestDisk(me.mouse.x, me.mouse.y);
            me.hoverTile = hit ? me.hitTestTile(hit.z) : -1
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = palette.background;
        ctx.fillRect(0, 0, width, height);

        // Project every tile once per frame into both D and K
        let projected = me.atlas.tiles.map(tile => {
            let poincareCenter = HyperbolicAtlas.mobiusApply(tile.center, me.view),
                poincareVerts  = tile.vertices.map(v => HyperbolicAtlas.mobiusApply(v, me.view));

            return {
                id         : tile.id,
                kleinCenter: HyperbolicAtlas.poincareToKlein(poincareCenter),
                kleinVerts : poincareVerts.map(v => HyperbolicAtlas.poincareToKlein(v)),
                layer      : tile.layer,
                poincareCenter,
                poincareVerts
            }
        });

        me.drawDisk({ctx, model: 'poincare', palette, plate: me.plates.poincare, projected});
        me.drawDisk({ctx, model: 'klein',    palette, plate: me.plates.klein,    projected});

        // Draw cross-disk conformal <-> projective correspondence bridge on hovered tile
        if (me.hoverTile >= 0 && projected[me.hoverTile]) {
            let item = projected[me.hoverTile],
                pD   = {
                    x: me.plates.poincare.cx + item.poincareCenter.x * me.plates.poincare.r,
                    y: me.plates.poincare.cy - item.poincareCenter.y * me.plates.poincare.r
                },
                pK   = {
                    x: me.plates.klein.cx + item.kleinCenter.x * me.plates.klein.r,
                    y: me.plates.klein.cy - item.kleinCenter.y * me.plates.klein.r
                },
                midX = (pD.x + pK.x) * 0.5,
                midY = Math.min(pD.y, pK.y) - 26;

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(pD.x, pD.y);
            ctx.quadraticCurveTo(midX, midY, pK.x, pK.y);
            ctx.strokeStyle = palette.bridgeGlow;
            ctx.lineWidth   = 1.6;
            ctx.setLineDash([4, 4]);
            ctx.stroke();

            for (let pt of [pD, pK]) {
                ctx.setLineDash([]);
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
                ctx.fillStyle = palette.hoverStroke;
                ctx.fill()
            }

            ctx.restore()
        }

        me.drawLegend({ctx, height, palette, width});

        ctx.restore();

        me.animationId = requestAnimationFrame(me.renderLoop)
    }

    /**
     * @summary Clears all cut obstacle tiles and restores the full regular tessellation.
     */
    resetObstacles() {
        let me = this;

        if (me.blockedTiles.size > 0) {
            me.blockedTiles.clear();
            me.recomputeGraph()
        }
    }

    /**
     * @summary Sets pointer interaction mode (`'explore'` or `'cut'`).
     * @param {Object} data `{mode: String}`.
     */
    setInteractionMode(data) {
        let mode = Neo.isObject(data) ? data.mode : data;

        if (mode === 'explore' || mode === 'cut') {
            this.interactionMode = mode
        }
    }

    /**
     * @summary Updates overlay visibility flags (`curvature`, `dualGraph`, `geodesics`).
     * @param {Object} data Overlay flag overrides.
     */
    setOverlays(data) {
        if (!Neo.isObject(data)) {
            return
        }

        let {overlays} = this;

        for (let key of ['curvature', 'dualGraph', 'geodesics']) {
            if (typeof data[key] === 'boolean') {
                overlays[key] = data[key]
            }
        }
    }

    /**
     * @summary Switches the active `{p, q}` Coxeter tessellation preset.
     * @param {Object|String} data `{tiling: String}` or preset id string.
     */
    setTiling(data) {
        let id = Neo.isObject(data) ? data.tiling : data;
        if (id) {
            this.loadTiling(id)
        }
    }

    /**
     * @summary Traces an exact Poincaré-disk geodesic segment from `z1` to `z2` onto `ctx` (assumes current point
     * is already at `z1` in screen coordinates).
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Number}                            data.cx Disk center X in CSS pixels.
     * @param {Number}                            data.cy Disk center Y in CSS pixels.
     * @param {Number}                            data.r  Disk radius in CSS pixels.
     * @param {{x: Number, y: Number}}            data.z1 First point in `D`.
     * @param {{x: Number, y: Number}}            data.z2 Second point in `D`.
     * @protected
     */
    tracePoincareSegment({ctx, cx, cy, r, z1, z2}) {
        let arc = HyperbolicAtlas.geodesicArc(z1, z2),
            sx2 = cx + z2.x * r,
            sy2 = cy - z2.y * r;

        if (arc.type === 'line' || arc.r > 250) {
            ctx.lineTo(sx2, sy2);
            return
        }

        let sx1   = cx + z1.x * r,
            sy1   = cy - z1.y * r,
            scx   = cx + arc.cx * r,
            scy   = cy - arc.cy * r,
            sr    = arc.r * r,
            a1    = Math.atan2(sy1 - scy, sx1 - scx),
            a2    = Math.atan2(sy2 - scy, sx2 - scx),
            delta = a2 - a1;

        while (delta > Math.PI) {
            delta -= 2 * Math.PI
        }

        while (delta <= -Math.PI) {
            delta += 2 * Math.PI
        }

        ctx.arc(scx, scy, sr, a1, a2, delta < 0)
    }

    /**
     * @summary Processes forwarded pointer reports immediately so leave resets drag/hover state, drags stay
     * responsive between frames, and hover telemetry stays in sync with pointer position.
     * @param {Object} data Pointer report payload.
     */
    updateMouseState(data) {
        let me = this;

        super.updateMouseState(data);

        if (data.leave) {
            me.dragState = null;
            me.hoverTile = -1;
            return
        }

        if ((me.mouse.pressedButtons & 1) && me.dragState?.active) {
            me.applyDrag()
        } else if (!(me.mouse.pressedButtons & 1)) {
            if (me.dragState && !data.up && !data.click) {
                me.dragState = null
            }

            let hit = me.hitTestDisk(me.mouse.x, me.mouse.y);
            me.hoverTile = hit ? me.hitTestTile(hit.z) : -1
        }
    }

    /**
     * @summary Sizes the backing OffscreenCanvas at full `devicePixelRatio` resolution for crisp vector geometry.
     * @param {Object} size `{width, height, devicePixelRatio}`.
     */
    updateSize(size) {
        let me  = this,
            dpr = Math.max(1, Math.min(3, size.devicePixelRatio || 1));

        me.canvasSize = {...size, devicePixelRatio: dpr};
        me.plates     = me.computePlates(size.width, size.height);

        if (me.context) {
            me.context.canvas.width  = Math.max(1, Math.round(size.width * dpr));
            me.context.canvas.height = Math.max(1, Math.round(size.height * dpr))
        }
    }
}

export default Neo.setupClass(Renderer);
