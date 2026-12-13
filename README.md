# Screen Translator Pro - Manga/Comic Translator v2.3.7

Ekstensi Chrome (Manifest V3) penerjemah manga, komik, dan teks layar bertenaga AI dengan **Zero-Hardcode Dynamic Vision Auto-Discovery (`< 30` detik)**, **Multi-Provider Auto & Round-Robin**, serta **Precision Bubble Overlay Engine** (Auto-Crop Letterbox + Component-Isolated BFS Refiner + Auto Pixel/XY Coord Repair + Whole-Word Multi-Script Typography).

## Fitur Utama & Pembaruan (v2.3.7)

### 0. Precision Bubble Placement, Auto Pixel-Coord Repair & Multi-Language Typography (v2.3.7)
- **Auto Pixel-Space & XY Coordinate Fix:** secara otomatis mendeteksi & menormalkan model VLM yang mengembalikan koordinat piksel asli (`0..W x 0..H`) atau sumbu `xy`/`yx` tertukar berdasarkan bukti piksel gambar nyata — sehingga bubble tidak pernah mengumpul di satu sisi layar.
- **Component-Isolated BFS Anti-Leak & Accurate Shape Classification:** setiap benih BFS diuji dalam komponen terpisah agar kotak VLM yang sedikit melewati border hitam tidak pernah bocor keluar ke gambar; kotak narasi persegi & bubble tepi panel tidak lagi salah menjadi oval; serta dua baris teks bertumpuk vertikal tidak saling terpotong barrier.
- **Whole-Word First & Multi-Language Readability (Jepang, Mandarin, Thai, Indonesia, Inggris, Korea, Arab RTL, Rusia, Jerman):** kata pendek (`HUH?`, `I CAN'T.`, `Mengapa...`, `Makanan`) selalu utuh tanpa pernah terpotong tengah huruf; kata panjang (`>= 8` huruf seperti `kekalahanmu`) dipecah silabis rapi dengan tanda hubung `-`; aksara tanpa spasi (`ja`, `zh`, `th`) membungkus penuh pada ukuran tajam.
- **Aspect-Aware OCR Scaling (~1.45 MP, max 1800px, JPEG Q=85):** halaman manga/webtoon panjang tetap tajam tanpa buram agar ejaan nama & teks kecil 100% akurat.
- **Zero-Peek Bubble Refiner:** kotak non-closed memakai union `raw ∪ inkBox + padding`, kotak narasi tinggi lebih toleran pergeseran, dan oval tidak lagi memotong ujung bawah teks.
- **Tampil Sekaligus Setelah Selesai Penuh:** Streaming SSE tetap aktif di balik layar untuk kecepatan koneksi & deteksi liveness *Smart Hedge*, namun semua bubble baru dirender serentak 1× setelah selesai penuh (bebas kedip, 0 pergeseran layout, hemat CPU).
- **Routing `Auto (Tercepat & Fallback)` & `Auto Round-Robin` Stabil 100%:** cincin rotasi Round-Robin deterministik kebal jitter latensi EMA + cache scope per mode/model.
- **Prompt Ringkas Ber-Anchor OCR (`{"box_2d":[...],"original":"src","translation":"..."}`):** menjaga akurasi pembacaan kanji/hangul/hanzi 10/10 sekaligus memangkas overhead instruksi.
- **Gemini Native JSON (`responseMimeType: "application/json"`) + Smart Hedged Fallback (Mode Auto):** kandidat #1 tercepat selalu jalan duluan di `t = 0d`, dan hanya bila macet `> 4.5d` tanpa output baru menembak 1 cadangan provider cepat lain (tidak pernah ke ModelScope agar hemat Magicubes).

### 1. Zero-Hardcode Smart Multimodal Auto-Discovery & Full-Scan Manual
- **0 API key bawaan & 0 model hardcode** di seluruh file ekstensi (`providers/*.js`).
- Setiap provider otomatis menarik daftar model aktif langsung dari endpoint live `/models` menggunakan API key milik pengguna.
- **Deteksi Pintar Berbasis Dokumentasi Resmi (Bukan Hanya Label `"vision"`/`"vl"`)**:
  1. **Filter Metadata & Keluarga Multimodal Resmi**: menyaring seluruh model pembaca gambar termasuk yang tidak memakai label `"vision"`/`"vl"` (`Qwen-VL-OCR`/`Qwen3.5-OCR`, `Qwen3.5+`/`Qwen4`, `Nemotron-3.5-Bolt-E4B`, `Nemotron-3-Nano-Omni`, `Nemotron-Parse`, `MiniMax-M3.1-Flash`, `MiniCPM-o`, `GLM-5.3-Flash`/`GLM-5.4`, `Gemma 3/4`, `Gemini 3/4`, `Llama 4`, `DeepSeek V4.1+`, `Particle-1`) serta kandidat eksplorasi pada provider tanpa metadata modality.
  2. **Mode Full-Scan saat klik `Deteksi Model`**: memindai seluruh kandidat tanpa berhenti dini, langsung menyimpan API key otomatis, dan menampilkan **Daftar Lengkap Model Bisa Baca Gambar** lengkap dengan kecepatan respon (`⚡ Xs`), skor presisi kotak (`IoU%`), serta klik langsung untuk memilih model (baik per-provider maupun lintas provider di mode `Auto`).
  3. **Panel `Kelola Provider Aktif` Collapsible (Buka-Tutup)**: ringkas di mode provider tunggal maupun mode `Auto (Semua Provider Aktif)` sehingga popup tidak memanjang ke bawah.
  4. **Live 2-Bubble Calibration Probe (`ALPHA 12` & `MANGA 42`)**: menguji nyata pembacaan teks + presisi koordinat (`IoU >= 0.65`) serta urutan koordinat (`yx`/`xy`) dengan batas respon cepat (`< 14d` saat kalibrasi) dan flag no-thinking resmi per provider.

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
