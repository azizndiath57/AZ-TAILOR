import React from "react";
import Navbar from "@/app/components/landing/Navbar";
import Footer from "@/app/components/landing/Footer";
import MagneticButton from "@/app/components/landing/MagneticButton";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

export const metadata = {
  title: "À propos | AZ-TAILOR",
  description: "Découvrez comment AZ-TAILOR a été pensé et créé pour les tailleurs et couturières d'Afrique de l'Ouest.",
};

export default async function AboutPage() {
  const t = await getTranslations("About");
  return (
    <div className="min-h-screen bg-background font-body text-on-surface">
      <Navbar />
      
      <main className="pt-32 pb-24 px-margin-mobile md:px-margin-desktop max-w-3xl mx-auto">
        <article className="space-y-8">
          <header className="mb-12">
            <p className="font-label-sm text-secondary uppercase tracking-widest mb-4">{t("eyebrow")}</p>
            <h1 className="font-display text-4xl md:text-5xl text-primary leading-tight font-bold">
              {t("title")}
            </h1>
          </header>

          <div className="prose prose-lg text-on-surface-variant space-y-6">
            <p className="font-body-lg font-medium text-primary">
              {t("lead")}
            </p>

            <p>{t("p1")}</p>

            <p className="font-bold text-primary text-xl mt-8">
              {t("highlight")}
            </p>

            <p>{t("p2")}</p>

            <h2 className="font-display text-3xl text-primary mt-12 mb-6">
              {t("h2Goal")}
            </h2>

            <p>{t("p3")}</p>

            <p>{t("p4")}</p>

            <h2 className="font-display text-3xl text-primary mt-12 mb-6">
              {t("h2Status")}
            </h2>

            <p>{t("p5")}</p>

            <p>{t("p6")}</p>
          </div>

          <div className="pt-12 mt-12 border-t border-outline-variant/20 flex flex-col items-center gap-6">
            <MagneticButton
              href="/inscription"
              className="bg-secondary text-on-secondary font-label-md text-label-md px-8 py-4 rounded-full hover:bg-on-secondary-container transition-colors shadow-md"
            >
              {t("cta")}
            </MagneticButton>
            <Link
              href="/"
              className="text-primary hover:text-secondary underline underline-offset-4 font-label-md transition-colors"
            >
              {t("backHome")}
            </Link>
          </div>
        </article>
      </main>

      <Footer />
    </div>
  );
}
