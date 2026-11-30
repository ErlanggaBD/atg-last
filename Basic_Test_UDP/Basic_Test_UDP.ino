/*
 * Basic_Test_UDP.ino
 * ---------------------------------------------------------------------------
 * Turunan dari Basic_Test.ino (TIDAK memodifikasi Basic_Test.ino asli).
 * Menambahkan jalur perintah UDP (Ethernet shield W5100) di samping jalur
 * Serial yang sudah ada, sehingga stepper bisa dikontrol dari desktop app
 * melalui LAN (UDP) — dengan logika pergerakan yang SAMA PERSIS dengan
 * Basic_Test.ino.
 *
 * Protokol UDP (port 8888, IP 192.168.1.103):
 *   y         -> OK                   (ping / verifikasi koneksi)
 *   + atau x  -> MAJU/READY ... HOME_DONE  (kalibrasi HOME: motor jalan ke arah
 *                ujung rel ~13 m sampai A1 terpicu, posisi -> 17700)
 *   - atau @0 -> MUNDUR ... ZERO_DONE (kalibrasi ZERO: motor mundur sampai A1
 *                terpicu di ujung bawah, posisi -> 4700)
 *   @<mm>     -> POS_DONE:<mm>        (pindah ke posisi absolut mm; butuh zero)
 *                NOT_ZEROED           (dibalas bila dikirim sebelum ZERO_DONE)
 *                NOT_HOMED            (warisan firmware lama; tidak lagi dipakai)
 *   % atau #  -> ACK ... UKUR_DONE    (toggle mode ukur; butuh zero)
 *   s         -> ESTOP                (emergency stop, memotong semua loop gerak)
 *   @+<mm>    -> KOREKSI:...          (ATG-6.0 koreksi jarak RELATIF, maju)
 *   @-<mm>    -> KOREKSI:...          (ATG-6.0 koreksi jarak RELATIF, mundur)
 *   !+<mm>    -> KOREKSI:...          (ATG-6.1 geser Uji Diskriminasi, maju,
 *                                      TANPA jatah 10 cm)
 *   !-<mm>    -> KOREKSI:...          (ATG-6.1 geser Uji Diskriminasi, mundur,
 *                                      TANPA jatah 10 cm)
 *
 * ATG-6.0 — KOREKSI JARAK MANUAL. Kalau motor berhenti meleset dari titik uji
 * (ARRIVE:OFF_POINT), operator bisa menggeser pillar dari popup aplikasi
 * memakai '@+1' / '@-1' (1 klik = 1 mm) sampai A0 terpicu lagi di flag titik
 * uji (ATG-6.1: acuan berhenti = sensor, bukan jarak). Total mutlak DIBATASI
 * 10 cm per titik uji, dengan
 * jatah bersama untuk maju dan mundur, dan batasnya ditegakkan firmware —
 * bukan aplikasi. Balasannya:
 *   KOREKSI:OK;POS=<mm>;TARGET=<mm>;DELTA=<mm>;USED=<mm>;LEFT=<mm>
 *   KOREKSI:OFF_POINT;...            (masih meleset — operator boleh koreksi lagi)
 *   KOREKSI:LIMIT;USED=<mm>;LEFT=0  (jatah 10 cm habis, motor tidak digerakkan)
 *   KOREKSI:END_LIMIT / BUSY / BAD_STEP / NO_TARGET / NOT_ZEROED
 *                                 (ditolak, motor tidak digerakkan)
 * Koreksi TIDAK mengirim POS_DONE, jadi popup yang terbuka tidak terulang dan
 * sekuens tidak demoralmajut ke titik berikutnya.
 *
 * KALIBRASI BERTINGKAT (sesuai alur operator):
 *   Saat program baru dinyalakan ZERO (`-`/`@0`) SUDAH boleh dijalankan —
 *   motor mundur sampai A1 (plat pemicu di ujung bawah) mendeteksi ->
 *   ZERO_DONE (posisi 4700). ZERO sendiri sudah cukup sebagai acuan posisi,
 *   jadi HOME (`+`/`x`) kini OPSIONAL: motor ke arah ujung atas (~13 m) sampai
 *   sensor A1 (plat pemicu di ujung atas) mendeteksi -> HOME_DONE (posisi
 *   17700). Setelah ZERO_DONE penggerakan posisi (@<mm>) dan mode ukur (%)
 *   boleh dijalankan. Sebelum ZERO_DONE balasan untuk @<mm> / % adalah
 *   NOT_ZEROED. NOT_HOMED kini hanya dipertahankan sebagai cadangan
 *   kompatibilitas firmware lama dan tidak lagi dipakai gerbang kalibrasi.
 *
 * SKALA POSISI (ATG-5.0) — angka posisi memakai SKALA-LABEL di rel (5..17 m),
 *   bukan jarak fisik dari ujung. Rel fisiknya hanya ~13 m. Lihat define
 *   ZERO_ORIGIN_MM / HOME_ORIGIN_MM untuk penjelasan & cara tuning.
 *
 * VALIDASI SENSOR NYATA (perubahan dari Basic_Test.ino):
 *   HOME/ZERO baru dianggap SAH bila sensor A1 benar-benar berubah dari idle
 *   (LOW) menjadi HIGH SELAGI motor bergerak — operator menekan tombol simulasi
 *   sesaat saat kereta tiba di titik acuan, atau kereta tiba di plat pemicu
 *   asli. Sensor yang macet HIGH sejak awal (mis. pull-down hilang / kabel
 *   putus) TIDAK akan memvalidasi, sehingga ZERO / gerakan posisi tetap
 *   terkunci di aplikasi (aman).
 *
 * SENSOR A0 (sensePin) — PENANDA METER DI REL (satu flag tiap meter, label 5-17 m):
 *   Pola baca persis seperti A1 (HIGH = terdeteksi). Mode pin mengikuti
 *   mode pin yang dipilih saat compile: SENSOR_PULLDOWN_EXT (INPUT) atau
 *   SENSOR_PULLUP_INT (INPUT_PULLUP) — lihat blok di bawah. Kalau tidak
 *   ditentukan (mis. Arduino IDE), default-nya SENSOR_PULLDOWN_EXT (unit
 *   lapangan); #error hanya muncul kalau keduanya dipilih sekaligus.
 *   Selama gerakan posisi @<mm> (naik/turun) setelah kalibrasi, tiap step dicek.
 *   ATG-6.1: A0 adalah PENENTU UTAMA motor berhenti. Motor berhenti BEGITU
 *   A0 HIGH pada plat target: flag meter target, dalam ±80 mm, atau HIGH
 *   pertama setelah target terlewati 10 cm. Berlaku arah NAIK maupun TURUN.
 *   Rotasi hanya dipakai untuk menghitung posisi dan memilih target; rotasi
 *   BUKAN acuan berhenti. Aplikasi membuka popup biasa TANPA tombol koreksi.
 *   Ini membalik keputusan ATG-5.0 (yang mengunci berhenti pada jarak rotasi
 *   STOP_TOLERANCE_MM) karena hasil uji lapangan: sensor sudah terdeteksi tapi
 *   motor tetap jalan. A0 TIDAK menyinkronkan posisi — posisi selalu dari
 *   hitungan ROTASI. Plat yang dilewati di tengah perjalanan (mis. operator
 *   mulai pengujian di titik 8 m, jadi plat 5 m dilewati) hanya tercatat sebagai
 *   "SENSOR:A0_HIGH;FLAG=<meter>" lalu motor terus berjalan tanpa mengubah
 *   posisi. Kalau A0 tak pernah terpicu, motor terus merayap pelan
 *   (speedMedium) sampai limit fisik A1 / E-STOP, lalu berhenti dan aplikasi
 *   membuka popup DENGAN tombol koreksi (ARRIVE:OFF_POINT). Tidak ada batas
 *   jarak rotasi 30/60 cm; rotasi bukan acuan berhenti.
 *   A0 tidak aktif saat homing (HOME/ZERO) dan jog ukur.
 *
 * ARAH GERAK (koordinat posisi skala-label; 0 TIDAK dipakai — titik paling
 * bawah yang dipakai adalah 4700 di limit A1 ujung bawah / "ZERO"):
 *   + (HIGH) = menuju ujung atas / HOME = posisi MEMBESAR (naik)
 *   - (LOW)  = menuju ZERO (limit bawah) = posisi MENGEcil (turun)
 *   (Catatan komisioning: jika arah motor terbalik pada fisiknya, cukup
 *   pertukarkan HIGH/LOW pada Move*ByRot / Move*_Init.)
 *
 * Setiap perintah gerak baru otomatis me-reset flag ESTOP.
 * Jalur Serial (9600 baud) tetap aktif untuk debugging.
 *
 * Perbedaan perilaku yang disengaja dari Basic_Test.ino:
 * 1) MoveMaju_Init / MoveMundur_Init / MoveKiri_Init (perintah + / - / x)
 *    menyelesaikan penuh sampai A1 terpicu lalu membalas HOME_DONE / ZERO_DONE,
 *    sehingga desktop app mendapat umpan balik selesai bergerak.
 * 2) Token akhir mode ukur memakai "UKUR_DONE" (bukan "OK") agar tidak
 *    tertukar dengan balasan ping "y" yang juga "OK".
 * 3) Dukungan sensor penanda meter A0 + pengunci kalibrasi ZERO
 *    (zeroDone) — ZERO cukup tanpa HOME.
 * 4) Validasi sensor nyata untuk HOME/ZERO (wajib LOW di awal gerak lalu HIGH
 *    saat bergerak) — lihat komentar "VALIDASI SENSOR NYATA".
 * ---------------------------------------------------------------------------
 */
