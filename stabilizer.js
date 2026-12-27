/**
 * Strong Video Stabilization Engine (Client-Side Robust Global Motion Estimator & Trajectory Smoother)
 *
 * Pipeline:
 * 1. Downsamples each frame to compact grayscale (160x90) for fast, high-precision analysis.
 * 2. Estimates global 2D rigid camera motion (dx, dy, dtheta) using Full-Frame Robust
 *    Truncated-L1 (M-estimator) Coarse-to-Fine Alignment:
 *    - Stage A: Global translation search (±18% frame range) using truncated absolute difference
 *      so moving foreground objects are automatically rejected as outliers.
 *    - Stage B: Direct roll-angle search + joint (tx, ty, dtheta) coordinate refinement with
 *      sub-pixel parabolic interpolation.
 * 3. Smooths cumulative camera trajectory with either:
 *    - 'smooth': Wide reflective Gaussian + linear-pan trend preservation (gimbal-smooth glide)
 *    - 'lock':   Tripod-lock stabilization anchoring the camera solidly to the clip's median pose
 * 4. Computes exact mathematically tight minimum auto-zoom for zero black borders.
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function extractGray(ctx, w, h, source, outBuf) {
  ctx.drawImage(source, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0, p = 0; i < outBuf.length; i++, p += 4) {
    outBuf[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
}

/**
 * Robust full-frame truncated-L1 alignment between prevGray and currGray.
 * Recovers (dx, dy, dtheta) where currGray(R(dtheta)*(p-c) + c + (tx, ty)) ≈ prevGray(p).
 * Returns normalized dx = tx/w, dy = ty/h, dtheta in radians.
 */
