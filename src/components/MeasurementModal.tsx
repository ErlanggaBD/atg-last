import React, { useEffect, useRef, useState } from 'react';
import { X, Save, AlertTriangle, SkipForward, ArrowUp, ArrowDown, MoveHorizontal, ChevronRight } from 'lucide-react';
import {
  formatDeltaCm,
  KOREKSI_STEP_MM,
  KOREKSI_MAX_MM,
  GESER_MAX_MM,
  type ArrivalReport,
  type CorrectionState
} from '../arrival';

interface MeasurementModalProps {
  meter: number;
  direction: 'UP' | 'DOWN';
  isCalibration: boolean;
  isOpen: boolean;
  offPoint?: ArrivalReport | null;
  onClose: () => void;
  onConfirm: (value: number) => void;
  onSkip?: () => void;
  correction?: CorrectionState | null;
  onJog?: (direction: 'UP' | 'DOWN') => void;
  koreksiDidukung?: boolean | null;
  timeout?: boolean;
  /** Layout geser manual + Simpan/Lanjut (Uji Diskriminasi & Tera Ulang). */
  discrimMode?: boolean;
  /** Judul mode yang ditampilkan di popup saat discrimMode aktif. */
  modeLabel?: string;
  onSaveOnly?: (value: number) => void;
  onNextPoint?: () => void;
  onJogDiscrim?: (direction: 'UP' | 'DOWN', distanceMm: number) => void;
  /** true selama perintah geser Uji Diskriminasi menunggu balasan firmware. */
  discrimBusy?: boolean;
  /** Alasan penolakan / peringatan dari firmware untuk geser Uji Diskriminasi. */
  discrimNotice?: string | null;
  /** true kalau balasan geser Uji Diskriminasi tidak datang (jaring pengaman). */
  discrimTimeout?: boolean;
}

