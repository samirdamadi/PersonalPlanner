import React, { useEffect, useRef, useState } from 'react';
import { X, Zap, Flame, Feather } from 'lucide-react';
import type { EnergyLevel } from '../types/domain';
import {
  ENERGY_LABELS_FA,
  minuteToTimeInput,
  normalizeDigits,
  resolveTimeWindowMinutes,
  timeInputToMinute
} from '../utils/date';

export {
  minuteToTimeInput,
  normalizeDigits,
  resolveTimeWindowMinutes,
  timeInputToMinute
};

export const EnergyBadge: React.FC<{ energy: EnergyLevel; compact?: boolean }> = ({
  energy,
  compact = false
}) => {
  const styles: Record<EnergyLevel, string> = {
    light:
      'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/25',
    medium:
      'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
    deep:
      'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25'
  };

  const Icon = energy === 'deep' ? Flame : energy === 'medium' ? Zap : Feather;
  const label = compact
    ? energy === 'deep'
      ? 'عمیق'
      : energy === 'medium'
        ? 'متوسط'
        : 'سبک'
    : ENERGY_LABELS_FA[energy];

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${styles[energy]}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </span>
  );
};

export const BottomSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, children }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 backdrop-blur-xs sm:items-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 pb-8 space-y-4">{children}</div>
      </div>
    </div>
  );
};

/**
 * Mobile-friendly controlled numeric input that never snaps back to a fallback value
 * while the user clears or edits digits. Commits fallback/clamp only on blur.
 */
export interface NumberInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  fallback?: number;
}

export const NumberInput: React.FC<NumberInputProps> = ({
  value,
  onValueChange,
  min,
  max,
  fallback,
  onFocus,
  onBlur,
  ...rest
}) => {
  const [text, setText] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);
  const lastEmittedRef = useRef<number>(value);

  useEffect(() => {
    if (!focused || value !== lastEmittedRef.current) {
      setText(String(value));
      lastEmittedRef.current = value;
    }
  }, [value, focused]);

  const clamp = (n: number): number => {
    let next = Math.round(n);
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    return next;
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      pattern="[0-9۰-۹]*"
      dir="ltr"
      value={text}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onChange={(e) => {
        const cleaned = normalizeDigits(e.target.value).replace(/[^\d]/g, '');
        setText(cleaned);
        if (cleaned !== '') {
          const parsed = Number(cleaned);
          if (!Number.isNaN(parsed)) {
            lastEmittedRef.current = parsed;
            onValueChange(parsed);
          }
        }
      }}
      onBlur={(e) => {
        setFocused(false);
        const cleaned = normalizeDigits(text).replace(/[^\d]/g, '');
        const raw = cleaned === '' ? (fallback ?? min ?? 0) : Number(cleaned);
        const finalVal = clamp(Number.isNaN(raw) ? (fallback ?? min ?? 0) : raw);
        setText(String(finalVal));
        lastEmittedRef.current = finalVal;
        if (finalVal !== value) {
          onValueChange(finalVal);
        }
        onBlur?.(e);
      }}
    />
  );
};
