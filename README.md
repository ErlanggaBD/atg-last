# Otomasi Pengujian ATG Horizontal — Panduan Penggunaan (Operator) — ATG-6.1

> **Revisi ATG-6.1 (firmware saja — aplikasi desktop tidak berubah).**
> Perilaku berhenti motor dibalik sesuai hasil uji lapangan: **sensor penanda
> meter (A0) kini jadi acuan berhenti**, bukan jarak rotasi.
>
> | Kondisi sensor A0 | Motor | Popup |
> |---|---|---|
> | Terdeteksi di flag target | **berhenti** | INPUT HASIL — **tanpa** tombol koreksi |
> | Tidak terdeteksi | berhenti paksa (kelebihan 30 mm) | INPUT HASIL — **dengan** tombol koreksi |
>
> Rincian teknis: `checkA0Flag()` di `Basic_Test_UDP/Basic_Test_UDP.ino`.
> Gerbang lama (`|rotasi − target| > STOP_TOLERANCE_MM`) membuat motor tetap
> jalan meski A0 sudah HIGH — itu keluhan yang diperbaiki di sini.

Aplikasi desktop untuk mengontrol motor stepper dan melakukan kalibrasi / pengujian
metrologi ATG Horizontal pada rentang **1.0 – 17.0 meter**. Berjalan di **Linux** dan
**Windows**.

> **Penting:** Aplikasi terhubung ke perangkat (hardware) melalui jaringan
> Ethernet/UDP. **Semua perintah yang menggerakkan hardware hanya bisa dijalankan
> setelah aplikasi terhubung ke perangkat.** Jika belum terhubung, tombol-tombol
> tersebut terkunci dan muncul peringatan — silakan periksa koneksi terlebih dahulu.

---

## 1. Menjalankan Aplikasi

### Persyaratan
- Node.js + npm (untuk mode pengembangan).
- Kabel Ethernet antar komputer dan perangkat ATG.
- Perangkat ATG (Arduino + Ethernet shield W5100) menyala dengan firmware
  **`Basic_Test_UDP.ino`** (lihat Lampiran A untuk cara flash). Aplikasi ini
  **tidak** kompatibel dengan perintah protokol firmware lama (`SlaveUDP.ino`).
- Alamat tetap firmware: **`192.168.1.103`** port **`8888`** (dapat diubah di menu PENGATURAN).

### Mode pengembangan (Linux / Windows)
```bash
npm install
npm run desktop:dev
```

### Paket / installer
- **Windows:** `npm run desktop:build` → installer NSIS di folder `release/`.
- **Linux:** `npm run desktop:build` → paket **AppImage** dan **.deb** di folder `release/`
  (selain itu bisa dijalankan langsung via `npm run desktop:dev`).

---

## 2. Menghubungkan ke Perangkat

1. Nyalakan perangkat ATG dan pastikan kabel Ethernet terpasang di komputer Anda.
2. Di bagian atas aplikasi (header), perhatikan **indikator status**:
   - **Hijau berkedip + `192.168.1.103:8888`** → sudah **TERHUBUNG**.
   - **Merah + `DISCONNECTED`** → **BELUM terhubung**.
3. **Klik tombol status** (yang bertuliskan `DISCONNECTED` atau `host:port`) untuk
   **menghubungkan** atau **memutuskan** koneksi.
4. Bila gagal, buka menu **PENGATURAN** untuk memeriksa IP, Port, dan Timeout.

> Setelah terhubung (status hijau), semua tombol kontrol motor baru siap setelah
> **kalibrasi bertingkat** selesai — operator menekan **HOME (17m)** dulu (motor
> ke arah 17 m sampai limit A1 di ujung setelah 17 m → `HOME_DONE`), lalu
> **ZERO (0m)** (motor mundur sampai limit A1 di ujung sebelum 5 m → `ZERO_DONE`).
> Sebelum itu tombol ZERO (0m) / PENGUJIAN NAIK & TURUN **non-aktif** dan
> penggerakan posisi (`@<mm>`) ditolak firmware (`NOT_HOMED` / `NOT_ZEROED`).

### Posisi Pilar Belum Diketahui Saat Kalibrasi

