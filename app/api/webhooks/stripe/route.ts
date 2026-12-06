import { stripe } from '@/lib/stripe';
import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';

// Nous utilisons le service_role key car ce webhook s'exécute côté serveur sans session utilisateur active (bypass RLS)
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

function getSubscriptionPeriodEndISO(subscription: Stripe.Subscription): string {
  const periodEnd =
    (subscription as any).current_period_end ??
    subscription.items?.data?.[0]?.current_period_end;
  return typeof periodEnd === 'number'
    ? new Date(periodEnd * 1000).toISOString()
    : new Date().toISOString();
}

export async function POST(req: Request) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('Webhook Stripe refusé : STRIPE_WEBHOOK_SECRET absent de la configuration.');
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  const signature = req.headers.get('Stripe-Signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing Stripe-Signature header' }, { status: 400 });
  }

  const body = await req.text();

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      webhookSecret
    );
  } catch (error: any) {
    console.error(`Webhook Error: ${error.message}`);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    const subscriptionId =
      typeof session.subscription === 'string'
        ? session.subscription
        : session.subscription?.id;
    const userId = session.client_reference_id;

    if (userId && subscriptionId) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const { error } = await supabaseAdmin
        .from('subscriptions')
        .update({
          stripe_subscription_id: subscription.id,
          stripe_customer_id: typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id,
          plan_type: 'pro',
          status: subscription.status,
          current_period_end: getSubscriptionPeriodEndISO(subscription),
        })
        .eq('owner_id', userId);

      if (error) {
        console.error('Erreur Stripe checkout.session.completed:', error.message);
        return NextResponse.json({ error: 'Subscription update failed' }, { status: 500 });
      }
    }
  }

  if (event.type === 'invoice.payment_succeeded') {
    const invoice = event.data.object as Stripe.Invoice;
    const rawSub =
      (invoice as any).subscription ??
      invoice.parent?.subscription_details?.subscription;
    const subscriptionId = typeof rawSub === 'string' ? rawSub : rawSub?.id;

    if (subscriptionId) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const { error } = await supabaseAdmin
        .from('subscriptions')
        .update({
          plan_type: 'pro',
          status: subscription.status,
          current_period_end: getSubscriptionPeriodEndISO(subscription),
        })
        .eq('stripe_subscription_id', subscription.id);

      if (error) {
        console.error('Erreur Stripe invoice.payment_succeeded:', error.message);
        return NextResponse.json({ error: 'Subscription update failed' }, { status: 500 });
      }
    }
  }

  if (event.type === 'customer.subscription.deleted' || event.type === 'customer.subscription.updated') {
    const subscription = event.data.object as Stripe.Subscription;

    const { error } = await supabaseAdmin
      .from('subscriptions')
      .update({
        status: subscription.status,
        current_period_end: getSubscriptionPeriodEndISO(subscription),
        // Si l'abonnement est annulé/supprimé, on le repasse en 'free' (selon la logique métier voulue)
        plan_type: subscription.status === 'active' ? 'pro' : 'free',
      })
      .eq('stripe_subscription_id', subscription.id);

    if (error) {
      console.error(`Erreur Stripe ${event.type}:`, error.message);
      return NextResponse.json({ error: 'Subscription update failed' }, { status: 500 });
    }
  }

  return NextResponse.json({ received: true });
}