#include <SPI.h>
#include <Ethernet.h>
#include <EthernetUdp.h>

// --- Konfigurasi jaringan (sesuaikan dengan LAN Anda) ---
byte mac[] = { 0xDE, 0xAD, 0xBE, 0xEF, 0xEE, 0xD1 };
IPAddress ip(192, 168, 1, 103);        // alamat firmware di LAN
IPAddress gateway(192, 168, 1, 1);
IPAddress subnet(255, 255, 255, 0);
unsigned int localPort = 8888;         // port UDP (cocok dengan default desktop app)
EthernetUDP Udp;
char packetBuffer[64];

// --- Konfigurasi motor (sama dengan Basic_Test.ino) ---
/// GEAR BOX 1:5, RADIUS = 15MM, KELILING = 47.1MM
#define dirPin 5
#define stepPin 4
#define limitPin A1
#define sensePin A0 // sensor penanda meter di rel (satu flag tiap meter, label 5-17 m); pola baca sama seperti A1
// --- Jenis sensor & mode pin (WAJIB dipilih satu, lalu kompilasi ulang) ---
//
// Nama makro ini menggambarkan mode LISTRIK, bukan peralatannya: keduanya
// hanya berbeda pada cara pin-nya diberi tegangan idle.
//
//   SENSOR_PULLDOWN_EXT - resistor 10k pull-down di luar board (pin->GND).
//      Yang menentukan idle adalah resistor itu, jadi pin WAJIB mode INPUT
//      (pull-up internal dimatikan; kalau menyala, dua pull-up bertumpuk dan
//      tegangan idle tidak lagi LOW sehingga A0 tidak pernah terbaca LOW).
//      Inilah konfigurasi unit lapangan ATG ini: boardnya sudah punya resistor
//      10k pull-down di luar, jadi SENSOR_PULLUP_INT tidak boleh dipakai.
//
//   SENSOR_PULLUP_INT - tidak ada resistor luar, jadi pin memakai pull-up
//      internal Arduino (INPUT_PULLUP). Idle = HIGH, terdeteksi = LOW. Hanya
//      benar untuk home bench / simulasi, bukan untuk unit lapangan.
//
// Kenapa defaultnya SENSOR_PULLDOWN_EXT (unit lapangan): dulu ada
// `#define SENSOR_BUTTON_PLUS5V` yang diam-diam aktif dengan mode yang SALAH,
// jadi firmware yang dikompilasi tanpa sengaja pun tetap berjalan — dan mode
// keliru berarti A0 tidak pernah membaca LOW sehingga motor berhenti meleset
// jauh dari plat tanpa alasan yang jelas. Default sekarang sengaja diarahkan ke
// mode unit lapangan yang benar + dicetak ke Serial saat boot, jadi tidak ada
// lagi mode tersembunyi yang salah. Kalau keduanya dipilih sekaligus, `#error`
// di bawah menghentikan compilation.
//
// Diuji dengan (arduino-cli 1.5.1 + core arduino:avr 1.8.8; tidak ada flag -S,
// jadi lewat build.extra_flags):
//   arduino-cli compile --fqbn arduino:avr:nano \
//     --build-property build.extra_flags=-DSENSOR_PULLDOWN_EXT Basic_Test_UDP/
//   arduino-cli compile --fqbn arduino:avr:nano \
//     --build-property build.extra_flags=-DSENSOR_PULLUP_INT Basic_Test_UDP/
//
// Catatan FQBN: `arduino:avr:nano` saja. Format bertitik seperti
// `arduino:avr/uno:nano:cpu=atmega328old` sudah ditolak arduino-cli 1.5.x
// dengan "invalid FQBN".
//
// Kalau `-D` tidak diteruskan ke sketch (mis. lewat Arduino IDE), blok di bawah
// OTOMATIS memakai SENSOR_PULLDOWN_EXT — konfigurasi unit lapangan ATG. Jadi
// sketch ini bisa langsung di-Upload dari Arduino IDE tanpa setelan tambahan.
//
// Untuk home bench / simulasi (tanpa resistor 10k luar) di Arduino IDE: beri
// komentar pada baris `#define SENSOR_PULLDOWN_EXT` di bawah, lalu tulis
// `#define SENSOR_PULLUP_INT` tepat di bawahnya.
//
// Di arduino-cli, tetap bisa dipaksa lewat -D (lihat contoh di atas) — nilai -D
// menang dan tidak ditimpa default di bawah.
#ifndef SENSOR_PULLDOWN_EXT
#ifndef SENSOR_PULLUP_INT
#define SENSOR_PULLDOWN_EXT // default: unit lapangan ATG (resistor 10k pull-down luar)
#endif
#endif

#if defined(SENSOR_PULLDOWN_EXT) && defined(SENSOR_PULLUP_INT)
#error "Pilih SATU saja dari SENSOR_PULLDOWN_EXT atau SENSOR_PULLUP_INT, jangan keduanya."
#endif

#ifdef SENSOR_PULLDOWN_EXT
#define SENSOR_PIN_MODE INPUT
#else
#define SENSOR_PIN_MODE INPUT_PULLUP
#endif
#define enaPin 6
#define stepsPerRevolution 1600 // sesuaikan dengan settingan SW1-SW3 pada modul motor driver
#define speedFast 30
#define speedMedium 200
#define speedSlow 500
#define speedSlow2 5000
// ATG-6.1 — jarak MERAYAP bila A0 belum terdeteksi saat jarak rotasi selesai.
// Motor TIDAK berhenti karena jarak rotasi. Setelah jarak perintah selesai,
// motor merayap pelan (speedMedium) terus sampai A0 HIGH di sekitar flag
// target. Rotasi hanya memberi tahu kapan kita mendekati/melewati target;
// pemicu berhenti tetap sensor A0.
//
// Tidak ada lagi batas 30/60 cm. Kalau A0 benar-benar mati atau plat hilang,
// pengaman terakhir adalah limit fisik A1 di ujung rel (dan E-STOP operator).
// Jendela di bawah hanya untuk memilih HIGH yang dianggap plat target:
//   - flag meter target / dalam ±80 mm dari target, ATAU
//   - HIGH pertama setelah target terlewati 10 cm.
// Jendela sengaja TIDAK lebar: plat tetangga berjarak 1 m, jadi jendela 90 cm
// bisa salah berhenti di plat sebelumnya saat offset kalibrasi 35 cm.
// Start plate dikecualikan: motor harus keluar dulu dari plat titik awal.
#define A0_TARGET_WINDOW_MM 80
#define A0_PASS_MARGIN_MM 100

// ATG-6.1 — jendela kedatangan dalam MILIMETER. Bukan acuan berhenti motor
// (acuan utamanya sensor A0, lihat checkA0Flag); dipakai sebagai acuan
// toleransi OK/OFF_POINT pelaporan & oleh harness uji logika.
#define STOP_TOLERANCE_MM 30      // 30 mm = 3,0 cm (batas bawah 20, batas atas 50)

// --- ATG-6.0 — KOREKSI JARAK MANUAL (maju/mundur saat motor meleset) ------
// Ketika motor berhenti meleset dari titik uji (ARRIVE:OFF_POINT), operator
// diberi pilihan ketiga selain "Isi Nilai" dan "Lewati Titik": menggeser
// pillar sedikit demi sedikit sampai masuk kembali ke dalam jendela toleransi.
//   * 1 klik tombol = KOREKSI_STEP_MM, dikirim sebagai '@+1' (maju) atau
//     '@-1' (mundur).
//   * Total mutlak dari posisi berhenti DIBATASI KOREKSI_BATAS_MM, memakai
//     jatah BERSAMA untuk kedua arah: maju 4 cm lalu mundur 2 cm = 6 cm.
//   * Batas ditegakkan DI SINI, di firmware — bukan di aplikasi. Aplikasi
//     hanya menampilkan sisa jatah dan mematikan tombol. Kalau aplikasi salah
//     hitung, motor tetap tidak akan bergerak melebihi 10 cm.
// Pencatatan memakai jarak yang BENAR-BENAR ditempuh, bukan nominal: kalau A0
// menghentikan motor di tengah koreksi (mis. pillar sudah sampai di atas plat),
// hanya mm yang benar-benar ditempuh yang dipotong dari jatah.
#define KOREKSI_STEP_MM 1         // 1 mm per klik (permintaan operator: gerakan halus)
#define KOREKSI_BATAS_MM 100      // 100 mm = 10,0 cm total mutlak per titik uji

