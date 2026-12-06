import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { 
  Order, 
  OrderWithFinancials, 
  DashboardStats, 
  AppNotification, 
  Client, 
  WorkshopSettings 
} from '../types';
import { PaymentMethod, toPaymentMethod } from '../../constants/payment-methods';
import { FREE_CLIENT_LIMIT } from '../../constants/subscription';
import { MeasurementValue, mergeMeasurements } from '../../constants/measurement-fields';
import type { SubscriptionAccess } from '../../subscription';
import { loadSubscriptionAccess } from '../../subscription-access';

// Moyen du paiement le plus récent d'une commande (undefined si aucun paiement)
function lastPaymentMethodOf(payments: { method: string; created_at: string }[] | null | undefined) {
  if (!payments || payments.length === 0) return undefined;
  const latest = payments.reduce((a, b) => (new Date(b.created_at) > new Date(a.created_at) ? b : a));
  return toPaymentMethod(latest.method);
}

// Helper to get authenticated user
async function getUserId() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Non autorisé");
  return user.id;
}

// Droits de l'atelier selon son abonnement (essai en cours, Pro, administrateur)
async function getAccess(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const access = await loadSubscriptionAccess(supabase, userId);
  // L'écran est déjà bloqué dans ce cas ; on refuse aussi côté serveur
  if (!access.isActive) throw new Error("ABONNEMENT_REQUIS");
  return access;
}

// Pendant leur essai, les comptes créés avant le 8 octobre 2026 ne dépassent pas FREE_CLIENT_LIMIT clients
async function assertClientLimit(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, access: SubscriptionAccess) {
  if (!access.hasClientLimit) return;
  const { count } = await supabase.from('clients').select('*', { count: 'exact', head: true }).eq('owner_id', userId);
  if (count !== null && count >= FREE_CLIENT_LIMIT) {
    throw new Error("LIMITE_ATTEINTE");
  }
}

export const SupabaseDashboardRepository = {
  async getStats(from?: string, to?: string): Promise<DashboardStats> {
    const supabase = await createClient();

    let ordersQuery = supabase
      .from('orders')
      .select('status, total_price, created_at, payments(amount)');
    let paymentsQuery = supabase
      .from('payments')
      .select('amount, created_at');

    if (from) {
      ordersQuery = ordersQuery.gte('created_at', from);
      paymentsQuery = paymentsQuery.gte('created_at', from);
    }
    if (to) {
      const toEndOfDay = `${to}T23:59:59.999Z`;
      ordersQuery = ordersQuery.lte('created_at', toEndOfDay);
      paymentsQuery = paymentsQuery.lte('created_at', toEndOfDay);
    }

    const [{ data: orders }, { data: payments }] = await Promise.all([
      ordersQuery,
      paymentsQuery,
    ]);

    const orderList = orders || [];
    let waitingOrders = 0;
    let inProgressOrders = 0;
    let readyOrders = 0;
    let deliveredOrders = 0;
    let totalBalanceDue = 0;

    for (const o of orderList) {
      if (o.status === 'en_attente') waitingOrders++;
      else if (o.status === 'en_cours') inProgressOrders++;
      else if (o.status === 'pret') readyOrders++;
      else if (o.status === 'livre') deliveredOrders++;

      // Le reste à encaisser est calculé commande par commande (hors commandes annulées)
      if (o.status !== 'annule') {
        const orderPaid = (o.payments || []).reduce((s: number, p: any) => s + Number(p.amount), 0);
        totalBalanceDue += Math.max(0, Number(o.total_price) - orderPaid);
      }
    }

    const monthlyRevenue = (payments || []).reduce((sum, p) => sum + Number(p.amount), 0);

    return {
      totalOrders: orderList.length,
      waitingOrders,
      inProgressOrders,
      readyOrders,
      deliveredOrders,
      monthlyRevenue,
      totalBalanceDue,
    };
  }
};

export const SupabaseNotificationsRepository = {
  async getNotifications(): Promise<AppNotification[]> {
    const supabase = await createClient();
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false });
      
    return (data || []).map(n => ({
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type as any,
      isRead: n.is_read,
      createdAt: new Date(n.created_at)
    }));
  },
  async markAsRead(id: string) {
    const supabase = await createClient();
    await supabase.from('notifications').update({ is_read: true }).eq('id', id);
  },
  async markAllAsRead() {
    const supabase = await createClient();
    const user_id = await getUserId();
    await supabase.from('notifications').update({ is_read: true }).eq('owner_id', user_id);
  },
  async clearAll() {
    const supabase = await createClient();
    const user_id = await getUserId();
    await supabase.from('notifications').delete().eq('owner_id', user_id);
  }
};

