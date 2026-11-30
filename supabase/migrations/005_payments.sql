-- Aplica un pago confirmado por Stripe. Solo lo puede llamar el servidor (service_role) desde la función stripe-webhook.
create function apply_payment(p_payment uuid, p_amount_cents int) returns text
language plpgsql security definer set search_path = public as $$
declare p payments; t bono_types;
begin
  select * into p from payments where id = p_payment for update;
  if not found then return 'no_encontrado'; end if;
  if p.status = 'pagado' then return 'ya_pagado'; end if;
  if round(p.amount * 100) <> p_amount_cents then
    update payments set status = 'fallido' where id = p.id;
    return 'importe_distinto';
  end if;
  update payments set status = 'pagado', paid_at = now() where id = p.id;
  if p.kind = 'appointment' then
    update appointments set paid = true where id = p.ref_id;
    perform notify(p.user_id, 'Pago recibido', format('Hemos recibido %s € de tu cita. ¡Gracias!', p.amount));
  elsif p.kind = 'user_bono' then
    update user_bonos set paid = true where id = p.ref_id;
    perform notify(p.user_id, 'Pago recibido', format('Hemos recibido %s € de tu bono. ¡Gracias!', p.amount));
  else
    select * into t from bono_types where id = p.ref_id;
    if not found then raise exception 'El tipo de bono ya no existe'; end if;
    insert into user_bonos (user_id, bono_type_id, name, scope, total, remaining, price, paid, purchased_at, expires_at)
    values (p.user_id, t.id, t.name, t.scope, t.uses, t.uses, p.amount, true, local_today(),
            case when t.validity_days is null then null else local_today() + t.validity_days end);
    perform notify(p.user_id, 'Bono comprado', format('Ya tienes tu %s (%s usos).', t.name, t.uses));
  end if;
  return 'ok';
end $$;
revoke execute on function apply_payment(uuid, int) from public, anon, authenticated;
grant execute on function apply_payment(uuid, int) to service_role;