Saat aplikasi pertama kali dibuka, **posisi pilar di rel tidak diketahui** —
aplikasi tidak punya pembacaan posisi awal. Karena itu:

- Saat operator menekan **HOME (17m)** atau **ZERO (0m)**, **tidak ada animasi
  posisi pilar**. Lintasan rel menampilkan
  *"Mencari sensor HOME… (posisi belum diketahui)"* dan marker pilar
  **disembunyikan**, karena posisi awal yang ditampilkan pasti keliru.
- **Posisi pilar baru muncul setelah sensor A1 benar-benar menyala** — yaitu
  setelah firmware membalas `HOME_DONE` (posisi **17.7 m di ujung rel**) atau
  `ZERO_DONE` (posisi **4.7 m**). Angka posisi pada movements `@<mm>`
  mengikuti `POS_DONE:<mm>` dari sensor penanda meter.
- Tombol HOME/ZERO berubah menjadi *"Mencari sensor…"** dan terkunci selama
  pencarian, lalu kembali normal setelah sensor menyala.

Alur tombol yang harus diikuti operator:

| Urutan | Tombol | Status Tombol | Posisi Pilar |
|---|---|---|---|
| 1 | **HOME (17m)** | aktif | *belum diketahui* → searching → **17.7 m (sensor A1 true)** |
| 2 | **ZERO (0m)** | aktif setelah `HOME_DONE` | searching → **4.7 m (sensor A1 true)** |
| 3 | **PENGUJIAN NAIK / TURUN** | aktif setelah `ZERO_DONE` | mengikuti `POS_DONE:<mm>` tiap titik |

> Esterop / E-STOP saat sedang mencari sensor membatalkan pencarian dan
> mengembalikan tampilan ke posisi terakhir yang diketahui.

### Auto Reconnect (otomatis tersambung ulang)

Jika opsi **Auto Reconnect** dicentang pada menu **PENGATURAN**:

- Saat koneksi terputus (mis. kabel LAN dicabut atau perangkat mati), aplikasi otomatis
  mencoba tersambung ulang **setiap 5 detik** — begitu kabel dicolok kembali / perangkat
  online / konfigurasi sesuai, status langsung kembali **hijau tanpa perlu klik**.
- Catatan: koneksi yang **diputus manual** (klik tombol status saat terhubung) tidak akan
  otomatis menyambung kembali — hubungkan manual sekali lagi bila memang ingin menyambung.


---

## 3. Proteksi Saat Belum Terhubung (Aturan Penting)

Selama aplikasi **belum terhubung ke jaringan hardware**, perintah berikut **dikunci**:

| Tombol / Aksi | Lokasi |
|---|---|
| ZERO (0m) → perintah `-` (kalibrasi) | Toolbar bawah & menu *Motor & UDP* |
| HOME (17m) → perintah `+` (kalibrasi) | Toolbar bawah & menu *Motor & UDP* |
| MAJU → perintah `+` | Toolbar bawah & menu *Motor & UDP* |
| MUNDUR → perintah `-` | Toolbar bawah & menu *Motor & UDP* |
| UKUR → perintah `%` | Toolbar bawah & menu *Motor & UDP* |
| PENGUJIAN NAIK | Toolbar bawah, menu *Pengujian Metrologi* |
| PENGUJIAN TURUN | Toolbar bawah, menu *Pengujian Metrologi* |
| Klik titik pada lintasan rel (5–17 m) | Visualisasi rel (atas) |
| E-STOP | Header & menu *Motor & UDP* |
| Perintah teks / terminal UDP | Drawer Log UDP (macro & kotak kirim) |

Jika operator tetap mengklik salah satu aksi di atas saat belum terhubung, muncul
**popup peringatan "BELUM TERHUBUNG KE HARDWARE"** berisi:

- Nama aksi yang diblokir;
- Instruksi memeriksa koneksi (kabel, daya perangkat, IP/Port);
- Tombol **"Coba Hubungkan"** untuk langsung mencoba koneksi ulang;
- Tombol **"Tutup"** untuk menutup peringatan.

💡 Popup hanya muncul sebagai peringatan — **tidak ada perintah apa pun yang dikirim**
ke perangkat selama belum terhubung, demi keselamatan perangkat.

---

## 4. Tombol Kontrol Motor

