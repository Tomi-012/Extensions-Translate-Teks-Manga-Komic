<p align="center">
  <img src="docs/images/hero-showcase.png" width="100%" alt="Screen Translator Pro Chrome Extension v2.3.7 Showcase" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Versi-v2.3.7-EA580C?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Versi v2.3.7" />
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-2563EB?style=for-the-badge" alt="Chrome Manifest V3" />
  <img src="https://img.shields.io/badge/Provider-12%2B%20Cloud%20Vision%20AI-D97706?style=for-the-badge" alt="12+ Cloud Vision AI" />
  <img src="https://img.shields.io/badge/BYOK-0%20API%20Key%20Tertanam-1F2937?style=for-the-badge" alt="BYOK 0 API Key Tertanam" />
  <img src="https://img.shields.io/badge/License-MIT-16A34A?style=for-the-badge" alt="MIT License" />
</p>

<p align="center">
  Ekstensi Chrome (Manifest V3) penerjemah <strong>Manga, Manhwa, Manhua, Komik &amp; Teks Halaman</strong> secara <em>real-time</em> dengan <strong>Zero-Hardcode Vision Auto-Discovery</strong>, <strong>Multi-Provider Auto &amp; Round-Robin</strong>, serta <strong>Precision Bubble Overlay Engine</strong>.
</p>

<p align="center">
  <sub>Tersedia juga versi Android Native: <a href="https://github.com/Tomi-012/Screen-Translator-Pro-Releases"><strong>Screen Translator Pro Mobile (Releases)</strong></a></sub>
</p>

---

## Tampilan Ekstensi Saat Dipakai

Klik tombol melayang oranye di pojok layar reader manga Anda. Ekstensi otomatis membuang margin hitam (*auto-crop letterbox*), menerjemahkan seluruh balon dialog secara serentak, lalu menempelkan overlay presisi yang ikut bergerak stabil saat halaman di-scroll.

<p align="center">
  <img src="docs/images/ui-in-use-browser.png" width="100%" alt="Tampilan Screen Translator Pro saat menerjemahkan manga di Chrome" />
</p>

- **Tombol Melayang (`#st-fab`)**: ketuk 1x untuk menerjemahkan layar aktif, seret bebas ke posisi mana pun, atau ketuk tombol merah saat proses berjalan untuk membatalkan instan.
- **Bubble Presisi & Geser Manual**: bentuk oval & kotak narasi dipertahankan utuh mengikuti border asli komik; setiap bubble dapat diklik & ditarik bila ingin disesuaikan manual.
- **Tombol Tutup (`×`) & Toast Status**: hapus seluruh overlay seketika dengan 1 klik di pojok kanan atas.

---

## Sebelum vs Sesudah (`v2.3.7`)

<p align="center">
  <img src="docs/images/ui-before-after.png" width="100%" alt="Perbandingan Sebelum dan Sesudah Terjemahan Screen Translator Pro v2.3.7" />
</p>

---

## Tampilan Popup Pengaturan (`v2.3.7`)

Desain hangat bernuansa putih-krem (*warm ivory & amber-orange*) yang ringkas, dilengkapi panel **Kelola Provider (ON / OFF)** buka-tutup dan daftar **Model Vision Terverifikasi** lengkap dengan kecepatan respon (`⚡ s`) serta skor presisi kotak (`IoU%`).

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/images/ui-popup-auto.png" width="300" alt="Popup Pengaturan Mode Auto Semua Provider" /><br/>
      <strong>Mode Auto (Semua Provider Aktif)</strong><br/>
      <sub>Deteksi seluruh model Vision cepat (&lt;25d) lintas provider beserta latensi &amp; skor akurasi grounding</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/images/ui-popup-provider.png" width="300" alt="Popup Pengaturan BYOK dan Kelola Provider ON OFF" /><br/>
      <strong>Konfigurasi BYOK &amp; Kelola Provider (ON / OFF)</strong><br/>
      <sub>Isi API key sendiri tersimpan lokal di browser, hidup/matikan provider instan &amp; pilih Round-Robin</sub>
    </td>
  </tr>
</table>

---

## Fitur Utama &amp; Pembaruan (`v2.3.7`)

| Modul | Keunggulan |
| :--- | :--- |
| **Auto Pixel &amp; XY Coord Repair** | Otomatis mendeteksi dan memperbaiki model VLM yang mengembalikan koordinat piksel asli (`0..W x 0..H`) atau sumbu `xy`/`yx` tertukar berdasarkan bukti piksel gambar nyata. |
| **Component-Isolated BFS Anti-Leak** | Setiap benih *flood-fill* diuji terpisah sehingga kotak VLM yang sedikit menyentuh border hitam tidak bocor ke gambar; bentuk kotak narasi persegi &amp; oval melengkung terjaga 100% akurat. |
| **Whole-Word Multi-Language Typography** | Mendukung Jepang, Mandarin, Korea, Thai, Indonesia, Inggris, Jerman, Rusia, dan Arab RTL. Kata pendek selalu utuh tanpa terpotong tengah huruf, dengan verifikasi DOM *anti-clip* &amp; *0-overlap*. |
| **Zero-Hardcode Smart Auto-Discovery** | `0` API key bawaan &amp; `0` model hardcode. Memindai live `/models` (termasuk model multimodal tanpa label `"vision"`/`"vl"`), lalu menguji kalibrasi 2-bubble (`ALPHA 12` &amp; `MANGA 42`). |
| **Tampil Serentak &amp; Smart Hedged Fallback** | Streaming SSE berjalan di balik layar untuk deteksi respons cepat, lalu semua bubble dirender sekaligus setelah selesai penuh (0 kedip, 0 pergeseran layout). |
| **Clean Capture &amp; Document-Anchored** | Menyembunyikan FAB, toast, dan overlay selama 2 frame saat mengambil tangkapan layar, lalu menambatkan overlay tepat pada koordinat dokumen (`scrollX`/`scrollY` + DPR). |

