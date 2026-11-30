# ATG-FIRMWARE-Arduino

Firmware Arduino untuk **Otomasi Pengujian ATG Horizontal** (rentang 1–17 meter).
File tunggal: `Basic_Test_UDP.ino`.

> Firmware ini adalah **turunan** dari `Basic_Test.ino` asli. File asli **tidak**
> dimodifikasi — semua eksperimen hanya dilakukan di file turunan ini.

Pasangan dengan aplikasi desktop: **ATG-6.0** (folder `ATG-6.0/`).

---

## 0. Ringkasan perubahan

**ATG-6.0** menambahkan dua hal:

1. **Koreksi jarak manual** — perintah `@+<mm>` / `@-<mm>` untuk menggeser pillar
   1 mm per klik, dengan jatah total 10 cm per titik uji. Operator tidak lagi
   harus menerima posisi meleset apa adanya. Lihat bagian *"ATG-6.0 — koreksi
   jarak manual"*.
2. **Jabat tangan kapabilitas** — balasan ping `y` sekarang
   `OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100`. Aplikasi **tidak akan** mengirim
   perintah koreksi ke firmware yang tidak melaporkan `KOREKSI=1`, karena
   firmware lama membaca `@+1` sebagai posisi absolut 1 mm dan lalu melaju
   motor ke ujung bawah rel.

Kemudian ditambah **perintah baca-status `i`** untuk panel kendali hardware
(`ATG-6.0-Controller`). Perintah ini **tidak menggerakkan motor dan tidak
mengubah state apa pun** — ia hanya menjawab:

```
STAT;HOME=0;ZERO=0;POS=0;MOVING=0;ESTOP=0
```

Lihat bagian *"Protokol UDP"* di bawah untuk alasan kenapa perintah ini harus
perintah baru, bukan menempel ke balasan `y`.

Perubahan yang sudah ada di **ATG-5.0** (masih berlaku di sini) adalah
pergantian acuan berhenti motor. Sebelumnya motor berhenti berdasarkan **meter
bulat** dari sensor A0
(`flagMeter >= targetMeter`). Meter bulat memperkenalkan toleransi tersembunyi
**±500 mm**: untuk target 10 m, A0 baru dianggap "di titik" sejak posisi 9,5 m.
Inilah penyebab motor terlihat berhenti kurang / lebih dari plat di lapangan.

Sekarang **acuan utama adalah jarak ROTASI**, yang dihitung dari jumlah langkah
step (resolusi 0,012 mm/langkah — jauh lebih halus dari toleransi), dan **sensor A0
hanya jadi konfirmasi kedua**. Konsekuensinya:

| Kondisi | Apa yang terjadi | Balasan firmware | Popup aplikasi |
|---|---|---|---|
| **1 — ideal** | Jarak rotasi sudah di dalam toleransi **dan** A0 HIGH di atas plat | `ARRIVE:OK;POS=…;TARGET=…;DELTA=…;SENDP=…` | Normal, tombol Simpan |
| **2 — gagal** | A0 tidak mengonfirmasi (plat terlewat / sensor mati / tekan di luar titik). Motor menelusuri sampai kelebihan toleransi lalu berhenti | `ARRIVE:OFF_POINT;POS=…;TARGET=…;DELTA=…;SENSOR=FAIL` | Peringatan **meleset X cm** + tiga pilihan |

