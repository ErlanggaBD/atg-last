import React from 'react';
import { CheckCircle2, X } from 'lucide-react';

interface SequenceCompleteModalProps {
  isOpen: boolean;
  direction: 'UP' | 'DOWN';
  /** Jumlah titik uji yang dicentang pada sekuens yang baru selesai. */
  totalPoints: number;
  onClose: () => void;
}

export const SequenceCompleteModal: React.FC<SequenceCompleteModalProps> = ({
  isOpen,
  direction,
  totalPoints,
  onClose
}) => {
  if (!isOpen) return null;

  const isUp = direction === 'UP';
  const title = isUp ? 'PENGUJIAN NAIK SELESAI' : 'PENGUJIAN TURUN SELESAI';
  const arahLabel = isUp ? 'naik' : 'turun';

  return (
    <div
      id="modal-sequence-complete"
      className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#151822] border border-emerald-700/60 rounded-xl w-full max-w-md text-zinc-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="bg-[#12141c] border-b border-zinc-800 px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-emerald-600/20 text-emerald-400 border border-emerald-500/30">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">{title}</h2>
              <p className="text-xs text-zinc-400">Sekuens pengujian {arahLabel} telah berakhir</p>
            </div>
          </div>
          <button
            id="btn-sequence-complete-x"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3 text-xs">
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-emerald-950/30 border border-emerald-900/40">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            <p className="text-zinc-300 leading-relaxed">
              Pengujian {arahLabel} selesai.{' '}
              <strong className="text-white">{totalPoints} titik uji</strong> yang dicentang telah
              selesai diisi. Motor tidak bergerak lagi — silakan lanjutkan ke pengujian berikutnya
              atau ekspor hasil.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="bg-[#12141c] border-t border-zinc-800 px-5 py-3 flex items-center justify-end gap-2.5">
          <button
            id="btn-sequence-complete-close"
            onClick={onClose}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md transition"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Mengerti</span>
          </button>
        </div>
      </div>
    </div>
  );
};
