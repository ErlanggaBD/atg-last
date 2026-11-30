// ===========================================================================
// UJI LOGIKA FIRMWARE — kompilasi & jalankan Basic_Test_UDP.ino yang ASLI
// ---------------------------------------------------------------------------
// File ini bukan simulasi terpisah: ia #include langsung firmware aslinya,
// lalu memanggil fungsi gerbang berhentinya dengan sensor yang dikendalikan.
//
// Yang diuji (hasil lapangan):
//   - acuan berhenti: A0 HIGH di flag target, bukan jarak rotasi
//   - A0 menyala jauh dari target harus TIDAK dihitung sebagai kedatangan
//   - arah TURUN juga berhenti di HIGH pertama, tidak menunggu A0 LOW
//   - A0 tidak pernah menyala -> motor merayap sampai limit fisik A1 / E-STOP,
//     lalu berhenti dan melaporkan OFF_POINT; tidak ada cap jarak rotasi
//
// Build:  bash tools/firmware-test/run.sh
// ===========================================================================
#include "stubs/Arduino.h"
#include "stubs/Ethernet.h"
#include "stubs/EthernetUdp.h"

#include <cmath>
#include <cstring>

int stub_pinState[64] = {0};
std::string stub_serialOut;
StubSerial Serial;
StubEthernet Ethernet;
int (*stubDigitalReadHook)(int pin) = nullptr;
// Dipakai stubs/EthernetUdp.h untuk menyuntikkan satu paket UDP pada tes.
const char *g_injectPacket = nullptr;

// Masukkan firmware asli. Stub diinclude lebih dulu supaya #include <SPI.h>
// dsb. di firmware diarahkan ke stub.
#include "../../Basic_Test_UDP/Basic_Test_UDP.ino"

// ---------------------------------------------------------------------------
// Simulasi dunia fisik
// ---------------------------------------------------------------------------
// Plat ada di SETIAP meter bulat, lebar PLATE_HALF_MM. Sensor proximity (A0)
// membaca HIGH saat pillar berada di atas plat. Posisi FISIK pillar =
// posisi ROTASI + drift: drift inilah yang di lapangan membuat motor berhenti
// kurang / lebih dari plat.
namespace sim {

constexpr double PLATE_HALF_MM = 60.0;  // lebar plat ±60 mm
double g_driftMm = 0.0;             // positif = rotasi melaporkan posisi terlalu kecil
bool g_sensorDead = false;          // A0 tidak pernah HIGH (plat terlewat / sensor mati)
bool g_buttonActive = false;        // tombol simulasi ditekan
double g_buttonFromMm = 0.0;        // posisi rotasi saat tombol mulai ditekan
double g_buttonUntilMm = 1e9;       // posisi rotasi saat tombol dilepas (tekan sesaat)

double rotationMm() {
  float stepsPer = stepsPerMM;  // > 0 setelah setup()
  double travelled = (double)moveSteps / stepsPer;
  return (double)moveStartPosMM + (moveDir == 'U' ? travelled : -travelled);
}

double physicalMm() { return rotationMm() + g_driftMm; }

// Plat di rel ada di setiap meter SKALA-LABEL 5 m .. 17 m, yaitu pada koordinat
// 5000 .. 17000. Yang di bawah 5000 (zona antara limit A1 di 4700 sampai plat
// pertama) TIDAK ada plat — harus dikembalikan false, kalau tidak simulasi
// mengarang plat fiktif di 4000 dan bisa menghentikan motor di tempat salah.
constexpr double FIRST_PLATE_MM = 5000.0;
constexpr double LAST_PLATE_MM = 17000.0;

bool plateUnderPillar() {
  double p = physicalMm();
  if (p < FIRST_PLATE_MM || p > LAST_PLATE_MM) return false;
  // Plat terdekat = meter bulat terdekat (bukan hasil bagi +500 tanpa floor).
  double nearest = std::floor((p + 500.0) / 1000.0) * 1000.0;
  double d = p - nearest;
  return d > -PLATE_HALF_MM && d < PLATE_HALF_MM;
}

bool g_limitHigh = false;           // A1 (limit) dipaksa HIGH — uji kalibrasi tanpa plat
// A1 fisik bisa disimulasikan pada posisi tertentu untuk uji "sensor A0 mati":
// motor sekarang tidak berhenti karena batas rotasi, jadi pengaman terakhirnya
// adalah limit A1. Default -/+ tak terhingga = tidak pernah terpicu.
double g_limitLowerMm = -1e9;
double g_limitUpperMm = 1e9;

int senseHook(int pin) {
  if (pin == limitPin) {  // A1: home/zero limit
    if (g_limitHigh) return HIGH;
    double p = physicalMm();
    if (p <= g_limitLowerMm || p >= g_limitUpperMm) return HIGH;
    return LOW;
  }
  if (pin != sensePin) return LOW;  // selain A0/A1 selalu LOW: bukan home/zero
  if (g_sensorDead) return LOW;
  if (g_buttonActive && rotationMm() >= g_buttonFromMm &&
      rotationMm() <= g_buttonUntilMm) {
    return HIGH;  // tombol simulasi ditekan
  }
  return plateUnderPillar() ? HIGH : LOW;
}

void reset(double driftMm, bool sensorDead, bool buttonActive = false,
           double buttonFromMm = 0.0, double buttonUntilMm = 1e9) {
  g_driftMm = driftMm;
  g_sensorDead = sensorDead;
  g_buttonActive = buttonActive;
  g_buttonFromMm = buttonFromMm;
  g_buttonUntilMm = buttonUntilMm;
  // State firmware juga dinolkan. Reset yang hanya menyentuh sensor itu
  // jebakan: test berikutnya mewarisi kalibrasi dan target dari test
  // sebelumnya, lalu gagal (atau, lebih buruk, lulus) untuk alasan yang tidak
  // ada hubungannya dengan yang diuji. Bukan imperatif untuk semua test —
  // primeCalibration() tetap dipakai di mana pun yang memang butuh state
  // terkalibrasi.
  homeDone = false;
  zeroDone = false;
  g_limitHigh = false;
  g_limitLowerMm = -1e9;
  // Untuk kenyamanan harness: skenario A0 mati yang paling umum adalah titik
  // 5000. Pasang A1 simulasi 300 mm di atasnya supaya motor berhenti di limit
  // fisik, bukan berjalan sampai ujung rel virtual. Uji yang memakai target
  // lain menimpa nilai ini setelah reset.
  g_limitUpperMm = sensorDead ? 5300.0 : 1e9;
  moveTargetMm = -1;
  koreksiTerpakaiMm = 0;
  koreksiBebasA0 = false;
  a0HighLogged = false;
  a0MustLeaveStart = false;
  a0LeftStart = true;
  sensorArrived = false;
  sensorConfirmed = false;
  a0ApproxMM = -1;
  setPosisi(0);
}

void clearOutput() { stub_serialOut.clear(); }

bool sent(const char *needle) {
  return stub_serialOut.find(needle) != std::string::npos;
}

// Ambil angka setelah "KEY=" dari pesan ARRIVE: (BUKAN dari log SENSOR:A0_HIGH,
// yang juga punya key POS= dan muncul lebih dulu untuk tiap plat yang dilewati).
std::string field(const char *key) {
  size_t arrive = stub_serialOut.rfind("ARRIVE:");
  if (arrive == std::string::npos) return "";
  size_t stop = stub_serialOut.find("POS_DONE:", arrive);
  std::string msg = stub_serialOut.substr(
      arrive, stop == std::string::npos ? std::string::npos : stop - arrive);
  std::string k = std::string(";") + key + "=";
  size_t at = msg.find(k);
  if (at == std::string::npos) return "";
  at += k.size();
  size_t end = msg.find(';', at);
  return msg.substr(at, end == std::string::npos ? end : end - at);
}

// Ambil angka setelah "KEY=" dari pesan KOREKSI: yang TERAKHIR. Sengaja tidak
// memakai field() di atas karena pesan koreksi sama sekali tidak memuat
// "ARRIVE:" — justru itu yang diuji (koreksi tidak boleh mengotori ref
// kedatangan di aplikasi).
std::string koreksiField(const char *key) {
  size_t at = stub_serialOut.rfind("KOREKSI:");
  if (at == std::string::npos) return "";
  std::string k = std::string(";") + key + "=";
  size_t p = stub_serialOut.find(k, at);
  if (p == std::string::npos) return "";
  p += k.size();
  size_t end = stub_serialOut.find(';', p);
  return stub_serialOut.substr(p, end == std::string::npos ? end : end - p);
}

long koreksiFieldMm(const char *key) {
  std::string v = koreksiField(key);
  return v.empty() ? -999999 : atol(v.c_str());
}

}  // namespace sim