export const SupabaseOrdersRepository = {
  async getOrders(): Promise<OrderWithFinancials[]> {
    const supabase = await createClient();
    const { data: ordersData } = await supabase
      .from('orders')
      .select(`
        *,
        clients(*),
        payments(amount, method, created_at)
      `)
      .order('created_at', { ascending: false });

    return (ordersData || []).map(o => {
      const totalPaid = o.payments?.reduce((sum: number, p: any) => sum + Number(p.amount), 0) || 0;
      const totalPrice = Number(o.total_price);
      return {
        id: o.id,
        clientId: o.client_id,
        reference: o.reference,
        garmentType: o.garment_type,
        fabricText: o.fabric_text,
        fabricPhotoUrl: o.fabric_photo_url,
        measurements: o.measurements,
        totalPrice,
        status: o.status as any,
        expectedDeliveryDate: new Date(o.expected_delivery_date),
        notes: o.notes || null,
        clientSignature: o.client_signature || null,
        createdAt: new Date(o.created_at),
        client: {
          id: o.clients.id,
          firstName: o.clients.first_name,
          lastName: o.clients.last_name,
          phone: o.clients.phone,
          address: o.clients.address,
          notes: o.clients.notes,
          measurements: o.clients.measurements,
          createdAt: new Date(o.clients.created_at)
        },
        totalPaid,
        balanceDue: Math.max(0, totalPrice - totalPaid),
        paymentStatus: totalPaid === 0 ? "non_paye" : totalPaid >= totalPrice ? "paye" : "partiel",
        lastPaymentMethod: lastPaymentMethodOf(o.payments)
      };
    });
  },
  
  async getOrderById(orderId: string): Promise<OrderWithFinancials | null> {
    const supabase = await createClient();
    const { data: o } = await supabase
      .from('orders')
      .select(`
        *,
        clients(*),
        payments(amount, method, created_at)
      `)
      .eq('id', orderId)
      .single();

    if (!o) return null;

    const totalPaid = o.payments?.reduce((sum: number, p: any) => sum + Number(p.amount), 0) || 0;
    const totalPrice = Number(o.total_price);

    return {
      id: o.id,
      clientId: o.client_id,
      reference: o.reference,
      garmentType: o.garment_type,
      fabricText: o.fabric_text,
      fabricPhotoUrl: o.fabric_photo_url,
      measurements: o.measurements,
      lastPaymentMethod: lastPaymentMethodOf(o.payments),
      totalPrice,
      status: o.status as any,
      expectedDeliveryDate: new Date(o.expected_delivery_date),
      notes: o.notes || null,
      clientSignature: o.client_signature || null,
      createdAt: new Date(o.created_at),
      client: {
        id: o.clients.id,
        firstName: o.clients.first_name,
        lastName: o.clients.last_name,
        phone: o.clients.phone,
        address: o.clients.address,
        notes: o.clients.notes,
        measurements: o.clients.measurements,
        createdAt: new Date(o.clients.created_at)
      },
      totalPaid,
      balanceDue: Math.max(0, totalPrice - totalPaid),
      paymentStatus: totalPaid === 0 ? "non_paye" : totalPaid >= totalPrice ? "paye" : "partiel"
    };
  },
  
  async getPublicOrderById(orderId: string) {
    const supabaseAdmin = createAdminClient();
    const { data: o } = await supabaseAdmin
      .from('orders')
      .select(`
        *,
        clients(first_name, last_name),
        payments(amount)
      `)
      .eq('id', orderId)
      .single();

    if (!o) return null;
    
    // Récupérer les infos de l'atelier
    const { data: settings } = await supabaseAdmin
      .from('settings')
      .select('*')
      .eq('owner_id', o.owner_id)
      .single();

    const totalPaid = o.payments?.reduce((sum: number, p: any) => sum + Number(p.amount), 0) || 0;
    const totalPrice = Number(o.total_price);
    
    return {
      order: {
        id: o.id,
        clientId: o.client_id,
        reference: o.reference,
        garmentType: o.garment_type,
        fabricText: o.fabric_text,
        fabricPhotoUrl: o.fabric_photo_url,
        totalPrice,
        status: o.status as any,
        expectedDeliveryDate: new Date(o.expected_delivery_date),
        createdAt: new Date(o.created_at),
        client: {
          firstName: o.clients?.first_name || "",
          lastName: o.clients?.last_name || "",
        },
        totalPaid,
        balanceDue: Math.max(0, totalPrice - totalPaid),
        paymentStatus: totalPaid === 0 ? "non_paye" : totalPaid >= totalPrice ? "paye" : "partiel"
      },
      settings: settings ? {
        workshopName: settings.workshop_name,
        slogan: settings.slogan,
        address: settings.address,
        phone: settings.phone,
        logoUrl: settings.logo_url
      } : {
        workshopName: "AZ-TAILOR",
        slogan: "Atelier de Couture Sur-Mesure"
      }
    };
  },
  
  async addOrder(data: Partial<Order>, clientData: Partial<Client>) {
    const supabase = await createClient();
    const user_id = await getUserId();
    
    const access = await getAccess(supabase, user_id);

    let clientId = clientData.id;

    if (!clientId) {
      await assertClientLimit(supabase, user_id, access);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: newClient, error } = await supabase.from('clients').insert({
        owner_id: user_id,
        first_name: clientData.firstName || "Nouveau",
        last_name: clientData.lastName || "Client",
        phone: clientData.phone || "",
        measurements: clientData.measurements || null
      }).select().single();
      
      if (error) {
        console.error("Error creating client during addOrder:", error);
        throw new Error(error.message);
      }
      
      clientId = newClient.id;
    } else if (clientData.measurements) {
      // Update existing client measurements
      const { data: existingClient } = await supabase.from('clients').select('measurements').eq('id', clientId).single();
      await supabase.from('clients').update({
        measurements: { ...(existingClient?.measurements || {}), ...clientData.measurements }
      }).eq('id', clientId);
    }
    
    const year = new Date().getFullYear();
    const prefix = `CMD-${year}-`;
    const { data: latestOrders } = await supabase
      .from('orders')
      .select('reference')
      .eq('owner_id', user_id)
      .like('reference', `${prefix}%`)
      .order('reference', { ascending: false })
      .limit(1);

    let lastSeq = 0;
    const lastRef = latestOrders?.[0]?.reference;
    if (lastRef && lastRef.startsWith(prefix)) {
      const parsed = parseInt(lastRef.slice(prefix.length), 10);
      if (!Number.isNaN(parsed)) lastSeq = parsed;
    }

    const paddedSequence = (lastSeq + 1).toString().padStart(4, "0");
    const reference = `${prefix}${paddedSequence}`;
    
    const { data: newOrder, error: orderError } = await supabase.from('orders').insert({
      owner_id: user_id,
      client_id: clientId,
      reference,
      garment_type: data.garmentType || "Costume",
      fabric_text: data.fabricText || null,
      fabric_photo_url: data.fabricPhotoUrl || null,
      notes: data.notes || null,
      total_price: data.totalPrice || 0,
      expected_delivery_date: data.expectedDeliveryDate ? new Date(data.expectedDeliveryDate).toISOString() : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    }).select().single();
    
    if (orderError) {
      console.error("Error creating order:", orderError);
      throw new Error(orderError.message);
    }
    
    return newOrder;
  },
  
  async deleteOrder(orderId: string) {
    const supabase = await createClient();
    const user_id = await getUserId();
    await getAccess(supabase, user_id);
    await supabase.from('orders').delete().eq('id', orderId);
  },
  
  async updateOrder(orderId: string, data: Partial<Order> & { totalPaid?: number; paymentMethod?: PaymentMethod }) {
    const supabase = await createClient();
    const user_id = await getUserId();
    await getAccess(supabase, user_id);
    
    const updates: any = {};
    if (data.clientId !== undefined) updates.client_id = data.clientId;
    if (data.garmentType !== undefined) updates.garment_type = data.garmentType;
    if (data.fabricText !== undefined) updates.fabric_text = data.fabricText;
    if (data.fabricPhotoUrl !== undefined) updates.fabric_photo_url = data.fabricPhotoUrl;
    if (data.expectedDeliveryDate !== undefined) updates.expected_delivery_date = new Date(data.expectedDeliveryDate).toISOString();
    if (data.totalPrice !== undefined) updates.total_price = data.totalPrice;
    if (data.status !== undefined) updates.status = data.status;
    if (data.notes !== undefined) updates.notes = data.notes;
    
    if (Object.keys(updates).length > 0) {
      await supabase.from('orders').update(updates).eq('id', orderId);
    }
    
    if (data.totalPaid !== undefined) {
      const method = data.paymentMethod || 'cash';

      const { data: existingPayments } = await supabase
        .from('payments')
        .select('id, amount, method, created_at')
        .eq('order_id', orderId)
        .order('created_at', { ascending: true });
      const currentTotal = (existingPayments || []).reduce((sum, p) => sum + Number(p.amount), 0);
      const currentMethod = lastPaymentMethodOf(existingPayments);

      // Si le total versé augmente, on enregistre uniquement le complément sans effacer les acomptes précédents
      if (data.totalPaid > currentTotal) {
        await supabase.from('payments').insert({
          owner_id: user_id,
          order_id: orderId,
          amount: data.totalPaid - currentTotal,
          method,
        });
      } else if (data.totalPaid === 0 && currentTotal > 0) {
        await supabase.from('payments').delete().eq('order_id', orderId);
      } else if (data.totalPaid < currentTotal) {
        // Correction à la baisse du montant payé
        await supabase.from('payments').delete().eq('order_id', orderId);
        if (data.totalPaid > 0) {
          await supabase.from('payments').insert({
            owner_id: user_id,
            order_id: orderId,
            amount: data.totalPaid,
            method,
          });
        }
      } else if (data.totalPaid === currentTotal && currentTotal > 0 && method !== currentMethod && existingPayments?.length) {
        // Même montant mais correction du moyen de paiement sur le dernier versement
        const latestPayment = existingPayments[existingPayments.length - 1];
        await supabase.from('payments').update({ method }).eq('id', latestPayment.id);
      }
    }
  },

  async addPayment(orderId: string, amount: number, method: PaymentMethod, signature?: string | null) {
    const supabase = await createClient();
    const user_id = await getUserId();
    await getAccess(supabase, user_id);
    
    await supabase.from('payments').insert({
      owner_id: user_id,
      order_id: orderId,
      amount,
      method
    });

    if (signature) {
      await supabase.from('orders').update({ client_signature: signature }).eq('id', orderId);
    }
  }
};

