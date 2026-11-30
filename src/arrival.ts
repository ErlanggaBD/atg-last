/**
 * Pemilih status kedatangan motor — ATG-5.0
 *
 * Firmware mengirim dua pesan berurutan setiap kali motor berhenti di satu titik:
 *
 *   ARRIVE:OK;POS=<mm>;TARGET=<mm>;DELTA=<mm>;SENDP=<mm>      (Kondisi 1)
 *   ARRIVE:OFF_POINT;POS=<mm>;TARGET=<mm>;DELTA=<mm>;SENSOR=FAIL   (Kondisi 2)
 *   POS_DONE:<mm>
 *
 * `ARRIVE:` berdiri sendiri dan TIDAK boleh disambung ke `POS_DONE:` — aplikasi
 * versi lama mem-parse POS_DONE dengan `Number(p.substring(9))` dan akan dapat
 * NaN kalau formatnya berubah.
 *
 * Makna kedua kondisi:
 *   OK         → jarak ROTASI sudah di dalam toleransi DAN sensor A0 HIGH di
 *                atas plat. Titik ini aman, popup biasa.
 *   OFF_POINT  → acuan rotasi sudah tercapai tetapi sensor A0 tidak mengonfirmasi
 *                (plat terlewat, sensor mati, atau ada tekan di luar titik).
 *                Motor sudah berhenti pada posisi sebenarnya, yang bisa sedikit
 *                MELESET dari target. Popup WAJIB tampil dengan peringatan dan
 *                operator yang memutuskan: isi nilai atau lewati titik.
 */
export type ArrivalStatus = 'OK' | 'OFF_POINT';

export interface ArrivalReport {
  status: ArrivalStatus;
  /** Posisi pillar saat berhenti, hasil hitungan rotasi (mm). */
  posMm: number;
  /** Posisi titik uji yang dituju (mm). */
  targetMm: number;
  /** posMm - targetMm, bertanda. Positif = motor meleset melewati target. */
  deltaMm: number;
}

const ARRIVE_PREFIX = 'ARRIVE:';

/**
 * Urai pesan ARRIVE: firmware. Mengembalikan null kalau pesannya bukan ARRIVE:
 * atau angkanya tidak lengkap — pemanggil lalu memperlakukan kedatangan sebagai
 * tidak terkonfirmasi, bukan menebak.
 */
export function parseArriveMessage(raw: string): ArrivalReport | null {
  const text = String(raw).trim();
  if (!text.startsWith(ARRIVE_PREFIX)) return null;

  const parts = text.slice(ARRIVE_PREFIX.length).split(';');
  const head = parts[0] ?? '';

  let status: ArrivalStatus | null = null;
  if (head === 'OK') status = 'OK';
  else if (head === 'OFF_POINT') status = 'OFF_POINT';
  if (status === null) return null; // status tidak dikenal -> jangan diasumsikan aman

  const num = (key: string): number => {
    const prefix = `${key}=`;
    const hit = parts.slice(1).find((segment) => segment.startsWith(prefix));
    if (hit === undefined) return NaN;
    const raw = hit.slice(prefix.length).trim();
    // Number('') bernilai 0 dan lolos uji isFinite — jadi string kosong harus
    // ditolak eksplisit, kalau tidak "POS=" salah-terbaca sebagai 0 mm.
    if (raw === '') return NaN;
    return Number(raw);
  };

  const posMm = num('POS');
  const targetMm = num('TARGET');
  const deltaMm = num('DELTA');

  if (!Number.isFinite(posMm) || !Number.isFinite(targetMm) || !Number.isFinite(deltaMm)) {
    return null;
  }

  return { status, posMm, targetMm, deltaMm };
}

/** Selisih dalam cm, dibulatkan 1 desimal, untuk ditampilkan ke operator. */
export function formatDeltaCm(deltaMm: number): string {
  const cm = Math.abs(deltaMm) / 10;
  const text = cm.toFixed(1);
  return deltaMm > 0 ? `meleset ${text} cm` : `kurang ${text} cm`;
}

// ===========================================================================
// ATG-6.0 — KOREKSI JARAK MANUAL (maju/mundur saat motor meleset)
// ===========================================================================
// Firmware menerima '@+<mm>' (maju, posisi bertambah, arah 17 m) dan '@-<mm>'
// (mundur, posisi berkurang, arah 4,7 m), lalu menjawab dengan satu pesan
// "KOREKSI:..." yang tidak pernah mengirim POS_DONE:.

/** Panjang satu klik tombol koreksi — cerminan KOREKSI_STEP_MM di firmware. */
export const KOREKSI_STEP_MM = 1;