// ---------------------------------------------------------------------------
// Assertion sederhana
// ---------------------------------------------------------------------------
static int g_fail = 0;
static int g_pass = 0;
static const char *g_case = "";

static void check(bool cond, const std::string &what) {
  if (cond) {
    g_pass++;
  } else {
    g_fail++;
    printf("  GAGAL  [%s] %s\n", g_case, what.c_str());
    printf("         pesan firmware: %s\n", stub_serialOut.c_str());
  }
}

// Siapkan state supaya gerakan posisi @<target> diizinkan (home+zero sudah).
// Jatah koreksi juga di-nolkan di sini: setiap skenario adalah sesi baru, dan
// kalau tidak, jatah yang terpakai di skenario sebelumnya akan ikut terbawa
// (dan membuat batas 100 mm teruji keliru).
static void primeCalibration() {
  homeDone = true;
  zeroDone = true;
  setPosisi(ZERO_ORIGIN_MM);  // motor di limit A1 ujung bawah
  koreksiTerpakaiMm = 0;
  moveTargetMm = -1;
  posisiBergerak = false;
}

// ---------------------------------------------------------------------------
// SKENARIO
// ---------------------------------------------------------------------------
static void test_sensor_confirms_at_target() {
  g_case = "sensor konfirmasi tepat di target";
  sim::reset(0.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);

  check(sim::sent("ARRIVE:OK"), "harus melaporkan ARRIVE:OK");
  check(!sim::sent("OFF_POINT"), "tidak boleh OFF_POINT");
  long delta = atol(sim::field("DELTA").c_str());
  check(delta >= -((long)sim::PLATE_HALF_MM + 2) &&
            delta <= (long)sim::PLATE_HALF_MM + 2,
        "selisih harus dalam lebar plat (A0 = acuan berhenti), didapat " +
            std::to_string(delta));
  check(posisi >= 10000 - ((long)sim::PLATE_HALF_MM + 2) &&
            posisi <= 10000 + (long)sim::PLATE_HALF_MM + 2,
        "posisi akhir harus di dalam plat 10000 mm, didapat " + std::to_string(posisi));
}

static void test_small_drift_still_confirms() {
  g_case = "drift kecil (15 mm) masih terkonfirmasi";
  sim::reset(15.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);

  check(sim::sent("ARRIVE:OK"), "drift 15 mm masih di dalam jendela 30 mm");
}

static void test_drift_absorbed_by_plate_width() {
  g_case = "drift 60 mm diserap lebar plat (A0 acuan berhenti)";
  // Plat di lapangan punya lebar fisik. Karena ATG-6.1 memakai A0 (plat) sebagai
  // acuan berhenti, drift menggeser angka POS yang dilaporkan, bukan titik
  // berhenti fisiknya: pillar tetap berhenti di atas plat target.
  sim::reset(60.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);

  long pos = atol(sim::field("POS").c_str());
  check(sim::sent("ARRIVE:OK"),
        "drift yang masih bisa diserap seharusnya kedatangan terkonfirmasi");
  check(pos >= 10000 - ((long)sim::PLATE_HALF_MM * 2 + 2) && pos <= 10000,
        "berhenti di tepi plat (POS = target - drift - plat/2); didapat " +
            std::to_string(pos));
}

static void test_large_drift_still_confirmed_by_sensor() {
  g_case = "drift 200 mm tetap terkonfirmasi sensor (ATG-6.1)";
  // ATG-6.1: acuan berhenti adalah A0 (plat fisik), bukan jarak rotasi. Drift
  // sebesar apa pun tidak lagi membuat titik "meleset" selama pillar benar-benar
  // melewati plat target. Yang bergeser hanyalah angka POS (hitungan rotasi).
  sim::reset(200.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);

  check(sim::sent("ARRIVE:OK"),
        "drift besar tetap harus terkonfirmasi karena A0 yang menentukan");
  check(!sim::sent("OFF_POINT"), "tidak boleh OFF_POINT selama plat terbaca");
  long pos = atol(sim::field("POS").c_str());
  check(pos >= 10000 - ((long)sim::PLATE_HALF_MM + 200 + 2) && pos <= 10000,
        "berhenti di tepi plat (POS = target - drift - plat/2); didapat " +
            std::to_string(pos));
}

static void test_sensor_dead_stops_at_limit_a1() {
  g_case = "A0 mati total -> berhenti di limit A1, bukan batas rotasi";
  sim::reset(0.0, true);
  primeCalibration();
  // Simulasikan A1 500 mm di atas target. Firmware harus melewati batas
  // rotasi lama (300 mm) dan baru berhenti di limit fisik ini.
  sim::g_limitUpperMm = 10500.0;
  sim::clearOutput();
  handlePositionValue(10000);

  check(sim::sent("ARRIVE:OFF_POINT"), "harus OFF_POINT di limit A1");
  long delta = atol(sim::field("DELTA").c_str());
  check(delta >= 498 && delta <= 502,
        "harus berhenti di A1 ~10500, bukan batas rotasi 300 mm; delta=" +
            std::to_string(delta));
  check(sim::sent("POS_DONE:10000"), "POS_DONE tetap polos untuk app lama");
}

static void test_early_button_press_does_not_stop_motor() {
  g_case = "tombol dipencet di 7,6 m menuju 10 m -> motor TETAP lanjut";
  // Kekhawatiran lapangan: operator/senior menekan sensor di luar titik uji
  // (mis. 7,6 m) lalu popup pengukuran terbuka di posisi yang bukan titik —
  // data salah masuk tanpa disadari. Versi lama (meter bulat) ikut salah
  // karena flagMeter >= targetMeter sudah terpenuhi di 7,6 m.
  // Now: tekan sesaat di 7,60 m (dilepas 7,61 m), lalu sensor normal.
  sim::reset(0.0, false, /*buttonActive=*/true, /*buttonFromMm=*/7600.0,
             /*buttonUntilMm=*/7610.0);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);

  // 1. Tidak boleh ada POPUP di luar titik: satu-satunya laporan kedatangan
  //    harus berasal dari target, bukan dari tekan di 7,6 m.
  check(sim::sent("ARRIVE:OK") || sim::sent("ARRIVE:OFF_POINT"),
        "harus ada tepat satu laporan kedatangan dari target");
  // 2. Motor tidak boleh berhenti di 7,6 m — harus naik sampai vicinity target.
  check(posisi >= 9900,
        "motor tidak boleh berhenti di 7,6 m; posisi akhir=" + std::to_string(posisi));
  // 3. Karena sensor kembali normal di atas plat 10 m, kedatangan terkonfirmasi.
  check(sim::sent("ARRIVE:OK"),
        "tekan di luar titik tidak boleh menggagalkan kedatangan yang benar");
  long pos = atol(sim::field("POS").c_str());
  check(pos >= 10000 - ((long)sim::PLATE_HALF_MM + 2) &&
            pos <= 10000 + (long)sim::PLATE_HALF_MM + 2,
        "berhenti di dalam plat 10000 mm; didapat " + std::to_string(pos));
}

