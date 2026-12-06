"use client";

import { signup } from "./actions";
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "@/lib/constants/password";
import Link from "next/link";
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";

export default function InscriptionPage() {
  const [state, formAction, isPending] = useActionState(signup, null);
  const router = useRouter();

  useEffect(() => {
    if (state?.success) {
      if (typeof window !== "undefined" && typeof (window as any).fbq === "function") {
        (window as any).fbq("track", "CompleteRegistration");
      }
      router.push('/dashboard');
    }
  }, [state, router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-paytech-theme p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        {/* Header */}
        <div className="p-8 pb-4 text-center bg-midnight/5 border-b border-gray-100">
          <Link href="/" className="inline-flex flex-col items-center group">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-brand/10 text-brand mb-4 group-hover:scale-105 transition-transform">
              <span aria-hidden="true" className="material-symbols-outlined text-2xl">cut</span>
            </div>
            <h1 className="text-2xl font-semibold text-gray-900 tracking-tight group-hover:text-brand transition-colors">
              AZ-TAILOR
            </h1>
          </Link>
          <p className="text-sm text-gray-500 mt-2">
            Créer votre atelier
          </p>
        </div>

        <form className="p-8" action={formAction}>
          <div className="space-y-5">
            <div>
              <label
                className="block text-sm font-medium text-gray-700 mb-1.5"
                htmlFor="workshopName"
              >
                Nom de l'atelier
              </label>
              <input
                id="workshopName"
                name="workshopName"
                type="text"
                required
                className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-brand focus:border-brand outline-none transition-all"
                placeholder="Ex: Tailleur Express"
              />
            </div>

            <div>
              <label
                className="block text-sm font-medium text-gray-700 mb-1.5"
                htmlFor="phone"
              >
                Numéro de téléphone
              </label>
              <div className="relative">
                <input
                  id="phone"
                  name="phone"
                  type="tel"
                  required
                  autoComplete="off"
                  placeholder="Ex: 77 123 45 67"
                  className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-brand focus:border-brand outline-none transition-all"
                />
              </div>
            </div>

            <div>
              <label
                className="block text-sm font-medium text-gray-700 mb-1.5"
                htmlFor="password"
              >
                Mot de passe
              </label>
              <input
                id="password"
                name="password"
                type="text"
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete="new-password"
                style={{ WebkitTextSecurity: "disc" } as any}
                className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-brand focus:border-brand outline-none transition-all"
              />
            </div>

            <div>
              <label
                className="block text-sm font-medium text-gray-700 mb-1.5"
                htmlFor="confirmPassword"
              >
                Confirmer le mot de passe
              </label>
              <input
                id="confirmPassword"
                name="confirmPassword"
                type="text"
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete="new-password"
                style={{ WebkitTextSecurity: "disc" } as any}
                className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-brand focus:border-brand outline-none transition-all"
              />
            </div>

            {state?.error && (
              <div className="p-3 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg flex items-start gap-2">
                <span aria-hidden="true" className="material-symbols-outlined text-base shrink-0">
                  error
                </span>
                <span>{state.error}</span>
              </div>
            )}

            <div className="pt-2 flex flex-col gap-4">
              <button
                type="submit"
                disabled={isPending}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-midnight text-white text-sm font-medium rounded-lg hover:bg-gray-800 transition-colors shadow-sm disabled:opacity-50"
              >
                {isPending ? "Création..." : "Créer mon compte"}
              </button>
            </div>
          </div>
        </form>

        <div className="px-8 pb-8 space-y-3">
          <div className="text-center text-sm text-gray-500 mt-2">
            Vous avez déjà un compte ?{" "}
            <Link
              href="/connexion"
              className="text-brand font-medium hover:underline"
            >
              Connectez-vous
            </Link>
          </div>
          <div className="text-center text-xs text-gray-400">
            <Link href="/" className="hover:text-gray-600 transition-colors">
              ← Retour à l&apos;accueil
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