---

## 12 Provider Vision Dinamis (BYOK)

> **Privasi BYOK (Bring Your Own Key):** Tidak ada API key tertanam di seluruh kode ekstensi. Setiap API key disimpan secara lokal di `chrome.storage.local` browser Anda dan dapat dihapus kapan saja.

| Provider | Keterangan |
| :--- | :--- |
| **Auto (Semua Provider Aktif)** | Menggabungkan seluruh provider aktif dalam mode **Tercepat &amp; Fallback** atau **Round-Robin** lintas provider |
| **Google Gemini** | Google AI Studio (`AIza`) dengan mode native `application/json` |
| **9Router** | Multi-model router (`9router.masrori.my.id`) dengan *Prefix Circuit Breaker* otomatis |
| **OpenRouter** | Auto-deteksi akun Free Tier vs Paid Tier (`/api/v1/auth/key`) |
| **NVIDIA NIM** | Inferensi model Vision skala besar berkecepatan tinggi |
| **Alibaba Cloud (Qwen)** | DashScope International (`Qwen-VL`, `Qwen3.5+`) |
| **Groq** | Inferensi LPU ultra-cepat |
| **ModelScope (Gratis Vision)** | Auto-deteksi server Global (`modelscope.ai`) &amp; China (`modelscope.cn`) dengan token `ms-` |
| **GLM Global / Coding Plan / China** | Auto-deteksi endpoint Coding Plan (`/api/coding/paas/v4`), Pay-As-You-Go, &amp; BigModel China |
| **SambaNova** | Inferensi multimodal cepat |
| **HuggingFace Router** | Endpoint katalog `router.huggingface.co/v1/models` |

---

## Cara Instalasi &amp; Pemakaian

1. **Unduh Repository**: Clone atau klik **Code → Download ZIP**, lalu ekstrak ke folder lokal.
   ```bash
   git clone https://github.com/Tomi-012/Extensions-Translate-Teks-Manga-Komic.git
   ```
2. **Muat di Chrome / Edge / Brave**:
   - Buka `chrome://extensions/`
   - Aktifkan **Developer mode** di pojok kanan atas
   - Klik **Load unpacked** lalu pilih folder proyek ini
3. **Atur API Key &amp; Deteksi Model**:
   - Klik ikon **Screen Translator Pro** di toolbar browser
   - Pilih provider pilihan Anda (misalnya **Google Gemini**, **9Router**, **OpenRouter**, **NVIDIA NIM**, atau **ModelScope**), tempel API key, lalu klik **Deteksi Model** → **Save Settings**
   - *(Opsional)* Isi API key di 2+ provider lalu pilih **Auto (Semua Provider Aktif)** untuk fallback &amp; rotasi otomatis
4. **Mulai Terjemahkan**:
   - Buka situs manga/manhwa/webtoon favorit Anda, lalu klik tombol bulat oranye di pojok kanan bawah

---

<details>
<summary><strong>Arsitektur Proyek &amp; Daftar Modul</strong></summary>

<br/>

| File | Peran |
| :--- | :--- |
| `providers/vision-model-manager.js` | Engine auto-discovery 0-hardcode, filter multimodal, Live 2-Bubble Calibration Probe, pengurutan latensi, cache, &amp; health store |
| `providers/common.js` | Eksekutor unified OpenAI-compatible &amp; Google Gemini native + streaming SSE |
| `providers/provider-manager.js` | Registry 12 provider + engine `auto_all` (Tercepat &amp; Fallback / Round-Robin + Smart Hedge) |
| `providers/*.js` | Modul 12 provider ringan tanpa model hardcode (`gemini.js`, `9router.js`, `openrouter.js`, `nvidia.js`, `alibaba.js`, `modelscope.js`, `glm-*.js`, dll.) |
| `utils/manga-cropper.js` | Deteksi otomatis &amp; crop margin letterbox gelap + pemetaan koordinat kembali ke full viewport |
| `utils/manga-parser.js` | Prompt grounding `box_2d` (`0–1000`), parser geometri tangguh, &amp; recovery JSON terpotong |
| `utils/bubble-refiner.js` | Analisis piksel `OffscreenCanvas`: Component-Isolated BFS anti-leak, neighbor barrier, neck/tail trimming, sampling warna &amp; estimasi font |
| `background.js` | Service worker MV3: capture terkalibrasi DPR/scroll, letterbox crop, orkestrasi Vision OCR, refinement, dan terjemahan teks |
| `content.js` &amp; `content.css` | Clean capture (hide UI), document-anchored overlay, tipografi whole-word binary search, anti-clip DOM, &amp; anti-overlap piksel final |
| `popup.html` / `popup.js` / `popup.css` | UI pengaturan bertema warm ivory &amp; amber-orange: Auto Semua Provider, Kelola Provider ON/OFF, dan daftar Model Vision terverifikasi |
| `icons/icon{16,32,48,128}.png` | Ikon ekstensi &amp; floating bubble vektor serasi dengan versi mobile |

</details>

---

<p align="center">
  <img src="icons/icon128.png" width="44" alt="Screen Translator Pro" /><br/>
  <strong>Screen Translator Pro — Chrome Extension</strong> · © 2026 Create By MasTomi<br/>
  <sub>Manifest V3 · Vanilla ES Modules · License MIT</sub>
</p>
