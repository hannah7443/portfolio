import type { Metadata } from "next";
import { notFound } from "next/navigation";
import FlowerLabClient from "./FlowerLabClient";

// Sandbox for the flower panels (app/flower-panels-motion-spec.md §8): the real homepage lily and
// panel module, plus an adjuster panel. Dev and preview builds only.

export const metadata: Metadata = {
  title: "lily — flower panels lab",
};

export default function FlowerLabPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <main className="h-screen w-full bg-black">
      <FlowerLabClient />
    </main>
  );
}