> ⚠ **label tombol ≠ angka posisi.** Tulisan `HOME (17m)` / `ZERO (0m)` pada
> tombol adalah nama perintah warisan ATG-3.0/4.0 dan **tidak** menyatakan
> koordinat yang dibaca di layar. Angka posisi memakai **skala label rel**, dan
> pada skala itu limit A1 ujung bawah terbaca **4.7 m**, bukan 0:
>
> | Titik | Koordinat skala-label | Jarak dari limit bawah |
> |---|---|---|
> | Limit A1 bawah (`ZERO_DONE`) | 4700 mm = 4.7 m | 0 mm |
> | Plat 5 m (plat uji pertama) | 5000 mm = 5.0 m | 300 mm |
> | Plat 17 m (plat uji terakhir) | 17000 mm = 17.0 m | 12.300 mm |
> | Limit A1 atas (`HOME_DONE`) | 17700 mm = 17.7 m | 13.000 mm |
>
> Jadi setelah kalibrasi ZERO, angka posisi yang tampil adalah **4.700 m** —
> itu benar, bukan bug. Rincian geometri & cara menyetel ulang ada di
> `Basic_Test_UDP/README.md`.

Setelah koneksi aktif (status hijau), setiap tombol mengirim **satu paket UDP**
sesuai logika firmware `Basic_Test_UDP.ino`:

| Tombol | Perintah UDP | Perilaku Firmware |
|---|---|---|
| **HOME (17m)** | `+` | **Kalibrasi HOME (wajib dulu)**: motor berjalan ke arah 17 m sampai sensor A1 (plat pemicu di ujung setelah 17 m) → `HOME_DONE`, posisi ≈ 17.7 m. Syarat agar tombol **ZERO (0m)** aktif. Selama pencarian **tidak ada animasi posisi** — posisi hanya tampil setelah `HOME_DONE`. |
| **ZERO (0m)** | `-` | **Kalibrasi ZERO**: motor mundur sampai sensor A1 (plat pemicu di ujung sebelum 5 m) → `ZERO_DONE`, posisi = 4700 mm (4.7 m). Syarat agar tombol PENGUJIAN aktif & `@<mm>` diizinkan. |
| **E-STOP** | `s` | Memotong semua loop gerak seketika (respon `ESTOP`) |
| **Klik angka lintasan / PENGUJIAN** | `@<mm>` | Pindah ke posisi absolut; meter ×1000 → mm (respon `POS_DONE:<mm>`; ditolak `NOT_HOMED` bila belum HOME, `NOT_ZEROED` bila belum ZERO) |

> **Syarat kalibrasi bertingkat.** Di awal setiap sesi, operator wajib menekan
> **HOME (17m)** dulu, lalu **ZERO (0m)**. Jika tidak, firmware membalas
> `NOT_HOMED` / `NOT_ZEROED` untuk setiap `@<mm>` dan aplikasi menonaktifkan
> tombol ZERO / PENGUJIAN NAIK & TURUN serta klik titik pada lintasan rel.

> **Sensor penanda meter (A0).** Di rel dipasang satu flag sensor tiap meter
> (5–17 m). Selama gerakan posisi naik/turun setelah kalibrasi (HOME+ZERO),
> motor berhenti **tepat di meter flag yang dicentang** (pola baca sama seperti
> A1). Posisi pada rel disinkronkan dari respon `POS_DONE:<mm>`; indikator
> **Sensor Zero** menyala saat motor di limit sebelum 5 m (posisi 0) dan
> **Sensor Home** menyala saat motor di limit setelah 17 m.

Perintah lanjutan **`@0`** (sama dengan `-`: kalibrasi ZERO, respon `ZERO_DONE`),
**`x`** (alias `+`: kalibrasi HOME, respon `HOME_DONE`), dan **`%`** (mode ukur,
respon `ACK` → `UKUR_DONE`) **tidak punya tombol utama di toolbar** — kirim
lewat **Terminal UDP** (kotak kirim raw) jika diperlukan.

---

## 5. Menjalankan Pengujian (Naik / Turun)