export const SupabaseClientsRepository = {
  async getClients() {
    const supabase = await createClient();
    const { data: clientsData } = await supabase
      .from('clients')
      .select(`
        *,
        orders(id)
      `)
      .order('created_at', { ascending: false });
      
    return (clientsData || []).map(c => ({
      id: c.id,
      firstName: c.first_name,
      lastName: c.last_name,
      phone: c.phone,
      address: c.address,
      notes: c.notes,
      measurements: c.measurements,
      createdAt: new Date(c.created_at),
      ordersCount: c.orders?.length || 0
    }));
  },
  
  async getClientById(id: string) {
    const supabase = await createClient();
    const { data: c } = await supabase
      .from('clients')
      .select(`
        *,
        orders(*)
      `)
      .eq('id', id)
      .single();
      
    if (!c) return null;
    
    return {
      id: c.id,
      firstName: c.first_name,
      lastName: c.last_name,
      phone: c.phone,
      address: c.address,
      notes: c.notes,
      measurements: c.measurements,
      createdAt: new Date(c.created_at),
      orders: (c.orders || [])
        .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .map((o: any) => ({
        id: o.id,
        reference: o.reference,
        garmentType: o.garment_type,
        fabricText: o.fabric_text || null,
        fabricPhotoUrl: o.fabric_photo_url || null,
        totalPrice: Number(o.total_price),
        status: o.status,
        expectedDeliveryDate: new Date(o.expected_delivery_date)
      }))
    };
  },
  
  async getPublicClientAndSettings(clientId: string) {
    const supabaseAdmin = createAdminClient();
    
    const { data: c } = await supabaseAdmin
      .from('clients')
      .select('first_name, last_name, owner_id')
      .eq('id', clientId)
      .single();
      
    if (!c) return null;
    
    const { data: settings } = await supabaseAdmin
      .from('settings')
      .select('*')
      .eq('owner_id', c.owner_id)
      .single();
      
    return {
      client: {
        firstName: c.first_name,
        lastName: c.last_name,
      },
      settings: settings ? {
        workshopName: settings.workshop_name,
        slogan: settings.slogan,
        phone: settings.phone,
        logoUrl: settings.logo_url
      } : {
        workshopName: "AZ-TAILOR",
        slogan: "Atelier de Couture",
        phone: null,
        logoUrl: null
      }
    };
  },
  
  async addClient(data: Partial<Client>) {
    const supabase = await createClient();
    const user_id = await getUserId();
    
    const access = await getAccess(supabase, user_id);
    await assertClientLimit(supabase, user_id, access);

    const { data: newClient } = await supabase.from('clients').insert({
      owner_id: user_id,
      first_name: data.firstName || "Nouveau",
      last_name: data.lastName || "Client",
      phone: data.phone || "",
      address: data.address || null,
      notes: data.notes || null,
      measurements: data.measurements || {}
    }).select().single();
    
    return {
      id: newClient.id,
      firstName: newClient.first_name,
      lastName: newClient.last_name,
      phone: newClient.phone,
      address: newClient.address,
      notes: newClient.notes,
      measurements: newClient.measurements,
      createdAt: new Date(newClient.created_at),
      ordersCount: 0
    };
  },
  
  async updateClientMeasurements(id: string, measurements: Record<string, MeasurementValue | null>) {
    const supabase = await createClient();
    const user_id = await getUserId();
    await getAccess(supabase, user_id);
    const { data: client } = await supabase.from('clients').select('measurements').eq('id', id).single();
    await supabase.from('clients').update({
      measurements: mergeMeasurements(client?.measurements, measurements)
    }).eq('id', id);
  },
  
  async updateClient(id: string, data: Partial<Client>) {
    const supabase = await createClient();
    const user_id = await getUserId();
    await getAccess(supabase, user_id);
    const updates: any = {};
    if (data.firstName !== undefined) updates.first_name = data.firstName;
    if (data.lastName !== undefined) updates.last_name = data.lastName;
    if (data.phone !== undefined) updates.phone = data.phone;
    if (data.address !== undefined) updates.address = data.address;
    if (data.notes !== undefined) updates.notes = data.notes;
    if (data.measurements !== undefined) updates.measurements = data.measurements;
    
    await supabase.from('clients').update(updates).eq('id', id);
  },
  
  async deleteClient(id: string) {
    const supabase = await createClient();
    const user_id = await getUserId();
    await getAccess(supabase, user_id);
    await supabase.from('clients').delete().eq('id', id);
  }
};