// --- ATG-5.0 — ASAL SKALA POSISI (offset titik nol) -----------------------
// PENTING: posisi di seluruh firmware ini memakai SKALA-LABEL yang tertera di
// rel (5 m .. 17 m), BUKAN jarak fisik dari ujung rel. Rel fisiknya hanya
// ~13 m, sedangkan skala nominalnya 17 m. Hasil lapangan:
//   * limit A1 ujung bawah (ZERO) berada di belakang plat berlabel 5 m
//   * jarak ZERO -> plat label 5 m  = 300 mm (bukan 5000 mm)
//   * jarak antar plat berdekatan   = 1000 mm (sama dengan labelnya)
//   * panjang rel total             = ~13.000 mm
//   * plat label 17 m ada di 12.300 mm; sisa 0,7 m ke limit A1 ujung atas
// Maka saat motor berada di limit ZERO, koordinat SKALA-LABEL-nya bukan 0
// melainkan 5000 - 300 = 4700. Dengan begitu:
//   @5000 dari ZERO -> tempuh  300 mm  (plat pertama, benar-benar dekat)
//   @5000 -> @6000   -> tempuh 1000 mm  (sama seperti plat berikutnya)
//   @17000 dari ZERO -> tempuh 12.300 mm (plat terakhir)
// Semua logika stop/toleransi/sensor tetap memakai skala-label ini, jadi
// TIDAK ada lagi koreksi di dalam funkcinya.
// Untuk tuning di lapangan: ukur jarak ZERO -> plat 5 m dengan meteran, lalu
// ubah HANYA angka di bawah. Rumus: ZERO_ORIGIN_MM = 5000 - jarak_ukur_mm.
#define ZERO_ORIGIN_MM 4700       // koordinat skala-label saat di limit A1 ujung bawah
#define HOME_ORIGIN_MM 17700      // koordinat skala-label saat di limit A1 ujung atas
                                  // (13.000 mm fisik + 4.700 offset)
#define readyPin 7 // Green
#define warningPin 3 // Yellow
#define redPin 2 // Red
#define greenPin readyPin // alias: lampu hijau = pin 7 (nama asli: readyPin)

// Lampu status: merah = koneksi aplikasi (UDP) putus / belum pernah terhubung,
// hijau = terkoneksi & motor idle, kuning = motor sedang bergerak. Aplikasi
// desktop mengirim ping 'y' tiap 1,5 detik; kalau lebih dari
// CONNECT_TIMEOUT_MS tidak ada paket UDP sama sekali, koneksi dinyatakan putus.
#define CONNECT_TIMEOUT_MS 5000UL

int delayMotors = speedSlow;

float keliling = 19;
bool flagInit = false;
bool ukurIsMundur = false;
int posisi = 0;
float stepsPerMM;

// --- State tambahan untuk UDP & E-STOP ---
bool estopActive = false;
unsigned long cmdCounter = 0;

// --- State sensor penanda meter (A0) & pengunci kalibrasi bertingkat ---
bool homeDone = false;       // true setelah A1 terpicu di ujung HOME (posisi 17700)
bool zeroDone = false;       // true setelah A1 terpicu di ujung ZERO (<5 m)
int moveTargetMm = -1;       // target (mm) perintah @<mm> aktif; -1 = tidak ada stop via A0
// ATG-6.0: `float`, bukan `int`. Satu gerakan posisi besar hanya menganchor
// satu kali, jadi pembulatan ke bawah di sini tidak terasa. Koreksi jarak
// berbeda: anchor di-set ulang SETIAP KLIK, dan tiap klik hanya bergerak ~1 mm
// (84 langkah = 0,997 mm). Kalau anchor-nya integer, pembulatan ke bawah di
// anchor MEMBUANG hampir seluruh gerakan itu (0,997 mm dibulatkan jadi 0) —
// sepuluh klik bisa dilaporkan sebagai nol pergerakan, sehingga posisi yang
// ditampilkan ke operator sama sekali tidak mencerminkan kenyataan dan
// penanda DELTA di popup jadi tidak bisa dipercaya. Presisi pecahan mm di sini
// yang menjaga ketepatan itu.
float moveStartPosMM = 0.0f; // posisi (mm, pecahan) saat gerakan posisi dimulai
char moveDir = 'U';          // 'U' = posisi naik, 'D' = posisi turun
long moveSteps = 0;          // langkah step yang sudah ditempuh pada gerakan posisi aktif
bool sensorArrived = false;  // true = motor berhenti karena flag target (A0) terdeteksi
bool a0HighLogged = false;   // true = penekanan A0 sudah dilaporkan ke log (sekali per tekan)
bool a0MustLeaveStart = false; // true = jangan berhenti di plat titik awal
bool a0LeftStart = true;       // true = sudah keluar dari plat titik awal
// Posisi pillar SAAT A0 terpicu, TIDAK dibulatkan ke meter bulat (mm).
// ATG-5.0: `posisi` TIDAK lagi dibulatkan ke meter bulat. Sebelumnya nilai ini
// diisi dari meter bulat (flagMeter * 1000) sehingga error pembulatan
// terakumulasi ke perintah berikutnya: satu penolakan 0,4 m saja sudah membuat
// perhitungan jarak perintah berikutnya salah, lalu motor berhenti/meleset lagi.
// Sekarang `posisi` selalu disalin dari hitungan ROTASI (presisi 0,012 mm).
long a0ApproxMM = -1;

// --- ATG-6.1: vonis kedatangan (sensor A0 sebagai acuan) ----------------
// Keberhasilan sebuah titik ditentukan SATU hal: sensor A0 HIGH pada plat
// target. Rotasi hanya indikator kapan target didekati/dilewati; rotasi BUKAN
// pemicu berhenti. Plat titik awal dikecualikan sampai A0 sempat LOW.
// Kalau A0 tak pernah terpicu, motor terus merayap sampai limit A1 / E-STOP,
// lalu berhenti dan melaporkan OFF_POINT.
// Hasilnya dilaporkan ke aplikasi sebagai status "melewati titik" supaya
// operator memutuskan sendiri mau mengisikan nilai atau melewati titiknya.
bool sensorConfirmed = false;  // true = A0 HIGH di flag titik uji (sensor sah)
// (actualStopMM / arrivalDeltaMM tidak disimpan: kedua angka itu sudah ikut
//  terkirim di pesan ARRIVE:, jadi tidak perlu state tambahan.)

// --- ATG-6.0 — jatah koreksi jarak untuk titik uji yang sedang berjalan ----
// Di-reset ke 0 pada setiap perintah posisi baru (@<mm>, termasuk '@0' = ZERO)
// dan setiap selesai kalibrasi HOME/ZERO. Jadi jatahnya selalu milik SATU titik
// uji dan tidak pernah menumpuk ke titik berikutnya.
long koreksiTerpakaiMm = 0;
// ATG-6.1: hanya untuk geser Uji Diskriminasi ('!+<mm>' / '!-<mm>'). Saat
// operator menggeser dari atas plat target, A0 memang masih HIGH. Tanpa bypass
// ini checkA0Flag() langsung menganggap motor sudah sampai dan menghentikannya
// setelah satu langkah. Gerbang A0 normal TIDAK berubah.
bool koreksiBebasA0 = false;

// ATG-6.0: posisi presisi (pecahan mm) dari hitungan rotasi terakhir. `posisi`
// hanya menyimpan hasil pemotongan ke bawah, jadi tidak boleh dipakai sebagai
// anchor koreksi (lihat catatan pada moveStartPosMM di atas). Selalu ditulis
// bersamaan lewat setPosisi() supaya keduanya tidak bisa melenceng.
float posisiPresisiMm = -1.0f;

// ATG-6.0 — pengaman: satu gerakan posisi sudah berlangsung. Paket koreksi
// yang kebetulan tiba di tengah gerakan (serviceEvents() dipanggil dari dalam
// loop gerak) HARUS ditolak — kalau tidak, moveSteps/moveStartPosMM ditulis
// ulang di tengah jalan dan hitungan posisi gerakan yang sedang berjalan jadi
// rusak.
bool posisiBergerak = false;

// millis() saat paket UDP terakhir diterima (dipakai lampu status koneksi).
// 0 = belum pernah ada paket → berarti "belum terkoneksi" sejak boot.
unsigned long lastUdpMs = 0;

// ATG-6.0: satu-satunya cara sah mengubah posisi. Menulis `posisi` langsung
// akan meninggalkan anchor presisi tertinggal, dan koreksi berikutnya lalu
// menghitung jaraknya dari angka yang sudah melenceng.
void setPosisi(long mm) {
  posisi = mm;
  posisiPresisiMm = (float)mm;
}

// Akumulator input per sumber (Serial & UDP terpisah agar tidak saling ganggu)
String inputSerial = "";
bool serialReqPos = false;
String inputUdp = "";
bool udpReqPos = false;

enum CmdSource { SRC_NONE, SRC_SERIAL, SRC_UDP };
CmdSource lastSource = SRC_NONE;

// ---------------------------------------------------------------------------
// Respons: kirim ke sumber perintah terakhir (Serial untuk debug, UDP untuk app)
// ---------------------------------------------------------------------------
void respond(const String &s) {
  if (lastSource == SRC_UDP) {
    Udp.beginPacket(Udp.remoteIP(), Udp.remotePort());
    Udp.print(s);
    Udp.endPacket();
  } else {
    Serial.print(s);
  }
}

// ---------------------------------------------------------------------------
// Servis event Serial + UDP (dipanggil dari loop() dan dari dalam loop gerak
// agar E-STOP / heartbeat tetap diproses saat motor sedang bergerak)
// ---------------------------------------------------------------------------
void serviceEvents();