export const MeasurementModal: React.FC<MeasurementModalProps> = ({
  meter,
  direction,
  isCalibration,
  isOpen,
  offPoint = null,
  onClose,
  onConfirm,
  onSkip,
  correction = null,
  onJog,
  koreksiDidukung = null,
  timeout = false,
  discrimMode = false,
  modeLabel,
  onSaveOnly,
  onNextPoint,
  onJogDiscrim,
  discrimBusy = false,
  discrimNotice = null,
  discrimTimeout = false
}) => {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [jogDirection, setJogDirection] = useState<'' | 'UP' | 'DOWN'>('');
  const [jogDistance, setJogDistance] = useState('');
  const [jogError, setJogError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const hasOffPoint = offPoint !== null;
  const showCorrection = correction !== null;
  const koreksiTidakDidukung = koreksiDidukung !== true;
  const correctionEnabled =
    showCorrection &&
    !koreksiTidakDidukung &&
    !correction.pending &&
    correction.clicksLeft !== null &&
    correction.clicksLeft > 0;

  useEffect(() => {
    if (isOpen) {
      setInput('');
      setError('');
      // Permintaan operator: arah & jarak geser mulai KOSONG setiap popup
      // dibuka, supaya tidak ada gerakan yang tidak sengaja terpicu oleh nilai
      // sisa titik sebelumnya.
      setJogDirection('');
      setJogDistance('');
      setJogError('');
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen, meter, direction]);

  if (!isOpen) return null;

  const handleConfirm = () => {
    const value = Number(input);
    if (input.trim() === '' || !Number.isFinite(value)) {
      setError('Nilai harus berupa angka.');
      if (inputRef.current) inputRef.current.focus();
      return;
    }
    if (discrimMode && onSaveOnly) {
      onSaveOnly(value);
      setInput('');
      setError('');
      if (inputRef.current) inputRef.current.focus();
      return;
    }
    onConfirm(value);
  };

  // ATG-6.1 (revisi uji lapangan): operator memilih arah lewat dropdown dan
  // mengetik sendiri jaraknya. Satu perintah mewakili seluruh jarak — bukan
  // klik 1 mm berulang. Enter di kolom jarak = tombol Geser.
  const jogDistanceNumber = Number(jogDistance);
  const jogDistanceValid =
    jogDistance.trim() !== '' &&
    Number.isInteger(jogDistanceNumber) &&
    jogDistanceNumber > 0 &&
    jogDistanceNumber <= GESER_MAX_MM;
  const canGeser =
    discrimMode &&
    !!onJogDiscrim &&
    koreksiDidukung === true &&
    !discrimBusy &&
    jogDirection !== '' &&
    jogDistanceValid;

  const handleGeser = () => {
    if (!discrimMode || !onJogDiscrim) return;
    if (discrimBusy) return;
    if (koreksiDidukung !== true) {
      setJogError(
        'Firmware belum melaporkan dukungan geser motor. Pastikan board memakai firmware ATG-6.1 dan tunggu balasan ping.'
      );
      return;
    }
    if (jogDirection === '') {
      setJogError('Pilih arah geser dulu (Maju atau Mundur).');
      return;
    }
    if (jogDistance.trim() === '') {
      setJogError('Isi jarak geser dalam mm.');
      return;
    }
    if (!Number.isFinite(jogDistanceNumber) || !Number.isInteger(jogDistanceNumber)) {
      setJogError('Jarak harus berupa bilangan bulat (mm).');
      return;
    }
    if (jogDistanceNumber <= 0) {
      setJogError('Jarak geser harus lebih besar dari 0 mm.');
      return;
    }
    if (jogDistanceNumber > GESER_MAX_MM) {
      setJogError(`Jarak geser maksimal ${GESER_MAX_MM} mm (panjang rel).`);
      return;
    }
    setJogError('');
    onJogDiscrim(jogDirection, jogDistanceNumber);
  };

  const handleSkip = () => {
    if (!onSkip) return;
    setError('');
    onSkip();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleConfirm();
    } else if (e.key === 'Escape') {
      setError('');
      if (hasOffPoint && onSkip) handleSkip();
      else onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          setError('');
          onClose();
        }
      }}
    >
      <div
        id="modal-measurement"
        className="bg-[#151822] border border-blue-700/60 rounded-xl w-full max-w-md text-zinc-200 shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="bg-[#12141c] border-b border-zinc-800 px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-blue-600/20 text-blue-400 border border-blue-500/30">
              <MoveHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                {discrimMode
                  ? (modeLabel ?? 'UJI DISKRIMINASI')
                  : hasOffPoint
                  ? 'KOREKSI POSISI TITIK UJI'
                  : 'INPUT HASIL PENGUJIAN'}
              </h2>
              <p className="text-xs text-zinc-400">
                Titik {meter} m — Uji {direction === 'UP' ? 'Naik' : 'Turun'}
                {isCalibration ? ' (nilai standar kalibrasi)' : ''}
              </p>
            </div>
          </div>
          <button
            id="btn-measurement-close"
            onClick={() => {
              setError('');
              onClose();
            }}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* ATG-6.1: peringatan motor berhenti di luar titik uji (bukan hasil
              koreksi posisi yang disengaja). Pada mode geser manual (UJI
              DISKRIMINASI / TERA ULANG) operator memang sengaja menggeser motor
              untuk mencari tepi sensor, jadi peringatan ini tidak relevan di
              sana — hanya untuk mode pengujian biasa. */}
          {!discrimMode && hasOffPoint && offPoint && (
            <div
              id="lbl-measurement-offpoint"
              role="alert"
              className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 space-y-1.5"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <p className="text-xs font-bold text-amber-300">
                  MOTOR BERHENTI DI LUAR TITIK UJI
                </p>
              </div>
              <p className="text-[11px] text-amber-200/90 leading-relaxed">
                Posisi pillar meleset{' '}
                <span className="font-mono font-semibold">
                  {formatDeltaCm(offPoint.deltaMm)}
                </span>{' '}
                dari target {offPoint.targetMm} mm ({offPoint.posMm} mm).
                Sensor A0 tidak mengonfirmasi platelet di titik ini, jadi
                NILAI YANG DIISIKAN INI BUKAN PENGUKURAN DI TITIK UJI.
              </p>
              <p className="text-[11px] text-amber-200/80 leading-relaxed">
                Pilih <span className="font-semibold">Isi Nilai &amp; Simpan</span>{' '}
                bila pengukuran ini tetap dipakai, atau{' '}
                <span className="font-semibold">Lewati Titik</span> bila
                diabaikan. Semua pilihan dicatat di log.
              </p>
            </div>
          )}
          {discrimMode && (
            <div
              id="panel-discrim-geser"
              className="rounded-lg border border-blue-500/40 bg-blue-950/20 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs text-blue-200 font-semibold">Geser Motor (di titik ini)</div>
                <div className="text-[10px] text-blue-300/70">Tanpa kuota 10 cm</div>
              </div>

              <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                <label className="block space-y-1">
                  <span className="block text-[10px] font-medium text-blue-200/80">Arah</span>
                  <select
                    id="select-discrim-direction"
                    value={jogDirection}
                    onChange={(e) => {
                      setJogDirection(e.target.value as '' | 'UP' | 'DOWN');
                      setJogError('');
                    }}
                    className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-2 text-zinc-200 text-xs focus:border-blue-500 focus:outline-none"
                  >
                    <option value="" disabled>
                      Pilih arah
                    </option>
                    <option value="UP">Maju</option>
                    <option value="DOWN">Mundur</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="block text-[10px] font-medium text-blue-200/80">Jarak (mm)</span>
                  <input
                    id="input-discrim-distance"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    step="1"
                    value={jogDistance}
                    onChange={(e) => {
                      setJogDistance(e.target.value);
                      setJogError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleGeser();
                      }
                    }}
                    placeholder="0"
                    className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-2 text-zinc-200 font-mono text-xs focus:border-blue-500 focus:outline-none"
                  />
                </label>

                <button
                  id="btn-discrim-geser"
                  type="button"
                  onClick={handleGeser}
                  disabled={!canGeser}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-blue-600"
                >
                  {discrimBusy ? 'Menggeser…' : 'Geser'}
                </button>
              </div>

              {koreksiDidukung !== true && (
                <p id="lbl-discrim-tidak-didukung" className="text-[10px] text-rose-300/90 leading-relaxed">
                  Firmware di board ini belum melaporkan dukungan geser motor. Pastikan board memakai firmware
                  ATG-6.1, lalu sambungkan ulang agar aplikasi menerima info kemampuannya.
                </p>
              )}
              {discrimTimeout && (
                <p id="lbl-discrim-timeout" className="text-[10px] text-amber-300/90 leading-relaxed">
                  Tidak ada balasan dari board. Tombol diaktifkan kembali — periksa Log UDP, dan jangan menggeser
                  lagi sebelum yakin board benar-benar berhenti.
                </p>
              )}
              {discrimNotice && (
                <p id="lbl-discrim-notice" className="text-[10px] text-amber-300/90 leading-relaxed">
                  {discrimNotice}
                </p>
              )}
              {jogError && (
                <p id="lbl-discrim-error" className="text-[10px] text-rose-300/90 leading-relaxed">
                  {jogError}
                </p>
              )}

              <p className="text-[10px] text-zinc-400">
                Pilih arah, ketik jarak, lalu klik Geser (atau tekan Enter di kolom jarak). Geser lagi bila perlu,
                lalu isi nilai laser dan klik Simpan. Klik Lanjut ke titik berikutnya jika sudah fix.
              </p>
            </div>
          )}

          {!discrimMode && showCorrection && correction && (
            <div
              id="panel-koreksi"
              className="rounded-lg border border-sky-700/60 bg-sky-950/40 p-3 space-y-2"
            >
              <div className="flex items-start gap-2">
                <MoveHorizontal className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                <p className="text-xs font-bold text-sky-200">KOREKSI JARAK</p>
              </div>
              <p className="text-[11px] text-sky-100/80 leading-relaxed">
                Geser pillar dengan tombol di bawah. Maksimal total{' '}
                <span className="font-mono font-semibold">{KOREKSI_MAX_MM} mm</span>{' '}
                dari posisi motor berhenti.
              </p>
              {/* Timeout: tombol dihidupkan kembali karena balasan tidak pernah
                  datang. Ditampilkan terpisah dari `notice` supaya operator
                  tahu INI bukan penolakan firmware, melainkan jaring pengaman
                  yang ikut bekerja. */}
              {timeout && (
                <p id="lbl-koreksi-timeout" className="text-[11px] text-amber-300/90 leading-relaxed">
                  Tidak ada balasan dari board. Tombol diaktifkan kembali — periksa Log UDP, dan jangan
                  mengoreksi lagi sebelum yakin board benar-benar bergerak.
                </p>
              )}

              {/* Firmware lama / belum ada jabat tangan. Tombol tetap tampil
                  (operator harus tahu fiturnya ada) tapi mati, dan alasannya
                  disebut eksplisit — bukan membiarkan operator mengejar
                  tombol mati tanpa penjelasan. */}
              {koreksiTidakDidukung && (
                <p
                  id="lbl-koreksi-tidak-didukung"
                  className="text-[11px] text-rose-300/90 leading-relaxed"
                >
                  Firmware di board ini <strong>tidak mendukung</strong> koreksi manual. Upload firmware ATG-6.1
                  ke board, lalu sambungkan ulang. Perintah koreksi sengaja tidak dikirim ke firmware yang
                  tidak memahaminya — kalau terkirim, motor akan melaju ke ujung rel.
                </p>
              )}

              <div className="flex items-stretch gap-2">
                <button
                  id="btn-koreksi-maju"
                  onClick={() => onJog?.('UP')}
                  disabled={!correctionEnabled}
                  className="flex items-center justify-center gap-1.5 flex-1 px-3 py-2 rounded-lg border border-sky-700/70 bg-sky-600/15 hover:bg-sky-600/30 text-sky-100 text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-sky-600/15"
                >
                  <ArrowUp className="w-4 h-4" />
                  <span>Maju {KOREKSI_STEP_MM} mm</span>
                </button>
                <button
                  id="btn-koreksi-mundur"
                  onClick={() => onJog?.('DOWN')}
                  disabled={!correctionEnabled}
                  className="flex items-center justify-center gap-1.5 flex-1 px-3 py-2 rounded-lg border border-sky-700/70 bg-sky-600/15 hover:bg-sky-600/30 text-sky-100 text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-sky-600/15"
                >
                  <ArrowDown className="w-4 h-4" />
                  <span>Mundur {KOREKSI_STEP_MM} mm</span>
                </button>
              </div>
              {/* Alasan penolakan (kalau ada). Ditampilkan DI ATAS sisa
                  jatah, bukan menggantikannya: operator tetap harus tahu
                  berapa sisa jatahnya, dan pada penolakan BUSY misalnya
                  informasi itu sama pentingnya dengan alasannya. */}
              {correction.notice && (
                <p
                  id="lbl-koreksi-notice"
                  className="text-[11px] text-amber-300/90 leading-relaxed"
                >
                  {correction.notice}
                </p>
              )}
              <p id="lbl-koreksi-sisa" className="text-[11px] text-sky-200/80 leading-relaxed">
                {correction.pending ? (
                  'Menggeser pillar…'
                ) : correction.clicksLeft === null ? (
                  <>Jatah <span className="font-mono font-semibold">{KOREKSI_MAX_MM} mm</span> sudah habis — motor tidak digerakkan lagi.</>
                ) : (
                  <>
                    Sisa <span className="font-mono font-semibold">{correction.leftMm} mm</span>{' '}
                    ({correction.clicksLeft} klik lagi)
                    {correction.inTolerance ? ' — sudah di dalam toleransi, nilai di bawah sudah sah.' : ''}
                  </>
                )}
              </p>
            </div>
          )}

          <label className="block text-zinc-400 text-xs font-medium">
            Nilai Pembacaan ({isCalibration ? 'mm standar' : 'mm'})
          </label>
          <input
            ref={inputRef}
            id="input-measurement-value"
            type="number"
            step="0.001"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setError('');
            }}
            onKeyDown={handleKeyDown}
            className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-200 font-mono focus:border-blue-500 focus:outline-none"
            placeholder="Contoh: 5000.000"
          />
          {error && (
            <p id="lbl-measurement-error" className="text-rose-400 text-[11px]">
              {error}
            </p>
          )}
          <p className="text-[11px] text-zinc-500">
            {discrimMode
              ? 'Isi nilai, klik Simpan (popup tetap buka). Klik Lanjut ke titik berikutnya jika sudah fix.'
              : hasOffPoint
              ? 'Tekan Enter untuk mengisi nilai & menyimpan, atau Esc untuk melewati titik ini.'
              : 'Tekan Enter untuk menyimpan, atau Esc untuk membatalkan.'}
          </p>
        </div>

        <div className="bg-[#12141c] border-t border-zinc-800 px-5 py-3 flex items-center justify-between gap-2.5">
          <div>
            {!discrimMode && hasOffPoint && onSkip && (
              <button
                id="btn-measurement-skip"
                onClick={handleSkip}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-600/60 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-xs font-semibold transition"
              >
                <SkipForward className="w-4 h-4" />
                <span>Lewati Titik</span>
              </button>
            )}
            {!discrimMode && !(hasOffPoint && onSkip) && (
              <button
                onClick={() => {
                  setError('');
                  onClose();
                }}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold transition"
              >
                Batal
              </button>
            )}
            {discrimMode && (
              <button
                onClick={() => {
                  setError('');
                  onClose();
                }}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold transition"
              >
                Batal
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              id="btn-measurement-save"
              onClick={handleConfirm}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md transition"
            >
              <Save className="w-4 h-4" />
              <span>{discrimMode ? 'Simpan' : hasOffPoint ? 'Isi Nilai & Simpan' : 'Simpan'}</span>
            </button>
            {discrimMode && onNextPoint && (
              <button
                id="btn-measurement-next"
                onClick={onNextPoint}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-md transition"
              >
                <ChevronRight className="w-4 h-4" />
                <span>Lanjut ke titik berikutnya</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
