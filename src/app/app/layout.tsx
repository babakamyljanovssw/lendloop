import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  // Only saves signed-out visitors a detour. The real checks are in the Convex functions.
  const { userId } = await auth();
  if (!userId) redirect("/");
  return <AppShell>{children}</AppShell>;
}