void setup() {
  Serial.begin(9600);
  Ethernet.begin(mac, ip, gateway, subnet);
  if (Ethernet.hardwareStatus() == EthernetNoHardware) {
    Serial.println("Ethernet shield was not found. Sorry, can't run without hardware. :(");
    while (true) { delay(1); }
  }
  if (Ethernet.linkStatus() == LinkOFF) {
    Serial.println("Ethernet cable is not connected.");
  }

  Udp.begin(localPort);

  pinMode(stepPin, OUTPUT);
  pinMode(dirPin, OUTPUT);
  pinMode(enaPin, OUTPUT);
  pinMode(readyPin, OUTPUT);
  pinMode(warningPin, OUTPUT);
  pinMode(redPin, OUTPUT);
  digitalWrite(readyPin, HIGH);
  digitalWrite(warningPin, HIGH);
  digitalWrite(redPin, HIGH);
  delay(500);
  digitalWrite(readyPin, LOW);
  digitalWrite(warningPin, LOW);
  digitalWrite(redPin, LOW);
  delay(500);
  digitalWrite(readyPin, HIGH);
  pinMode(limitPin, SENSOR_PIN_MODE);
  pinMode(sensePin, SENSOR_PIN_MODE);
  Serial.println("Motor Ready");
#ifdef SENSOR_PULLDOWN_EXT
  Serial.println("Mode sensor: SENSOR_PULLDOWN_EXT (INPUT) - unit lapangan ATG");
#else
  Serial.println("Mode sensor: SENSOR_PULLUP_INT (INPUT_PULLUP) - home bench/simulasi");
#endif
  stepsPerMM = (float)stepsPerRevolution / keliling;

  Serial.print("UDP server at ");
  Serial.println(Ethernet.localIP());
}

float findMod(float a, float b) {
  float mod;
  if (a < 0) mod = -a; else mod = a;
  if (b < 0) b = -b;
  while (mod >= b) mod = mod - b;
  if (a < 0) return -mod;
  return mod;
}

// Sensor penanda meter (A0): mendeteksi motor melewati flag tiap meter di rel
// (pola baca persis seperti A1: INPUT, HIGH = ditekan/di atas flag).
//  - SELALU melaporkan ke log UDP setiap A0 terbaca HIGH (sekali per penekanan),
//    sehingga operator melihat bukti "sensor di titik itu & HIGH" di Log UDP.
//  - Mengembalikan true bila meter flag == target perintah @<mm> (motor harus
//    berhenti di titik yang dicentang operator). Hanya aktif pada gerakan
//    posisi naik/turun setelah kalibrasi (moveTargetMm > 0).
bool checkA0Flag() {
  if (moveTargetMm <= 0) return false;             // bukan gerakan posisi aktif
  // Geser Uji Diskriminasi harus menempuh jarak yang diminta operator. A0 yang
  // masih HIGH di plat awal tidak boleh menghentikannya di langkah pertama.
  if (koreksiBebasA0) return false;

  float approx = moveStartPosMM +
                 (moveDir == 'U' ? (moveSteps / stepsPerMM) : -(moveSteps / stepsPerMM));
  int flagMeter = (approx > 0) ? (int)((approx + 500.0) / 1000.0)
                               : (int)((approx - 500.0) / 1000.0);
  int targetMeter = (moveTargetMm + 500) / 1000;   // target 6000 -> meter 6
  long distToTarget = (long)approx - (long)moveTargetMm;
  if (distToTarget < 0) distToTarget = -distToTarget;

  // Jendela target hanya indikator; yang berhenti tetap A0 HIGH.
  // Jendela kecil (±8 cm) plus flag meter target. Offset lebih besar ditangani
  // oleh passedTarget di bawah, bukan dengan memperlebar jendela — jendela
  // lebar bisa menangkap plat tetangga.
  bool inTargetWindow = (distToTarget <= A0_TARGET_WINDOW_MM);
  bool passedTarget =
      (moveDir == 'U') ? (approx >= (float)moveTargetMm + A0_PASS_MARGIN_MM)
                       : (approx <= (float)moveTargetMm - A0_PASS_MARGIN_MM);
  bool atTargetFlag = (flagMeter == targetMeter) || inTargetWindow || passedTarget;

  if (digitalRead(sensePin) != 1) {
    a0HighLogged = false;
    a0LeftStart = true;   // sudah keluar dari plat titik awal (atau memang low)
    return false;         // belum di atas flag
  }

  // Lapor ke UDP: sensor A0 sekarang HIGH di titik itu (sekali per penekanan)
  if (!a0HighLogged) {
    a0HighLogged = true;
    respond("SENSOR:A0_HIGH;FLAG=" + String(flagMeter) + ";POS=" + String((long)approx) +
            ";TGT=" + String(targetMeter));
  }

  // --- ATG-6.1: GERBANG BERHENTI BERBASIS SENSOR (A0) -----------------------
  // Motor berhenti BEGITU A0 HIGH pada plat target, baik naik maupun turun.
  // Rotasi hanya indikator kapan target didekati/dilewati; rotasi bukan acuan
  // berhenti. Tidak ada mode tunggu A0 LOW dan tidak ada batas jarak 30/60 cm.
  //
  // Plat titik awal dikecualikan: kalau motor masih di plat awal, A0 HIGH itu
  // bukan bukti sampai target. Motor harus sempat membaca LOW dulu. Ini
  // mencegah berhenti seketika karena plat start masih HIGH.
  if (a0MustLeaveStart && !a0LeftStart) {
    return false;
  }

  // Kalau A0 HIGH masih jauh sebelum target, abaikan (plat yang dilewati).
  // Setelah target terlewati 10 cm, HIGH pertama diterima: ini yang membuat
  // offset besar di lapangan tetap berhenti di sensor, bukan di batas rotasi.
  a0ApproxMM = (long)approx;
  if (!atTargetFlag) {
    return false;
  }

  // A0 HIGH pada target -> stop, sensor terkonfirmasi
  sensorConfirmed = true;
  return true;
}

// ===========================================================================
// LOOP GERAK (sama dengan Basic_Test.ino, ditambah cek ESTOP + serviceEvents)
// ===========================================================================

// Batas langkah pengaman untuk gerakan kalibrasi HOME/ZERO (≈ 19 m cadangan;
// mencegah motor lari terus bila sensor macet tak pernah kembali LOW).
#define MAX_CALIB_STEPS 1600000UL

// A1 dipakai BERSAMA oleh plat HOME dan plat ZERO (satu pin). Kalau saat gerak
// dimulai A1 sudah HIGH, kita sedang menempel di salah satu plat ujung — HIGH
// itu BUKAN bukti "sampai". Kalau A1 tetap HIGH terus padahal motor diperintah
// menjauh sejauh CALIB_PINNED_STEPS, berarti kita memang sudah MENTOK di plat
// tujuan (mis. HOME ditekan saat sudah di HOME, atau alat baru nyala tepat di
// ujung). 25.000 langkah ≈ 297 mm pada ± 84,2 langkah/mm — cukup jauh melebihi
// lebar plat pemicu mana pun. INI YANG PERLU DISETEL kalau lebar plat > 297 mm.
#define CALIB_PINNED_STEPS 25000UL

// Kalibrasi HOME/ZERO dengan VALIDASI SENSOR NYATA (satu pin A1 untuk dua ujung):
//   - A1 HIGH = kereta sedang menempel di salah satu plat ujung (HOME atau ZERO).
//     Karena satu pin dipakai BERSAMA, saat gerak dimulai A1 HIGH berarti kita
//     SEDANG di salah satu plat ujung — bukan bukti sudah sampai tujuan. Fungsi
//     menunggu A1 LOW (lepas) dulu, baru menerima HIGH berikutnya sebagai plat
//     tujuan. Inilah perbaikan bug "ZERO tidak bergerak": setelah HOME, kereta
//     masih menempel plat HOME (A1 tetap HIGH) sehingga ZERO dulu langsung break.
//   - Pengaman: bila A1 tidak pernah lepas-lalu-terpicu sampai MAX_CALIB_STEPS
//     (~19 m), motor E-STOP dan fungsi mengembalikan false sehingga
//     HOME_DONE/ZERO_DONE tidak dikirim (tombol ZERO tetap terkunci).
//   - Kalau A1 HIGH terus (tidak pernah lepas) sampai CALIB_PINNED_STEPS, motor
//     dianggap mentok di plat tujuan → dianggap sampai (lihat CALIB_PINNED_STEPS).
//   - CATATAN UJI BANGKU (tombol simulasi): tombol harus dilepas dulu (idle LOW)
//     sebelum ditekan; menahan tombol dari awal gerak sekarang TIDAK dihitung.
//   - SPEED (permintaan operator): kalibrasi dipercepat dari speedSlow (500 µs,
//     ±11,6 mm/s) ke speedFast (30 µs, ±150 mm/s) — 13 m turun dari ±18,7
//     menit jadi ±1,5 menit. speedFast dipilih karena profil ramp-nya SAMA
//     dengan MoveKiriByRot()/MoveKananByRot() yang sudah terbukti di lapangan
//     untuk gerakan posisi. Acuan posisi TIDAK berubah: diset dari limit
//     switch (HOME_ORIGIN_MM / ZERO_ORIGIN_MM), bukan dari hitungan langkah,
//     jadi langkah terlewat saat ramp tidak merusak acuan kalibrasi.
bool runCalibUntilDetect(int dirLevel) {
  delayMotors = speedSlow;
  digitalWrite(dirPin, dirLevel);
  unsigned long stepsDone = 0;
  // A1 dipakai bersama oleh plat HOME dan plat ZERO (lihat CALIB_PINNED_STEPS).
  // Kalau sudah HIGH saat mulai, kita sedang menempel di salah satu plat ujung,
  // jadi HIGH itu belum boleh dianggap "sampai". Tunggu lepas dulu (A1 LOW),
  // baru HIGH berikutnya dihitung sebagai plat tujuan.
  bool sudahLepas = (digitalRead(limitPin) == 0);
  for (;;) {
    if (estopActive) return false;
    // Ramp: speedSlow (500 µs) -> speedFast (30 µs), 1 µs tiap 30 langkah
    // = 470 langkah turun x 30 = 14.100 langkah (±167 mm) — parameter yang
    // sama dengan MoveKiriByRot()/MoveKananByRot(). Sesudah itu ngebut penuh
    // sampai sensor A1 terpicu. Tanpa ramp, motor start langsung di 30 µs
    // bisa tersendat lalu berdengung di tempat sampai MAX_CALIB_STEPS.
    if ((stepsDone % 30 == 0) && (delayMotors > speedFast)) delayMotors--;
    digitalWrite(stepPin, HIGH);
    digitalWrite(warningPin, HIGH); // LED kuning: motor bergerak (hijau mati)
    digitalWrite(greenPin, LOW);
    delayMicroseconds(delayMotors);
    if (digitalRead(limitPin) == 1) { if (sudahLepas) break; } else sudahLepas = true;
    digitalWrite(stepPin, LOW);
    digitalWrite(warningPin, LOW);
    delayMicroseconds(delayMotors);
    if (digitalRead(limitPin) == 1) { if (sudahLepas) break; } else sudahLepas = true;
    // A1 HIGH terus padahal motor sudah diperintah menjauh cukup jauh → mentok
    // di plat tujuan (mis. HOME ditekan saat sudah di HOME, atau power-on tepat
    // menempel plat HOME). Nyatakan sampai, jangan E-STOP.
    if (!sudahLepas && stepsDone > CALIB_PINNED_STEPS) return true;
    if (++stepsDone > MAX_CALIB_STEPS) { estopActive = true; return false; }
    if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
  }
  return true; // A1 terpicu selama bergerak (HOME/ZERO sah)
}

