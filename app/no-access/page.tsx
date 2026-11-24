import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { logout } from "@/app/login/actions";

export default function NoAccessPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm text-center">
        <CardHeader>
          <CardTitle className="text-xl">Нет доступа</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Доступ закончился или приостановлен. Напишите администратору.
          </p>
          <form action={logout}>
            <Button type="submit" variant="outline" className="w-full">
              Выйти
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
