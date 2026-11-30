/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  AtgTestRow, 
  TestType, 
  MotorStatus, 
  TcpConnectionConfig, 
  ExportSettings, 
  TcpLogMessage 
} from './types';
import {
  parseArriveMessage,
  parseKoreksiMessage,
  parseFirmwareInfo,
  formatDeltaCm,
  KOREKSI_STEP_MM,
  KOREKSI_MAX_MM,
  GESER_MAX_MM,
  geserTimeoutMs,
  KOREKSI_NOTICE,
  KOREKSI_BALASAN_TIMEOUT_MS,
  koreksiClicks,
  type ArrivalReport,
  type CorrectionState,
  type FirmwareInfo
} from './arrival';
import { Header } from './components/Header';
import { MotorTrackVisualizer } from './components/MotorTrackVisualizer';
import { TestingMenuLeft } from './components/TestingMenuLeft';
import { TestingTable } from './components/TestingTable';
import { BottomToolbar } from './components/BottomToolbar';
import { SettingsModal } from './components/SettingsModal';
import { PreviewModal } from './components/PreviewModal';
import { TcpLogDrawer } from './components/TcpLogDrawer';
import { MeasurementModal } from './components/MeasurementModal';
import { SequenceCompleteModal } from './components/SequenceCompleteModal';
import { DesktopWindowFrame } from './components/DesktopWindowFrame';
import { HardwareOfflineModal } from './components/HardwareOfflineModal';

declare global {
  interface Window {
    desktopApp?: {
      isDesktop: boolean;
      close: () => void;
      loadLastCalibration?: () => Promise<CalibrationSnapshot | null>;
      saveLastCalibration?: (data: CalibrationSnapshot) => boolean;
      connectHardware?: (config: TcpConnectionConfig) => Promise<{ ok: boolean; connected: boolean; message?: string }>;
      disconnectHardware?: () => Promise<{ ok: boolean; connected: boolean; message?: string }>;
      sendHardware?: (payload: string) => Promise<{ ok: boolean; message?: string }>;
      onHardwareLog?: (callback: (log: { direction: 'TX' | 'RX' | 'SYS'; payload: string; status: 'OK' | 'ERR' | 'INFO' }) => void) => () => void;
      onHardwareState?: (callback: (state: { connected: boolean }) => void) => () => void;
    };
  }
}

interface CalibrationSnapshot {
  rows: AtgTestRow[];
  exportSettings: ExportSettings;
  lastCalibrationTimestamp: string;
}

const MIN_TEST_METER = 5;
const MAX_TEST_METER = 17;

// SKALA POSISI (ATG-5.0)
// Semua angka meter yang dipakai aplikasi & firmware adalah SKALA-LABEL yang
// tercetak di rel (5 m .. 17 m), BUKAN jarak fisik dari ujung rel. Rel fisiknya
// hanya ~13 m; limit A1 ujung bawah ("ZERO") berada 300 mm di belakang plat 5 m.
// Angka konstanta di bawah harus SAMA dengan define ZERO_ORIGIN_MM /
// HOME_ORIGIN_MM di firmware (Basic_Test_UDP.ino). Nilainya HANYA untuk tampilan
// visualizer & teks tombol — perintah @<mm> yang dikirim ke firmware tetap
// memakai skala-label apa adanya (5000..17000), jadi kedua angka ini TIDAK
// memengaruhi perhitungan jarak.
//   rel fisik  : 0 mm (limit bawah) ......... 12.300 mm (plat 17 m) ... 13.000 mm (limit atas)
//   skala-label: 4700 ....................... 17000 .................... 17700
const ZERO_ORIGIN_METER = 4.7;
const HOME_ORIGIN_METER = 17.7;

// Toleransi "motor sudah berada di titik" — 2 mm, cukup untuk galat
// pembulatan posisi dari sensor A0. Dipakai supaya sekuens yang dimulai tepat
// di posisi motor sekarang (mis. TURUN langsung setelah NAIK selesai) TIDAK
// memerintahkan gerak sia-sia, melainkan langsung meminta nilai di titik itu.
const POSITION_MATCH_TOLERANCE_M = 0.002;

// Ambang limit untuk SIMULASI lokal saat motor bergerak (@<mm> / %).
// Diturunkan dari origin di atas supaya tidak ada lagi angka geometri yang
// tersebar terpisah (sebelumnya ada 5.0 / 16.8 / 16.9 / 17.2 — sisa dari era
// saat limit bawah dianggap berada di 5 m, yang sudah tidak sesuai sejak
// ZERO_ORIGIN_MM pindah ke 4700).
//
// PENTING: angka ini hanya menyalakan indikator "Limit Bawah / Limit Atas" di
// visualizer dan flag LIMIT_* di baris log TCP. Nilai ukur yang dibaca operator
// tetap berasal dari firmware lewat A0 / ARRIVE:, bukan dari simulasi ini.
const ZERO_SENSOR_TOLERANCE_M = 0.1;      // saat diam: "sudah di limit bawah"
const ZERO_SENSOR_TOLERANCE_MOVING_M = 0.2; // saat masih bergerak, lebih longgar
const HOME_SENSOR_TOLERANCE_M = 0.1;      // "sudah mendekati limit atas"
const MAX_LIMIT_AHEAD_M = 0.2;            // jarak di atas limit atas (limitMax)

// Status pencarian sensor kalibrasi.
//   'NONE' — motor tidak sedang mencari limit A1.
//   'HOME' — firmware sedang mencari limit A1 di ujung atas rel (perintah '+').
//   'ZERO' — firmware sedang mencari limit A1 di ujung bawah rel (perintah '-').
// Selama 'HOME'/'ZERO' aplikasi TIDAK tahu di mana pilar berada, jadi posisi
// tidak boleh ditampilkan maupun dianimasikan (lihat KOREKSI SENIOR di bawah).
type CalibSearch = 'NONE' | 'HOME' | 'ZERO';

// Generate default rows for test points 5m through 17m
const createInitialRows = (): AtgTestRow[] => {
  return Array.from({ length: MAX_TEST_METER - MIN_TEST_METER + 1 }, (_, i) => {
    const meter = MIN_TEST_METER + i;
    const nominalMm = meter * 1000;
    return {
      meter,
      selected: true,
      algNaik: '0',
      algTurun: '0',
      algDiskSebelum: '0',
      algDiskSetelah: '0',
      stdNaik: '0',
      stdTurun: '0',
    };
  });
};

