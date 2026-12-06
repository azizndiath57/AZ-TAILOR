"use server";

import { randomInt } from "crypto";
import { revalidatePath } from "next/cache";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { mockSettingsRepository } from "@/lib/data-access";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { isPasswordLengthValid, PASSWORD_LENGTH_ERROR } from "@/lib/constants/password";

const MAX_LOGO_BYTES = 5 * 1024 * 1024; // 5 Mo
const ALLOWED_LOGO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export async function getSettingsAction() {
  return await mockSettingsRepository.getSettings();
}

export async function updateSettingsAction(formDataOrObj: FormData | Record<string, any>) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Non autorisé" };

  let workshopName: string | undefined;
  let slogan: string | null | undefined;
  let address: string | null | undefined;
  let phone: string | null | undefined;
  let logoUrl: string | null | undefined;

  if (formDataOrObj instanceof FormData) {
    workshopName = (formDataOrObj.get("workshopName") as string) || undefined;
    slogan = (formDataOrObj.get("slogan") as string) ?? null;
    address = (formDataOrObj.get("address") as string) ?? null;
    phone = (formDataOrObj.get("phone") as string) ?? null;

    const removeLogo = formDataOrObj.get("removeLogo") === "true";
    const logoFile = formDataOrObj.get("logoFile") as File | null;

    if (removeLogo) {
      logoUrl = null;
    } else if (logoFile && logoFile.size > 0) {
      if (logoFile.size > MAX_LOGO_BYTES) {
        return { error: "Le logo dépasse la taille maximale autorisée (5 Mo)." };
      }
      if (logoFile.type && !ALLOWED_LOGO_TYPES.has(logoFile.type)) {
        return { error: "Format d'image non supporté (PNG, JPG, WEBP ou GIF uniquement)." };
      }

      const safeName = logoFile.name.replace(/[^a-zA-Z0-9.-]/g, "_");
      const filePath = `logos/${user.id}-${crypto.randomUUID()}-${safeName}`;
      const { error: uploadError } = await supabase.storage
        .from("fabric_photos")
        .upload(filePath, logoFile, { upsert: true });

      if (uploadError) {
        console.error("Logo upload error:", uploadError.message);
        return { error: "Impossible d'envoyer le logo." };
      }

      const { data: pub } = supabase.storage.from("fabric_photos").getPublicUrl(filePath);
      logoUrl = pub.publicUrl;
    }
  } else {
    workshopName = formDataOrObj.workshopName;
    slogan = formDataOrObj.slogan;
    address = formDataOrObj.address;
    phone = formDataOrObj.phone;
    if (typeof formDataOrObj.logoUrl === "string" && !formDataOrObj.logoUrl.startsWith("blob:")) {
      logoUrl = formDataOrObj.logoUrl;
    } else if (formDataOrObj.logoUrl === null) {
      logoUrl = null;
    }
  }

  try {
    await mockSettingsRepository.updateSettings({
      workshopName,
      slogan,
      address,
      phone,
      ...(logoUrl !== undefined ? { logoUrl } : {}),
    });
    revalidatePath("/", "layout");
    return { success: true, logoUrl };
  } catch (err: any) {
    return { error: err?.message || "Erreur lors de la sauvegarde." };
  }
}

export async function changePasswordAction(currentPassword: string, newPassword: string) {
  if (!currentPassword) {
    return { error: "Veuillez saisir votre mot de passe actuel." };
  }
  if (!isPasswordLengthValid(newPassword)) {
    return { error: PASSWORD_LENGTH_ERROR };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !user.email) {
    return { error: "Session expirée. Veuillez vous reconnecter." };
  }

  // Vérification du mot de passe actuel via un client sans persistance de cookies
  const verifier = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { error: signInError } = await verifier.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });

  if (signInError) {
    return { error: "Votre mot de passe actuel est incorrect." };
  }

  const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
  if (updateError) {
    return { error: updateError.message };
  }

  return { success: true };
}

export async function deleteAccountAction() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { error: "Non autorisé" };
  }

  const adminSupabase = createAdminClient();

  try {
    // Suppression des données métier de l'atelier (les commandes et paiements liés aux clients suivent en cascade)
    await adminSupabase.from("notifications").delete().eq("owner_id", user.id);
    await adminSupabase.from("payments").delete().eq("owner_id", user.id);
    await adminSupabase.from("orders").delete().eq("owner_id", user.id);
    await adminSupabase.from("clients").delete().eq("owner_id", user.id);
    await adminSupabase.from("settings").delete().eq("owner_id", user.id);

    const { error: deleteUserError } = await adminSupabase.auth.admin.deleteUser(user.id);
    if (deleteUserError) {
      console.error("Erreur suppression compte:", deleteUserError.message);
      return { error: "Impossible de supprimer le compte pour le moment." };
    }

    await supabase.auth.signOut();
    revalidatePath("/", "layout");
    return { success: true };
  } catch (err: any) {
    console.error("Exception suppression compte:", err?.message || err);
    return { error: "Une erreur est survenue lors de la suppression du compte." };
  }
}

export async function getRecoveryCodeAction() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) return null;
  
  let code = user.user_metadata?.recovery_code;
  
  if (!code) {
    // Generate one if the user doesn't have it yet (backward compatibility)
    code = randomInt(100000, 1000000).toString();
    await supabase.auth.updateUser({
      data: { recovery_code: code }
    });
  }
  
  return code;
}