/**
 * Berapa lama menunggu balasan `KOREKSI:` sebelum tombol dihidupkan kembali.
 *
 * Dipakai sebagai jaring pengaman, bukan sebagai pengaturan normal: pada
 * pemakaian biasa balasan datang dalam hitungan milidetik. Yang ditunggu
 * jaring ini hanya kasus balasan hilang (paket UDP hilang, atau board mati di
 * tengah gerakan), supaya tombol tidak terkunci permanen.
 */
export const KOREKSI_BALASAN_TIMEOUT_MS = 8000;

/**
 * Jatah koreksi per titik uji — cerminan KOREKSI_BATAS_MM di firmware.
 * Nilainya hanya untuk tampilan awal SEBELUM balasan pertama masuk; setelah
 * itu angka resmelen firm's firmware yang dipakai, karena firmware yang
 * menegakkan batasnya.
 */
export const KOREKSI_MAX_MM = 100;

/**
 * Batas ATAS jarak satu kali geser Uji Diskriminasi (mm) — bukan kuota.
 *
 * Uji Diskriminasi memang sengaja tanpa jatah 10 cm: operator menyusuri rel
 * untuk mencari tepi sensor. Angka ini hanya pengaman teknis agar nilai yang
 * diketik tidak melampaui panjang rel (4,7 m..17,7 m = 13.000 mm) dan tidak
 * membuat `int` 16-bit di firmware overflow. Nilai normal (1..ratusan mm)
 * tidak pernah tersentuh batas ini.
 */
export const GESER_MAX_MM = 13000;

/**
 * Perkiraan waktu tempuh per mm untuk geser Uji Diskriminasi, dipakai menghitung
 * jaring pengaman balasan. Motor berjalan sekitar 84 langkah/mm pada mode
 * lambat (±84 ms/mm); 125 ms/mm memberi margin ±50%.
 */
export const GESER_TIMEOUT_PER_MM_MS = 125;

/**
 * Batas tunggu balasan `KOREKSI:` untuk satu kali geser. Jarak jauh wajar
 * memakan waktu lebih lama, jadi batasnya ikut membesar — kalau tidak, tombol
 * Geser hidup kembali di tengah gerakan yang masih berjalan.
 */
export function geserTimeoutMs(distanceMm: number): number {
  const mm = Number.isFinite(distanceMm) ? Math.max(0, Math.ceil(distanceMm)) : 0;
  return KOREKSI_BALASAN_TIMEOUT_MS + mm * GESER_TIMEOUT_PER_MM_MS;
}

/**
 * Sisa jatah dalam hitungan klik penuh, atau null kalau sudah tidak ada satu
 * klik pun yang muat — inilah yang menentukan tombol hidup atau mati.
 *
 * Sisa yang TIDAK habis bulat ikut dianggap habis. Contoh: sisa 0,5 mm. Kalau
 * dibulatkan ke atas jadi "1 klik lagi", tombolnya menyala tapi firmware tetap
 * menolak (`terpakai + 1 mm > 100 mm`), jadi operator menekan tombol yang
 * memang sudah mati. Aturan disables-nya harus sama persis dengan threshold
 * firmware: satu klik harus benar-benar muat.
 */
export function koreksiClicks(leftMm: number): number | null {
  const clicks = Math.floor(leftMm / KOREKSI_STEP_MM);
  return clicks >= 1 ? clicks : null;
}

/** Petunjuk singkat untuk setiap status penolakan dari firmware. */
export const KOREKSI_NOTICE: Readonly<Record<string, string>> = {
  LIMIT: 'Jatah koreksi 10 cm sudah habis. Motor tidak digerakkan lagi.',
  END_LIMIT: 'Sudah di ujung rel — koreksi tidak bisa melewati limit.',
  BUSY: 'Motor sedang bergerak. Tunggu sebentar lalu coba lagi.',
  BAD_STEP: 'Perintah koreksi tidak terbaca. Coba lagi.',
  NO_TARGET: 'Tidak ada titik uji yang sedang berjalan.',
  NOT_HOMED: 'Belum HOME — jalankan kalibrasi HOME dulu.',
  NOT_ZEROED: 'Belum ZERO — jalankan kalibrasi ZERO dulu.'
};

/**
 * State koreksi yang dipegang aplikasi selama popup terbuka.
 *
 * Sengaja dipisah dari `offPoint`: begitu koreksi mengembalikan posisi ke dalam
 * jendela toleransi, offPoint menjadi null dan peringatan meleset hilang — tapi
 * tombol koreksi harus tetap ada supaya operator boleh terus mengoreksi sampai
 * jatah habis. Kalau panel dikendalikan `offPoint`, tombolnya ikut lenyap tepat
 * di saat operator masih membutuhkannya.
 */
