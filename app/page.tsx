import Link from "next/link";
import { Send, Sparkles, MessageCircle, ShieldCheck, Search } from "lucide-react";

const FEATURES = [
  { icon: Search, title: "База компаний за минуты", text: "Собираем компании с 2ГИС и Google Карт: телефоны, сайты, Instagram, отзывы." },
  { icon: Sparkles, title: "ИИ-разбор каждой компании", text: "ИИ читает карточки и сайты, ставит оценку от 0 до 10 и объясняет, кому писать в первую очередь." },
  { icon: MessageCircle, title: "Рассылка в WhatsApp", text: "Ваш номер, ваш текст. Живые паузы, прогрев номера и защита от блокировок." },
  { icon: ShieldCheck, title: "Без спама и дублей", text: "Тем, кому уже писали, повторно не уходит. «Стоп» в ответ — и компания в стоп-листе." },
];

export default function Home() {
  return (
    <main className="flex-1 bg-[radial-gradient(70%_45%_at_50%_0%,oklch(0.95_0.045_275),transparent)]">
      <div className="mx-auto flex max-w-5xl flex-col items-center px-5 pb-20 pt-16 text-center sm:pt-24">
        <span className="mb-6 flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-sm">
            <Send className="size-5" aria-hidden="true" />
          </span>
          <span className="text-xl font-semibold tracking-tight">Авторассылка</span>
        </span>
        <h1 className="max-w-3xl text-4xl font-semibold leading-tight sm:text-6xl">
          Найдите подходящие компании и напишите им в WhatsApp
        </h1>
        <p className="mt-5 max-w-2xl text-base text-muted-foreground sm:text-lg">
          Сервис сам собирает компании, ИИ оценивает, кому ваше предложение нужнее всего, а рассылка уходит с вашего номера без лишних действий.
        </p>
        <Link
          href="/login"
          className="mt-8 inline-flex h-12 items-center rounded-full bg-primary px-8 text-sm font-medium text-primary-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md"
        >
          Войти в кабинет
        </Link>
        <ul className="mt-16 grid w-full gap-4 text-left sm:grid-cols-2">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="card-soft p-5">
              <span className="mb-3 flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <h2 className="text-base font-semibold">{title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
