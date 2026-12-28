//   js/core/distortion.js
//   Per-channel pixel value distortions for encrypt / decrypt.
//
//   Each type maps an 8-bit channel value v → f(v). Involutions
//   (f = f⁻¹) apply identically on decrypt; keyed types use an amount
//   parameter — encrypt applies f, decrypt applies f⁻¹.
//
//   Involutions (no key needed on decrypt):
//     - xor        : v ^ amount
//     - nibbleSwap : swap high / low nibbles
//     - bitReverse : reverse the 8 bits
//
//   Keyed (amount stored with the ciphertext):
//     - addMod     : (v + amount) & 0xFF        inverse: (v - amount) & 0xFF
//     - mulMod     : (v * amount) & 0xFF        inverse: v * amount⁻¹ mod 256
//                    (amount must be odd — even amounts have no inverse mod 256)
//
//   Pipeline order differs by mode because invert (v → 255 - v) does not
//   commute with addMod / mulMod (only with involutions, since invert ≡
//   XOR 0xFF):
//
//     Encrypt: permute → distort → invert        y = I(D(P(x)))
//     Decrypt: permute_inv → invert → distort_inv  x = D⁻¹(I(P⁻¹(y)))
//
//   applyValueTransforms folds both into a single pixel pass via a
//   combined 256-entry lookup table.

export const DISTORTION_NONE       = 'none';
export const DISTORTION_XOR        = 'xor';
export const DISTORTION_NIBBLE     = 'nibbleSwap';
export const DISTORTION_BITREVERSE = 'bitReverse';
export const DISTORTION_ADDMOD     = 'addMod';
export const DISTORTION_MULMOD     = 'mulMod';

export const DISTORTION_TYPES = [
  DISTORTION_NONE,
  DISTORTION_XOR,
  DISTORTION_NIBBLE,
  DISTORTION_BITREVERSE,
  DISTORTION_ADDMOD,
  DISTORTION_MULMOD,
];

// 3-bit codes for the v2 frame header
export const DISTORTION_CODE = {
  [DISTORTION_NONE]:       0,
  [DISTORTION_XOR]:        1,
  [DISTORTION_NIBBLE]:     2,
  [DISTORTION_BITREVERSE]: 3,
  [DISTORTION_ADDMOD]:     4,
  [DISTORTION_MULMOD]:     5,
};

export const CODE_TO_DISTORTION = Object.fromEntries(
  Object.entries(DISTORTION_CODE).map(([k, v]) => [v, k])
);

// Types that require an amount key
const NEEDS_AMOUNT = new Set([
  DISTORTION_XOR,
  DISTORTION_ADDMOD,
  DISTORTION_MULMOD,
]);

/**
 * @param {string} type
 * @returns {boolean}
 */
export function distortionNeedsAmount(type) {
  return NEEDS_AMOUNT.has(type);
}

/**
 * @param {unknown} type
 * @returns {boolean}
 */
export function isDistortionType(type) {
  return DISTORTION_TYPES.includes(type);
}

// ----- Lookup tables -----

// Bit-reverse table — 256 entries, computed once at module load.
const BIT_REVERSE_TABLE = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let x = i, r = 0;
    for (let b = 0; b < 8; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    t[i] = r;
  }
  return t;
})();

// Multiplicative inverse of each odd amount mod 256.
const MUL_INV_TABLE = (() => {
  const t = new Uint8Array(256);
  for (let a = 1; a < 256; a += 2) {
    for (let b = 1; b < 256; b += 2) {
      if (((a * b) & 0xFF) === 1) { t[a] = b; break; }
    }
  }
  return t;
})();

// ----- Value transforms -----

function nibbleSwapVal(v) {
  return ((v & 0x0F) << 4) | ((v >> 4) & 0x0F);
}

/**
 * Apply a distortion to a single 8-bit channel value.
 *
 * @param {number} v        0–255
 * @param {string} type     distortion type constant
 * @param {number} amount   0–255 (ignored for types that don't need it)
 * @param {'encrypt'|'decrypt'} mode
 * @returns {number}        0–255
 */
export function distortValue(v, type, amount, mode) {
  switch (type) {
    case DISTORTION_NONE:
      return v;
    case DISTORTION_XOR:
      // Involution — identical on encrypt and decrypt
      return v ^ amount;
    case DISTORTION_NIBBLE:
      // Involution
      return nibbleSwapVal(v);
    case DISTORTION_BITREVERSE:
      // Involution
      return BIT_REVERSE_TABLE[v];
    case DISTORTION_ADDMOD:
      return mode === 'encrypt'
        ? (v + amount) & 0xFF
        : (v - amount) & 0xFF;
    case DISTORTION_MULMOD:
      return mode === 'encrypt'
        ? (v * amount) & 0xFF
        : (v * MUL_INV_TABLE[amount]) & 0xFF;
    default:
      throw new Error(`Unknown distortion type: ${type}`);
  }
}

/**
 * Apply colour-invert + optional distortion to a canvas in a single pass.
 *
 * The transform table is built per-value (256 entries) and then each
 * RGB byte is remapped via one array index. Alpha is untouched.
 *
 * Order (documented in the module header):
 *   encrypt: distort → invert
 *   decrypt: invert  → distort⁻¹
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {object}   opts
 * @param {boolean}  opts.invertColors
 * @param {{type: string, amount: number}} opts.distortion
 * @param {'encrypt'|'decrypt'} opts.mode
 */
export function applyValueTransforms(ctx, w, h, { invertColors, distortion, mode }) {
  const hasDistortion = distortion && distortion.type !== DISTORTION_NONE;
  if (!invertColors && !hasDistortion) return;

  const imageData = ctx.getImageData(0, 0, w, h);
  const d = imageData.data;

  // Precompute one table covering every possible byte value.
  const table = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i;
    if (mode === 'encrypt') {
      if (hasDistortion) v = distortValue(v, distortion.type, distortion.amount, 'encrypt');
      if (invertColors) v = 255 - v;
    } else {
      if (invertColors) v = 255 - v;
      if (hasDistortion) v = distortValue(v, distortion.type, distortion.amount, 'decrypt');
    }
    table[i] = v;
  }

  for (let i = 0; i < d.length; i += 4) {
    d[i]     = table[d[i]];       // R
    d[i + 1] = table[d[i + 1]];   // G
    d[i + 2] = table[d[i + 2]];   // B
    // Alpha (d[i + 3]) left untouched.
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Validate a distortion configuration.
 *
 * @param {unknown} type
 * @param {unknown} amount
 * @returns {{valid: true} | {valid: false, error: string}}
 */
export function validateDistortion(type, amount) {
  if (!isDistortionType(type)) {
    return { valid: false, error: `Unknown distortion type: ${type}` };
  }
  if (!NEEDS_AMOUNT.has(type)) {
    return { valid: true };
  }
  if (!Number.isInteger(amount) || amount < 0 || amount > 255) {
    return { valid: false, error: 'Amount must be an integer 0–255' };
  }
  if (type === DISTORTION_MULMOD && (amount % 2 === 0)) {
    return { valid: false, error: 'Multiply amount must be odd (1, 3, …, 255)' };
  }
  return { valid: true };
}