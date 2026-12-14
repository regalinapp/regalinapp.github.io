# Regalín: amigo secreto sin papelitos (v0.2)

Plataforma de amigo secreto con **web en GitHub Pages** y **backend en Supabase**. "Regalín" es un nombre provisional.

| Pieza | Qué hace | Dónde vive |
|---|---|---|
| Web | Pantallas del organizador y de cada participante | `web/` → GitHub Pages |
| Función `regalin` | Recibe cada acción, valida el link y el PIN, sortea | `supabase/functions/regalin/` → Supabase Edge Functions |
| Base de datos | Un registro por sorteo | Tabla `regalin_events` en Supabase |
| Fotos | Fotos de las listas de deseos | Bucket `regalin-fotos` en Supabase Storage |
| Lógica | Reglas del sorteo, permisos, PIN | `supabase/functions/_shared/` (la misma copia la usan la web, la función y el servidor local) |

## Qué hace

- **Crear sorteo** con fecha, presupuesto en soles y un mensaje para el grupo.
- **Invitar por link o WhatsApp.** Cada persona se anota con su nombre, sin crear cuenta.
- **Reglas:** parejas o hermanos que no se regalan entre sí.
- **Sorteo en un solo círculo (A→B→C→…→A):** nadie se saca a sí mismo y no quedan intercambios cerrados de 2.
- **PIN personal de 4 números:** ni quien organiza puede espiar. Tras 5 intentos fallidos se bloquea 15 minutos.
- **Lista de deseos con fotos:** hasta 6 deseos con foto, precio, link de la tienda y "lo que más quiero". También tallas, colores, gustos y lo que mejor no regalar.
- **Revelación animada, preguntas anónimas y panel de avance** para el organizador, sin que vea las parejas.
- **Sorteo directo:** pegas la lista de nombres y se sortea al instante. Mandas **un solo link al grupo**: cada uno toca su nombre, crea un PIN de 4 números y ve a quién le regala. Si alguien toca un nombre ajeno, el dueño lo encuentra con PIN y avisa con "Yo no creé este PIN"; el organizador ve la alerta y puede borrar el PIN y cambiarle el resultado. También puede mandar links personales por WhatsApp.
- **Varios sorteos a la vez** (PonteFit, familia, oficina…) y **"Enviarme mis links"** por WhatsApp, correo o copiar, para no perder el acceso al cambiar de celular.

---

## Estado actual

- Web: https://regalinapp.github.io/ (organización de GitHub `regalinapp`, repositorio `regalinapp.github.io`; se publica sola con cada cambio en `main`).
- Supabase: proyecto `regalin` (código `ermibieutsftvtlippfq`), con la tabla, el bucket y la función `regalin` ya creados.
- La función tiene la verificación de JWT apagada (la valida por dentro) y el secreto `REGALIN_ALLOWED_ORIGIN=https://regalinapp.github.io`.

### Cómo actualizar la función de Supabase

- **Opción rápida:** ejecuta `node build-function.js`, que genera `dist/regalin-function.ts`. En Supabase → Edge Functions → regalin → Code, pega ese archivo y dale a Deploy.
- **Automática:** configura en GitHub el secreto `SUPABASE_ACCESS_TOKEN` y la variable `SUPABASE_PROJECT_REF=ermibieutsftvtlippfq`. Desde ahí, cada cambio en `supabase/functions/` se publica solo.

## Puesta en marcha desde cero (si algún día creas otro proyecto)

### 1. Supabase

