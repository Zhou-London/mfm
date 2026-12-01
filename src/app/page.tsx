"use client";

import { Spinner } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { CreateMapForm } from "@/components/shell/CreateMapForm";
import { useMaps } from "@/hooks/useData";

export default function Home() {
  const router = useRouter();
  const { data: maps, isLoading } = useMaps();
  const latest = maps?.[0];

  useEffect(() => {
    if (latest) router.replace(`/m/${latest.id}`);
  }, [latest, router]);

  if (isLoading || latest) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-lg">
        <CreateMapForm />
      </div>
    </div>
  );
}
