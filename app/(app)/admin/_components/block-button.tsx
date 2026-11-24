"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { setBlocked } from "../actions";

export function BlockButton({ clientId, blocked }: { clientId: string; blocked: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    setError(null);
    startTransition(async () => {
      const res = await setBlocked(clientId, !blocked);
      if (res.ok) {
        toast.success(blocked ? "Клиент разблокирован" : "Клиент заблокирован");
        router.refresh();
      } else setError(res.error);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant={blocked ? "outline" : "destructive"}
        onClick={toggle}
        disabled={pending}
      >
        {blocked ? "Разблокировать" : "Заблокировать"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