export const SupabaseSettingsRepository = {
  async getSettings(): Promise<WorkshopSettings> {
    const supabase = await createClient();
    const owner_id = await getUserId();
    
    const [{ data: settings }, { data: profile }] = await Promise.all([
      supabase.from('settings').select('*').eq('owner_id', owner_id).maybeSingle(),
      supabase.from('profiles').select('phone, nom_atelier').eq('id', owner_id).maybeSingle(),
    ]);
      
    if (!settings) {
      return {
        ownerId: owner_id,
        workshopName: profile?.nom_atelier || "Mon Atelier",
        slogan: null,
        address: null,
        phone: profile?.phone || null,
        logoUrl: null
      };
    }
    
    return {
      ownerId: settings.owner_id,
      workshopName: settings.workshop_name || profile?.nom_atelier || "Mon Atelier",
      slogan: settings.slogan,
      address: settings.address,
      phone: settings.phone || profile?.phone || null,
      logoUrl: settings.logo_url
    };
  },
  
  async updateSettings(data: Partial<WorkshopSettings>) {
    const supabase = await createClient();
    const owner_id = await getUserId();
    
    const updates: any = { owner_id };
    if (data.workshopName !== undefined) updates.workshop_name = data.workshopName;
    if (data.slogan !== undefined) updates.slogan = data.slogan;
    if (data.address !== undefined) updates.address = data.address;
    if (data.phone !== undefined) updates.phone = data.phone;
    if (data.logoUrl !== undefined) updates.logo_url = data.logoUrl;
    
    const { error } = await supabase.from('settings').upsert(updates, { onConflict: 'owner_id' });
    if (error) {
      console.error('Erreur updateSettings:', error.message);
      throw new Error("Impossible d'enregistrer les paramètres de l'atelier.");
    }

    const profileUpdates: Record<string, unknown> = {};
    if (data.workshopName !== undefined) profileUpdates.nom_atelier = data.workshopName;
    if (Object.keys(profileUpdates).length > 0) {
      await supabase.from('profiles').update(profileUpdates).eq('id', owner_id);
    }
  }
};
