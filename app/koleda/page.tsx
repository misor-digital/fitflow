import type { Metadata } from 'next';
import Link from 'next/link';
import { getAllBoxPricesMap } from '@/lib/data';
import { formatPriceEur } from '@/lib/catalog/format';

const EDITION_URL = '/box/special/koleda';

const contents = [
  {
    icon: '✦',
    title: 'Спортно облекло',
    description: 'Изненада за тренировките и активните дни.',
  },
  {
    icon: '↗',
    title: 'Фитнес аксесоари',
    description: 'Практични допълнения към любимото движение.',
  },
  {
    icon: '♡',
    title: 'Полезни вкусотии',
    description: 'Протеинови и здравословни изкушения.',
  },
  {
    icon: '🎁',
    title: 'Празнична опаковка',
    description: 'Поднесена с внимание и поздравителна картичка.',
  },
] as const;

const giftReasons = [
  {
    title: 'Подарък, който вдъхновява',
    description: 'Малък празничен повод да отдели време за себе си и движението.',
  },
  {
    title: 'Всяка кутия крие изненада',
    description: 'Подбрани категории, без да разкриваме точните продукти предварително.',
  },
  {
    title: 'Еднократен подарък',
    description: 'Поръчваш само тази кутия - няма автоматично подновяване или абонамент.',
  },
] as const;

const faqs = [
  {
    question: 'Това абонамент ли е?',
    answer:
      'Не. Коледната кутия е еднократна поръчка. Няма месечни такси и абонаментът не се подновява.',
  },
  {
    question: 'Кога ще пристигне?',
    answer:
      'Коледните поръчки са с гарантирана доставка преди 22 декември. Ще получиш информация за доставката след поръчката.',
  },
  {
    question: 'Как да избера размер, ако кутията е подарък?',
    answer:
      'При поръчката можеш да посочиш размер за спортното облекло. Ако не си сигурен, провери предпочитания размер на получателката или ни пиши преди поръчка.',
  },
  {
    question: 'Мога ли да върна кутията или да сменя размера?',
    answer:
      'Възможностите зависят от продукта и приложимите условия за връщане. Свържи се с нас преди поръчка или веднага след получаването, за да уточним конкретния случай.',
  },
] as const;

export const metadata: Metadata = {
  title: 'Коледна кутия FitFlow - подарък за активни дами',
  description:
    'Подари празнична FitFlow кутия с изненади за активни жени. Еднократна поръчка, без абонамент, с гарантирана доставка преди 22 декември.',
  alternates: {
    canonical: 'https://fitflow.bg/koleda',
  },
  openGraph: {
    title: 'Коледна кутия FitFlow - подарък за активни дами',
    description:
      'Празнична изненада за активните жени в живота ти. Еднократна кутия, без абонамент.',
    type: 'website',
    locale: 'bg_BG',
    url: 'https://fitflow.bg/koleda',
  },
  twitter: {
    card: 'summary',
    title: 'Коледна кутия FitFlow',
    description: 'Еднократен празничен подарък за активни дами - без абонамент.',
  },
};