// HOME: menuju 17 m. Kalau sudah di plat HOME dan belum bergerak sejak
// kalibrasi terakhir (posisi acuan persis), jangan jalan keluar-masuk plat
// (motor berdengung menahan ujung) — langsung nyatakan sampai.
bool MoveMaju_Init() {
  if (homeDone && posisi == HOME_ORIGIN_MM && digitalRead(limitPin) == 1) return true;
  return runCalibUntilDetect(HIGH);
}
// ZERO: menuju <5 m. Idem untuk kasus sudah menempel plat ZERO.
bool MoveMundur_Init() {
  if (zeroDone && posisi == ZERO_ORIGIN_MM && digitalRead(limitPin) == 1) return true;
  return runCalibUntilDetect(LOW);
}
bool MoveKiri_Init() { return MoveMaju_Init(); } // READY ('x'): sama dgn HOME

void MoveKiriByRot(int rotation) {
  bool flagInc = true;
  delayMotors = speedSlow;
  digitalWrite(dirPin, HIGH); // HIGH - putar searah jarum jam
  if (rotation > 2) {
    for (int j = 0; j < rotation; j++) {
      if (estopActive || sensorArrived) break;
      if (j == (rotation - 1)) flagInc = false;
      for (int i = 0; i < stepsPerRevolution; i++) {
        if (estopActive || sensorArrived) break;
        if ((i % 30 == 0) && flagInc) delayMotors = delayMotors - 1;
        if ((i % 40 == 0) && !flagInc) delayMotors = delayMotors + 1;
        if (delayMotors < speedFast) delayMotors = speedFast;
        if (delayMotors > speedSlow) delayMotors = speedSlow;
        digitalWrite(stepPin, HIGH);
        digitalWrite(warningPin, HIGH);
        digitalWrite(greenPin, LOW);
        delayMicroseconds(delayMotors);
        digitalWrite(stepPin, LOW);
        digitalWrite(warningPin, LOW);
        delayMicroseconds(delayMotors);
        moveSteps++;
        if (checkA0Flag()) { sensorArrived = true; break; }
        if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
      }
    }
  } else {
    for (int j = 0; j < rotation; j++) {
      if (estopActive || sensorArrived) break;
      for (int i = 0; i < stepsPerRevolution; i++) {
        if (estopActive || sensorArrived) break;
        digitalWrite(stepPin, HIGH);
        digitalWrite(warningPin, HIGH);
        digitalWrite(greenPin, LOW);
        delayMicroseconds(delayMotors);
        digitalWrite(stepPin, LOW);
        digitalWrite(warningPin, LOW);
        delayMicroseconds(delayMotors);
        moveSteps++;
        if (checkA0Flag()) { sensorArrived = true; break; }
        if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
      }
    }
  }
}

void MoveKiriByMM(int pos) {
  int rotation, sisa;
  rotation = pos / keliling;
  if (rotation < 1 || rotation > 2) delayMotors = speedSlow;
  else delayMotors = speedMedium;
  MoveKiriByRot(rotation);
  if (sensorArrived) return; // berhenti karena flag penanda (A0) == target
  sisa = (int)(findMod(pos, keliling) * stepsPerMM);
  delayMotors = speedSlow;
  for (int i = 0; i < sisa; i++) {
    if (estopActive || sensorArrived) break;
    digitalWrite(stepPin, HIGH);
    digitalWrite(warningPin, HIGH);
    digitalWrite(greenPin, LOW);
    delayMicroseconds(delayMotors);
    digitalWrite(stepPin, LOW);
    digitalWrite(warningPin, LOW);
    delayMicroseconds(delayMotors);
    moveSteps++;
    if (checkA0Flag()) { sensorArrived = true; break; }
    if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
  }
}

void MoveKananByRot(int rotation) {
  bool flagInc = true;
  delayMotors = speedSlow;
  digitalWrite(dirPin, LOW); // LOW - putar berlawanan jarum jam
  if (rotation > 2) {
    for (int j = 0; j < rotation; j++) {
      if (estopActive || sensorArrived) break;
      if (j == (rotation - 1)) flagInc = false;
      for (int i = 0; i < stepsPerRevolution; i++) {
        if (estopActive || sensorArrived) break;
        if ((i % 30 == 0) && flagInc) delayMotors = delayMotors - 1;
        if ((i % 40 == 0) && !flagInc) delayMotors = delayMotors + 1;
        if (delayMotors < speedFast) delayMotors = speedFast;
        if (delayMotors > speedSlow) delayMotors = speedSlow;
        digitalWrite(stepPin, HIGH);
        digitalWrite(warningPin, HIGH);
        digitalWrite(greenPin, LOW);
        delayMicroseconds(delayMotors);
        digitalWrite(stepPin, LOW);
        digitalWrite(warningPin, LOW);
        delayMicroseconds(delayMotors);
        moveSteps++;
        if (checkA0Flag()) { sensorArrived = true; break; }
        if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
      }
    }
  } else {
    for (int j = 0; j < rotation; j++) {
      if (estopActive || sensorArrived) break;
      for (int i = 0; i < stepsPerRevolution; i++) {
        if (estopActive || sensorArrived) break;
        digitalWrite(stepPin, HIGH);
        digitalWrite(warningPin, HIGH);
        digitalWrite(greenPin, LOW);
        delayMicroseconds(delayMotors);
        digitalWrite(stepPin, LOW);
        digitalWrite(warningPin, LOW);
        delayMicroseconds(delayMotors);
        moveSteps++;
        if (checkA0Flag()) { sensorArrived = true; break; }
        if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
      }
    }
  }
}

void MoveKananByMM(int pos) {
  int rotation, sisa;
  rotation = pos / keliling;
  if (rotation < 1 || rotation > 2) delayMotors = speedSlow;
  else delayMotors = speedMedium;
  MoveKananByRot(rotation);
  if (sensorArrived) return; // berhenti karena flag penanda (A0) == target
  sisa = (int)(findMod(pos, keliling) * stepsPerMM);
  delayMotors = speedSlow;
  for (int i = 0; i < sisa; i++) {
    if (estopActive || sensorArrived) break;
    digitalWrite(stepPin, HIGH);
    digitalWrite(warningPin, HIGH);
    digitalWrite(greenPin, LOW);
    delayMicroseconds(delayMotors);
    digitalWrite(stepPin, LOW);
    digitalWrite(warningPin, LOW);
    delayMicroseconds(delayMotors);
    moveSteps++;
    if (checkA0Flag()) { sensorArrived = true; break; }
    if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
  }
}

// --- ATG-5.0: posisi terkini dari ROTASI (presisi mm) ---------------------
// Satu-satunya sumber kebenaran posisi. Tidak ada pembulatan ke meter bulat,
// sehingga error tidak pernah terakumulasi ke perintah berikutnya.
float currentPosMM() {
  return moveStartPosMM +
         (moveDir == 'U' ? (moveSteps / stepsPerMM) : -(moveSteps / stepsPerMM));
}