export interface CorrectionState {
  /** Sisa jatah koreksi (mm). 0 = tombol harus mati. */
  leftMm: number;
  /**
   * Sisa jatah dalam hitungan klik penuh (>= 1), atau null kalau tidak ada
   * klik yang masih muat. Selalu dari `koreksiClicks(leftMm)` — jangan
   * dihitung ulang di tempat lain, atau aturan hidup/mati tombolnya bisa
   * berbeda dari threshold yang dipakai firmware.
   */
  clicksLeft: number | null;
  /** true sambil menunggu balasan firmware — tombol dinonaktifkan. */
  pending: boolean;
  /** Alasan penolakan terakhir, atau null kalau koreksi terakhir berhasil. */
  notice: string | null;
  /** true kalau koreksi terakhir membuat posisi masuk toleransi. */
  inTolerance: boolean;
}

// ===========================================================================
// ATG-6.0 — KOREKSI JARAK MANUAL (maju/mundur saat motor meleset)
// ===========================================================================

/** Balasan firmware untuk satu perintah koreksi '@+<mm>' / '@-<mm>'. */
export type KoreksiStatus =
  | 'OK'           // koreksi berhasil: sudah di dalam toleransi + A0 mengonfirmasi
  | 'OFF_POINT'    // koreksi berhasil bergerak, tapi belum tepat — boleh koreksi lagi
  | 'LIMIT'        // jatah 10 cm habis; motor TIDAK digerakkan
  | 'END_LIMIT'    // sudah di ujung rel; motor TIDAK digerakkan
  | 'BUSY'         // ada gerakan posisi lain yang sedang berjalan
  | 'BAD_STEP'     // '@+' / '@-' tanpa angka
  | 'NO_TARGET'    // tidak ada titik uji yang sedang berjalan
  | 'NOT_HOMED'    // belum HOME
  | 'NOT_ZEROED';  // sudah HOME, belum ZERO

/**
 * Yang TIDAK ada di sini: `POS_DONE:`. Koreksi sengaja tidak mengirimnya, karena
 * POS_DONE itulah yang membuka popup dan memajukan sekuens — kalau ikut dikirim,
 * popup terbuka ulang dan motor melompat ke titik berikutnya padahal operator
 * masih sedang mengoreksi. Itu juga alasan firmware memakai awalan "KOREKSI:"
 * dan bukan "ARRIVE:": laporan koreksi tidak boleh menduduki ref kedatangan,
 * karena bisa terbaca lagi saat POS_DONE titik berikutnya datang.
 */
export interface KoreksiReport {
  status: KoreksiStatus;
  /** true kalau motor benar-benar bergerak (hanya OK / OFF_POINT). */
  moved: boolean;
  /** Posisi pillar terbaru (mm). Hanya ada kalau motor bergerak. */
  posMm: number | null;
  /** Target TITIK UJI (mm), bukan target koreksi — delta selalu diukur dari ini. */
  targetMm: number | null;
  /** posMm - targetMm, bertanda. */
  deltaMm: number | null;
  /** Total koreksi yang sudah terpakai di titik ini (mm). */
  usedMm: number;
  /** Sisa jatah koreksi (mm). 0 = tombol harus dimatikan. */
  leftMm: number;
}

const KOREKSI_PREFIX = 'KOREKSI:';

const KOREKSI_MOVED: ReadonlySet<KoreksiStatus> = new Set<KoreksiStatus>(['OK', 'OFF_POINT']);

/** Hasil jabat tangan kapabilitas dengan firmware. */
export interface FirmwareInfo {
  /** Versi firmware yang dilaporkan, mis. "6.0". null kalau tidak ada. */
  version: string | null;
  /** true HANYA kalau firmware menyatakan mendukung koreksi manual. */
  koreksi: boolean;
  /** Ukuran langkah koreksi yang dilaporkan firmware (mm). null kalau tidak ada. */
  stepMm: number | null;
  /** Jatah total koreksi yang dilaporkan firmware (mm). null kalau tidak ada. */
  maxMm: number | null;
  /**
   * ATG-6.1: true kalau firmware mendukung geser Uji Diskriminasi TANPA jatah
   * ('!+<mm>' / '!-<mm>'). Firmware lama tidak punya ini, jadi aplikasi
   * jatuh kembali ke '@+<mm>' / '@-<mm>' (dibatasi 10 cm).
   */
  jog: boolean;
}