1. Pastikan sudah **terhubung** (lihat bagian 2).
2. **Kalibrasi bertingkat wajib dulu**:
   a. Klik **HOME (17m)** → motor ke arah 17 m sampai limit A1 (ujung setelah
      17 m) → balasan `HOME_DONE`; tombol **ZERO (0m)** menjadi aktif.
   b. Klik **ZERO (0m)** → motor mundur sampai limit A1 (ujung sebelum 5 m,
      posisi 0) → balasan `ZERO_DONE`; tombol PENGUJIAN menjadi aktif.
3. Pilih **mode pengujian** pada menu kiri (KALIBRASI, TERA ULANG, EVALUASI AKURASI,
   EVALUASI DISKRIMINASI).
4. **Centang titik uji** yang ingin diuji pada tabel (kolom *Uji*). Gunakan
   **"Pilih Semua Titik"** untuk semua titik 5–17 m.
   > Catatan: pada mode **TERA ULANG** maksimal 5 titik dapat dipilih.
5. Klik **PENGUJIAN NAIK** atau **PENGUJIAN TURUN** di toolbar bawah.
   - Motor bergerak dari titik terendah menuju tertinggi (NAIK), atau sebaliknya (TURUN).
   - Di setiap titik, motor **berhenti fisik** pada flag sensor meter (A0) dan
     firmware membalas `POS_DONE:<mm>` — **hanya setelah itu** jendela
     **INPUT HASIL PENGUJIAN** muncul. Isi nilai pembacaan standar, lalu
     **Simpan** (Enter) untuk lanjut, atau **Batal** (Esc) untuk melompati.
6. Status "Sekuens Motor Sedang Berjalan..." tampil selama proses; selesai kembali ke
   "Controller Siap Menerima Perintah UDP".

> Selama sekuens berjalan, tombol pengujian lain tidak dapat dimulai ulang.
> Urutan popup mengikuti kedatangan `POS_DONE:<mm>` yang nyata dari firmware —
> bukan simulasi animasi lokal.

---

## 5A. Motor Meleset di Titik Uji (popup peringatan) — ATG-6.0

Kadang motor berhenti **tidak tepat di atas plat** titik uji: terlalu maju atau
kurang. Popup **INPUT HASIL PENGUJIAN** lalu tampil dengan peringatan kuning
*"MOTOR BERHENTI MELESET …"* dan angka selisihnya, mis. *"meleset 2,9 cm"*.

Menurut firmware, sebabnya begini: **sensor A0 tidak pernah terpicu** pada flag
meter yang sama dengan target — flag terlewat, sensor bermasalah, atau kalibrasi
meleset lebih dari setengah meter sehingga meter flag dan meter target tidak
cocok. Karena sensor tidak mengonfirmasi, motor menelusuri sampai kelebihan
`STOP_TOLERANCE_MM` lalu berhenti paksa pada posisi sebenarnya, dan aplikasi
membuka popup **dengan tombol koreksi**.

> **Aturan singkat ATG-6.1 — sensor A0 terdeteksi di flag target** → motor
> berhenti, popup **tanpa** tombol koreksi. **Sensor tidak terdeteksi** → popup
> **dengan** tombol koreksi.

### Tiga pilihan untuk operator

| Pilihan | Kapan dipakai |
|---|---|
| **Isi Nilai & Simpan** | Nilai sudah terbaca; catat apa adanya. Jejak audit di log mencatat bahwa nilai diambil di luar titik, dan **ikut muncul di CSV** supaya bisa ditinjau kemudian. |
| **Lewati Titik** | Titik memang tidak bisa diukur. **Tidak ada** nilai yang dicatat, motor lanjut ke titik berikutnya. Dicatat di log supaya titik yang tidak terukur tidak hilang tanpa jejak. |
| **Maju / Mundur** (baru di ATG-6.0) | Geser pillar sedikit demi sedikit sampai tepat di atas plat, baru catat nilainya. |

### Cara memakai tombol Maju / Mundur

1. Panel **KOREKSI JARAK** muncul di dalam popup yang sama, di atas kolom nilai.
2. Klik **Maju 1 mm** atau **Mundur 1 mm** — satu klik menggeser pillar
   **1 mm** (0,1 cm). Arahnya: **Maju** menuju ujung 17 m, **Mundur** menuju
   ujung 4,7 m.