1. Crea una cuenta en [supabase.com](https://supabase.com) y un proyecto nuevo. Elige la región más cercana a tus usuarios (para Perú, South America – São Paulo).
2. Ve a **SQL Editor**, pega todo el archivo `supabase/migrations/20261207000000_regalin.sql` y presiona **Run**. Esto crea la tabla y el bucket de fotos.
3. Anota el **código del proyecto** (Project Settings → General → Project ID; ej. `abcdxyz`). La URL de tu proyecto es `https://abcdxyz.supabase.co`.
4. Crea un **Access Token** en supabase.com → Account → Access Tokens. Sirve para que GitHub publique la función.

### 2. GitHub

1. Crea un repositorio llamado `regalin` y sube todo este proyecto a la rama `main`.
   - Con GitHub gratis, GitHub Pages solo funciona si el repositorio es **público**. Ahí no hay claves secretas, así que no hay riesgo, pero cualquiera podría ver el código.
2. **Settings → Pages → Source:** elige **GitHub Actions**.
3. **Settings → Secrets and variables → Actions:**
   - Pestaña **Variables:** crea `SUPABASE_URL` = `https://abcdxyz.supabase.co` y `SUPABASE_PROJECT_REF` = `abcdxyz`.
   - Pestaña **Secrets:** crea `SUPABASE_ACCESS_TOKEN` = el token del paso 1.4.
4. Ve a **Actions** y ejecuta los dos flujos ("Publicar backend" y "Publicar web") con **Run workflow**. Desde ahí, cada cambio que subas a `main` se publica solo.

Tu web queda en `https://TU-USUARIO.github.io/regalin/`.

### 3. Recomendado: restringir quién usa la función

En Supabase → Edge Functions → Secrets, agrega `REGALIN_ALLOWED_ORIGIN` = `https://TU-USUARIO.github.io`. Así solo tu web puede llamar a la función. Si usas dominio propio, agrégalo separado por coma.

---

## Probar en tu computadora (sin Supabase)

Solo necesitas Node.js 18 o más nuevo. No hay paquetes que instalar.

```bash
node server.js      # abre http://localhost:3000
npm test            # 35 pruebas de punta a punta
node build-demo.js  # genera dist/demo.html (demo que funciona sola, sin servidor)
node build-function.js  # genera dist/regalin-function.ts (función en un solo archivo)
```

El servidor local usa la misma lógica que Supabase, pero guarda en la carpeta `data/`.

## Estructura

```
web/                             Página, estilos, app.js y config.js
supabase/functions/_shared/      core.js (reglas del sorteo) y api.js (PIN, límites, guardado)
supabase/functions/regalin/      Función de Supabase (Deno)
supabase/migrations/             SQL: tabla + bucket + seguridad
supabase/config.toml             La función es pública (valida todo por dentro)
.github/workflows/               Publicación automática de la web y de la función
server.js                        Servidor local para pruebas
tests/api.test.js                Pruebas de punta a punta
```

## Seguridad incluida

- La tabla tiene RLS activado y **ninguna política**: el público no puede leerla ni escribirla. Solo la función, con la clave de servicio, la toca.
- Links con códigos aleatorios de 20 caracteres. Las rutas usan `#`, así que el código no viaja al servidor de la web ni queda en sus registros.
- El PIN se guarda como huella HMAC-SHA256 y nunca en claro. Tras 5 intentos fallidos, bloqueo de 15 minutos.
- Fotos: se verifica la firma del archivo, solo JPG, PNG o WebP, máximo 2.5 MB, con nombres aleatorios. El bucket solo permite leer.
- Control de versiones: si muchas personas guardan a la vez, nadie pisa a nadie (probado con 25 a la vez).
- CSP en la página, `no-referrer`, links de tiendas solo `https://` y límite de peticiones por IP.

Límite conocido: quien administra el proyecto de Supabase puede leer las parejas en la base de datos.

## Costos y límites de los planes gratis

- **Supabase Free:** 500 MB de base de datos, 1 GB de fotos y 500 mil llamadas a funciones al mes. Pausa el proyecto tras 1 semana sin actividad; se reactiva desde su panel. El plan Pro (desde US$25 al mes) no se pausa.
- **GitHub Pages gratis:** solo con repositorio público, y GitHub no permite usarlo para un negocio o servicio de pago. Para cobrar, publica la misma carpeta `web/` en otro hosting de páginas fijas, o usa GitHub Pro con repositorio privado. No hay que cambiar código: solo `config.js`.

## Siguientes pasos sugeridos

1. Recordatorios automáticos por WhatsApp o correo ("faltan 3 días").
2. Modo fiesta: pantalla para proyectar y revelar en vivo.
3. Modo empresa: importar la lista desde Excel, grupos por área y logo propio.
4. Historial anual para no repetir parejas.
5. Sugerencias de regalo con IA según la lista y el presupuesto.
