// Recibe la confirmación de pago de Stripe y la aplica (cita pagada, bono pagado o bono nuevo).
// Necesita el secreto STRIPE_WEBHOOK_SECRET (empieza por whsec_). Se comprueba la firma de Stripe.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const enc = new TextEncoder();
async function hmacHex(secret: string, payload: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!secret) return new Response('Webhook no configurado', { status: 503 });
  const raw = await req.text();
  const header = req.headers.get('stripe-signature') ?? '';
  const parts = header.split(',').map((p) => p.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length) return new Response('Sin firma', { status: 400 });
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return new Response('Firma caducada', { status: 400 });
  const expected = await hmacHex(secret, `${t}.${raw}`);
  if (!sigs.some((s) => safeEqual(s, expected))) return new Response('Firma no válida', { status: 400 });

  const event = JSON.parse(raw);
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    return new Response('ignorado', { status: 200 });
  }
  const session = event.data.object;
  if (session.payment_status !== 'paid') return new Response('pendiente', { status: 200 });
  const paymentId = session.metadata?.payment_id;
  if (!paymentId) return new Response('sin referencia', { status: 200 });

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.rpc('apply_payment', { p_payment: paymentId, p_amount_cents: session.amount_total });
  if (error) return new Response(error.message, { status: 500 }); // Stripe reintentará
  return new Response(String(data), { status: 200 });
});
