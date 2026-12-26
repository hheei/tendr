// @ts-nocheck
// Made by scripts/vendor-3dmol.sh from 3Dmol.js 3.0.0; do not edit. Copyright (c) 2014, University of
// Pittsburgh and contributors. BSD-3-Clause, see NOTICE.
var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// node_modules/3dmol/src/parsers/utils/assignBackboneHBonds.ts
function assignBackboneHBonds(atomsarray, hbondCutoff) {
  const maxlength = hbondCutoff || 3.2;
  const maxlengthSq = maxlength * maxlength;
  const atoms = [];
  for (let i = 0, n = atomsarray.length; i < n; i++) {
    atomsarray[i].index = i;
    const atom = atomsarray[i];
    if (!atom.hetflag && (atom.atom === "N" || atom.atom === "O")) {
      atoms.push(atom);
      atom.hbondOther = null;
      atom.hbondDistanceSq = Number.POSITIVE_INFINITY;
    }
  }
  atoms.sort(function(a, b) {
    return a.z - b.z;
  });
  for (let i = 0, n = atoms.length; i < n; i++) {
    const ai = atoms[i];
    for (let j = i + 1; j < n; j++) {
      const aj = atoms[j];
      const zdiff = aj.z - ai.z;
      if (zdiff > maxlength)
        break;
      if (aj.atom == ai.atom) continue;
      const ydiff = Math.abs(aj.y - ai.y);
      if (ydiff > maxlength) continue;
      const xdiff = Math.abs(aj.x - ai.x);
      if (xdiff > maxlength) continue;
      const dist = xdiff * xdiff + ydiff * ydiff + zdiff * zdiff;
      if (dist > maxlengthSq) continue;
      if (aj.chain == ai.chain && Math.abs(aj.resi - ai.resi) < 4) continue;
      if (dist < ai.hbondDistanceSq) {
        ai.hbondOther = aj;
        ai.hbondDistanceSq = dist;
      }
      if (dist < aj.hbondDistanceSq) {
        aj.hbondOther = ai;
        aj.hbondDistanceSq = dist;
      }
    }
  }
}

// node_modules/3dmol/src/parsers/utils/computeSecondaryStructure.ts
function computeSecondaryStructure(atomsarray, hbondCutoff) {
  assignBackboneHBonds(atomsarray, hbondCutoff);
  const chres = {};
  let i, il, c, r;
  let atom, val;
  for (i = 0, il = atomsarray.length; i < il; i++) {
    atom = atomsarray[i];
    if (chres[atom.chain] === void 0) chres[atom.chain] = [];
    if (isFinite(atom.hbondDistanceSq)) {
      const other = atom.hbondOther;
      if (chres[other.chain] === void 0) chres[other.chain] = [];
      if (Math.abs(other.resi - atom.resi) === 4) {
        chres[atom.chain][atom.resi] = "h";
      }
    }
  }
  for (c in chres) {
    for (r = 1; r < chres[c].length - 1; r++) {
      const valbefore = chres[c][r - 1];
      const valafter = chres[c][r + 1];
      val = chres[c][r];
      if (valbefore == "h" && valbefore == valafter && val != valbefore) {
        chres[c][r] = valbefore;
      }
    }
  }
  for (i = 0, il = atomsarray.length; i < il; i++) {
    atom = atomsarray[i];
    if (isFinite(atom.hbondDistanceSq) && chres[atom.chain][atom.resi] != "h" && atom.ss !== "h") {
      chres[atom.chain][atom.resi] = "maybesheet";
    }
  }
  for (let i2 = 0, il2 = atomsarray.length; i2 < il2; i2++) {
    atom = atomsarray[i2];
    if (isFinite(atom.hbondDistanceSq) && chres[atom.chain][atom.resi] == "maybesheet") {
      let other = atom.hbondOther;
      let otherval = chres[other.chain][other.resi];
      if (otherval == "maybesheet" || otherval == "s") {
        chres[atom.chain][atom.resi] = "s";
        chres[other.chain][other.resi] = "s";
      }
    }
  }
  for (let c2 in chres) {
    for (let r2 = 1; r2 < chres[c2].length - 1; r2++) {
      const valbefore = chres[c2][r2 - 1];
      const valafter = chres[c2][r2 + 1];
      val = chres[c2][r2];
      if (valbefore == "s" && valbefore == valafter && val != valbefore) {
        chres[c2][r2] = valbefore;
      }
    }
    for (let r2 = 0; r2 < chres[c2].length; r2++) {
      const val2 = chres[c2][r2];
      if (val2 == "h" || val2 == "s") {
        if (chres[c2][r2 - 1] != val2 && chres[c2][r2 + 1] != val2)
          delete chres[c2][r2];
      }
    }
  }
  for (i = 0, il = atomsarray.length; i < il; i++) {
    atom = atomsarray[i];
    val = chres[atom.chain][atom.resi];
    delete atom.hbondOther;
    delete atom.hbondDistanceSq;
    if (val === void 0 || val === "maybesheet") continue;
    atom.ss = val;
    if (chres[atom.chain][atom.resi - 1] != val) atom.ssbegin = true;
    if (chres[atom.chain][atom.resi + 1] != val) atom.ssend = true;
  }
}

// node_modules/3dmol/src/WebGL/math/utils/clamp.ts
function clamp(x2, min, max) {
  return Math.min(Math.max(x2, min), max);
}

// node_modules/3dmol/src/WebGL/math/utils/degToRad.ts
var degreeToRadiansFactor = Math.PI / 180;
function degToRad(deg) {
  return deg * degreeToRadiansFactor;
}

