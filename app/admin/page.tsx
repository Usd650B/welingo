import type { Metadata } from "next";
import { AdminDashboardView } from "../../components/AdminDashboardView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin",
  description: "WeLingo Business inquiries and launch operations dashboard.",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminDashboardView />;
}
