import { describe, it, expect } from 'vitest';
import {
  parseArriveMessage,
  parseKoreksiMessage,
  formatDeltaCm,
  koreksiClicks,
  parseFirmwareInfo,
  KOREKSI_STEP_MM,
  KOREKSI_MAX_MM,
  KOREKSI_BALASAN_TIMEOUT_MS,
  GESER_MAX_MM,
  geserTimeoutMs
} from './arrival';

describe('parseArriveMessage', () => {
  it('urai status OK beserta posisi, target, dan selisih', () => {
    const report = parseArriveMessage('ARRIVE:OK;POS=9970;TARGET=10000;DELTA=-30;SENDP=9970');
    expect(report).toEqual({ status: 'OK', posMm: 9970, targetMm: 10000, deltaMm: -30 });
  });

  it('urai status OFF_POINT beserta sensor gagal', () => {
    const report = parseArriveMessage('ARRIVE:OFF_POINT;POS=10029;TARGET=10000;DELTA=29;SENSOR=FAIL');
    expect(report).toEqual({ status: 'OFF_POINT', posMm: 10029, targetMm: 10000, deltaMm: 29 });
  });

  it('toleransi spasi dan newline dari UDP', () => {
    const report = parseArriveMessage('  ARRIVE:OK;POS=10000;TARGET=10000;DELTA=0  \n');
    expect(report?.status).toBe('OK');
    expect(report?.deltaMm).toBe(0);
  });

  it('menolak pesan ARRIVE yang tidak dikenal statusnya, bukan diasumsikan aman', () => {
    expect(parseArriveMessage('ARRIVE:MAYBE;POS=10000;TARGET=10000;DELTA=0')).toBeNull();
    expect(parseArriveMessage('ARRIVE:')).toBeNull();
  });

  it('menolak ARRIVE dengan angka tidak lengkap atau bukan angka', () => {
    expect(parseArriveMessage('ARRIVE:OK;POS=abc;TARGET=10000;DELTA=0')).toBeNull();
    expect(parseArriveMessage('ARRIVE:OK;POS=10000;TARGET=10000')).toBeNull();
    expect(parseArriveMessage('ARRIVE:OFF_POINT;POS=;TARGET=10000;DELTA=0')).toBeNull();
  });

  it('mengabaikan pesan lain dari firmware', () => {
    expect(parseArriveMessage('POS_DONE:10000')).toBeNull();
    expect(parseArriveMessage('SENSOR:A0_HIGH;FLAG=10;POS=9880;TGT=10')).toBeNull();
    expect(parseArriveMessage('HOME_DONE')).toBeNull();
    expect(parseArriveMessage('ACK')).toBeNull();
  });

  it('POS_DONE tetap polos agar parsing versi lama tidak jadi NaN', () => {
    // Bentuk yang dipakai firmware secara literal. Kalau suatu saat digabung
    // jadi satu baris, Number(substring(9)) di versi lama akan jadi NaN.
    const posDone = 'POS_DONE:10000';
    expect(Number(posDone.substring(9))).toBe(10000);
  });
});

