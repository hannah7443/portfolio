import type { Metadata } from "next";
import AboutDepth from "../components/about/AboutDepth";

export const metadata: Metadata = { title: "About | Hannah Shin" };

// The About page: the 3D clusters scene (Figma "about-3d"). Clicking ABOUT on the homepage comes here.
export default function AboutPage() {
  return (
    <main>
      <AboutDepth />
    </main>
  );
}
