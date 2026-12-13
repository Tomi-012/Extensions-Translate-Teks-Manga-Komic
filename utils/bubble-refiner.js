// utils/bubble-refiner.js
// Pixel-level Manga/Comic Bubble Interior Snap, Strict Anti-Leak & Inter-Bubble Barrier,
// Actual Text Ink Detection, Color Sampling & Original Font Size Estimation.
// Bekerja murni pada RGBA ImageData ({ data, width, height }) — mendukung OffscreenCanvas di MV3 & Node.js.

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

function luminance(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function rgbToHex(r, g, b) {
  const toHex = n => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Menemukan warna latar dominan di dalam ROI (quantisasi 16-level RGB).
 */
function sampleDominantBackground(data, imgW, imgH, x1, y1, x2, y2) {
  const buckets = new Map();
  let total = 0;

  const stepX = Math.max(1, Math.floor((x2 - x1) / 48));
  const stepY = Math.max(1, Math.floor((y2 - y1) / 48));

  for (let y = y1; y <= y2; y += stepY) {
    const rowOff = y * imgW * 4;
    for (let x = x1; x <= x2; x += stepX) {
      const idx = rowOff + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      let entry = buckets.get(key);
      if (!entry) {
        entry = { count: 0, sumR: 0, sumG: 0, sumB: 0 };
        buckets.set(key, entry);
      }
      entry.count++;
      entry.sumR += r;
      entry.sumG += g;
      entry.sumB += b;
      total++;
    }
  }

  if (total === 0 || buckets.size === 0) {
    return { r: 255, g: 255, b: 255, purity: 0, isDark: false };
  }

  let best = null;
  for (const entry of buckets.values()) {
    if (!best || entry.count > best.count) best = entry;
  }

  const avgR = best.sumR / best.count;
  const avgG = best.sumG / best.count;
  const avgB = best.sumB / best.count;

  let nearCount = 0;
  let nearR = 0;
  let nearG = 0;
  let nearB = 0;
  const tolSq = 40 * 40;

  for (let y = y1; y <= y2; y += stepY) {
    const rowOff = y * imgW * 4;
    for (let x = x1; x <= x2; x += stepX) {
      const idx = rowOff + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (colorDistSq(r, g, b, avgR, avgG, avgB) <= tolSq) {
        nearCount++;
        nearR += r;
        nearG += g;
        nearB += b;
      }
    }
  }

  const finalR = nearCount > 0 ? nearR / nearCount : avgR;
  const finalG = nearCount > 0 ? nearG / nearCount : avgG;
  const finalB = nearCount > 0 ? nearB / nearCount : avgB;
  const purity = total > 0 ? nearCount / total : 0;

  return {
    r: Math.round(finalR),
    g: Math.round(finalG),
    b: Math.round(finalB),
    purity,
    isDark: luminance(finalR, finalG, finalB) < 120
  };
}

/**
 * Menghitung batas aman (barrier) terhadap blok AI tetangga (untuk mencegah flood-fill
 * pada double-bubble atau bubble berdekatan melompat & menelan bubble sebelahnya!).
 */
function computeNeighborBarrier(selfIdx, rawBoxes, imgW, imgH) {
  const me = rawBoxes[selfIdx];
  let limitX1 = 0;
  let limitY1 = 0;
  let limitX2 = imgW - 1;
  let limitY2 = imgH - 1;

  const myW = Math.max(1, me.x2 - me.x1 + 1);
  const myH = Math.max(1, me.y2 - me.y1 + 1);
  const myArea = myW * myH;
  const myCx = (me.x1 + me.x2) / 2;
  const myCy = (me.y1 + me.y2) / 2;

  for (let j = 0; j < rawBoxes.length; j++) {
    if (j === selfIdx) continue;
    const other = rawBoxes[j];
    const oW = Math.max(1, other.x2 - other.x1 + 1);
    const oH = Math.max(1, other.y2 - other.y1 + 1);
    const oArea = oW * oH;
    const oCx = (other.x1 + other.x2) / 2;
    const oCy = (other.y1 + other.y2) / 2;

    const vertOverlap = Math.min(me.y2, other.y2) - Math.max(me.y1, other.y1);
    const horizOverlap = Math.min(me.x2, other.x2) - Math.max(me.x1, other.x1);

    // Abaikan jika satu kotak hampir seluruhnya berada di dalam kotak lain (nested)
    if (vertOverlap > 0 && horizOverlap > 0) {
      const overlapRatio = (vertOverlap * horizOverlap) / Math.min(myArea, oArea);
      if (overlapRatio > 0.65) continue;
    }

    const dx = Math.abs(oCx - myCx);
    const dy = Math.abs(oCy - myCy);

    // Pasang pagar simetris di sumbu pemisah dominan hanya jika benar-benar sejajar (hindari diagonal wall!)
    if (vertOverlap > Math.min(myH, oH) * 0.22 && dx >= dy * 0.55) {
      if (oCx > myCx) {
        const midX = Math.floor((me.x2 + other.x1) / 2);
        const safeMid = Math.max(Math.round(myCx + 8), midX - 1);
        if (safeMid < limitX2) limitX2 = safeMid;
      } else {
        const midX = Math.ceil((other.x2 + me.x1) / 2);
        const safeMid = Math.min(Math.round(myCx - 8), midX + 1);
        if (safeMid > limitX1) limitX1 = safeMid;
      }
    } else if (horizOverlap > Math.min(myW, oW) * 0.22 && dy > dx * 0.55) {
      if (oCy > myCy) {
        const midY = Math.floor((me.y2 + other.y1) / 2);
        const safeMid = Math.max(Math.round(myCy + 8), midY - 1);
        if (safeMid < limitY2) limitY2 = safeMid;
      } else {
        const midY = Math.ceil((other.y2 + me.y1) / 2);
        const safeMid = Math.min(Math.round(myCy - 8), midY + 1);
        if (safeMid > limitY1) limitY1 = safeMid;
      }
    }
  }

  return {
    x1: clamp(limitX1, 0, Math.max(0, Math.round(myCx - 6))),
    y1: clamp(limitY1, 0, Math.max(0, Math.round(myCy - 6))),
    x2: clamp(limitX2, Math.min(imgW - 1, Math.round(myCx + 6)), imgW - 1),
    y2: clamp(limitY2, Math.min(imgH - 1, Math.round(myCy + 6)), imgH - 1)
  };
}

/**
 * Bounded BFS flood-fill KETAT untuk mendeteksi interior bubble tertutup:
 * - Membedakan dinding pagar tetangga (barrier) vs dinding luar jendela ekspansi (leak sejati!)
 * - Anti-leak ketat: menyentuh dinding luar > 4 piksel, bentuk tak beraturan (fillRatio < 0.66),
 *   geseran pusat liar, atau luas meledak -> langsung ditandai `leaked: true`!
 */
function findClosedBubbleInterior(data, imgW, imgH, roiX1, roiY1, roiX2, roiY2, bg, barrier) {
  const roiW = Math.max(1, roiX2 - roiX1 + 1);
  const roiH = Math.max(1, roiY2 - roiY1 + 1);
  const roiArea = roiW * roiH;

  // Jendela ekspansi cukup untuk bubble oval rapat yang teksnya kecil, namun tetap terbatasi
  const padX = Math.max(20, Math.round(Math.min(imgW * 0.1, roiW * 0.8)));
  const padY = Math.max(20, Math.round(Math.min(imgH * 0.11, roiH * 1.05)));

  const rawWinX1 = roiX1 - padX;
  const rawWinY1 = roiY1 - padY;
  const rawWinX2 = roiX2 + padX;
  const rawWinY2 = roiY2 + padY;

  const winX1 = clamp(Math.max(barrier.x1, rawWinX1), 0, imgW - 1);
  const winY1 = clamp(Math.max(barrier.y1, rawWinY1), 0, imgH - 1);
  const winX2 = clamp(Math.min(barrier.x2, rawWinX2), winX1, imgW - 1);
  const winY2 = clamp(Math.min(barrier.y2, rawWinY2), winY1, imgH - 1);

  const isBarrierLeft = barrier.x1 > 0 && barrier.x1 > rawWinX1 && winX1 === barrier.x1;
  const isBarrierTop = barrier.y1 > 0 && barrier.y1 > rawWinY1 && winY1 === barrier.y1;
  const isBarrierRight = barrier.x2 < imgW - 1 && barrier.x2 < rawWinX2 && winX2 === barrier.x2;
  const isBarrierBottom = barrier.y2 < imgH - 1 && barrier.y2 < rawWinY2 && winY2 === barrier.y2;

  const winW = winX2 - winX1 + 1;
  const winH = winY2 - winY1 + 1;
  if (winW < 8 || winH < 8) return null;

  const visited = new Uint8Array(winW * winH);
  const bgTolSq = 36 * 36;

  const isBgPixel = (gx, gy) => {
    const idx = (gy * imgW + gx) * 4;
    return colorDistSq(data[idx], data[idx + 1], data[idx + 2], bg.r, bg.g, bg.b) <= bgTolSq;
  };

  const queue = new Int32Array(winW * winH);
  let head = 0;
  let tail = 0;

  // Ambil seed latar HANYA dari 70% area tengah ROI (inset 15%) agar seed tidak jatuh di luar border oval
  const insetX = Math.floor(roiW * 0.15);
  const insetY = Math.floor(roiH * 0.15);
  const sx1 = clamp(roiX1 + insetX, winX1, winX2);
  const sx2 = clamp(roiX2 - insetX, sx1, winX2);
  const sy1 = clamp(roiY1 + insetY, winY1, winY2);
  const sy2 = clamp(roiY2 - insetY, sy1, winY2);

  const seedStepX = Math.max(1, Math.floor((sx2 - sx1 + 1) / 14));
  const seedStepY = Math.max(1, Math.floor((sy2 - sy1 + 1) / 14));

  for (let y = sy1; y <= sy2; y += seedStepY) {
    for (let x = sx1; x <= sx2; x += seedStepX) {
      if (isBgPixel(x, y)) {
        const lx = x - winX1;
        const ly = y - winY1;
        const pos = ly * winW + lx;
        if (!visited[pos]) {
          visited[pos] = 1;
          queue[tail++] = pos;
        }
      }
    }
  }

  if (tail === 0) return null;

  let touchedOuterWall = 0;
  let touchedBarrier = false;
  const rowMinX = new Int32Array(winH).fill(winW);
  const rowMaxX = new Int32Array(winH).fill(-1);
  const colMinY = new Int32Array(winW).fill(winH);
  const colMaxY = new Int32Array(winW).fill(-1);
  let minY = winH;
  let maxY = -1;
  let minX = winW;
  let maxX = -1;
  let filledArea = 0;

  // Batas ketat luas flood-fill (cukup lega untuk kotak narasi tertutup namun mencegah ledakan ke artwork)
  const maxAllowedArea = Math.min(winW * winH * 0.92, Math.max(roiArea * 6.5, 4500));

  while (head < tail) {
    const pos = queue[head++];
    const ly = (pos / winW) | 0;
    const lx = pos - ly * winW;

    filledArea++;
    if (lx < rowMinX[ly]) rowMinX[ly] = lx;
    if (lx > rowMaxX[ly]) rowMaxX[ly] = lx;
    if (ly < colMinY[lx]) colMinY[lx] = ly;
    if (ly > colMaxY[lx]) colMaxY[lx] = ly;
    if (ly < minY) minY = ly;
    if (ly > maxY) maxY = ly;
    if (lx < minX) minX = lx;
    if (lx > maxX) maxX = lx;

    // Cek sentuhan tepi jendela: bedakan antara pagar tetangga (aman) vs dinding luar (bocor!)
    const hitLeft = lx === 0;
    const hitRight = lx === winW - 1;
    const hitTop = ly === 0;
    const hitBottom = ly === winH - 1;
    if (hitLeft || hitRight || hitTop || hitBottom) {
      const hitRealLeak =
        (hitLeft && !isBarrierLeft) ||
        (hitRight && !isBarrierRight) ||
        (hitTop && !isBarrierTop) ||
        (hitBottom && !isBarrierBottom);
      if (hitRealLeak) {
        touchedOuterWall++;
        if (touchedOuterWall > 4) {
          return { leaked: true };
        }
      } else {
        touchedBarrier = true;
      }
    }

    if (filledArea > maxAllowedArea) {
      return { leaked: true };
    }

    if (lx > 0) {
      const n = pos - 1;
      if (!visited[n] && isBgPixel(winX1 + lx - 1, winY1 + ly)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (lx + 1 < winW) {
      const n = pos + 1;
      if (!visited[n] && isBgPixel(winX1 + lx + 1, winY1 + ly)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (ly > 0) {
      const n = pos - winW;
      if (!visited[n] && isBgPixel(winX1 + lx, winY1 + ly - 1)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (ly + 1 < winH) {
      const n = pos + winW;
      if (!visited[n] && isBgPixel(winX1 + lx, winY1 + ly + 1)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  const rawBubbleW = maxX - minX + 1;
  const rawBubbleH = maxY - minY + 1;
  if (rawBubbleW < 10 || rawBubbleH < 10) return null;

  // Potong leher double-bubble atau ekor speech bubble (tail/neck) di luar area inti ROI:
  // Baris/kolom di luar ROI yang jauh lebih sempit (<55% lebar inti) atau pusatnya melenceng (>22%)
  // adalah ekor/leher sempit yang jika ikut dimasukkan akan membuat kotak menghapus garis lengkung bubble!
  const roiLy1 = clamp(roiY1 - winY1, minY, maxY);
  const roiLy2 = clamp(roiY2 - winY1, roiLy1, maxY);
  const roiLx1 = clamp(roiX1 - winX1, minX, maxX);
  const roiLx2 = clamp(roiX2 - winX1, roiLx1, maxX);

  const coreWidths = [];
  const coreMidXs = [];
  for (let ly = roiLy1; ly <= roiLy2; ly++) {
    if (rowMaxX[ly] >= rowMinX[ly]) {
      coreWidths.push(rowMaxX[ly] - rowMinX[ly] + 1);
      coreMidXs.push((rowMinX[ly] + rowMaxX[ly]) / 2);
    }
  }
  const coreHeights = [];
  const coreMidYs = [];
  for (let lx = roiLx1; lx <= roiLx2; lx++) {
    if (colMaxY[lx] >= colMinY[lx]) {
      coreHeights.push(colMaxY[lx] - colMinY[lx] + 1);
      coreMidYs.push((colMinY[lx] + colMaxY[lx]) / 2);
    }
  }

  let bodyMinY = minY;
  let bodyMaxY = maxY;
  let bodyMinX = minX;
  let bodyMaxX = maxX;

  if (coreWidths.length > 0) {
    coreWidths.sort((a, b) => a - b);
    coreMidXs.sort((a, b) => a - b);
    const refW = coreWidths[Math.floor(coreWidths.length * 0.7)];
    const refMidX = coreMidXs[Math.floor(coreMidXs.length / 2)];
    const isNeckOrTailRow = (ly) => {
      if (rowMaxX[ly] < rowMinX[ly]) return true;
      const w = rowMaxX[ly] - rowMinX[ly] + 1;
      const mid = (rowMinX[ly] + rowMaxX[ly]) / 2;
      const offCenter = Math.abs(mid - refMidX) > Math.max(10, refW * 0.24);
      // Hanya pangkas baris off-center yang menyempit (leher double-bubble / ekor) atau ujung ekor sangat runcing (<14%)
      // JANGAN pangkas tutup lengkung oval yang simetris!
      return (w < refW * 0.58 && offCenter) || w < refW * 0.14;
    };
    while (bodyMinY < roiLy1 && isNeckOrTailRow(bodyMinY)) bodyMinY++;
    while (bodyMaxY > roiLy2 && isNeckOrTailRow(bodyMaxY)) bodyMaxY--;
  }

  if (coreHeights.length > 0) {
    coreHeights.sort((a, b) => a - b);
    coreMidYs.sort((a, b) => a - b);
    const refH = coreHeights[Math.floor(coreHeights.length * 0.7)];
    const refMidY = coreMidYs[Math.floor(coreMidYs.length / 2)];
    const isNeckOrTailCol = (lx) => {
      if (colMaxY[lx] < colMinY[lx]) return true;
      const h = colMaxY[lx] - colMinY[lx] + 1;
      const mid = (colMinY[lx] + colMaxY[lx]) / 2;
      const offCenter = Math.abs(mid - refMidY) > Math.max(8, refH * 0.18);
      return (h < refH * 0.62 && offCenter) || h < refH * 0.16;
    };
    while (bodyMinX < roiLx1 && isNeckOrTailCol(bodyMinX)) bodyMinX++;
    while (bodyMaxX > roiLx2 && isNeckOrTailCol(bodyMaxX)) bodyMaxX--;
  }

  // Re-hitung batas horizontal ketat dari baris body yang sudah bebas ekor/leher
  let tightMinX = bodyMaxX;
  let tightMaxX = bodyMinX;
  for (let ly = bodyMinY; ly <= bodyMaxY; ly++) {
    if (rowMaxX[ly] >= rowMinX[ly]) {
      const rMin = Math.max(bodyMinX, rowMinX[ly]);
      const rMax = Math.min(bodyMaxX, rowMaxX[ly]);
      if (rMin < tightMinX) tightMinX = rMin;
      if (rMax > tightMaxX) tightMaxX = rMax;
    }
  }
  if (tightMaxX - tightMinX >= 10) {
    bodyMinX = tightMinX;
    bodyMaxX = tightMaxX;
  }

  const bubbleW = bodyMaxX - bodyMinX + 1;
  const bubbleH = bodyMaxY - bodyMinY + 1;
  if (bubbleW < 10 || bubbleH < 10) return null;

  // Hitung kontur luas interior (bebas ekor/leher & efek huruf) untuk membedakan kotak, oval, atau leak
  let contourArea = 0;
  for (let ly = bodyMinY; ly <= bodyMaxY; ly++) {
    if (rowMaxX[ly] >= rowMinX[ly]) {
      const rMin = Math.max(bodyMinX, rowMinX[ly]);
      const rMax = Math.min(bodyMaxX, rowMaxX[ly]);
      if (rMax >= rMin) contourArea += rMax - rMin + 1;
    }
  }
  const outerBoxArea = bubbleW * bubbleH;
  const fillRatio = contourArea / Math.max(1, outerBoxArea);
  if (fillRatio < 0.66) {
    return { leaked: true };
  }

  const watertightClosed =
    touchedOuterWall === 0 &&
    fillRatio >= 0.70 &&
    bubbleW <= imgW * 0.62 &&
    bubbleH <= imgH * 0.45;
  const isCrispRectClosed = watertightClosed && fillRatio >= 0.85;
  const maxWMult = isCrispRectClosed ? 3.4 : watertightClosed ? 3.0 : 1.85;
  const maxHMult = isCrispRectClosed ? 3.8 : watertightClosed ? 3.2 : 2.15;
  const maxAreaMult = isCrispRectClosed ? 7.5 : watertightClosed ? 6.5 : 3.1;

  // Anti-explosion & anti-shift guard:
  if (bubbleW > roiW * maxWMult || bubbleH > roiH * maxHMult || bubbleW * bubbleH > roiArea * maxAreaMult) {
    return { leaked: true };
  }

  const roiCx = (roiX1 + roiX2) / 2;
  const roiCy = (roiY1 + roiY2) / 2;
  const bubCx = winX1 + (bodyMinX + bodyMaxX) / 2;
  const bubCy = winY1 + (bodyMinY + bodyMaxY) / 2;
  const maxShiftX = isCrispRectClosed ? Math.max(bubbleW * 0.52, 56) : watertightClosed ? Math.max(bubbleW * 0.42, 48) : Math.max(roiW * 0.34, 24);
  const maxShiftY = isCrispRectClosed ? Math.max(bubbleH * 0.55, 64) : watertightClosed ? Math.max(bubbleH * 0.42, 48) : Math.max(roiH * 0.36, 26);
  if (Math.abs(bubCx - roiCx) > maxShiftX || Math.abs(bubCy - roiCy) > maxShiftY) {
    return { leaked: true };
  }
  // Kotak persegi panjang sejati punya sudut penuh di 8% atas & 92% bawah (>=88% lebar),
  // sedangkan oval/bubble melengkung pasti menyempit di sudut atas/bawah!
  const topCornerLy = clamp(bodyMinY + Math.round(bubbleH * 0.08), bodyMinY, bodyMaxY);
  const botCornerLy = clamp(bodyMaxY - Math.round(bubbleH * 0.08), bodyMinY, bodyMaxY);
  const topCornerW = rowMaxX[topCornerLy] >= rowMinX[topCornerLy]
    ? Math.min(bodyMaxX, rowMaxX[topCornerLy]) - Math.max(bodyMinX, rowMinX[topCornerLy]) + 1
    : 0;
  const botCornerW = rowMaxX[botCornerLy] >= rowMinX[botCornerLy]
    ? Math.min(bodyMaxX, rowMaxX[botCornerLy]) - Math.max(bodyMinX, rowMinX[botCornerLy]) + 1
    : 0;
  const hasSquareCorners = topCornerW >= bubbleW * 0.88 && botCornerW >= bubbleW * 0.88;
  const isRectangular = fillRatio > 0.9 && hasSquareCorners;

  // Hitung safe inscribed box KETAT di dalam lengkungan bubble (tidak pernah memotong garis border lengkung!)
  const vPad = Math.max(3, Math.round(bubbleH * (isRectangular ? 0.04 : 0.12)));
  const safeY1Local = clamp(bodyMinY + vPad, bodyMinY, bodyMaxY);
  const safeY2Local = clamp(bodyMaxY - vPad, safeY1Local, bodyMaxY);

  const leftEdges = [];
  const rightEdges = [];
  for (let ly = safeY1Local; ly <= safeY2Local; ly++) {
    if (rowMaxX[ly] >= rowMinX[ly]) {
      leftEdges.push(Math.max(bodyMinX, rowMinX[ly]));
      rightEdges.push(Math.min(bodyMaxX, rowMaxX[ly]));
    }
  }
  if (leftEdges.length === 0) return null;

  leftEdges.sort((a, b) => a - b);
  rightEdges.sort((a, b) => a - b);
  // Persentil DALAM (inscribed): leftEdges tinggi (p78) = sisi kiri terdalam, rightEdges rendah (p22) = sisi kanan terdalam!
  const pLeftIdx = Math.min(leftEdges.length - 1, Math.floor(leftEdges.length * (isRectangular ? 0.85 : 0.78)));
  const pRightIdx = Math.max(0, Math.floor(rightEdges.length * (isRectangular ? 0.15 : 0.22)));

  const hPad = Math.max(2, Math.round(bubbleW * 0.04));
  let safeX1Local = clamp(leftEdges[pLeftIdx] + hPad, bodyMinX, bodyMaxX);
  let safeX2Local = clamp(rightEdges[pRightIdx] - hPad, safeX1Local + 4, bodyMaxX);

  if (safeX2Local - safeX1Local < Math.max(12, bubbleW * 0.42)) {
    const midIdx = Math.floor(leftEdges.length / 2);
    safeX1Local = clamp(leftEdges[midIdx] + 2, bodyMinX, bodyMaxX);
    safeX2Local = clamp(rightEdges[midIdx] - 2, safeX1Local + 6, bodyMaxX);
  }

  return {
    leaked: false,
    touchedBarrier,
    isRectangular,
    fillRatio,
    outer: {
      x1: winX1 + bodyMinX,
      y1: winY1 + bodyMinY,
      x2: winX1 + bodyMaxX,
      y2: winY1 + bodyMaxY
    },
    safe: {
      x1: winX1 + safeX1Local,
      y1: winY1 + safeY1Local,
      x2: winX1 + safeX2Local,
      y2: winY1 + safeY2Local
    },
    rowMinX,
    rowMaxX,
    colMinY,
    colMaxY,
    winX1,
    winY1,
    winW,
    winH,
    visited
  };
}

/**
 * Mendeteksi bounding box tinta huruf asli di dalam interior bubble/ROI,
 * sampling warna tinta asli, dan memperkirakan tinggi/ukuran huruf asli (px).
 */
function detectTextInkAndFont(data, imgW, imgH, searchBox, bg, bubbleMask = null, orientation = 'horizontal') {
  const x1 = clamp(Math.floor(searchBox.x1), 0, imgW - 1);
  const y1 = clamp(Math.floor(searchBox.y1), 0, imgH - 1);
  const x2 = clamp(Math.ceil(searchBox.x2), x1, imgW - 1);
  const y2 = clamp(Math.ceil(searchBox.y2), y1, imgH - 1);

  const w = x2 - x1 + 1;
  const h = y2 - y1 + 1;
  if (w < 4 || h < 4) return null;

  const inkDistSq = 60 * 60;
  const rowCounts = new Int32Array(h);
  const colCounts = new Int32Array(w);

  let minInkX = x2;
  let maxInkX = x1;
  let minInkY = y2;
  let maxInkY = y1;
  let inkPixels = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  const guardMargin = bubbleMask && !bubbleMask.leaked ? 2 : 0;
  const bx1 = bubbleMask?.outer ? bubbleMask.outer.x1 + guardMargin : x1;
  const by1 = bubbleMask?.outer ? bubbleMask.outer.y1 + guardMargin : y1;
  const bx2 = bubbleMask?.outer ? bubbleMask.outer.x2 - guardMargin : x2;
  const by2 = bubbleMask?.outer ? bubbleMask.outer.y2 - guardMargin : y2;

  for (let y = y1; y <= y2; y++) {
    if (y < by1 || y > by2) continue;
    const rowOff = y * imgW * 4;
    for (let x = x1; x <= x2; x++) {
      if (x < bx1 || x > bx2) continue;

      if (bubbleMask && !bubbleMask.leaked) {
        const lx = x - bubbleMask.winX1;
        const ly = y - bubbleMask.winY1;
        if (lx < 0 || ly < 0 || lx >= bubbleMask.winW || ly >= bubbleMask.winH) continue;
        const rMin = bubbleMask.rowMinX[ly];
        const rMax = bubbleMask.rowMaxX[ly];
        const cMin = bubbleMask.colMinY[lx];
        const cMax = bubbleMask.colMaxY[lx];
        if (rMax < rMin || cMax < cMin) continue;
        if (lx <= rMin + 3 || lx >= rMax - 3 || ly <= cMin + 3 || ly >= cMax - 3) continue;
      }

      const idx = rowOff + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      if (colorDistSq(r, g, b, bg.r, bg.g, bg.b) >= inkDistSq) {
        inkPixels++;
        sumR += r;
        sumG += g;
        sumB += b;
        rowCounts[y - y1]++;
        colCounts[x - x1]++;
        if (x < minInkX) minInkX = x;
        if (x > maxInkX) maxInkX = x;
        if (y < minInkY) minInkY = y;
        if (y > maxInkY) maxInkY = y;
      }
    }
  }

  if (inkPixels < 6 || maxInkX <= minInkX || maxInkY <= minInkY) {
    return null;
  }

  // Untuk open/leaked bubble (tanpa kontur tertutup), trim noise baris/kolom tepi yang punya sangat sedikit piksel
  // (mencegah garis panel/rambut tipis di pinggir ROI menarik inkBox melebar keluar!)
  if (!bubbleMask || bubbleMask.leaked) {
    const minRowInk = Math.max(2, Math.round(w * 0.02));
    const minColInk = Math.max(2, Math.round(h * 0.02));
    let ty1 = minInkY;
    let ty2 = maxInkY;
    let tx1 = minInkX;
    let tx2 = maxInkX;
    while (ty1 < ty2 && rowCounts[ty1 - y1] < minRowInk) ty1++;
    while (ty2 > ty1 && rowCounts[ty2 - y1] < minRowInk) ty2--;
    while (tx1 < tx2 && colCounts[tx1 - x1] < minColInk) tx1++;
    while (tx2 > tx1 && colCounts[tx2 - x1] < minColInk) tx2--;
    if (tx2 - tx1 >= 6 && ty2 - ty1 >= 6) {
      minInkX = tx1;
      maxInkX = tx2;
      minInkY = ty1;
      maxInkY = ty2;
    }
  }

  const inkR = sumR / inkPixels;
  const inkG = sumG / inkPixels;
  const inkB = sumB / inkPixels;
  const bgLum = luminance(bg.r, bg.g, bg.b);
  const inkLum = luminance(inkR, inkG, inkB);

  let textColor;
  if (Math.abs(bgLum - inkLum) < 75) {
    textColor = bgLum < 128 ? '#f8fafc' : '#111111';
  } else if (bgLum > 160 && inkLum < 90) {
    textColor = '#111111';
  } else if (bgLum < 80 && inkLum > 170) {
    textColor = '#ffffff';
  } else {
    textColor = rgbToHex(inkR, inkG, inkB);
  }

  const extractRuns = (counts, minThreshold) => {
    const runs = [];
    let runLen = 0;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] >= minThreshold) {
        runLen++;
      } else if (runLen > 0) {
        if (runLen >= 5) runs.push(runLen);
        runLen = 0;
      }
    }
    if (runLen >= 5) runs.push(runLen);
    return runs;
  };

  const rowRuns = extractRuns(rowCounts, Math.max(2, Math.round(w * 0.04)));
  const colRuns = extractRuns(colCounts, Math.max(2, Math.round(h * 0.04)));
  const useVerticalRuns = orientation === 'vertical' && colRuns.length >= rowRuns.length;
  const primaryRuns = useVerticalRuns ? colRuns : rowRuns;

  let estimatedFontPx = null;
  if (primaryRuns.length > 0) {
    primaryRuns.sort((a, b) => a - b);
    const medianRun = primaryRuns[Math.floor(primaryRuns.length / 2)];
    estimatedFontPx = clamp(medianRun * 1.08, 10, Math.max(22, imgH * 0.065));
  }

  const pad = Math.max(2, Math.round(Math.min(imgW, imgH) * 0.003));

  return {
    inkBox: {
      x1: clamp(minInkX - pad, x1, x2),
      y1: clamp(minInkY - pad, y1, y2),
      x2: clamp(maxInkX + pad, x1, x2),
      y2: clamp(maxInkY + pad, y1, y2)
    },
    textColor,
    estimatedFontPx,
    inkDensity: inkPixels / Math.max(1, w * h)
  };
}

function pxBoxToPercent(box, imgW, imgH) {
  const x = clamp((box.x1 / imgW) * 100, 0, 100);
  const y = clamp((box.y1 / imgH) * 100, 0, 100);
  const x2 = clamp(((box.x2 + 1) / imgW) * 100, x, 100);
  const y2 = clamp(((box.y2 + 1) / imgH) * 100, y, 100);
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    width: Math.round(Math.max(1, x2 - x) * 100) / 100,
    height: Math.round(Math.max(1, y2 - y) * 100) / 100
  };
}

/**
 * Memperbaiki seluruh textBlocks hasil Vision LLM menggunakan data piksel gambar asli:
 * - Memasang pagar pemisah antar-bubble (cegah double-bubble saling menelan)
 * - Strict anti-leak flood-fill (cegah kotak meledak menutupi wajah karakter)
 * - Auto-sampling warna latar & tinta asli
 * - Deteksi inkBox ketat + estimasi ukuran font asli
 */
export function refineBlocksWithImageData(blocks, imageData) {
  if (!Array.isArray(blocks) || blocks.length === 0) return [];
  if (!imageData || !imageData.data || !imageData.width || !imageData.height) {
    return blocks;
  }

  const { data, width: imgW, height: imgH } = imageData;

  const rawBoxes = blocks.map(block => {
    const x1 = clamp(Math.floor((block.x / 100) * imgW), 0, imgW - 1);
    const y1 = clamp(Math.floor((block.y / 100) * imgH), 0, imgH - 1);
    const x2 = clamp(Math.ceil(((block.x + block.width) / 100) * imgW) - 1, x1, imgW - 1);
    const y2 = clamp(Math.ceil(((block.y + block.height) / 100) * imgH) - 1, y1, imgH - 1);
    return { x1, y1, x2, y2 };
  });

  return blocks.map((block, idx) => {
    const { x1: rawX1, y1: rawY1, x2: rawX2, y2: rawY2 } = rawBoxes[idx];
    const barrier = computeNeighborBarrier(idx, rawBoxes, imgW, imgH);

    const shape = block.shape || 'bubble';
    const isFloatingOrSfx = shape === 'sfx' || shape === 'floating';

    // 1. Sampling warna latar dominan di ROI
    const bg = sampleDominantBackground(data, imgW, imgH, rawX1, rawY1, rawX2, rawY2);
    const bgColor = rgbToHex(bg.r, bg.g, bg.b);
    const fallbackTextColor = bg.isDark ? '#f8fafc' : '#111111';

    if (shape === 'sfx' && bg.purity < 0.65) {
      return {
        ...block,
        bgColor: 'transparent',
        textColor: fallbackTextColor,
        isDarkBubble: bg.isDark,
        isClosedBubble: false,
        isElliptical: false,
        bgPurity: Math.round(bg.purity * 100) / 100,
        safeBox: { x: block.x, y: block.y, width: block.width, height: block.height },
        inkBox: { x: block.x, y: block.y, width: block.width, height: block.height }
      };
    }

    // 2. Deteksi interior bubble tertutup dengan anti-leak ketat & pagar tetangga
    let bubbleInfo = null;
    if (!isFloatingOrSfx && bg.purity >= 0.36) {
      bubbleInfo = findClosedBubbleInterior(data, imgW, imgH, rawX1, rawY1, rawX2, rawY2, bg, barrier);
    }

    const isClosedBubble = Boolean(bubbleInfo && !bubbleInfo.leaked && bubbleInfo.safe);

    // Area scan tinta: closed bubble = outer kontur interior; open/borderless = ROI dibatasi barrier tetangga
    let inkSearchBox;
    if (isClosedBubble) {
      inkSearchBox = { ...bubbleInfo.outer };
    } else {
      inkSearchBox = {
        x1: Math.max(barrier.x1, rawX1),
        y1: Math.max(barrier.y1, rawY1),
        x2: Math.min(barrier.x2, rawX2),
        y2: Math.min(barrier.y2, rawY2)
      };
      if (inkSearchBox.x2 <= inkSearchBox.x1 + 4 || inkSearchBox.y2 <= inkSearchBox.y1 + 4) {
        inkSearchBox = { x1: rawX1, y1: rawY1, x2: rawX2, y2: rawY2 };
      }
    }

    // 3. Deteksi tinta huruf asli & estimasi ukuran font asli
    const inkAnalysis = detectTextInkAndFont(
      data,
      imgW,
      imgH,
      inkSearchBox,
      bg,
      isClosedBubble ? bubbleInfo : null,
      block.orientation || 'horizontal'
    );

    let finalBoxPx = { x1: rawX1, y1: rawY1, x2: rawX2, y2: rawY2 };
    let safeBoxPx = { x1: rawX1, y1: rawY1, x2: rawX2, y2: rawY2 };
    let inkBoxPx = inkAnalysis?.inkBox || { x1: rawX1, y1: rawY1, x2: rawX2, y2: rawY2 };
    let outerBubbleBoxPx = null;
    let isElliptical = false;

    if (isClosedBubble) {
      const insetBorder = bubbleInfo.isRectangular ? 2 : 1;
      const innerBound = {
        x1: Math.max(barrier.x1, bubbleInfo.outer.x1 + insetBorder),
        y1: Math.max(barrier.y1, bubbleInfo.outer.y1 + insetBorder),
        x2: Math.min(barrier.x2, Math.max(bubbleInfo.outer.x1 + insetBorder + 6, bubbleInfo.outer.x2 - insetBorder)),
        y2: Math.min(barrier.y2, Math.max(bubbleInfo.outer.y1 + insetBorder + 6, bubbleInfo.outer.y2 - insetBorder))
      };
      outerBubbleBoxPx = innerBound;

      isElliptical = !bubbleInfo.isRectangular && !bubbleInfo.touchedBarrier && bubbleInfo.fillRatio >= 0.68 && (shape === 'bubble' || shape === 'thought');

      if (isElliptical) {
        const ew = innerBound.x2 - innerBound.x1 + 1;
        const eh = innerBound.y2 - innerBound.y1 + 1;
        const ix = Math.max(4, Math.round(ew * 0.14));
        const iy = Math.max(4, Math.round(eh * 0.14));
        safeBoxPx = {
          x1: clamp(innerBound.x1 + ix, innerBound.x1, innerBound.x2 - 6),
          y1: clamp(innerBound.y1 + iy, innerBound.y1, innerBound.y2 - 6),
          x2: clamp(innerBound.x2 - ix, innerBound.x1 + 6, innerBound.x2),
          y2: clamp(innerBound.y2 - iy, innerBound.y1 + 6, innerBound.y2)
        };
      } else {
        safeBoxPx = { ...bubbleInfo.safe };
      }

      if (inkAnalysis?.inkBox) {
        const clampedInk = {
          x1: clamp(inkAnalysis.inkBox.x1, innerBound.x1, innerBound.x2),
          y1: clamp(inkAnalysis.inkBox.y1, innerBound.y1, innerBound.y2),
          x2: clamp(inkAnalysis.inkBox.x2, innerBound.x1, innerBound.x2),
          y2: clamp(inkAnalysis.inkBox.y2, innerBound.y1, innerBound.y2)
        };
        inkBoxPx = clampedInk;

        if (!isElliptical) {
          safeBoxPx = {
            x1: Math.min(safeBoxPx.x1, clampedInk.x1),
            y1: Math.min(safeBoxPx.y1, clampedInk.y1),
            x2: Math.max(safeBoxPx.x2, clampedInk.x2),
            y2: Math.max(safeBoxPx.y2, clampedInk.y2)
          };
        }
      }

      finalBoxPx = bubbleInfo.isRectangular || isElliptical ? { ...innerBound } : { ...safeBoxPx };
      if (inkBoxPx && shape !== 'sfx') {
        finalBoxPx = {
          x1: clamp(Math.min(finalBoxPx.x1, inkBoxPx.x1 - 4), barrier.x1, finalBoxPx.x1),
          y1: clamp(Math.min(finalBoxPx.y1, inkBoxPx.y1 - 4), barrier.y1, finalBoxPx.y1),
          x2: clamp(Math.max(finalBoxPx.x2, inkBoxPx.x2 + 4), finalBoxPx.x2, barrier.x2),
          y2: clamp(Math.max(finalBoxPx.y2, inkBoxPx.y2 + 4), finalBoxPx.y2, barrier.y2)
        };
      }
    } else if (inkAnalysis?.inkBox) {
      // Open / borderless / leaked bubble: untuk kotak non-floating/SFX, JANGAN menyusut lebih kecil dari raw VLM
      // agar 0 huruf/outline asli mengintip; pakai UNION(raw, inkBox) + padding aman dibatasi barrier tetangga.
      const roiW = rawX2 - rawX1 + 1;
      const roiH = rawY2 - rawY1 + 1;
      const isThinBanner = roiH < imgH * 0.035;
      const padX = Math.max(4, Math.min(14, Math.round(roiW * 0.045)));
      const padY = isThinBanner
        ? Math.max(6, Math.min(18, Math.round(roiH * 0.14)))
        : Math.max(5, Math.min(16, Math.round(roiH * 0.06)));
      const uX1 = isFloatingOrSfx ? inkAnalysis.inkBox.x1 : Math.min(rawX1, inkAnalysis.inkBox.x1);
      const uY1 = isFloatingOrSfx ? inkAnalysis.inkBox.y1 : Math.min(rawY1, inkAnalysis.inkBox.y1);
      const uX2 = isFloatingOrSfx ? inkAnalysis.inkBox.x2 : Math.max(rawX2, inkAnalysis.inkBox.x2);
      const uY2 = isFloatingOrSfx ? inkAnalysis.inkBox.y2 : Math.max(rawY2, inkAnalysis.inkBox.y2);
      finalBoxPx = {
        x1: clamp(uX1 - padX, barrier.x1, rawX2),
        y1: clamp(uY1 - padY, barrier.y1, rawY2),
        x2: clamp(uX2 + padX, rawX1, barrier.x2),
        y2: clamp(uY2 + padY, rawY1, barrier.y2)
      };
      safeBoxPx = { ...finalBoxPx };
    }

    let refinedShape = shape;
    if (isClosedBubble && shape === 'bubble' && bubbleInfo.isRectangular) {
      refinedShape = 'box';
    }

    const finalPct = pxBoxToPercent(finalBoxPx, imgW, imgH);
    const safePct = pxBoxToPercent(safeBoxPx, imgW, imgH);
    const inkPct = pxBoxToPercent(inkBoxPx, imgW, imgH);
    const outerPct = outerBubbleBoxPx ? pxBoxToPercent(outerBubbleBoxPx, imgW, imgH) : null;

    const isSfx = shape === 'sfx';
    const effectiveBgColor = bg.purity >= 0.34
      ? bgColor
      : (isSfx ? 'transparent' : (bg.isDark ? '#111827' : '#f9fafb'));
    if (!isClosedBubble && !isSfx && bg.purity < 0.36) {
      isElliptical = false;
    }

    return {
      ...block,
      x: finalPct.x,
      y: finalPct.y,
      width: finalPct.width,
      height: finalPct.height,
      safeBox: safePct,
      inkBox: inkPct,
      outerBubbleBox: outerPct,
      isElliptical,
      shape: refinedShape,
      bgColor: effectiveBgColor,
      textColor: inkAnalysis?.textColor || fallbackTextColor,
      isDarkBubble: bg.isDark,
      isClosedBubble,
      bgPurity: Math.round(bg.purity * 100) / 100,
      originalFontRatio: inkAnalysis?.estimatedFontPx
        ? Math.round((inkAnalysis.estimatedFontPx / imgH) * 10000) / 10000
        : null
    };
  });
}

export async function refineBlocksFromDataUrl(blocks, imageDataUrl) {
  if (!Array.isArray(blocks) || blocks.length === 0) return blocks || [];
  if (!imageDataUrl || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    return blocks;
  }

  try {
    const resp = await fetch(imageDataUrl);
    const blob = await resp.blob();
    const bitmap = await createImageBitmap(blob);

    const maxSide = 1280;
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > maxSide ? maxSide / longest : 1;
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      bitmap.close?.();
      return blocks;
    }

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close?.();

    const imageData = ctx.getImageData(0, 0, targetW, targetH);
    return refineBlocksWithImageData(blocks, imageData);
  } catch (err) {
    console.warn('[BubbleRefiner] Canvas refinement skipped:', err?.message || err);
    return blocks;
  }
}
