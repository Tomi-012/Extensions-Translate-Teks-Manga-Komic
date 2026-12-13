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
    const vertOverlapRatio = vertOverlap / Math.max(1, Math.min(myH, oH));
    const horizOverlapRatio = horizOverlap / Math.max(1, Math.min(myW, oW));

    // Pasang pagar simetris di sumbu pemisah dominan:
    // - Side-by-side (horizontal barrier): tumpang tindih vertikal jelas (>0.25) DAN tidak bertumpuk penuh secara horizontal (<0.35)!
    // - Stacked (vertical barrier): tumpang tindih horizontal jelas (>0.25) DAN tidak sejajar penuh secara vertikal (<0.35)!
    // Mencegah 2 baris tipis bertumpuk vertikal (mis. username di atas timestamp) terpotong garis vertikal!
    if (vertOverlapRatio > 0.25 && horizOverlapRatio < 0.35 && dx >= dy * 0.55) {
      if (oCx > myCx) {
        const midX = Math.floor((me.x2 + other.x1) / 2);
        const safeMid = Math.max(Math.round(myCx + 8), midX - 1);
        if (safeMid < limitX2) limitX2 = safeMid;
      } else {
        const midX = Math.ceil((other.x2 + me.x1) / 2);
        const safeMid = Math.min(Math.round(myCx - 8), midX + 1);
        if (safeMid > limitX1) limitX1 = safeMid;
      }
    } else if (horizOverlapRatio > 0.25 && vertOverlapRatio < 0.35 && dy > dx * 0.45) {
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

  // Jendela ekspansi cukup lega untuk bubble oval tinggi & kotak VLM yang sedikit bergeser, tetap terbatasi barrier
  const padX = Math.max(36, Math.round(Math.min(imgW * 0.18, roiW * 1.35)));
  const padY = Math.max(44, Math.round(Math.min(imgH * 0.18, roiH * 1.65)));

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

  const compId = new Int32Array(winW * winH);
  const bgTolSq = 36 * 36;

  const isBgPixel = (gx, gy) => {
    const idx = (gy * imgW + gx) * 4;
    return colorDistSq(data[idx], data[idx + 1], data[idx + 2], bg.r, bg.g, bg.b) <= bgTolSq;
  };

  // Batas ketat luas flood-fill (cukup lega untuk kotak narasi tertutup namun mencegah ledakan ke artwork)
  const maxAllowedArea = Math.min(winW * winH * 0.92, Math.max(roiArea * 6.5, 4500));

  // Component-Isolated Smart Seeding:
  // Jalankan BFS TERPISAH untuk tiap titik benih di dalam ROI (pusat dulu, lalu grid inti & tepi dalam).
  // Jika kotak VLM sedikit melewati border hitam bubble, benih di luar border akan bocor dan dibuang,
  // sedangkan benih di dalam bubble akan menemukan kontur interior tertutup yang 100% murni tanpa kontaminasi!
  const candidateSeeds = [];
  const pushSeed = (gx, gy) => {
    const cx = clamp(Math.round(gx), winX1, winX2);
    const cy = clamp(Math.round(gy), winY1, winY2);
    candidateSeeds.push([cx, cy]);
  };
  const roiCx0 = (roiX1 + roiX2) / 2;
  const roiCy0 = (roiY1 + roiY2) / 2;
  pushSeed(roiCx0, roiCy0);
  const fracSteps = [0.22, 0.5, 0.78];
  for (const fy of fracSteps) {
    for (const fx of fracSteps) {
      if (fx === 0.5 && fy === 0.5) continue;
      pushSeed(roiX1 + roiW * fx, roiY1 + roiH * fy);
    }
  }
  // Tambahan probe tepi-dalam untuk kotak VLM yang sedikit bergeser menyentuh sebagian bubble
  pushSeed(roiX1 + roiW * 0.08, roiCy0);
  pushSeed(roiX2 - roiW * 0.08, roiCy0);
  pushSeed(roiCx0, roiY1 + roiH * 0.08);
  pushSeed(roiCx0, roiY2 - roiH * 0.08);
  // Jika pusat ROI persis menimpa huruf hitam, coba geser sedikit 3px/6px untuk menemukan piksel latar di dekatnya
  for (const off of [-4, 4, -8, 8]) {
    pushSeed(roiCx0 + off, roiCy0);
    pushSeed(roiCx0, roiCy0 + off);
  }

  const queue = new Int32Array(winW * winH);
  let nextCid = 1;
  let bestComp = null;

  for (const [sx, sy] of candidateSeeds) {
    if (!isBgPixel(sx, sy)) continue;
    const startPos = (sy - winY1) * winW + (sx - winX1);
    if (compId[startPos] !== 0) continue;

    const cid = nextCid++;
    let head = 0;
    let tail = 0;
    compId[startPos] = cid;
    queue[tail++] = startPos;

    let touchedOuterWall = 0;
    let touchedBarrier = false;
    let minY = winH;
    let maxY = -1;
    let minX = winW;
    let maxX = -1;
    let filledArea = 0;
    let roiBgOverlap = 0;
    let leaked = false;

    while (head < tail) {
      const pos = queue[head++];
      const ly = (pos / winW) | 0;
      const lx = pos - ly * winW;
      const gx = winX1 + lx;
      const gy = winY1 + ly;

      filledArea++;
      if (gx >= roiX1 && gx <= roiX2 && gy >= roiY1 && gy <= roiY2) roiBgOverlap++;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;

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
            leaked = true;
            break;
          }
        } else {
          touchedBarrier = true;
        }
      }

      if (filledArea > maxAllowedArea) {
        leaked = true;
        break;
      }

      if (lx > 0) {
        const n = pos - 1;
        if (compId[n] === 0 && isBgPixel(gx - 1, gy)) {
          compId[n] = cid;
          queue[tail++] = n;
        }
      }
      if (lx + 1 < winW) {
        const n = pos + 1;
        if (compId[n] === 0 && isBgPixel(gx + 1, gy)) {
          compId[n] = cid;
          queue[tail++] = n;
        }
      }
      if (ly > 0) {
        const n = pos - winW;
        if (compId[n] === 0 && isBgPixel(gx, gy - 1)) {
          compId[n] = cid;
          queue[tail++] = n;
        }
      }
      if (ly + 1 < winH) {
        const n = pos + winW;
        if (compId[n] === 0 && isBgPixel(gx, gy + 1)) {
          compId[n] = cid;
          queue[tail++] = n;
        }
      }
    }

    if (leaked) continue;
    const rawW = maxX - minX + 1;
    const rawH = maxY - minY + 1;
    if (rawW < 10 || rawH < 10) continue;

    // Cek seberapa besar komponen ini menampung ROI VLM
    const gx1 = winX1 + minX;
    const gy1 = winY1 + minY;
    const gx2 = winX1 + maxX;
    const gy2 = winY1 + maxY;
    const ix1 = Math.max(roiX1, gx1);
    const iy1 = Math.max(roiY1, gy1);
    const ix2 = Math.min(roiX2, gx2);
    const iy2 = Math.min(roiY2, gy2);
    const interArea = Math.max(0, ix2 - ix1 + 1) * Math.max(0, iy2 - iy1 + 1);
    const overlapRatio = interArea / Math.max(1, roiArea);
    if (overlapRatio < 0.20) continue;

    // Cek keberadaan tinta huruf di dalam interior komponen (membedakan speech bubble vs kantong kosong!)
    let innerSamples = 0;
    let innerInk = 0;
    const sStepX = Math.max(1, Math.floor(rawW / 12));
    const sStepY = Math.max(1, Math.floor(rawH / 12));
    for (let ly = minY + 2; ly <= maxY - 2; ly += sStepY) {
      for (let lx = minX + 2; lx <= maxX - 2; lx += sStepX) {
        const p = ly * winW + lx;
        if (compId[p] === cid) {
          innerSamples++;
        } else {
          // Non-bg pixel di antara dua sisi komponen -> potensi tinta huruf!
          const gx = winX1 + lx;
          const gy = winY1 + ly;
          const idx = (gy * imgW + gx) * 4;
          if (colorDistSq(data[idx], data[idx + 1], data[idx + 2], bg.r, bg.g, bg.b) >= 60 * 60) {
            innerInk++;
            innerSamples++;
          }
        }
      }
    }
    const inkRatio = innerSamples > 0 ? innerInk / innerSamples : 0;
    const hasEnclosedInk = innerInk >= 2 && inkRatio >= 0.015;
    const cDist = Math.hypot((gx1 + gx2) / 2 - roiCx0, (gy1 + gy2) / 2 - roiCy0) / Math.max(20, Math.hypot(roiW, roiH));

    const score =
      overlapRatio * 3.2 +
      (hasEnclosedInk ? 2.4 : -1.5) +
      (touchedBarrier ? 0.0 : 1.0) +
      Math.min(1.0, roiBgOverlap / Math.max(1, roiArea)) * 1.2 -
      cDist * 0.9;

    if (!bestComp || score > bestComp.score) {
      bestComp = { cid, score, touchedOuterWall, touchedBarrier, minX, maxX, minY, maxY, filledArea };
    }
  }

  if (!bestComp) return { leaked: true };

  // Rekonstruksi profil kontur HANYA dari komponen pemenang (100% bebas kontaminasi luar!)
  const { cid: bestCid, touchedOuterWall, touchedBarrier, minX, maxX, minY, maxY } = bestComp;
  const rowMinX = new Int32Array(winH).fill(winW);
  const rowMaxX = new Int32Array(winH).fill(-1);
  const colMinY = new Int32Array(winW).fill(winH);
  const colMaxY = new Int32Array(winW).fill(-1);
  const visited = new Uint8Array(winW * winH);

  for (let ly = minY; ly <= maxY; ly++) {
    const rowOff = ly * winW;
    for (let lx = minX; lx <= maxX; lx++) {
      const pos = rowOff + lx;
      if (compId[pos] === bestCid) {
        visited[pos] = 1;
        if (lx < rowMinX[ly]) rowMinX[ly] = lx;
        if (lx > rowMaxX[ly]) rowMaxX[ly] = lx;
        if (ly < colMinY[lx]) colMinY[lx] = ly;
        if (ly > colMaxY[lx]) colMaxY[lx] = ly;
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

  // Kotak persegi panjang sejati punya sudut penuh di 8% atas & 92% bawah (>=80% lebar; oval sejati hanya ~54%!).
  const topCornerLy = clamp(bodyMinY + Math.round(bubbleH * 0.08), bodyMinY, bodyMaxY);
  const botCornerLy = clamp(bodyMaxY - Math.round(bubbleH * 0.08), bodyMinY, bodyMaxY);
  const topCornerW = rowMaxX[topCornerLy] >= rowMinX[topCornerLy]
    ? Math.min(bodyMaxX, rowMaxX[topCornerLy]) - Math.max(bodyMinX, rowMinX[topCornerLy]) + 1
    : 0;
  const botCornerW = rowMaxX[botCornerLy] >= rowMinX[botCornerLy]
    ? Math.min(bodyMaxX, rowMaxX[botCornerLy]) - Math.max(bodyMinX, rowMinX[botCornerLy]) + 1
    : 0;
  const hasSquareCorners = topCornerW >= bubbleW * 0.80 && botCornerW >= bubbleW * 0.80;
  const isRectangular =
    (fillRatio >= 0.84 && hasSquareCorners) ||
    (fillRatio >= 0.90 && Math.max(topCornerW, botCornerW) >= bubbleW * 0.86);

  const isSharpNarrationBox =
    fillRatio >= 0.89 && topCornerW >= bubbleW * 0.84 && botCornerW >= bubbleW * 0.84;

  // WAJIB !touchedBarrier agar ruang panel screentone terbuka yang terjepit barrier tetangga
  // TIDAK pernah dianggap bubble kedap-air dan membesar menimpa kepala karakter!
  const watertightClosed =
    touchedOuterWall === 0 &&
    !touchedBarrier &&
    fillRatio >= 0.70 &&
    bubbleW <= imgW * 0.62 &&
    bubbleH <= imgH * 0.45;
  const isCrispRectClosed = watertightClosed && hasSquareCorners && fillRatio >= 0.86;
  const maxWMult = isCrispRectClosed ? 3.2 : watertightClosed ? 2.15 : 1.65;
  const maxHMult = isCrispRectClosed ? 3.8 : watertightClosed ? 3.1 : 1.85;
  const maxAreaMult = isCrispRectClosed ? 7.0 : watertightClosed ? 4.8 : 2.6;

  // Anti-explosion & anti-shift guard:
  if (bubbleW > roiW * maxWMult || bubbleH > roiH * maxHMult || bubbleW * bubbleH > roiArea * maxAreaMult) {
    return { leaked: true };
  }

  const roiCx = (roiX1 + roiX2) / 2;
  const roiCy = (roiY1 + roiY2) / 2;
  const bubCx = winX1 + (bodyMinX + bodyMaxX) / 2;
  const bubCy = winY1 + (bodyMinY + bodyMaxY) / 2;
  const cleanShapeNoOuterLeak = touchedOuterWall === 0 && fillRatio >= 0.78;
  const maxShiftX = isCrispRectClosed
    ? Math.max(bubbleW * 0.52, 56)
    : watertightClosed || cleanShapeNoOuterLeak
      ? Math.max(bubbleW * 0.50, 50)
      : Math.max(roiW * 0.34, 24);
  const maxShiftY = isCrispRectClosed
    ? Math.max(bubbleH * 0.55, 64)
    : watertightClosed || cleanShapeNoOuterLeak
      ? Math.max(bubbleH * 0.52, 60)
      : Math.max(roiH * 0.36, 26);
  if (Math.abs(bubCx - roiCx) > maxShiftX || Math.abs(bubCy - roiCy) > maxShiftY) {
    return { leaked: true };
  }

  // Deteksi sisi datar terpotong tepi panel (mis. bubble nempel di garis tepi kiri/kanan panel)
  // agar TIDAK digambar elips 50% simetris yang menyisakan celah huruf di sudut datar!
  const flatY1 = clamp(bodyMinY + Math.round(bubbleH * 0.12), bodyMinY, bodyMaxY);
  const flatY2 = clamp(bodyMaxY - Math.round(bubbleH * 0.12), flatY1, bodyMaxY);
  let flatTotal = 0;
  let leftFlat = 0;
  let rightFlat = 0;
  for (let ly = flatY1; ly <= flatY2; ly++) {
    if (rowMaxX[ly] >= rowMinX[ly]) {
      flatTotal++;
      if (rowMinX[ly] <= bodyMinX + 2) leftFlat++;
      if (rowMaxX[ly] >= bodyMaxX - 2) rightFlat++;
    }
  }
  const hasFlatPanelSide = flatTotal > 0 && (leftFlat / flatTotal >= 0.72 || rightFlat / flatTotal >= 0.72);
  const isTrueOvalContour =
    !isRectangular &&
    !hasFlatPanelSide &&
    fillRatio <= 0.86 &&
    topCornerW < bubbleW * 0.82 &&
    botCornerW < bubbleW * 0.82;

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
    isSharpNarrationBox,
    isTrueOvalContour,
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
    let bg = sampleDominantBackground(data, imgW, imgH, rawX1, rawY1, rawX2, rawY2);
    let bgColor = rgbToHex(bg.r, bg.g, bg.b);
    let fallbackTextColor = bg.isDark ? '#f8fafc' : '#111111';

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
    // Izinkan juga untuk `floating` bila ternyata berada di dalam bubble putih tertutup kedap-air (mis. VLM salah label "HIHIHI")
    let bubbleInfo = null;
    if (shape !== 'sfx' && bg.purity >= (shape === 'floating' ? 0.55 : 0.36)) {
      const candInfo = findClosedBubbleInterior(data, imgW, imgH, rawX1, rawY1, rawX2, rawY2, bg, barrier);
      if (candInfo && !candInfo.leaked && (shape !== 'floating' || (!candInfo.touchedBarrier && candInfo.fillRatio >= 0.72))) {
        bubbleInfo = candInfo;
      }
    }

    // Fallback untuk bubble/kotak putih yang box VLM-nya sedikit bergeser ke garis panel/latar gelap
    if (
      (!bubbleInfo || bubbleInfo.leaked) &&
      !isFloatingOrSfx &&
      (bg.purity < 0.36 || (!bg.isDark && (bg.r < 245 || bg.g < 245 || bg.b < 245)) || bg.isDark)
    ) {
      let totalSamp = 0;
      let whiteSamp = 0;
      const sxStep = Math.max(1, Math.floor((rawX2 - rawX1) / 24));
      const syStep = Math.max(1, Math.floor((rawY2 - rawY1) / 24));
      for (let yy = rawY1; yy <= rawY2; yy += syStep) {
        const rOff = yy * imgW * 4;
        for (let xx = rawX1; xx <= rawX2; xx += sxStep) {
          const pIdx = rOff + xx * 4;
          totalSamp++;
          if (data[pIdx] >= 232 && data[pIdx + 1] >= 232 && data[pIdx + 2] >= 232) whiteSamp++;
        }
      }
      if (totalSamp > 0 && whiteSamp / totalSamp >= 0.18) {
        const whiteBg = { r: 255, g: 255, b: 255, purity: 0.95, isDark: false };
        const whiteClosed = findClosedBubbleInterior(data, imgW, imgH, rawX1, rawY1, rawX2, rawY2, whiteBg, barrier);
        if (whiteClosed && !whiteClosed.leaked && whiteClosed.fillRatio >= 0.70) {
          bubbleInfo = whiteClosed;
          bg = whiteBg;
          bgColor = '#ffffff';
          fallbackTextColor = '#111111';
        }
      }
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

      isElliptical =
        Boolean(bubbleInfo.isTrueOvalContour) &&
        !bubbleInfo.isRectangular &&
        !bubbleInfo.touchedBarrier &&
        bubbleInfo.fillRatio >= 0.68 &&
        (shape === 'bubble' || shape === 'thought');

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
      // Open / borderless / leaked bubble: JANGAN menyusut lebih kecil dari raw VLM untuk kotak opaque
      // (termasuk floating text yang punya background solid) agar 0 huruf asli mengintip!
      const roiW = rawX2 - rawX1 + 1;
      const roiH = rawY2 - rawY1 + 1;
      let extY1 = inkAnalysis.inkBox.y1;
      let extY2 = inkAnalysis.inkBox.y2;

      // Probe kelanjutan baris teks vertikal ringan saat tinta asli menyentuh tepi atas/bawah ROI
      // di atas latar bersih (menangkap baris teks terakhir/pertama yang terpotong tipis oleh VLM, mis. "paper?"/"happy...")
      if (shape !== 'sfx' && bg.purity >= 0.72 && roiW >= 16) {
        const scanX1 = clamp(rawX1 + Math.round(roiW * 0.10), 0, imgW - 1);
        const scanX2 = clamp(rawX2 - Math.round(roiW * 0.10), scanX1, imgW - 1);
        const scanW = Math.max(1, scanX2 - scanX1 + 1);
        const minTextRowInk = Math.max(3, Math.round(scanW * 0.035));
        const maxExtra = Math.min(22, Math.max(10, Math.round(roiH * 0.25)));
        const maxGap = Math.max(6, Math.round((inkAnalysis.estimatedFontPx || 14) * 0.65));
        const countRowInk = (yy) => {
          let c = 0;
          const rOff = yy * imgW * 4;
          for (let xx = scanX1; xx <= scanX2; xx++) {
            const p = rOff + xx * 4;
            if (colorDistSq(data[p], data[p + 1], data[p + 2], bg.r, bg.g, bg.b) >= 60 * 60) c++;
          }
          return c;
        };
        if (extY2 >= rawY2 - 3) {
          let gap = 0;
          let extraRows = 0;
          let lastGoodY = extY2;
          const limY = Math.min(barrier.y2, rawY2 + maxExtra);
          for (let yy = rawY2 + 1; yy <= limY; yy++) {
            const c = countRowInk(yy);
            if (c > scanW * 0.52) break; // garis border panel / artwork pekat -> berhenti!
            if (c >= minTextRowInk) {
              gap = 0;
              extraRows++;
              lastGoodY = yy;
            } else {
              gap++;
              if (gap > maxGap) break;
            }
          }
          if (extraRows >= 3) extY2 = Math.min(barrier.y2, lastGoodY + 3);
        }
        if (extY1 <= rawY1 + 3) {
          let gap = 0;
          let extraRows = 0;
          let lastGoodY = extY1;
          const limY = Math.max(barrier.y1, rawY1 - maxExtra);
          for (let yy = rawY1 - 1; yy >= limY; yy--) {
            const c = countRowInk(yy);
            if (c > scanW * 0.52) break;
            if (c >= minTextRowInk) {
              gap = 0;
              extraRows++;
              lastGoodY = yy;
            } else {
              gap++;
              if (gap > maxGap) break;
            }
          }
          if (extraRows >= 3) extY1 = Math.max(barrier.y1, lastGoodY - 3);
        }
      }

      const isThinBanner = roiH < imgH * 0.035;
      const padX = Math.max(4, Math.min(14, Math.round(roiW * 0.045)));
      const padY = isThinBanner
        ? Math.max(6, Math.min(18, Math.round(roiH * 0.14)))
        : Math.max(5, Math.min(16, Math.round(roiH * 0.06)));
      const uX1 = shape === 'sfx' ? inkAnalysis.inkBox.x1 : Math.min(rawX1, inkAnalysis.inkBox.x1);
      const uY1 = shape === 'sfx' ? extY1 : Math.min(rawY1, extY1);
      const uX2 = shape === 'sfx' ? inkAnalysis.inkBox.x2 : Math.max(rawX2, inkAnalysis.inkBox.x2);
      const uY2 = shape === 'sfx' ? extY2 : Math.max(rawY2, extY2);
      finalBoxPx = {
        x1: clamp(uX1 - padX, barrier.x1, rawX2),
        y1: clamp(uY1 - padY, barrier.y1, rawY2),
        x2: clamp(uX2 + padX, rawX1, barrier.x2),
        y2: clamp(uY2 + padY, rawY1, barrier.y2)
      };
      inkBoxPx = {
        x1: Math.min(inkBoxPx.x1, uX1),
        y1: Math.min(inkBoxPx.y1, uY1),
        x2: Math.max(inkBoxPx.x2, uX2),
        y2: Math.max(inkBoxPx.y2, uY2)
      };
      safeBoxPx = { ...finalBoxPx };
    }

    let refinedShape = shape;
    if (isClosedBubble && shape === 'bubble' && bubbleInfo.isSharpNarrationBox) {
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

function scoreRefinedBatch(list) {
  let score = 0;
  for (const item of list) {
    if (item.isClosedBubble) score += 3.0;
    const purity = Number(item.bgPurity || 0);
    if (purity >= 0.68) score += 1.4;
    else if (purity < 0.32) score -= 0.8;
    if (item.originalFontRatio != null) score += 1.5;
    else score -= 0.8;
    score += purity;
  }
  return score;
}

function buildPixelRescaledBlocks(blocks, ocrW, ocrH, swapped = false) {
  if (!ocrW || !ocrH || ocrW < 60 || ocrH < 60) return null;
  if (Math.abs(ocrW - 1000) <= 65 && Math.abs(ocrH - 1000) <= 65) return null;

  let maxRawX2 = 0;
  let maxRawY2 = 0;
  for (const b of blocks) {
    const rx2 = (swapped ? (b.y + b.height) : (b.x + b.width)) * 10;
    const ry2 = (swapped ? (b.x + b.width) : (b.y + b.height)) * 10;
    if (rx2 > maxRawX2) maxRawX2 = rx2;
    if (ry2 > maxRawY2) maxRawY2 = ry2;
  }
  // Hanya uji interpretasi piksel jika SELURUH kotak berada dalam dimensi gambar OCR (+7% toleransi)
  // dan setidaknya satu kotak mencapai > 40% lebar/tinggi gambar OCR
  if (maxRawX2 > ocrW * 1.07 || maxRawY2 > ocrH * 1.07) return null;
  if (maxRawX2 < ocrW * 0.40 && maxRawY2 < ocrH * 0.40) return null;

  const scaleX = 1000 / ocrW;
  const scaleY = 1000 / ocrH;
  return blocks.map(b => {
    const bx = swapped ? b.y : b.x;
    const by = swapped ? b.x : b.y;
    const bw = swapped ? b.height : b.width;
    const bh = swapped ? b.width : b.height;
    const nx = clamp(bx * scaleX, 0, 98.5);
    const ny = clamp(by * scaleY, 0, 98.5);
    const nw = clamp(bw * scaleX, 1.5, 100 - nx);
    const nh = clamp(bh * scaleY, 1.5, 100 - ny);
    return {
      ...b,
      x: Math.round(nx * 100) / 100,
      y: Math.round(ny * 100) / 100,
      width: Math.round(nw * 100) / 100,
      height: Math.round(nh * 100) / 100
    };
  });
}

/**
 * Menjalankan refineBlocksWithImageData dengan deteksi otomatis koordinat VLM:
 * secara adaptif menguji (1) normal 0..1000, (2) pixel-space 0..ocrW x 0..ocrH (mis. GPT-5/Qwen2.5-VL),
 * (3) X/Y tertukar 0..1000, dan (4) X/Y tertukar pixel-space berdasarkan bukti piksel nyata pada gambar!
 */
export function refineBlocksWithAutoCoordFix(blocks, imageData, options = {}) {
  const base = refineBlocksWithImageData(blocks, imageData);
  if (!Array.isArray(blocks) || blocks.length < 2 || !imageData?.width || !imageData?.height) {
    return base;
  }

  const ocrW = Number(options.ocrWidth) || imageData.width;
  const ocrH = Number(options.ocrHeight) || imageData.height;
  const baseClosed = base.filter(b => b.isClosedBubble).length;
  const baseScore = scoreRefinedBatch(base);

  const candidates = [];

  // Kandidat A: pixel-space (sama urutan sumbu) — memperbaiki model yg mengembalikan piksel asli 0..W, 0..H!
  const pixAsIs = buildPixelRescaledBlocks(blocks, ocrW, ocrH, false);
  if (pixAsIs) candidates.push({ tag: 'pixel_as_is', blocks: pixAsIs });

  // Kandidat B & C: X/Y swapped (hanya bila >= 3 blok agar cukup bukti statistik)
  if (blocks.length >= 3) {
    const swappedNorm = blocks.map(b => {
      const nx = clamp(b.y, 0, 98.5);
      const ny = clamp(b.x, 0, 98.5);
      return {
        ...b,
        x: nx,
        y: ny,
        width: clamp(b.height, 1.5, 100 - nx),
        height: clamp(b.width, 1.5, 100 - ny)
      };
    });
    candidates.push({ tag: 'norm_swapped', blocks: swappedNorm });

    const pixSwapped = buildPixelRescaledBlocks(blocks, ocrW, ocrH, true);
    if (pixSwapped) candidates.push({ tag: 'pixel_swapped', blocks: pixSwapped });
  }

  let bestList = base;
  let bestScore = baseScore;
  let bestClosed = baseClosed;

  for (const cand of candidates) {
    const refined = refineBlocksWithImageData(cand.blocks, imageData);
    const cClosed = refined.filter(b => b.isClosedBubble).length;
    const cScore = scoreRefinedBatch(refined);
    const clearlyBetter =
      (cClosed >= bestClosed && cScore > bestScore + 2.2) ||
      (cScore > bestScore + 4.5);
    if (clearlyBetter) {
      bestList = refined;
      bestScore = cScore;
      bestClosed = cClosed;
    }
  }

  return bestList;
}

export async function refineBlocksFromDataUrl(blocks, imageDataUrl, options = {}) {
  if (!Array.isArray(blocks) || blocks.length === 0) return blocks || [];
  if (!imageDataUrl || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    return blocks;
  }

  try {
    const resp = await fetch(imageDataUrl);
    const blob = await resp.blob();
    const bitmap = await createImageBitmap(blob);

    const ocrWidth = Number(options.ocrWidth) || bitmap.width;
    const ocrHeight = Number(options.ocrHeight) || bitmap.height;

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
    return refineBlocksWithAutoCoordFix(blocks, imageData, { ocrWidth, ocrHeight });
  } catch (err) {
    console.warn('[BubbleRefiner] Canvas refinement skipped:', err?.message || err);
    return blocks;
  }
}