export default function App() {
  // Active Test Mode
  const [activeTestMode, setActiveTestMode] = useState<TestType>('KALIBRASI');
  const activeTestModeRef = useRef<TestType>('KALIBRASI');
  // Tera Ulang memakai popup dan alur geser manual yang sama dengan Uji
  // Diskriminasi; hanya judul mode yang dibedakan.
  const manualShiftPopup = activeTestMode === 'UJI_DISKRIMINASI' || activeTestMode === 'TERA_ULANG';
  const manualShiftPopupLabel = activeTestMode === 'TERA_ULANG' ? 'TERA ULANG' : 'UJI DISKRIMINASI';
  const manualShiftLogLabel = activeTestMode === 'TERA_ULANG' ? 'Tera Ulang' : 'Uji Diskriminasi';
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  // 17 Data Rows
  const [rows, setRows] = useState<AtgTestRow[]>(createInitialRows);
  const [isEditAlgEnabled, setIsEditAlgEnabled] = useState(false);
  const [isEditStdEnabled, setIsEditStdEnabled] = useState(false);

  // Timestamp
  const [lastCalibrationTimestamp, setLastCalibrationTimestamp] = useState('2026-08-27 09:30:00 WIB');
  const saveCalibrationSnapshot = () => {
    window.desktopApp?.saveLastCalibration?.({
      rows,
      exportSettings,
      lastCalibrationTimestamp
    });
  };

  useEffect(() => {
    let cancelled = false;
    window.desktopApp?.loadLastCalibration?.().then?.((snapshot) => {
      if (cancelled || !snapshot) return;
      setRows(snapshot.rows);
      setExportSettings(snapshot.exportSettings);
      setLastCalibrationTimestamp(snapshot.lastCalibrationTimestamp);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const saveBeforeClose = () => saveCalibrationSnapshot();
    window.addEventListener('beforeunload', saveBeforeClose);
    return () => window.removeEventListener('beforeunload', saveBeforeClose);
  });

  // TCP Config
  const [tcpConfig, setTcpConfig] = useState<TcpConnectionConfig>({
    host: '192.168.1.103',
    port: 8888,
    timeoutMs: 3000,
    autoReconnect: true
  });

  // Motor Status
  const [motorStatus, setMotorStatus] = useState<MotorStatus>({
    connected: false,
    currentPositionMeter: 0.000,
    targetPositionMeter: 0.000,
    isMoving: false,
    direction: 'IDLE',
    speedMmPerSec: 50,
    homeSensorActive: false,
    zeroSensorActive: false,
    limitMaxSensorActive: false,
    stepperTempCelsius: 38.5
  });

  // Export Settings
  const [exportSettings, setExportSettings] = useState<ExportSettings>({
    operatorName: 'Budi Santoso, S.T.',
    nomorSeriAtg: 'ATG-HOR-2026-889',
    merkModelAtg: 'ATG Horizontal Metrology Grade 17M',
    instansiPemilik: 'Balai Standardisasi Metrologi Legal',
    lokasiPengujian: 'Laboratorium Uji Panjang ATG',
    batasKesalahanIzinMm: 1.0,
    suhuRuangan: 20.2,
    kelembapan: 58,
    formatEkspor: 'CSV',
    fileNamePrefix: 'Hasil_Uji_ATG_Horizontal'
  });

  // TCP Log Traffic
  const [tcpLogs, setTcpLogs] = useState<TcpLogMessage[]>([
    {
      id: '1',
      timestamp: '09:30:00',
      direction: 'SYS',
      payload: 'Soket UDP siap. Menunggu koneksi firmware Arduino (192.168.1.103:8888).',
      status: 'INFO'
    },
    {
      id: '2',
      timestamp: '09:30:01',
      direction: 'TX',
      payload: 'CONNECT 192.168.1.103:8888 (UDP)',
      status: 'OK'
    },
    {
      id: '3',
      timestamp: '09:30:01',
      direction: 'RX',
      payload: 'OK (firmware Basic_Test_UDP terhubung)',
      status: 'OK'
    }
  ]);

  // Modals
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isTcpLogOpen, setIsTcpLogOpen] = useState(false);

  // Popup peringatan saat operator mencoba menjalankan perintah hardware
  // padahal aplikasi belum terhubung ke jaringan hardware.
  const [connRequired, setConnRequired] = useState<{ action: string } | null>(null);

  // Pengunci kalibrasi bertingkat: HOME (HOME_DONE, motor di ujung >17 m)
  // lalu ZERO (ZERO_DONE, motor di ujung <5 m, koordinat 4700 = 4,7 m). Pengujian naik/turun
  // & pergerakan posisi (@<mm>) baru boleh dijalankan setelah ZERO_DONE.
  const [isHomed, setIsHomed] = useState(false);
  const [isZeroed, setIsZeroed] = useState(false);
  const [calibrationRequired, setCalibrationRequired] = useState<{ action: string } | null>(null);

  // ===== KOREKSI SENIOR: POSISI PILAR TIDAK DIASUMSI =====
  // Saat aplikasi pertama kali dibuka, posisi pilar sama sekali tidak diketahui
  // (nilai awal currentPositionMeter = 0.000 m hanya angka placeholder, bukan
  // hasil pengukuran sensor). Karena itu:
  //   1. calibSearch = 'HOME'/'ZERO' → firmware sedang mencari limit A1. Posisi
  //      BELUM diketahui, jadi simulasi gerak lokal dimatikan dan marker pilar
  //      disembunyikan. Tidak ada angka posisi yang dikarang.
  //   2. positionKnown baru true setelah firmware melaporkan posisi nyata:
  //      HOME_DONE (17,7 m), ZERO_DONE (4,7 m), atau POS_DONE:<mm> (titik uji).
  //      Barulah posisi pilar ditampilkan — di ujung rel untuk HOME.
  const [calibSearch, setCalibSearch] = useState<CalibSearch>('NONE');
  const [positionKnown, setPositionKnown] = useState(false);

  // Sequence state
  const [isRunningSequence, setIsRunningSequence] = useState(false);
  const [measurementPrompt, setMeasurementPrompt] = useState<
    { meter: number; direction: 'UP' | 'DOWN'; offPoint: ArrivalReport | null } | null
  >(null);
  // Notifikasi akhir sekuens. Diisi HANYA ketika titik tercentang TERAKHIR
  // selesai diisi dan operator menekan Simpan (lihat advanceSequence dengan
  // completedBy = 'confirm'). Memilih "Lewati Titik" atau Batal/Esc di titik
  // terakhir TIDAK memunculkan popup — sekuens berakhir senyap seperti biasa.
  const [sequenceComplete, setSequenceComplete] = useState<
    { direction: 'UP' | 'DOWN'; totalPoints: number } | null
  >(null);
  // ATG-6.0 — koreksi jarak manual. State-nya DIPISAH dari offPoint di atas
  // dengan sengaja: begitu koreksi mengembalikan posisi ke dalam jendela
  // toleransi, offPoint jadi null dan peringatan meleset hilang — tapi tombol
  // koreksi harus tetap ada supaya operator boleh terus mengoreksi sampai jatah
  // habis. Kalau ikut offPoint, tombolnya lenyap tepat saat operator masih
  // membutuhkannya.
  //
  // null = koreksi belum pernah dipakai di popup ini (tombol belum muncul).
  // Sisa jatah di sini hanya untuk TAMPILAN; yang menegakkan batas 10 cm adalah
  // firmware — kalau firmware menolak, aplikasi ini hanya menampilkan
  // penjelasannya dan mematikan tombolnya.
  const [correction, setCorrection] = useState<CorrectionState | null>(null);
  // ATG-6.0 — jabat tangan kapabilitas dengan firmware. `null` = belum tahu
  // (belum ada balasan ping), false = firmware TIDAK mendukung koreksi manual.
  //
  // Kenapa wajib ada, bukan sekadar "?": perintah "@+1" BENTUR dengan "@<mm>"
  // (posisi absolut) — bentuknya nyaris sama. Firmware lama membaca "@+1"
  // sebagai "pindah ke posisi absolut 1 mm" (= 0,0 m) lalu MELAJU motor ke
  // ujung bawah rel, karena koordinat di luar rel tidak pernah dijaga di sana.
  // Jadi selama `false`, aplikasi tidak boleh mengirim perintah koreksi sama
  // sekali — bukan menampilkan tombol lalu menolaknya saat diklik.
  const [firmwareInfo, setFirmwareInfo] = useState<FirmwareInfo | null>(null);
  // Timeout untuk menghidupkan kembali tombol kalau balasan KOREKSI: hilang
  // (paket UDP hilang, atau board mati di tengah gerakan). Tanpa ini tombol
  // terkunci permanen karena `pending` hanya bisa dilepas oleh balasan.
  const [correctionTimeout, setCorrectionTimeout] = useState(false);

  // ATG-6.1 (revisi uji lapangan) — status geser Uji Diskriminasi. Jalur ini
  // sengaja TIDAK memakai state `correction` di atas: panel geser selalu
  // tersedia di mode diskriminasi, bahkan saat titik datang tepat (offPoint
  // null) dan jatah 10 cm tidak relevan. `pending` menahan klik/Enter kedua
  // sampai balasan KOREKSI: tiba; `notice` menampilkan alasan penolakan.
  const [discrimJog, setDiscrimJog] = useState<{
    pending: boolean;
    notice: string | null;
    timeout: boolean;
    /** Batas tunggu untuk perintah yang sedang berjalan (ikut jarak). */
    timeoutMs: number;
  }>({
    pending: false,
    notice: null,
    timeout: false,
    timeoutMs: KOREKSI_BALASAN_TIMEOUT_MS
  });

  // Jaring pengaman yang sama seperti koreksi biasa: kalau balasan hilang,
  // tombol Geser tidak boleh terkunci permanen. Hanya melepas tampilan —
  // posisi tetap tidak dikarang.
  useEffect(() => {
    if (!discrimJog.pending) return;
    const timer = window.setTimeout(() => {
      setDiscrimJog((prev) =>
        prev.pending
          ? {
              ...prev,
              pending: false,
              timeout: true,
              notice: null
            }
          : prev
      );
    }, discrimJog.timeoutMs);
    return () => window.clearTimeout(timer);
  }, [discrimJog.pending, discrimJog.timeoutMs]);

  // ATG-6.0 — menghidupkan kembali tombol koreksi kalau balasan `KOREKSI:`
  // tidak pernah datang. UDP tidak menjamin pengiriman, dan board bisa mati di
  // tengah gerakan; tanpa jaring ini `pending` hanya bisa dilepas oleh balasan,
  // jadi tombol terkunci permanen dan operator mengira tidak bisa klik lagi.
  //
  // Sifatnya: hanya menghidupkan kembali tampilan, tidak pernah mengarang
  // posisi. Sisa jatah yang tampil tetap yang terakhir diketahui firmware, dan
  // posisi pillar hanya berubah kalau ada laporan baru. Jadi jawaban yang
  // hilang paling berakibat satu klik terhitung dua kali — dan itu pun sudah
  // dijaga jatah 10 cm di firmware, yang tidak bergantung pada hitungan ini.
  useEffect(() => {
    if (correction === null || !correction.pending || correctionTimeout) return;
    const timer = window.setTimeout(() => {
      setCorrectionTimeout(true);
      setCorrection((prev) =>
        prev === null || !prev.pending
          ? prev
          : {
              ...prev,
              pending: false,
              notice:
                'Tidak ada balasan dari board. Tombol diaktifkan kembali — ' +
                'periksa Log UDP, jangan mengoreksi lagi sebelum yakin board bergerak.'
            }
      );
    }, KOREKSI_BALASAN_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [correction, correctionTimeout]);

  // Menutup sesi koreksi: panel lenyap DAN jaring pengaman ikut ditolak.
  //
  // Dipisah ke satu fungsi karena kedua hal itu harus selalu terjadi
  // bersamaan. Kalau setiap jalur menutup popup menuliskan keduanya sendiri,
  // mudah sekali satu jalur lupa — dan akibatnya bukan pesan yang salah,
  // melainkan popup koreksi berikutnya diam-diam kehilangan jaring
  // pengaman. Test "lewat SEMUA jalur tutup" menjaga hal ini, tapi penjaga
  // termurah adalah strukturnya: tidak ada tempat untuk lupa.
  const closeCorrection = () => {
    setCorrection(null);
    setCorrectionTimeout(false);
  };

  const sequenceIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const sequenceDirectionRef = useRef<'UP' | 'DOWN' | null>(null);
  const sequenceStepRef = useRef<number | null>(null);
  const completedSequenceStepRef = useRef<number | null>(null);
  const sequenceAdvanceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitingForInputRef = useRef(false);
  const skipAutoReconnectRef = useRef(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // Sekuens MENUNGGU POS_DONE asli dari firmware sebelum lanjut ke titik
  // berikutnya / popup. pendingSeqMoveRef = pergerakan posisi sekuens belum
  // dikonfirmasi tiba secara fisik.
  const pendingSeqMoveRef = useRef(false);
  // Status kedatangan terakhir dari firmware (pesan ARRIVE:). Disimpan di ref
  // karena firmware mengirim ARRIVE: lalu POS_DONE: berurutan dalam milidetik
  // yang sama, dan yang membuka popup adalah POS_DONE — jadi laporan ARRIVE
  // harus sudah tersedia di ref sebelum itu terjadi.
  const arrivalReportRef = useRef<ArrivalReport | null>(null);
  // Jejak audit pengambilan data di luar titik: kunci "<meter>-<arah>".
  // Dipakai untuk menandai baris CSV dan untuk logout ulang saat ekspor, supaya
  // laporan resmi ikut menandai nilai yang diambil bukan di atas plat.
  const offPointMarksRef = useRef<Record<string, ArrivalReport>>({});
  const isRunningSequenceRef = useRef(isRunningSequence);
  isRunningSequenceRef.current = isRunningSequence;

  // Kunci jejak audit per titik + arah, mis. "10-UP".
  const offPointKey = (meter: number, direction: 'UP' | 'DOWN') => `${meter}-${direction}`;
  const onSequenceArrivedRef = useRef<(() => void) | null>(null);
  // State untuk Uji Diskriminasi (multi-step)
  const discrimStateRef = useRef<{ meter: number; direction: 'UP' | 'DOWN'; step: 'INPUT1' | 'JOG' | 'INPUT2'; value1?: number } | null>(null);

  const sendHardwarePacket = async (packet: string) => {
    if (!window.desktopApp?.sendHardware) return false;
    const result = await window.desktopApp.sendHardware(packet);
    return result.ok;
  };

  // Helper to add TCP Log
  const addTcpLog = (direction: 'TX' | 'RX' | 'SYS', payload: string, status: 'OK' | 'ERR' | 'INFO' = 'OK') => {
    const now = new Date();
    const timeStr = now.toTimeString().split(' ')[0];
    setTcpLogs((prev) => [
      {
        id: Math.random().toString(36).substring(2, 9),
        timestamp: timeStr,
        direction,
        payload,
        status
      },
      ...prev.slice(0, 99)
    ]);
  };

  // Kunci aksi perintah hardware: hanya boleh dijalankan saat aplikasi sudah
  // terhubung ke jaringan hardware. Jika belum terhubung, tampilkan popup yang
  // memberi tahu operator untuk memeriksa koneksi.
  const requireHardwareConnection = (action: string): boolean => {
    if (motorStatus.connected) return true;
    addTcpLog('SYS', `Perintah diblokir — ${action}: belum terhubung ke jaringan hardware. Periksa koneksi.`, 'ERR');
    setConnRequired({ action });
    return false;
  };

  // Alur kalibrasi:
  //   HOME (17m) = parkir/ke posisi atas, bisa diklik kapan saja (tidak wajib)
  //   ZERO (0m)  = bisa diklik kapan saja; WAJIB sebelum pengujian naik/turun.
  //   Setelah ZERO_DONE, motor dalam kondisi siap uji (PENGUJIAN NAIK/TURUN unlock).
  const requireHome = (action: string): boolean => {
    if (isHomed) return true;
    addTcpLog('SYS', `Perintah diblokir — ${action}: motor belum di-HOME. Klik HOME (17m) dulu.`, 'ERR');
    setCalibrationRequired({
      action: `${action}: motor belum di-HOME. Klik tombol HOME (17m) dulu agar motor mencari limit A1 di ujung 17 m.`
    });
    return false;
  };

  const requireZero = (action: string): boolean => {
    if (isZeroed) return true;
    addTcpLog('SYS', `Perintah diblokir — ${action}: motor belum di-ZERO. Klik ZERO (0m) dulu.`, 'ERR');
    setCalibrationRequired({
      action: `${action}: motor belum di-ZERO. Klik tombol ZERO (0m) dulu agar motor siap uji.`
    });
    return false;
  };

  useEffect(() => {
    const unsubscribe = window.desktopApp?.onHardwareLog?.((entry) => {
      addTcpLog(entry.direction, entry.payload, entry.status);
      // Respon firmware Basic_Test_UDP: "..._DONE" menandakan gerakan selesai →
      // sinkronkan posisi lokal dan hentikan status bergerak. Token "OK" hanya
      // balasan ping heartbeat — TIDAK menghentikan status gerak.
      if (entry.direction !== 'RX') return;
      const p = String(entry.payload).trim();

      // Jabat tangan kapabilitas — dicek PADA AWAL, sebelum KOREKSI:/ARRIVE:/,
      // karena "OK;..." juga bisa sizeable sebagai awalan "OK" persis.
      const info = parseFirmwareInfo(p);
      if (info !== null) {
        setFirmwareInfo((prev) => {
          // Jangan turunkan status "tahu" kembali jadi "tidak tahu" hanya
          // karena satu balasan yang tidak tegas. Firmware lama yang sempat
          // terhubung sebelumnya tidak boleh membatalkan jabat tangan
          // yang sudah berhasil.
          if (prev?.koreksi === true && info.koreksi === false) return prev;
          return info;
        });
        addTcpLog(
          'RX',
          info.koreksi
            ? `Firmware ${info.version ?? '?'} — mendukung koreksi manual ` +
              `(langkah ${info.stepMm ?? '?'} mm, jatah ${info.maxMm ?? '?'} mm)`
            : 'Firmware lama — koreksi manual tidak tersedia, tombol Maju/Mundur dinonaktifkan'
        );
        return;
      }

      if (p.startsWith('KOREKSI:')) {
        // ATG-6.0 — balasan koreksi jarak. Sengaja dipisah dari cabang
        // POS_DONE di bawah: koreksi tidak boleh divisive sequence, dan
        // posisinya harus dikirim ke popup yang SEDANG terbuka tanpa
        // membukanya ulang.
        const report = parseKoreksiMessage(p);
        if (report === null) {
          // Balasan rusak / dari versi lain — jangan tampilkan angka karangan.
          setCorrection((prev) =>
            prev === null ? null : { ...prev, pending: false, notice: 'Balasan koreksi tidak terbaca.' }
          );
          setDiscrimJog((prev) =>
            prev.pending
              ? {
                  pending: false,
                  notice: 'Balasan geser tidak terbaca.',
                  timeout: false,
                  timeoutMs: KOREKSI_BALASAN_TIMEOUT_MS
                }
              : prev
          );
          return;
        }

        const clicksLeft = koreksiClicks(report.leftMm);

        if (!report.moved) {
          // Ditolak: motor tidak bergerak, jadi posisi popup TIDAK diubah.
          // Sisa jatah & alasannya yang ditampilkan supaya operator tahu
          // kenapa tombolnya tidak merespons.
          const notice = KOREKSI_NOTICE[report.status] ?? 'Koreksi ditolak.';
          addTcpLog('RX', `Koreksi ditolak (${report.status}) — ${notice}`, 'ERR');
          setCorrection((prev) =>
            prev === null
              ? null
              : // leftMm ikut diperbarui, bukan hanya clicksLeft: kalau tidak,
                // panel menampilkan "Sisa 100 mm (96 klik lagi)" — dua angka
                // yang saling bertentangan di depan operator.
                { ...prev, pending: false, notice, leftMm: report.leftMm, clicksLeft }
          );
          setDiscrimJog((prev) =>
            prev.pending
              ? {
                  pending: false,
                  notice,
                  timeout: false,
                  timeoutMs: KOREKSI_BALASAN_TIMEOUT_MS
                }
              : prev
          );
          return;
        }

        // Berhasil bergerak: perbarui posisi motor dengan hasil rotasi asli
        // dari firmware (bukan interpolasi animasi lokal).
        const posMm = report.posMm ?? 0;
        setPositionKnown(true);
        setMotorStatus((prev) => ({
          ...prev,
          currentPositionMeter: posMm / 1000,
          isMoving: false,
          direction: 'IDLE'
        }));
        setMeasurementPrompt((prev) =>
          prev === null
            ? prev
            : {
                ...prev,
                // Peringatan hilang kalau posisi sudah masuk toleransi, tapi
                // POPUP TETAP TERBUKA — operator masih harus mengisi nilai.
                offPoint:
                  report.status === 'OFF_POINT'
                    ? { status: 'OFF_POINT', posMm, targetMm: report.targetMm ?? 0, deltaMm: report.deltaMm ?? 0 }
                    : null
              }
        );
        setCorrection({
          leftMm: report.leftMm,
          clicksLeft,
          pending: false,
          notice: null,
          inTolerance: report.status === 'OK'
        });
        // Geser diskriminasi selesai: buka kunci tombol Geser. Posisi & delta
        // sudah diperbarui di atas lewat jalur yang sama dengan koreksi biasa.
        setDiscrimJog((prev) =>
          prev.pending
            ? {
                pending: false,
                notice: null,
                timeout: false,
                timeoutMs: KOREKSI_BALASAN_TIMEOUT_MS
              }
            : prev
        );
        addTcpLog(
          'RX',
          report.status === 'OK'
            ? `Koreksi berhasil — posisi ${posMm} mm, sudah di dalam toleransi target ${report.targetMm} mm ` +
              `(sisa ${report.leftMm} mm)`
            : `Koreksi ${posMm - (report.targetMm ?? posMm)} mm dari target ${report.targetMm} mm ` +
              `(sisa ${report.leftMm} mm)`
        );
      } else if (p.startsWith('ARRIVE:')) {
        // Status kedatangan dari firmware (rotasi + sensor A0). Disimpan dulu
        // karena POS_DONE: menyusul langsung dan yang membuka popup.
        const report = parseArriveMessage(p);
        arrivalReportRef.current = report;
        if (report && report.status === 'OFF_POINT') {
          addTcpLog(
            'RX',
            `PERINGATAN: motor berhenti ${formatDeltaCm(report.deltaMm)} dari target ` +
              `(${report.posMm} mm vs ${report.targetMm} mm) — sensor A0 tidak mengonfirmasi`
          );
        }
      } else if (p.startsWith('POS_DONE:')) {
        const mm = Number(p.substring(9));
        const posMeter = Number.isNaN(mm) ? null : mm / 1000;
        if (posMeter !== null) {
          // Posisi ini berasal dari sensor A0 di rel — posisi pillar yang nyata,
          // jadi boleh ditampilkan.
          setPositionKnown(true);
          setMotorStatus((prev) => ({
            ...prev,
            currentPositionMeter: posMeter,
            targetPositionMeter: posMeter,
            isMoving: false,
            direction: 'IDLE'
          }));
          // Sekuens: motor sudah berhenti fisik di titik (A0/posisi) → lanjut.
          if (pendingSeqMoveRef.current && isRunningSequenceRef.current) {
            pendingSeqMoveRef.current = false;
            onSequenceArrivedRef.current?.();
          }
        }
      } else if (p === 'HOME_DONE') {
        // Kalibrasi HOME selesai: sensor A1 di ujung >17 m terpicu. Baru di
        // titik ini posisi pilar benar-benar diketahui (17.7 m), jadi baru
        // sekarang posisi ditampilkan di ujung rel.
        // (Selanjutnya operator harus ZERO (0m) sebelum pengujian.)
        setCalibSearch('NONE');
        setPositionKnown(true);
        setIsHomed(true);
        setMotorStatus((prev) => ({
          ...prev,
          // Parkir di limit A1 ujung atas rel = 13,0 m fisik + offset 4,7 m.
          currentPositionMeter: HOME_ORIGIN_METER,
          targetPositionMeter: HOME_ORIGIN_METER,
          isMoving: false,
          direction: 'IDLE',
          homeSensorActive: true
        }));
      } else if (p === 'ZERO_DONE') {
        // Kalibrasi ZERO selesai: motor berhenti di limit A1 ujung <5 m
        // (koordinat skala-label 4700 = 4,7 m).
        // Setelah ini pengujian naik/turun (@<mm> via A0) boleh dijalankan.
        setCalibSearch('NONE');
        setPositionKnown(true);
        setIsHomed(true);
        setIsZeroed(true);
        setMotorStatus((prev) => ({
          ...prev,
          currentPositionMeter: ZERO_ORIGIN_METER,
          targetPositionMeter: ZERO_ORIGIN_METER,
          isMoving: false,
          direction: 'IDLE',
          zeroSensorActive: true
        }));
      } else if (p === 'NOT_HOMED') {
        // Firmware menolak karena motor belum di-HOME (klik HOME (17m) dulu).
        setCalibSearch('NONE');
        setIsHomed(false);
        setIsZeroed(false);
        setMotorStatus((prev) => ({ ...prev, isMoving: false, direction: 'IDLE' }));
        setCalibrationRequired({ action: 'Firmware menolak: motor belum di-HOME. Klik HOME (17m) dulu.' });
      } else if (p === 'NOT_ZEROED') {
        // Firmware menolak karena sudah HOME tapi belum ZERO (klik ZERO (0m) dulu).
        setCalibSearch('NONE');
        setMotorStatus((prev) => ({ ...prev, isMoving: false, direction: 'IDLE' }));
        setCalibrationRequired({ action: 'Firmware menolak: motor sudah di-HOME tapi belum di-ZERO. Klik ZERO (0m) dulu.' });
      } else if (p === 'UKUR_DONE') {
        // Stroke ukur selesai.
        setCalibSearch('NONE');
        setMotorStatus((prev) => ({ ...prev, isMoving: false, direction: 'IDLE' }));
      } else if (p === 'ACK') {
        // Mode ukur mulai: motor sedang melakukan stroke ukur.
        setMotorStatus((prev) => ({ ...prev, isMoving: true }));
      }
    });
    return unsubscribe;
  }, []);

  // Auto-deteksi koneksi putus dari main process (ping 'y' tidak lagi dibalas)
  // → hentikan motor, tutup modal, dan reset status.
  const connectedRef = useRef(motorStatus.connected);
  connectedRef.current = motorStatus.connected;
  useEffect(() => {
    const unsubscribe = window.desktopApp?.onHardwareState?.((state) => {
      if (state.connected === false && connectedRef.current) {
        connectedRef.current = false;
        if (sequenceAdvanceTimeoutRef.current !== null) {
          clearTimeout(sequenceAdvanceTimeoutRef.current);
          sequenceAdvanceTimeoutRef.current = null;
        }
        sequenceDirectionRef.current = null;
        sequenceStepRef.current = null;
        completedSequenceStepRef.current = null;
        waitingForInputRef.current = false;
        pendingSeqMoveRef.current = false;
        // Koneksi putus di tengah pencarian sensor → berhenti menampilkan
        // "Mencari sensor…". Posisi TIDAK di-reset: nyolat LAN tidak memindahkan
        // motor, dan isHomed/isZeroed juga tidak direset di sini.
        setCalibSearch('NONE');
        setMeasurementPrompt(null);
        closeCorrection();
        // Tidak ada lagi balasan yang bisa ditunggu dari board yang terputus.
        setDiscrimJog({
          pending: false,
          notice: null,
          timeout: false,
          timeoutMs: KOREKSI_BALASAN_TIMEOUT_MS
        });
        setIsRunningSequence(false);
        setMotorStatus((prev) => ({
          ...prev,
          connected: false,
          isMoving: false,
          direction: 'IDLE',
          targetPositionMeter: prev.currentPositionMeter
        }));
        addTcpLog('SYS', 'Koneksi ke firmware terputus. Motor dihentikan.', 'ERR');
      }
    });
    return unsubscribe;
  }, []);

  // ===== AUTO-RECONNECT =====
  // Saat koneksi putus (kabel LAN dicabut, perangkat mati, dsb) dan opsi
  // "Auto Reconnect" aktif di PENGATURAN, aplikasi mencoba terhubung ulang
  // otomatis tiap 5 detik — tanpa perlu klik tombol status di header.
  // Jika diputus secara manual lewat tombol, auto-reconnect dijeda.
  useEffect(() => {
    if (motorStatus.connected) {
      if (skipAutoReconnectRef.current) skipAutoReconnectRef.current = false;
      return;
    }
    if (!tcpConfig.autoReconnect) return;
    if (skipAutoReconnectRef.current) return;
    if (!window.desktopApp?.connectHardware) return;

    const timer = setTimeout(async () => {
      try {
        const result = await window.desktopApp?.connectHardware?.(tcpConfig);
        if (result?.ok) {
          connectedRef.current = true;
          setMotorStatus((prev) => ({ ...prev, connected: true }));
          addTcpLog('SYS', `Auto-reconnect: terhubung kembali ke firmware UDP ${tcpConfig.host}:${tcpConfig.port}`, 'OK');
        }
      } catch {
        // gagal → akan dicoba lagi 5 detik kemudian
      }
    }, 5000);

    return () => clearTimeout(timer);
  }, [
    motorStatus.connected,
    tcpConfig.autoReconnect,
    tcpConfig.host,
    tcpConfig.port,
    tcpConfig.timeoutMs
  ]);

  // Motor movement simulation effect
  useEffect(() => {
    if (!motorStatus.isMoving) return;

    // ===== KOREKSI SENIOR =====
    // Selama firmware mencari sensor HOME/ZERO, posisi pilar belum diketahui.
    // Simulasi lokal DIMATIKEN di sini: aplikasi tidak boleh mengarang gerak
    // pillar dari angka 0,000 m yang asalnya tidak diketahui, tidak boleh
    // memalsukan ACK:POS_REACHED, dan tidak boleh menyalakan indicator sensor
    // sebelum sensor A1 benar-benar terpicu. Posisi baru ditampilkan setelah
    // firmware melaporkan HOME_DONE / ZERO_DONE.
    if (calibSearch !== 'NONE') return;

    const interval = setInterval(() => {
      setMotorStatus((prev) => {
        const diff = prev.targetPositionMeter - prev.currentPositionMeter;
        if (Math.abs(diff) < 0.05) {
          // Reached target
          const finalPos = prev.targetPositionMeter;
          addTcpLog('RX', `ACK:POS_REACHED;POS=${finalPos.toFixed(3)}m;LIMIT_HOME=${finalPos >= HOME_ORIGIN_METER - HOME_SENSOR_TOLERANCE_M ? '1' : '0'};LIMIT_ZERO=${Math.abs(finalPos - ZERO_ORIGIN_METER) < ZERO_SENSOR_TOLERANCE_M ? '1' : '0'}`);
          return {
            ...prev,
            currentPositionMeter: finalPos,
            isMoving: false,
            direction: 'IDLE',
            zeroSensorActive: Math.abs(finalPos - ZERO_ORIGIN_METER) < ZERO_SENSOR_TOLERANCE_M,
            homeSensorActive: finalPos >= HOME_ORIGIN_METER - HOME_SENSOR_TOLERANCE_M,
            limitMaxSensorActive: finalPos >= HOME_ORIGIN_METER + MAX_LIMIT_AHEAD_M
          };
        }

        const step = diff > 0 ? 0.075 : -0.075;
        const nextPos = prev.currentPositionMeter + step;
        const reachesTarget = diff > 0 ? nextPos >= prev.targetPositionMeter : nextPos <= prev.targetPositionMeter;
        const newPos = reachesTarget ? prev.targetPositionMeter : nextPos;
        return {
          ...prev,
          currentPositionMeter: newPos,
          zeroSensorActive: Math.abs(newPos - ZERO_ORIGIN_METER) < ZERO_SENSOR_TOLERANCE_MOVING_M,
          homeSensorActive: newPos >= HOME_ORIGIN_METER - HOME_SENSOR_TOLERANCE_M
        };
      });
    }, 250);

    return () => clearInterval(interval);
  }, [motorStatus.isMoving, calibSearch]);

  const requestSequenceMeasurement = (meter: number, direction: 'UP' | 'DOWN') => {
    // Laporan ARRIVE: disimpan di ref oleh handler RX tepat sebelum POS_DONE.
    // Hanya status OFF_POINT yang ikut diteruskan ke modal — kalau null (mis.
    // firmware lama yang tidak mengirim ARRIVE:, atau posisinya tidak sesuai
    // target) popup tetap normal, tidak alarmed tanpa bukti.
    const report = arrivalReportRef.current;
    const targetMm = Math.round(meter * 1000);
    if (report !== null && Math.abs(report.targetMm - targetMm) > 1) {
      // Laporan ARRIVE: milik titik yang BERBEDA (balasan terlambat, atau sisa
      // titik sebelumnya). Buang — jangan dipakai untuk titik ini.
      arrivalReportRef.current = null;
    }
    const fresh = arrivalReportRef.current;
    const offPoint = fresh !== null && fresh.status === 'OFF_POINT' ? fresh : null;
    // Koreksi hanya diaktifkan kalau motor benar-benar meleset di titik ini.
    // Kalau arrival meleset, koreksi baru masuk akal; kalau tidak, tidak ada
    // masalah yang perlu dikoreksi — jangan tampilkan tombol yang tak berguna.
    const koreksiAktif = offPoint !== null;
    setMeasurementPrompt({ meter, direction, offPoint });
    // Notifikasi geser milik titik sebelumnya jangan ikut terbawa ke popup
    // titik baru. `pending` sengaja TIDAK direset: kalau motor masih bergerak,
    // tombol Geser harus tetap terkunci sampai balasannya tiba.
    setDiscrimJog((prev) => ({ ...prev, notice: null, timeout: false }));
    // Jatah 10 cm ditampilkan dari nol sampai balasan firmware yang pertama.
    setCorrection(
      koreksiAktif
        ? {
            leftMm: KOREKSI_MAX_MM,
            clicksLeft: koreksiClicks(KOREKSI_MAX_MM),
            pending: false,
            notice: null,
            inTolerance: false
          }
        : null
    );
  };

  // --- ATG-6.0: koreksi jarak manual (maju / mundur) ------------------------
  // Mengirim '@+<mm>' (maju, posisi bertambah, arah 17 m) atau '@-<mm>'
  // (mundur, posisi berkurang, arah 4,7 m). Setiap klik bernilai
  // KOREKSI_STEP_MM dan memakai jatah TOTAL bersama kedua arah.
  //
  // 'pending' dipasang supaya klik ganda tidak mengirim dua perintah sebelum
  // balasan pertama tiba: dua langkah back-to-back akan memakai dua kali jatah
  // tanpa operator sempat melihat posisi di antaranya.
  const handleJog = (direction: 'UP' | 'DOWN') => {
    if (!requireHardwareConnection('Koreksi jarak motor')) return;
    if (correction === null) return;
    if (correction.pending) return;
    // Pengaman lapis pertama (sebenarnya sudah dicegat di UI). Ini yang membuat
    // perintah "@+<mm>" tidak pernah sampai ke firmware yang tidak memahamnya.
    if (firmwareInfo?.koreksi !== true) {
      addTcpLog(
        'TX',
        firmwareInfo === null
          ? 'Koreksi ditolak: capabilities firmware belum diketahui (belum ada balasan ping)'
          : 'Koreksi ditolak: firmware tidak mendukung koreksi manual (KOREKSI=1 tidak dilaporkan)',
        'ERR'
      );
      return;
    }
    if (correction.clicksLeft === null || correction.clicksLeft <= 0) {
      // Tombol sudah dimatikan di UI; ini pengaman kalau terpicu lewat keyboard.
      addTcpLog('TX', 'Koreksi ditolak: jatah 10 cm sudah habis');
      return;
    }
    const step = direction === 'UP' ? KOREKSI_STEP_MM : -KOREKSI_STEP_MM;
    const packet = `@${step > 0 ? '+' : '-'}${KOREKSI_STEP_MM}`;
    addTcpLog('TX', `${packet} (koreksi ${direction === 'UP' ? 'maju' : 'mundur'} ${KOREKSI_STEP_MM} mm)`);
    setCorrection({ ...correction, pending: true, notice: null });
    setCorrectionTimeout(false);
    if (motorStatus.connected) {
      void sendHardwarePacket(packet);
    }
  };

  const applySequenceMeasurement = (meter: number, direction: 'UP' | 'DOWN', rawValue: number) => {
    const value = rawValue;
    const isCalibration = activeTestMode === 'KALIBRASI';
    const fields = isCalibration
      ? direction === 'UP'
        ? { target: 'stdNaik' as const, display: 'algDiskSebelum' as const }
        : { target: 'stdTurun' as const, display: 'algDiskSetelah' as const }
      : direction === 'UP'
        ? { target: 'algNaik' as const }
        : { target: 'algTurun' as const };

    setRows((prev) => prev.map((row) => (
      row.meter === meter
        ? {
            ...row,
            [fields.target]: value.toFixed(3),
            ...(isCalibration && fields.display ? { [fields.display]: value.toFixed(3) } : {})
          }
        : row
    )));
  };

  // Advance the sequence to the next checked point. Only called after the
  // measurement modal has been answered (saved or cancelled), so the motor
  // stays stationary while the operator enters the value.
  const advanceSequence = (
    direction: 'UP' | 'DOWN',
    completedBy: 'confirm' | 'skip' | 'cancel' | 'auto' = 'auto'
  ) => {
    const currentMeter = sequenceStepRef.current;
    if (currentMeter === null) return;

    waitingForInputRef.current = false;

    const checkedMeters = rowsRef.current
      .filter((r) => r.selected)
      .map((r) => r.meter)
      .sort((a, b) => a - b);

    let nextMeter: number | null = null;
    if (direction === 'UP') {
      nextMeter = checkedMeters.find((m) => m > currentMeter) ?? null;
    } else {
      for (let i = checkedMeters.length - 1; i >= 0; i--) {
        if (checkedMeters[i] < currentMeter) {
          nextMeter = checkedMeters[i];
          break;
        }
      }
    }

    if (nextMeter === null) {
      sequenceDirectionRef.current = null;
      sequenceStepRef.current = null;
      setIsRunningSequence(false);
      addTcpLog('RX', `ACK:SEQ_COMPLETE_${direction};TOTAL_POINTS=${checkedMeters.length};STATUS=SUCCESS`);
      // Titik tercentang TERAKHIR selesai diisi lewat Simpan → beri tahu operator
      // bahwa sekuens (naik atau turun) sudah selesai. Lewati/Batal tidak memicu
      // popup — sekuens berakhir senyap seperti biasa.
      if (completedBy === 'confirm') {
        setSequenceComplete({ direction, totalPoints: checkedMeters.length });
      }
      return;
    }

    sequenceStepRef.current = nextMeter;
    completedSequenceStepRef.current = null;
    discrimStateRef.current = null;
    handleMoveToMeter(nextMeter);
  };

  // Dipanggil saat motor BENAR-BENAR berhenti di titik (firmware POS_DONE:<mm>).
  // Buka modal input nilai, atau lanjut ke titik berikutnya yang dicentang.
  // (Sekuens tidak lagi bergantung pada simulasi animasi lokal — popup hanya
  // muncul setelah kedatangan fisik terkonfirmasi lewat POS_DONE.)
  const onSequenceArrived = () => {
    const direction = sequenceDirectionRef.current;
    const meter = sequenceStepRef.current;
    if (!direction || meter === null || completedSequenceStepRef.current === meter) return;

    completedSequenceStepRef.current = meter;
    sequenceAdvanceTimeoutRef.current = setTimeout(() => {
      if (rowsRef.current.some((row) => row.meter === meter && row.selected)) {
        // Motor berhenti di titik tercentang → buka modal input nilai.
        waitingForInputRef.current = true;
        requestSequenceMeasurement(meter, direction);
        return;
      }
      advanceSequence(direction);
    }, 0);
  };
  onSequenceArrivedRef.current = onSequenceArrived;

  // Handler: Move motor to specific meter (kirim posisi absolut dalam mm)
  const handleMoveToMeter = (meter: number) => {
    if (!requireHardwareConnection(`Gerakkan motor ke ${meter} m`)) return;
    if (!requireZero(`Gerakkan motor ke ${meter} m`)) return;
    const targetMm = Math.round(meter * 1000);
    // Buang status kedatangan titik sebelumnya. Kalau motor berhenti tanpa
    // mengirim ARRIVE: (mis. E-STOP di tengah jalan), popup HARUS tetap normal
    // dan bukan menampilkan meleset dari titik yang lalu.
    arrivalReportRef.current = null;
    addTcpLog('TX', `@${targetMm} (pindah ke posisi ${meter.toFixed(3)} m)`);
    if (motorStatus.connected) {
      void sendHardwarePacket(`@${targetMm}`);
    }
    // Saat sedang sekuens: motor belum dianggap tiba sampai firmware
    // membalas POS_DONE:<mm> (berhenti fisik via sensor A0 / posisi).
    // Dipakai sequenceDirectionRef (bukan state isRunningSequence) supaya
    // pergerakan pertama sekuens ikut terdeteksi sebelum re-render.
    if (sequenceDirectionRef.current) pendingSeqMoveRef.current = true;
    setMotorStatus((prev) => ({
      ...prev,
      targetPositionMeter: meter,
      isMoving: true,
      direction: meter > prev.currentPositionMeter ? 'UP' : 'DOWN'
    }));
  };

  // Handler: ZERO — kalibrasi ke limit A1 di ujung sebelum 5 m: perintah '-'
  // firmware (motor mundur sampai A1, koordinat 4700 = 4,7 m, respons ZERO_DONE).
  // Syarat: HOME_DONE dulu (kalibrasi bertingkat).
  const handleZero = () => {
    if (!requireHardwareConnection('Kalibrasi ZERO (cari limit A1)')) return;
    addTcpLog('TX', '- (ZERO - kalibrasi: motor mundur sampai limit A1 di ujung sebelum 5 m, posisi -> 4700)');
    // KOREKSI SENIOR: selama firmware mencari limit A1 di ujung <5 m, posisi
    // pilar belum diketahui → tidak ada animasi/angka posisi karangan.
    setCalibSearch('ZERO');
    if (motorStatus.connected) {
      void sendHardwarePacket('-');
    }
    setMotorStatus((prev) => ({
      ...prev,
      targetPositionMeter: ZERO_ORIGIN_METER,
      isMoving: true,
      direction: ZERO_ORIGIN_METER > prev.currentPositionMeter ? 'UP' : 'DOWN'
    }));
    updateTimestamp();
  };

  // Handler: HOME — kalibrasi awal: perintah '+' firmware (motor ke arah 17 m
  // sampai limit A1 di ujung setelah 17 m, respons HOME_DONE). Wajib pertama
  // kali saat program baru dinyalakan; SYARAT sebelum ZERO & pengujian naik/turun.
  const handleHome = () => {
    if (!requireHardwareConnection('Kalibrasi HOME (cari limit A1)')) return;
    addTcpLog('TX', '+ (HOME - kalibrasi: motor ke arah 17 m sampai limit A1 di ujung setelah 17 m)');
    // ===== KOREKSI SENIOR =====
    // Saat aplikasi pertama kali dibuka, posisi pilar sama sekali tidak diketahui.
    // Karena itu TIDAK ada animasi posisi saat HOME ditekan: simulasi gerak lokal
    // dimatikan (lihat efek simulasi) dan marker pilar disembunyikan sampai
    // firmware benar-benar melaporkan HOME_DONE (sensor A1 di ujung 17 m menyala).
    // Baru saat itu posisi pilar 17,7 m ditampilkan di ujung rel.
    setCalibSearch('HOME');
    if (motorStatus.connected) {
      void sendHardwarePacket('+');
    }
    setMotorStatus((prev) => ({
      ...prev,
      // targetPositionMeter sengaja TIDAK diubah ke 17,7 m: dengan posisi awal yang
      // tidak diketahui, angka target hanya akan dipakai simulasi untuk mengarang
      // jalur gerak. Arah 'UP' tetap benar karena firmware selalu berjalan ke
      // ujung 17 m saat kalibrasi HOME.
      isMoving: true,
      direction: 'UP'
    }));
    updateTimestamp();
  };

  // Handler: Pengujian Naik — mulai dari titik checked terendah, berhenti di tertinggi
  const handlePengujianNaik = () => {
    if (isRunningSequence) return;
    if (!requireHardwareConnection('Pengujian Naik')) return;
    if (!requireZero('Pengujian Naik')) return;

    const checkedMeters = rowsRef.current
      .filter((r) => r.selected)
      .map((r) => r.meter)
      .sort((a, b) => a - b);
    if (checkedMeters.length === 0) return;

    const startMeter = checkedMeters[0];
    const endMeter = checkedMeters[checkedMeters.length - 1];
    setIsRunningSequence(true);
    addTcpLog('TX', `CMD:SEQ_START_UP:${startMeter}TO${endMeter}\\r\\n`);

    sequenceDirectionRef.current = 'UP';
    sequenceStepRef.current = startMeter;
    completedSequenceStepRef.current = null;
    discrimStateRef.current = null;

    // Motor sudah berhenti tepat di titik awal (mis. lanjut TURUN tepat
    // setelah NAIK selesai)? Jangan gerakkan motor — cukup minta nilainya di
    // titik itu, tanpa perintah gerak apa pun.
    const atStartMeter =
      positionKnown &&
      Math.abs(motorStatus.currentPositionMeter - startMeter) <= POSITION_MATCH_TOLERANCE_M;
    if (atStartMeter) {
      // Tandai titik ini sudah "tiba" supaya POS_DONE nyasar tidak memprosesnya
      // dua kali, lalu buka popup input tanpa perintah gerak.
      completedSequenceStepRef.current = startMeter;
      waitingForInputRef.current = true;
      addTcpLog(
        'SYS',
        `Motor sudah di titik awal ${startMeter.toFixed(3)} m — langsung minta nilai tanpa gerak.`
      );
      requestSequenceMeasurement(startMeter, 'UP');
      return;
    }

    handleMoveToMeter(startMeter);
  };

  // Handler: Pengujian Turun — mulai dari titik checked tertinggi, berhenti di terendah
  const handlePengujianTurun = () => {
    if (isRunningSequence) return;
    if (!requireHardwareConnection('Pengujian Turun')) return;
    if (!requireZero('Pengujian Turun')) return;

    const checkedMeters = rowsRef.current
      .filter((r) => r.selected)
      .map((r) => r.meter)
      .sort((a, b) => b - a);
    if (checkedMeters.length === 0) return;

    const startMeter = checkedMeters[0];
    const endMeter = checkedMeters[checkedMeters.length - 1];
    setIsRunningSequence(true);
    addTcpLog('TX', `CMD:SEQ_START_DOWN:${startMeter}TO${endMeter}\\r\\n`);

    sequenceDirectionRef.current = 'DOWN';
    sequenceStepRef.current = startMeter;
    completedSequenceStepRef.current = null;
    discrimStateRef.current = null;

    // Motor sudah berhenti tepat di titik awal (mis. TURUN langsung setelah
    // NAIK selesai di titik yang sama)? Jangan gerakkan motor — langsung
    // minta nilai di titik itu.
    const atStartMeter =
      positionKnown &&
      Math.abs(motorStatus.currentPositionMeter - startMeter) <= POSITION_MATCH_TOLERANCE_M;
    if (atStartMeter) {
      completedSequenceStepRef.current = startMeter;
      waitingForInputRef.current = true;
      addTcpLog(
        'SYS',
        `Motor sudah di titik awal ${startMeter.toFixed(3)} m — langsung minta nilai tanpa gerak.`
      );
      requestSequenceMeasurement(startMeter, 'DOWN');
      return;
    }

    handleMoveToMeter(startMeter);
  };

  // Inti Emergency Stop (tanpa pemeriksaan koneksi). Dipakai oleh E-STOP yang
  // sudah terhubung dan oleh rutinitas penutupan aplikasi.
  const stopMotorInternal = () => {
    if (sequenceIntervalRef.current) clearInterval(sequenceIntervalRef.current);
    if (sequenceAdvanceTimeoutRef.current) clearTimeout(sequenceAdvanceTimeoutRef.current);
    sequenceDirectionRef.current = null;
    sequenceStepRef.current = null;
    completedSequenceStepRef.current = null;
    waitingForInputRef.current = false;
    pendingSeqMoveRef.current = false;
    // E-STOP membatalkan pencarian sensor: motor tidak lagi mencari limit A1,
    // jadi posisi pilar kembali ditampilkan apa adanya (bukan "mencari sensor")
    // supaya tampilan tidak nyangkut selamanya.
    setCalibSearch('NONE');
    setMeasurementPrompt(null);
    closeCorrection();
    setIsRunningSequence(false);
    addTcpLog('TX', 's (EMERGENCY STOP)', 'ERR');
    if (motorStatus.connected) {
      void sendHardwarePacket('s');
    }
    setMotorStatus((prev) => ({
      ...prev,
      isMoving: false,
      direction: 'IDLE',
      targetPositionMeter: prev.currentPositionMeter
    }));
    addTcpLog('RX', 'ACK:EMERGENCY_STOP_ACTIVE;MOTOR_HALTED', 'ERR');
  };

  // Handler: Emergency Stop
  const handleEmergencyStop = () => {
    if (!requireHardwareConnection('Emergency Stop (E-STOP)')) return;
    stopMotorInternal();
  };

  // Handler: Update Row Data
  const handleRowChange = (index: number, updated: Partial<AtgTestRow>) => {
    setRows((prev) => {
      if (
        activeTestMode === 'TERA_ULANG' &&
        updated.selected === true &&
        prev.filter((row) => row.selected).length >= 5
      ) {
        return prev;
      }
      const next = [...prev];
      next[index] = { ...next[index], ...updated };
      return next;
    });
  };

  // Handler: Toggle All Checkboxes
  const handleToggleAll = (checked: boolean) => {
    setRows((prev) => {
      if (activeTestMode === 'TERA_ULANG') {
        return prev.map((row, index) => ({ ...row, selected: checked && index < 5 }));
      }
      return prev.map((r) => ({ ...r, selected: checked }));
    });
  };

  // Handler: Timestamp
  const updateTimestamp = () => {
    const now = new Date();
    const str = now.toISOString().replace('T', ' ').substring(0, 19) + ' WIB';
    setLastCalibrationTimestamp(str);
  };

  // Handler: Toggle TCP Connection
  const handleToggleTcp = async () => {
    if (!window.desktopApp?.connectHardware || !window.desktopApp?.disconnectHardware) {
      addTcpLog('SYS', 'Bridge hardware hanya tersedia di desktop app.', 'ERR');
      return;
    }

    if (motorStatus.connected) {
      skipAutoReconnectRef.current = true;
      connectedRef.current = false;
      setMotorStatus((prev) => ({ ...prev, connected: false }));
      await window.desktopApp.disconnectHardware();
      addTcpLog('SYS', 'Koneksi ke firmware diputus.', 'INFO');
      return;
    }

    const result = await window.desktopApp.connectHardware(tcpConfig);
    if (result.ok) {
      setMotorStatus((prev) => ({ ...prev, connected: true }));
      addTcpLog('SYS', `Terhubung ke firmware UDP ${tcpConfig.host}:${tcpConfig.port}`, 'OK');
    } else {
      addTcpLog('SYS', result.message ?? 'Gagal terhubung ke firmware.', 'ERR');
    }
  };

  // Handler: Select Menu Kiri
  const handleSelectTestMode = (mode: TestType) => {
    setActiveTestMode(mode);
    if (mode === 'TERA_ULANG') {
      setRows((prev) => prev.map((row) => ({ ...row, selected: false })));
    } else if (mode === 'KALIBRASI') {
      // KALIBRASI wajib menguji SETIAP meter 5-17 m, jadi semua titik otomatis
      // dicentang saat mode ini dipilih. Tanpa ini, sisa centang dari mode
      // sebelumnya (mis. TERA_ULANG yang mengosongkan semua) ikut terbawa dan
      // motor bisa melewati meter tanpa popup pengukuran.
      setRows((prev) => prev.map((row) => ({ ...row, selected: true })));
    }
    addTcpLog('TX', `CMD:SET_MODE:${mode}\\r\\n`);
    updateTimestamp();
  };

  // Handler: Presets
  const handleFillPresetData = (type: TestType) => {
    setRows((prev) =>
      prev.map((r) => {
        const nominal = r.meter * 1000;
        if (type === 'EVALUASI_TIPE') {
          // Add realistic micrometer/millimeter deviation
          const noiseNaik = Math.sin(r.meter) * 0.45;
          const noiseTurun = Math.cos(r.meter) * 0.35;
          return {
            ...r,
            algNaik: (nominal + noiseNaik).toFixed(0),
            algTurun: (nominal + noiseTurun).toFixed(0),
            stdNaik: '0',
            stdTurun: '0',
          };
        } else {
          return {
            ...r,
            algNaik: nominal.toFixed(0),
            algTurun: nominal.toFixed(0),
            stdNaik: '0',
            stdTurun: '0',
          };
        }
      })
    );
    addTcpLog('SYS', `Data preset untuk ${type} berhasil dimuat ke tabel.`);
  };

  // Handler: Export CSV File
  const handleExportCsv = () => {
    let csv = `LAPORAN HASIL PENGUJIAN OTOMASI ATG HORIZONTAL (1 - 17 METER)\n`;
    csv += `Tanggal Pengujian,${lastCalibrationTimestamp}\n`;
    csv += `Alat Uji (DUT),${exportSettings.merkModelAtg}\n`;
    csv += `Nomor Seri,${exportSettings.nomorSeriAtg}\n`;
    csv += `Operator Penguji,${exportSettings.operatorName}\n`;
    csv += `Instansi Pemilik,${exportSettings.instansiPemilik}\n`;
    csv += `Batas Kesalahan Izin (BKD),±${exportSettings.batasKesalahanIzinMm} mm\n\n`;

    // Kolom terakhir menandai nilai yang diambil saat motor meleset dari target
    // (sensor A0 tidak mengonfirmasi). Nilai hasil operator tetap ditulis apa
    // adanya — kolom ini hanya memberi tahu pembaca laporan bahwa pengukuran
    // ini perlu ditinjau, dan memberi angka selisihnya.
    csv += `No,Titik Uji (m),Status,ALG Naik (mm),ALG Turun (mm),Std Naik (mm),Std Turun (mm),Deviasi (mm),Hasil BKD,Catatan Sampling\n`;

    const marks = offPointMarksRef.current;
    const hasOffPointMark = (meter: number) =>
      marks[offPointKey(meter, 'UP')] !== undefined || marks[offPointKey(meter, 'DOWN')] !== undefined;
    const offPointNote = (meter: number) => {
      const parts: string[] = [];
      for (const dir of ['UP', 'DOWN'] as const) {
        const mark = marks[offPointKey(meter, dir)];
        if (mark) {
          parts.push(`${dir === 'UP' ? 'Naik' : 'Turun'}: ${formatDeltaCm(mark.deltaMm)} (${mark.posMm} mm)`);
        }
      }
      return parts.join('; ');
    };

    rows.forEach((r, idx) => {
      const naik = parseFloat(activeTestMode === 'KALIBRASI' ? r.stdNaik : r.algNaik) || 0;
      const turun = parseFloat(activeTestMode === 'KALIBRASI' ? r.stdTurun : r.algTurun) || 0;
      const deviasi = Math.abs(naik - turun);
      const isPass = deviasi <= exportSettings.batasKesalahanIzinMm;

      csv += `${idx + 1},${r.meter},${r.selected ? 'Diuji' : 'Dilewati'},${r.algNaik},${r.algTurun},${r.stdNaik},${r.stdTurun},${deviasi.toFixed(3)},${isPass ? 'LULUS' : 'BATAL'},${hasOffPointMark(r.meter) ? `DI LUAR TITIK (${offPointNote(r.meter)})` : '-'}\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${exportSettings.fileNamePrefix}_${exportSettings.nomorSeriAtg}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    addTcpLog('SYS', `File CSV '${link.download}' berhasil diekspor.`);
  };

  // Handler: Close App
  const handleCloseApp = () => {
    if (confirm("Apakah Anda ingin menutup aplikasi dan menghentikan seluruh pergerakan motor stepper?")) {
      saveCalibrationSnapshot();
      stopMotorInternal();
      addTcpLog('SYS', 'Aplikasi ditutup.');
      window.desktopApp?.close();
    }
  };

  return (
    <DesktopWindowFrame
      theme={theme}
      onToggleTheme={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
      motorStatus={motorStatus}
      tcpConfig={tcpConfig}
      onOpenSettings={() => setIsSettingsOpen(true)}
      onOpenPreview={() => setIsPreviewOpen(true)}
      onOpenTcpLog={() => setIsTcpLogOpen(true)}
      onToggleTcp={handleToggleTcp}
      onEmergencyStop={handleEmergencyStop}
      onZero={handleZero}
      onHome={handleHome}
      calibSearch={calibSearch}
      onPengujianNaik={handlePengujianNaik}
      onPengujianTurun={handlePengujianTurun}
      onCloseApp={handleCloseApp}
    >
      {/* Header Bar */}
      <Header
        motorStatus={motorStatus}
        tcpConfig={tcpConfig}
        onToggleTcp={handleToggleTcp}
        onEmergencyStop={handleEmergencyStop}
        onOpenTcpLog={() => setIsTcpLogOpen(true)}
        activeTestMode={activeTestMode}
      />

      <>
          {/* Motor Linear Track Visualizer (0 - 17m) */}
          <MotorTrackVisualizer
            motorStatus={motorStatus}
            onMoveToMeter={handleMoveToMeter}
            calibSearch={calibSearch}
            positionKnown={positionKnown}
          />

          {/* Main Work Area: Left Menu + Center/Right 5-17m Table */}
          <main className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
            {/* 1. Bagian Kiri: 4 Tombol Menu Pengujian */}
            <TestingMenuLeft
              activeTestMode={activeTestMode}
              onSelectTestMode={handleSelectTestMode}
              isRunningSequence={isRunningSequence}
              onFillPresetData={handleFillPresetData}
            />

            {/* 2. Bagian Tengah & Kanan: Tabel Bersusun 5-17 Meter */}
            <TestingTable
              rows={rows}
              onRowChange={handleRowChange}
              onToggleAll={handleToggleAll}
              isEditAlgEnabled={isEditAlgEnabled}
              isEditStdEnabled={isEditStdEnabled}
              activeTestMode={activeTestMode}
              currentMotorPos={motorStatus.currentPositionMeter}
              batasKesalahanMm={exportSettings.batasKesalahanIzinMm}
            />
          </main>

          {/* 3. Bagian Bawah: Toolbar Kontrol Motor & Manajemen Data */}
          <BottomToolbar
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenPreview={() => setIsPreviewOpen(true)}
            onCloseApp={handleCloseApp}
            onZero={handleZero}
            onHome={handleHome}
            onPengujianNaik={handlePengujianNaik}
            onPengujianTurun={handlePengujianTurun}
            lastCalibrationTimestamp={lastCalibrationTimestamp}
            isEditAlg={isEditAlgEnabled}
            onToggleEditAlg={() => setIsEditAlgEnabled((enabled) => !enabled)}
            isEditStd={isEditStdEnabled}
            onToggleEditStd={() => setIsEditStdEnabled((enabled) => !enabled)}
            isRunningSequence={isRunningSequence}
            isHomed={isHomed}
            isZeroed={isZeroed}
            isConnected={motorStatus.connected}
            calibSearch={calibSearch}
          />
      </>

      {/* Modals & Drawers */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        exportSettings={exportSettings}
        onSaveExportSettings={setExportSettings}
        tcpConfig={tcpConfig}
        onSaveTcpConfig={setTcpConfig}
      />

      <PreviewModal
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        rows={rows}
        activeTestMode={activeTestMode}
        exportSettings={exportSettings}
        lastCalibrationTimestamp={lastCalibrationTimestamp}
        onExportCsv={handleExportCsv}
      />


      <MeasurementModal
        meter={measurementPrompt?.meter ?? MIN_TEST_METER}
        direction={measurementPrompt?.direction ?? 'UP'}
        isCalibration={activeTestMode === 'KALIBRASI'}
        isOpen={measurementPrompt !== null}
        offPoint={measurementPrompt?.offPoint ?? null}
        correction={correction}
        onJog={handleJog}
        koreksiDidukung={firmwareInfo?.koreksi ?? null}
        timeout={correctionTimeout}
        discrimMode={manualShiftPopup}
        modeLabel={manualShiftPopupLabel}
        discrimBusy={discrimJog.pending}
        discrimNotice={discrimJog.notice}
        discrimTimeout={discrimJog.timeout}
        onSaveOnly={(value) => {
          if (measurementPrompt) {
            const m = measurementPrompt.meter;
            const d = measurementPrompt.direction;
            applySequenceMeasurement(m, d, value);
            if (measurementPrompt.offPoint) {
              const off = measurementPrompt.offPoint;
              offPointMarksRef.current[offPointKey(m, d)] = off;
              addTcpLog(
                'RX',
                `CATATAN: nilai ${value} mm di ${m} m (${manualShiftPopupLabel} - Simpan) disimpan dari pengukuran DI LUAR TITIK (${formatDeltaCm(off.deltaMm)}, posisi ${off.posMm} mm, sensor A0 tidak mengonfirmasi)`
              );
            }
            // JANGAN tutup popup - biar tetap kebuka
          }
        }}
        onNextPoint={() => {
          setMeasurementPrompt(null);
          closeCorrection();
          waitingForInputRef.current = false;
          const dir = sequenceDirectionRef.current;
          if (dir) advanceSequence(dir, 'confirm');
        }}
        onJogDiscrim={(dir, distanceMm) => {
          if (!requireHardwareConnection(`Geser motor (${manualShiftLogLabel})`)) return;
          // Jalur mandiri: TIDAK memakai state `correction` (yang bisa null /
          // jatah habis) dan TIDAK butuh HOME/ZERO. Cukup terhubung + firmware
          // mendukung koreksi relatif. Satu paket membawa SELURUH jarak yang
          // diketik operator, bukan dipecah menjadi klik 1 mm.
          if (discrimJog.pending) return;
          if (firmwareInfo?.koreksi !== true) {
            const notice =
              firmwareInfo === null
                ? 'Kemampuan firmware belum diketahui (belum ada balasan ping).'
                : 'Firmware tidak mendukung geser motor (KOREKSI=1 tidak dilaporkan).';
            addTcpLog(
              'TX',
              `Geser ditolak: ${notice} Upload firmware ATG-6.1 lalu sambungkan ulang.`,
              'ERR'
            );
            setDiscrimJog({
              pending: false,
              notice,
              timeout: false,
              timeoutMs: KOREKSI_BALASAN_TIMEOUT_MS
            });
            return;
          }
          const jarak = Math.trunc(distanceMm);
          if (!Number.isFinite(jarak) || jarak <= 0 || jarak > GESER_MAX_MM) {
            const notice = `Jarak geser harus 1..${GESER_MAX_MM} mm.`;
            addTcpLog('TX', `Geser ditolak: ${notice}`, 'ERR');
            setDiscrimJog({
              pending: false,
              notice,
              timeout: false,
              timeoutMs: KOREKSI_BALASAN_TIMEOUT_MS
            });
            return;
          }
          // ATG-6.1: '!' = geser tanpa jatah 10 cm (mode geser manual: Uji
          // Diskriminasi / Tera Ulang). Firmware lama yang belum melaporkan
          // JOG=1 tetap dilayani dengan '@' supaya tidak diam saja, meski
          // gerakannya dibatasi 10 cm.
          const prefix = firmwareInfo.jog === true ? '!' : '@';
          const packet = `${prefix}${dir === 'UP' ? '+' : '-'}${jarak}`;
          addTcpLog(
            'TX',
            `${packet} (geser ${dir === 'UP' ? 'maju' : 'mundur'} ${jarak} mm — ${manualShiftLogLabel}` +
              `${prefix === '!' ? ', tanpa kuota' : ', dibatasi 10 cm: firmware belum mendukung JOG=1'})`
          );
          setDiscrimJog({
            pending: true,
            notice: null,
            timeout: false,
            timeoutMs: geserTimeoutMs(jarak)
          });
          if (motorStatus.connected) {
            void sendHardwarePacket(packet);
          }
        }}
        onClose={() => {
          // Operator menekan Batal/Esc: lewati titik ini dan lanjut ke titik
          // berikutnya. 'cancel' → TIDAK memunculkan popup "pengujian selesai".
          setMeasurementPrompt(null);
          closeCorrection();
          waitingForInputRef.current = false;
          const dir = sequenceDirectionRef.current;
          if (dir) advanceSequence(dir, 'cancel');
        }}
        onConfirm={(value) => {
          if (measurementPrompt) {
            const m = measurementPrompt.meter;
            const d = measurementPrompt.direction;
            if (manualShiftPopup) {
              applySequenceMeasurement(m, d, value);
              if (measurementPrompt.offPoint) {
                const off = measurementPrompt.offPoint;
                offPointMarksRef.current[offPointKey(m, d)] = off;
                addTcpLog(
                  'RX',
                  `CATATAN: nilai ${value} mm di ${m} m (${manualShiftPopupLabel}) disimpan dari pengukuran DI LUAR TITIK (${formatDeltaCm(off.deltaMm)}, posisi ${off.posMm} mm, sensor A0 tidak mengonfirmasi)`
                );
              }
              return;
            }
            applySequenceMeasurement(m, d, value);
            if (measurementPrompt.offPoint) {
              const off = measurementPrompt.offPoint;
              offPointMarksRef.current[offPointKey(m, d)] = off;
              addTcpLog(
                'RX',
                `CATATAN: nilai ${value} mm di ${m} m disimpan dari pengukuran DI LUAR TITIK (${formatDeltaCm(off.deltaMm)}, posisi ${off.posMm} mm, sensor A0 tidak mengonfirmasi)`
              );
            }
          }
          setMeasurementPrompt(null);
          closeCorrection();
          waitingForInputRef.current = false;
          const dir = sequenceDirectionRef.current;
          if (dir) advanceSequence(dir, 'confirm');
        }}
        onSkip={() => {
          // Operator memilih "Lewati Titik": TIDAK ada nilai yang dicatat, motor
          // langsung lanjut ke titik berikutnya. Dicatat di log supaya terlihat
          // ada titik yang tidak terukur (tidak boleh hilang tanpa jejak).
          if (measurementPrompt?.offPoint) {
            const off = measurementPrompt.offPoint;
            addTcpLog(
              'RX',
              `LEWATI TITIK: ${measurementPrompt.meter} m dilewati tanpa nilai — ` +
                `motor berhenti ${formatDeltaCm(off.deltaMm)} dari target ` +
                `(posisi ${off.posMm} mm, sensor A0 tidak mengonfirmasi)`
            );
          }
          setMeasurementPrompt(null);
          closeCorrection();
          waitingForInputRef.current = false;
          const dir = sequenceDirectionRef.current;
          // 'skip' → melewati titik terakhir TIDAK memunculkan popup selesai.
          if (dir) advanceSequence(dir, 'skip');
        }}
      />

      <SequenceCompleteModal
        isOpen={sequenceComplete !== null}
        direction={sequenceComplete?.direction ?? 'UP'}
        totalPoints={sequenceComplete?.totalPoints ?? 0}
        onClose={() => setSequenceComplete(null)}
      />

      <TcpLogDrawer
        isOpen={isTcpLogOpen}
        onClose={() => setIsTcpLogOpen(false)}
        logs={tcpLogs}
        onClearLogs={() => setTcpLogs([])}
        onSendRawCommand={(cmd) => {
          if (!requireHardwareConnection('Kirim perintah terminal')) return;
          addTcpLog('TX', `${cmd}\\r\\n`);
          void sendHardwarePacket(cmd.trim()).then((ok) => {
            if (!ok) addTcpLog('SYS', 'Perintah tidak terkirim: tidak terhubung ke firmware.', 'ERR');
          });
        }}
        isConnected={motorStatus.connected}
      />

      <HardwareOfflineModal
        isOpen={connRequired !== null}
        actionLabel={connRequired?.action ?? ''}
        host={tcpConfig.host}
        port={tcpConfig.port}
        onClose={() => setConnRequired(null)}
        onTryConnect={() => {
          setConnRequired(null);
          void handleToggleTcp();
        }}
      />

      {/* Modal peringatan kalibrasi: pengujian/gerakan posisi diblokir sampai
          operator klik HOME (17m) lalu ZERO (0m), sesuai balasan firmware
          HOME_DONE / ZERO_DONE (atau NOT_HOMED / NOT_ZEROED). */}
      {calibrationRequired && (
        <div
          className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4"
          onClick={() => setCalibrationRequired(null)}
        >
          <div
            id="modal-calibration-required"
            className="bg-[#1b1e2a] border border-amber-600/60 rounded-lg shadow-2xl max-w-md w-full p-5"
          >
            <h3 className="text-amber-300 font-bold text-sm mb-2 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" />
              MOTOR BELUM DIKALIBRASI
            </h3>
            <p className="text-zinc-300 text-sm mb-3">{calibrationRequired.action}</p>
            <p className="text-zinc-400 text-xs mb-4">
              Klik tombol <span className="text-zinc-100 font-semibold">HOME (17m)</span> agar motor
              mencari limit A1 di ujung 17 m, lalu{' '}
              <span className="text-zinc-100 font-semibold">ZERO (0m)</span> di ujung sebelum 5 m —
              syarat wajib sebelum pengujian naik/turun atau pergerakan ke titik meter.
            </p>
            <button
              id="btn-calibration-close"
              onClick={() => setCalibrationRequired(null)}
              className="px-4 py-1.5 rounded bg-amber-500/20 border border-amber-500/60 text-amber-200 text-xs font-semibold hover:bg-amber-500/30"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </DesktopWindowFrame>
  );
}
