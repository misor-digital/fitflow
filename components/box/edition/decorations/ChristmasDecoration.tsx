import Image from 'next/image';

/**
 * Decoration of the "Коледен" preset: pine branches in the two top corners of the
 * edition header (an original SVG of this repo) and a light snowfall made of
 * inline SVG flakes. Purely visual: hidden from assistive technology and never
 * catches clicks. The flakes only move for visitors who have not asked for
 * reduced motion (see `.edition-snowflake` in globals.css); otherwise they stay still.
 * Place it inside a `relative overflow-hidden` container.
 */

const HEADER_IMAGE = '/editions/christmas/header.svg';

/** Fixed values (no randomness): the server and the browser render the same flakes. */
const FLAKES = [
  { left: 4, top: 12, size: 10, duration: 9, delay: -2 },
  { left: 11, top: 70, size: 7, duration: 12, delay: -7 },
  { left: 19, top: 30, size: 12, duration: 10, delay: -5 },
  { left: 27, top: 90, size: 8, duration: 13, delay: -1 },
  { left: 35, top: 8, size: 6, duration: 11, delay: -9 },
  { left: 43, top: 55, size: 10, duration: 9, delay: -4 },
  { left: 51, top: 25, size: 8, duration: 14, delay: -11 },
  { left: 58, top: 80, size: 12, duration: 10, delay: -6 },
  { left: 66, top: 40, size: 7, duration: 12, delay: -3 },
  { left: 73, top: 5, size: 10, duration: 9, delay: -8 },
  { left: 80, top: 62, size: 6, duration: 13, delay: -10 },
  { left: 87, top: 20, size: 11, duration: 11, delay: -2 },
  { left: 93, top: 85, size: 8, duration: 10, delay: -5 },
  { left: 97, top: 45, size: 7, duration: 12, delay: -7 },
] as const;

export default function ChristmasDecoration() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <Image
        src={HEADER_IMAGE}
        alt=""
        width={360}
        height={240}
        unoptimized
        priority
        className="absolute left-0 top-0 h-auto w-[36%] max-w-[340px] select-none opacity-90"
      />
      <Image
        src={HEADER_IMAGE}
        alt=""
        width={360}
        height={240}
        unoptimized
        priority
        className="absolute right-0 top-0 h-auto w-[36%] max-w-[340px] -scale-x-100 select-none opacity-90"
      />

      {FLAKES.map((flake, index) => (
        <svg
          key={index}
          viewBox="0 0 10 10"
          width={flake.size}
          height={flake.size}
          className="edition-snowflake absolute"
          style={{
            left: `${flake.left}%`,
            top: `${flake.top}px`,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
          }}
        >
          <path
            d="M5 0V10M0.7 2.5L9.3 7.5M0.7 7.5L9.3 2.5"
            stroke="#ffffff"
            strokeOpacity="0.85"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
        </svg>
      ))}
    </div>
  );
}