function GiftBoxIllustration() {
  return (
    <div
      role="img"
      aria-label="Илюстрация на празнично опакована подаръчна кутия"
      className="relative mx-auto flex aspect-square w-full max-w-[25rem] items-center justify-center overflow-hidden rounded-[2rem] bg-gradient-to-br from-rose-50 via-orange-50 to-amber-100"
    >
      <span className="absolute left-8 top-10 text-3xl text-rose-300" aria-hidden="true">✦</span>
      <span className="absolute right-10 top-16 text-2xl text-amber-500" aria-hidden="true">✧</span>
      <span className="absolute bottom-12 left-12 text-2xl text-rose-300" aria-hidden="true">✧</span>
      <div className="relative mt-8 h-44 w-52 sm:h-52 sm:w-60">
        <div className="absolute -top-5 left-[-0.5rem] right-[-0.5rem] z-10 h-12 rounded-xl bg-[#9f2034] shadow-md" />
        <div className="absolute inset-x-0 bottom-0 top-5 rounded-b-2xl bg-gradient-to-br from-[#c83b4b] to-[#8f192d] shadow-xl" />
        <div className="absolute bottom-0 left-1/2 top-[-1.2rem] z-20 w-8 -translate-x-1/2 bg-[#e6b957]" />
        <div className="absolute -top-10 left-1/2 z-20 flex -translate-x-1/2 items-end">
          <span className="mr-[-0.2rem] h-10 w-12 -rotate-12 rounded-[50%_50%_0_50%] border-[0.7rem] border-[#e6b957]" />
          <span className="ml-[-0.2rem] h-10 w-12 rotate-12 rounded-[50%_50%_50%_0] border-[0.7rem] border-[#e6b957]" />
        </div>
        <div className="absolute inset-x-5 bottom-7 z-30 rounded-lg border border-white/40 bg-white/95 px-3 py-2 text-center shadow">
          <span className="block text-[0.65rem] font-bold uppercase tracking-[0.28em] text-[#9f2034]">FITFLOW</span>
          <span className="block text-sm font-semibold text-slate-700">подарък за нея</span>
        </div>
      </div>
      <span className="absolute bottom-6 right-7 rounded-full bg-white/80 px-3 py-1 text-xs font-semibold tracking-wide text-[#9f2034]">
        КОЛЕДНА СЕРИЯ
      </span>
    </div>
  );
}

