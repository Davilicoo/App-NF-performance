# NF Performance: app del centro deportivo

Una aplicación web para gestionar los clientes, los planes, el horario de entrenos, las citas de quiromasaje y presoterapia, los bonos, la lista de espera, los avisos, el pago online y el mural de noticias.

- **Frontend**: HTML, CSS y JavaScript sin compilación (`index.html`, `styles.css`, `app.js`). Se publica tal cual en Netlify o en cualquier hosting estático.
- **Servidor**: Supabase (proyecto `nf-performance`, región Londres). Incluye la base de datos, el login con email y contraseña, las reglas de negocio y las funciones del servidor.
- **Pagos**: Stripe Checkout (tarjeta, Apple Pay y Google Pay). Está **desactivado** hasta que configures tus claves.

## Puesta en marcha (lo que tienes que hacer tú)

### 1. Publicar la web
Sube la carpeta a Netlify (arrastrando la carpeta en app.netlify.com o conectando este repositorio; no hace falta ningún comando de compilación). Apunta la dirección que te dé, por ejemplo `https://nf-performance.netlify.app`.

### 2. Crear tu cuenta de administración
Al abrir la app por primera vez aparece **«Puesta en marcha»**. Para crear la cuenta de administración hace falta el **código de puesta en marcha** que te di por el chat (no está guardado en el repositorio). El código solo sirve una vez: después ya no se pueden crear más cuentas así. Las demás las das de alta tú desde *Usuarios*.

### 3. Ajustes en Supabase (supabase.com → proyecto nf-performance)
- **Authentication → URL Configuration → Site URL**: pon la dirección de Netlify. Sin esto, el enlace de «He olvidado mi contraseña» llevará a una dirección que no existe.
- **Authentication → Sign In / Providers → desactiva «Allow new users to sign up»**. Así solo tú das de alta cuentas. Aunque alguien se registrara por su cuenta, no vería nada, pero es mejor cerrarlo.
- Los emails de recuperación de contraseña salen del servidor de correo de prueba de Supabase, que tiene un **límite muy bajo (unos pocos por hora)**. Si no llegan, puedes cambiar la contraseña del cliente desde *Usuarios → Editar*.

### 4. Pago online con Stripe (opcional)
1. Crea una cuenta en stripe.com y actívala (te pedirán datos fiscales y bancarios).
2. En Stripe → *Developers → API keys*, copia la **Secret key** (`sk_live_…`, o `sk_test_…` para hacer pruebas).
3. En Stripe → *Developers → Webhooks → Add endpoint*:
   - URL: `https://rtkyjmtxevzxcvugcxoo.supabase.co/functions/v1/stripe-webhook`
   - Eventos: `checkout.session.completed` y `checkout.session.async_payment_succeeded`
   - Copia el **Signing secret** (`whsec_…`).
4. En Supabase → *Edge Functions → Secrets*, añade:
   - `STRIPE_SECRET_KEY` = la secret key
   - `STRIPE_WEBHOOK_SECRET` = el signing secret
   - `SITE_URL` = la dirección de Netlify
5. En la app: *Ajustes → «Activar pago online»*.

Prueba primero con claves `sk_test_` y la tarjeta 4242 4242 4242 4242. **Las devoluciones se hacen desde el panel de Stripe**; la app no las gestiona.

## Qué hace

### Administración
En el móvil: barra inferior **Panel · Horario · Clientes · Citas · Más** (*Más* abre Monitores, Bonos, Noticias, Ajustes y Mi cuenta).

| Sección | Qué permite |
|---|---|
| **Panel** | Las sesiones y citas de hoy, lo pendiente de cobro y los primeros pasos si falta configurar algo. |
| **Horario** | La semana con todas las sesiones. Al pulsar una se cambian el monitor, las plazas y la hora, se marca como **Gratuita** o **Cerrada**, y se apunta o se quita a clientes (con la lista de espera visible). También hay sesiones puntuales y un **horario semanal fijo**. |
| **Usuarios** | Alta con email y contraseña inicial, plan, **horas fijas**, baja, cambio de contraseña o email, y venta de bonos. |
| **Monitores** | Nombre, especialidad y **foto**, que aparece en cada clase. |
| **Citas** | Quiromasaje y presoterapia: próximas, pendientes de cobro y pasadas. |
| **Bonos** | Tipos de bono y bonos vendidos, con su estado de pago. |
| **Noticias** | El mural, con imagen opcional y noticias fijadas. |
| **Ajustes** | Horario del centro, antelación para cancelar, planes, servicios y precios, y la activación del pago online. |

