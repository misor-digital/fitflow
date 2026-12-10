'use client';

import { useRef } from 'react';

interface OtpCodeInputProps {
  digits: string[];
  onChange: (digits: string[]) => void;
  /** Called once all six digits are filled (typed or pasted). */
  onComplete: (code: string) => void;
  /** Greys the boxes out (e.g. expired code). */
  expired?: boolean;
  busy?: boolean;
}

export const EMPTY_OTP_DIGITS = ['', '', '', '', '', ''];

/** Six single-digit boxes for a one-time code, with paste and backspace support. */
export default function OtpCodeInput({ digits, onChange, onComplete, expired = false, busy = false }: OtpCodeInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  function handleChange(index: number, value: string) {
    const digit = value.replace(/\D/g, '').slice(-1);
    const next = [...digits];
    next[index] = digit;
    onChange(next);

    if (digit && index < 5) {
      refs.current[index + 1]?.focus();
    }

    if (digit && index === 5) {
      const code = next.join('');
      if (/^\d{6}$/.test(code)) onComplete(code);
    }
  }

  function handleKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      refs.current[index - 1]?.focus();
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;

    const next = [...digits];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    onChange(next);
    refs.current[Math.min(pasted.length, 5)]?.focus();

    if (pasted.length === 6) onComplete(pasted);
  }

  return (
    <div role="group" aria-label="Код за потвърждение" className="flex justify-center gap-2 sm:gap-3">
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          type="text"
          inputMode="numeric"
          maxLength={1}
          value={digit}
          onChange={(e) => handleChange(i, e.target.value)}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onPaste={i === 0 ? handlePaste : undefined}
          disabled={expired || busy}
          aria-label={`Цифра ${i + 1} от 6`}
          className={`w-11 h-13 sm:w-12 sm:h-14 text-center text-xl sm:text-2xl font-bold border-2 rounded-xl
            focus:outline-none transition-colors
            ${expired
              ? 'border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed'
              : 'border-gray-300 focus:border-[var(--color-brand-orange)] text-[var(--color-brand-navy)]'
            }
            ${busy ? 'opacity-50 cursor-not-allowed' : ''}
          `}
        />
      ))}
    </div>
  );
}