// --- ATG-6.0: merayap pelan bila sensor A0 belum mendeteksi plat ----------
// Skenario lapangan: motor sudah menempuh jarak rotasi target, tapi A0 belum
// HIGH — plat fisik bisa lebih jauh dari hitungan rotasi (drift lapangan)
// atau sensor belum tepat di atas plat. Motor TIDAK boleh berhenti buta di
// hitungan rotasi: ia merayap pelan (speedMedium) terus sampai A0 HIGH pada
// plat target (ARRIVE:OK). Kalau A0 benar-benar mati/plat hilang, motor baru
// berhenti di limit fisik A1 atau E-STOP (ARRIVE:OFF_POINT -> tombol koreksi).
//
// ATG-6.1: TIDAK ADA batas jarak rotasi di sini. Motor terus merayap sampai
// A0 HIGH pada plat target. Kalau A0/plat benar-benar tidak ada, pengaman
// terakhir adalah limit fisik A1 di ujung rel (atau E-STOP operator), bukan
// hitungan rotasi. Ini yang diminta operator: rotasi hanya indikator, sensor
// yang menghentikan motor.
//
// Arah stepper sudah diset oleh MoveKiriByMM/MoveKananByMM sebelumnya, jadi di
// sini tidak perlu mengatur dirPin lagi: gerak lanjut arah yang sedang berjalan.
void MoveOvershootIfNeeded() {
  if (sensorArrived) return;                 // A0 sudah mengonfirmasi, tak perlu
  if (estopActive) return;
  if (moveTargetMm <= 0) return;

  delayMotors = speedMedium;
  while (!estopActive && !sensorArrived) {
    // Pengaman fisik: limit A1 di ujung rel. Bukan acuan rotasi.
    if (digitalRead(limitPin) == 1) break;
    digitalWrite(stepPin, HIGH);
    digitalWrite(warningPin, HIGH);
    digitalWrite(greenPin, LOW);
    delayMicroseconds(delayMotors);
    digitalWrite(stepPin, LOW);
    digitalWrite(warningPin, LOW);
    delayMotors = speedMedium;
    moveSteps++;
    // Kalau A0 menyala di plat target selama merayap ini, checkA0Flag()
    // mengembalikan true dan sensorConfirmed=true — berhenti sebagai
    // kedatangan yang sah.
    if (checkA0Flag()) { sensorArrived = true; break; }
    if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
  }
}

void UjiKananByMM(int pos) {
  int rotation, sisa;
  rotation = pos / keliling;
  sisa = (int)(findMod(pos, keliling) * stepsPerMM);
  digitalWrite(dirPin, LOW); // LOW - putar berlawanan jarum jam
  delayMotors = speedSlow2;
  for (int i = 0; i < sisa; i++) {
    if (estopActive) break;
    digitalWrite(stepPin, HIGH);
    digitalWrite(warningPin, HIGH);
    digitalWrite(greenPin, LOW);
    delayMicroseconds(delayMotors);
    digitalWrite(stepPin, LOW);
    digitalWrite(warningPin, LOW);
    delayMicroseconds(delayMotors);
    if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
  }
}

void UjiKiriByMM(int pos) {
  int rotation, sisa;
  rotation = pos / keliling;
  sisa = (int)(findMod(pos, keliling) * stepsPerMM);
  digitalWrite(dirPin, HIGH); // HIGH - putar searah jarum jam
  delayMotors = speedSlow2;
  for (int i = 0; i < sisa; i++) {
    if (estopActive) break;
    digitalWrite(stepPin, HIGH);
    digitalWrite(warningPin, HIGH); // LED kuning: motor bergerak (hijau mati)
    digitalWrite(greenPin, LOW);
    delayMicroseconds(delayMotors);
    digitalWrite(stepPin, LOW);
    digitalWrite(warningPin, LOW);
    delayMicroseconds(delayMotors);
    if ((cmdCounter++ & 0x3F) == 0) serviceEvents();
  }
}

void MoveUkurMaju() {
  delay(1000);
  respond("ACK");
  UjiKananByMM(10);
  delay(1000);
  UjiKiriByMM(10);
  delay(1000);
  respond("UKUR_DONE");
}

void MoveUkurMundur() {
  delay(1000);
  respond("ACK");
  UjiKiriByMM(10);
  delay(1000);
  UjiKananByMM(10);
  delay(1000);
  respond("UKUR_DONE");
}

// ===========================================================================
// PENANGANAN PERINTAH
// ===========================================================================

// Perintah posisi absolut (berasal dari serial '@..\r' atau paket UDP '@..')
void handlePositionValue(int value) {
  // ATG-6.0: titik uji baru = sesi koreksi baru. Jatah 10 cm tidak boleh
  // dibawa ke titik berikutnya, jadi di-reset di sini, sebelum cabang apa pun.
  koreksiTerpakaiMm = 0;
  if (value == 0) { // @0 = kalibrasi ZERO: ke limit A1 di ujung sebelum 5 m
    if (!MoveMundur_Init()) return;          // terpotong E-STOP sebelum limit
    setPosisi(ZERO_ORIGIN_MM);                 // bukan 0 — skala-label, lihat define di atas
    zeroDone = true;
    respond("ZERO_DONE");
  } else {
    // Pengunci kalibrasi: pergerakan posisi (@<mm>) hanya boleh setelah
    // ZERO_DONE (ujung <5 m). HOME tidak lagi diwajibkan di depan.
    if (!zeroDone) { respond("NOT_ZEROED"); return; }

    // Snap before setting target/move state
    // Snap before computing move state
    moveTargetMm = value;      // aktifkan sensor penanda meter (A0)
    sensorArrived = false;
    // ATG-5.0: reset state vonis kedatangan untuk gerakan ini.
    sensorConfirmed = false;
    a0ApproxMM = -1;
    a0HighLogged = false;
    moveSteps = 0;
    moveStartPosMM = posisi;
    moveDir = (value > posisi) ? 'U' : 'D';
    // Jangan berhenti di plat titik awal. Motor harus keluar dulu dari plat
    // start (A0 LOW) sebelum HIGH berikutnya boleh mengonfirmasi target.
    // Ambang 120 mm: gerakan kecil di plat yang sama (mis. 10.060 -> 10.000)
    // tidak perlu menunggu LOW; gerakan antar-titik (>=300 mm) selalu perlu.
    // Ini juga menutup kasus drift besar: plat 15 bisa terbaca sebagai meter 14
    // oleh rotasi, jadi syarat "beda meter" saja tidak cukup.
    long startDelta = value - (long)posisi;
    if (startDelta < 0) startDelta = -startDelta;
    a0MustLeaveStart = (startDelta > 120);
    a0LeftStart = !a0MustLeaveStart;
    // Naik (nilai target > posisi) = arah yang sama dengan HOME ('+' / HIGH,
    // menuju 17 m) ✓. Turun = arah ZERO ('-' / LOW, menuju <5 m).
    posisiBergerak = true;   // ATG-6.0: tolak paket koreksi selama motor bergerak
    if (value > posisi) MoveKiriByMM(value - posisi);
    else if (value < posisi) MoveKananByMM(posisi - value);
    else {
      // Sudah berada tepat di posisi target → tanpa gerak. Tetap laporkan
      // kedatangan agar aplikasi membuka popup (operator tetap mengisikan nilai).
      posisiBergerak = false;
      moveTargetMm = -1;
      sensorConfirmed = false;
      respond("ARRIVE:OK;POS=" + String((long)value) + ";TARGET=" + String(value) + ";DELTA=0");
      respond("POS_DONE:" + String(value));
      return;
    }

    // ATG-6.0: kalau A0 tidak mengonfirmasi selama gerak utama, motor merayap
    // pelan (MoveOvershootIfNeeded) terus sampai A0 HIGH di plat target atau
    // limit A1/E-STOP. Tidak ada batas jarak rotasi. Sisi stepper SUDAH diset
    // oleh MoveKiriByMM/MoveKananByMM, dan moveDir masih 'U'/'D' sehingga
    // hitungan rotasi tetap benar.
    MoveOvershootIfNeeded();
    posisiBergerak = false;

    // Posisi akhir dari ROTASI (bukan meter bulat). Ini yang jadi acuan
    // perintah berikutnya, jadi error tidak pernah terakumulasi.
    long finalPos = (long)currentPosMM();
    setPosisi(finalPos);
    long delta = finalPos - (long)value;   // bertanda: + berarti lewat/lewat target

    if (sensorConfirmed) {
      // Kondisi 1 (ideal): A0 HIGH di flag target — sensor jadi acuan berhenti
      // (ATG-6.1). SENDP=<mm> memberi bukti posisi tepat saat A0 terpicu, jadi
      // operator bisa membandingkannya sendiri dengan POS=<mm> posisi akhir.
      respond("ARRIVE:OK;POS=" + String(finalPos) + ";TARGET=" + String(value) +
              ";DELTA=" + String(delta) + ";SENDP=" + String(a0ApproxMM));
    } else {
      // Kondisi 2: A0 tidak mengonfirmasi (plat terlewat / sensor gagal / tombol
      // ditekan jauh dari target). Motor sudah berhenti di posisi sebenarnya dan
      // popup WAJIB tampil dengan peringatan — operator yang memutuskan mau
      // mengisikan nilai atau melewati titiknya.
      respond("ARRIVE:OFF_POINT;POS=" + String(finalPos) + ";TARGET=" + String(value) +
              ";DELTA=" + String(delta) + ";SENSOR=FAIL");
    }
    // POS_DONE TETAP POLOS ("POS_DONE:<mm>") supaya versi aplikasi lama yang
    // parsing dengan Number(p.substring(9)) tidak jadi NaN dan tidak macet.
    // Aplikasi baru membaca ARRIVE: untuk tahu meleset atau tidak.
    respond("POS_DONE:" + String(value));
  }
}

