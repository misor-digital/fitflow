'use client';

interface SizePickerProps {
  sizes: Array<{ id: string; label: string }>;
  sizeUpper: string;
  sizeLower: string;
  onChange: (part: 'upper' | 'lower', size: string) => void;
  /** Text under the heading; default is the "Избери сам" wording */
  description?: string;
}

function SizeRow({
  title,
  sizes,
  value,
  onSelect,
}: {
  title: string;
  sizes: Array<{ id: string; label: string }>;
  value: string;
  onSelect: (size: string) => void;
}) {
  return (
    <div role="group" aria-label={title} className="flex flex-wrap items-center gap-2">
      <span className="w-28 text-sm font-semibold text-[var(--edition-ink)]">{title}</span>
      {sizes.map((size) => (
        <button
          key={size.id}
          type="button"
          aria-pressed={value === size.id}
          onClick={() => onSelect(size.id)}
          className={`min-w-11 rounded-full border-2 px-3 py-1.5 text-sm font-semibold transition-colors ${
            value === size.id
              ? 'border-[var(--edition-accent)] bg-[var(--edition-accent)] text-white'
              : 'border-gray-200 bg-[var(--edition-surface)] text-[var(--edition-ink)] hover:border-[var(--edition-accent)]'
          }`}
        >
          {size.label}
        </button>
      ))}
    </div>
  );
}

export default function SizePicker({
  sizes,
  sizeUpper,
  sizeLower,
  onChange,
  description = 'Ще ти покажем само облекло в твоя размер.',
}: SizePickerProps) {
  return (
    <section aria-labelledby="edition-size-heading" className="mx-auto max-w-2xl rounded-2xl bg-gray-50 p-4 sm:p-6">
      <h2 id="edition-size-heading" className="mb-1 text-xl font-bold text-[var(--edition-ink)] sm:text-2xl">
        Твоят размер
      </h2>
      <p className="mb-4 text-sm text-gray-500">{description}</p>
      <div className="space-y-3">
        <SizeRow title="Горна част" sizes={sizes} value={sizeUpper} onSelect={(size) => onChange('upper', size)} />
        <SizeRow title="Долна част" sizes={sizes} value={sizeLower} onSelect={(size) => onChange('lower', size)} />
      </div>
    </section>
  );
}