// node_modules/3dmol/src/WebGL/math/math.ts
var mRotation;
var mScale;
var x;
var y;
var z;
var Matrix4 = class _Matrix4 {
  constructor(n11 = 1, n12 = 0, n13 = 0, n14 = 0, n21 = 0, n22 = 1, n23 = 0, n24 = 0, n31 = 0, n32 = 0, n33 = 1, n34 = 0, n41 = 0, n42 = 0, n43 = 0, n44 = 1) {
    __publicField(this, "elements");
    if (typeof n11 !== "undefined" && typeof n11 !== "number") {
      this.elements = new Float32Array(n11);
    } else {
      this.elements = new Float32Array(16);
      this.elements[0] = n11;
      this.elements[4] = n12;
      this.elements[8] = n13;
      this.elements[12] = n14;
      this.elements[1] = n21;
      this.elements[5] = n22;
      this.elements[9] = n23;
      this.elements[13] = n24;
      this.elements[2] = n31;
      this.elements[6] = n32;
      this.elements[10] = n33;
      this.elements[14] = n34;
      this.elements[3] = n41;
      this.elements[7] = n42;
      this.elements[11] = n43;
      this.elements[15] = n44;
    }
  }
  // eslint-disable-next-line no-unused-vars, class-methods-use-this
  makeScale(x2, y2, z2) {
    throw new Error("Method not implemented.");
  }
  set(n11, n12, n13, n14, n21, n22, n23, n24, n31, n32, n33, n34, n41, n42, n43, n44) {
    const te = this.elements;
    te[0] = n11;
    te[4] = n12;
    te[8] = n13;
    te[12] = n14;
    te[1] = n21;
    te[5] = n22;
    te[9] = n23;
    te[13] = n24;
    te[2] = n31;
    te[6] = n32;
    te[10] = n33;
    te[14] = n34;
    te[3] = n41;
    te[7] = n42;
    te[11] = n43;
    te[15] = n44;
    return this;
  }
  identity() {
    this.set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    return this;
  }
  copy(m) {
    const me = m.elements;
    this.set(
      me[0],
      me[4],
      me[8],
      me[12],
      me[1],
      me[5],
      me[9],
      me[13],
      me[2],
      me[6],
      me[10],
      me[14],
      me[3],
      me[7],
      me[11],
      me[15]
    );
    return this;
  }
  matrix3FromTopLeft() {
    const te = this.elements;
    return new Matrix3(
      te[0],
      te[4],
      te[8],
      te[1],
      te[5],
      te[9],
      te[2],
      te[6],
      te[10]
    );
  }
  setRotationFromEuler(v, order) {
    const te = this.elements;
    const { x: x2, y: y2, z: z2 } = v;
    const a = Math.cos(x2);
    const b = Math.sin(x2);
    const c = Math.cos(y2);
    const d = Math.sin(y2);
    const e = Math.cos(z2);
    const f = Math.sin(z2);
    if (order === void 0 || order === "XYZ") {
      const ae = a * e;
      const af = a * f;
      const be = b * e;
      const bf = b * f;
      te[0] = c * e;
      te[4] = -c * f;
      te[8] = d;
      te[1] = af + be * d;
      te[5] = ae - bf * d;
      te[9] = -b * c;
      te[2] = bf - ae * d;
      te[6] = be + af * d;
      te[10] = a * c;
    } else
      console.error(`Error with matrix4 setRotationFromEuler. Order: ${order}`);
    return this;
  }
  setRotationFromQuaternion(q) {
    const te = this.elements;
    const { x: x2, y: y2, z: z2, w } = q;
    const x22 = x2 + x2;
    const y22 = y2 + y2;
    const z22 = z2 + z2;
    const xx = x2 * x22;
    const xy = x2 * y22;
    const xz = x2 * z22;
    const yy = y2 * y22;
    const yz = y2 * z22;
    const zz = z2 * z22;
    const wx = w * x22;
    const wy = w * y22;
    const wz = w * z22;
    te[0] = 1 - (yy + zz);
    te[4] = xy - wz;
    te[8] = xz + wy;
    te[1] = xy + wz;
    te[5] = 1 - (xx + zz);
    te[9] = yz - wx;
    te[2] = xz - wy;
    te[6] = yz + wx;
    te[10] = 1 - (xx + yy);
    return this;
  }
  multiplyMatrices(a, b) {
    const ae = a.elements;
    const be = b.elements;
    const te = this.elements;
    const a11 = ae[0];
    const a12 = ae[4];
    const a13 = ae[8];
    const a14 = ae[12];
    const a21 = ae[1];
    const a22 = ae[5];
    const a23 = ae[9];
    const a24 = ae[13];
    const a31 = ae[2];
    const a32 = ae[6];
    const a33 = ae[10];
    const a34 = ae[14];
    const a41 = ae[3];
    const a42 = ae[7];
    const a43 = ae[11];
    const a44 = ae[15];
    const b11 = be[0];
    const b12 = be[4];
    const b13 = be[8];
    const b14 = be[12];
    const b21 = be[1];
    const b22 = be[5];
    const b23 = be[9];
    const b24 = be[13];
    const b31 = be[2];
    const b32 = be[6];
    const b33 = be[10];
    const b34 = be[14];
    const b41 = be[3];
    const b42 = be[7];
    const b43 = be[11];
    const b44 = be[15];
    te[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41;
    te[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
    te[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43;
    te[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;
    te[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41;
    te[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
    te[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43;
    te[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;
    te[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41;
    te[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
    te[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43;
    te[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;
    te[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41;
    te[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
    te[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43;
    te[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;
    return this;
  }
  multiplyScalar(s) {
    const te = this.elements;
    te[0] *= s;
    te[4] *= s;
    te[8] *= s;
    te[12] *= s;
    te[1] *= s;
    te[5] *= s;
    te[9] *= s;
    te[13] *= s;
    te[2] *= s;
    te[6] *= s;
    te[10] *= s;
    te[14] *= s;
    te[3] *= s;
    te[7] *= s;
    te[11] *= s;
    te[15] *= s;
    return this;
  }
  makeTranslation(x2, y2, z2) {
    this.set(1, 0, 0, x2, 0, 1, 0, y2, 0, 0, 1, z2, 0, 0, 0, 1);
    return this;
  }
  // snap values close to integers to their integer value
  // useful and identifying identity matrices
  snap(digits) {
    if (!digits) digits = 4;
    const mult = 10 ** 4;
    const te = this.elements;
    for (let i = 0; i < 16; i++) {
      const rounded = Math.round(te[i]);
      if (rounded === Math.round(te[i] * mult) / mult) {
        te[i] = rounded;
      }
    }
    return this;
  }
  transpose() {
    const te = this.elements;
    let tmp;
    tmp = te[1];
    te[1] = te[4];
    te[4] = tmp;
    tmp = te[2];
    te[2] = te[8];
    te[8] = tmp;
    tmp = te[6];
    te[6] = te[9];
    te[9] = tmp;
    tmp = te[3];
    te[3] = te[12];
    te[12] = tmp;
    tmp = te[7];
    te[7] = te[13];
    te[13] = tmp;
    tmp = te[11];
    te[11] = te[14];
    te[14] = tmp;
    return this;
  }
  setPosition(v) {
    const te = this.elements;
    te[12] = v.x;
    te[13] = v.y;
    te[14] = v.z;
    return this;
  }
  translate(v) {
    const te = this.elements;
    te[12] += v.x;
    te[13] += v.y;
    te[14] += v.z;
    return this;
  }
  getInverse(m, throwOnInvertible) {
    const te = this.elements;
    const me = m.elements;
    const n11 = me[0];
    const n12 = me[4];
    const n13 = me[8];
    const n14 = me[12];
    const n21 = me[1];
    const n22 = me[5];
    const n23 = me[9];
    const n24 = me[13];
    const n31 = me[2];
    const n32 = me[6];
    const n33 = me[10];
    const n34 = me[14];
    const n41 = me[3];
    const n42 = me[7];
    const n43 = me[11];
    const n44 = me[15];
    te[0] = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
    te[4] = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
    te[8] = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
    te[12] = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
    te[1] = n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44;
    te[5] = n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44;
    te[9] = n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44;
    te[13] = n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34;
    te[2] = n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44;
    te[6] = n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44;
    te[10] = n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44;
    te[14] = n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34;
    te[3] = n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43;
    te[7] = n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43;
    te[11] = n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43;
    te[15] = n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33;
    const det = n11 * te[0] + n21 * te[4] + n31 * te[8] + n41 * te[12];
    if (det === 0) {
      const msg = "Matrix4.getInverse(): can't invert matrix, determinant is 0";
      if (throwOnInvertible || false) {
        throw new Error(msg);
      } else {
        console.warn(msg);
      }
      this.identity();
      return this;
    }
    this.multiplyScalar(1 / det);
    return this;
  }
  isReflected() {
    const te = this.elements;
    const m0 = te[0];
    const m3 = te[4];
    const m6 = te[8];
    const m1 = te[1];
    const m4 = te[5];
    const m7 = te[9];
    const m2 = te[2];
    const m5 = te[6];
    const m8 = te[10];
    const determinant = m0 * m4 * m8 + // +aei
    m1 * m5 * m6 + // +bfg
    m2 * m3 * m7 - // +cdh
    m2 * m4 * m6 - // -ceg
    m1 * m3 * m8 - // -bdi
    m0 * m5 * m7;
    return determinant < 0;
  }
  scale(v) {
    const te = this.elements;
    const { x: x2 } = v;
    const { y: y2 } = v;
    const { z: z2 } = v;
    te[0] *= x2;
    te[4] *= y2;
    te[8] *= z2;
    te[1] *= x2;
    te[5] *= y2;
    te[9] *= z2;
    te[2] *= x2;
    te[6] *= y2;
    te[10] *= z2;
    te[3] *= x2;
    te[7] *= y2;
    te[11] *= z2;
    return this;
  }
  getMaxScaleOnAxis() {
    const te = this.elements;
    const scaleXSq = te[0] * te[0] + te[1] * te[1] + te[2] * te[2];
    const scaleYSq = te[4] * te[4] + te[5] * te[5] + te[6] * te[6];
    const scaleZSq = te[8] * te[8] + te[9] * te[9] + te[10] * te[10];
    return Math.sqrt(Math.max(scaleXSq, Math.max(scaleYSq, scaleZSq)));
  }
  makeFrustum(left, right, bottom, top, near, far) {
    const te = this.elements;
    const x2 = 2 * near / (right - left);
    const y2 = 2 * near / (top - bottom);
    const a = (right + left) / (right - left);
    const b = (top + bottom) / (top - bottom);
    const c = -(far + near) / (far - near);
    const d = -2 * far * near / (far - near);
    te[0] = x2;
    te[4] = 0;
    te[8] = a;
    te[12] = 0;
    te[1] = 0;
    te[5] = y2;
    te[9] = b;
    te[13] = 0;
    te[2] = 0;
    te[6] = 0;
    te[10] = c;
    te[14] = d;
    te[3] = 0;
    te[7] = 0;
    te[11] = -1;
    te[15] = 0;
    return this;
  }
  makePerspective(fov, aspect, near, far) {
    const ymax = near * Math.tan(degToRad(fov * 0.5));
    const ymin = -ymax;
    const xmin = ymin * aspect;
    const xmax = ymax * aspect;
    return this.makeFrustum(xmin, xmax, ymin, ymax, near, far);
  }
  makeOrthographic(left, right, top, bottom, near, far) {
    const te = this.elements;
    const w = 1 / (right - left);
    const h = 1 / (top - bottom);
    const p = 1 / (far - near);
    const x2 = (right + left) * w;
    const y2 = (top + bottom) * h;
    const z2 = (far + near) * p;
    te[0] = 2 * w;
    te[4] = 0;
    te[8] = 0;
    te[12] = -x2;
    te[1] = 0;
    te[5] = 2 * h;
    te[9] = 0;
    te[13] = -y2;
    te[2] = 0;
    te[6] = 0;
    te[10] = -2 * p;
    te[14] = -z2;
    te[3] = 0;
    te[7] = 0;
    te[11] = 0;
    te[15] = 1;
    return this;
  }
  isEqual(m) {
    const me = m.elements;
    const te = this.elements;
    if (te[0] === me[0] && te[4] === me[4] && te[8] === me[8] && te[12] === me[12] && te[1] === me[1] && te[5] === me[5] && te[9] === me[9] && te[13] === me[13] && te[2] === me[2] && te[6] === me[6] && te[10] === me[10] && te[14] === me[14] && te[3] === me[3] && te[7] === me[7] && te[11] === me[11] && te[15] === me[15]) {
      return true;
    }
    return false;
  }
  clone() {
    const te = this.elements;
    return new _Matrix4(
      te[0],
      te[4],
      te[8],
      te[12],
      te[1],
      te[5],
      te[9],
      te[13],
      te[2],
      te[6],
      te[10],
      te[14],
      te[3],
      te[7],
      te[11],
      te[15]
    );
  }
  isIdentity() {
    const te = this.elements;
    if (te[0] === 1 && te[4] === 0 && te[8] === 0 && te[12] === 0 && te[1] === 0 && te[5] === 1 && te[9] === 0 && te[13] === 0 && te[2] === 0 && te[6] === 0 && te[10] === 1 && te[14] === 0 && te[3] === 0 && te[7] === 0 && te[11] === 0 && te[15] === 1) {
      return true;
    }
    return false;
  }
  // return true if elements are with digits of identity
  isNearlyIdentity(digits) {
    const snapped = this.clone().snap(digits);
    return snapped.isIdentity();
  }
  getScale(scale) {
    const te = this.elements;
    scale = scale || new Vector3();
    x.set(te[0], te[1], te[2]);
    y.set(te[4], te[5], te[6]);
    z.set(te[8], te[9], te[10]);
    scale.x = x.length();
    scale.y = y.length();
    scale.z = z.length();
    return scale;
  }
  lookAt(eye, target, up) {
    const te = this.elements;
    z.subVectors(eye, target).normalize();
    if (z.length() === 0) {
      z.z = 1;
    }
    x.crossVectors(up, z).normalize();
    if (x.length() === 0) {
      z.x += 1e-4;
      x.crossVectors(up, z).normalize();
    }
    y.crossVectors(z, x);
    te[0] = x.x;
    te[4] = y.x;
    te[8] = z.x;
    te[1] = x.y;
    te[5] = y.y;
    te[9] = z.y;
    te[2] = x.z;
    te[6] = y.z;
    te[10] = z.z;
    return this;
  }
  compose(translation, rotation, scale) {
    const te = this.elements;
    mRotation.identity();
    mRotation.setRotationFromQuaternion(rotation);
    mScale.makeScale(scale.x, scale.y, scale.z);
    this.multiplyMatrices(mRotation, mScale);
    te[12] = translation.x;
    te[13] = translation.y;
    te[14] = translation.z;
    return this;
  }
};
mRotation = new Matrix4();
mScale = new Matrix4();
var Vector3 = class _Vector3 {
  constructor(x2, y2, z2) {
    // unaccounted for assignents to vector3 properties in other parts of the code
    // look in glcartoon.js for example
    __publicField(this, "color");
    __publicField(this, "resi");
    __publicField(this, "style");
    __publicField(this, "smoothen");
    __publicField(this, "atom");
    __publicField(this, "skip");
    __publicField(this, "atomid");
    __publicField(this, "x");
    __publicField(this, "y");
    __publicField(this, "z");
    this.x = x2 || 0;
    this.y = y2 || 0;
    this.z = z2 || 0;
    this.atomid = void 0;
  }
  set(x2, y2, z2) {
    this.x = x2;
    this.y = y2;
    this.z = z2;
    return this;
  }
  copy(v) {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }
  add(v) {
    this.x += v.x;
    this.y += v.y;
    this.z += v.z;
    return this;
  }
  addVectors(a, b) {
    this.x = a.x + b.x;
    this.y = a.y + b.y;
    this.z = a.z + b.z;
    return this;
  }
  multiplyVectors(a, b) {
    this.x = a.x * b.x;
    this.y = a.y * b.y;
    this.z = a.z * b.z;
    return this;
  }
  sub(v) {
    this.x -= v.x;
    this.y -= v.y;
    this.z -= v.z;
    return this;
  }
  subVectors(a, b) {
    this.x = a.x - b.x;
    this.y = a.y - b.y;
    this.z = a.z - b.z;
    return this;
  }
  multiplyScalar(s) {
    this.x *= s;
    this.y *= s;
    this.z *= s;
    return this;
  }
  divideScalar(s) {
    if (s !== 0) {
      this.x /= s;
      this.y /= s;
      this.z /= s;
    } else {
      this.x = 0;
      this.y = 0;
      this.z = 0;
    }
    return this;
  }
  // accumulate maximum
  max(s) {
    this.x = Math.max(this.x, s.x);
    this.y = Math.max(this.y, s.y);
    this.z = Math.max(this.z, s.z);
    return this;
  }
  // accumulate min
  min(s) {
    this.x = Math.min(this.x, s.x);
    this.y = Math.min(this.y, s.y);
    this.z = Math.min(this.z, s.z);
    return this;
  }
  distanceTo(v) {
    return Math.sqrt(this.distanceToSquared(v));
  }
  distanceToSquared(v) {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    const dz = this.z - v.z;
    return dx * dx + dy * dy + dz * dz;
  }
  applyMatrix3(m) {
    const { x: x2 } = this;
    const { y: y2 } = this;
    const { z: z2 } = this;
    const e = m.elements;
    this.x = e[0] * x2 + e[3] * y2 + e[6] * z2;
    this.y = e[1] * x2 + e[4] * y2 + e[7] * z2;
    this.z = e[2] * x2 + e[5] * y2 + e[8] * z2;
    return this;
  }
  applyMatrix4(m) {
    const { x: x2 } = this;
    const { y: y2 } = this;
    const { z: z2 } = this;
    const e = m.elements;
    this.x = e[0] * x2 + e[4] * y2 + e[8] * z2 + e[12];
    this.y = e[1] * x2 + e[5] * y2 + e[9] * z2 + e[13];
    this.z = e[2] * x2 + e[6] * y2 + e[10] * z2 + e[14];
    return this;
  }
  applyProjection(m) {
    const { x: x2 } = this;
    const { y: y2 } = this;
    const { z: z2 } = this;
    const e = m.elements;
    const d = e[3] * x2 + e[7] * y2 + e[11] * z2 + e[15];
    this.x = (e[0] * x2 + e[4] * y2 + e[8] * z2 + e[12]) / d;
    this.y = (e[1] * x2 + e[5] * y2 + e[9] * z2 + e[13]) / d;
    this.z = (e[2] * x2 + e[6] * y2 + e[10] * z2 + e[14]) / d;
    return this;
  }
  applyQuaternion(q) {
    const { x: x2 } = this;
    const { y: y2 } = this;
    const { z: z2 } = this;
    const qx = q.x;
    const qy = q.y;
    const qz = q.z;
    const qw = q.w;
    const tx = 2 * (y2 * qz - z2 * qy);
    const ty = 2 * (z2 * qx - x2 * qz);
    const tz = 2 * (x2 * qy - y2 * qx);
    const t2x = ty * qz - tz * qy;
    const t2y = tz * qx - tx * qz;
    const t2z = tx * qy - ty * qx;
    this.x = x2 + qw * tx + t2x;
    this.y = y2 + qw * ty + t2y;
    this.z = z2 + qw * tz + t2z;
    return this;
  }
  negate() {
    return this.multiplyScalar(-1);
  }
  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }
  length() {
    return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z);
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }
  normalize() {
    return this.divideScalar(this.length());
  }
  cross(v) {
    const { x: x2 } = this;
    const { y: y2 } = this;
    const { z: z2 } = this;
    this.x = y2 * v.z - z2 * v.y;
    this.y = z2 * v.x - x2 * v.z;
    this.z = x2 * v.y - y2 * v.x;
    return this;
  }
  crossVectors(a, b) {
    this.x = a.y * b.z - a.z * b.y;
    this.y = a.z * b.x - a.x * b.z;
    this.z = a.x * b.y - a.y * b.x;
    return this;
  }
  equals(b) {
    return this.x == b.x && this.y == b.y && this.z == b.z;
  }
  getPositionFromMatrix(m) {
    this.x = m.elements[12];
    this.y = m.elements[13];
    this.z = m.elements[14];
    return this;
  }
  setEulerFromRotationMatrix(m, order) {
    const te = m.elements;
    const m11 = te[0];
    const m12 = te[4];
    const m13 = te[8];
    const m22 = te[5];
    const m23 = te[9];
    const m32 = te[6];
    const m33 = te[10];
    if (order === void 0 || order === "XYZ") {
      this.y = Math.asin(clamp(m13, -1, 1));
      if (Math.abs(m13) < 0.99999) {
        this.x = Math.atan2(-m23, m33);
        this.z = Math.atan2(-m12, m11);
      } else {
        this.x = Math.atan2(m32, m22);
        this.z = 0;
      }
    } else {
      console.error(
        `Error with vector's setEulerFromRotationMatrix: Unknown order: ${order}`
      );
    }
    return this;
  }
  rotateAboutVector(axis, ang) {
    axis.normalize();
    const cosang = Math.cos(ang);
    const sinang = Math.sin(ang);
    const { x: x2, y: y2, z: z2 } = this;
    const ax = axis.x || 0, ay = axis.y || 0, az = axis.z || 0;
    const dot = ax * x2 + ay * y2 + az * z2;
    const scale = 1 - cosang;
    this.x = (x2 || 0) * cosang + (ay * z2 - az * y2) * sinang + ax * dot * scale;
    this.y = (y2 || 0) * cosang + (az * x2 - ax * z2) * sinang + ay * dot * scale;
    this.z = (z2 || 0) * cosang + (ax * y2 - ay * x2) * sinang + az * dot * scale;
    return this;
  }
  setFromMatrixPosition(m) {
    const e = m.elements;
    this.x = e[12];
    this.y = e[13];
    this.z = e[14];
    return this;
  }
  // unproject is defined after Matrix4
  transformDirection(m) {
    const { x: x2 } = this;
    const { y: y2 } = this;
    const { z: z2 } = this;
    const e = m.elements;
    this.x = e[0] * x2 + e[4] * y2 + e[8] * z2;
    this.y = e[1] * x2 + e[5] * y2 + e[9] * z2;
    this.z = e[2] * x2 + e[6] * y2 + e[10] * z2;
    return this.normalize();
  }
  clone() {
    return new _Vector3(this.x, this.y, this.z);
  }
  unproject(camera) {
    const mat4 = mRotation;
    mat4.multiplyMatrices(
      camera.matrixWorld,
      mat4.getInverse(camera.projectionMatrix)
    );
    return this.applyMatrix4(mat4);
  }
};
x = new Vector3();
y = new Vector3();
z = new Vector3();
var Matrix3 = class _Matrix3 {
  constructor(n11 = 1, n12 = 0, n13 = 0, n21 = 0, n22 = 1, n23 = 0, n31 = 0, n32 = 0, n33 = 1) {
    this.elements = new Float32Array(9);
    this.set(n11, n12, n13, n21, n22, n23, n31, n32, n33);
  }
  set(n11, n12, n13, n21, n22, n23, n31, n32, n33) {
    const te = this.elements;
    te[0] = n11;
    te[3] = n12;
    te[6] = n13;
    te[1] = n21;
    te[4] = n22;
    te[7] = n23;
    te[2] = n31;
    te[5] = n32;
    te[8] = n33;
    return this;
  }
  identity() {
    this.set(1, 0, 0, 0, 1, 0, 0, 0, 1);
    return this;
  }
  copy(m) {
    const me = m.elements;
    this.set(me[0], me[3], me[6], me[1], me[4], me[7], me[2], me[5], me[8]);
  }
  multiplyScalar(s) {
    const te = this.elements;
    te[0] *= s;
    te[3] *= s;
    te[6] *= s;
    te[1] *= s;
    te[4] *= s;
    te[7] *= s;
    te[2] *= s;
    te[5] *= s;
    te[8] *= s;
    return this;
  }
  getInverse3(matrix) {
    const me = matrix.elements;
    const te = this.elements;
    te[0] = me[4] * me[8] - me[5] * me[7];
    te[3] = me[6] * me[5] - me[3] * me[8];
    te[6] = me[3] * me[7] - me[6] * me[4];
    te[1] = me[7] * me[2] - me[1] * me[8];
    te[4] = me[0] * me[8] - me[6] * me[2];
    te[7] = me[1] * me[6] - me[0] * me[7];
    te[2] = me[1] * me[5] - me[2] * me[4];
    te[5] = me[2] * me[3] - me[0] * me[5];
    te[8] = me[0] * me[4] - me[1] * me[3];
    const det = me[0] * te[0] + me[3] * te[1] + me[6] * te[2];
    this.multiplyScalar(1 / det);
    return this;
  }
  getInverse(matrix, throwOnInvertible) {
    const me = matrix.elements;
    const te = this.elements;
    te[0] = me[10] * me[5] - me[6] * me[9];
    te[1] = -me[10] * me[1] + me[2] * me[9];
    te[2] = me[6] * me[1] - me[2] * me[5];
    te[3] = -me[10] * me[4] + me[6] * me[8];
    te[4] = me[10] * me[0] - me[2] * me[8];
    te[5] = -me[6] * me[0] + me[2] * me[4];
    te[6] = me[9] * me[4] - me[5] * me[8];
    te[7] = -me[9] * me[0] + me[1] * me[8];
    te[8] = me[5] * me[0] - me[1] * me[4];
    const det = me[0] * te[0] + me[1] * te[3] + me[2] * te[6];
    if (det === 0) {
      const msg = "Matrix3.getInverse(): can't invert matrix, determinant is 0";
      if (throwOnInvertible || false) {
        throw new Error(msg);
      } else {
        console.warn(msg);
      }
      this.identity();
      return this;
    }
    this.multiplyScalar(1 / det);
    return this;
  }
  // https://en.wikipedia.org/wiki/Determinant
  getDeterminant() {
    const m = this.elements;
    const determinant = m[0] * m[4] * m[8] + // +aei
    m[1] * m[5] * m[6] + // +bfg
    m[2] * m[3] * m[7] - // +cdh
    m[2] * m[4] * m[6] - // -ceg
    m[1] * m[3] * m[8] - // -bdi
    m[0] * m[5] * m[7];
    return determinant;
  }
  transpose() {
    let tmp;
    const m = this.elements;
    tmp = m[1];
    m[1] = m[3];
    m[3] = tmp;
    tmp = m[2];
    m[2] = m[6];
    m[6] = tmp;
    tmp = m[5];
    m[5] = m[7];
    m[7] = tmp;
    return this;
  }
  clone() {
    const te = this.elements;
    return new _Matrix3(
      te[0],
      te[3],
      te[6],
      te[1],
      te[4],
      te[7],
      te[2],
      te[5],
      te[8]
    );
  }
  getMatrix4() {
    const m = this.elements;
    return new Matrix4(
      m[0],
      m[3],
      m[6],
      0,
      m[1],
      m[4],
      m[7],
      0,
      m[2],
      m[5],
      m[8],
      0
    );
  }
};

// node_modules/3dmol/src/WebGL/math/utils/conversionMatrix3.ts
function conversionMatrix3(a, b, c, alpha, beta, gamma) {
  alpha = alpha * Math.PI / 180;
  beta = beta * Math.PI / 180;
  gamma = gamma * Math.PI / 180;
  const sqr = (x2) => {
    return x2 * x2;
  };
  const cosAlpha = Math.cos(alpha);
  const cosBeta = Math.cos(beta);
  const cosGamma = Math.cos(gamma);
  const sinGamma = Math.sin(gamma);
  const conversionMatrix = new Matrix3(
    a,
    b * cosGamma,
    c * cosBeta,
    0,
    b * sinGamma,
    c * (cosAlpha - cosBeta * cosGamma) / sinGamma,
    0,
    0,
    c * Math.sqrt(
      1 - sqr(cosAlpha) - sqr(cosBeta) - sqr(cosGamma) + 2 * cosAlpha * cosBeta * cosGamma
    ) / sinGamma
  );
  return conversionMatrix;
}

// node_modules/3dmol/src/parsers/utils/processSymmetries.ts
function processSymmetries(copyMatrices, atoms, options, cryst) {
  const dontDuplicate = !options.duplicateAssemblyAtoms;
  const end = atoms.length;
  let offset = end;
  let modifiedIdentity = -1;
  let conversionMatrix = null;
  let toFrac = null;
  if ((options.normalizeAssembly || options.wrapAtoms) && cryst) {
    conversionMatrix = conversionMatrix3(
      cryst.a,
      cryst.b,
      cryst.c,
      cryst.alpha,
      cryst.beta,
      cryst.gamma
    );
    toFrac = new Matrix3();
    toFrac.getInverse3(conversionMatrix);
  }
  let getAdjustment = function(v) {
    let c = v.clone().applyMatrix3(toFrac);
    const coord = [c.x, c.y, c.z];
    const adjustment = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      while (coord[i] < -1e-3) {
        coord[i] += 1;
        adjustment[i] += 1;
      }
      while (coord[i] > 1.001) {
        coord[i] -= 1;
        adjustment[i] -= 1;
      }
    }
    const adjustmentVec = new Vector3(
      adjustment[0],
      adjustment[1],
      adjustment[2]
    );
    adjustmentVec.applyMatrix3(conversionMatrix);
    return adjustmentVec;
  };
  if (options.normalizeAssembly && cryst) {
    for (let t = 0; t < copyMatrices.length; t++) {
      const center = new Vector3(0, 0, 0);
      for (let n = 0; n < end; n++) {
        const xyz = new Vector3(atoms[n].x, atoms[n].y, atoms[n].z);
        xyz.applyMatrix4(copyMatrices[t]);
        center.add(xyz);
      }
      center.divideScalar(end);
      const adjustmentVec = getAdjustment(center);
      if (copyMatrices[t].isNearlyIdentity() && adjustmentVec.lengthSq() > 1e-3) {
        modifiedIdentity = t;
      }
      copyMatrices[t].translate(adjustmentVec);
    }
  }
  if (!dontDuplicate) {
    for (let n = 0; n < end; n++) {
      atoms[n].sym = -1;
    }
    for (let t = 0; t < copyMatrices.length; t++) {
      if (!copyMatrices[t].isNearlyIdentity() && modifiedIdentity != t) {
        let xyz = new Vector3();
        for (let n = 0; n < end; n++) {
          const bondsArr = [];
          for (let l = 0; l < atoms[n].bonds.length; l++) {
            bondsArr.push(atoms[n].bonds[l] + offset);
          }
          xyz.set(atoms[n].x, atoms[n].y, atoms[n].z);
          xyz.applyMatrix4(copyMatrices[t]);
          if (options.wrapAtoms && cryst) {
            let adjustment = getAdjustment(xyz);
            xyz.add(adjustment);
          }
          const newAtom = {};
          for (const i in atoms[n]) {
            newAtom[i] = atoms[n][i];
          }
          newAtom.x = xyz.x;
          newAtom.y = xyz.y;
          newAtom.z = xyz.z;
          newAtom.bonds = bondsArr;
          newAtom.sym = t;
          newAtom.index = atoms.length;
          atoms.push(newAtom);
        }
        offset = atoms.length;
      } else {
        for (let n = 0; n < end; n++) {
          atoms[n].sym = t;
        }
      }
    }
    if (options.wrapAtoms && cryst) {
      let xyz = new Vector3();
      for (let n = 0; n < end; n++) {
        xyz.set(atoms[n].x, atoms[n].y, atoms[n].z);
        let adjustment = getAdjustment(xyz);
        xyz.add(adjustment);
        atoms[n].x = xyz.x;
        atoms[n].y = xyz.y;
        atoms[n].z = xyz.z;
      }
    }
    if (modifiedIdentity >= 0) {
      const xyz = new Vector3();
      for (let n = 0; n < end; n++) {
        xyz.set(atoms[n].x, atoms[n].y, atoms[n].z);
        xyz.applyMatrix4(copyMatrices[modifiedIdentity]);
        atoms[n].x = xyz.x;
        atoms[n].y = xyz.y;
        atoms[n].z = xyz.z;
      }
    }
    copyMatrices.length = 0;
  } else if (copyMatrices.length > 1) {
    for (let t = 0; t < atoms.length; t++) {
      var symmetries = [];
      for (let l = 0; l < copyMatrices.length; l++) {
        if (!copyMatrices[l].isNearlyIdentity()) {
          var newXYZ = new Vector3();
          newXYZ.set(atoms[t].x, atoms[t].y, atoms[t].z);
          newXYZ.applyMatrix4(copyMatrices[l]);
          symmetries.push(newXYZ);
        }
      }
      atoms[t].symmetries = symmetries;
    }
  }
}

// node_modules/3dmol/src/parsers/utils/bondLength.ts
var bondTable = {
  H: 0.37,
  He: 0.32,
  Li: 1.34,
  Be: 0.9,
  B: 0.82,
  C: 0.77,
  N: 0.75,
  O: 0.73,
  F: 0.71,
  Ne: 0.69,
  Na: 1.54,
  Mg: 1.3,
  Al: 1.18,
  Si: 1.11,
  P: 1.06,
  S: 1.02,
  Cl: 0.99,
  Ar: 0.97,
  K: 1.96,
  Ca: 1.74,
  Sc: 1.44,
  Ti: 1.56,
  V: 1.25,
  /* Cr */
  Mn: 1.39,
  Fe: 1.25,
  Co: 1.26,
  Ni: 1.21,
  Cu: 1.38,
  Zn: 1.31,
  Ga: 1.26,
  Ge: 1.22,
  /* As */
  Se: 1.16,
  Br: 1.14,
  Kr: 1.1,
  Rb: 2.11,
  Sr: 1.92,
  Y: 1.62,
  Zr: 1.48,
  Nb: 1.37,
  Mo: 1.45,
  Tc: 1.56,
  Ru: 1.26,
  Rh: 1.35,
  Pd: 1.31,
  Ag: 1.53,
  Cd: 1.48,
  In: 1.44,
  Sn: 1.41,
  Sb: 1.38,
  Te: 1.35,
  I: 1.33,
  Xe: 1.3,
  Cs: 2.25,
  Ba: 1.98,
  Lu: 1.6,
  Hf: 1.5,
  Ta: 1.38,
  W: 1.46,
  Re: 1.59,
  Os: 1.44,
  Ir: 1.37,
  Pt: 1.28,
  Au: 1.44,
  Hg: 1.49,
  Tl: 1.48,
  Pb: 1.47,
  Bi: 1.46,
  /* Po */
  /* At */
  Rn: 1.45
  // None of the bottom row or any of the Lanthanides have bond lengths
};
function bondLength(elem) {
  return bondTable[elem] || 1.6;
}

// node_modules/3dmol/src/parsers/utils/areConnected.ts
var cations = /* @__PURE__ */ new Set(["Na", "K", "Ca", "Mg", "Mn", "Sr"]);
function areConnected(atom1, atom2, options) {
  if (options && options.unboundCations && (cations.has(atom1.elem) || cations.has(atom2.elem))) {
    return false;
  }
  let maxsq = bondLength(atom1.elem) + bondLength(atom2.elem);
  maxsq += 0.25;
  maxsq *= maxsq;
  let xdiff = atom1.x - atom2.x;
  xdiff *= xdiff;
  if (xdiff > maxsq) return false;
  let ydiff = atom1.y - atom2.y;
  ydiff *= ydiff;
  if (ydiff > maxsq) return false;
  let zdiff = atom1.z - atom2.z;
  zdiff *= zdiff;
  if (zdiff > maxsq) return false;
  const distSquared = xdiff + ydiff + zdiff;
  if (isNaN(distSquared) || distSquared < 0.5 || distSquared > maxsq || atom1.altLoc !== atom2.altLoc && atom1.altLoc.trim() !== "" && atom2.altLoc.trim() !== "")
    return false;
  return true;
}

// node_modules/3dmol/src/parsers/utils/assignBonds.ts
var OFFSETS = [
  { x: 0, y: 0, z: 1 },
  { x: 0, y: 1, z: -1 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 1, z: 1 },
  { x: 1, y: -1, z: -1 },
  { x: 1, y: -1, z: 0 },
  { x: 1, y: -1, z: 1 },
  { x: 1, y: 0, z: -1 },
  { x: 1, y: 0, z: 0 },
  { x: 1, y: 0, z: 1 },
  { x: 1, y: 1, z: -1 },
  { x: 1, y: 1, z: 0 },
  { x: 1, y: 1, z: 1 }
];
var MAX_BOND_LENGTH = 4.95;
function assignBonds(atoms, options) {
  for (let i = 0, n = atoms.length; i < n; i++) {
    if (!atoms[i].index) atoms[i].index = i;
  }
  const grid = {
    x: {
      y: {
        z: []
      }
    }
  };
  for (let index = 0; index < atoms.length; index++) {
    const atom = atoms[index];
    const x2 = Math.floor(atom.x / MAX_BOND_LENGTH);
    const y2 = Math.floor(atom.y / MAX_BOND_LENGTH);
    const z2 = Math.floor(atom.z / MAX_BOND_LENGTH);
    if (!grid[x2]) {
      grid[x2] = {};
    }
    if (!grid[x2][y2]) {
      grid[x2][y2] = {};
    }
    if (!grid[x2][y2][z2]) {
      grid[x2][y2][z2] = [];
    }
    grid[x2][y2][z2].push(atom);
  }
  function findConnections(points, otherPoints) {
    for (let i = 0; i < points.length; i++) {
      const atom1 = points[i];
      for (let j = 0; j < otherPoints.length; j++) {
        const atom2 = otherPoints[j];
        if (areConnected(atom1, atom2, options)) {
          const a2i = atom1.bonds.indexOf(atom2.index);
          const a1i = atom2.bonds.indexOf(atom1.index);
          if (a2i === -1 && a1i === -1) {
            atom1.bonds.push(atom2.index);
            atom1.bondOrder.push(1);
            atom2.bonds.push(atom1.index);
            atom2.bondOrder.push(1);
          } else if (a2i === -1) {
            atom1.bonds.push(atom2.index);
            atom1.bondOrder.push(atom2.bondOrder[a1i]);
          } else if (a1i === -1) {
            atom2.bonds.push(atom1.index);
            atom2.bondOrder.push(atom1.bondOrder[a2i]);
          }
        }
      }
    }
  }
  for (let xg in grid) {
    const x2 = parseInt(xg);
    for (let yg in grid[x2]) {
      const y2 = parseInt(yg);
      for (let zg in grid[x2][y2]) {
        const z2 = parseInt(zg);
        const points = grid[x2][y2][z2];
        for (let i = 0; i < points.length; i++) {
          const atom1 = points[i];
          for (let j = i + 1; j < points.length; j++) {
            const atom2 = points[j];
            if (areConnected(atom1, atom2, options)) {
              if (atom1.bonds.indexOf(atom2.index) == -1) {
                atom1.bonds.push(atom2.index);
                atom1.bondOrder.push(1);
                atom2.bonds.push(atom1.index);
                atom2.bondOrder.push(1);
              }
            }
          }
        }
        for (let o = 0; o < OFFSETS.length; o++) {
          const offset = OFFSETS[o];
          if (!grid[x2 + offset.x] || !grid[x2 + offset.x][y2 + offset.y] || !grid[x2 + offset.x][y2 + offset.y][z2 + offset.z])
            continue;
          const otherPoints = grid[x2 + offset.x][y2 + offset.y][z2 + offset.z];
          findConnections(points, otherPoints);
        }
      }
    }
  }
}

// node_modules/3dmol/src/parsers/utils/standardResidues.ts
var standardResidues = /* @__PURE__ */ new Set([
  "ABU",
  "ACD",
  "ALA",
  "ALB",
  "ALI",
  "ARG",
  "AR0",
  "ASN",
  "ASP",
  "ASX",
  "BAS",
  "CYS",
  "CYH",
  "CYX",
  "CSS",
  "CSH",
  "GLN",
  "GLU",
  "GLX",
  "GLY",
  "HIS",
  "HIE",
  "HID",
  "HIP",
  "HYP",
  "ILE",
  "ILU",
  "LEU",
  "LYS",
  "MET",
  "PCA",
  "PGA",
  "PHE",
  "PR0",
  "PRO",
  "PRZ",
  "SER",
  "THR",
  "TRP",
  "TYR",
  "VAL",
  "A",
  "1MA",
  "C",
  "5MC",
  "OMC",
  "G",
  "1MG",
  "2MG",
  "M2G",
  "7MG",
  "OMG",
  "YG",
  "I",
  "T",
  "U",
  "+U",
  "H2U",
  "5MU",
  "PSU",
  "ACE",
  "F0R",
  "H2O",
  "HOH",
  "WAT"
]);

// node_modules/3dmol/src/parsers/utils/assignPDBBonds.ts
function assignPDBBonds(atomsarray, options) {
  const protatoms = [];
  const hetatoms = [];
  for (let i = 0, n = atomsarray.length; i < n; i++) {
    const atom = atomsarray[i];
    atom.index = i;
    if (atom.hetflag || !standardResidues.has(atom.resn)) hetatoms.push(atom);
    else protatoms.push(atom);
  }
  assignBonds(hetatoms, options);
  protatoms.sort(function(a, b) {
    if (a.chain !== b.chain) return a.chain < b.chain ? -1 : 1;
    return a.resi - b.resi;
  });
  let currentResi = -1;
  let reschain = -1;
  let lastResConnected;
  for (let i = 0, n = protatoms.length; i < n; i++) {
    const ai = protatoms[i];
    if (ai.resi !== currentResi) {
      currentResi = ai.resi;
      if (!lastResConnected) reschain++;
      lastResConnected = false;
    }
    ai.reschain = reschain;
    for (let j = i + 1; j < protatoms.length; j++) {
      const aj = protatoms[j];
      if (aj.chain !== ai.chain || aj.resi - ai.resi > 1) break;
      if (areConnected(ai, aj, options)) {
        if (ai.bonds.indexOf(aj.index) === -1) {
          ai.bonds.push(aj.index);
          ai.bondOrder.push(1);
          aj.bonds.push(ai.index);
          aj.bondOrder.push(1);
        }
        if (ai.resi !== aj.resi) lastResConnected = true;
      }
    }
  }
}

// node_modules/3dmol/src/parsers/CIF.ts
var fractionalToCartesian = function(cmat, x2, y2, z2) {
  return new Vector3(x2, y2, z2).applyMatrix3(cmat);
};
function CIF(str, options = {}) {
  const atoms = [];
  const noAssembly = !options.doAssembly;
  const modelData = atoms.modelData = [];
  const assignbonds = options.assignBonds === void 0 ? true : options.assignBonds;
  function splitRespectingQuotes(string, separator) {
    const sections = [];
    let sectionStart = 0;
    let sectionEnd = 0;
    while (sectionEnd < string.length) {
      while (string.substring(sectionEnd, sectionEnd + separator.length) !== separator && sectionEnd < string.length) {
        if (string[sectionEnd] === "'") {
          sectionEnd++;
          while (sectionEnd < string.length && string[sectionEnd] !== "'") {
            sectionEnd++;
          }
          while (string.substring(sectionEnd, sectionEnd + separator.length) !== separator && sectionEnd < string.length) {
            sectionEnd++;
          }
        } else if (string[sectionEnd] === '"') {
          sectionEnd++;
          while (sectionEnd < string.length && string[sectionEnd] !== '"') {
            sectionEnd++;
          }
          sectionEnd++;
        } else {
          sectionEnd++;
        }
      }
      sections.push(string.substring(sectionStart, sectionEnd));
      sectionStart = sectionEnd = sectionEnd + separator.length;
    }
    return sections;
  }
  const lines = str.split(/\r?\n|\r/);
  const linesFiltered = [];
  let trimDisabled = false;
  for (let lineNum2 = 0; lineNum2 < lines.length; lineNum2++) {
    var line = lines[lineNum2].split("#")[0];
    if (trimDisabled) {
      if (line[0] === ";") {
        trimDisabled = false;
      }
    } else {
      if (line[0] === ";") {
        trimDisabled = true;
      }
    }
    if (trimDisabled || line !== "") {
      if (!trimDisabled) {
        line = line.trim();
        if (line[0] === "_") {
          const dot = line.split(/\s/)[0].indexOf(".");
          if (dot > -1) {
            let lineArr = line.split("");
            lineArr[dot] = "_";
            line = lineArr.join("");
            line = line.substring(0, dot) + "_" + line.substring(dot + 1);
          }
        }
      }
      linesFiltered.push(line);
    }
  }
  let lineNum = 0;
  while (lineNum < linesFiltered.length) {
    while (!linesFiltered[lineNum].startsWith("data_") || linesFiltered[lineNum] === "data_global") {
      lineNum++;
    }
    lineNum++;
    const mmCIF = {};
    while (lineNum < linesFiltered.length && !linesFiltered[lineNum].startsWith("data_")) {
      if (linesFiltered[lineNum][0] === void 0) {
        lineNum++;
      } else if (linesFiltered[lineNum][0] === "_") {
        const dataItemName = linesFiltered[lineNum].split(/\s/)[0].toLowerCase();
        const dataItem = mmCIF[dataItemName] = mmCIF[dataItemName] || [];
        const restOfLine = linesFiltered[lineNum].substring(
          linesFiltered[lineNum].indexOf(dataItemName) + dataItemName.length
        );
        if (restOfLine === "") {
          lineNum++;
          if (linesFiltered[lineNum][0] === ";") {
            let dataBlock = linesFiltered[lineNum].substring(1);
            lineNum++;
            while (linesFiltered[lineNum] !== ";") {
              dataBlock = dataBlock + "\n" + linesFiltered[lineNum];
              lineNum++;
            }
            dataItem.push(dataBlock);
          } else {
            dataItem.push(linesFiltered[lineNum]);
          }
        } else {
          dataItem.push(restOfLine.trim());
        }
        lineNum++;
      } else if (linesFiltered[lineNum].substring(0, 5) === "loop_") {
        lineNum++;
        const dataItems = [];
        while (linesFiltered[lineNum] === "" || linesFiltered[lineNum][0] === "_") {
          if (linesFiltered[lineNum] !== "") {
            let dataItemName = linesFiltered[lineNum].split(/\s/)[0].toLowerCase();
            let dataItem = mmCIF[dataItemName] = mmCIF[dataItemName] || [];
            dataItems.push(dataItem);
          }
          lineNum++;
        }
        let currentDataItem = 0;
        while (lineNum < linesFiltered.length && linesFiltered[lineNum][0] !== "_" && !linesFiltered[lineNum].startsWith("loop_") && !linesFiltered[lineNum].startsWith("data_")) {
          let line2 = splitRespectingQuotes(linesFiltered[lineNum], " ");
          for (let field = 0; field < line2.length; field++) {
            if (line2[field] !== "") {
              dataItems[currentDataItem].push(line2[field]);
              currentDataItem = (currentDataItem + 1) % dataItems.length;
            }
          }
          lineNum++;
        }
      } else {
        lineNum++;
      }
    }
    modelData.push({ symmetries: [] });
    atoms.push([]);
    const atomCount = mmCIF._atom_site_id !== void 0 ? mmCIF._atom_site_id.length : mmCIF._atom_site_label.length;
    let conversionMatrix;
    if (mmCIF._cell_length_a !== void 0) {
      const a = parseFloat(mmCIF._cell_length_a);
      const b = parseFloat(mmCIF._cell_length_b);
      const c = parseFloat(mmCIF._cell_length_c);
      const alpha_deg = parseFloat(mmCIF._cell_angle_alpha) || 90;
      const beta_deg = parseFloat(mmCIF._cell_angle_beta) || 90;
      const gamma_deg = parseFloat(mmCIF._cell_angle_gamma) || 90;
      conversionMatrix = conversionMatrix3(
        a,
        b,
        c,
        alpha_deg,
        beta_deg,
        gamma_deg
      );
      modelData[modelData.length - 1].cryst = {
        a,
        b,
        c,
        alpha: alpha_deg,
        beta: beta_deg,
        gamma: gamma_deg
      };
    }
    for (let i = 0; i < atomCount; i++) {
      if (mmCIF._atom_site_group_pdb !== void 0 && mmCIF._atom_site_group_pdb[i] === "TER")
        continue;
      const atom = {};
      if (mmCIF._atom_site_cartn_x !== void 0) {
        atom.x = parseFloat(mmCIF._atom_site_cartn_x[i]);
        atom.y = parseFloat(mmCIF._atom_site_cartn_y[i]);
        atom.z = parseFloat(mmCIF._atom_site_cartn_z[i]);
      } else {
        const coords = fractionalToCartesian(
          conversionMatrix,
          parseFloat(mmCIF._atom_site_fract_x[i]),
          parseFloat(mmCIF._atom_site_fract_y[i]),
          parseFloat(mmCIF._atom_site_fract_z[i])
        );
        atom.x = coords.x;
        atom.y = coords.y;
        atom.z = coords.z;
      }
      atom.chain = mmCIF._atom_site_auth_asym_id ? mmCIF._atom_site_auth_asym_id[i] : mmCIF._atom_site_label_asym_id ? mmCIF._atom_site_label_asym_id[i] : void 0;
      atom.lchain = mmCIF._atom_site_label_asym_id ? mmCIF._atom_site_label_asym_id[i] : void 0;
      atom.resi = mmCIF._atom_site_auth_seq_id ? parseInt(mmCIF._atom_site_auth_seq_id[i]) : mmCIF._atom_site_label_seq_id ? mmCIF._atom_site_label_seq_id[i] : void 0;
      atom.resn = mmCIF._atom_site_auth_comp_id ? mmCIF._atom_site_auth_comp_id[i].trim() : mmCIF._atom_site_label_comp_id ? mmCIF._atom_site_label_comp_id[i].trim() : void 0;
      atom.atom = mmCIF._atom_site_auth_atom_id ? mmCIF._atom_site_auth_atom_id[i].replace(/"/gm, "") : mmCIF._atom_site_label_atom_id ? mmCIF._atom_site_label_atom_id[i].replace(/"/gm, "") : void 0;
      atom.hetflag = !mmCIF._atom_site_group_pdb || mmCIF._atom_site_group_pdb[i] === "HETA" || mmCIF._atom_site_group_pdb[i] === "HETATM";
      if (mmCIF._atom_site_b_iso_or_equiv) {
        atom.b = parseFloat(mmCIF._atom_site_b_iso_or_equiv[i]);
      }
      let elem = "X";
      if (mmCIF._atom_site_type_symbol) {
        elem = mmCIF._atom_site_type_symbol[i].replace(/\(?\+?\d+.*/, "");
      } else if (mmCIF._atom_site_label) {
        elem = mmCIF._atom_site_label[i].split("_")[0].replace(/\(?\d+.*/, "");
      }
      atom.elem = elem[0].toUpperCase() + elem.substring(1, 2).toLowerCase();
      atom.bonds = [];
      atom.ss = "c";
      atom.serial = i;
      atom.index = atoms[atoms.length - 1].length;
      atom.bondOrder = [];
      atom.properties = {};
      atoms[atoms.length - 1].push(atom);
    }
    if (mmCIF._pdbx_struct_oper_list_id !== void 0 && !noAssembly) {
      for (let i = 0; i < mmCIF._pdbx_struct_oper_list_id.length; i++) {
        const matrix11 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[1][1]"][i]
        );
        const matrix12 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[1][2]"][i]
        );
        const matrix13 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[1][3]"][i]
        );
        const vector1 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_vector[1]"][i]
        );
        const matrix21 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[2][1]"][i]
        );
        const matrix22 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[2][2]"][i]
        );
        const matrix23 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[2][3]"][i]
        );
        const vector2 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_vector[2]"][i]
        );
        const matrix31 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[3][1]"][i]
        );
        const matrix32 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[3][2]"][i]
        );
        const matrix33 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_matrix[3][3]"][i]
        );
        const vector3 = parseFloat(
          mmCIF["_pdbx_struct_oper_list_vector[3]"][i]
        );
        const matrix = new Matrix4(
          matrix11,
          matrix12,
          matrix13,
          vector1,
          matrix21,
          matrix22,
          matrix23,
          vector2,
          matrix31,
          matrix32,
          matrix33,
          vector3
        );
        modelData[modelData.length - 1].symmetries.push(matrix);
      }
    }
    const parseTerm = function(term) {
      const negative = term.match("-");
      term = term.replace(/[-xyz]/g, "");
      const fractionParts = term.split("/");
      let numerator, denominator;
      if (fractionParts[1] === void 0) {
        denominator = 1;
      } else {
        denominator = parseInt(fractionParts[1]);
      }
      if (fractionParts[0] === "") {
        numerator = 1;
      } else {
        numerator = parseInt(fractionParts[0]);
      }
      return numerator / denominator * (negative ? -1 : 1);
    };
    if (mmCIF._symmetry_equiv_pos_as_xyz !== void 0 && !noAssembly) {
      for (let sym = 0; sym < mmCIF._symmetry_equiv_pos_as_xyz.length; sym++) {
        const transform = mmCIF._symmetry_equiv_pos_as_xyz[sym].replace(
          /["' ]/g,
          ""
        );
        const componentStrings = transform.split(",").map(function(val) {
          return val.replace(/-/g, "+-");
        });
        let matrix = new Matrix4(
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
          1
        );
        for (let coord = 0; coord < 3; coord++) {
          const terms = componentStrings[coord].split("+");
          for (let t = 0; t < terms.length; t++) {
            const term = terms[t];
            if (term === "") continue;
            const coefficient = parseTerm(term);
            if (term.match("x")) {
              matrix.elements[coord + 0] = coefficient;
            } else if (term.match("y")) {
              matrix.elements[coord + 4] = coefficient;
            } else if (term.match("z")) {
              matrix.elements[coord + 8] = coefficient;
            } else {
              matrix.elements[coord + 12] = coefficient;
            }
          }
        }
        const conversionMatrix4 = conversionMatrix.getMatrix4();
        const conversionInverse = new Matrix4().getInverse(
          conversionMatrix4,
          true
        );
        matrix = new Matrix4().multiplyMatrices(matrix, conversionInverse);
        matrix = new Matrix4().multiplyMatrices(conversionMatrix4, matrix);
        modelData[modelData.length - 1].symmetries.push(matrix);
      }
    }
  }
  for (let i = 0; i < atoms.length; i++) {
    if (assignbonds && !(options.duplicateAssemblyAtoms && !options.dontConnectDuplicatedAtoms)) {
      assignPDBBonds(atoms[i], options);
    }
    if (!options.noComputeSecondaryStructure) {
      computeSecondaryStructure(atoms[i], options.hbondCutoff);
    }
    processSymmetries(
      modelData[i].symmetries,
      atoms[i],
      options,
      modelData[i].cryst
    );
    if (options.duplicateAssemblyAtoms && !options.dontConnectDuplicatedAtoms && assignbonds)
      assignPDBBonds(atoms[i], options);
  }
  return atoms;
}

// node_modules/3dmol/src/parsers/utils/anumToSymbol.ts
var anumToSymbol = {
  1: "H",
  2: "He",
  3: "Li",
  4: "Be",
  5: "B",
  6: "C",
  7: "N",
  8: "O",
  9: "F",
  10: "Ne",
  11: "Na",
  12: "Mg",
  13: "Al",
  14: "Si",
  15: "P",
  16: "S",
  17: "Cl",
  18: "Ar",
  19: "K",
  20: "Ca",
  21: "Sc",
  22: "Ti",
  23: "V",
  24: "Cr",
  25: "Mn",
  26: "Fe",
  27: "Co",
  28: "Ni",
  29: "Cu",
  30: "Zn",
  31: "Ga",
  32: "Ge",
  33: "As",
  34: "Se",
  35: "Br",
  36: "Kr",
  37: "Rb",
  38: "Sr",
  39: "Y",
  40: "Zr",
  41: "Nb",
  42: "Mo",
  43: "Tc",
  44: "Ru",
  45: "Rh",
  46: "Pd",
  47: "Ag",
  48: "Cd",
  49: "In",
  50: "Sn",
  51: "Sb",
  52: "Te",
  53: "I",
  54: "Xe",
  55: "Cs",
  56: "Ba",
  71: "Lu",
  72: "Hf",
  73: "Ta",
  74: "W",
  75: "Re",
  76: "Os",
  77: "Ir",
  78: "Pt",
  79: "Au",
  80: "Hg",
  81: "Tl",
  82: "Pb",
  83: "Bi",
  84: "Po",
  85: "At",
  86: "Rn",
  87: "Fr",
  88: "Ra",
  104: "Rf",
  105: "Db",
  106: "Sg",
  107: "Bh",
  108: "Hs",
  109: "Mt",
  110: "Ds",
  111: "Rg",
  112: "Cn",
  113: "Nh",
  114: "Fl",
  115: "Mc",
  116: "Lv",
  117: "Ts",
  118: "Og",
  57: "La",
  58: "Ce",
  59: "Pr",
  60: "Nd",
  61: "Pm",
  62: "Sm",
  63: "Eu",
  64: "Gd",
  65: "Tb",
  66: "Dy",
  67: "Ho",
  68: "Er",
  69: "Tm",
  70: "Yb",
  89: "Ac",
  90: "Th",
  91: "Pa",
  92: "U",
  93: "Np",
  94: "Pu",
  95: "Am",
  96: "Cm",
  97: "Bk",
  98: "Cf",
  99: "Es",
  100: "Fm",
  101: "Md",
  102: "No"
};

// node_modules/3dmol/src/parsers/CUBE.ts
function CUBE(str, options) {
  options = options || {};
  const atoms = [[]];
  let lines = str.split(/\r?\n/);
  const assignbonds = options.assignBonds === void 0 ? true : options.assignBonds;
  if (lines.length < 6) return atoms;
  let lineArr = lines[2].replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
  const natoms = Math.abs(parseFloat(lineArr[0]));
  let cryst = {
    origin: void 0,
    size: void 0,
    unit: void 0,
    matrix4: void 0,
    matrix: void 0
  };
  const origin = cryst.origin = new Vector3(
    parseFloat(lineArr[1]),
    parseFloat(lineArr[2]),
    parseFloat(lineArr[3])
  );
  lineArr = lines[3].replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
  lineArr = lines[3].replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
  const convFactor = lineArr[0] > 0 ? 0.529177 : 1;
  origin.multiplyScalar(convFactor);
  const nX = Math.abs(lineArr[0]);
  const xVec = new Vector3(
    parseFloat(lineArr[1]),
    parseFloat(lineArr[2]),
    parseFloat(lineArr[3])
  ).multiplyScalar(convFactor);
  lineArr = lines[4].replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
  const nY = Math.abs(lineArr[0]);
  const yVec = new Vector3(
    parseFloat(lineArr[1]),
    parseFloat(lineArr[2]),
    parseFloat(lineArr[3])
  ).multiplyScalar(convFactor);
  lineArr = lines[5].replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
  const nZ = Math.abs(lineArr[0]);
  const zVec = new Vector3(
    parseFloat(lineArr[1]),
    parseFloat(lineArr[2]),
    parseFloat(lineArr[3])
  ).multiplyScalar(convFactor);
  cryst.size = { x: nX, y: nY, z: nZ };
  cryst.unit = new Vector3(xVec.x, yVec.y, zVec.z);
  if (xVec.y != 0 || xVec.z != 0 || yVec.x != 0 || yVec.z != 0 || zVec.x != 0 || zVec.y != 0) {
    cryst.matrix4 = new Matrix4(
      xVec.x,
      yVec.x,
      zVec.x,
      0,
      xVec.y,
      yVec.y,
      zVec.y,
      0,
      xVec.z,
      yVec.z,
      zVec.z,
      0,
      0,
      0,
      0,
      1
    );
    let t = new Matrix4().makeTranslation(origin.x, origin.y, origin.z);
    cryst.matrix4 = cryst.matrix4.multiplyMatrices(t, cryst.matrix4);
    cryst.matrix = cryst.matrix4.matrix3FromTopLeft();
    cryst.origin = new Vector3(0, 0, 0);
    cryst.unit = new Vector3(1, 1, 1);
  }
  atoms.modelData = [{ cryst }];
  lines = lines.splice(6, natoms);
  var start = atoms[atoms.length - 1].length;
  var end = start + lines.length;
  for (var i = start; i < end; ++i) {
    var atom = {};
    atom.serial = i;
    var line = lines[i - start];
    var tokens = line.replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
    atom.elem = anumToSymbol[tokens[0]];
    atom.x = parseFloat(tokens[2]) * convFactor;
    atom.y = parseFloat(tokens[3]) * convFactor;
    atom.z = parseFloat(tokens[4]) * convFactor;
    atom.hetflag = true;
    atom.bonds = [];
    atom.bondOrder = [];
    atom.properties = {};
    atoms[atoms.length - 1].push(atom);
  }
  if (assignbonds) {
    for (let i2 = 0; i2 < atoms.length; i2++) assignBonds(atoms[i2], options);
  }
  return atoms;
}

// node_modules/3dmol/src/parsers/utils/atomNameToElem.ts
function atomNameToElem(name, nothetero) {
  let elem = name.replace(/ /g, "");
  if (elem.length > 0 && elem[0] === "H" && elem !== "Hg" && elem !== "He" && elem !== "Hf" && elem !== "Hs" && elem !== "Ho") {
    elem = "H";
  }
  if (elem.length > 1) {
    elem = elem[0].toUpperCase() + elem.substring(1).toLowerCase();
    if (bondTable[elem] === void 0) {
      elem = elem[0];
    } else if (nothetero) {
      if (elem === "Ca") {
        elem = "C";
      } else if (elem === "Cd") {
        elem = "C";
      }
    }
  }
  return elem;
}

// node_modules/3dmol/src/parsers/GRO.ts
function GRO(str, options) {
  const allatoms = [];
  const lines = str.split(/\r?\n|\r/);
  while (lines.length > 0) {
    const atomCount = parseInt(lines[1]);
    const breakCondition = lines.length < 3 || isNaN(atomCount) || atomCount <= 0 || lines.length < atomCount + 3;
    if (breakCondition) break;
    const atoms = [];
    allatoms.push(atoms);
    let offset = 2;
    const start = atoms.length;
    const end = start + atomCount;
    for (let i = start; i < end; i++) {
      const line = lines[offset++];
      const atom = {};
      atom.serial = i;
      atom.atom = line.slice(10, 15).trim();
      atom.elem = atomNameToElem(atom.atom, true);
      atom.x = 10 * parseFloat(line.slice(20, 28));
      atom.y = 10 * parseFloat(line.slice(28, 36));
      atom.z = 10 * parseFloat(line.slice(36, 44));
      atom.resi = parseInt(line.slice(0, 5));
      atom.resn = line.slice(5, 10).trim();
      atom.bonds = [];
      atom.bondOrder = [];
      atom.properties = {};
      if (line.length > 44) {
        atom.dx = 10 * parseFloat(line.slice(44, 52));
        atom.dy = 10 * parseFloat(line.slice(52, 60));
        atom.dz = 10 * parseFloat(line.slice(60, 68));
      }
      atoms[i] = atom;
    }
    if (lines.length <= offset + 3) {
      const last = lines[offset++];
      const box = last.trim().split(/\s+/);
      if (box.length === 3) {
        allatoms.box = box.map((value) => parseFloat(value) * 10);
      }
    }
    lines.splice(0, ++offset);
  }
  for (let i = 0; i < allatoms.length; i++) {
    assignPDBBonds(allatoms[i], options);
  }
  return allatoms;
}

// node_modules/3dmol/src/parsers/LAMMPSTRJ.ts
var dic = {
  id: "serial",
  type: "atom",
  element: "elem",
  q: "charge",
  radius: "radius",
  x: "x",
  xu: "x",
  xs: "x",
  xsu: "x",
  y: "y",
  yu: "y",
  ys: "y",
  ysu: "y",
  z: "z",
  zu: "z",
  zs: "z",
  zsu: "z"
};
function LAMMPSTRJ(str, options) {
  const atoms = [];
  const lines = str.split(/\r?\n|\r/);
  let offset = 0;
  let atomCount = 0;
  let start = 0;
  while (start < lines.length - 9) {
    for (var j = start; j < lines.length; j++) {
      if (lines[j].match(/ITEM: NUMBER OF ATOMS/))
        atomCount = parseInt(lines[j + 1]);
      if (lines[j].match(/ITEM: ATOMS/)) {
        offset = j + 1;
        break;
      }
    }
    const types = lines[offset - 1].replace("ITEM: ATOMS ", "").split(" ");
    atoms.push([]);
    for (let j2 = offset; j2 < offset + atomCount; j2++) {
      const atom = {};
      const properties = {};
      const tokens = lines[j2].split(" ");
      for (let k = 0; k < tokens.length; k++) {
        const prop = dic[types[k]];
        if (prop !== void 0) {
          if (prop === "serial") atom[prop] = parseInt(tokens[k]);
          else if (prop === "x" || prop === "y" || prop === "z")
            atom[prop] = parseFloat(tokens[k]);
          else if (prop === "charge" || prop === "radius")
            properties[prop] = parseFloat(tokens[k]);
          else atom[prop] = tokens[k];
        }
        atom.properties = properties;
        atom.bonds = [];
        atom.bondOrder = [];
      }
      atoms[atoms.length - 1][j2 - offset] = atom;
    }
    start = offset + atomCount - 1;
  }
  if (options.assignBonds) {
    for (let i = 0; i < atoms.length; i++) assignBonds(atoms[i], options);
  }
  return atoms;
}

// node_modules/3dmol/src/parsers/MOL2.ts
var SYBYLtoElem = {
  "C.1": "C",
  "C1": "C",
  "C.2": "C",
  "C2": "C",
  "C.3": "C",
  "C3": "C",
  "C.ar": "C",
  "Car": "C",
  "C.cat": "C",
  "Ccat": "C",
  "H.spc": "H",
  "Hspc": "H",
  "H.t3p": "H",
  "Ht3p": "H",
  "N.1": "N",
  "N1": "N",
  "N.2": "N",
  "N2": "N",
  "N.3": "N",
  "N3": "N",
  "N.4": "N",
  "N4": "N",
  "N.am": "N",
  "Nam": "N",
  "N.ar": "N",
  "Nar": "N",
  "N.p13": "N",
  "Np13": "N",
  "O.2": "O",
  "O2": "O",
  "O.3": "O",
  "O3": "O",
  "O.co2": "O",
  "Oco2": "O",
  "O.spc": "O",
  "Ospc": "O",
  "O.t3p": "O",
  "Ot3p": "O",
  "P.3": "P",
  "P3": "P",
  "S.2": "S",
  "S2": "S",
  "S.3": "S",
  "S3": "S",
  "S.o": "S",
  "So": "S",
  "S.o2": "S",
  "So2": "S"
};
function MOL2(str, options) {
  var atoms = [[]];
  var noH = false;
  if (typeof options.keepH !== "undefined") noH = !options.keepH;
  var mol_pos = str.search(/@<TRIPOS>MOLECULE/);
  var atom_pos = str.search(/@<TRIPOS>ATOM/);
  if (mol_pos == -1 || atom_pos == -1) return atoms;
  var lines = str.substring(mol_pos).split(/\r?\n|\r/);
  while (lines.length > 0) {
    var serialToIndex = [];
    var tokens = lines[2].replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
    var natoms = parseInt(tokens[0]);
    var nbonds = 0;
    if (tokens.length > 1) nbonds = parseInt(tokens[1]);
    var offset = 4;
    var i;
    for (i = 3; i < lines.length; i++) {
      if (lines[i] == "@<TRIPOS>ATOM") {
        offset = i + 1;
        break;
      }
    }
    var start = atoms[atoms.length - 1].length;
    var end = start + natoms;
    var line;
    for (i = start; i < end; i++) {
      line = lines[offset++];
      tokens = line.replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
      var atom = {};
      var elem = tokens[5];
      if (SYBYLtoElem[elem] !== void 0) {
        elem = SYBYLtoElem[elem];
      } else {
        elem = elem.split(".")[0];
        elem = elem[0].toUpperCase() + elem.substring(1).toLowerCase();
      }
      atom.atom = tokens[1];
      atom.elem = elem;
      if (atom.elem == "H" && noH) {
      } else {
        var index = atoms[atoms.length - 1].length;
        var serial = parseInt(tokens[0]);
        atom.serial = serial;
        atom.x = parseFloat(tokens[2]);
        atom.y = parseFloat(tokens[3]);
        atom.z = parseFloat(tokens[4]);
        atom.atom = tokens[5];
        var charge = parseFloat(tokens[8]);
        atom.index = index;
        atom.bonds = [];
        atom.bondOrder = [];
        atom.properties = {
          charge,
          partialCharge: charge
        };
        serialToIndex[serial] = index;
        atoms[atoms.length - 1].push(atom);
      }
    }
    var bonds_found = false;
    while (offset < lines.length) {
      if (lines[offset++] == "@<TRIPOS>BOND") {
        bonds_found = true;
        break;
      }
    }
    if (bonds_found && nbonds) {
      for (i = 0; i < nbonds; i++) {
        line = lines[offset++];
        tokens = line.replace(/^\s+/, "").replace(/\s+/g, " ").split(" ");
        var from = parseInt(tokens[1]);
        var fromAtom = atoms[atoms.length - 1][serialToIndex[from]];
        var to = parseInt(tokens[2]);
        var toAtom = atoms[atoms.length - 1][serialToIndex[to]];
        var order = parseInt(tokens[3]);
        if (isNaN(order)) order = 1;
        if (fromAtom !== void 0 && toAtom !== void 0) {
          fromAtom.bonds.push(serialToIndex[to]);
          fromAtom.bondOrder.push(order);
          toAtom.bonds.push(serialToIndex[from]);
          toAtom.bondOrder.push(order);
        }
      }
    }
    if (options.multimodel) {
      if (!options.onemol) atoms.push([]);
      lines.splice(0, offset);
      str = lines.join("\n");
      continue;
    } else {
      break;
    }
  }
  return atoms;
}

// node_modules/3dmol/src/parsers/utils/isEmpty.ts
function isEmpty(obj) {
  for (const _ in obj) {
    return false;
  }
  return true;
}

// node_modules/3dmol/src/parsers/utils/validateBonds.ts
function validateBonds(atomsarray, serialToIndex) {
  for (let i = 0, n = atomsarray.length; i < n; i++) {
    const atom = atomsarray[i];
    for (let b = 0; b < atom.bonds.length; b++) {
      const a2i = atom.bonds[b];
      const atom2 = atomsarray[a2i];
      const atomi = serialToIndex[atom.serial];
      if (atom2 && atomi) {
        const a1i = atom2.bonds.indexOf(atomi);
        if (a1i < 0) {
          atom2.bonds.push(atomi);
          atom2.bondOrder.push(atom.bondOrder[b]);
        }
      }
    }
  }
}

// node_modules/3dmol/src/parsers/utils/getSinglePDB.ts
function getSinglePDB(lines, options, sslookup) {
  const atoms = [];
  const assignbonds = options.assignBonds === void 0 ? true : options.assignBonds;
  const noH = !options.keepH;
  const ignoreStruct = !!options.noSecondaryStructure;
  const computeStruct = !options.noComputeSecondaryStructure;
  const noAssembly = !options.doAssembly;
  const selAltLoc = options.altLoc ? options.altLoc : "A";
  const modelData = { symmetries: [], cryst: void 0 };
  let atom;
  let remainingLines = [];
  const serialToIndex = [];
  let line;
  const seenbonds = {};
  for (let i = 0; i < lines.length; i++) {
    line = lines[i].replace(/^\s*/, "");
    const recordName = line.substring(0, 6);
    let startChain, startResi, endResi;
    if (recordName.indexOf("END") === 0) {
      remainingLines = lines.slice(i + 1);
      if (recordName === "END") {
        for (const prop in sslookup) {
          if (sslookup.hasOwnProperty(prop)) {
            delete sslookup[prop];
          }
        }
      }
      break;
    } else if (recordName === "ATOM  " || recordName === "HETATM") {
      let resn, chain, resi, icode, x2, y2, z2, hetflag, elem, serial, altLoc, b;
      altLoc = line.substring(16, 17);
      if (altLoc !== " " && altLoc !== selAltLoc && selAltLoc !== "*") continue;
      serial = parseInt(line.substring(6, 11));
      atom = line.substring(12, 16).replace(/ /g, "");
      resn = line.substring(17, 20).replace(/ /g, "");
      chain = line.substring(21, 22);
      resi = parseInt(line.substring(22, 26));
      icode = line.substring(26, 27);
      x2 = parseFloat(line.substring(30, 38));
      y2 = parseFloat(line.substring(38, 46));
      z2 = parseFloat(line.substring(46, 54));
      b = parseFloat(line.substring(60, 68));
      elem = line.substring(76, 78).replace(/ /g, "");
      if (elem === "" || bondTable[elem] === void 0) {
        elem = atomNameToElem(line.substring(12, 14), line[0] == "A");
      } else {
        elem = elem[0].toUpperCase() + elem.substring(1).toLowerCase();
      }
      if (elem === "H" && noH) continue;
      if (recordName[0] == "H") hetflag = true;
      else hetflag = false;
      serialToIndex[serial] = atoms.length;
      atoms.push({
        resn,
        x: x2,
        y: y2,
        z: z2,
        elem,
        hetflag,
        altLoc,
        chain,
        resi,
        icode,
        rescode: resi + (icode !== " " ? "^" + icode : ""),
        // combo
        // resi
        // and
        // icode
        serial,
        atom,
        bonds: [],
        ss: "c",
        bondOrder: [],
        properties: {},
        b,
        pdbline: line
      });
    } else if (recordName === "SHEET ") {
      startChain = line.substring(21, 22);
      startResi = parseInt(line.substring(22, 26));
      endResi = parseInt(line.substring(33, 37));
      if (!(startChain in sslookup)) {
        sslookup[startChain] = {};
      }
      sslookup[startChain][startResi] = "s1";
      for (let res = startResi + 1; res < endResi; res++) {
        sslookup[startChain][res] = "s";
      }
      sslookup[startChain][endResi] = "s2";
    } else if (recordName === "CONECT") {
      const from = parseInt(line.substring(6, 11));
      const fromindex = serialToIndex[from];
      const fromAtom = atoms[fromindex];
      const coffsets = [11, 16, 21, 26];
      for (let j = 0; j < 4; j++) {
        const to = parseInt(line.substring(coffsets[j], coffsets[j] + 5));
        const toindex = serialToIndex[to];
        let from_to = fromindex + ":" + toindex;
        const toAtom = atoms[toindex];
        if (fromAtom !== void 0 && toAtom !== void 0) {
          if (!seenbonds[from_to]) {
            seenbonds[from_to] = 1;
            if (fromAtom.bonds.length == 0 || fromAtom.bonds[fromAtom.bonds.length - 1] !== toindex) {
              fromAtom.bonds.push(toindex);
              fromAtom.bondOrder.push(1);
            }
          } else {
            seenbonds[from_to] += 1;
            for (let bi = 0; bi < fromAtom.bonds.length; bi++) {
              if (fromAtom.bonds[bi] == toindex) {
                const newbo = seenbonds[from_to];
                if (newbo >= 4) {
                  fromAtom.bondOrder[bi] = 1;
                } else {
                  fromAtom.bondOrder[bi] = newbo;
                }
              }
            }
          }
        }
      }
    } else if (recordName === "HELIX ") {
      startChain = line.substring(19, 20);
      startResi = parseInt(line.substring(21, 25));
      endResi = parseInt(line.substring(33, 37));
      if (!(startChain in sslookup)) {
        sslookup[startChain] = {};
      }
      sslookup[startChain][startResi] = "h1";
      for (let res = startResi + 1; res < endResi; res++) {
        sslookup[startChain][res] = "h";
      }
      sslookup[startChain][endResi] = "h2";
    } else if (!noAssembly && recordName === "REMARK" && line.substring(13, 18) === "BIOMT") {
      let n;
      let matrix = new Matrix4();
      for (n = 1; n <= 3; n++) {
        line = lines[i].replace(/^\s*/, "");
        if (parseInt(line.substring(18, 19)) == n) {
          matrix.elements[n - 1] = parseFloat(line.substring(23, 33));
          matrix.elements[n - 1 + 4] = parseFloat(line.substring(33, 43));
          matrix.elements[n - 1 + 8] = parseFloat(line.substring(43, 53));
          matrix.elements[n - 1 + 12] = parseFloat(line.substring(53));
          i++;
        } else {
          while (line.substring(13, 18) === "BIOMT") {
            i++;
            line = lines[i].replace(/^\s*/, "");
          }
        }
      }
      matrix.elements[3] = 0;
      matrix.elements[7] = 0;
      matrix.elements[11] = 0;
      matrix.elements[15] = 1;
      modelData.symmetries.push(matrix);
      i--;
    } else if (recordName === "CRYST1") {
      let a, b, c, alpha, beta, gamma;
      a = parseFloat(line.substring(7, 15));
      b = parseFloat(line.substring(16, 24));
      c = parseFloat(line.substring(25, 33));
      alpha = parseFloat(line.substring(34, 40));
      beta = parseFloat(line.substring(41, 47));
      gamma = parseFloat(line.substring(48, 54));
      modelData.cryst = {
        a,
        b,
        c,
        alpha,
        beta,
        gamma
      };
    } else if (recordName === "ANISOU") {
      const serial = parseInt(line.substring(6, 11));
      const anisouAtomIndex = serialToIndex[serial];
      const anisouAtom = atoms[anisouAtomIndex];
      if (anisouAtom) {
        const vals = line.substring(30).trim().split(/\s+/);
        const uMat = {
          u11: parseInt(vals[0]),
          u22: parseInt(vals[1]),
          u33: parseInt(vals[2]),
          u12: parseInt(vals[3]),
          u13: parseInt(vals[4]),
          u23: parseInt(vals[5])
        };
        anisouAtom.uMat = uMat;
      }
    }
  }
  validateBonds(atoms, serialToIndex);
  if (assignbonds) assignPDBBonds(atoms, options);
  if (!noAssembly)
    processSymmetries(modelData.symmetries, atoms, options, modelData.cryst);
  if (computeStruct && !ignoreStruct) {
    computeSecondaryStructure(atoms, options.hbondCutoff);
  }
  if (!isEmpty(sslookup)) {
    for (let i = 0; i < atoms.length; i++) {
      const atom2 = atoms[i];
      if (atom2 === void 0) continue;
      if (atom2.chain in sslookup && atom2.resi in sslookup[atom2.chain]) {
        const code = sslookup[atom2.chain][atom2.resi];
        atom2.ss = code[0];
        if (code.length > 1) {
          if (code[1] == "1") atom2.ssbegin = true;
          else if (code[1] == "2") atom2.ssend = true;
        }
      }
    }
  }
  return [atoms, modelData, remainingLines];
}

// node_modules/3dmol/src/parsers/PDB.ts
function PDB(str, options) {
  options = options || {};
  var atoms = [];
  var sslookup = {};
  atoms.modelData = [];
  var lines = str.split(/\r?\n|\r/);
  while (lines.length > 0) {
    var pdbinfo = getSinglePDB(lines, options, sslookup);
    var modelatoms = pdbinfo[0];
    var modelData = pdbinfo[1];
    lines = pdbinfo[2];
    if (modelatoms.length == 0) {
      continue;
    }
    if (options.multimodel && options.onemol && atoms.length > 0) {
      var inc = atoms[0].length;
      for (var i = 0; i < modelatoms.length; i++) {
        var atom = modelatoms[i];
        atom.index = i;
        for (var b = 0; b < atom.bonds.length; b++) {
          atom.bonds[b] += inc;
        }
        atoms[0].push(atom);
      }
    } else {
      atoms.modelData.push(modelData);
      atoms.push(modelatoms);
    }
    if (!options.multimodel) {
      break;
    }
  }
  return atoms;
}

// node_modules/3dmol/src/parsers/SDF.ts
var apply3DmolStyle = function(jsonStr, atoms, serialToIndex, start) {
  let styleObj;
  try {
    styleObj = JSON.parse(jsonStr);
  } catch (e) {
    console.warn("3DMOL_STYLE: invalid JSON: " + jsonStr);
    return;
  }
  const frameIdx = atoms.length - 1;
  const frameAtoms = atoms[frameIdx];
  if (styleObj.bonds && typeof styleObj.bonds === "object") {
    const bonds = styleObj.bonds;
    for (const bondKey in bonds) {
      if (!bonds.hasOwnProperty(bondKey)) continue;
      const parts = bondKey.split("-");
      if (parts.length !== 2) continue;
      const serial1 = parseInt(parts[0]) - 1 + start;
      const serial2 = parseInt(parts[1]) - 1 + start;
      const idx1 = serialToIndex[serial1];
      const idx2 = serialToIndex[serial2];
      if (idx1 == null || idx2 == null) continue;
      const bondProps = bonds[bondKey];
      const lowerIdx = idx1 < idx2 ? idx1 : idx2;
      const higherIdx = idx1 < idx2 ? idx2 : idx1;
      const lowerAtom = frameAtoms[lowerIdx];
      const bondPos = lowerAtom.bonds.indexOf(higherIdx);
      if (bondPos < 0) continue;
      if (!lowerAtom.bondStyles) lowerAtom.bondStyles = [];
      if (!lowerAtom.bondStyles[bondPos]) lowerAtom.bondStyles[bondPos] = {};
      if (idx1 > idx2) {
        if (bondProps.color1 || bondProps.color2) {
          [bondProps.color1, bondProps.color2] = [bondProps.color2, bondProps.color1];
        }
      }
      Object.assign(lowerAtom.bondStyles[bondPos], bondProps);
    }
    delete styleObj.bonds;
  }
  if (Object.keys(styleObj).length > 0) {
    atoms.modelData[frameIdx].style = styleObj;
  }
};
var parseSDProperties = function(lines, offset, atoms, serialToIndex, start) {
  while (offset < lines.length && !lines[offset].startsWith("M  END")) offset++;
  if (offset < lines.length) offset++;
  while (offset < lines.length) {
    const line = lines[offset];
    let trimmed = line.trim();
    offset++;
    if (trimmed === "$$$$") return offset;
    const match = line.match(/^>\s*<([^>]+)>/);
    if (!match) continue;
    const propName = match[1].trim();
    const data = [];
    while (offset < lines.length) {
      trimmed = lines[offset].trim();
      if (trimmed === "" || trimmed === "$$$$" || lines[offset].charAt(0) === ">") break;
      data.push(lines[offset]);
      offset++;
    }
    if (propName === "3DMOL_STYLE" && data.length > 0) {
      apply3DmolStyle(data.join(" ").trim(), atoms, serialToIndex, start);
    }
  }
  return offset;
};
var addBond = function(curFrame, from, to, order) {
  curFrame[from].bonds.push(to);
  curFrame[from].bondOrder.push(order);
  curFrame[to].bonds.push(from);
  curFrame[to].bondOrder.push(order);
};
var parseV2000 = function(lines, options) {
  const atoms = [[]];
  const modelData = atoms.modelData = [];
  modelData.push({});
  const noH = typeof options.keepH !== "undefined" ? !options.keepH : false;
  let lineIndex = 0;
  while (lineIndex < lines.length) {
    if (lines.length - lineIndex < 4) break;
    const atomCount = parseInt(lines[lineIndex + 3].substring(0, 3));
    if (isNaN(atomCount) || atomCount <= 0) break;
    const bondCount = parseInt(lines[lineIndex + 3].substring(3, 6));
    let offset = 4;
    if (lines.length - lineIndex < 4 + atomCount + bondCount) break;
    const serialToIndex = [];
    const curFrame = atoms[atoms.length - 1];
    const start = curFrame.length;
    const end = start + atomCount;
    for (let i = start; i < end; i++, offset++) {
      const line = lines[lineIndex + offset];
      const atom = {};
      const elem = line.substring(31, 34).replace(/ /g, "");
      atom.atom = atom.elem = elem[0].toUpperCase() + elem.substring(1).toLowerCase();
      if (atom.elem !== "H" || !noH) {
        atom.serial = i;
        serialToIndex[i] = curFrame.length;
        atom.x = parseFloat(line.substring(0, 10));
        atom.y = parseFloat(line.substring(10, 20));
        atom.z = parseFloat(line.substring(20, 30));
        atom.hetflag = true;
        atom.bonds = [];
        atom.bondOrder = [];
        atom.properties = {};
        atom.index = curFrame.length;
        curFrame.push(atom);
      }
    }
    for (let i = 0; i < bondCount; i++, offset++) {
      const line = lines[lineIndex + offset];
      const from = serialToIndex[parseInt(line.substring(0, 3)) - 1 + start];
      const to = serialToIndex[parseInt(line.substring(3, 6)) - 1 + start];
      const order = parseFloat(line.substring(6));
      if (typeof from != "undefined" && typeof to != "undefined") {
        addBond(curFrame, from, to, order);
      }
    }
    lineIndex = parseSDProperties(lines, lineIndex + offset, atoms, serialToIndex, start);
    if (!options.multimodel) break;
    if (!options.onemol) {
      atoms.push([]);
      modelData.push({});
    }
  }
  return atoms;
};
var parseV3000 = function(lines, options) {
  const atoms = [[]];
  const modelData = atoms.modelData = [];
  modelData.push({});
  const noH = typeof options.keepH !== "undefined" ? !options.keepH : false;
  let lineIndex = 0;
  while (lineIndex < lines.length) {
    if (lines.length - lineIndex < 8) break;
    if (!lines[lineIndex + 4].startsWith("M  V30 BEGIN CTAB")) break;
    if (!lines[lineIndex + 5].startsWith("M  V30 COUNTS") || lines[lineIndex + 5].length < 14) break;
    const counts = lines[lineIndex + 5].substring(13).match(/\S+/g);
    if (counts.length < 2) break;
    const atomCount = parseInt(counts[0]);
    if (isNaN(atomCount) || atomCount <= 0) break;
    const bondCount = parseInt(counts[1]);
    let offset = 7;
    if (lines.length - lineIndex < 8 + atomCount + bondCount)
      break;
    const serialToIndex = [];
    const curFrame = atoms[atoms.length - 1];
    const start = curFrame.length;
    const end = start + atomCount;
    for (let i = start; i < end; i++, offset++) {
      const line = lines[lineIndex + offset];
      const atomParts = line.substring(6).match(/\S+/g);
      if (atomParts.length > 4) {
        const atom = {};
        const elem = atomParts[1].replace(/ /g, "");
        atom.atom = atom.elem = elem[0].toUpperCase() + elem.substring(1).toLowerCase();
        if (atom.elem !== "H" || !noH) {
          atom.serial = i;
          serialToIndex[i] = curFrame.length;
          atom.x = parseFloat(atomParts[2]);
          atom.y = parseFloat(atomParts[3]);
          atom.z = parseFloat(atomParts[4]);
          atom.hetflag = true;
          atom.bonds = [];
          atom.bondOrder = [];
          atom.properties = {};
          atom.index = curFrame.length;
          curFrame.push(atom);
        }
      }
    }
    if (lines[lineIndex + offset] === "M  V30 END ATOM") offset++;
    else break;
    if (bondCount !== 0 && lines[lineIndex + offset] === "M  V30 BEGIN BOND") offset++;
    else break;
    for (let i = 0; i < bondCount; i++, offset++) {
      const line = lines[lineIndex + offset];
      const bondParts = line.substring(6).match(/\S+/g);
      if (bondParts.length > 3) {
        const from = serialToIndex[parseInt(bondParts[2]) - 1 + start];
        const to = serialToIndex[parseInt(bondParts[3]) - 1 + start];
        const order = parseFloat(bondParts[1]);
        if (typeof from != "undefined" && typeof to != "undefined") {
          addBond(curFrame, from, to, order);
        }
      }
    }
    lineIndex = parseSDProperties(lines, lineIndex + offset, atoms, serialToIndex, start);
    if (!options.multimodel) break;
    if (!options.onemol) {
      atoms.push([]);
      modelData.push({});
    }
  }
  return atoms;
};
function SDF(str, options) {
  let molformat = "V2000";
  const lines = str.split(/\r?\n|\r/);
  if (lines.length > 3 && lines[3].length > 38) {
    molformat = lines[3].substring(34, 39);
  }
  if (molformat === "V2000") {
    return parseV2000(lines, options);
  } else if (molformat === "V3000") {
    return parseV3000(lines, options);
  }
  return [[""]];
}

// node_modules/3dmol/src/parsers/VASP.ts
function VASP(str, options = {}) {
  var atoms = [[]];
  var lattice = {};
  const assignbonds = options.assignBonds === void 0 ? true : options.assignBonds;
  var lines = str.replace(/^\s+/, "").split(/\r?\n/);
  if (lines.length < 3) {
    return atoms;
  }
  if (lines[1].match(/\d+/)) {
    lattice.length = parseFloat(lines[1]);
  } else {
    console.log(
      "Warning: second line of the vasp structure file must be a number"
    );
    return atoms;
  }
  if (lattice.length < 0) {
    console.log(
      "Warning: Vasp implementation for negative lattice lengths is not yet available"
    );
    return atoms;
  }
  lattice.xVec = new Float32Array(lines[2].replace(/^\s+/, "").split(/\s+/));
  lattice.yVec = new Float32Array(lines[3].replace(/^\s+/, "").split(/\s+/));
  lattice.zVec = new Float32Array(lines[4].replace(/^\s+/, "").split(/\s+/));
  var matrix = new Matrix3(
    lattice.xVec[0],
    lattice.xVec[1],
    lattice.xVec[2],
    lattice.yVec[0],
    lattice.yVec[1],
    lattice.yVec[2],
    lattice.zVec[0],
    lattice.zVec[1],
    lattice.zVec[2]
  );
  matrix.multiplyScalar(lattice.length);
  atoms.modelData = [{ symmetries: [], cryst: { matrix } }];
  var atomSymbols = lines[5].trim().split(/\s+/);
  var atomSpeciesNumber = new Int16Array(
    lines[6].trim().split(/\s+/)
  );
  var vaspMode = lines[7].trim();
  var selective = false;
  if (vaspMode.match(/S/)) {
    selective = true;
    vaspMode = lines[8].trim();
  }
  if (vaspMode.toLowerCase()[0] == "c") {
    vaspMode = "cartesian";
  } else if (vaspMode.toLowerCase()[0] == "d") {
    vaspMode = "direct";
  } else {
    console.log(
      "Warning: Unknown vasp mode in POSCAR file: mode must be either C(artesian) or D(irect)"
    );
    return atoms;
  }
  if (atomSymbols.length != atomSpeciesNumber.length) {
    console.log("Warning: declaration of atomary species wrong:");
    console.log(atomSymbols);
    console.log(atomSpeciesNumber);
    return atoms;
  }
  if (selective) {
    lines.splice(0, 9);
  } else {
    lines.splice(0, 8);
  }
  var atomCounter = 0;
  for (var i = 0, len = atomSymbols.length; i < len; i++) {
    var atomSymbol = atomSymbols[i];
    for (var j = 0, atomLen = atomSpeciesNumber[i]; j < atomLen; j++) {
      var coords = new Float32Array(
        lines[atomCounter + j].trim().split(/\s+/)
      );
      var atom = {};
      atom.elem = atomSymbol;
      if (vaspMode == "cartesian") {
        atom.x = lattice.length * coords[0];
        atom.y = lattice.length * coords[1];
        atom.z = lattice.length * coords[2];
      } else {
        atom.x = lattice.length * (coords[0] * lattice.xVec[0] + coords[1] * lattice.yVec[0] + coords[2] * lattice.zVec[0]);
        atom.y = lattice.length * (coords[0] * lattice.xVec[1] + coords[1] * lattice.yVec[1] + coords[2] * lattice.zVec[1]);
        atom.z = lattice.length * (coords[0] * lattice.xVec[2] + coords[1] * lattice.yVec[2] + coords[2] * lattice.zVec[2]);
      }
      atom.bonds = [];
      atom.bondOrder = [];
      atoms[0].push(atom);
    }
    atomCounter += atomSpeciesNumber[i];
  }
  if (assignbonds) {
    for (let i2 = 0; i2 < atoms.length; i2++) {
      assignBonds(atoms[i2], options);
    }
  }
  return atoms;
}

// node_modules/3dmol/src/parsers/XYZ.ts
function XYZ(str, options) {
  options = options || {};
  var atoms = [[]];
  var assignbonds = options.assignBonds === void 0 ? true : options.assignBonds;
  var lines = str.trimStart().split(/\r?\n|\r/);
  while (lines.length > 0) {
    if (lines.length < 3) break;
    var atomCount = parseInt(lines[0]);
    if (isNaN(atomCount) || atomCount <= 0) break;
    if (lines.length < atomCount + 2) break;
    var lattice_re = /Lattice\s*=\s*["\{\}]([^"\{\}]+)["\{\}]\s*/gi;
    var lattice_match = lattice_re.exec(lines[1]);
    if (lattice_match != null && lattice_match.length > 1) {
      var lattice = new Float32Array(lattice_match[1].split(/\s+/));
      var matrix = new Matrix3(
        lattice[0],
        lattice[3],
        lattice[6],
        lattice[1],
        lattice[4],
        lattice[7],
        lattice[2],
        lattice[5],
        lattice[8]
      );
      atoms.modelData = [{ cryst: { matrix } }];
    }
    var offset = 2;
    var start = atoms[atoms.length - 1].length;
    var end = start + atomCount;
    for (var i = start; i < end; i++) {
      var line = lines[offset++];
      var tokens = line.trim().split(/\s+/);
      var atom = {};
      atom.serial = i;
      var elem = tokens[0];
      atom.atom = atom.elem = elem[0].toUpperCase() + elem.substring(1, 2).toLowerCase();
      atom.x = parseFloat(tokens[1]);
      atom.y = parseFloat(tokens[2]);
      atom.z = parseFloat(tokens[3]);
      atom.hetflag = true;
      atom.bonds = [];
      atom.bondOrder = [];
      atom.properties = {};
      atoms[atoms.length - 1][i] = atom;
      if (tokens.length >= 7) {
        atom.dx = parseFloat(tokens[4]);
        atom.dy = parseFloat(tokens[5]);
        atom.dz = parseFloat(tokens[6]);
      }
    }
    if (options.multimodel) {
      atoms.push([]);
      lines.splice(0, offset);
    } else {
      break;
    }
  }
  if (assignbonds) {
    for (let i2 = 0; i2 < atoms.length; i2++) {
      assignBonds(atoms[i2], options);
    }
  }
  if (options.onemol) {
    var temp = atoms;
    atoms = [];
    atoms.push(temp[0]);
    for (let i2 = 1; i2 < temp.length; i2++) {
      let offset2 = atoms[0].length;
      for (let j = 0; j < temp[i2].length; j++) {
        let a = temp[i2][j];
        for (let k = 0; k < a.bonds.length; k++) {
          a.bonds[k] = a.bonds[k] + offset2;
        }
        a.index = atoms[0].length;
        a.serial = atoms[0].length;
        atoms[0].push(a);
      }
    }
  }
  return atoms;
}

// node_modules/3dmol/src/colors.ts
var Color = class _Color {
  constructor(r, g, b) {
    __publicField(this, "r", 0);
    __publicField(this, "g", 0);
    __publicField(this, "b", 0);
    if (arguments.length > 1 && typeof r === "number") {
      this.r = r || 0;
      this.g = g || 0;
      this.b = b || 0;
      return this;
    }
    return this.set(r || 0);
  }
  set(val) {
    if (val instanceof _Color) return val.clone();
    else if (typeof val === "number") this.setHex(val);
    else if (typeof val === "object") {
      this.r = val?.r || 0;
      this.g = val?.g || 0;
      this.b = val?.b || 0;
    }
    return this;
  }
  setHex(hex) {
    hex = Math.floor(hex);
    this.r = (hex >> 16 & 255) / 255;
    this.g = (hex >> 8 & 255) / 255;
    this.b = (hex & 255) / 255;
    return this;
  }
  getHex() {
    var R = Math.round(this.r * 255);
    var G = Math.round(this.g * 255);
    var B = Math.round(this.b * 255);
    return R << 16 | G << 8 | B;
  }
  clone() {
    return new _Color(this.r, this.g, this.b);
  }
  copy(color) {
    this.r = color.r;
    this.g = color.g;
    this.b = color.b;
    return this;
  }
  //return object that represents color components from 0 to 255
  scaled() {
    var ret = {};
    ret.r = Math.round(this.r * 255);
    ret.g = Math.round(this.g * 255);
    ret.b = Math.round(this.b * 255);
    ret.a = 1;
    return ret;
  }
};
var _CC = class _CC {
  static color(hex) {
    if (!hex) return _CC.cache[0];
    if (hex instanceof Color) {
      return hex;
    }
    if (typeof hex === "number" && typeof _CC.cache[hex] !== "undefined")
      return _CC.cache[hex];
    if (hex && Array.isArray(hex))
      return hex.map(_CC.color);
    let hexval = _CC.getHex(hex);
    let c = new Color(hexval);
    _CC.cache[hexval] = c;
    return c;
  }
  static getHex(hex) {
    if (Array.isArray(hex)) return hex.map(_CC.getHex);
    if (typeof hex === "string") {
      let hexs = hex;
      if (!isNaN(parseInt(hexs))) return parseInt(hexs);
      hexs = hexs.trim();
      if (hexs.length == 4 && hexs[0] == "#") {
        hexs = "#" + hexs[1] + hexs[1] + hexs[2] + hexs[2] + hexs[3] + hexs[3];
      }
      if (hexs.length == 7 && hexs[0] == "#") {
        return parseInt(hexs.substring(1), 16);
      }
      let m = _CC.rgbRegEx.exec(hexs);
      if (m) {
        if (m[1] != "") {
          console.log(
            "WARNING: Opacity value in rgba ignored.  Specify separately as opacity attribute."
          );
        }
        let ret = 0;
        for (let i = 2; i < 5; i++) {
          ret *= 256;
          let val2 = m[i].endsWith("%") ? 255 * parseFloat(m[i]) / 100 : parseFloat(m[i]);
          ret += Math.round(val2);
        }
        return ret;
      }
      let val = htmlColors[hexs.toLowerCase()];
      if (val !== void 0) {
        return val;
      } else {
        console.error("color not found", hex.toLowerCase(), htmlColors);
        return 0;
      }
    }
    return hex;
  }
};
__publicField(_CC, "rgbRegEx", /rgb(a?)\(\s*([^ ,\)\t]+)\s*,\s*([^ ,\)\t]+)\s*,\s*([^ ,\)\t]+)/i);
__publicField(_CC, "cache", { 0: new Color(0) });
var CC = _CC;
var htmlColors = {
  //htmlcolors
  aliceblue: 15792383,
  antiquewhite: 16444375,
  aqua: 65535,
  aquamarine: 8388564,
  azure: 15794175,
  beige: 16119260,
  bisque: 16770244,
  black: 0,
  blanchedalmond: 16772045,
  blue: 255,
  blueviolet: 9055202,
  brown: 10824234,
  burlywood: 14596231,
  cadetblue: 6266528,
  chartreuse: 8388352,
  chocolate: 13789470,
  coral: 16744272,
  cornflowerblue: 6591981,
  cornsilk: 16775388,
  crimson: 14423100,
  cyan: 65535,
  darkblue: 139,
  darkcyan: 35723,
  darkgoldenrod: 12092939,
  darkgray: 11119017,
  darkgrey: 11119017,
  darkgreen: 25600,
  darkkhaki: 12433259,
  darkmagenta: 9109643,
  darkolivegreen: 5597999,
  darkorange: 16747520,
  darkorchid: 10040012,
  darkred: 9109504,
  darksalmon: 15308410,
  darkseagreen: 9419919,
  darkslateblue: 4734347,
  darkslategray: 3100495,
  darkslategrey: 3100495,
  darkturquoise: 52945,
  darkviolet: 9699539,
  deeppink: 16716947,
  deepskyblue: 49151,
  dimgray: 6908265,
  dimgrey: 6908265,
  dodgerblue: 2003199,
  firebrick: 11674146,
  floralwhite: 16775920,
  forestgreen: 2263842,
  fuchsia: 16711935,
  gainsboro: 14474460,
  ghostwhite: 16316671,
  gold: 16766720,
  goldenrod: 14329120,
  gray: 8421504,
  grey: 8421504,
  green: 32768,
  greenyellow: 11403055,
  honeydew: 15794160,
  hotpink: 16738740,
  indianred: 13458524,
  indigo: 4915330,
  ivory: 16777200,
  khaki: 15787660,
  lavender: 15132410,
  lavenderblush: 16773365,
  lawngreen: 8190976,
  lemonchiffon: 16775885,
  lightblue: 11393254,
  lightcoral: 15761536,
  lightcyan: 14745599,
  lightgoldenrodyellow: 16448210,
  lightgray: 13882323,
  lightgrey: 13882323,
  lightgreen: 9498256,
  lightpink: 16758465,
  lightsalmon: 16752762,
  lightseagreen: 2142890,
  lightskyblue: 8900346,
  lightslategray: 7833753,
  lightslategrey: 7833753,
  lightsteelblue: 11584734,
  lightyellow: 16777184,
  lime: 65280,
  limegreen: 3329330,
  linen: 16445670,
  magenta: 16711935,
  maroon: 8388608,
  mediumaquamarine: 6737322,
  mediumblue: 205,
  mediumorchid: 12211667,
  mediumpurple: 9662683,
  mediumseagreen: 3978097,
  mediumslateblue: 8087790,
  mediumspringgreen: 64154,
  mediumturquoise: 4772300,
  mediumvioletred: 13047173,
  midnightblue: 1644912,
  mintcream: 16121850,
  mistyrose: 16770273,
  moccasin: 16770229,
  navajowhite: 16768685,
  navy: 128,
  oldlace: 16643558,
  olive: 8421376,
  olivedrab: 7048739,
  orange: 16753920,
  orangered: 16729344,
  orchid: 14315734,
  palegoldenrod: 15657130,
  palegreen: 10025880,
  paleturquoise: 11529966,
  palevioletred: 14381203,
  papayawhip: 16773077,
  peachpuff: 16767673,
  peru: 13468991,
  pink: 16761035,
  plum: 14524637,
  powderblue: 11591910,
  purple: 8388736,
  rebeccapurple: 6697881,
  red: 16711680,
  rosybrown: 12357519,
  royalblue: 4286945,
  saddlebrown: 9127187,
  salmon: 16416882,
  sandybrown: 16032864,
  seagreen: 3050327,
  seashell: 16774638,
  sienna: 10506797,
  silver: 12632256,
  skyblue: 8900331,
  slateblue: 6970061,
  slategray: 7372944,
  slategrey: 7372944,
  snow: 16775930,
  springgreen: 65407,
  steelblue: 4620980,
  tan: 13808780,
  teal: 32896,
  thistle: 14204888,
  tomato: 16737095,
  turquoise: 4251856,
  violet: 15631086,
  wheat: 16113331,
  white: 16777215,
  whitesmoke: 16119285,
  yellow: 16776960,
  yellowgreen: 10145074,
  //matplotlib single char colors
  "b": 255,
  // blue
  "g": 32768,
  // green
  "r": 16711680,
  // red
  "c": 49087,
  // cyan
  "m": 12517567,
  // magenta
  "y": 12566272,
  // yellow
  "k": 0,
  // black
  "w": 16777215
  // white  
};
var ssColors = {
  //names are in helix-sheet-coil order
  pyMol: { h: 16711680, s: 16776960, c: 65280 },
  Jmol: { h: 16711808, s: 16762880, c: 16777215 }
};
var rasmol = {
  H: 16777215,
  He: 16761035,
  HE: 16761035,
  Li: 11674146,
  LI: 11674146,
  B: 65280,
  C: 13158600,
  N: 9408511,
  O: 15728640,
  F: 14329120,
  Na: 255,
  NA: 255,
  Mg: 2263842,
  MG: 2263842,
  Al: 8421520,
  AL: 8421520,
  Si: 14329120,
  SI: 14329120,
  P: 16753920,
  S: 16762930,
  Cl: 65280,
  CL: 65280,
  Ca: 8421520,
  CA: 8421520,
  Ti: 8421520,
  TI: 8421520,
  Cr: 8421520,
  CR: 8421520,
  Mn: 8421520,
  MN: 8421520,
  Fe: 16753920,
  FE: 16753920,
  Ni: 10824234,
  NI: 10824234,
  Cu: 10824234,
  CU: 10824234,
  Zn: 10824234,
  ZN: 10824234,
  Br: 10824234,
  BR: 10824234,
  Ag: 8421520,
  AG: 8421520,
  I: 10494192,
  Ba: 16753920,
  BA: 16753920,
  Au: 14329120,
  AU: 14329120
};
var elementColors = {
  defaultColor: 16716947,
  /** Jmol-like element colors*/
  Jmol: {
    H: 16777215,
    He: 14286847,
    HE: 14286847,
    Li: 13402367,
    LI: 13402367,
    Be: 12779264,
    BE: 12779264,
    B: 16758197,
    C: 9474192,
    N: 3166456,
    O: 16715021,
    F: 9494608,
    Ne: 11789301,
    NE: 11789301,
    Na: 11230450,
    NA: 11230450,
    Mg: 9109248,
    MG: 9109248,
    Al: 12560038,
    AL: 12560038,
    Si: 1578e4,
    SI: 1578e4,
    P: 16744448,
    S: 16777008,
    Cl: 2093087,
    CL: 2093087,
    Ar: 8442339,
    AR: 8442339,
    K: 9388244,
    Ca: 4062976,
    CA: 4062976,
    Sc: 15132390,
    SC: 15132390,
    Ti: 12567239,
    TI: 12567239,
    V: 10921643,
    Cr: 9083335,
    CR: 9083335,
    Mn: 10255047,
    MN: 10255047,
    Fe: 14706227,
    FE: 14706227,
    Co: 15765664,
    CO: 15765664,
    Ni: 5296208,
    NI: 5296208,
    Cu: 13140019,
    CU: 13140019,
    Zn: 8224944,
    ZN: 8224944,
    Ga: 12750735,
    GA: 12750735,
    Ge: 6721423,
    GE: 6721423,
    As: 12419299,
    AS: 12419299,
    Se: 16752896,
    SE: 16752896,
    Br: 10889513,
    BR: 10889513,
    Kr: 6076625,
    KR: 6076625,
    Rb: 7351984,
    RB: 7351984,
    Sr: 65280,
    SR: 65280,
    Y: 9764863,
    Zr: 9756896,
    ZR: 9756896,
    Nb: 7586505,
    NB: 7586505,
    Mo: 5551541,
    MO: 5551541,
    Tc: 3907230,
    TC: 3907230,
    Ru: 2396047,
    RU: 2396047,
    Rh: 687500,
    RH: 687500,
    Pd: 27013,
    PD: 27013,
    Ag: 12632256,
    AG: 12632256,
    Cd: 16767375,
    CD: 16767375,
    In: 10909043,
    IN: 10909043,
    Sn: 6717568,
    SN: 6717568,
    Sb: 10380213,
    SB: 10380213,
    Te: 13924864,
    TE: 13924864,
    I: 9699476,
    Xe: 4366e3,
    XE: 4366e3,
    Cs: 5707663,
    CS: 5707663,
    Ba: 51456,
    BA: 51456,
    La: 7394559,
    LA: 7394559,
    Ce: 16777159,
    CE: 16777159,
    Pr: 14286791,
    PR: 14286791,
    Nd: 13107143,
    ND: 13107143,
    Pm: 10747847,
    PM: 10747847,
    Sm: 9437127,
    SM: 9437127,
    Eu: 6422471,
    EU: 6422471,
    Gd: 4587463,
    GD: 4587463,
    Tb: 3211207,
    TB: 3211207,
    Dy: 2097095,
    DY: 2097095,
    Ho: 65436,
    HO: 65436,
    Er: 58997,
    ER: 58997,
    Tm: 54354,
    TM: 54354,
    Yb: 48952,
    YB: 48952,
    Lu: 43812,
    LU: 43812,
    Hf: 5096191,
    HF: 5096191,
    Ta: 5089023,
    TA: 5089023,
    W: 2200790,
    Re: 2522539,
    RE: 2522539,
    Os: 2516630,
    OS: 2516630,
    Ir: 1528967,
    IR: 1528967,
    Pt: 13684960,
    PT: 13684960,
    Au: 16765219,
    AU: 16765219,
    Hg: 12105936,
    HG: 12105936,
    Tl: 10900557,
    TL: 10900557,
    Pb: 5724513,
    PB: 5724513,
    Bi: 10375093,
    BI: 10375093,
    Po: 11230208,
    PO: 11230208,
    At: 7688005,
    AT: 7688005,
    Rn: 4358806,
    RN: 4358806,
    Fr: 4325478,
    FR: 4325478,
    Ra: 32e3,
    RA: 32e3,
    Ac: 7384058,
    AC: 7384058,
    Th: 47871,
    TH: 47871,
    Pa: 41471,
    PA: 41471,
    U: 36863,
    Np: 33023,
    NP: 33023,
    Pu: 27647,
    PU: 27647,
    Am: 5528818,
    AM: 5528818,
    Cm: 7888099,
    CM: 7888099,
    Bk: 9064419,
    BK: 9064419,
    Cf: 10565332,
    CF: 10565332,
    Es: 11739092,
    ES: 11739092,
    Fm: 11739066,
    FM: 11739066,
    Md: 11734438,
    MD: 11734438,
    No: 12389767,
    NO: 12389767,
    Lr: 13041766,
    LR: 13041766,
    Rf: 13369433,
    RF: 13369433,
    Db: 13697103,
    DB: 13697103,
    Sg: 14221381,
    SG: 14221381,
    Bh: 14680120,
    BH: 14680120,
    Hs: 15073326,
    HS: 15073326,
    Mt: 15400998,
    MT: 15400998
  },
  /** rasmol-like element colors */
  rasmol,
  defaultColors: {
    ...rasmol
  },
  greenCarbon: {
    ...rasmol,
    C: 65280
  },
  cyanCarbon: {
    ...rasmol,
    C: 65535
  },
  magentaCarbon: {
    ...rasmol,
    C: 16711935
  },
  yellowCarbon: {
    ...rasmol,
    C: 16776960
  },
  whiteCarbon: {
    ...rasmol,
    C: 16777215
  },
  orangeCarbon: {
    ...rasmol,
    C: 16753920
  },
  purpleCarbon: {
    ...rasmol,
    C: 8388736
  },
  blueCarbon: {
    ...rasmol,
    C: 255
  }
};
var residues = {
  /** @property standard amino acid color scheme*/
  amino: {
    ALA: 13158600,
    ARG: 1334015,
    ASN: 56540,
    ASP: 15075850,
    CYS: 15132160,
    GLN: 56540,
    GLU: 15075850,
    GLY: 15461355,
    HIS: 8553170,
    ILE: 1016335,
    LEU: 1016335,
    LYS: 1334015,
    MET: 15132160,
    PHE: 3289770,
    PRO: 14456450,
    SER: 16422400,
    THR: 16422400,
    TRP: 11819700,
    TYR: 3289770,
    VAL: 1016335,
    ASX: 16738740,
    GLX: 16738740
  },
  /** @property shapely amino acid color scheme*/
  shapely: {
    ALA: 9240460,
    ARG: 124,
    ASN: 16743536,
    ASP: 10485826,
    CYS: 16777072,
    GLN: 16731212,
    GLU: 6684672,
    GLY: 16777215,
    HIS: 7368959,
    ILE: 19456,
    LEU: 4546117,
    LYS: 4671416,
    MET: 12099650,
    PHE: 5459026,
    PRO: 5395026,
    SER: 16740418,
    THR: 12078080,
    TRP: 5195264,
    TYR: 9203788,
    VAL: 16747775,
    ASX: 16711935,
    GLX: 16711935
  },
  /** @property nucleic acid color scheme*/
  nucleic: {
    A: 10526975,
    G: 16740464,
    I: 8454143,
    C: 16747595,
    T: 10551200,
    U: 16744576
  }
};
var chains = {
  /** @property chain based standard color scheme */
  atom: {
    A: 12636415,
    B: 11599792,
    C: 16761032,
    D: 16777088,
    E: 16761087,
    F: 11596016,
    G: 16765040,
    H: 15761536,
    I: 16113331,
    J: 49151,
    K: 13458524,
    L: 6737322,
    M: 10145074,
    N: 15631086,
    O: 52945,
    P: 65407,
    Q: 3978097,
    R: 139,
    S: 12433259,
    T: 25600,
    U: 8388608,
    V: 8421376,
    W: 8388736,
    X: 32896,
    Y: 12092939,
    Z: 11674146
  },
  /** @property hetatm color scheme */
  hetatm: {
    A: 9478351,
    B: 8441752,
    C: 13602992,
    D: 13619056,
    E: 13603023,
    F: 8437952,
    G: 13607008,
    H: 12603504,
    I: 12955267,
    J: 42959,
    K: 11881548,
    L: 5682578,
    M: 9090346,
    N: 12481214,
    O: 46753,
    P: 53103,
    Q: 3447649,
    R: 187,
    S: 10854235,
    T: 37888,
    U: 11534336,
    V: 11579392,
    W: 11534512,
    X: 45232,
    Y: 15250963,
    Z: 12726834
  }
};
var builtinColorSchemes = {
  /** secondary structure pymol */
  ssPyMol: { prop: "ss", map: ssColors.pyMol },
  ssJmol: { prop: "ss", map: ssColors.Jmol },
  Jmol: { prop: "elem", map: elementColors.Jmol },
  amino: { prop: "resn", map: residues.amino },
  shapely: { prop: "resn", map: residues.shapely },
  nucleic: { prop: "resn", map: residues.nucleic },
  chain: { prop: "chain", map: chains.atom },
  rasmol: { prop: "elem", map: elementColors.rasmol },
  default: { prop: "elem", map: elementColors.defaultColors },
  greenCarbon: { prop: "elem", map: elementColors.greenCarbon },
  chainHetatm: { prop: "chain", map: chains.hetatm },
  cyanCarbon: { prop: "elem", map: elementColors.cyanCarbon },
  magentaCarbon: { prop: "elem", map: elementColors.magentaCarbon },
  purpleCarbon: { prop: "elem", map: elementColors.purpleCarbon },
  whiteCarbon: { prop: "elem", map: elementColors.whiteCarbon },
  orangeCarbon: { prop: "elem", map: elementColors.orangeCarbon },
  yellowCarbon: { prop: "elem", map: elementColors.yellowCarbon },
  blueCarbon: { prop: "elem", map: elementColors.blueCarbon }
};

// entry.ts
var parsers = { cif: CIF, cube: CUBE, gro: GRO, lammpstrj: LAMMPSTRJ, mol2: MOL2, pdb: PDB, sdf: SDF, vasp: VASP, xyz: XYZ };
var elementColor = elementColors.Jmol;
export {
  bondLength,
  conversionMatrix3,
  elementColor,
  parsers
};