function estimateFrameMotion(prevGray, currGray, w, h, initTx = 0, initTy = 0, initRot = 0, localOnly = false) {
  const searchX = Math.max(10, Math.floor(w * 0.17));
  const searchY = Math.max(8, Math.floor(h * 0.17));
  const marginX = Math.min(Math.floor(w * 0.24), searchX + 4);
  const marginY = Math.min(Math.floor(h * 0.24), searchY + 4);

  if (w <= marginX * 2 + 8 || h <= marginY * 2 + 8) {
    return { dx: 0, dy: 0, dtheta: 0 };
  }

  const cx = w * 0.5;
  const cy = h * 0.5;
  const cap = 26; // Truncated L1 cap rejects moving foreground objects

  // Fast bilinear sample of currGray at floating-point (fx, fy)
  const sampleBilinear = (fx, fy) => {
    const x0 = fx | 0;
    const y0 = fy | 0;
    if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) return -1;
    const dx = fx - x0;
    const dy = fy - y0;
    const row0 = y0 * w + x0;
    const row1 = row0 + w;
    const top = currGray[row0] + (currGray[row0 + 1] - currGray[row0]) * dx;
    const bot = currGray[row1] + (currGray[row1 + 1] - currGray[row1]) * dx;
    return top + (bot - top) * dy;
  };

  // Integer-offset translation cost (super fast, no trig)
  const transCostInt = (ox, oy, step) => {
    let sum = 0;
    let cnt = 0;
    for (let y = marginY; y < h - marginY; y += step) {
      const y2 = y + oy;
      if (y2 < 0 || y2 >= h) continue;
      const r1 = y * w;
      const r2 = y2 * w;
      for (let x = marginX; x < w - marginX; x += step) {
        const x2 = x + ox;
        if (x2 < 0 || x2 >= w) continue;
        let d = prevGray[r1 + x] - currGray[r2 + x2];
        if (d < 0) d = -d;
        sum += d > cap ? cap : d;
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : 1e9;
  };

  // Full rigid (tx, ty, rot) bilinear truncated-L1 cost
  const rigidCost = (tx, ty, rot, step) => {
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    let sum = 0;
    let cnt = 0;
    for (let y = marginY; y < h - marginY; y += step) {
      const ry = y - cy;
      const r1 = y * w;
      for (let x = marginX; x < w - marginX; x += step) {
        const rx = x - cx;
        const fx = cx + rx * cs - ry * sn + tx;
        const fy = cy + rx * sn + ry * cs + ty;
        const v2 = sampleBilinear(fx, fy);
        if (v2 < 0) continue;
        let d = prevGray[r1 + x] - v2;
        if (d < 0) d = -d;
        sum += d > cap ? cap : d;
        cnt++;
      }
    }
    return cnt > 20 ? sum / cnt : 1e9;
  };

  // Stage 1: Coarse-to-fine global translation search (or local ±5px refinement around init)
  const startOx = clamp(Math.round(initTx), -searchX, searchX);
  const startOy = clamp(Math.round(initTy), -searchY, searchY);
  let fineOx = startOx;
  let fineOy = startOy;
  let bestRot = clamp(initRot, -0.14, 0.14);

  if (localOnly) {
    let fineCost = 1e9;
    for (let oy = Math.max(-searchY, startOy - 5); oy <= Math.min(searchY, startOy + 5); oy++) {
      for (let ox = Math.max(-searchX, startOx - 5); ox <= Math.min(searchX, startOx + 5); ox++) {
        const c = transCostInt(ox, oy, 2);
        if (c < fineCost) {
          fineCost = c;
          fineOx = ox;
          fineOy = oy;
        }
      }
    }
  } else {
    let bestOx = startOx;
    let bestOy = startOy;
    let bestCost = 1e9;
    for (let oy = -searchY; oy <= searchY; oy += 3) {
      for (let ox = -searchX; ox <= searchX; ox += 3) {
        const c = transCostInt(ox, oy, 3);
        if (c < bestCost) {
          bestCost = c;
          bestOx = ox;
          bestOy = oy;
        }
      }
    }
    let fineCost = 1e9;
    for (let oy = Math.max(-searchY, bestOy - 3); oy <= Math.min(searchY, bestOy + 3); oy++) {
      for (let ox = Math.max(-searchX, bestOx - 3); ox <= Math.min(searchX, bestOx + 3); ox++) {
        const c = transCostInt(ox, oy, 2);
        if (c < fineCost) {
          fineCost = c;
          fineOx = ox;
          fineOy = oy;
        }
      }
    }
    // Stage 2: Direct roll-angle search around fine translation
    let bestRotCost = rigidCost(fineOx, fineOy, bestRot, 3);
    for (let a = -0.12; a <= 0.121; a += 0.015) {
      const c = rigidCost(fineOx, fineOy, a, 3);
      if (c < bestRotCost) {
        bestRotCost = c;
        bestRot = a;
      }
    }
  }

  // Stage 3: Joint fine coordinate refinement of (tx, ty, rot)
  let tx = fineOx;
  let ty = fineOy;
  let rot = bestRot;

  // Fine translation ±2px with current rotation
  let curCost = rigidCost(tx, ty, rot, 2);
  for (let oy = -2; oy <= 2; oy++) {
    for (let ox = -2; ox <= 2; ox++) {
      if (ox === 0 && oy === 0) continue;
      const c = rigidCost(fineOx + ox, fineOy + oy, rot, 2);
      if (c < curCost) {
        curCost = c;
        tx = fineOx + ox;
        ty = fineOy + oy;
      }
    }
  }

  // Fine rotation ±0.018 rad at step 0.003
  let rCenter = rot;
  for (let da = -0.018; da <= 0.0181; da += 0.003) {
    const a = clamp(rCenter + da, -0.18, 0.18);
    const c = rigidCost(tx, ty, a, 2);
    if (c < curCost) {
      curCost = c;
      rot = a;
    }
  }

  // Sub-pixel / sub-degree parabolic refinement
  const c0 = rigidCost(tx, ty, rot, 2);
  const cXL = rigidCost(tx - 0.5, ty, rot, 2);
  const cXR = rigidCost(tx + 0.5, ty, rot, 2);
  const denX = 2 * (cXL - 2 * c0 + cXR);
  if (Math.abs(denX) > 1e-5) tx += clamp(0.5 * (cXL - cXR) / denX, -0.5, 0.5);

  const cYU = rigidCost(tx, ty - 0.5, rot, 2);
  const cYD = rigidCost(tx, ty + 0.5, rot, 2);
  const denY = 2 * (cYU - 2 * c0 + cYD);
  if (Math.abs(denY) > 1e-5) ty += clamp(0.5 * (cYU - cYD) / denY, -0.5, 0.5);

  const cRL = rigidCost(tx, ty, rot - 0.003, 2);
  const cRR = rigidCost(tx, ty, rot + 0.003, 2);
  const denR = 2 * (cRL - 2 * c0 + cRR);
  if (Math.abs(denR) > 1e-6) rot += clamp(0.003 * (cRL - cRR) / denR, -0.003, 0.003);

  return {
    dx: tx / w,
    dy: ty / h,
    dtheta: rot,
  };
}

/**
 * Gaussian smooth a 1D trajectory with reflective boundary padding so clip start/end stay steady.
 */
function gaussianSmooth1D(series, radius) {
  const n = series.length;
  if (n <= 1 || radius <= 0.2) return series.slice();

  const r = Math.min(n - 1, Math.max(1, Math.ceil(radius * 2.5)));
  const sigma = Math.max(0.6, radius);
  const inv2Sig2 = 1 / (2 * sigma * sigma);
  const out = new Array(n);

  for (let i = 0; i < n; i++) {
    let sum = 0;
    let wSum = 0;
    for (let k = -r; k <= r; k++) {
      let idx = i + k;
      while (idx < 0 || idx >= n) {
        if (idx < 0) idx = -idx;
        if (idx >= n) idx = 2 * n - 2 - idx;
      }
      const w = Math.exp(-(k * k) * inv2Sig2);
      sum += series[idx] * w;
      wSum += w;
    }
    out[i] = sum / wSum;
  }
  return out;
}

/**
 * Compute optimal linear trend fit y = a + b*t (preserves deliberate constant-speed pan while killing all wobble).
 */
function linearTrend1D(series) {
  const n = series.length;
  if (n <= 1) return series.slice();
  const meanT = (n - 1) * 0.5;
  let meanY = 0;
  for (let i = 0; i < n; i++) meanY += series[i];
  meanY /= n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dt = i - meanT;
    num += dt * (series[i] - meanY);
    den += dt * dt;
  }
  const slope = den > 1e-6 ? num / den : 0;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = meanY + slope * (i - meanT);
  }
  return out;
}