static void test_stray_sensor_high_with_dead_plate_reports_offpoint() {
  g_case = "tekan di luar titik DAN plat target hilang -> OFF_POINT di A1";
  // Kasus terburuk: ada tekan palsu di 7,6 m, dan plat di 10 m tidak terbaca
  // (kotor/sensor mati). Motor tetap lanjut ke target, lalu merayap sampai
  // limit A1, dan operator diberi tahu.
  sim::reset(0.0, /*sensorDead=*/true, /*buttonActive=*/true,
             /*buttonFromMm=*/7600.0, /*buttonUntilMm=*/7610.0);
  primeCalibration();
  sim::g_limitUpperMm = 10500.0;
  sim::clearOutput();
  handlePositionValue(10000);

  check(sim::sent("ARRIVE:OFF_POINT"),
        "harus OFF_POINT — motor berhenti lewat target, bukan tepat di titik");
  check(posisi >= 10498 && posisi <= 10502,
        "harus berhenti di limit A1 10500, bukan batas rotasi; posisi=" +
            std::to_string(posisi));
}

static void test_downward_also_works() {
  g_case = "arah TURUN tetap berhenti di dalam plat target";
  // Reset dulu, baru isi state. Urutannya penting: sim::reset() ikut
  // mennolkan kalibrasi dan posisi firmware, jadi state yang ditulis
  // sebelumnya akan dihapus diam-diam.
  sim::reset(0.0, false);
  setPosisi(10000);
  homeDone = true;
  zeroDone = true;
  sim::clearOutput();
  handlePositionValue(5000);

  check(sim::sent("ARRIVE:OK"), "turun tepat di target harus OK");
  check(posisi >= 5000 - ((long)sim::PLATE_HALF_MM + 2) &&
            posisi <= 5000 + (long)sim::PLATE_HALF_MM + 2,
        "posisi akhir harus di dalam plat 5000 mm, didapat " + std::to_string(posisi));
}

static void test_downward_stops_at_first_high() {
  g_case = "turun berhenti di A0 HIGH pertama, tidak menunggu LOW";

  // Naik dari ZERO ke 10 m: berhenti di tepi bawah plat.
  sim::reset(0.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);
  long upPos = atol(sim::field("POS").c_str());

  // Turun dari 15 m ke 10 m: HIGH pertama ada di tepi atas plat. Motor harus
  // langsung berhenti di situ, bukan melanjutkan sampai A0 LOW.
  sim::reset(0.0, false);
  setPosisi(15000);
  homeDone = true;
  zeroDone = true;
  koreksiTerpakaiMm = 0;
  moveTargetMm = -1;
  posisiBergerak = false;
  sim::clearOutput();
  handlePositionValue(10000);
  long downPos = atol(sim::field("POS").c_str());

  check(sim::sent("ARRIVE:OK"), "turun ke target harus OK");
  check(downPos >= 10000,
        "turun harus berhenti di HIGH pertama (tepi atas, POS >= target); didapat " +
            std::to_string(downPos));
  check(downPos <= 10000 + (long)sim::PLATE_HALF_MM + 2,
        "turun harus tetap di dalam plat target; didapat " +
            std::to_string(downPos));
  check(!sim::sent("SENSOR:A0_RELEASE"),
        "tidak boleh ada mode tunggu A0 LOW");
  check(downPos > upPos,
        "naik dan turun boleh berbeda selebar plat karena sama-sama berhenti di HIGH; " +
            std::to_string(upPos) + " vs " + std::to_string(downPos));
}

static void test_downward_with_drift_stops_at_first_high() {
  g_case = "turun dengan drift berhenti di HIGH pertama dalam plat";

  sim::reset(30.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);
  double upPhysical = sim::physicalMm();

  sim::reset(30.0, false);
  setPosisi(15000);
  homeDone = true;
  zeroDone = true;
  koreksiTerpakaiMm = 0;
  moveTargetMm = -1;
  posisiBergerak = false;
  sim::clearOutput();
  handlePositionValue(10000);
  double downPhysical = sim::physicalMm();

  check(sim::sent("ARRIVE:OK"), "turun dengan drift 30 harus OK");
  check(downPhysical >= 10000 - sim::PLATE_HALF_MM - 2 &&
            downPhysical <= 10000 + sim::PLATE_HALF_MM + 2,
        "turun harus berhenti di dalam plat target; fisik=" +
            std::to_string(downPhysical));
  check(downPhysical > upPhysical,
        "HIGH pertama dari arah turun ada di tepi atas; fisik " +
            std::to_string(upPhysical) + " vs " + std::to_string(downPhysical));
  check(!sim::sent("SENSOR:A0_RELEASE"),
        "turun tidak boleh menunggu A0 LOW");
}

static void test_downward_offset_350_still_finds_plate() {
  g_case = "turun dengan offset 350 mm tetap sampai plat target";
  // Kasus lapangan: target 10 m secara rotasi, tetapi plat fisik bergeser
  // 350 mm. Firmware tidak punya cap jarak lagi; motor tetap mencari sampai
  // A0 HIGH di plat target, tanpa menunggu LOW.
  sim::reset(350.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);
  long upPos = atol(sim::field("POS").c_str());
  double upPhysical = sim::physicalMm();
  check(sim::sent("ARRIVE:OK"), "naik dengan offset 350 harus OK");

  sim::reset(350.0, false);
  setPosisi(15000);
  homeDone = true;
  zeroDone = true;
  koreksiTerpakaiMm = 0;
  moveTargetMm = -1;
  posisiBergerak = false;
  sim::clearOutput();
  handlePositionValue(10000);
  long downPos = atol(sim::field("POS").c_str());
  double downPhysical = sim::physicalMm();

  check(sim::sent("ARRIVE:OK"), "turun dengan offset 350 harus OK, bukan OFF_POINT");
  check(!sim::sent("OFF_POINT"), "offset 350 masih dalam jangkauan pencarian turun");
  check(upPhysical >= 10000 - sim::PLATE_HALF_MM - 2 &&
            upPhysical <= 10000 + sim::PLATE_HALF_MM + 2,
        "naik harus berhenti di dalam plat; fisik=" + std::to_string(upPhysical));
  check(downPhysical >= 10000 - sim::PLATE_HALF_MM - 2 &&
            downPhysical <= 10000 + sim::PLATE_HALF_MM + 2,
        "turun harus berhenti di dalam plat; fisik=" + std::to_string(downPhysical));
  check(downPos > upPos,
        "turun berhenti di HIGH pertama (tepi atas), naik di tepi bawah; " +
            std::to_string(upPos) + " vs " + std::to_string(downPos));
  check(!sim::sent("SENSOR:A0_RELEASE"),
        "turun tidak boleh menunggu A0 LOW");
}

static void test_downward_14m_large_offset_stops_at_plate() {
  g_case = "turun 15->14 offset 700 mm: berhenti di plat 14, bukan plat 15";
  // Reproduksi laporan lapangan: di plat 15 fisik, rotasi sudah 14,3 m;
  // target 14 m. Plat 14 fisik ada di rotasi 13,3 m (700 mm setelah target).
  // Firmware lama berhenti di 60 cm dan OFF_POINT sebelum plat. Firmware baru
  // harus melewati plat 15 (start), lalu berhenti di A0 HIGH plat 14.
  sim::reset(700.0, false);
  setPosisi(14300);
  homeDone = true;
  zeroDone = true;
  koreksiTerpakaiMm = 0;
  moveTargetMm = -1;
  posisiBergerak = false;
  sim::clearOutput();
  handlePositionValue(14000);

  double physical = sim::physicalMm();
  check(sim::sent("ARRIVE:OK"), "harus OK di plat 14, bukan OFF_POINT");
  check(!sim::sent("OFF_POINT"), "tidak boleh OFF_POINT saat plat 14 terbaca");
  check(physical >= 14000 - sim::PLATE_HALF_MM - 2 &&
            physical <= 14000 + sim::PLATE_HALF_MM + 2,
        "harus berhenti di plat fisik 14 m, bukan plat 15; fisik=" +
            std::to_string(physical));
  check(!sim::sent("SENSOR:A0_RELEASE"),
        "turun tidak boleh menunggu A0 LOW");
}