Pada kondisi 2 operator punya **tiga pilihan**: mengisikan dan menyimpan
nilainya, memilih **Lewati Titik** supaya motor lanjut ke titik berikutnya, atau
— mulai **ATG-6.0** — menggeser pillar dengan tombol **Maju / Mundur** di popup
yang sama sampai posisinya kembali di atas plat (lihat bagian *"ATG-6.0 — koreksi
jarak manual"* di bawah).
Setiap pilihan dicatat di Log UDP dan di CSV.

### Plat yang terlewat di tengah perjalanan

Kalau operator memulai pengujian **di atas** titik 5 m (mis. langsung ke 8 m),
plat 5 m – 7 m **dilewati** di tengah perjalanan. A0 akan menyala saat dilewati,
tetapi motor **tidak berhenti** di sana:

- A0 HIGH yang jaraknya dari target lebih dari `STOP_TOLERANCE_MM` **diabaikan**
  (`checkA0Flag()` mengembalikan `false`).
- **Posisi tidak diubah dan tidak dihitung ulang** — posisi selalu dari hitungan
  rotasi, jadi tidak ada yang perlu disinkronkan.
- Plat yang terlewat tetap **tercatat** di log UDP sebagai
  `SENSOR:A0_HIGH;FLAG=5;POS=…;TGT=8`, berguna untuk diagnosa.

### Geometri rel: posisi memakai SKALA-LABEL, bukan jarak fisik

Semua angka posisi di firmware memakai **skala yang tertulis di rel** (5 m – 17 m),
**bukan** jarak fisik dari ujung rel. Kenyataan di lapangan:

| | Jarak fisik dari limit bawah | Koordinat skala-label |
|---|---|---|
| limit A1 ujung bawah (`ZERO`) | 0 mm | **4700** |
| plat uji pertama (label **5 m**) | 300 mm | 5000 |
| plat uji terakhir (label **17 m**) | 12.300 mm | 17000 |
| limit A1 ujung atas (`HOME`) | 13.000 mm | **17700** |

Jadi panjang rel hanya ±13 m, dan perpindahan antar plat **1000 mm** (seragam,
sesuai labelnya). Konsekuensi yang paling penting:

> Saat motor berada di `ZERO` dan diperintahkan ke titik 5 m, jaraknya
> **300 mm, bukan 5000 mm.**

Karena itu `posisi` diisi `ZERO_ORIGIN_MM` saat `ZERO_DONE`, bukan `0`. Semua
logika stop, toleransi, dan sensor tetap memakai skala-label, jadi **tidak ada
koreksi di dalam fungsi geraknya** — hanya titik awal koordinatnya yang bergeser.

Dua konstanta, di `Basic_Test_UDP.ino`:

```cpp
#define ZERO_ORIGIN_MM 4700   // koordinat skala-label saat di limit bawah
#define HOME_ORIGIN_MM 17700  // koordinat skala-label saat di limit atas
```

**Cara tuning di lapangan:** ukur jarak limit bawah → plat 5 m dengan meteran,
lalu ubah **hanya `ZERO_ORIGIN_MM`** dengan rumus `5000 - jarak_ukur_mm`.
Contoh: kalau hasil ukur 280 mm, jadi `ZERO_ORIGIN_MM 4720`. Tidak ada kode
lain yang perlu disentuh.

> Angka yang sama juga dipakai aplikasi desktop (`ZERO_ORIGIN_METER = 4.7`,
> `HOME_ORIGIN_METER = 17.7` di `src/App.tsx`) **hanya untuk tampilan** — perintah
> `@<mm>` yang dikirim ke firmware tetap `5000`–`17000` apa adanya.

### Menuning toleransi

Satu konstanta saja, di `Basic_Test_UDP.ino`:

```cpp
#define STOP_TOLERANCE_MM 30      // 30 mm = 3,0 cm
```

Ubah **hanya angka itu** lalu compile ulang. Batas wajar 20–50 mm. Nilai ini
sekaligus berfungsi sebagai jendela konfirmasi sensor dan sebagai batas
kelebihan jarak pada kondisi 2.

### Menguji logikanya tanpa board

```bash
bash tools/firmware-test/run.sh
```

Harness ini mengompilasi `Basic_Test_UDP.ino` yang **asli** dengan stub Arduino
dan mensimulasikan dunia fisik (plat tiap meter, drift rotasi, sensor mati,
tombol ditekan di luar titik). Tidak butuh Arduino IDE, motor, atau plat.

Yang diuji termasuk geometri rel: `ZERO` → titik 5 m harus **300 mm**, plat
berdekatan **1000 mm**, `ZERO` → titik 17 m **12.300 mm**, dan plat yang terlewat
di tengah perjalanan **tidak** menghentikan motor.

---

## 1. Peran

- Menggerakkan **motor stepper** pada rel ATG horizontal
- Menyediakan **kalibrasi HOME / ZERO** yang wajib didahulukan
- Menjawab perintah **UDP** dari aplikasi desktop (Ethernet shield W5100, port `8888`)
- Memvalidasi **sensor A1** (HOME/ZERO) dan **sensor A0** (penanda meter di rel)

## 2. Konfigurasi

| Item | Nilai |
|---|---|
| Board | Arduino Nano (compile + upload `arduino:avr:nano`) |
| alamat board di LAN | `192.168.1.103` |
| port UDP | `8888` |
| pin motor | `stepPin = 4`, `dirPin = 5` |
| pin sensor | `limitPin = A1` (HOME/ZERO), `sensePin = A0` (penanda meter) |
| `stepsPerRevolution` | `1600` (sesuaikan SW1–SW3 motor driver) |
| kecepatan | `speedFast 30` · `speedMedium 200` · **`speedSlow 500`** · `speedSlow2 5000` |
| lintasan | `stepsPerMM = 1600 / 19` ≈ 84,2 langkah/mm (1 langkah ≈ 0,012 mm) |
| toleransi stop | `STOP_TOLERANCE_MM = 30` mm (3,0 cm) — konfirmasi sensor + batas kelebihan |
| asal skala | `ZERO_ORIGIN_MM = 4700` · `HOME_ORIGIN_MM = 17700` (lihat "Geometri rel") |

## 3. Protokol UDP (port 8888)

| Perintah | Balasan | Keterangan |
|---|---|---|
| `y` | `OK` | ping / verifikasi koneksi |
| `+` atau `x` | `MAJU`/`READY` … `HOME_DONE` | kalibrasi HOME → posisi `HOME_ORIGIN_MM` (17700) |
| `-` atau `@0` | `MUNDUR` … `ZERO_DONE` | kalibrasi ZERO → posisi `ZERO_ORIGIN_MM` (4700) |
| `@<mm>` | `ARRIVE:…` lalu `POS_DONE:<mm>` | pindah ke posisi absolut (butuh HOME + ZERO) |
| `@+<mm>` | `KOREKSI:…` | ATG-6.0 — koreksi jarak relatif **maju** (posisi bertambah, arah 17 m) |
| `@-<mm>` | `KOREKSI:…` | ATG-6.0 — koreksi jarak relatif **mundur** (posisi berkurang, arah 4,7 m) |
| `%` atau `#` | `ACK` … `UKUR_DONE` | toggle mode ukur |
| `s` | `ESTOP` | emergency stop |
| `i` | `STAT;HOME=…;ZERO=…;POS=…;MOVING=…;ESTOP=…` | **ATG-6.0** — baca status, **tidak menggerakkan motor** |

Jawaban penolakan: `NOT_HOMED`, `NOT_ZEROED`.

### ATG-6.0 — baca status (`i`)

Panel kendali hardware (`ATG-6.0-Controller`) perlu tahu apakah papan masih
terkalibrasi **tanpa menggerakkan motor**, karena kalau desktop app mati di
tengah pengujian dan papan masih menyala, HOME/ZERO-nya masih ada — panel bisa
langsung masuk mode uji.

Sebelum ada `i`, **tidak ada jalur aman untuk bertanya**:

| Perintah | Kalau belum terkalibrasi | Kalau sudah terkalibrasi |
|---|---|---|
| `y` | `OK;FW=6.0;…` | sama persis — **tidak membocorkan status** |
| karakter asing apa pun | **tidak dijawab** | tidak dijawab |
| `@0` / `@<mm>` / `%` / `#` / `-` | `NOT_HOMED` / `NOT_ZEROED` | **MOTOR GERAK** |
| `+` / `x` | **MOTOR GERAK** | **MOTOR GERAK** |

Setiap perintah yang membocorkan status justru **menggerakkan motor** saat
jawabannya "sudah" — mustahil dipakai sebagai pertanyaan.

Kenapa bukan menempel ke balasan `y`: balasan `y` adalah **jabat tangan
kapabilitas** yang menentukan apakah tombol Maju/Mundur aplikasi boleh hidup.
Menggabungkan dua hal itu membuat string paling kritis di proyek ini ikut
berubah. Perintah terpisah = balasan `y` **tetap byte-identik**.

Catatan keselamatan:

- Balasan `STAT;` dikirim **unicast ke pengirim**. Aplikasi desktop tidak akan
  pernah menerimanya (dan tidak pernah mengirim `i`).
- `POS` adalah posisi **rotasi** terakhir yang dihitung firmware, dan hanya ada
  artinya setelah `HOME=1;ZERO=1`. Status disimpan di **RAM, bukan EEPROM** —
  kalau papan kehilangan daya, `HOME` kembali `0` dan kalibrasi wajib diulang.
- `MOVING=1` berarti papan sedang di dalam loop gerak. **Jangan kirim `@<mm>`
  saat itu** — `handlePositionValue()` tidak punya guard `posisiBergerak`
  (guard itu hanya ada di `handleKoreksi()`), jadi paket yang masuk akan
  menimpa `moveTargetMm`/`moveSteps` dan merusak hitungan posisi.

> `@+<mm>` dan `@-<mm>` **tidak mungkin tertukar dengan** `@<mm>` posisi absolut:
> tanda `+`/`-` diperiksa **sebelum** `toInt()`, dan koordinat absolut selalu
> 4700..17700 (selalu positif, selalu lebih dari 1 digit di depan tanda). Tanpa
> pemeriksaan itu, `@+1` akan terbaca sebagai posisi absolut 1 mm — yaitu 0 m,
> jauh di luar rel.

Jawaban penolakan: `NOT_HOMED`, `NOT_ZEROED`.

Setiap selesai di satu titik firmware mengirim **dua pesan berurutan**:

```
ARRIVE:OK;POS=9970;TARGET=10000;DELTA=-30;SENDP=9970
POS_DONE:10000
```

atau, bila sensor A0 tidak mengonfirmasi:

```
ARRIVE:OFF_POINT;POS=10029;TARGET=10000;DELTA=29;SENSOR=FAIL
POS_DONE:10000
```

> **`POS_DONE:<mm>` sengaja dibiarkan polos** (hanya berisi angka target) supaya
> aplikasi versi lama yang mem-parse dengan `Number(p.substring(9))` tetap jalan.
> Informasi arrival dikirim lewat pesan `ARRIVE:` yang terpisah.

### ATG-6.0 — koreksi jarak manual (`@+<mm>` / `@-<mm>`)

Kalau motor berhenti meleset dari titik uji (`ARRIVE:OFF_POINT`), operator diberi
pilihan ketiga di popup aplikasi: menggeser pillar sedikit demi sedikit sampai
kembali masuk ke dalam jendela toleransi, alih-alih langsung memakai nilai di
luar titik atau melewati titiknya.

```cpp
#define KOREKSI_STEP_MM 1         // 1 mm = 0,1 cm per klik
#define KOREKSI_BATAS_MM 100      // 100 mm = 10,0 cm total mutlak per titik uji
```

Aturan yang harus dijaga kalau konstantanya diubah:

- **Jatah 10 cm dipakai bersama kedua arah**, dihitung dari posisi berhenti.
  Maju 4 cm lalu mundur 2 cm = 6 cm terpakai, bukan dua jatah terpisah.
- **Batas ditegakkan di firmware, bukan di aplikasi.** Aplikasi hanya
  menampilkan sisa jatah; kalau aplikasi salah hitung, motor tetap tidak akan
  bergerak melebihi 10 cm.
- Yang dipotong dari jatah adalah jarak yang **benar-benar ditempuh**, bukan
  nominal. Kalau A0 menghentikan motor di tengah koreksi (mis. baru 6 mm sebelum
  plat), hanya 6 mm itu yang dibayar.
- Jatah **di-reset ke 0** pada setiap perintah posisi baru (`@<mm>`, termasuk
  `@0` = ZERO) dan setiap selesai kalibrasi HOME/ZERO — jadi jatahnya milik satu
  titik uji dan tidak pernah menumpuk ke titik berikutnya.
- Koreksi **ditolak tanpa menggerakkan motor** kalau: belum HOME / belum ZERO,
  ada gerakan posisi lain yang sedang berjalan (`BUSY`), jatah tidak cukup
  (`LIMIT`), pillar akan melewati limit A1 di ujung rel (`END_LIMIT`), atau
  `@+`/`@-` tanpa angka di belakangnya (`BAD_STEP`).
- Perintah koreksi me-reset E-STOP, sama seperti perintah gerak lain, supaya
  operator bisa langsung melanjutkan setelah menekan E-STOP.

Balasannya satu pesan mandiri:

```
KOREKSI:OK;POS=5001;TARGET=5000;DELTA=1;USED=30;LEFT=70
KOREKSI:OFF_POINT;POS=5019;TARGET=5000;DELTA=19;USED=10;LEFT=90
KOREKSI:LIMIT;USED=100;LEFT=0
```

`USED`/`LEFT` wajib ada di **semua** balasan, termasuk yang ditolak — itulah yang
membuat aplikasi bisa langsung mematikan tombolnya begitu jatah habis.

Dua keputusan yang disengaja dan jangan dibalik:

1. **Tidak memakai awalan `ARRIVE:`.** Kalau iya, laporan koreksi menduduki ref
   kedatangan di aplikasi dan bisa tertinggal sampai `POS_DONE` titik
   **berikutnya** memakainya — peringatan meleset dari titik yang lalu akan muncul
   di titik yang sekarang.
2. **Tidak mengirim `POS_DONE:`.** `POS_DONE:` itulah yang membuka popup dan
   memajukan sekuens. Mengirimnya lagi saat koreksi akan membuat popup terbuka
   ulang dan motor melompat ke titik berikutnya, padahal operator masih sedang
   mengoreksi posisi di titik ini.

Vonis kedatangan setelah koreksi memakai aturan yang **sama** dengan gerakan
posisi biasa: `OK` bila `|DELTA| <= STOP_TOLERANCE_MM` **dan** A0 mengonfirmasi
plat; selain itu `OFF_POINT` supaya operator boleh koreksi lagi.

### Presisi posisi di anchor koreksi

`moveStartPosMM` sengaja bertipe **`float`**, bukan `int`, dan posisi disimpan
dua kali: `posisi` (mm bulat, untuk ditampilkan) dan `posisiPresisiMm` (pecahan
mm, untuk menghitung jarak koreksi).

Alasannya: satu gerakan posisi besar hanya menganchor **satu kali**, jadi
pembulatan ke bawah di anchor tidak terasa. Koreksi berbeda — anchor di-set ulang
**setiap klik**, dan tiap klik hanya bergerak ~1 mm (84 langkah = 0,997 mm).
Kalau anchor-nya integer, sisa pecahan itu terbuang percuma setiap klik: posisi
melapor tidak bergerak sampai pecahannya menumpuk lebih dulu, sehingga jarak
yang dilaporkan ke operator melenceng dari kenyataan dan penanda `DELTA` di
popup jadi tidak bisa dipercaya.

Karena itu `posisi` **tidak boleh** ditulis langsung — harus lewat `setPosisi()`
supaya `posisi` dan `posisiPresisiMm` tidak bisa melenceng satu sama lain.

## 4. Alur kalibrasi bertingkat

1. **Awal program dinyalakan** → hanya HOME (`+`/`x`) yang boleh dijalankan.
   Motor jalan ke ujung atas rel (±13 m) sampai A1 terpicu → `HOME_DONE`
   (posisi 17700).
2. Setelah `HOME_DONE` → ZERO (`-`/`@0`) boleh: motor mundur sampai A1 terpicu
   di ujung bawah → `ZERO_DONE` (posisi 4700). Ingat: angka 4700 **bukan** 0 —
   ini ujung skala-label, 300 mm di belakang plat 5 m.
3. Setelah `ZERO_DONE` → pergerakan posisi (`@<mm>`) dan mode ukur (`%`) boleh jalan.
4. **Setiap upload me-reset board** → HOME dan ZERO wajib diulang.

## 5. Validasi sensor

- **A1 (HOME/ZERO)** dianggap sah **hanya bila benar-benar berubah dari LOW → HIGH
  selagi motor bergerak**. Sensor yang macet HIGH sejak awal (pull-down hilang /
  kabel putus) **tidak** akan memvalidasi — ZERO dan gerakan posisi tetap terkunci.
- **A0 (penanda meter)** jadi **konfirmasi kedua**, bukan penentu berhenti.
  A0 HIGH di dalam jendela `STOP_TOLERANCE_MM` dari target → `ARRIVE:OK` (popup
  normal). A0 HIGH **jauh** dari target (mis. ada tekan di 7,6 m sementara target
  10 m) → **diabaikan**, motor tetap lanjut; tidak ada lagi popup di bukan titik
  uji. A0 tidak pernah HIGH → motor menelusuri sampai kelebihan toleransi lalu
  `ARRIVE:OFF_POINT` supaya operator tahu dan memutuskan.

> **Penting — mode pin sensor (WAJIB dipilih saat compile).** Firmware berhenti
> dengan `#error` kalau mode-nya belum dipilih, jadi tidak ada lagi firmware
> yang diam-diam terkompilasi ke mode yang salah. Dua mode yang ada, dan
> keduanya **hanya berbeda secara listrik**:
>
> | Mode | Keadaan di lapangan | Pin |
> |---|---|---|
> | `SENSOR_PULLDOWN_EXT` | **Unit lapangan ATG.** Resistor 10k pull-down di luar board (pin→GND) sudah terpasang | `INPUT` |
> | `SENSOR_PULLUP_INT` | Home bench / simulasi, tanpa resistor luar | `INPUT_PULLUP` |
>
> Unit lapangan **wajib** memakai `SENSOR_PULLDOWN_EXT`. Jangan memakai
> `SENSOR_PULLUP_INT` di sana: board sudah punya pull-down, dan menyalakan
> pull-up internal di atasnya membuat dua pull-up bertumpuk sehingga tegangan
> idle tidak lagi LOW dan A0 tidak pernah terbaca LOW.
>
> (Catatan: `--fqbn` di bawah memakai `arduino:avr:nano`. Format FQBN dengan
> titik seperti `arduino:avr/uno:nano:cpu=atmega328old` sudah tidak diterima
> arduino-cli 1.5.x — ia akan menolak dengan "invalid FQBN".）

## 6. Cara compile & upload

Perintah di bawah sudah dijalankan dan lulus di arduino-cli 1.5.1 + core
`arduino:avr` 1.8.8. Mode sensor **wajib** ikut diteruskan, kalau tidak
compilation berhenti dengan `#error`:

```bash
# Unit lapangan ATG (resistor 10k pull-down di luar board)
arduino-cli compile --fqbn arduino:avr:nano \
  --build-property build.extra_flags=-DSENSOR_PULLDOWN_EXT Basic_Test_UDP/
arduino-cli upload --fqbn arduino:avr:nano Basic_Test_UDP/

# Hanya untuk home bench / simulasi
# arduino-cli compile --fqbn arduino:avr:nano \
#   --build-property build.extra_flags=-DSENSOR_PULLUP_INT Basic_Test_UDP/
```

Hasil build yang diharapkan: `Sketch uses 21158 bytes (68%)`.

Verifikasi setelah upload: kirim `y`, harus dibalas
`OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100`. Balasan itulah jabat tangan kapabilitas
yang mengaktifkan tombol koreksi di aplikasi — kalau yang muncul `OK` polos,
artinya board masih berjalan firmware lama, dan aplikasi **sengaja** mematikan
tombol Maju/Mundur.

> Tutup **Serial Monitor Arduino IDE** sebelum upload — monitor mengunci
> `/dev/ttyUSB0` sehingga upload gagal dengan "Device or resource busy".

## 7. Batasan yang diketahui

- `#define limitPin A1` (= D2) dan `#define redPin 2` menunjuk **pin yang sama**.
  LED merah yang terpasang di sana bisa menarik A1 HIGH saat diam → `HOME_DONE` palsu.
  **Perbaikannya di sisi kabel, bukan di kode.**
- **Angka 4700/17700 hanya valid kalau geometri di atas benar.** Kalau di
  lapangan jarak limit bawah → plat 5 m ternyata bukan 300 mm, **harus** diukur
  lalu `ZERO_ORIGIN_MM` disesuaikan. Nilai 300 mm berasal dari pengukuran lapangan
  dan belum divalidasi ulang dengan meteran — asumsi yang dipakai firmware, bukan
  hasil pengukuran ulang.
- **Posisi `posisi` sekarang berasal dari rotasi, bukan meter bulat.** Ini
  menghilangkan penumpukan error pembulatan pada perintah berikutnya, tapi berarti
  angka posisi ikut mewarisi **slippage mekanis** ( backlash, keausan rel). Kalau
  di lapangan rotasi menyimpul lebih dari toleransi (default 30 mm) dari posisi
  fisik sebenarnya, A0 tidak akan pernah HIGH di dekat target dan titik akan
  dilaporkan `OFF_POINT` — sistem lebih memilih memberi tahu operator daripada
  diam-diam mengklaim "di titik". Naikkan `STOP_TOLERANCE_MM` bila rel longgar
  atau backlash besar.
- `POS_DONE` tetap melaporkan nilai **target**, bukan posisi fisik. Ini disengaja
  agar angka di aplikasi tetap sinkron dengan titik yang dituju; posisi fisik
  yang sebenarnya ada di field `POS=` pada pesan `ARRIVE:`.