3. Di bawah tombol terlihat **sisa jatah**, mis. *"Sisa 60 mm (60 klik lagi)"*.
4. Ketika motor berhenti tepat di atas plat, peringatan **hilang** — tapi
   **popup tetap terbuka** dan tombolnya masih ada, jadi operator boleh mengoreksi lagi
   selama sisa jatah masih ada, atau langsung **Isi Nilai & Simpan**.
5. Setelah posisi tepat, isi kolom nilai lalu **Simpan** (Enter), atau
   **Lewati Titik** (Esc) kalau titik ini memang tidak bisa diukur.

### Batas koreksi: maksimal total 10 cm per titik uji

- Jatah **100 mm (10 cm) total**, dihitung dari posisi motor berhenti, memakai
  **jatah bersama untuk kedua arah**: maju 4 cm lalu mundur 2 cm berarti 6 cm
  terpakai, bukan 4 cm + 2 cm terpisah.
- Satu klik = 1 mm, jadi jatah penuh = 100 klik.
- **Begitu jatah habis, motor tidak boleh digerakkan lagi.** Tombol mati otomatis dan
  operator **tetap harus memilih** *Isi Nilai & Simpan* atau *Lewati Titik* —
  koreksi tidak pernah mengambil keputusan untuk operator.
- Jatah **di-nolkan lagi di setiap titik uji berikutnya**, jadi tidak menumpuk
  ke titik selanjutnya.
- Koreksi juga **dihentikan** kalau pillar sudah di ujung rel (limit A1) — motor
  tidak akan mendorong melewati ujung.

### Yang ditegakkan firmware, bukan aplikasi

Batas 10 cm ditegakkan di **firmware**, bukan di aplikasi. Aplikasi hanya
menampilkan sisa jatah dan mematikan tombol. Kalau aplikasi salah hitung,
motor tetap tidak akan bergerak melebihi 10 cm. Sisa jatah yang dipakai
adalah jarak yang **benar-benar ditempuh**, jadi kalau sensor A0 menghentikan
motor di tengah koreksi (pillar sudah sampai di atas plat sebelum 1 mm
terpakai), hanya jarak yang sudah terpakai yang dipotong dari jatah.

> **Penting — firmware ATG-6.0 wajib di-flash lebih dulu.** Firmware lama
> tidak mengenal perintah `@+1` / `@-1`. Aplikasi **sengaja tidak akan
> mengirim** perintah itu ke firmware yang tidak memahaminya, karena
> `@+1` nyaris sama dengan perintah posisi absolut `@<mm>` dan firmware lama
> membacanya sebagai "pergi ke 1 mm", lalu melaju motor ke ujung bawah rel.
>
> Kalau board masih menjalankan firmware lama, panel koreksi **tetap muncul** tapi tombolnya
> **mati**, dengan tulisan merah:
>
> *"Firmware di board ini **tidak mendukung** koreksi manual. Upload firmware
> ATG-6.0 ke board, lalu sambungkan ulang. Perintah koreksi sengaja tidak
> dikirim ke firmware yang tidak memahaminya — kalau terkirim, motor akan
> melaju ke ujung rel."*
>
> Alur lama (**Isi Nilai & Simpan** / **Lewati Titik**) tetap berjalan persis
> sama, jadi board yang belum di-flash tidak ikut terhambat.
>
> **Cara memastikan:** buka **Log UDP**, kirim `y`. Kalau jawabannya
> `OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100`, tombolnya sudah aktif. Kalau
> jawabannya `OK` polos, board masih menjalankan firmware lama.

### Kalau board tidak menjawab

Klik pertama mengirim perintah; tombol lalu **mati sementara** sambil menunggu
jawaban board, supaya satu klik ganda tidak jadi dua klik.

Kalau board **tidak menjawab dalam 8 detik**, tombol **dihidupkan kembali** dan
muncul tulisan kuning:

> *"Tidak ada balasan dari board. Tombol diaktifkan kembali — periksa Log UDP,
> dan jangan mengoreksi lagi sebelum yakin board benar-benar bergerak."*

Sisa jatah yang tampil **tidak dikurangi** dalam keadaan ini — angka itu tetap
yang terakhir dilaporkan board, bukan tebakan. Kalau keterlanjur mengoreksi
lagi, batas 10 cm tetap ditegakkan firmware, jadi risiko sebenarnya hanya satu
klik terhitung dua kali.