static void test_downward_sensor_dead_stops_at_limit_a1() {
  g_case = "turun: A0 mati -> OFF_POINT di limit A1, bukan batas 60 cm";
  sim::reset(0.0, /*sensorDead=*/true);
  setPosisi(15000);
  homeDone = true;
  zeroDone = true;
  koreksiTerpakaiMm = 0;
  moveTargetMm = -1;
  posisiBergerak = false;
  // Letakkan A1 700 mm di bawah target: melewati batas rotasi lama (600 mm).
  sim::g_limitLowerMm = 9300.0;
  sim::g_limitUpperMm = 1e9;  // A1 atas tidak relevan untuk gerak turun
  sim::clearOutput();
  handlePositionValue(10000);

  check(sim::sent("ARRIVE:OFF_POINT"), "harus OFF_POINT");
  check(posisi <= 9302 && posisi >= 9298,
        "turun harus berhenti di limit A1 9300, bukan batas rotasi; posisi=" +
            std::to_string(posisi));
}

static void test_koreksi_down_stays_exact() {
  g_case = "koreksi turun 1 mm tetap presisi, tidak masuk mode plat";
  sim::reset(0.0, false);
  // 10.070 mm berada di luar plat 10 m (plat simulasi 9940..10060).
  setPosisi(10070);
  homeDone = true;
  zeroDone = true;
  koreksiTerpakaiMm = 0;
  moveTargetMm = 10000;
  posisiBergerak = false;
  sim::clearOutput();
  handleKoreksi(-1);

  check(!sim::sent("SENSOR:A0_RELEASE"),
        "koreksi manual tidak boleh masuk mode tunggu-LOW");
  check(posisi >= 10068 && posisi <= 10070,
        "koreksi 1 mm tidak boleh lari ke tepi plat; posisi=" +
            std::to_string(posisi));
  check(sim::sent("KOREKSI:"), "harus melaporkan hasil koreksi");
}

