# NF Performance: app del centro deportivo

Una aplicación web para gestionar los clientes, los planes, el horario de entrenos, las citas de quiromasaje y presoterapia, los bonos y el mural de noticias.

> **Estado: prototipo funcional.** Todo funciona, pero los datos se guardan **solo en el navegador** donde se usa (localStorage).
> Lo que haga la administradora en su ordenador **no lo verán** los clientes en sus móviles hasta conectar un servidor (ver «Próximos pasos»).

## Cómo abrirla

No necesita instalación. Desde esta carpeta:

```bash
python3 -m http.server 8000
# y abrir http://localhost:8000
```

También se puede subir tal cual a Netlify, GitHub Pages o cualquier hosting estático.

**Logo:** pon el archivo del logo en `assets/logo.png`. Mientras no esté, se muestra «NF». Para usar el color de la marca, cambia `--brand` al principio de `styles.css`.

## Qué hace

### Administración
| Sección | Qué permite |
|---|---|
| **Panel** | Las sesiones y citas de hoy con los asistentes, y lo pendiente de cobro. |
| **Horario** | La semana con todas las sesiones. Al pulsar una se cambian el monitor, las plazas y la hora, se marca como **Gratuita** (no gasta sesión del plan) o **Cerrada** (no se puede reservar), y se apunta o se quita a clientes. También hay sesiones puntuales y un **horario semanal fijo** que se repite cada semana. |
| **Usuarios** | Alta, baja y edición: plan, **horas fijas** (se le reservan solas cada semana), notas y bonos vendidos. |
| **Monitores** | Nombre, especialidad y **foto**, que aparece en cada clase que imparte. |
| **Citas** | Quiromasaje y presoterapia: próximas, pendientes de cobro y pasadas. Botón para marcar como cobrada. |
| **Bonos** | Tipos de bono (de quiromasaje, de presoterapia o de sesiones extra de entreno) y los bonos vendidos. |
| **Noticias** | El mural: noticias con imagen opcional y la opción de fijarlas arriba. |
| **Ajustes** | El horario del centro, los días de apertura, la antelación mínima para cancelar, los planes, los servicios y precios, y la copia de seguridad (descargar/restaurar). |

### Clientes
- **Inicio**: su plan, las sesiones usadas esta semana, sus próximas reservas y el mural.
- **Reservar**: la semana con la foto del monitor y las plazas libres. Se respeta el cupo semanal del plan; si se pasa, se ofrece gastar un bono de sesiones extra.
- **Mis reservas**: las horas fijas se pueden **desbloquear** (la plaza queda libre para otra persona y recuperan esa sesión para otro día de la semana) y **volver a bloquear** si sigue habiendo sitio.
- **Quiromasaje y presoterapia**: elegir el día y un hueco libre. Se paga en el centro o con un bono.
- **Entreno personal** (solo en planes con esa opción, como Premium): reservar cualquier hora libre del horario del centro donde no haya una clase programada.
- **Mis bonos** y **Noticias**.

### Planes por defecto
| Plan | Sesiones/semana |
|---|---|
| Platino | 2 |
| Bronce | 3 |
| Plata | 4 |
| Oro | Ilimitado |
| Premium | Ilimitado + entreno personal |

Todo esto se puede editar en **Ajustes → Planes**.

## Supuestos que he tomado (revisar)
- **Platino es el plan más bajo (2 sesiones).** Así venía en la descripción, pero normalmente platino suena a «el mejor plan». Si es una errata, se cambia en Ajustes.
- **Premium**: no se especificó cuántas sesiones tiene; lo he puesto ilimitado.
- **Duraciones**: 60 min el quiromasaje y 30 min la presoterapia. Se supone **una cabina por servicio**, así que no puede haber dos quiromasajes a la vez.
- **«Cerrada»** se interpreta como «no se puede reservar». Al cerrar una sesión se anulan sus reservas y se devuelven los bonos.
- **Bonos y precios de ejemplo** (5 quiromasajes 160 €, 10 presoterapias 130 €, 4 sesiones extra 40 €): **son inventados**, hay que cambiarlos.
- Se puede cancelar hasta **2 h antes** (configurable).
- Las sesiones pagadas con bono y las gratuitas **no cuentan** para el cupo semanal.

## Limitaciones actuales (importante)
1. **No hay servidor ni base de datos**: cada navegador tiene sus propios datos. No sirve todavía para que los clientes reserven desde su móvil.
2. **No hay contraseñas**: en la pantalla de entrada se elige el usuario (modo demostración).
3. **No hay pagos online** ni avisos por email/WhatsApp.
4. **No hay lista de espera** cuando una clase está completa.
5. Las fotos se guardan dentro de los datos del navegador, que tiene un límite de unos 5 MB. Se reducen al subirlas, pero muchas noticias con imagen pueden llenarlo.

## Próximos pasos recomendados
1. Conectar a **Supabase** (base de datos y login con email) y publicar en Netlify. La lógica de negocio está separada en `app.js` (secciones «REGLAS») para poder moverla.
2. Las reglas de reserva (cupo, plazas) deben comprobarse **en el servidor**, no solo en el navegador. Si no, un cliente con conocimientos podría saltárselas.
3. Recordatorios automáticos y lista de espera.
