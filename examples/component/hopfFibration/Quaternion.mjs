import Base from '../../../src/core/Base.mjs';

/**
 * @summary Pure unit-quaternion, SO(4) isoclinic rotation, and 3D orbit-camera math engine for the
 * Hopf Fibration (`S³ → S²`) showcase.
 *
 * Identifies `H = R⁴` via `q = w + x·i + y·j + z·k = (x₁, x₂, x₃, x₄)` so that `S³ = {q ∈ H : ‖q‖ = 1}`
 * carries the double cover `(q_L, q_R) ↦ (p ↦ q_L · p · q_R)` of `SO(4)`, an explicit `SO(3)` base-sphere
 * matrix `M(q_R)` satisfying `π(p · q_R) = M(q_R) π(p)`, and singularity-free Z-up perspective camera transforms.
 *
 * @class Neo.examples.component.hopfFibration.Quaternion
 * @extends Neo.core.Base
 */
class Quaternion extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.Quaternion'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.Quaternion'
    }

    /**
     * @summary Applies an `SO(4)` isoclinic rotation `p ↦ qL · p · qR` to a unit quaternion `p ∈ S³`.
     * @param {Object} data         Isoclinic rotation payload.
     * @param {Object} data.p       Input quaternion `{w, x, y, z}`.
     * @param {Object} [data.qL]    Left-isoclinic unit quaternion (defaults to identity).
     * @param {Object} [data.qR]    Right-isoclinic unit quaternion (defaults to identity).
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static applyIsoclinic({p, qL, qR}) {
        let out = qL ? this.mul(qL, p) : p;

        return qR ? this.mul(out, qR) : out
    }

    /**
     * @summary Multiplies a 3x3 row-major matrix `m` by a 3D vector `v`.
     * @param {Object}        data   Matrix-vector product payload.
     * @param {Array<Number>} data.m 9-element row-major matrix `[m00..m22]`.
     * @param {Object}        data.v 3D vector `{x, y, z}`.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static applyMatrix3({m, v}) {
        return {
            x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
            y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
            z: m[6] * v.x + m[7] * v.y + m[8] * v.z
        }
    }

    /**
     * @summary Computes the exact `SO(3)` base-sphere rotation matrix `M(qR)` satisfying `π(p · qR) = M(qR) π(p)`.
     * Uses the conjugation identity `ι(π(p)) = p̄ · i · p` with `ι(bx, by, bz) = bz·i + by·j + bx·k`, so
     * `ι(M(qR) b) = q̄R · ι(b) · qR`.
     * @param {{w: Number, x: Number, y: Number, z: Number}} qR Right-isoclinic unit quaternion.
     * @returns {Array<Number>} 9-element row-major `SO(3)` matrix.
     */
    static baseMatrixFromRight(qR) {
        let me = this,
            q  = me.normalize(qR),
            c1 = me.rotateBasePoint({b: {x: 1, y: 0, z: 0}, qR: q}),
            c2 = me.rotateBasePoint({b: {x: 0, y: 1, z: 0}, qR: q}),
            c3 = me.rotateBasePoint({b: {x: 0, y: 0, z: 1}, qR: q});

        return [
            c1.x, c2.x, c3.x,
            c1.y, c2.y, c3.y,
            c1.z, c2.z, c3.z
        ]
    }

    /**
     * @summary Builds an orthonormal Z-up 3D orbit camera frame looking at the origin `(0, 0, 0)`.
     * @param {Object} data       Camera orbit parameters.
     * @param {Number} data.dist  Distance from origin to camera eye.
     * @param {Number} data.pitch Elevation angle in radians (`-π/2 < pitch < π/2`).
     * @param {Number} data.yaw   Azimuth angle in radians.
     * @returns {{dist: Number, eye: Object, forward: Object, right: Object, up: Object}}
     */
    static cameraBasis({dist, pitch, yaw}) {
        let cp      = Math.cos(pitch),
            sp      = Math.sin(pitch),
            cy      = Math.cos(yaw),
            sy      = Math.sin(yaw),
            eye     = {x: dist * cp * cy, y: dist * cp * sy, z: dist * sp},
            forward = {x: -cp * cy, y: -cp * sy, z: -sp},
            right   = {x: -sy, y: cy, z: 0},
            up      = this.vec3Cross(right, forward);

        return {dist, eye, forward, right, up}
    }

    /**
     * @summary Returns the quaternion conjugate `q̄ = w - x·i - y·j - z·k`.
     * @param {{w: Number, x: Number, y: Number, z: Number}} q Input quaternion.
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static conj(q) {
        return {w: q.w, x: -q.x, y: -q.y, z: -q.z}
    }

    /**
     * @summary Constructs a unit quaternion representing a 3D rotation around `axis` by `angle` radians.
     * @param {Object} data       Axis-angle specification.
     * @param {Number} data.angle Rotation angle in radians.
     * @param {Object} data.axis  3D rotation axis `{x, y, z}`.
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static fromAxisAngle({angle, axis}) {
        let u    = this.vec3Normalize(axis),
            half = angle * 0.5,
            s    = Math.sin(half);

        return {w: Math.cos(half), x: u.x * s, y: u.y * s, z: u.z * s}
    }

    /**
     * @summary Returns the multiplicative identity quaternion `1 + 0i + 0j + 0k`.
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static identity() {
        return {w: 1, x: 0, y: 0, z: 0}
    }

    /**
     * @summary Returns the 4D left-isoclinic flow quaternion `qL(ψ) = cos(ψ) + k·sin(ψ)`.
     * At `ψ = π/4`, the Clifford torus passes through the stereographic pole `(0,0,0,1)` as a Dupin cyclide;
     * at `ψ = π/2`, it completes a full inside-out eversion back onto itself.
     * @param {Number} psi Flow angle `ψ` in radians.
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static isoclinicLeft(psi) {
        return {w: Math.cos(psi), x: 0, y: 0, z: Math.sin(psi)}
    }

    /**
     * @summary Computes the Hamilton product `a · b` of two quaternions.
     * @param {{w: Number, x: Number, y: Number, z: Number}} a Left quaternion.
     * @param {{w: Number, x: Number, y: Number, z: Number}} b Right quaternion.
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static mul(a, b) {
        return {
            w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
            x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
            y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
            z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w
        }
    }

    /**
     * @summary Computes left-multiplication by `i`: `i · q = (-q.x, q.w, -q.z, q.y)`, matching complex-pair
     * multiplication `i(z₁, z₂)` on every Hopf fiber.
     * @param {{w: Number, x: Number, y: Number, z: Number}} q Input quaternion.
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static mulLeftI(q) {
        return {w: -q.x, x: q.w, y: -q.z, z: q.y}
    }

    /**
     * @summary Returns the Euclidean norm `‖q‖ = hypot(w, x, y, z)`.
     * @param {{w: Number, x: Number, y: Number, z: Number}} q Input quaternion.
     * @returns {Number}
     */
    static norm(q) {
        return Math.hypot(q.w, q.x, q.y, q.z)
    }

    /**
     * @summary Normalizes a quaternion onto `S³`, falling back to identity when degenerate.
     * @param {{w: Number, x: Number, y: Number, z: Number}} q Input quaternion.
     * @returns {{w: Number, x: Number, y: Number, z: Number}}
     */
    static normalize(q) {
        let n = this.norm(q);

        if (n < 1e-15) {
            return this.identity()
        }

        let inv = 1 / n;

        return {w: q.w * inv, x: q.x * inv, y: q.y * inv, z: q.z * inv}
    }

    /**
     * @summary Projects a 3D world point through a perspective orbit camera into 2D plate coordinates.
     * @param {Object} data       Perspective projection payload.
     * @param {Object} data.basis Orthonormal camera frame from {@link #cameraBasis}.
     * @param {Number} data.cx    Viewport center x in CSS pixels.
     * @param {Number} data.cy    Viewport center y in CSS pixels.
     * @param {Number} data.focal Perspective focal length in CSS pixels.
     * @param {Object} data.point 3D point `{x, y, z}`.
     * @returns {{camX: Number, camY: Number, depth: Number, scale: Number, sx: Number, sy: Number}|null}
     */
    static projectPerspective({basis, cx, cy, focal, point}) {
        let me    = this,
            rel   = me.vec3Sub(point, basis.eye),
            depth = me.vec3Dot(rel, basis.forward);

        if (depth <= 0.15) {
            return null
        }

        let camX  = me.vec3Dot(rel, basis.right),
            camY  = me.vec3Dot(rel, basis.up),
            scale = focal / depth;

        return {
            camX,
            camY,
            depth,
            scale,
            sx: cx + camX * scale,
            sy: cy - camY * scale
        }
    }

    /**
     * @summary Rotates a base-sphere vector `b ∈ R³` by the `SO(3)` action `M(qR)` induced by `p ↦ p · qR`.
     * @param {Object} data    Base-sphere rotation payload.
     * @param {Object} data.b  3D vector `{x, y, z}`.
     * @param {Object} data.qR Right-isoclinic unit quaternion.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static rotateBasePoint({b, qR}) {
        let me    = this,
            q     = me.normalize(qR),
            iotaB = {w: 0, x: b.z, y: b.y, z: b.x},
            rot   = me.mul(me.mul(me.conj(q), iotaB), q);

        return {x: rot.z, y: rot.y, z: rot.x}
    }

    /**
     * @summary Computes the 3D cross product `a × b`.
     * @param {{x: Number, y: Number, z: Number}} a Left vector.
     * @param {{x: Number, y: Number, z: Number}} b Right vector.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static vec3Cross(a, b) {
        return {
            x: a.y * b.z - a.z * b.y,
            y: a.z * b.x - a.x * b.z,
            z: a.x * b.y - a.y * b.x
        }
    }

    /**
     * @summary Computes the 3D Euclidean dot product `a · b`.
     * @param {{x: Number, y: Number, z: Number}} a Left vector.
     * @param {{x: Number, y: Number, z: Number}} b Right vector.
     * @returns {Number}
     */
    static vec3Dot(a, b) {
        return a.x * b.x + a.y * b.y + a.z * b.z
    }

    /**
     * @summary Computes the Euclidean norm `‖v‖` of a 3D vector.
     * @param {{x: Number, y: Number, z: Number}} v Input vector.
     * @returns {Number}
     */
    static vec3Norm(v) {
        return Math.hypot(v.x, v.y, v.z)
    }

    /**
     * @summary Normalizes a 3D vector to unit length, defaulting to `(0, 0, 1)` when near-zero.
     * @param {{x: Number, y: Number, z: Number}} v Input vector.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static vec3Normalize(v) {
        let n = this.vec3Norm(v);

        if (n < 1e-15) {
            return {x: 0, y: 0, z: 1}
        }

        let inv = 1 / n;

        return {x: v.x * inv, y: v.y * inv, z: v.z * inv}
    }

    /**
     * @summary Subtracts two 3D vectors `a - b`.
     * @param {{x: Number, y: Number, z: Number}} a Left vector.
     * @param {{x: Number, y: Number, z: Number}} b Right vector.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static vec3Sub(a, b) {
        return {x: a.x - b.x, y: a.y - b.y, z: a.z - b.z}
    }
}

export default Neo.setupClass(Quaternion);