export default async function ChristmasLandingPage() {
  const prices = await getAllBoxPricesMap(null);
  const standardPrice = prices['onetime-standard']?.finalPriceEur;
  const premiumPrice = prices['onetime-premium']?.finalPriceEur;

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <div className="bg-[#8f192d] px-4 py-2.5 text-center text-sm font-semibold text-white sm:text-base">
        <span aria-hidden="true">🎄 </span>
        Лимитирана коледна серия
        <span className="mx-2 hidden text-amber-200 sm:inline" aria-hidden="true">•</span>
        <span className="block text-amber-100 sm:inline">Гарантирана доставка преди 22 декември</span>
      </div>

      <header className="border-b border-slate-100 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center px-5">
          <Link href="/" aria-label="FitFlow - начало" className="text-2xl font-black tracking-tight text-[#023047]">
            Fit<span className="text-[#fb7d00]">Flow</span>
          </Link>
        </div>
      </header>

      <main>
        <section className="overflow-hidden bg-gradient-to-b from-rose-50/70 via-white to-white px-5 py-12 sm:py-16 lg:py-20">
          <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
            <div className="order-2 text-center lg:order-1 lg:text-left">
              <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-rose-100 px-4 py-2 text-xs font-bold uppercase tracking-[0.14em] text-[#8f192d]">
                ✨ Празнична изненада за активни дами
              </p>
              <h1 className="mx-auto max-w-2xl text-4xl font-black leading-[1.08] tracking-tight text-[#023047] sm:text-5xl lg:mx-0 lg:text-6xl">
                Подари ѝ коледна кутия, пълна с движение и изненади
              </h1>
              <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-slate-600 sm:text-xl lg:mx-0">
                За жената, която обича да е активна - или за теб самата. Еднократен подарък от FitFlow, без абонамент и без автоматични такси.
              </p>
              <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center lg:justify-start">
                <Link
                  href={EDITION_URL}
                  className="inline-flex min-h-14 w-full items-center justify-center rounded-full bg-[#fb7d00] px-7 py-3.5 text-base font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-[#e67100] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#023047] sm:w-auto"
                >
                  Поръчай коледна кутия
                  <span className="ml-2" aria-hidden="true">→</span>
                </Link>
                <a href="#inside" className="rounded-full px-5 py-3 text-sm font-semibold text-[#023047] underline decoration-amber-400 decoration-2 underline-offset-4">
                  Виж какво може да открие
                </a>
              </div>
              <p className="mt-5 text-sm font-medium text-slate-500">
                Еднократна поръчка · Доставка преди 22 декември
              </p>
            </div>
            <div className="order-1 lg:order-2">
              <GiftBoxIllustration />
            </div>
          </div>
        </section>

        <section id="inside" className="scroll-mt-6 px-5 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl">
            <div className="mx-auto mb-10 max-w-2xl text-center">
              <p className="mb-3 text-sm font-bold uppercase tracking-[0.16em] text-[#b42338]">Малко загатване</p>
              <h2 className="text-3xl font-black tracking-tight text-[#023047] sm:text-4xl">Четири повода за усмивка</h2>
              <p className="mt-3 text-slate-600">Запазваме точните продукти в тайна - отварянето е част от подаръка.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {contents.map((item) => (
                <article key={item.title} className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
                  <span className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-rose-50 text-2xl font-bold text-[#a51f35]" aria-hidden="true">
                    {item.icon}
                  </span>
                  <h3 className="text-lg font-bold text-[#023047]">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-[#f8fafc] px-5 py-16 sm:py-20">
          <div className="mx-auto max-w-5xl">
            <div className="mx-auto mb-10 max-w-2xl text-center">
              <p className="mb-3 text-sm font-bold uppercase tracking-[0.16em] text-[#b42338]">Избери своята изненада</p>
              <h2 className="text-3xl font-black tracking-tight text-[#023047] sm:text-4xl">Два размера коледно настроение</h2>
              <p className="mt-3 text-slate-600">И двете кутии са еднократна поръчка. Без абонамент.</p>
            </div>
            <div className="grid items-stretch gap-5 md:grid-cols-2">
              <article id="standard" className="flex flex-col rounded-3xl border border-slate-200 bg-white p-7 shadow-sm sm:p-8">
                <p className="text-sm font-bold uppercase tracking-[0.12em] text-slate-500">Коледна кутия</p>
                <h3 className="mt-1 text-2xl font-black text-[#023047]">Standard</h3>
                <p className="mt-3 min-h-12 leading-relaxed text-slate-600">Празнична селекция с аксесоари и вкусни изненади за активните дни.</p>
                <p className="mt-6 text-3xl font-black text-[#023047]">
                  {typeof standardPrice === 'number' ? formatPriceEur(standardPrice) : 'Цена при поръчка'}
                </p>
                <p className="mt-1 text-xs text-slate-500">Еднократно плащане</p>
                <Link href={EDITION_URL} className="mt-7 inline-flex min-h-12 items-center justify-center rounded-full border-2 border-[#fb7d00] px-5 py-3 text-center font-bold text-[#a64f00] transition hover:bg-orange-50">
                  Избери Standard
                </Link>
              </article>

              <article id="premium" className="relative flex flex-col rounded-3xl border-2 border-[#b42338] bg-white p-7 shadow-xl shadow-rose-100 sm:p-8">
                <span className="absolute right-5 top-5 rounded-full bg-[#b42338] px-3 py-1 text-xs font-bold uppercase tracking-wide text-white">Най-добра стойност</span>
                <p className="mt-7 text-sm font-bold uppercase tracking-[0.12em] text-[#a51f35]">Коледна кутия</p>
                <h3 className="mt-1 text-2xl font-black text-[#023047]">Premium</h3>
                <p className="mt-3 min-h-12 leading-relaxed text-slate-600">Всичко от Standard плюс спортно облекло - с размер по избор.</p>
                <p className="mt-6 text-3xl font-black text-[#023047]">
                  {typeof premiumPrice === 'number' ? formatPriceEur(premiumPrice) : 'Цена при поръчка'}
                </p>
                <p className="mt-1 text-xs text-slate-500">Еднократно плащане</p>
                <Link href={EDITION_URL} className="mt-7 inline-flex min-h-12 items-center justify-center rounded-full bg-[#b42338] px-5 py-3 text-center font-bold text-white transition hover:bg-[#8f192d]">
                  Избери Premium
                </Link>
              </article>
            </div>
            <p className="mt-5 text-center text-xs text-slate-500">Цените са актуални според FitFlow каталога. Избери вида кутия и размера на страницата за поръчка.</p>
          </div>
        </section>

        <section className="px-5 py-16 sm:py-20">
          <div className="mx-auto max-w-5xl">
            <div className="mb-10 text-center">
              <p className="mb-3 text-sm font-bold uppercase tracking-[0.16em] text-[#b42338]">Лесно като подарък</p>
              <h2 className="text-3xl font-black tracking-tight text-[#023047] sm:text-4xl">От избора до изненадата</h2>
            </div>
            <ol className="grid gap-4 md:grid-cols-3">
              {[
                ['01', 'Избери кутия и размер', 'Посочи Standard или Premium и подходящия размер.'],
                ['02', 'Ние я опаковаме и изпращаме', 'Подготвяме подаръка и го изпращаме навреме за празниците.'],
                ['03', 'Разопаковайте изненадата', 'Празничната кутия пристига готова за подаряване.'],
              ].map(([number, title, description]) => (
                <li key={number} className="rounded-2xl bg-orange-50/70 p-6">
                  <span className="text-sm font-black tracking-widest text-[#b42338]">{number}</span>
                  <h3 className="mt-3 text-lg font-bold text-[#023047]">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="bg-[#023047] px-5 py-16 text-white sm:py-20">
          <div className="mx-auto max-w-6xl">
            <div className="mx-auto mb-10 max-w-2xl text-center">
              <p className="mb-3 text-sm font-bold uppercase tracking-[0.16em] text-amber-300">Подарък с мисъл</p>
              <h2 className="text-3xl font-black tracking-tight sm:text-4xl">Повече от красива опаковка</h2>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {giftReasons.map((reason) => (
                <article key={reason.title} className="rounded-2xl border border-white/15 bg-white/5 p-6">
                  <span className="mb-4 block text-2xl text-amber-300" aria-hidden="true">✦</span>
                  <h3 className="text-lg font-bold">{reason.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-200">{reason.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 py-16 sm:py-20">
          <div className="mx-auto max-w-3xl">
            <div className="mb-8 text-center">
              <p className="mb-3 text-sm font-bold uppercase tracking-[0.16em] text-[#b42338]">Полезно да знаеш</p>
              <h2 className="text-3xl font-black tracking-tight text-[#023047] sm:text-4xl">Често задавани въпроси</h2>
            </div>
            <div className="divide-y divide-slate-200 border-y border-slate-200">
              {faqs.map((faq) => (
                <details key={faq.question} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-5 text-left font-bold text-[#023047] marker:content-none">
                    {faq.question}
                    <span className="shrink-0 text-xl text-[#b42338] transition group-open:rotate-45" aria-hidden="true">+</span>
                  </summary>
                  <p className="max-w-2xl pr-8 pt-3 leading-relaxed text-slate-600">{faq.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-gradient-to-r from-rose-50 to-orange-50 px-5 py-14 sm:py-16">
          <div className="mx-auto max-w-3xl text-center">
            <p className="mb-3 text-sm font-bold uppercase tracking-[0.16em] text-[#b42338]">Ограничена коледна серия</p>
            <h2 className="text-3xl font-black tracking-tight text-[#023047] sm:text-4xl">Подари ѝ нещо, което ще помни</h2>
            <p className="mx-auto mt-4 max-w-xl text-slate-600">Избери еднократна FitFlow кутия и поръчай навреме за доставка преди 22 декември.</p>
            <Link href={EDITION_URL} className="mt-7 inline-flex min-h-14 w-full items-center justify-center rounded-full bg-[#fb7d00] px-7 py-3.5 font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-[#e67100] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#023047] sm:w-auto">
              Поръчай коледна кутия
              <span className="ml-2" aria-hidden="true">→</span>
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-100 px-5 py-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 text-sm text-slate-500 sm:flex-row">
          <Link href="/" className="font-black tracking-tight text-[#023047]">Fit<span className="text-[#fb7d00]">Flow</span></Link>
          <span>© {new Date().getFullYear()} FitFlow. Всички права запазени.</span>
          <Link href="/terms" className="underline underline-offset-4 hover:text-[#023047]">Общи условия</Link>
        </div>
      </footer>
    </div>
  );
}