static void test_position_not_rounded_to_whole_meter() {
  g_case = "posisi tidak lagi dibulatkan ke meter bulat";
  // Berhenti di 9,965 m: versi lama (meter bulat) menulis 10000 dan hilang
  // 35 mm; versi baru harus menyimpan angka sebenarnya.
  sim::reset(-35.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(10000);
  long reported = atol(sim::field("POS").c_str());
  check(reported % 1000 != 0 || reported == 0,
        "POS yang dilaporkan harus presisi, bukan meter bulat; didapat " +
            std::to_string(reported));
}

// ---------------------------------------------------------------------------
// SKENARIO GEOMETRI REL (koreksi titik nol, ATG-5.0)
// ---------------------------------------------------------------------------
// Konteks lapangan: rel physik hanya ~13 m, skala nominalnya 5-17 m. Limit A1
// ujung bawah (ZERO) berada 300 mm di belakang plat berlabel 5 m.

// Plat di rel hanya ada pada koordinat 5000..17000. Zona antara limit A1 (4700)
// dan plat pertama, maupun di luar plat terakhir, TIDAK ada plat. Test ini
// mengikat perilaku itu: kalau rumus deteksi plat suatu saat diubah dan mulai
// mengarang plat di 4500 atau 17500, test ini gagal.
static void test_no_phantom_plate_before_first() {
  g_case = "tidak ada plat fiktif sebelum plat 5 m";
  double saved = sim::g_driftMm;
  setPosisi(ZERO_ORIGIN_MM);
  homeDone = true;
  zeroDone = true;
  moveTargetMm = 0;  // nonaktifkan gate; kita hanya memanggil sensor langsung
  moveStartPosMM = 4500;
  moveDir = 'U';
  moveSteps = 0;
  sim::reset(0.0, false);

  // 4500 mm = 200 mm di belakang plat pertama: harus LOW.
  check(!sim::plateUnderPillar(), "4500 mm tidak boleh terbaca plat");
  // Tepat di plat pertama: HIGH.
  moveStartPosMM = 5000;
  check(sim::plateUnderPillar(), "5000 mm harus terbaca plat");
  // Di luar ujung atas: LOW.
  moveStartPosMM = 17500;
  check(!sim::plateUnderPillar(), "17500 mm (lewat plat 17 m) tidak boleh plat");
  // Sisi turun dari plat pertama: 5000 - 100 = 4900, dalam zona tanpa plat.
  moveStartPosMM = 4900;
  check(!sim::plateUnderPillar(), "4900 mm masih zona tanpa plat");
  // 4600 mm juga (400 mm di belakang plat pertama).
  moveStartPosMM = 4600;
  check(!sim::plateUnderPillar(), "4600 mm tidak boleh plat");
  // 4000 mm: kalau rumus pembulatan dipakai tanpa batas bawah, koordinat ini
  // akan membulatkan diri ke "plat 4000" yang tidak ada sama sekali. Ini titik
  // yang membuktikan guard batas bawah benar-benar bekerja.
  moveStartPosMM = 4000;
  check(!sim::plateUnderPillar(), "4000 mm tidak boleh plat (plat fiktif)");
  // 18000 mm: sama seperti di atas tapi di sisi ujung atas.
  moveStartPosMM = 18000;
  check(!sim::plateUnderPillar(), "18000 mm tidak boleh plat (plat fiktif)");
  sim::g_driftMm = saved;
}

static void test_calibration_sets_scale_origin() {
  g_case = "kalibrasi mengisi asal skala, bukan angka 0";
  sim::reset(0.0, false);
  homeDone = false;
  zeroDone = false;

  // HOME: A1 harus menyala saat motor bergerak. Stub selalu LOW untuk A1, jadi
  // jalankan MAX_CALIB_STEPS... terlalu lama. Cukup uji ZERO lewat posisi langsung.
  setPosisi(HOME_ORIGIN_MM);
  check(posisi == 17700, "HOME_ORIGIN_MM harus 17700, didapat " +
                            std::to_string(posisi));
  setPosisi(ZERO_ORIGIN_MM);
  check(posisi == 4700,
        "ZERO_ORIGIN_MM harus 4700, didapat " + std::to_string(posisi));
  check(sim::FIRST_PLATE_MM - ZERO_ORIGIN_MM == 300,
        "jarak limit ZERO ke plat 5 m harus 300 mm");
  check(HOME_ORIGIN_MM - ZERO_ORIGIN_MM == 13000,
        "panjang rel harus 13.000 mm");
  check(sim::FIRST_PLATE_MM == 5000 && sim::LAST_PLATE_MM == 17000,
        "plat uji berada di koordinat 5000..17000");
  check(ZERO_ORIGIN_MM < sim::FIRST_PLATE_MM,
        "limit ZERO harus di belakang plat pertama");
  check(HOME_ORIGIN_MM > sim::LAST_PLATE_MM,
        "limit HOME harus di depan plat terakhir");
  // Jarak antar plat = jarak antar label = 1000 mm, seragam.
  check(sim::LAST_PLATE_MM - sim::FIRST_PLATE_MM == 12000,
        "jarak plat 5 m ke 17 m harus 12.000 mm (12 celah x 1000 mm)");
}

static void test_first_move_from_zero_is_300mm() {
  g_case = "ZERO -> @5000 hanya 300 mm tempuh";
  sim::reset(0.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(5000);

  // Plat pertama ada di 5000, jadi motor harus naik dari 4700 ke 5000 saja.
  check(posisi >= 5000 - STOP_TOLERANCE_MM && posisi <= 5000 + STOP_TOLERANCE_MM,
        "harus berhenti dekat plat 5000 mm, didapat " + std::to_string(posisi));
  check(sim::sent("ARRIVE:OK"), "tiba di plat pertama harus OK");
  long travelled = posisi - ZERO_ORIGIN_MM;
  check(travelled >= 300 - STOP_TOLERANCE_MM && travelled <= 300 + STOP_TOLERANCE_MM,
        "jarak tempuh harus ~300 mm, didapat " + std::to_string(travelled));
}

static void test_last_plate_is_12300mm_from_zero() {
  g_case = "ZERO -> @17000 = 12.300 mm (bukan 17.000 mm)";
  sim::reset(0.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(17000);

  long travelled = posisi - ZERO_ORIGIN_MM;
  check(travelled >= 12300 - ((long)sim::PLATE_HALF_MM + 2) &&
            travelled <= 12300 + (long)sim::PLATE_HALF_MM + 2,
        "jarak tempuh harus ~12.300 mm, didapat " + std::to_string(travelled));
  check(sim::sent("ARRIVE:OK"), "tiba di plat terakhir harus OK");
}

static void test_adjacent_plates_are_1000mm() {
  g_case = "plat berdekatan berjarak 1000 mm";
  sim::reset(0.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(5000);
  int afterFirst = posisi;

  sim::clearOutput();
  handlePositionValue(6000);
  int step = posisi - afterFirst;
  check(step >= 1000 - ((long)sim::PLATE_HALF_MM + 2) &&
            step <= 1000 + (long)sim::PLATE_HALF_MM + 2,
        "perpindahan 5 m -> 6 m harus ~1000 mm, didapat " + std::to_string(step));
  check(sim::sent("ARRIVE:OK"), "tiba di plat kedua harus OK");
}

static void test_plate_passed_mid_travel_does_not_stop_motor() {
  g_case = "plat 5 m terlewat saat @8000 tidak menghentikan motor";
  // Operator memulai pengujian di titik 8 m, jadi plat 5 m (dan 6 m, 7 m)
  // dilewati di tengah perjalanan. A0 akan menyala saat dilewati — motor TIDAK
  // boleh berhenti di sana, dan tidak boleh salah melapor sebagai kedatangan.
  sim::reset(0.0, false);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(8000);

  check(sim::sent("ARRIVE:OK"), "harus tiba di 8000 dengan OK");
  long target = atol(sim::field("TARGET").c_str());
  check(target == 8000, "TARGET harus 8000, didapat " + std::to_string(target));
  check(posisi >= 8000 - ((long)sim::PLATE_HALF_MM + 2) &&
            posisi <= 8000 + (long)sim::PLATE_HALF_MM + 2,
        "posisi akhir harus di dalam plat 8000, didapat " + std::to_string(posisi));
  // Plat yang dilewat tetap tercatat di log SENSOR:A0_HIGH ( FLAG=5 ).
  check(sim::sent("FLAG=5"), "plat 5 m yang terlewat harus tercatat di log");
  // Tidak boleh ada OLEH_PLAT: satu ATH saja, di target.
  size_t arriveCount = 0;
  for (size_t at = 0;
       (at = stub_serialOut.find("ARRIVE:", at)) != std::string::npos; at += 7) {
    arriveCount++;
  }
  check(arriveCount == 1,
        "tepat satu laporan kedatangan, didapat " + std::to_string(arriveCount));
}

static void test_sensor_dead_from_zero_stops_at_limit_a1() {
  g_case = "A0 mati total dari ZERO -> merayap sampai limit A1";
  sim::reset(0.0, true /* A0 mati */);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(5000);

  check(sim::sent("ARRIVE:OFF_POINT"), "harus OFF_POINT");
  // A1 simulasi ada di 5300 (lihat sim::reset). Yang penting: batasnya limit
  // fisik, bukan batas rotasi; firmware tidak punya cap 30/60 cm lagi.
  check(posisi >= 5300 - 2 && posisi <= 5300,
        "harus berhenti di A1 5298..5300, didapat " + std::to_string(posisi));
}

// ---------------------------------------------------------------------------
// ATG-6.0 — KOREKSI JARAK MANUAL (maju/mundur saat motor meleset)
// ---------------------------------------------------------------------------
// Semua skenario bermula dari kondisi yang sama: A0 mati total, jadi motor ke
// 5000 berakhir merayap sampai limit A1 simulasi (5300) dan melaporkan
// OFF_POINT.
// Itulah situasi yang membuat popup koreksi muncul di aplikasi.

static void test_koreksi_maju_dan_mundur_tepat_1mm() {
  g_case = "1 klik koreksi = 1 mm tepat";
  sim::reset(0.0, true /* A0 mati */);
  primeCalibration();
  sim::clearOutput();
  handlePositionValue(5000);          // berhenti di ~5299, OFF_POINT
  check(sim::sent("ARRIVE:OFF_POINT"), "harus mulai dari OFF_POINT");

  long sebelum = posisi;
  sim::clearOutput();
  handleKoreksi(+KOREKSI_STEP_MM);
  check(sim::koreksiFieldMm("USED") == KOREKSI_STEP_MM,
        "1 klik harus memakai 1 mm, dipakai " + sim::koreksiField("USED"));
  // Tanpa toleransi "-1": 1 klik = 84 langkah = 0,997 mm yang dibulatkan ke
  // 1 mm terpakai, dan posisi memang harus naik paling sedikit 1 mm. Ambil
  // versi kendur di sini justru menyembunyikan klik yang tidak bergerak.
  check(posisi - sebelum >= KOREKSI_STEP_MM,
        "maju harus menambah posisi ~1 mm, posisi " + std::to_string(posisi));
  check(sim::koreksiFieldMm("LEFT") == KOREKSI_BATAS_MM - KOREKSI_STEP_MM,
        "sisa harus 99 mm, dapat " + sim::koreksiField("LEFT"));

  long setelahMaju = posisi;
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::koreksiFieldMm("USED") == 2 * KOREKSI_STEP_MM,
        "mundur harus memakai jatah lagi, total " + sim::koreksiField("USED"));
  check(posisi <= setelahMaju - KOREKSI_STEP_MM,
        "mundur harus mengurangi posisi ~1 mm, posisi " + std::to_string(posisi));
}

static void test_koreksi_tidak_mengirim_pos_done_atau_arrive() {
  g_case = "koreksi tidak mengirim POS_DONE / ARRIVE";
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(5000);
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  // POS_DONE itulah yang membuka popup & memajukan sekuens. Kalau ikut dikirim,
  // popup terbuka ulang dan motor lompat ke titik berikutnya.
  check(!sim::sent("POS_DONE:"), "koreksi tidak boleh mengirim POS_DONE");
  // ARRIVE: menduduki ref kedatangan di aplikasi; laporan koreksi yang
  // mendudukinya akan terbaca lagi saat POS_DONE titik BERIKUTNYA.
  check(!sim::sent("ARRIVE:"), "koreksi tidak boleh mengirim ARRIVE:");
  check(sim::sent("KOREKSI:"), "harus mengirim KOREKSI:");
}

static void test_koreksi_jatah_berakhir_di_100mm() {
  g_case = "jatah 10 cm habis setelah 100 klik, klik ke-101 ditolak";
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(5000);
  sim::clearOutput();
  for (int i = 0; i < 100; i++) handleKoreksi(-KOREKSI_STEP_MM);
  // 100 klik x 1 mm = 100 mm. Boleh 1 mm kurang karena jumlah langkah
  // dibulatkan ke bawah oleh stepsPerMM.
  check(sim::koreksiFieldMm("USED") >= KOREKSI_BATAS_MM - 1 &&
            sim::koreksiFieldMm("USED") <= KOREKSI_BATAS_MM,
        "terpakai harus ~100 mm, dapat " + sim::koreksiField("USED"));
  check(sim::koreksiFieldMm("LEFT") == 0,
        "sisa harus 0, dapat " + sim::koreksiField("LEFT"));

  long posisiSebelum = posisi;
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::sent("KOREKSI:LIMIT"), "klik ke-101 harus ditolak LIMIT");
  check(posisi == posisiSebelum,
        "motor TIDAK boleh bergerak setelah jatah habis, posisi berubah " +
            std::to_string(posisi - posisiSebelum) + " mm");
  check(sim::koreksiFieldMm("LEFT") == 0, "sisa tetap 0");
}

// ===== ATG-6.1: GESER UJI DISKRIMINASI TANPA JATAH ('!+<mm>' / '!-<mm>') =====
// Operator memakai popup Uji Diskriminasi untuk menyusuri rel mencari tepi
// sensor. Batas 10 cm TIDAK boleh berlaku di sini, tapi batas fisik rel tetap.
static void test_jog_diskriminasi_tanpa_jatah() {
  g_case = "geser '!' tidak dibatasi 10 cm (200 klik tetap jalan)";
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(5000);
  sim::clearOutput();

  // 200 klik x 1 mm = 200 mm — DUA KALI jatah koreksi biasa (100 mm).
  // Posisi awal diambil dari posisi NYATA setelah tiba (motor berhenti di tepi
  // plat, bukan tepat 5000), jadi yang diukur adalah pergeseran relatif.
  long sebelum = posisi;
  for (int i = 0; i < 200; i++) {
    g_injectPacket = "!-1";
    udpEvent();
  }
  long bergeser = posisi - sebelum;
  if (bergeser < 0) bergeser = -bergeser;
  check(bergeser >= 190,
        "harus bergeser ~200 mm melewati batas 100 mm, dapat " +
            std::to_string(bergeser) + " mm");
  check(!sim::sent("KOREKSI:LIMIT"),
        "geser '!' tidak boleh pernah ditolak LIMIT");
  check(koreksiTerpakaiMm == 0,
        "geser '!' tidak boleh memakan jatah koreksi, terpakai " +
            std::to_string(koreksiTerpakaiMm));

  // Jatah koreksi biasa masih utuh untuk dipakai setelahnya.
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::koreksiFieldMm("LEFT") == KOREKSI_BATAS_MM - KOREKSI_STEP_MM,
        "setelah geser '!', jatah koreksi biasa harus masih penuh");
}

static void test_jog_diskriminasi_dua_arah_dan_batas_rel() {
  g_case = "geser '!' dua arah, dan tetap ditolak di ujung rel";
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(5000);
  sim::clearOutput();

  // Maju 50 mm lalu mundur 120 mm (total 170 mm > jatah 100 mm).
  long sebelum = posisi;
  for (int i = 0; i < 50; i++) { g_injectPacket = "!+1"; udpEvent(); }
  for (int i = 0; i < 120; i++) { g_injectPacket = "!-1"; udpEvent(); }
  long bersih = posisi - sebelum; // negatif = mundur
  check(bersih <= -60,
        "mundur total harus ~70 mm bersih, dapat " + std::to_string(bersih) + " mm");
  check(!sim::sent("KOREKSI:LIMIT"), "dua arah tidak boleh kena LIMIT");

  // Batas fisik: di ujung bawah rel, mundur harus ditolak END_LIMIT, bukan
  // digerakkan melewati rel.
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(ZERO_ORIGIN_MM);
  sim::clearOutput();
  for (int i = 0; i < 5; i++) { g_injectPacket = "!-1"; udpEvent(); }
  check(sim::sent("KOREKSI:END_LIMIT") || posisi >= ZERO_ORIGIN_MM,
        "geser '!' di ujung rel tidak boleh mendorong pillar keluar rel, posisi " +
            std::to_string(posisi));
}

static void test_jog_diskriminasi_dari_atas_plat() {
  g_case = "geser '!' dari atas plat target tidak berhenti di langkah pertama";
  sim::reset(0.0, false);
  primeCalibration();
  handlePositionValue(5000);  // berhenti di plat 5 m, A0 HIGH
  check(sim::sent("ARRIVE:OK"), "titik awal harus berhenti di plat (A0 HIGH)");
  sim::clearOutput();

  long expected = posisi;
  for (int i = 0; i < 5; i++) {
    g_injectPacket = "!+2";
    udpEvent();
    expected += 2;
    long selisih = posisi - expected;
    if (selisih < 0) selisih = -selisih;
    check(selisih <= 1,
          "geser maju 2 mm harus benar-benar bergerak, selisih " +
              std::to_string(selisih) + " mm");
  }
  for (int i = 0; i < 5; i++) {
    g_injectPacket = "!-2";
    udpEvent();
    expected -= 2;
    long selisih = posisi - expected;
    if (selisih < 0) selisih = -selisih;
    check(selisih <= 1,
          "geser mundur 2 mm harus benar-benar bergerak, selisih " +
              std::to_string(selisih) + " mm");
  }
  check(!sim::sent("KOREKSI:OFF_POINT"),
        "geser yang memenuhi jarak harus dilaporkan OK");
}

static void test_jog_diskriminasi_butuh_zero() {
  g_case = "geser '!' tetap butuh ZERO (keselamatan)";
  sim::reset(0.0, false); // belum ZERO
  sim::clearOutput();
  g_injectPacket = "!+1";
  udpEvent();
  check(sim::sent("KOREKSI:NOT_ZEROED"), "tanpa ZERO harus NOT_ZEROED");
  check(posisi == 0, "motor tidak boleh bergerak tanpa ZERO");
}

static void test_koreksi_jatah_bersama_dua_arah() {
  g_case = "jatah dipakai BERSAMA oleh maju dan mundur";
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(5000);
  sim::clearOutput();
  // 40x maju (40 mm) lalu 60x mundur (60 mm) = 100 mm total.
  for (int i = 0; i < 40; i++) handleKoreksi(+KOREKSI_STEP_MM);
  check(sim::koreksiFieldMm("USED") == 40 * KOREKSI_STEP_MM,
        "40x maju = 40 mm, dapat " + sim::koreksiField("USED"));
  check(sim::koreksiFieldMm("LEFT") == 60,
        "sisa harus 60 mm, dapat " + sim::koreksiField("LEFT"));
  for (int i = 0; i < 60; i++) handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::koreksiFieldMm("USED") == 100 * KOREKSI_STEP_MM,
        "total harus 100 mm (bukan 40 mm saja), dapat " + sim::koreksiField("USED"));
  check(sim::koreksiFieldMm("LEFT") == 0, "sisa habis");

  long posisiSebelum = posisi;
  sim::clearOutput();
  handleKoreksi(+KOREKSI_STEP_MM);
  check(sim::sent("KOREKSI:LIMIT"),
        "maju lagi setelah 100 mm harus ditolak, dapat " + sim::koreksiField("LEFT"));
  check(posisi == posisiSebelum, "motor tidak boleh bergerak");
}