### Clientes
En el móvil, el menú es una barra inferior con cinco botones: **Inicio · Reservar · Citas · Mi agenda · Perfil** (en *Perfil* están los bonos, las noticias, los avisos, la contraseña y cerrar sesión). En el ordenador, pestañas arriba.

- **Reservar** respetando el cupo semanal; si se pasan, pueden gastar un bono de sesiones.
- **Lista de espera**: si una clase está completa, se apuntan. Cuando se libera una plaza, el servidor **apunta automáticamente** al primero de la lista (si le quedan sesiones en el plan) y le avisa.
- **Horas fijas**: se reservan solas cada semana. Se pueden **desbloquear** (la plaza pasa a la lista de espera o queda libre) y volver a bloquear.
- **Citas** de quiromasaje y presoterapia, pagando con bono, en el centro o con tarjeta.
- **Entreno personal** (planes con esa opción, como Premium) en horas sin clase programada.
- **Avisos dentro de la app** (la campanita): recordatorio 24 h antes, plaza conseguida desde la lista de espera, sesión cancelada o cerrada, cambio de horario, bono nuevo y pago recibido.
- **Comprar bonos** y **pagar citas** online (si está activado).
- **Cambiar su contraseña**: en el móvil, en *Perfil* (barra inferior); en el ordenador, en *Mi cuenta* (su nombre arriba a la derecha).

## Instalar la app (móvil y PC)
La app se puede instalar como una «app web» (PWA), sin pasar por la App Store ni Google Play:
- **Android y PC (Chrome o Edge):** en *Inicio* aparece el aviso «Instala la app de NF» con el botón **Instalar**. También está en *Perfil* (móvil) o en *Mi cuenta* (ordenador).
- **iPhone/iPad:** solo desde **Safari**: botón *Compartir* → «Añadir a pantalla de inicio». La app muestra estos pasos al pulsar «Cómo instalar».

Necesita internet para reservar y se actualiza sola. Archivos: `manifest.webmanifest`, `sw.js` (primero intenta la red; la copia guardada solo se usa sin conexión y nunca guarda datos de Supabase) e iconos en `assets/`.

## Seguridad
Todas las reglas se comprueban **en el servidor** (`supabase/migrations/002_logic.sql`), no en el navegador:
- Los clientes **no pueden escribir** directamente en reservas, citas, bonos ni lista de espera; solo pueden usar las funciones que validan cupo, plazas, horario y permisos.
- Cada cliente solo puede leer **sus** datos (reservas, citas, bonos y avisos). No ve nombres de otros clientes.
- Los importes de los pagos se calculan en el servidor y el aviso de Stripe se verifica con firma.

Lo he probado intentando saltarme las reglas desde el navegador con una cuenta de cliente: no pudo reservar a mano, ni cambiar sus bonos, ni hacerse administradora, ni ver otros clientes.

## Estructura
```
index.html, styles.css, app.js   interfaz
config.js                        dirección y clave pública de Supabase
vendor/supabase-2.49.4.js        librería de Supabase (incluida para no depender de un CDN)
supabase/migrations/             base de datos, reglas, seguridad, tareas periódicas y pagos
supabase/functions/              admin-users (cuentas), create-checkout y stripe-webhook (Stripe)
```
Cada 30 minutos una tarea del servidor genera las próximas 3 semanas de sesiones (con las horas fijas ya reservadas) y crea los recordatorios.

## Limitaciones conocidas
- **Recordatorios solo dentro de la app**: si el cliente no abre la app, no se entera. No hay email, WhatsApp ni notificaciones push al móvil.
- **Plan gratuito de Supabase**: el proyecto **se pausa tras 7 días sin actividad** (se reactiva desde el panel). No incluye copias de seguridad descargables. Con clientes reales, conviene pasar al plan Pro (unos 25 $/mes; compruébalo en supabase.com/pricing).
- **Las fotos se guardan dentro de la base de datos**, reducidas. Con muchas noticias con imagen, la app tardará más en cargar; si llega a pasar, habría que moverlas a Supabase Storage.
- **Las devoluciones** de pagos online se hacen a mano en Stripe, y la cita o el bono se ajustan a mano en la app.
- La lista de espera apunta automáticamente solo a quien aún tiene sesiones en su plan esa semana. A quien no le quedan, solo le avisa (para no gastarle un bono sin preguntar).

## Supuestos (revisar)
- **Platino = 2 sesiones/semana** (el plan más bajo), tal como venía en la descripción.
- **Premium = ilimitado + entreno personal.**
- Quiromasaje de 60 min y presoterapia de 30 min, con **una cabina por servicio**.
- Se puede cancelar hasta **2 h antes** (configurable).