// ===========================================================================
// ATG-6.0 — KOREKSI JARAK MANUAL
// ===========================================================================
// Hasil koreksi dilaporkan dalam SATU pesan mandiri "KOREKSI:...". Dua
// keputusan penting yang sengaja:
//
// 1. TIDAK memakai awalan "ARRIVE:". Kalau iya, laporan koreksi menduduki
//    ref kedatangan di aplikasi dan bisa tertinggal sampai POS_DONE titik
//    BERIKUTNYA memakainya — peringatan meleset dari titik yang lalu akan
//    muncul di titik yang sekarang.
// 2. TIDAK mengirim POS_DONE. POS_DONE itulah yang membuka popup dan
//    memajukan sekuens. Mengirimnya lagi saat koreksi akan membuat popup
//    terbuka ulang dan motor melompat ke titik berikutnya, padahal operator
//    masih sedang mengoreksi posisi di titik ini.
//
// Sesi koreksi dimiliki aplikasi: aplikasi hanya mengirim koreksi saat popup
// OFF_POINT terbuka, dan berhenti mengirim begitu popup ditutup.

long koreksiSisaMm() {
  long sisa = KOREKSI_BATAS_MM - koreksiTerpakaiMm;
  return (sisa < 0) ? 0 : sisa;
}

// Penolakan: motor TIDAK digerakkan sama sekali. Aplikasi tetap diberi tahu
// sisa jatah supaya tombol bisa langsung dimatikan tanpa menebak.
void respondKoreksiTolak(const String &alasan) {
  respond("KOREKSI:" + alasan + ";USED=" + String(koreksiTerpakaiMm) +
          ";LEFT=" + String(koreksiSisaMm()));
}

void respondKoreksiSelesai(const String &status, long posMm, long deltaMm) {
  respond("KOREKSI:" + status + ";POS=" + String(posMm) + ";TARGET=" +
          String((long)moveTargetMm) + ";DELTA=" + String(deltaMm) + ";USED=" +
          String(koreksiTerpakaiMm) + ";LEFT=" + String(koreksiSisaMm()));
}

// stepMm > 0 = maju (posisi bertambah, arah HOME / 17 m)
// stepMm < 0 = mundur (posisi berkurang, arah ZERO / 4,7 m)
void handleKoreksi(int stepMm, bool abaikanJatah = false, bool abaikanGerbangA0 = false) {
  if (!zeroDone) { respondKoreksiTolak("NOT_ZEROED"); return; }
  // '@+' / '@-' tanpa angka di belakangnya menghasilkan langkah 0. Tolak —
  // kalau tidak, arah akan terambil sebagai mundur dan motor digerakkan 0 mm
  // tanpa alasan.
  if (stepMm == 0) { respondKoreksiTolak("BAD_STEP"); return; }
  // Paket koreksi yang tiba di tengah gerakan posisi lain (serviceEvents()
  // dipanggil dari dalam loop gerak) harus ditolak — kalau diterima,
  // moveSteps/moveStartPosMM ditulis ulang di tengah jalan dan hitungan
  // posisi gerakan yang sedang berjalan jadi rusak.
  if (posisiBergerak) { respondKoreksiTolak("BUSY"); return; }
  // Perintah gerak baru me-reset E-STOP, supaya operator bisa langsung
  // melanjutkan setelah menekan E-STOP.
  estopActive = false;

  int arah = (stepMm > 0) ? 1 : -1;
  int jarak = (stepMm > 0) ? stepMm : -stepMm;

  // Jatah habis → motor tidak digerakkan sedikit pun.
  // ATG-6.1: JATAH TIDAK BERLAKU untuk geser Uji Diskriminasi ('!+<mm>' /
  // '!-<mm>'). Di mode itu operator memang sengaja menyusuri rel untuk
  // mencari tepi sensor, jadi batas 10 cm akan menghentikannya di tengah
  // pengujian. Batas fisik rel (END_LIMIT) di bawah TETAP berlaku.
  if (!abaikanJatah && koreksiTerpakaiMm + jarak > KOREKSI_BATAS_MM) {
    respondKoreksiTolak("LIMIT");
    return;
  }
  // Koreksi tidak boleh mendorong pillar melewati limit A1 di ujung rel.
  // Anchor presisi dipakai di sini, bukan `posisi` yang sudah dipotong ke
  // bawah — kalau tidak, di ujung rel koreksi bisa mendorong pillar lewat
  // limit A1 dan penolakannya meleset sekitar 1 mm.
  float sebelum = posisiPresisiMm;
  float posisiBaru = sebelum + (float)arah * (float)jarak;
  if (posisiBaru < (float)ZERO_ORIGIN_MM || posisiBaru > (float)HOME_ORIGIN_MM) {
    respondKoreksiTolak("END_LIMIT");
    return;
  }
  // Tidak ada titik uji yang sedang aktif → tidak ada yang bisa dikoreksi.
  if (moveTargetMm <= 0) { respondKoreksiTolak("NO_TARGET"); return; }

  // Hitungan posisi di-reset dari rotasi, dan moveTargetMm sengaja TIDAK
  // diubah: gerbang berhenti berbasis A0 memakai target TITIK UJI, bukan
  // posisi koreksi. Efeknya persis yang diinginkan — begitu pillar menyusuri
  // kembali dan A0 terpicu di flag titik uji, motor berhenti di sana dan
  // otomatis kedatangan jadi OK.
  moveStartPosMM = sebelum;
  moveSteps = 0;
  sensorArrived = false;
  sensorConfirmed = false;
  a0HighLogged = false;
  // Koreksi manual tetap memakai jarak yang diminta operator (mis. 1 mm),
  // bukan mode pencarian plat.
  a0MustLeaveStart = false;
  a0LeftStart = true;
  koreksiBebasA0 = abaikanGerbangA0;
  posisiBergerak = true;
  if (arah > 0) { moveDir = 'U'; MoveKiriByMM(jarak); }
  else          { moveDir = 'D'; MoveKananByMM(jarak); }
  posisiBergerak = false;
  koreksiBebasA0 = false;

  // Yang dipotong dari jatah adalah jarak yang BENAR-BENAR ditempuh, bukan
  // nominal. Kalau A0 menghentikan motor di tengah koreksi (mis. hanya
  // tersisa 6 mm sebelum plat), hanya 6 mm itu yang dibayar.
  float sesudahF = currentPosMM();
  long sesudah = (long)(sesudahF + 0.5f);  // bulatkan ke mm terdekat
  // SANGAT PENTING: nilai POSITIF diambil DULU sebelum dibulatkan. Satu klik
  // = 84 langkah = 0,997 mm, jadi selisih mentahnya -0,997 untuk arah mundur;
  // kalau difungsikan (abs) SETELAH di-cast ke long, (long)(-0,997) memotong ke
  // arah nol menjadi 0 dan tiap klik mundur TIDAK TERCATAT SAMA SEKALI —
  // seratus klik jadi 0 mm, lalu motor boleh bergerak MELEBIHI batas 10 cm.
  float tempuhF = sesudahF - sebelum;
  if (tempuhF < 0) tempuhF = -tempuhF;
  long tempuh = (long)(tempuhF + 0.5f);
  // Geser Uji Diskriminasi tidak memakan jatah koreksi (lihat alasannya di
  // atas), jadi jatah hanya ditambah pada jalur koreksi biasa.
  if (!abaikanJatah) koreksiTerpakaiMm += tempuh;
  posisi = sesudah;
  posisiPresisiMm = sesudahF;

  long delta = sesudah - (long)moveTargetMm;
  if (abaikanGerbangA0) {
    // Geser Uji Diskriminasi tidak memakai A0 sebagai acuan berhenti. Status
    // OK berarti jarak yang diminta benar-benar ditempuh (toleransi 1 mm untuk
    // pembulatan langkah), bukan bahwa sensor kebetulan HIGH.
    bool sampai = (tempuh >= jarak - 1);
    respondKoreksiSelesai(sampai ? "OK" : "OFF_POINT", sesudah, delta);
  } else if (sensorConfirmed) {
    respondKoreksiSelesai("OK", sesudah, delta);
  } else {
    respondKoreksiSelesai("OFF_POINT", sesudah, delta);
  }
}