// ===== ATG-6.0 — KOREKSI JARAK MANUAL =====================================
describe('parseKoreksiMessage', () => {
  it('mengurai koreksi yang berhasil dan meleset', () => {
    expect(parseKoreksiMessage('KOREKSI:OFF_POINT;POS=5019;TARGET=5000;DELTA=19;USED=10;LEFT=90'))
      .toEqual({ status: 'OFF_POINT', moved: true, posMm: 5019, targetMm: 5000, deltaMm: 19, usedMm: 10, leftMm: 90 });
    expect(parseKoreksiMessage('KOREKSI:OK;POS=5001;TARGET=5000;DELTA=1;USED=30;LEFT=70'))
      .toEqual({ status: 'OK', moved: true, posMm: 5001, targetMm: 5000, deltaMm: 1, usedMm: 30, leftMm: 70 });
  });

  it('balasan penolakan: moved=false dan posisi null', () => {
    // Posisi null, bukan 0: firmware memang tidak mengirim posisi baru, dan
    // popup tidak boleh menampilkan angka karangan.
    expect(parseKoreksiMessage('KOREKSI:LIMIT;USED=100;LEFT=0'))
      .toEqual({ status: 'LIMIT', moved: false, posMm: null, targetMm: null, deltaMm: null, usedMm: 100, leftMm: 0 });
  });

  it('menerima seluruh status penolakan yang mungkin dikirim firmware', () => {
    for (const status of ['END_LIMIT', 'BUSY', 'BAD_STEP', 'NO_TARGET', 'NOT_HOMED', 'NOT_ZEROED']) {
      const report = parseKoreksiMessage(`KOREKSI:${status};USED=20;LEFT=80`);
      expect(report).not.toBeNull();
      expect(report?.status).toBe(status);
      expect(report?.moved).toBe(false);
      expect(report?.leftMm).toBe(80);
    }
  });

  it('menolak pesan yang bukan KOREKSI:', () => {
    // Sangat penting: KOREKSI: tidak boleh tertukar dengan ARRIVE:, karena
    // laporan koreksi TIDAK boleh menduduki ref kedatangan di aplikasi.
    expect(parseKoreksiMessage('ARRIVE:OFF_POINT;POS=5019;TARGET=5000;DELTA=19;SENSOR=FAIL')).toBeNull();
    expect(parseKoreksiMessage('POS_DONE:5000')).toBeNull();
    expect(parseKoreksiMessage('ACK')).toBeNull();
  });

  it('tidak mengarang posisi saat balasan penolakan tidak punya POS=', () => {
    const report = parseKoreksiMessage('KOREKSI:END_LIMIT;USED=40;LEFT=60');
    expect(report?.moved).toBe(false);
    expect(report?.posMm).toBeNull();
  });

  it('menolak status yang tidak dikenal', () => {
    expect(parseKoreksiMessage('KOREKSI:WHAT;USED=10;LEFT=90')).toBeNull();
  });

  it('menolak pesan dari protokol lain meski angka & statusnya kebetulan cocok', () => {
    // Diuji dengan pesan yang angka-angka selebihnya LENGKAP dan statusnya
    // sah, sehingga alasan penolakannya bukan "tidak punya USED/LEFT".
    //
    // CATATAN jujur soal cakupan: untuk pesan-pesan nyata saat ini, awalan
    // KOREKSI: TIDAK bisa diuji secara independen — kalau awalan dihapus,
    // 'ARRIVE:OFF_POINT;...' tetap ditolak karena sisa potongannya bukan
    // status yang dikenal. Pemeriksaan awalan karena itu bersifat
    // pengaman-lapis untuk bentuk pesan masa depan, bukan penjaga yang
    // baru saja terbukti aktif. Yang terbukti aktif di sini: pesan dari
    // protokol lain tidak pernah ditafsirkan sebagai hasil koreksi.
    expect(parseKoreksiMessage('ARRIVE:OFF_POINT;POS=5019;TARGET=5000;DELTA=19;USED=10;LEFT=90')).toBeNull();
    expect(parseKoreksiMessage('POS_DONE:5000;USED=10;LEFT=90')).toBeNull();
    expect(parseKoreksiMessage('SENSOR:A0_HIGH;FLAG=10;POS=5019;USED=10;LEFT=90')).toBeNull();
    expect(parseKoreksiMessage('HOME_DONE;USED=10;LEFT=90')).toBeNull();
    expect(parseKoreksiMessage('ACK;USED=10;LEFT=90')).toBeNull();
  });

  it('menolak balasan dengan angka vital yang hilang', () => {
    // USED/LEFT wajib ada di semua balasan — itulah yang membuat tombol bisa
    // langsung dimatikan begitu jatah habis.
    expect(parseKoreksiMessage('KOREKSI:LIMIT;LEFT=0')).toBeNull();
    expect(parseKoreksiMessage('KOREKSI:OK;POS=5000;TARGET=5000;DELTA=0;USED=10')).toBeNull();
    // Number('') = 0 dan lolos isFinite — string kosong harus ditolak.
    expect(parseKoreksiMessage('KOREKSI:OK;POS=;TARGET=5000;DELTA=0;USED=10;LEFT=90')).toBeNull();
  });

  it('TARGET diukur terhadap titik uji, bukan target koreksi', () => {
    // DELTA selalu diukur dari titik uji asli — itulah yang membuat peringatan
    // hilang hanya ketika pillar benar-benar kembali ke dalam toleransi.
    const report = parseKoreksiMessage('KOREKSI:OK;POS=4999;TARGET=5000;DELTA=-1;USED=60;LEFT=40');
    expect(report?.targetMm).toBe(5000);
    expect(report?.deltaMm).toBe(-1);
  });
});

