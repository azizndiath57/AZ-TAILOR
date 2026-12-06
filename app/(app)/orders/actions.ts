"use server";

import { revalidatePath } from "next/cache";
import { OrdersRepository } from "@/lib/data-access";
import { PaymentMethod, toPaymentMethod } from "@/lib/constants/payment-methods";
import { mergeMeasurements, parseMeasurementsForm } from "@/lib/constants/measurement-fields";
import { loadSubscriptionAccess } from "@/lib/subscription-access";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 Mo
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
]);

function extractStoragePath(publicUrl: string | null | undefined): string | null {
  if (!publicUrl) return null;
  const marker = "/storage/v1/object/public/fabric_photos/";
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(publicUrl.slice(idx + marker.length));
}

async function uploadFabricPhotoIfPresent(fabricPhoto: File | null): Promise<string | undefined> {
  if (!fabricPhoto || fabricPhoto.size === 0) return undefined;

  if (fabricPhoto.size > MAX_PHOTO_BYTES) {
    throw new Error("La photo dépasse la taille maximale autorisée (5 Mo).");
  }
  if (fabricPhoto.type && !ALLOWED_IMAGE_TYPES.has(fabricPhoto.type)) {
    throw new Error("Format d'image non supporté (JPG, PNG, WEBP ou GIF uniquement).");
  }

  const { createClient } = await import("@/utils/supabase/server");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Non autorisé");

  const access = await loadSubscriptionAccess(supabase, user.id);
  if (!access.isActive) throw new Error("ABONNEMENT_REQUIS");

  const safeName = fabricPhoto.name.replace(/[^a-zA-Z0-9.-]/g, "_");
  const fileName = `${crypto.randomUUID()}-${safeName}`;
  const { error } = await supabase.storage.from("fabric_photos").upload(fileName, fabricPhoto);
  if (error) {
    console.error("Photo upload error:", error.message);
    throw new Error("Impossible d'enregistrer la photo du tissu.");
  }

  const { data } = supabase.storage.from("fabric_photos").getPublicUrl(fileName);
  return data.publicUrl;
}

export async function createOrderAction(formData: FormData) {
  const clientId = formData.get("clientId") as string;
  const firstName = formData.get("firstName") as string;
  const lastName = formData.get("lastName") as string;
  const phone = formData.get("phone") as string;

  const garmentType = formData.get("garmentType") as string;
  const fabricText = formData.get("fabricText") as string;
  const expectedDeliveryDate = formData.get("expectedDeliveryDate") as string;
  const totalPrice = Number(formData.get("totalPrice") || 0);
  const totalPaid = Number(formData.get("totalPaid") || 0);
  const paymentMethod = toPaymentMethod(formData.get("paymentMethod"));
  const notes = formData.get("notes") as string | null;

  const fabricPhoto = formData.get("fabricPhoto") as File | null;
  const measurements = mergeMeasurements({}, parseMeasurementsForm(formData, "measurement_"));

  try {
    const fabricPhotoUrl = await uploadFabricPhotoIfPresent(fabricPhoto);

    const newOrder = await OrdersRepository.addOrder({
      garmentType,
      fabricText,
      fabricPhotoUrl,
      totalPrice,
      notes: notes || undefined,
      expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : undefined,
    }, {
      id: clientId,
      firstName,
      lastName,
      phone,
      measurements: Object.keys(measurements).length > 0 ? measurements : undefined
    });

    if (totalPaid > 0) {
      await OrdersRepository.addPayment(newOrder.id, totalPaid, paymentMethod);
    }

    revalidatePath("/orders");
    revalidatePath("/dashboard");
    revalidatePath("/clients");
    if (clientId) revalidatePath(`/clients/${clientId}`);
    return { success: true };
  } catch (err: any) {
    console.error("ERROR IN CREATE ORDER ACTION:", err?.message || err);
    return { error: err.message || "Erreur interne" };
  }
}

export async function deleteOrderAction(orderId: string) {
  const existing = await OrdersRepository.getOrderById(orderId);
  await OrdersRepository.deleteOrder(orderId);

  const storagePath = extractStoragePath(existing?.fabricPhotoUrl);
  if (storagePath) {
    try {
      const { createClient } = await import("@/utils/supabase/server");
      const supabase = await createClient();
      await supabase.storage.from("fabric_photos").remove([storagePath]);
    } catch {
      // Non-blocking cleanup
    }
  }

  revalidatePath("/orders");
  revalidatePath("/dashboard");
}

export async function updateOrderStatusAction(orderId: string, status: string) {
  await OrdersRepository.updateOrder(orderId, { status: status as any });
  revalidatePath("/orders");
  revalidatePath("/dashboard");
}

export async function editOrderAction(formData: FormData) {
  const orderId = formData.get("orderId") as string;
  const clientId = formData.get("clientId") as string;
  const garmentType = formData.get("garmentType") as string;
  const fabricText = formData.get("fabricText") as string;
  const expectedDeliveryDate = formData.get("expectedDeliveryDate") as string;
  const totalPrice = Number(formData.get("totalPrice") || 0);
  const totalPaid = Number(formData.get("totalPaid") || 0);
  const paymentMethod = toPaymentMethod(formData.get("paymentMethod"));
  const status = formData.get("status") as string;
  const notes = formData.get("notes") as string;

  const fabricPhoto = formData.get("fabricPhoto") as File | null;

  try {
    const fabricPhotoUrl = await uploadFabricPhotoIfPresent(fabricPhoto);

    await OrdersRepository.updateOrder(orderId, {
      clientId: clientId || undefined,
      garmentType: garmentType || undefined,
      fabricText: fabricText || undefined,
      fabricPhotoUrl: fabricPhotoUrl || undefined,
      expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : undefined,
      totalPrice: totalPrice || undefined,
      totalPaid: totalPaid !== undefined ? totalPaid : undefined,
      paymentMethod: paymentMethod,
      status: (status as any) || undefined,
      notes: notes !== null ? notes : undefined,
    });

    revalidatePath("/orders");
    revalidatePath(`/orders/${orderId}`);
    revalidatePath("/dashboard");
    revalidatePath("/clients");
    if (clientId) revalidatePath(`/clients/${clientId}`);
    
    return { success: true };
  } catch (err: any) {
    console.error("ERROR IN EDIT ORDER ACTION:", err?.message || err);
    return { error: err.message || "Erreur interne" };
  }
}

export async function addPaymentAction(orderId: string, amount: number, method: PaymentMethod, signature?: string | null) {
  try {
    await OrdersRepository.addPayment(orderId, amount, toPaymentMethod(method), signature);
    revalidatePath("/orders");
    revalidatePath(`/orders/${orderId}`);
    revalidatePath(`/orders/${orderId}/invoice`);
    revalidatePath("/dashboard");
    return { success: true };
  } catch (err: any) {
    console.error("ERROR IN ADD PAYMENT ACTION:", err?.message || err);
    return { error: err.message || "Erreur interne" };
  }
}