// Perintah karakter tunggal (sama untuk Serial & UDP)
void handleCommand(char inChar) {
  // Perintah gerak baru secara implisit me-reset E-STOP sebelumnya, sehingga
  // operator bisa langsung meneruskan gerakan setelah menekan E-STOP.
  if (inChar == 'x' || inChar == '+' || inChar == '-' || inChar == '%' || inChar == '#') {
    estopActive = false;
  }
  if (inChar == 'x' || inChar == '+') {
    // HOME: motor ke arah 17 m sampai A1 (plat pemicu di ujung setelah 17 m).
    // Satu-satunya perintah yang boleh pada saat program pertama dinyalakan.
    respond(inChar == 'x' ? "READY" : "MAJU");
    bool reached = (inChar == 'x') ? MoveKiri_Init() : MoveMaju_Init();
    if (!reached) return; // E-STOP memotong sebelum limit → tidak diklaim HOME
    setPosisi(HOME_ORIGIN_MM);      // aproksimasi posisi di ujung HOME; dikoreksi flag A0
    homeDone = true;
    koreksiTerpakaiMm = 0;        // ATG-6.0: kalibrasi = awal sesi baru
    respond("HOME_DONE");
  } else if (inChar == 'y') {
    // Balasan ping ini juga jadi JABAT TANGAN KAPABILITAS: aplikasi membaca
    // "KOREKSI=1" untuk mengetahui board ini bisa menangani perintah "@+<mm>" /
    // "@-<mm>". Firmware lama membalas "OK" polos tanpa field itu.
    //
    // Kenapa harus ada: "@+1" BENTUR dengan "@<mm>" (posisi absolut) — bentuknya
    // nyaris sama. Firmware lama membaca "@+1" sebagai "ke posisi absolut 1 mm"
    // (= 0,0 m) lalu MELAJU motor ke ujung bawah rel, karena koordinat di luar
    // rel tidak pernah dijaga di firmware lama. Jadi aplikasi WAJIB tahu dulu
    // sebelum mengirim perintah koreksi, bukan mencobanya lalu menyesal.
    //
    // Format: awalan "OK;" sengaja — aplikasi versi lama hanya cocokkan "OK"
    // persis, jadi ia akan menganggap balasan ini "tidak dikenal" dan TETAP
    //	status "firmware terhubung" (fallback), bukan berubah jadi error.
    // Angka dibungkus String() secara eksplisit, bukan `+ KOREKSI_STEP_MM`
    // polos. Alasannya bukan nameof: overloaded operator+ milik Arduino punya
    // versi (String, char) dan (String, int); kalau argumennya int, yang
    // dipilih adalah versi int di Arduino asli — TAPI di tool uji lokal yang
    // hanya meniru sebagian overload, versi (String, char) menang dan angkanya
    // jadi terpotong jadi byte kendali (dulu langkah 10 → 0x0A). Ditulis
    // eksplisit supaya hasilnya sama di keduanya dan supaya harness
    // benar-benar bisa memeriksanya.
    // ATG-6.1: JOG=1 menandakan dukungan geser Uji Diskriminasi tanpa jatah
    // ('!+<mm>' / '!-<mm>'). Aplikasi memakai ini untuk memutuskan apakah
    // mengirim '!' (tanpa batas 10 cm) atau jatuh kembali ke '@' (dibatasi).
    respond(String("OK;FW=6.1;KOREKSI=1;JOG=1;STEP=") + String(KOREKSI_STEP_MM) +
            ";MAX=" + String(KOREKSI_BATAS_MM));
  } else if (inChar == '-') {
    // ZERO: motor mundur sampai A1 (plat pemicu di ujung sebelum 5 m).
    // ZERO boleh dijalankan langsung tanpa HOME.
    respond("MUNDUR");
    if (!MoveMundur_Init()) return; // E-STOP memotong sebelum limit
    setPosisi(ZERO_ORIGIN_MM);        // bukan 0 — skala-label, lihat define di atas
    zeroDone = true;
    koreksiTerpakaiMm = 0;        // ATG-6.0: kalibrasi = awal sesi baru
    respond("ZERO_DONE");
  } else if (inChar == '%' || inChar == '#') {
    // Mode ukur hanya butuh ZERO (HOME opsional).
    if (!zeroDone) { respond("NOT_ZEROED"); return; }
    if (inChar == '%') ukurIsMundur = false;
    if (!ukurIsMundur) { ukurIsMundur = true; MoveUkurMaju(); }
    else { ukurIsMundur = false; MoveUkurMundur(); }
  } else if (inChar == 's') {
    estopActive = true;
    respond("ESTOP");
  } else if (inChar == 'i') {
    // ATG-6.0: BACA STATUS — tidak menggerakkan motor, tidak mengubah state.
    //
    // Kenapa perintah sendiri, bukan ditambahkan ke balasan "y": balasan "y"
    // adalah JABAT TANGAN KAPABILITAS yang menentukan apakah tombol
    // Maju/Mundur aplikasi boleh hidup (lihat cabang 'y' di atas). Menggabungkan
    // dua hal itu membuat string paling kritis di proyek ini ikut berubah.
    // Perintah terpisah = balasan "y" tetap byte-identik, semua tes lama lulus.
    //
    // Kenapa tidak bisa pakai perintah lama untuk bertanya: setiap perintah
    // yang membocorkan status (NOT_ZEROED) justru MENGGERAKKAN
    // motor saat jawabannya "sudah". Karakter yang tidak dikenal tidak
    // dijawab sama sekali. Jadi tidak ada jalur aman sebelum ada 'i' ini.
    //
    // Dipakai controller hardware (ATG-6.0-Controller) untuk membaca apakah
    // board masih terkalibrasi setelah desktop app mati di tengah pengujian,
    // sehingga controller bisa langsung masuk mode uji tanpa HOME+ZERO ulang.
    //
    // Balasan dikirim unicast ke pengirim (respond -> Udp.remoteIP), jadi
    // desktop app tidak akan pernah menerima "STAT;" — ia juga tidak pernah
    // mengirim 'i'. Karakter ini aman lewat jalur Serial juga (handleCommand
    // dipanggil dari serialEvent) dan tidak mengubah state apa pun.
    respond(String("STAT;HOME=") + String(homeDone ? "1" : "0") +
            ";ZERO=" + String(zeroDone ? "1" : "0") +
            ";POS=" + String(posisi) +
            ";MOVING=" + String(posisiBergerak ? "1" : "0") +
            ";ESTOP=" + String(estopActive ? "1" : "0"));
  }
}

// Jalur Serial (9600 baud) — sama dengan Basic_Test.ino
void serialEvent() {
  while (Serial.available()) {
    char inChar = (char)Serial.read();
    Serial.println(inChar); // echo (perilaku asli Basic_Test.ino)
    lastSource = SRC_SERIAL;
    if (serialReqPos) {
      if (inChar == '\r') {
        delay(500);
        int value = (int)inputSerial.toInt();
        estopActive = false; // perintah gerak baru me-reset ESTOP
        serialReqPos = false;
        inputSerial = "";
        handlePositionValue(value);
      } else {
        if (inChar != '\n') inputSerial += inChar;
      }
    } else {
      if (inChar == '@') {
        serialReqPos = true;
      } else if (inChar == '\r' || inChar == '\n') {
        // abaikan
      } else {
        handleCommand(inChar);
      }
    }
  }
}

// Jalur UDP (Ethernet shield W5100)
void udpEvent() {
  int packetSize = Udp.parsePacket();
  if (packetSize <= 0) return;
  lastUdpMs = millis(); // lampu status koneksi: ada paket UDP dari aplikasi
  lastSource = SRC_UDP;
  if (packetSize > (int)sizeof(packetBuffer) - 1) packetSize = sizeof(packetBuffer) - 1;
  int len = Udp.read(packetBuffer, packetSize);
  if (len < 0) return;
  packetBuffer[len] = '\0';

  String packet = String(packetBuffer);
  packet.trim();

  if (packet.length() == 0) return;

  if (packet.startsWith("@")) {
    // ATG-6.0: '@+<mm>' / '@-<mm>' = koreksi jarak RELATIF (maju/mundur),
    // bukan posisi absolut. Tanda WAJIB diperiksa sebelum toInt(), karena
    // String::toInt() menerima tanda '+'/'-' di depan — tanpa pemeriksaan ini
    // '@+1' akan salah dibaca sebagai posisi absolut 1 mm (yaitu 0 m, jauh di
    // luar rel). Posisi absolut sendiri selalu 4700..17700, tidak pernah
    // negatif, jadi kedua bentuk ini tidak pernah saling tumpang tindih.
    char tanda = (packet.length() > 1) ? packet.charAt(1) : '?';
    if (tanda == '+' || tanda == '-') {
      int langkah = (int)packet.substring(2).toInt();
      handleKoreksi((tanda == '-') ? -langkah : langkah);
    } else {
      int value = (int)packet.substring(1).toInt();
      estopActive = false; // perintah gerak baru me-reset ESTOP
      handlePositionValue(value);
    }
  } else if (packet.startsWith("!")) {
    // ATG-6.1: '!+<mm>' / '!-<mm>' = GESER UJI DISKRIMINASI. Sama seperti
    // koreksi relatif, tapi TIDAK memakan jatah 10 cm: di mode ini operator
    // memang menyusuri rel untuk mencari tepi sensor, berapa pun kliknya.
    // Batas fisik rel (END_LIMIT) tetap ditegakkan di handleKoreksi.
    // Parameter ketiga mematikan gerbang A0 HANYA untuk geser ini, supaya
    // motor tidak berhenti di langkah pertama saat masih di atas plat target.
    char tanda = (packet.length() > 1) ? packet.charAt(1) : '?';
    if (tanda == '+' || tanda == '-') {
      int langkah = (int)packet.substring(2).toInt();
      handleKoreksi((tanda == '-') ? -langkah : langkah, true, true);
    }
  } else {
    for (unsigned int i = 0; i < packet.length(); i++) {
      handleCommand(packet.charAt(i));
    }
  }
}

void serviceEvents() {
  serialEvent();
  udpEvent();
}

// Lampu status koneksi & idle (lihat CONNECT_TIMEOUT_MS). Dipanggil HANYA dari
// loop(), jadi hanya berjalan saat motor TIDAK bergerak — saat motor bergerak,
// pulsa stepper yang mematikan hijau & menyalakan kuning; di sini status
// dipulihkan begitu gerakan selesai.
void updateStatusLeds() {
  bool connected = (lastUdpMs != 0) && (millis() - lastUdpMs <= CONNECT_TIMEOUT_MS);
  digitalWrite(redPin, connected ? LOW : HIGH);
  digitalWrite(greenPin, connected ? HIGH : LOW);
  digitalWrite(warningPin, LOW);
}

void loop() {
  serviceEvents();
  updateStatusLeds();
}