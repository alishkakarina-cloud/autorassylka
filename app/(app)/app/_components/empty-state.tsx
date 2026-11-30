import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Пустой список: что это, и одна большая кнопка «что делать дальше». */
export function EmptyState({
  title,
  text,
  href,
  action,
}: {
  title: string;
  text: string;
  href?: string;
  action?: string;
}) {
  return (
    <div className="rounded-xl border border-dashed bg-card p-4 text-center sm:p-10">
      <p className="text-lg font-semibold">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{text}</p>
      {href && action && (
        <Button asChild size="lg" className="mt-5 min-h-11">
          <Link href={href}>{action}</Link>
        </Button>
      )}
    </div>
  );
}
