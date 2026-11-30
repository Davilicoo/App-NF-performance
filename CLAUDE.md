# Instrucciones para Claude

- Responde siempre en castellano (español de España), también en los mensajes de commit, comentarios del código y documentación.
- Cuando se pida opinión, no dar la razón por defecto: explicar primero qué fallaría y por qué, y decir claramente cuando no hay datos para afirmar algo.

# Proyecto
App de gestión del centro deportivo NF Performance. Ver `README.md`.
- Frontend sin compilación: `index.html`, `styles.css`, `app.js`, `config.js`.
- Servidor Supabase (proyecto `nf-performance`): `supabase/migrations/` y `supabase/functions/`.
- Las reglas de negocio se comprueban en el servidor (`supabase/migrations/002_logic.sql`); el navegador solo muestra.
- Identidad visual: negro, oro y crema; tipografía Jost (incluida en `assets/fonts/`).