---

## 6. Data, Preview, dan Ekspor

- **Data tabel** — masukkan/ubah nilai ALG (Naik/Turun) atau Std dengan tombol
  **EDIT NAIK/TURUN** dan **EDIT STD** di toolbar bawah, lalu **KUNCI** kembali bila selesai.
- **PREVIEW** — lihat laporan hasil uji sebelum diekspor.
- **Ekspor** — dari jendela preview, klik ekspor untuk menghasilkan file CSV
  (nama file mengikuti metadata instansi, mis. `Hasil_Uji_ATG_Horizontal_...csv`).
- **PENGATURAN** — ubah metadata instansi (operator, nomor seri, BKD, suhu, dll.) dan
  alamat TCP/IP.
- **Log UDP** — terminal lalu lintas data untuk diagnosa; termasuk tombol cepat
  ZERO (`@0`), HOME (`x`), PING (`y`) dan kotak kirim perintah raw UDP
  (contoh: `@5000`, `+`, `-`, `%`, `s`).

---

## 7. Cara Menutup Aplikasi

Gunakan tombol **CLOSE** (toolbar bawah), menu *File → Keluar Aplikasi (Exit)*, atau
tombol X pada jendela. Aplikasi akan menanyakan konfirmasi, menghentikan motor dengan
aman, menyimpan data kalibrasi terakhir, lalu menutup.

---

## 8. Troubleshooting Koneksi

| Masalah | Langkah Perbaikan |
|---|---|
| Status merah `DISCONNECTED`, popup muncul saat klik tombol | Pastikan kabel Ethernet terpasang, perangkat menyala; klik status untuk menghubungkan. |
| Gagal connect | Cek IP/Port di **PENGATURAN** (default `192.168.1.103:8888`); pastikan tidak ada konflik IP di jaringan. |
| Koneksi terputus mendadak | Aplikasi otomatis menghentikan motor dan menutup koneksi bila firmware berhenti membalas. Periksa daya/perangkat, lalu hubungkan kembali. |
| IP perangkat tidak dikenal | Tanyakan ke tim teknis / lihat konfigurasi firmware `Basic_Test_UDP.ino` (IP default `192.168.1.103`). |

---

## Lampiran A — Firmware & Protokol UDP

### A.1. Flash firmware (sekali saja)

Aplikasi ini bekerja dengan firmware baru **`Basic_Test_UDP.ino`** (turunan dari
`Basic_Test.ino` + jalur UDP + perintah E-STOP `s` + sensor penanda meter A0 +
pengunci kalibrasi bertingkat `homeDone`/`zeroDone`). Flash dengan Arduino IDE
(ATAU perintah `arduino-cli`):

```bash
arduino-cli compile --fqbn arduino:avr:uno Basic_Test_UDP
arduino-cli upload -p /dev/ttyUSB0 --fqbn arduino:avr:uno Basic_Test_UDP
```

- Atur IP firmware pada baris `IPAddress ip(192, 168, 1, 103);` sesuai LAN Anda.
- Verifikasi UDP server pada Serial Monitor 9600 (setup mencetak alamat IP).

### A.2. Tabel protokol perintah (port UDP 8888)