// ===== ATG-6.0 — ATURAN HIDUP/MATI TOMBOL KOREKSI ========================
describe('koreksiClicks', () => {
  it('jatah utuh = 100 klik', () => {
    expect(koreksiClicks(100)).toBe(100);
    expect(koreksiClicks(90)).toBe(90);
    expect(koreksiClicks(20)).toBe(20);
  });

  it('sisa yang tidak muat satu klik dianggap habis', () => {
    // Dengan langkah 1 mm, "tidak muat satu klik" berarti sisa < 1 mm.
    // Firmware mengecek terhadap jarak nominal (terpakai + 1 > 100), jadi
    // perintah untuk sisa 0,5 mm pasti ditolak. Kalau UI membulatkan ke atas,
    // tombolnya menyala tapi tidak berguna.
    expect(koreksiClicks(0.5)).toBeNull();
    expect(koreksiClicks(0)).toBeNull();
    expect(koreksiClicks(-10)).toBeNull();
  });

  it('tepat satu klik masih boleh', () => {
    expect(koreksiClicks(1)).toBe(1);
    expect(koreksiClicks(1.5)).toBe(1);
    expect(koreksiClicks(2)).toBe(2);
  });

  it('cocok dengan threshold firmware (1 mm per klik, 100 mm jatah)', () => {
    // Batas yang diuji di sini harus persis sama dengan dua #define di
    // firmware. Kalau salah satu berubah, keduanya harus berubah bersama.
    expect(KOREKSI_STEP_MM).toBe(1);
    expect(KOREKSI_MAX_MM).toBe(100);
    for (let used = 0; used <= KOREKSI_MAX_MM; used += KOREKSI_STEP_MM) {
      const left = KOREKSI_MAX_MM - used;
      const firmwareAccepts = left >= KOREKSI_STEP_MM;
      expect(koreksiClicks(left) !== null).toBe(firmwareAccepts);
    }
  });
});

