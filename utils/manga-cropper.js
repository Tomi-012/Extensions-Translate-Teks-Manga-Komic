// utils/manga-cropper.js
// Deteksi otomatis area konten manga/komik untuk membuang margin letterbox solid
// (misal bar hitam/abu gelap 25-35% di kiri & kanan pada reader manga desktop).
// Memastikan VLM melihat 100% halaman komik pada resolusi penuh & tanpa bias offset margin!

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Menganalisis RGBA ImageData untuk mendeteksi kolom/baris letterbox solid (seragam) di tepi kiri, kanan, atas, bawah.
 * Hanya melakukan crop jika area konten nyata jelas lebih sempit/pendek (menghemat >= 12% dimensi)
 * dan tetap menyisakan minimal 22% luas gambar.
 *
 * Mengembalikan normalized crop rect (fraksi 0..1 terhadap gambar asli):
 * { x, y, width, height, cropped }
 */
export function detectLetterboxCrop(imageData) {
  if (!imageData || !imageData.data || !imageData.width || !imageData.height) {
    return { x: 0, y: 0, width: 1, height: 1, cropped: false };
  }

  const { data, width: w, height: h } = imageData;
  if (w < 100 || h < 100) {
    return { x: 0, y: 0, width: 1, height: 1, cropped: false };
  }

  const sampleStepY = Math.max(1, Math.floor(h / 120));
  const sampleStepX = Math.max(1, Math.floor(w / 120));
  const tolSq = 28 * 28;

  // Cek apakah sebuah kolom vertikal hampir seluruhnya seragam (warna sama dengan piksel referensinya)
  const isUniformColumn = (x, refR, refG, refB) => {
    let total = 0;
    let same = 0;
    for (let y = 0; y < h; y += sampleStepY) {
      const idx = (y * w + x) * 4;
      total++;
      if (colorDistSq(data[idx], data[idx + 1], data[idx + 2], refR, refG, refB) <= tolSq) {
        same++;
      }
    }
    return total > 0 && same / total >= 0.96;
  };

  // Cek apakah sebuah baris horizontal hampir seluruhnya seragam
  const isUniformRow = (y, x1, x2, refR, refG, refB) => {
    let total = 0;
    let same = 0;
    const rowOff = y * w * 4;
    for (let x = x1; x <= x2; x += sampleStepX) {
      const idx = rowOff + x * 4;
      total++;
      if (colorDistSq(data[idx], data[idx + 1], data[idx + 2], refR, refG, refB) <= tolSq) {
        same++;
      }
    }
    return total > 0 && same / total >= 0.96;
  };

  // Sampling warna tepi kiri & kanan (ambil median / titik tengah vertikal agar kebal header/footer bar tipis)
  const midY = Math.floor(h * 0.5);
  const leftIdx = (midY * w + 2) * 4;
  const leftRef = [data[leftIdx], data[leftIdx + 1], data[leftIdx + 2]];

  const rightIdx = (midY * w + (w - 3)) * 4;
  const rightRef = [data[rightIdx], data[rightIdx + 1], data[rightIdx + 2]];

  let cropX1 = 0;
  let cropX2 = w - 1;

  // Pindai bar letterbox kiri (maksimal 42% lebar gambar)
  const maxSideScan = Math.floor(w * 0.42);
  if (isUniformColumn(2, leftRef[0], leftRef[1], leftRef[2])) {
    for (let x = 0; x < maxSideScan; x++) {
      if (isUniformColumn(x, leftRef[0], leftRef[1], leftRef[2])) {
        cropX1 = x;
      } else {
        break;
      }
    }
  }

  // Pindai bar letterbox kanan (maksimal 42% lebar gambar)
  if (isUniformColumn(w - 3, rightRef[0], rightRef[1], rightRef[2])) {
    for (let x = w - 1; x > w - 1 - maxSideScan; x--) {
      if (isUniformColumn(x, rightRef[0], rightRef[1], rightRef[2])) {
        cropX2 = x;
      } else {
        break;
      }
    }
  }

  // Hanya potong kiri/kanan jika memang ada margin seragam yang nyata (>= 6% lebar per sisi)
  // Hati-hati: jangan potong halaman manga putih murni bila warna tepinya putih (#ffffff) DAN tidak ada
  // perbedaan warna antara margin dan halaman — untuk margin gelap/berwarna (< 235) pasti letterbox reader!
  const leftLum = 0.299 * leftRef[0] + 0.587 * leftRef[1] + 0.114 * leftRef[2];
  const rightLum = 0.299 * rightRef[0] + 0.587 * rightRef[1] + 0.114 * rightRef[2];

  const minSideMargin = Math.round(w * 0.05);
  if (cropX1 < minSideMargin || (leftLum > 240 && cropX1 < w * 0.14)) {
    cropX1 = 0;
  }
  if ((w - 1 - cropX2) < minSideMargin || (rightLum > 240 && (w - 1 - cropX2) < w * 0.14)) {
    cropX2 = w - 1;
  }

  // Tambah safety margin 4px keluar ke arah letterbox agar tepi panel tidak terpotong rapat
  if (cropX1 > 4) cropX1 -= 4;
  if (cropX2 < w - 5) cropX2 += 4;

  // Juga pindai bar gelap solid sangat jelas di atas/bawah (misal reader fullscreen gelap)
  let cropY1 = 0;
  let cropY2 = h - 1;
  const maxVertScan = Math.floor(h * 0.25);
  const midX = Math.floor((cropX1 + cropX2) / 2);

  const topIdx = (2 * w + midX) * 4;
  const topRef = [data[topIdx], data[topIdx + 1], data[topIdx + 2]];
  const topLum = 0.299 * topRef[0] + 0.587 * topRef[1] + 0.114 * topRef[2];
  if (topLum < 90 && isUniformRow(2, cropX1, cropX2, topRef[0], topRef[1], topRef[2])) {
    for (let y = 0; y < maxVertScan; y++) {
      if (isUniformRow(y, cropX1, cropX2, topRef[0], topRef[1], topRef[2])) cropY1 = y;
      else break;
    }
  }

  const botIdx = ((h - 3) * w + midX) * 4;
  const botRef = [data[botIdx], data[botIdx + 1], data[botIdx + 2]];
  const botLum = 0.299 * botRef[0] + 0.587 * botRef[1] + 0.114 * botRef[2];
  if (botLum < 90 && isUniformRow(h - 3, cropX1, cropX2, botRef[0], botRef[1], botRef[2])) {
    for (let y = h - 1; y > h - 1 - maxVertScan; y--) {
      if (isUniformRow(y, cropX1, cropX2, botRef[0], botRef[1], botRef[2])) cropY2 = y;
      else break;
    }
  }

  if (cropY1 < Math.round(h * 0.03)) cropY1 = 0;
  if ((h - 1 - cropY2) < Math.round(h * 0.03)) cropY2 = h - 1;
  if (cropY1 > 3) cropY1 -= 3;
  if (cropY2 < h - 4) cropY2 += 3;

  const cw = cropX2 - cropX1 + 1;
  const ch = cropY2 - cropY1 + 1;

  // Validasi area hasil crop (minimal 22% luas gambar & benar-benar memangkas >= 10% lebar atau tinggi)
  const areaRatio = (cw * ch) / (w * h);
  const savedEnough = (w - cw) / w >= 0.1 || (h - ch) / h >= 0.08;

  if (!savedEnough || areaRatio < 0.22 || cw < 120 || ch < 120) {
    return { x: 0, y: 0, width: 1, height: 1, cropped: false };
  }

  return {
    x: clamp(cropX1 / w, 0, 1),
    y: clamp(cropY1 / h, 0, 1),
    width: clamp(cw / w, 0.1, 1),
    height: clamp(ch / h, 0.1, 1),
    cropped: true
  };
}

