import { Spinner } from "@heroui/react";
import { Suspense } from "react";
import { Workspace } from "@/components/map/Workspace";

export default function MapPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center">
          <Spinner />
        </div>
      }
    >
      <Workspace />
    </Suspense>
  );
}
