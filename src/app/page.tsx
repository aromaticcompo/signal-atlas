import { Suspense } from "react";
import { Dashboard } from "@/components/Dashboard";

export default function Page() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted">Loading dashboard…</div>}>
      <Dashboard />
    </Suspense>
  );
}