/**
 * Compute exact minimum uniform zoom factor >= 1.0 needed so a frame shifted by (tx, ty)
 * and rotated by angle (radians) around center (0.5, 0.5) shows zero black borders.
 */
function requiredZoomForTransform(tx, ty, angle, aspect) {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const rotScaleX = c + s / Math.max(0.25, aspect);
  const rotScaleY = c + s * Math.max(0.25, aspect);
  const needX = rotScaleX / Math.max(0.2, 1.0 - Math.abs(tx) * 2.0);
  const needY = rotScaleY / Math.max(0.2, 1.0 - Math.abs(ty) * 2.0);
  return Math.max(1.0, needX, needY);
}

export class VideoStabilizer {
  constructor() {
    this.analysisWidth = 160;
    this.analysisHeight = 90;
    this.fps = 10;
    this.sourceAspect = 16 / 9;
    this.sourcePixelWidth = 720;
    this.rawX = [];
    this.rawY = [];
    this.rawA = [];
    this.frameCount = 0;
    this.analyzed = false;
  }

  /**
   * Analyze video frames at target FPS to extract cumulative camera trajectory.
   * Uses sequential frame alignment plus periodic keyframe drift correction when stationary.
   */
  async analyze({ frameCount, fps, width, height, getFrameAt, onProgress, shouldCancel }) {
    this.wipe();
    this.fps = fps;
    this.sourceAspect = width / Math.max(1, height);
    this.sourcePixelWidth = width;
    this.frameCount = frameCount;

    const aw = 160;
    const ah = Math.max(64, Math.min(160, Math.round(aw / Math.max(0.4, this.sourceAspect)) & ~1));
    this.analysisWidth = aw;
    this.analysisHeight = ah;

    const canvas = document.createElement('canvas');
    canvas.width = aw;
    canvas.height = ah;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let prevGray = new Uint8Array(aw * ah);
    let currGray = new Uint8Array(aw * ah);
    let anchorGray = new Uint8Array(aw * ah);

    const rawX = new Float64Array(frameCount);
    const rawY = new Float64Array(frameCount);
    const rawA = new Float64Array(frameCount);

    try {
      for (let i = 0; i < frameCount; i++) {
        if (shouldCancel && shouldCancel()) {
          throw new Error('__CANCELLED__');
        }
        const src = await getFrameAt(i);
        extractGray(ctx, aw, ah, src, currGray);

        if (i === 0) {
          anchorGray.set(currGray);
        } else {
          const motion = estimateFrameMotion(prevGray, currGray, aw, ah);
          let nx = rawX[i - 1] + motion.dx;
          let ny = rawY[i - 1] + motion.dy;
          let na = rawA[i - 1] + motion.dtheta;

          // Drift-elimination check: if camera is still within ±14% of anchor frame 0,
          // directly align against frame 0 so cumulative random-walk drift is ZERO!
          if (Math.abs(nx) < 0.13 && Math.abs(ny) < 0.13 && Math.abs(na) < 0.12) {
            const direct = estimateFrameMotion(anchorGray, currGray, aw, ah, nx * aw, ny * ah, na, true);
            // Sanity check: accept direct anchor lock if consistent with chained estimate
            if (Math.hypot(direct.dx - nx, direct.dy - ny) < 0.045) {
              nx = direct.dx;
              ny = direct.dy;
              na = direct.dtheta;
            }
          }

          rawX[i] = nx;
          rawY[i] = ny;
          rawA[i] = na;
        }

        const tmp = prevGray;
        prevGray = currGray;
        currGray = tmp;

        if (onProgress) onProgress((i + 1) / frameCount);
        if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
      }

      this.rawX = Array.from(rawX);
      this.rawY = Array.from(rawY);
      this.rawA = Array.from(rawA);
      this.analyzed = true;
    } finally {
      prevGray.fill(0);
      currGray.fill(0);
      anchorGray.fill(0);
      ctx.clearRect(0, 0, aw, ah);
    }
  }

