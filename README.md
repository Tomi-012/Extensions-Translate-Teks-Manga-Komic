# Screen Translator Pro - Manga/Comic Translator v2.3.1

Ekstensi Chrome (Manifest V3) penerjemah manga, komik, dan teks layar bertenaga AI dengan **Zero-Hardcode Dynamic Vision Auto-Discovery (`< 30` detik)**, **Multi-Provider Auto & Round-Robin**, serta **Precision Bubble Overlay Engine** (Auto-Crop Letterbox + Anti-Leak Pixel Refiner + Whole-Word Typography).

## Fitur Utama & Pembaruan (v2.3.1)

### 1. Zero-Hardcode Vision Auto-Discovery (`< 30` Detik) & Urut Tercepat
- **0 model hardcode** di seluruh file provider (`providers/*.js`).
- Setiap provider otomatis menarik daftar model aktif langsung dari endpoint live `/models` menggunakan API key milik pengguna.
- **Verifikasi 2-Lapis khusus Vision (baca gambar)**:
  1. **Filter Metadata & Modalitas Ketat**: menyaring hanya model multimodal/Vision (membuang text-only, embedding, audio/TTS/Whisper, image-gen/edit seperti `Qwen-Image-Edit`/Flux/Imagen, guard/moderation, dan model terlalu kecil).
  2. **Live Vision Image Probe (`MANGA 42` PNG 412 byte)**: setiap kandidat diuji nyata membaca teks di dalam gambar PNG dengan batas waktu keras **`< 30` detik (`PROBE_HARD_MAX_MS = 30000`)**. Model yang menolak `image_url`, gagal membaca teks gambar, kena rate-limit, atau merespon `>= 30` detik langsung disingkirkan.
- **Otomatis diurutkan berdasarkan kecepatan respon (`latencyMs`)**: model tercepat menempati urutan `#1` (`⚡ Xs • Vision`), lengkap dengan cache 12 jam per fingerprint API key (`chrome.storage.local`) dan health store self-healing (update EMA latency otomatis & cooldown otomatis untuk model error/rate-limit).

### 2. Multi-Provider `Auto (Semua Provider Aktif)` & `Auto Round-Robin`
- Pilih **`Auto (Semua Provider Aktif)`** untuk menggabungkan seluruh provider yang sudah diisi API key secara otomatis lintas provider.
- Mendukung 2 mode otomatis (baik pada 1 provider maupun lintas semua provider):
  - **`Auto (Tercepat & Fallback)`**: memprioritaskan model Vision tercepat dengan fallback otomatis bila terjadi error/rate-limit.
  - **`Auto Round-Robin (Putar Model Cepat)`**: memutar giliran provider & model Vision secara merata di setiap permintaan.
- Dilengkapi dropdown **Model Vision Terdeteksi** + tombol **Deteksi Model** / **Deteksi Semua** di popup pengaturan serta ikon baru bertema warm amber-orange yang serasi dengan tampilan popup.

### 3. 12 Provider Vision Dinamis (Termasuk ModelScope Gratis & GLM Coding Plan)
Total **12 provider Vision dinamis** + mode **`Auto (Semua Provider Aktif)`**:
- **ModelScope (Gratis Vision)** — auto-deteksi server **Global (`api-inference.modelscope.ai`)** & **China (`api-inference.modelscope.cn`)** dengan kuota harian gratis (token `ms-`)
- **GLM Global (Z.AI)** — auto-deteksi endpoint **Coding Plan (`/api/coding/paas/v4`)** & **Pay-As-You-Go (`/api/paas/v4`)** beserta penggabungan katalog `/models`
- **GLM Coding Plan (Z.AI)** — jalur langsung khusus paket langganan GLM Coding Plan
- **GLM China (BigModel)** — `open.bigmodel.cn`
- **9Router** — `9router.masrori.my.id` dengan **Prefix Circuit Breaker** otomatis
- **Google Gemini** — Google AI Studio (`AIza`)
- **OpenRouter** — deteksi otomatis akun Free Tier vs Paid Tier (`/api/v1/auth/key`)
- **Groq** — inferensi LPU berkecepatan tinggi
- **Alibaba Cloud (Qwen / DashScope International)**
- **NVIDIA NIM**
- **SambaNova**
- **HuggingFace Router** (`router.huggingface.co/v1/models`)