static void test_koreksi_jatah_reset_per_titik_uji() {
  g_case = "jatah di-reset di titik uji berikutnya";
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(5000);
  for (int i = 0; i < 3; i++) handleKoreksi(-KOREKSI_STEP_MM);
  check(koreksiTerpakaiMm == 3 * KOREKSI_STEP_MM, "harus terpakai 3 mm");

  sim::clearOutput();
  handlePositionValue(6000);  // titik uji berikutnya
  check(koreksiTerpakaiMm == 0,
        "jatah harus reset ke 0, sisa " + std::to_string(koreksiTerpakaiMm));
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::koreksiFieldMm("USED") == KOREKSI_STEP_MM,
        "klik pertama di titik baru harus mulai dari 0, dapat " +
            sim::koreksiField("USED"));
}

static void test_koreksi_ditolak_di_ujung_rel() {
  g_case = "koreksi ditolak di ujung rel (tidak melewati limit A1)";
  sim::reset(0.0, true);
  primeCalibration();
  // Tepat DI limit A1 ujung atas (17700): dengan langkah 1 mm, "beberapa mm di
  // bawah limit" sudah pasti masih boleh, jadi ujung rel hanya bisa diuji dari
  // posisi limit itu sendiri.
  setPosisi(HOME_ORIGIN_MM);
  moveTargetMm = HOME_ORIGIN_MM;
  sim::clearOutput();
  handleKoreksi(+KOREKSI_STEP_MM);
  check(sim::sent("KOREKSI:END_LIMIT"), "maju harus ditolak END_LIMIT");
  check(posisi == HOME_ORIGIN_MM, "motor tidak boleh bergerak");

  // Sama di ujung bawah (4700).
  setPosisi(ZERO_ORIGIN_MM);
  moveTargetMm = ZERO_ORIGIN_MM;
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::sent("KOREKSI:END_LIMIT"), "mundur harus ditolak END_LIMIT");
  check(posisi == ZERO_ORIGIN_MM, "motor tidak boleh bergerak");

  // Masih di dalam rel -> BOLEH.
  setPosisi(ZERO_ORIGIN_MM + 100);
  moveTargetMm = ZERO_ORIGIN_MM;
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(!sim::sent("KOREKSI:END_LIMIT"), "di dalam rel harus boleh");
  check(sim::koreksiFieldMm("USED") == KOREKSI_STEP_MM, "harus benar-benar bergerak");
}

