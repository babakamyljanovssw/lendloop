import { preloadQuery } from "convex/nextjs";
import { api } from "../../convex/_generated/api";
import { PublicBoard } from "@/components/public-board";
import { SignInCta } from "@/components/sign-in-cta";

export const dynamic = "force-dynamic";

export default async function Home() {
  const tools = await preloadQuery(api.tools.listPublic, {});
  return (
    <main>
      <header className="mx-auto grid max-w-6xl gap-8 px-5 pt-8 pb-12 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <p className="mb-10 font-display text-2xl font-bold text-board">LendLoop</p>
          <h1 className="max-w-[16ch] font-display text-5xl leading-[1.02] font-bold sm:text-7xl">
            Borrow what you need. Lend what you don’t.
          </h1>
        </div>
        <SignInCta />
      </header>
      <PublicBoard preloaded={tools} />
    </main>
  );
}