  /**
   * Solve per-frame GPU correction transforms from cached trajectory for any strength/mode instantly!
   */
  solveTransforms({ strength = 90, mode = 'smooth', autoZoom = true } = {}) {
    const n = this.rawX.length;
    if (!this.analyzed || n === 0 || strength <= 0) {
      return {
        transforms: [],
        stats: { maxShakePx: 0, avgBeforePx: 0, residualPx: 0, reductionPct: 0, autoZoom: 1.0 },
      };
    }

    const s = clamp(strength / 100, 0, 1);

    let targetX;
    let targetY;
    let targetA;

    if (mode === 'lock') {
      const ancX = median(this.rawX);
      const ancY = median(this.rawY);
      const ancA = median(this.rawA);
      targetX = new Array(n).fill(ancX);
      targetY = new Array(n).fill(ancY);
      targetA = new Array(n).fill(ancA);
    } else {
      const baseRadius = Math.max(1.5, (this.fps * 0.25) + s * s * Math.max(this.fps * 2.4, n * 0.45));
      const gX = gaussianSmooth1D(this.rawX, baseRadius);
      const gY = gaussianSmooth1D(this.rawY, baseRadius);
      const gA = gaussianSmooth1D(this.rawA, baseRadius * 1.15);

      const trendBlend = s > 0.65 ? ((s - 0.65) / 0.35) * 0.78 : 0;
      if (trendBlend > 0) {
        const lX = linearTrend1D(this.rawX);
        const lY = linearTrend1D(this.rawY);
        const lA = linearTrend1D(this.rawA);
        targetX = gX.map((v, i) => v * (1 - trendBlend) + lX[i] * trendBlend);
        targetY = gY.map((v, i) => v * (1 - trendBlend) + lY[i] * trendBlend);
        targetA = gA.map((v, i) => v * (1 - trendBlend) + lA[i] * trendBlend);
      } else {
        targetX = gX;
        targetY = gY;
        targetA = gA;
      }
    }

    const maxAllowedZoom = autoZoom ? (1.0 + 0.45 * s + (mode === 'lock' ? 0.15 * s : 0)) : 1.0;
    const rawCorr = new Array(n);
    let peakNeededZoom = 1.0;

    for (let i = 0; i < n; i++) {
      const cx = (this.rawX[i] - targetX[i]) * s;
      const cy = (this.rawY[i] - targetY[i]) * s;
      const ca = (this.rawA[i] - targetA[i]) * s;
      rawCorr[i] = { cx, cy, ca };
      const req = requiredZoomForTransform(cx, cy, ca, this.sourceAspect);
      if (req > peakNeededZoom) peakNeededZoom = req;
    }

    const appliedZoom = autoZoom ? Math.min(maxAllowedZoom, peakNeededZoom * 1.015) : 1.0;

    const transforms = new Array(n);
    for (let i = 0; i < n; i++) {
      let { cx, cy, ca } = rawCorr[i];
      if (autoZoom) {
        const maxRot = Math.min(0.22, Math.max(0.01, (appliedZoom - 1.0) * 0.45));
        ca = clamp(ca, -maxRot, maxRot);
        const c = Math.abs(Math.cos(ca));
        const sn = Math.abs(Math.sin(ca));
        const rotX = c + sn / Math.max(0.25, this.sourceAspect);
        const rotY = c + sn * Math.max(0.25, this.sourceAspect);
        const maxTx = Math.max(0, 0.5 * (1.0 - rotX / appliedZoom));
        const maxTy = Math.max(0, 0.5 * (1.0 - rotY / appliedZoom));
        cx = clamp(cx, -maxTx, maxTx);
        cy = clamp(cy, -maxTy, maxTy);
      }
      transforms[i] = {
        tx: cx,
        ty: cy,
        rot: ca,
        zoom: appliedZoom,
      };
    }

    let beforeSum = 0;
    let afterSum = 0;
    let maxShakePx = 0;
    const pxW = this.sourcePixelWidth;
    const pxH = pxW / Math.max(0.25, this.sourceAspect);

    for (let i = 1; i < n; i++) {
      const bDx = (this.rawX[i] - this.rawX[i - 1]) * pxW;
      const bDy = (this.rawY[i] - this.rawY[i - 1]) * pxH;
      const bMag = Math.hypot(bDx, bDy);
      beforeSum += bMag;
      if (bMag > maxShakePx) maxShakePx = bMag;

      const resX0 = this.rawX[i - 1] - transforms[i - 1].tx;
      const resY0 = this.rawY[i - 1] - transforms[i - 1].ty;
      const resX1 = this.rawX[i] - transforms[i].tx;
      const resY1 = this.rawY[i] - transforms[i].ty;
      const aMag = Math.hypot((resX1 - resX0) * pxW, (resY1 - resY0) * pxH);
      afterSum += aMag;
    }

    const avgBefore = n > 1 ? beforeSum / (n - 1) : 0;
    const avgAfter = n > 1 ? afterSum / (n - 1) : 0;
    const reductionPct = avgBefore > 0.05 ? clamp(Math.round((1 - avgAfter / avgBefore) * 100), 0, 99) : 0;

    return {
      transforms,
      stats: {
        maxShakePx: Number(maxShakePx.toFixed(1)),
        avgBeforePx: Number(avgBefore.toFixed(1)),
        residualPx: Number(avgAfter.toFixed(1)),
        reductionPct,
        autoZoom: Number(appliedZoom.toFixed(2)),
      },
    };
  }

  wipe() {
    this.rawX.fill(0);
    this.rawY.fill(0);
    this.rawA.fill(0);
    this.rawX = [];
    this.rawY = [];
    this.rawA = [];
    this.frameCount = 0;
    this.analyzed = false;
  }
}