static void test_koreksi_butuh_kalibrasi() {
  g_case = "koreksi butuh ZERO (HOME tidak lagi wajib)";
  sim::reset(0.0, true);
  setPosisi(ZERO_ORIGIN_MM);
  moveTargetMm = 5000;
  koreksiTerpakaiMm = 0;  // skenario ini tidak lewat handlePositionValue

  homeDone = false;
  zeroDone = false;
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::sent("KOREKSI:NOT_ZEROED"), "tanpa ZERO harus NOT_ZEROED");
  check(koreksiTerpakaiMm == 0, "jatah tidak boleh terpakai");

  // ATG-6.1: ZERO saja (tanpa HOME) sudah cukup membuka koreksi.
  zeroDone = true;
  // Jangan mulai dari tepi rel: dengan langkah 1 mm, 1 mm di bawah ZERO sudah
  // kena END_LIMIT dan assertion "harus boleh" lolos tanpa gerakan apa pun.
  setPosisi(ZERO_ORIGIN_MM + 100);
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(!sim::sent("KOREKSI:NOT_"), "setelah ZERO (tanpa HOME) harus boleh");
  check(sim::koreksiFieldMm("USED") == KOREKSI_STEP_MM,
        "gerakan harus benar-benar diterima, dapat " + sim::koreksiField("USED"));
}

// ATG-6.1: inti perubahan alur operator — ZERO boleh dijalankan LANGSUNG tanpa
// HOME, dan setelah ZERO titik uji (@<mm>) juga boleh tanpa HOME.
static void test_zero_tanpa_home() {
  g_case = "ZERO tanpa HOME langsung boleh (ATG-6.1)";
  sim::reset(0.0, false);
  setPosisi(10000);         // di tengah rel, belum pernah HOME
  sim::g_limitHigh = true;  // A1 terpicu: motor mentok limit ZERO

  sim::clearOutput();
  handlePositionValue(0);   // '@0' = kalibrasi ZERO
  check(sim::sent("ZERO_DONE"), "ZERO tanpa HOME harus ZERO_DONE");
  check(zeroDone, "flag zeroDone harus menyala");
  check(!homeDone, "HOME tidak boleh ikut dinyalakan");
  check(posisi == ZERO_ORIGIN_MM, "posisi harus di titik ZERO");

  // Setelah ZERO (masih tanpa HOME) titik uji harus bisa dijalankan.
  sim::g_limitHigh = false;  // lepas limit ZERO: A0 yang menentukan berhenti
  sim::clearOutput();
  handlePositionValue(6000);
  check(!sim::sent("NOT_ZEROED"), "setelah ZERO tidak boleh NOT_ZEROED");
  check(sim::sent("POS_DONE:6000"), "titik uji harus sampai: " + stub_serialOut);
}

static void test_koreksi_masuk_toleransi_menghapus_peringatan() {
  g_case = "koreksi sampai masuk toleransi -> status jadi OK";
  sim::reset(0.0, true /* A0 mati saat tiba */);
  primeCalibration();
  handlePositionValue(5000);        // OFF_POINT di ~5300 (limit A1 simulasi)
  check(sim::sent("ARRIVE:OFF_POINT"), "harus mulai dari OFF_POINT");

  // Simulasikan pillar yang sudah dikembalikan ke dekat plat (dalam jendela
  // 30 mm dan di atas plat) setelah A0 pulih, lalu koreksi 1 mm. Harus
  // di-vonis OK: peringatan hilang, tapi popup tetap terbuka untuk operator
  // mengisi nilai.
  sim::g_sensorDead = false;
  setPosisi(5010);                  // dalam jendela ±30 mm dari target 5000
  moveTargetMm = 5000;
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);  // 5010 -> 5009
  check(sim::sent("KOREKSI:OK"), "status harus OK, bukan OFF_POINT");
  long delta = sim::koreksiFieldMm("DELTA");
  check(delta > -STOP_TOLERANCE_MM && delta < STOP_TOLERANCE_MM,
        "delta harus di dalam toleransi, dapat " + sim::koreksiField("DELTA"));
  check(sim::koreksiFieldMm("TARGET") == 5000,
        "TARGET harus tetap target titik uji 5000, dapat " + sim::koreksiField("TARGET"));
}

static void test_koreksi_masih_meleset_tetap_off_point() {
  g_case = "koreksi yang belum cukup tetap OFF_POINT (popup tak boleh hilang)";
  sim::reset(0.0, true);
  primeCalibration();
  handlePositionValue(5000);   // berhenti di ~5299
  // Geser ke posisi yang jauh dari plat supaya A0 tidak mengonfirmasi walau hidup.
  // -> 5299, masih jauh dari 5000
  sim::g_sensorDead = false;
  setPosisi(5300);
  moveTargetMm = 5000;
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::sent("KOREKSI:OFF_POINT"),
        "harus tetap OFF_POINT supaya operator tahu belum tepat");
  check(sim::koreksiFieldMm("DELTA") == 299,
        "delta harus +299, dapat " + sim::koreksiField("DELTA"));
}

static void test_koreksi_ditolak_tanpa_tujuan_dan_langkah_nol() {
  g_case = "koreksi ditolak tanpa target aktif / langkah 0";
  sim::reset(0.0, true);
  primeCalibration();
  setPosisi(6000);
  moveTargetMm = -1;            // tidak ada titik uji yang sedang berjalan
  sim::clearOutput();
  handleKoreksi(-KOREKSI_STEP_MM);
  check(sim::sent("KOREKSI:NO_TARGET"), "tanpa target harus NO_TARGET");

  moveTargetMm = 6000;
  sim::clearOutput();
  handleKoreksi(0);             // '@+' tanpa angka -> langkah 0
  check(sim::sent("KOREKSI:BAD_STEP"), "langkah 0 harus BAD_STEP");
  check(posisi == 6000, "motor tidak boleh bergerak");
}

static void test_jabat_tangan_kapabilitas_ping() {
  g_case = "ping 'y'=jabat tangan kapabilitas koreksi";
  sim::reset(0.0, false);
  sim::clearOutput();
  handleCommand('y');

  // Balasan ping ini yang menentukan apakah aplikasi BOLEH mengirim "@+<mm>".
  // Kalau berubah jadi "OK" polos, firmware lama tidak akan pernah menyatakan
  // mendukung — dan aplikasi akan mematikan tombolnya selamanya.
  check(sim::sent("OK;"), "awalan harus 'OK;' — 'OK' polos tidak dianggap jabat tangan");
  check(sim::sent("KOREKSI=1"), "harus melaporkan KOREKSI=1 (mendukung koreksi)");
  check(sim::sent("FW=6.1"), "harus melaporkan versi firmware");
  // Angkanya harus ikut terkirim, bukan hanya boolean: mengubahnya di satu
  // sisi saja akan membuat tampilan bertentangan dengan gerakan nyata.
  const std::string stepHarus = std::string("STEP=") + std::to_string(KOREKSI_STEP_MM);
  const std::string maxHarus = std::string("MAX=") + std::to_string(KOREKSI_BATAS_MM);
  check(sim::sent(stepHarus.c_str()),
        "langkah koreksi yang dilaporkan harus " + stepHarus);
  check(sim::sent(maxHarus.c_str()),
        "jatah koreksi yang dilaporkan harus " + maxHarus);

  // Ping harus TIDAK mengubah state apa pun — hanya jabat tangan.
  check(!homeDone && !zeroDone, "ping tidak boleh mengubah status kalibrasi");
  check(moveTargetMm == -1, "ping tidak boleh mengaktifkan titik uji");
  check(koreksiTerpakaiMm == 0, "ping tidak boleh mengubah jatah koreksi");
}

