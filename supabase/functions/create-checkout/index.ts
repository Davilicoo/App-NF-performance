// Crea un pago de Stripe Checkout. El importe se calcula AQUÍ, en el servidor, nunca se fía del navegador.
// Tipos: appointment (cita pendiente), user_bono (bono vendido pendiente de pago), bono (comprar un bono nuevo).
// Necesita el secreto STRIPE_SECRET_KEY. Opcional: SITE_URL (dirección pública de la app) para volver tras pagar.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
    if (!stripeKey) return json({ error: 'El pago online todavía no está configurado' }, 503);
    const { data: settings } = await sb.from('settings').select('online_payments, center_name').eq('id', 1).single();
    if (!settings?.online_payments) return json({ error: 'El pago online está desactivado' }, 403);

    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await sb.auth.getUser(token);
    const user = auth?.user;
    if (!user) return json({ error: 'Tienes que iniciar sesión' }, 401);
    const { data: me } = await sb.from('profiles').select('active').eq('id', user.id).maybeSingle();
    if (!me?.active) return json({ error: 'Tu cuenta no está activa' }, 403);

    const { kind, id } = await req.json();
    let amount = 0, description = '';
    if (kind === 'appointment') {
      const { data: a } = await sb.from('appointments').select('*').eq('id', id).eq('user_id', user.id).maybeSingle();
      if (!a || a.status !== 'confirmada' || a.paid || a.user_bono_id) return json({ error: 'Esa cita no está pendiente de pago' }, 400);
      amount = Number(a.price); description = `${a.service_name} · ${a.date} ${a.time}`;
    } else if (kind === 'user_bono') {
      const { data: b } = await sb.from('user_bonos').select('*').eq('id', id).eq('user_id', user.id).maybeSingle();
      if (!b || b.paid) return json({ error: 'Ese bono no está pendiente de pago' }, 400);
      amount = Number(b.price); description = b.name;
    } else if (kind === 'bono') {
      const { data: t } = await sb.from('bono_types').select('*').eq('id', id).maybeSingle();
      if (!t) return json({ error: 'Bono no encontrado' }, 404);
      amount = Number(t.price); description = t.name;
    } else return json({ error: 'Tipo de pago desconocido' }, 400);
    if (!(amount > 0)) return json({ error: 'No hay importe que pagar' }, 400);

    const base = (Deno.env.get('SITE_URL') || req.headers.get('origin') || '').replace(/\/$/, '');
    if (!/^https?:\/\//.test(base)) return json({ error: 'No se puede saber la dirección de la app' }, 400);

    const { data: pay, error: pe } = await sb.from('payments')
      .insert({ user_id: user.id, kind, ref_id: id, amount }).select().single();
    if (pe) return json({ error: pe.message }, 500);

    const form = new URLSearchParams({
      mode: 'payment',
      locale: 'es',
      success_url: `${base}/?pago=ok`,
      cancel_url: `${base}/?pago=cancelado`,
      client_reference_id: pay.id,
      'metadata[payment_id]': pay.id,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][unit_amount]': String(Math.round(amount * 100)),
      'line_items[0][price_data][product_data][name]': `${settings.center_name}: ${description}`.slice(0, 250),
    });
    if (user.email) form.set('customer_email', user.email);
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    const session = await res.json();
    if (!res.ok) {
      await sb.from('payments').update({ status: 'fallido' }).eq('id', pay.id);
      return json({ error: session?.error?.message ?? 'Stripe ha rechazado el pago' }, 502);
    }
    await sb.from('payments').update({ stripe_session_id: session.id }).eq('id', pay.id);
    return json({ url: session.url });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
