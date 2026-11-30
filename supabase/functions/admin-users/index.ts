// Gestión de cuentas de acceso (necesita la clave de servicio, por eso no se hace desde el navegador).
// Acciones: bootstrap (crear la primera administradora; exige el código guardado en app_secrets), create, set-password, set-email, delete.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function translate(msg: string) {
  if (/already (been )?registered|already exists/i.test(msg)) return 'Ya existe una cuenta con ese email';
  if (/password/i.test(msg)) return 'La contraseña no es válida (mínimo 8 caracteres)';
  return msg;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const body = await req.json();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const name = String(body.name ?? '').trim();

    if (body.action === 'bootstrap') {
      const { data: admins } = await sb.from('profiles').select('id').eq('role', 'admin').limit(1);
      if (admins?.length) return json({ error: 'Ya existe una cuenta de administración' }, 403);
      const { data: secret } = await sb.from('app_secrets').select('value').eq('key', 'bootstrap_code').maybeSingle();
      const code = String(body.code ?? '').trim().toUpperCase();
      if (!secret?.value || code !== secret.value.toUpperCase()) return json({ error: 'El código de puesta en marcha no es correcto' }, 403);
      if (!EMAIL_RE.test(email) || password.length < 8 || !name) return json({ error: 'Rellena nombre, email y una contraseña de al menos 8 caracteres' }, 400);
      const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) return json({ error: translate(error.message) }, 400);
      const { error: e2 } = await sb.from('profiles').insert({ id: data.user.id, name, email, role: 'admin' });
      if (e2) { await sb.auth.admin.deleteUser(data.user.id); return json({ error: e2.message }, 500); }
      await sb.from('app_secrets').delete().eq('key', 'bootstrap_code'); // un solo uso
      return json({ ok: true });
    }

    // El resto de acciones: solo administración
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await sb.auth.getUser(token);
    if (!auth?.user) return json({ error: 'Tienes que iniciar sesión' }, 401);
    const { data: me } = await sb.from('profiles').select('role, active').eq('id', auth.user.id).maybeSingle();
    if (me?.role !== 'admin' || !me.active) return json({ error: 'Solo la administración puede hacer esto' }, 403);

    const userId = String(body.userId ?? '');
    switch (body.action) {
      case 'create': {
        if (!EMAIL_RE.test(email)) return json({ error: 'El email no es válido' }, 400);
        if (password.length < 8) return json({ error: 'La contraseña debe tener al menos 8 caracteres' }, 400);
        if (!name) return json({ error: 'Falta el nombre' }, 400);
        const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
        if (error) return json({ error: translate(error.message) }, 400);
        const { error: e2 } = await sb.from('profiles').insert({
          id: data.user.id, name, email, phone: String(body.phone ?? ''),
          role: body.role === 'admin' ? 'admin' : 'cliente', plan_id: body.planId || null,
        });
        if (e2) { await sb.auth.admin.deleteUser(data.user.id); return json({ error: e2.message }, 500); }
        return json({ ok: true, id: data.user.id });
      }
      case 'set-password': {
        if (password.length < 8) return json({ error: 'La contraseña debe tener al menos 8 caracteres' }, 400);
        const { error } = await sb.auth.admin.updateUserById(userId, { password });
        if (error) return json({ error: translate(error.message) }, 400);
        return json({ ok: true });
      }
      case 'set-email': {
        if (!EMAIL_RE.test(email)) return json({ error: 'El email no es válido' }, 400);
        const { error } = await sb.auth.admin.updateUserById(userId, { email, email_confirm: true });
        if (error) return json({ error: translate(error.message) }, 400);
        await sb.from('profiles').update({ email }).eq('id', userId);
        return json({ ok: true });
      }
      case 'delete': {
        if (userId === auth.user.id) return json({ error: 'No puedes eliminar tu propia cuenta' }, 400);
        const { error } = await sb.auth.admin.deleteUser(userId);
        if (error) return json({ error: error.message }, 400);
        return json({ ok: true });
      }
      default:
        return json({ error: 'Acción desconocida' }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