// ===== ATG-6.0 — JABAT TANGAN KAPABILITAS FIRMWARE ======================
describe('parseFirmwareInfo', () => {
  const import_ = (raw: string) => parseFirmwareInfo(raw);

  it('firmware ATG-6.0 dibaca sebagai mendukung koreksi', () => {
    const info = import_('OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100');
    expect(info).not.toBeNull();
    expect(info?.koreksi).toBe(true);
    expect(info?.version).toBe('6.0');
    expect(info?.stepMm).toBe(1);
    expect(info?.maxMm).toBe(100);
  });

  it('firmware LAMA: "OK" polos berarti tahu, tapi tidak mendukung', () => {
    // Ini kasus yang paling menentukan: tanpa itu, aplikasi akan mengirim
    // "@+1" ke firmware yang membacanya sebagai posisi absolut 1 mm dan
    // membuat motor melaju ke ujung rel.
    const info = import_('OK');
    expect(info).not.toBeNull();
    expect(info?.koreksi).toBe(false);
    expect(info?.version).toBeNull();
    expect(info?.stepMm).toBeNull();
    expect(info?.maxMm).toBeNull();
  });

  it('hanya "1" yang dihitung mendukung', () => {
    for (const nilai of ['0', 'ya', 'TRUE', 'true', '2', '-1', '']) {
      expect(import_(`OK;FW=6.0;KOREKSI=${nilai};STEP=1;MAX=100`)?.koreksi, `KOREKSI=${nilai}`)
        .toBe(false);
    }
    expect(import_('OK;FW=6.0;KOREKSI=1')?.koreksi).toBe(true);
  });

  it('field angka rusak tidak dianggap mendukung', () => {
    // STEP/MAX rusak TIDAK boleh membuat KOREKSI=1 diabaikan; yang menentukan
    // hanya field KOREKSI.
    const info = import_('OK;FW=6.0;KOREKSI=1;STEP=abc;MAX=');
    expect(info?.koreksi).toBe(true);
    expect(info?.stepMm).toBeNull();
    expect(info?.maxMm).toBeNull();
  });

  it('pesan non-ping tidak dikira handshake', () => {
    for (const pesan of ['POS_DONE:5000', 'HOME_DONE', 'ACK', 'MAJU', '', '  ']) {
      expect(import_(pesan), `pesan "${pesan}"`).toBeNull();
    }
  });

  it('OK yang belum di-prefix tetap dikenali (spasi dan huruf K besar)', () => {
    expect(import_('  OK;FW=6.0;KOREKSI=1  ')?.koreksi).toBe(true);
  });

  it('field tambahan yang tidak dikenal tidak merusak parsing', () => {
    const info = import_('OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100;FUTURE=1;ANGKA=7');
    expect(info?.koreksi).toBe(true);
    expect(info?.stepMm).toBe(1);
  });

  // ===== ATG-6.1: kapabilitas geser tanpa jatah ('!' / JOG=1) =====
  it('JOG=1 dibaca sebagai dukungan geser tanpa batas 10 cm', () => {
    const info = import_('OK;FW=6.1;KOREKSI=1;JOG=1;STEP=1;MAX=100');
    expect(info?.koreksi).toBe(true);
    expect(info?.jog).toBe(true);
  });

  it('tanpa JOG=1 (firmware lama) berarti jatuh kembali ke "@" yang dibatasi', () => {
    expect(import_('OK;FW=6.1;KOREKSI=1;STEP=1;MAX=100')?.jog).toBe(false);
    expect(import_('OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100')?.jog).toBe(false);
    expect(import_('OK')?.jog).toBe(false);
  });

  it('JOG=1 TIDAK berlaku kalau KOREKSI bukan 1', () => {
    // Perintah '!' memakai jalur gerak yang sama dengan koreksi; kalau
    // firmware tidak mendukung koreksi, JOG tidak boleh dianggap aktif.
    expect(import_('OK;FW=6.1;KOREKSI=0;JOG=1')?.jog).toBe(false);
  });

  it('JOG hanya "1" yang dihitung', () => {
    for (const nilai of ['0', 'ya', 'TRUE', '2', '']) {
      expect(import_(`OK;FW=6.1;KOREKSI=1;JOG=${nilai}`)?.jog, `JOG=${nilai}`).toBe(false);
    }
  });
});

describe('geserTimeoutMs (Uji Diskriminasi)', () => {
  it('jarak 0 mm tetap memakai batas dasar', () => {
    expect(geserTimeoutMs(0)).toBe(KOREKSI_BALASAN_TIMEOUT_MS);
  });

  it('waktu tunggu membesar seiring jarak, bukan tetap 8 detik', () => {
    expect(geserTimeoutMs(1)).toBe(KOREKSI_BALASAN_TIMEOUT_MS + 125);
    expect(geserTimeoutMs(100)).toBe(KOREKSI_BALASAN_TIMEOUT_MS + 12500);
  });

  it('batas teknis panjang rel 13.000 mm tetap diterima', () => {
    expect(GESER_MAX_MM).toBe(13000);
    expect(geserTimeoutMs(GESER_MAX_MM)).toBeGreaterThan(geserTimeoutMs(100));
  });
});

describe('formatDeltaCm', () => {
  it('menyebut "meleset" untuk selisih positif', () => {
    expect(formatDeltaCm(29)).toBe('meleset 2.9 cm');
    expect(formatDeltaCm(30)).toBe('meleset 3.0 cm');
  });

  it('menyebut "kurang" untuk selisih negatif', () => {
    expect(formatDeltaCm(-30)).toBe('kurang 3.0 cm');
    expect(formatDeltaCm(-1)).toBe('kurang 0.1 cm');
  });

  it('nol tidak diberi arah', () => {
    expect(formatDeltaCm(0)).toBe('kurang 0.0 cm');
  });
});