| Perintah | Respon firmware | Arti |
|---|---|---|
| `y` | `OK` | Ping / verifikasi koneksi (heartbeat) |
| `+` atau `x` | `MAJU`/`READY` → `HOME_DONE` | **Kalibrasi HOME**: motor ke arah 17 m sampai A1 (ujung setelah 17 m), posisi ≈ 17000, homeDone = true. Satu-satunya perintah yang boleh saat program baru dinyalakan |
| `-` atau `@0` | `MUNDUR` → `ZERO_DONE` | **Kalibrasi ZERO**: motor mundur sampai A1 (ujung sebelum 5 m), posisi = 0, zeroDone = true (butuh HOME dulu) |
| `@<mm>` (≠0) | `POS_DONE:<mm>` | Pindah ke posisi absolut (mm); berhenti di flag penanda (A0) bila = target (butuh HOME+ZERO) |
| `@<mm>` (≠0) / `-` / `@0` / `%` sebelum HOME | `NOT_HOMED` | Ditolak tanpa gerak — wajib **HOME (17m)** dulu |
| `@<mm>` (≠0) / `%` setelah HOME, sebelum ZERO | `NOT_ZEROED` | Ditolak tanpa gerak — wajib **ZERO (0m)** dulu |
| `%` (atau `#`) | `ACK` → `UKUR_DONE` | Toggle mode ukur ±10 mm (butuh HOME+ZERO) |
| `@+<mm>` | `KOREKSI:...` | **Koreksi jarak maju** (arah 17 m), 1 klik = 1 mm. Batas total 10 cm per titik uji (lihat bagian 5A) |
| `@-<mm>` | `KOREKSI:...` | **Koreksi jarak mundur** (arah 4,7 m), 1 klik = 1 mm, jatah yang sama |
| `s` | `ESTOP` | Emergency stop — memotong loop gerak |

> **Sensor A0 — penanda meter (tambahan firmware UDP).** Satu flag sensor tiap
> meter di rel (5–17 m), pola baca sama seperti A1 (HIGH = di atas flag; mode pin
> mengikuti `SENSOR_PULLDOWN_EXT` / `SENSOR_PULLUP_INT` yang dipilih saat compile).
> Selama gerakan posisi `@<mm>` setelah kalibrasi (HOME+ZERO): **A0 adalah acuan
> berhenti** — motor berhenti begitu meter flag == meter target (respon tetap
> `POS_DONE:<mm>`), lalu firmware mengirim `ARRIVE:OK`. Kalau A0 tak pernah
> terpicu, motor berhenti paksa setelah kelebihan `STOP_TOLERANCE_MM` dan
> firmware mengirim `ARRIVE:OFF_POINT;…;SENSOR=FAIL`. Posisi **tidak**
> disinkronkan dari A0 — selalu dari hitungan rotasi. A0 non-aktif saat
> kalibrasi HOME/ZERO (`+`/`x`/`-`/`@0`) dan jog ukur (`%`).

Konversi app: nilai meter pada rel (5–17 m) dikirim firmware sebagai milimeter,
yaitu **meter × 1000** (contoh: 8.5 m → `@8500`).

### A.3. Catatan teknis

- Firmware **`Basic_Test.ino` asli tidak diubah**; jalur Serial (9600 baud) tetap
  dipertahankan di `Basic_Test_UDP.ino` untuk debugging.
- **Pengunci kalibrasi bertingkat (homeDone → zeroDone):** penggerakan posisi
  `@<mm>` dan mode ukur `%` hanya valid setelah **HOME_DONE** lalu **ZERO_DONE**.
  Sebelum HOME_DONE firmware membalas `NOT_HOMED`; setelah HOME tapi sebelum
  ZERO_DONE membalas `NOT_ZEROED` — tanpa menggerakkan motor. Alur operator:
  **klik HOME (17m) dulu, lalu ZERO (0m)**.
- **Stop di titik meter (sensor A0) — ATG-6.1:** selama `@<mm>` setelah kalibrasi,
  flag penanda meter di rel membuat motor berhenti **begitu meter flag sama dengan
  meter target** (`flagMeter == targetMeter`). Posisi **tidak** dipakai ulang dari
  meter bulat — tetap dari hitungan rotasi (keputusan ATG-5.0), jadi tidak
  mengulang bug ATG-4.0 yang dulu berhenti meleset ±500 mm karena memakai `>=`.
- Perintah gerak bersifat *blocking* di firmware; selama gerak, ping `y` tetap
  dibalas (firmware memproses UDP di dalam loop gerak), sehingga koneksi tidak
  pernah dianggap putus hanya karena motor sedang berjalan.
- Setelah E-STOP, kirim perintah gerak apa pun (HOME (17m)/ZERO (0m) di toolbar, atau `@<mm>`/`x`/`@0`/`+`/`-`/`%` via Terminal UDP) untuk melanjutkan; setiap perintah gerak baru otomatis me-reset status E-STOP.

---

*Dokumen ini adalah panduan operator. Untuk detail teknis / laporan pengembangan,
lihat `docs/chat.md`.*# atg-last