### 4. Precision Manga Bubble Placement, Anti-Leak & Tipografi Akurat
- **Auto-Crop Margin Letterbox (`utils/manga-cropper.js`)**: membuang otomatis bar gelap kiri/kanan pada reader manga desktop sebelum dikirim ke Vision LLM (resolusi efektif ~1.6–2.8× lebih tajam & bebas pergeseran koordinat ke area hitam), lalu memetakan koordinat kembali ke full viewport.
- **Clean Capture Tanpa Bocor UI**: menyembunyikan tombol melayang (`#st-fab`), toast status (`#st-toast`), tombol tutup, dan overlay selama 2 frame sebelum mengambil screenshot, sehingga toast biru tidak pernah ikut terfoto atau tersampling ke warna bubble.
- **VLM Grounding `box_2d: [ymin, xmin, ymax, xmax]` (skala `0–1000`)** (`utils/manga-parser.js`) + recovery JSON terpotong & backward compatibility.
- **Pixel-Level Bubble & Ink Refiner (`utils/bubble-refiner.js`)**:
  - **Strict Anti-Leak Flood-Fill & Neck/Tail Trimming**: mencegah kotak putih meledak keluar melalui ekor/celah bubble menutupi wajah karakter atau artwork.
  - **Pagar Pemisah Antar-Bubble (`computeNeighborBarrier`)**: mencegah double-bubble / bubble berdempetan saling menelan.
  - **Deteksi Bentuk Akurat**: mempertahankan bentuk elips (`border-radius: 50%`) untuk bubble oval (garis border hitam lengkung 100% utuh) dan sudut penuh untuk kotak narasi (`box`).
  - **Auto-Sampling Warna & Ukuran Font Asli**: menyesuaikan warna latar & tinta (putih, krem, monolog hitam gelap, hingga SFX transparan dengan halo stroke) serta mengestimasi tinggi huruf asli (`originalFontRatio`).
- **Tipografi Whole-Word 2-Tahap + Post-DOM Anti-Clip + Final Pixel Anti-Overlap (`content.js` & `content.css`)**:
  - Kata tidak lagi terbelah di tengah huruf (`overflow-wrap: normal` sebagai standar; `break-word` hanya darurat ekstrem).
  - Verifikasi langsung `scrollHeight`/`scrollWidth` di DOM nyata agar 0px teks terpotong di tepi bawah/samping.
  - Anti-overlap final dijalankan di ruang piksel CSS setelah `inkBox` digabung dengan celah `3px` sehingga 0 bubble saling menimpa.
  - **Document-Anchored Overlays**: menempel pada koordinat dokumen dengan kalibrasi `bitmapWidth / DPR` & `scrollX`/`scrollY` (0px drift saat scroll).

## Cara Instalasi & Pemakaian

1. **Install**: Buka `chrome://extensions/` → aktifkan **Developer mode** → klik **Load unpacked** → pilih folder proyek ini.
2. **Atur Provider & API Key**: Klik ikon ekstensi → pilih provider (misalnya **ModelScope**, **GLM Coding Plan**, **9Router**, **Gemini**, **OpenRouter**, atau **Groq**) → tempel API key → klik **Deteksi Model** → **Save Settings**.
3. **Mode Multi-Provider (Opsional)**: Simpan API key di 2+ provider, pilih **`Auto (Semua Provider Aktif)`**, pilih `Auto (Tercepat & Fallback)` atau `Auto Round-Robin`, lalu klik **Deteksi Semua** → **Save Settings**.
4. **Terjemahkan Manga/Komik**: Buka halaman manga/komik → klik tombol melayang oranye → terjemahan otomatis muncul presisi di dalam tiap bubble. Klik & tarik bubble jika ingin menggeser manual, atau klik tombol `×` merah untuk menutup overlay.

## Arsitektur Proyek

| File | Peran |
|---|---|
| `providers/vision-model-manager.js` | Engine auto-discovery 0-hardcode, filter Vision, Live Image Probe (`< 30d`), auto-region/tier, speed sorting, cache, & health store self-healing |
| `providers/common.js` | Eksekutor unified OpenAI-compatible & Google Gemini native |
| `providers/provider-manager.js` | Registry 12 provider + engine `auto_all` (Auto Tercepat & Auto Round-Robin lintas provider) |
| `providers/*.js` | Modul 12 provider ringan tanpa model hardcode (`modelscope.js`, `glm-coding.js`, `glm-global.js`, `gemini.js`, `alibaba.js`, `nvidia.js`, `9router.js`, dll.) |
| `utils/manga-cropper.js` | Deteksi otomatis & crop bar letterbox gelap + remapping koordinat akurat kembali ke full viewport |
| `utils/manga-parser.js` | Prompt grounding `box_2d` (`0–1000`) & parser geometri tangguh + truncated JSON recovery |
| `utils/bubble-refiner.js` | Analisis piksel `OffscreenCanvas`: anti-leak flood-fill, neighbor barrier, neck/tail trimming, ink box, sampling warna & estimasi font asli |
| `background.js` | Service worker MV3: capture terkalibrasi scroll/DPR, letterbox crop, orkestrasi Vision OCR, refinement, dan batch text |
| `content.js` & `content.css` | Clean capture (hide UI), document-anchored overlay, whole-word binary-search typography, post-DOM anti-clip, final pixel anti-overlap |
| `popup.html` / `popup.js` / `popup.css` | UI pengaturan bertema warm amber-orange: Auto Semua Provider, dropdown model Vision tercepat, tombol Deteksi Model |
| `icons/icon{16,32,48,128}.png` | Ikon ekstensi & popup vektor transparan (speech bubble `A` + `文`) serasi dengan palet popup |

## License

MIT
