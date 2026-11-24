import Link from "next/link";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4">
      <h1 className="text-3xl font-semibold">Авторассылка</h1>
      <Link href="/login" className="underline underline-offset-4">
        Войти
      </Link>
    </main>
  );
}