/**
 * Urai balasan ping firmware. Firmware lama membalas `OK` polos; firmware
 * ATG-6.0 membalas `OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100`.
 *
 * Mengembalikan null kalau pesan ini BUKAN balasan ping, sehingga pemanggil
 * bisa membiarkan yang lain masuk jalur log biasa. Pesan `OK` polos
 * menghasilkan objek dengan `koreksi: false`, dan itulah yang dibutuhkan:
 * aplikasi lalu berhenti mengirim `@+<mm>` / `@-<mm>` sama sekali.
 */
export function parseFirmwareInfo(raw: string): FirmwareInfo | null {
  const text = String(raw).trim();
  // Awalan sengaja 'OK' saja (bukan 'OK;'): firmware yang belum tahu
  // kapabilitas membalas polos dan itu juga harus dibaca sebagai "tahu,
  // tapi tidak mendukung".
  if (!text.startsWith('OK')) return null;

  const parts = text.split(';');
  const read = (key: string): string | null => {
    const prefix = `${key}=`;
    const hit = parts.slice(1).find((segment) => segment.startsWith(prefix));
    if (hit === undefined) return null;
    const value = hit.slice(prefix.length).trim();
    return value === '' ? null : value;
  };

  const numOrNull = (key: string): number | null => {
    const raw2 = read(key);
    if (raw2 === null) return null;
    const n = Number(raw2);
    return Number.isFinite(n) ? n : null;
  };

  // Hanya "1" yang dihitung mendukung. Nilai lain ("0", "ya", kosong) berarti
  // tidak — dan defaultnya TIDAK mengirim perintah koreksi ke firmware yang
  // jawabannya tidak tegas.
  const koreksi = read('KOREKSI') === '1';
  // JOG hanya masuk akal kalau koreksi juga didukung (perintah '!' memakai
  // jalur gerak yang sama), jadi keduanya harus '1'.
  const jog = koreksi && read('JOG') === '1';
  const version = read('FW');

  // Pesan `OK` polos: bukan handshake sama sekali, hanya heartbeat.
  if (version === null && !koreksi && parts.length === 1) {
    return { version: null, koreksi: false, stepMm: null, maxMm: null, jog: false };
  }
  return {
    version,
    koreksi,
    stepMm: numOrNull('STEP'),
    maxMm: numOrNull('MAX'),
    jog
  };
}

/**
 * Urai pesan KOREKSI: firmware. Mengembalikan null kalau pesannya bukan
 * KOREKSI:, statusnya tidak dikenal, atau angka vitalnya rusak — pemanggil lalu
 * mempertahankan tampilan yang ada, bukan menampilkan angka karangan.
 */
export function parseKoreksiMessage(raw: string): KoreksiReport | null {
  const text = String(raw).trim();
  if (!text.startsWith(KOREKSI_PREFIX)) return null;

  const parts = text.slice(KOREKSI_PREFIX.length).split(';');
  const head = parts[0] ?? '';

  const known: ReadonlySet<KoreksiStatus> = new Set<KoreksiStatus>([
    'OK', 'OFF_POINT', 'LIMIT', 'END_LIMIT', 'BUSY', 'BAD_STEP',
    'NO_TARGET', 'NOT_HOMED', 'NOT_ZEROED'
  ]);
  if (!known.has(head as KoreksiStatus)) return null;
  const status = head as KoreksiStatus;

  const num = (key: string): number => {
    const prefix = `${key}=`;
    const hit = parts.slice(1).find((segment) => segment.startsWith(prefix));
    if (hit === undefined) return NaN;
    const value = hit.slice(prefix.length).trim();
    if (value === '') return NaN; // Number('') = 0 dan lolos isFinite
    return Number(value);
  };

  // USED / LEFT wajib ada di SEMUA balasan (termasuk yang ditolak) — itulah
  // yang membuat tombol bisa langsung dimatikan begitu jatah habis.
  const usedMm = num('USED');
  const leftMm = num('LEFT');
  if (!Number.isFinite(usedMm) || !Number.isFinite(leftMm)) return null;

  const moved = KOREKSI_MOVED.has(status);
  if (!moved) {
    // Penolakan: tidak ada posisi baru. Sengaja null, bukan 0 — supaya popup
    // tidak pernah menampilkan angka yang sebenarnya tidak dikirim firmware.
    return { status, moved: false, posMm: null, targetMm: null, deltaMm: null, usedMm, leftMm };
  }

  const posMm = num('POS');
  const targetMm = num('TARGET');
  const deltaMm = num('DELTA');
  if (!Number.isFinite(posMm) || !Number.isFinite(targetMm) || !Number.isFinite(deltaMm)) {
    return null;
  }

  return { status, moved: true, posMm, targetMm, deltaMm, usedMm, leftMm };
}