// 'i' = baca status untuk controller hardware ATG-6.0-Controller. Yang diuji
// di sini bukan cuma "balasannya ada", tapi tiga hal yang membuat perintah ini
// boleh dipakai sebagai pertanyaan: (a) ia membocorkan status kalibrasi, (b) ia
// TIDAK MENGGERAKKAN motor apa pun pun, (c) ia tidak mengotori balasan 'y'.
// Tanpa (b) perintah ini sama berbahayanya dengan '%' atau '-' — justru itu
// sebabnya dulu tidak ada jalur aman untuk bertanya.
static void test_baca_status_tidak_menggerakkan_motor() {
  g_case = "baca status 'i' aman dan membocorkan status";

  // --- (1) belum terkalibrasi ---
  sim::reset(0.0, false);
  sim::clearOutput();
  handleCommand('i');
  check(sim::sent("STAT;HOME=0;ZERO=0"),
        "sebelum kalibrasi harus melaporkan HOME=0;ZERO=0");
  check(sim::sent("MOVING=0"), "harus melaporkan MOVING=0");
  check(sim::sent("ESTOP=0"), "harus melaporkan ESTOP=0");
  check(!sim::sent("MAJU") && !sim::sent("MUNDUR") && !sim::sent("HOME_DONE"),
        "bertanya tidak boleh memicu gerakan kalibrasi");
  check(posisi == 0, "posisi tidak boleh berubah saat bertanya");

  // --- (2) sudah HOME, belum ZERO ---
  homeDone = true;
  sim::clearOutput();
  handleCommand('i');
  check(sim::sent("STAT;HOME=1;ZERO=0"),
        "setelah HOME harus melaporkan HOME=1;ZERO=0");

  // --- (3) sudah HOME + ZERO, motor di titik ZERO ---
  primeCalibration();
  sim::clearOutput();
  handleCommand('i');
  check(sim::sent("HOME=1;ZERO=1"),
        "setelah HOME+ZERO harus melaporkan HOME=1;ZERO=1");
  const std::string posHarus =
      std::string("POS=") + std::to_string(ZERO_ORIGIN_MM);
  check(sim::sent(posHarus.c_str()),
        "harus melaporkan posisi apa adanya, diharapkan " + posHarus);
  check(!sim::sent("MAJU") && !sim::sent("MUNDUR"),
        "bertanya tidak boleh memicu gerakan posisi");
  check(posisi == ZERO_ORIGIN_MM, "posisi tidak boleh berubah saat bertanya");
  check(zeroDone, "status kalibrasi tidak boleh dihapus oleh 'i'");

  // --- (4) saat motor sedang bergerak: harus ikut terlaporkan ---
  posisiBergerak = true;
  sim::clearOutput();
  handleCommand('i');
  check(sim::sent("MOVING=1"), "harus melaporkan MOVING=1 saat gerak");
  posisiBergerak = false;

  // --- (5) saat E-STOP aktif ---
  estopActive = true;
  sim::clearOutput();
  handleCommand('i');
  check(sim::sent("ESTOP=1"), "harus melaporkan ESTOP=1");
  estopActive = false;

  // --- (6) tidak mengotori jabat tangan kapabilitas ---
  sim::clearOutput();
  handleCommand('y');
  check(!sim::sent("STAT;"), "balasan 'y' tidak boleh memuat STAT");
  check(sim::sent("OK;"), "balasan 'y' harus tetap berawalan 'OK;'");
  check(sim::sent("KOREKSI=1"),
        "balasan 'y' harus tetap melaporkan KOREKSI=1");
}

int main() {
  // WAJIB: pasang hook sensor SEBELUM apa pun. Tanpa ini digitalRead(A0)
  // selalu LOW dan semua skenario berakhir salah.
  stubDigitalReadHook = sim::senseHook;

  setup();  // menginisialisasi stepsPerMM (butuh stub Ethernet agar tidak hang)

  printf("=== UJI LOGIKA GERBANG BERHENTI (firmware asli) ===\n");
  printf("Berhenti normal: A0 HIGH pada plat target (bukan batas rotasi)\n");
  printf("A0 mati/plat hilang: berhenti di limit A1 / E-STOP\n");
  printf("ZERO_ORIGIN_MM = %d, HOME_ORIGIN_MM = %d\n\n", ZERO_ORIGIN_MM,
         HOME_ORIGIN_MM);

  test_sensor_confirms_at_target();
  test_small_drift_still_confirms();
  test_drift_absorbed_by_plate_width();
  test_large_drift_still_confirmed_by_sensor();
  test_sensor_dead_stops_at_limit_a1();
  test_early_button_press_does_not_stop_motor();
  test_stray_sensor_high_with_dead_plate_reports_offpoint();
  test_downward_also_works();
  test_downward_stops_at_first_high();
  test_downward_with_drift_stops_at_first_high();
  test_downward_offset_350_still_finds_plate();
  test_downward_14m_large_offset_stops_at_plate();
  test_downward_sensor_dead_stops_at_limit_a1();
  test_koreksi_down_stays_exact();
  test_position_not_rounded_to_whole_meter();

  printf("--- geometri rel (koreksi titik nol) ---\n");
  test_no_phantom_plate_before_first();
  test_calibration_sets_scale_origin();
  test_first_move_from_zero_is_300mm();
  test_last_plate_is_12300mm_from_zero();
  test_adjacent_plates_are_1000mm();
  test_plate_passed_mid_travel_does_not_stop_motor();
  test_sensor_dead_from_zero_stops_at_limit_a1();

  printf("--- ATG-6.0: koreksi jarak manual (maju/mundur) ---\n");
  printf("KOREKSI_STEP_MM = %d mm, KOREKSI_BATAS_MM = %d mm\n\n",
         KOREKSI_STEP_MM, KOREKSI_BATAS_MM);
  test_koreksi_maju_dan_mundur_tepat_1mm();
  test_koreksi_tidak_mengirim_pos_done_atau_arrive();
  test_koreksi_jatah_berakhir_di_100mm();
  test_jog_diskriminasi_tanpa_jatah();
  test_jog_diskriminasi_dua_arah_dan_batas_rel();
  test_jog_diskriminasi_dari_atas_plat();
  test_jog_diskriminasi_butuh_zero();
  test_koreksi_jatah_bersama_dua_arah();
  test_koreksi_jatah_reset_per_titik_uji();
  test_koreksi_ditolak_di_ujung_rel();
  test_koreksi_butuh_kalibrasi();
  test_zero_tanpa_home();
  test_koreksi_masuk_toleransi_menghapus_peringatan();
  test_koreksi_masih_meleset_tetap_off_point();
  test_koreksi_ditolak_tanpa_tujuan_dan_langkah_nol();
  test_jabat_tangan_kapabilitas_ping();

  printf("--- ATG-6.0: baca status 'i' (controller hardware) ---\n");
  test_baca_status_tidak_menggerakkan_motor();

  printf("\nlulus: %d, gagal: %d\n", g_pass, g_fail);
  return g_fail == 0 ? 0 : 1;
}