/**
 * Memetakan koordinat blok hasil OCR/refinement (persen 0..100 relatif terhadap gambar yang di-crop)
 * kembali ke persentase 0..100 relatif terhadap full viewport screenshot.
 */
export function remapBlocksFromCrop(blocks, cropNorm) {
  if (!Array.isArray(blocks) || !cropNorm || !cropNorm.cropped) return blocks || [];

  const mapRect = (rect) => {
    if (!rect) return rect;
    return {
      x: Math.round((cropNorm.x * 100 + (rect.x / 100) * (cropNorm.width * 100)) * 100) / 100,
      y: Math.round((cropNorm.y * 100 + (rect.y / 100) * (cropNorm.height * 100)) * 100) / 100,
      width: Math.round(((rect.width / 100) * (cropNorm.width * 100)) * 100) / 100,
      height: Math.round(((rect.height / 100) * (cropNorm.height * 100)) * 100) / 100
    };
  };

  return blocks.map(block => {
    const mapped = mapRect(block);
    return {
      ...block,
      ...mapped,
      safeBox: block.safeBox ? mapRect(block.safeBox) : undefined,
      inkBox: block.inkBox ? mapRect(block.inkBox) : undefined,
      outerBubbleBox: block.outerBubbleBox ? mapRect(block.outerBubbleBox) : undefined,
      // originalFontRatio diukur relatif terhadap tinggi crop -> skalakan terhadap tinggi full viewport!
      originalFontRatio: Number.isFinite(block.originalFontRatio)
        ? Math.round(block.originalFontRatio * cropNorm.height * 10000) / 10000
        : block.originalFontRatio
    };
  });
}
