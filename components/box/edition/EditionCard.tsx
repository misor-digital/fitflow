'use client';

import Link from 'next/link';
import type { ActiveEditionCard } from '@/lib/editions/discovery';
import { editionPresetStyle } from '@/lib/editions/presets';
import { trackCTAClick } from '@/lib/analytics';
import { formatWorkingDaysPromise } from '@/lib/utils/working-days';

interface EditionCardProps {
  edition: ActiveEditionCard;
  /** Where the click is reported from, e.g. `homepage-editions` */
  ctaLocation: string;
  /** The card sits under an h1 (list page) or an h2 (homepage section) */
  headingLevel: 'h2' | 'h3';
}

/** One special box on the list page and the homepage: the preset's accent on the border and the button. */
export default function EditionCard({ edition, ctaLocation, headingLevel }: EditionCardProps) {
  const Heading = headingLevel;
  const href = `/box/special/${edition.slug}`;

  return (
    <article
      data-edition-preset={edition.preset}
      style={editionPresetStyle(edition.preset)}
      className="flex flex-col rounded-2xl border-2 border-[var(--edition-accent)] bg-[var(--edition-surface)] p-5 text-left shadow-md sm:p-6"
    >
      <Heading className="mb-2 text-xl font-bold text-[var(--edition-ink)] sm:text-2xl">
        <span aria-hidden="true">{edition.navIcon} </span>
        {edition.name}
      </Heading>
      {edition.intro && <p className="mb-3 text-sm text-gray-600 sm:text-base">{edition.intro}</p>}
      <p className="mb-5 text-sm font-semibold text-[var(--edition-ink)]">
        {formatWorkingDaysPromise(edition.deliveryWorkingDays)}
      </p>
      <Link
        href={href}
        onClick={() => trackCTAClick({ cta_text: 'Разгледай', cta_location: ctaLocation, destination: href })}
        className="mt-auto inline-block self-start rounded-full bg-[var(--edition-accent)] px-7 py-2.5 text-sm font-semibold uppercase tracking-wide text-white shadow-md transition-all hover:-translate-y-0.5 hover:shadow-lg"
      >
        Разгледай
      </Link>
    </article>
  );
}
