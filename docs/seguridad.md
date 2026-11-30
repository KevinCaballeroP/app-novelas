# Seguridad de App Novelas

## Resumen

- **Sesiones en el servidor.** El login crea un token aleatorio de 32 bytes.
  - El navegador lo guarda en una cookie con estos atributos:
    - `HttpOnly`;
    - `SameSite=Lax`;
    - en producción, `Secure` y el prefijo `__Host-`.
  - MongoDB guarda solo su hash SHA-256 (colección `sessions`).
  - La sesión caduca tras 7 días sin uso y como máximo 30 días después del login.
  - Cada usuario puede tener 10 sesiones a la vez como máximo.
- **`withAuth`** (`lib/auth/guard.js`) protege todas las rutas que modifican datos. En cada petición:
  1. **comprobación de origen** (CSRF) en POST, PUT, PATCH y DELETE;
  2. **sesión válida** (si no, 401);
  3. **permisos de dueño** (si no, 403);
  4. **error genérico** con `requestId` si algo falla dentro de la ruta.
- **Permisos.** Cada usuario gestiona solo sus novelas y mangas (`author` = usuario de la sesión). No hay superadministrador.
- **Lecturas públicas** (portada, novela, capítulos, mangas): siguen abiertas, pero sin el usuario de acceso. En su lugar se muestra `authorName`, el nombre público que el autor elige en el panel. Si no lo ha elegido, no se muestra autor.
- **Registro público cerrado.** Las cuentas se crean con `scripts/accounts.mjs`.

## Inventario de rutas

| Ruta | GET | Escritura |
|---|---|---|
| `/api/novels`, `/api/novels/[id]` | pública, sin `author` | `withAuth` + dueño + validación + versión (409) |
| `/api/novels/[id]/chapters*` | pública | — |
| `/api/mangas`, `/api/mangas/[id]`, `/api/mangas/[id]/pages` | pública, sin `author` | `withAuth` + dueño + comprobación de claves y tamaño |
| `/api/admin/content` | `withAuth` (solo contenido propio) | — |
| `/api/auth/me` | `withAuth` | PATCH `withAuth` (nombre público) |
| `/api/auth/logout` | — | `withAuth` |
| `/api/login` | — | pública con origen, validación y límite de intentos |
| `/api/register` | — | **siempre 403** |
| `/api/upload`, `/api/upload-video` | — | `withAuth` + tipo y tamaño |
| `/api/ai/*`, `/api/manga/*`, `/api/publish/*`, `/api/autor/*` | — | `withAuth` (lógica interna sin cambios) |

La prueba `tests/routeInventory.test.js` falla si una ruta nueva exporta POST, PUT, PATCH o DELETE sin `withAuth`.

## Protección de las novelas

- `PUT /api/novels/[id]`:
  - solo aplica `$set` con campos de la lista blanca: `title`, `description`, `cover`, `genres`, `publishedYear` y `chapters`;
  - rechaza claves con `$` o `.`, y un documento de más de 15 MB.
- **Versión (`expectedUpdatedAt`).**
  - El admin envía la fecha `updatedAt` de la versión que cargó.
  - Si la novela cambió desde entonces, responde **409** y no sobrescribe nada.
- **Capítulos.** Un guardado que reduce el número de capítulos exige `confirmChapterRemoval: true`. El admin lo envía solo después de que el usuario confirme un aviso.
- **Texto.** El texto de los capítulos se guarda exactamente como llega.

## Medios (generación de vídeo y voz)

`lib/safeMedia.js` define qué orígenes se aceptan en cada flujo real de la aplicación:

| Flujo | Orígenes permitidos |
|---|---|
| Imágenes de paneles y vídeos manuales | `https://res.cloudinary.com/<CLOUDINARY_CLOUD_NAME>/…` y `data:` de imagen o vídeo con tamaño máximo (imagen 20 MB, vídeo 200 MB) |
| Audio generado | `AI_SERVER_URL/static/…` (por defecto `http://localhost:8000`). Viene siempre de la respuesta de FastAPI, nunca del navegador |

Además:
- cada redirección se valida de nuevo (máximo 3);
- tras resolver el DNS se rechazan las direcciones internas;
- se comprueba el `Content-Type` y se corta la descarga si supera el tamaño máximo;
- los errores de política no se reintentan.

En noviembre de 2026 las 1.441 URL de medios guardadas eran todas de la cuenta propia de Cloudinary.

## Límite de intentos de login

| Clave | Fallos | Bloqueo |
|---|---|---|
| usuario + IP | 5 en 15 min | 15 min |
| IP | 20 en 15 min | 1 h |

- Las claves son hashes: no se guarda ni el usuario ni la IP en claro.
- Si el usuario no existe, la respuesta tarda lo mismo y el mensaje es idéntico.
- La IP sale de `x-forwarded-for`. Vercel sobrescribe esa cabecera; en otro alojamiento habría que revisar que el proxy también lo haga.

## Registro de eventos (`securityevents`, se borran solos a los 180 días)

- **Eventos que se guardan:**
  - `login_ok`, `login_fail`, `login_locked`;
  - `logout`, `logout_all`, `session_expired`;
  - `forbidden`, `conflict`;
  - `content_created`, `content_deleted`;
  - `profile_updated`.
- **Campos de cada evento:** tipo, usuario (null si no existe), IP recortada a /24 o /48, navegador, método, ruta, código de respuesta, `requestId` y un detalle breve.
- **Nunca se guardan** contraseñas, tokens, cookies ni cuerpos de petición.
- **Rechazos anónimos** (sin sesión, origen ajeno, registro): solo van al log del servidor, para que nadie pueda llenar la base de datos.

## Procedimientos

Todos los scripts piden `--target test` o `--target prod`. Con `prod`, antes de escribir piden que escribas `SI`. Nunca muestran la URI ni las credenciales.

**Migración de autenticación** (crea las colecciones `sessions`, `loginattempts` y `securityevents` con sus índices únicos y TTL; no toca ninguna otra):

```
npm run migrate:auth -- status --target prod
npm run migrate:auth -- up --target prod
npm run migrate:auth -- down --target prod --confirm   # reversión: borra solo esas 3 colecciones (cierra todas las sesiones)
```

La aplicación funciona aunque la migración no se haya aplicado: las colecciones se crean con el primer login. Sin la migración no hay borrado automático (TTL) ni índice único del token, así que hay que aplicarla antes o justo después de publicar.

**Cuentas:**

```
npm run accounts -- create autor@ejemplo.com --target prod     # pide la contraseña oculta (10–72 bytes)
npm run accounts -- revoke-sessions autor@ejemplo.com --target prod
npm run accounts -- unlock autor@ejemplo.com --target prod
npm run accounts -- list --target prod
```

**Volver atrás tras publicar:**
1. Restaura el despliegue anterior en Vercel.
2. Los datos de `users`, `novels` y `mangas` no cambian de formato.
3. El único campo nuevo es el opcional `users.displayName`, que la versión anterior ignora.

## Variables de entorno

- **Plantilla:** `.env.example` lista los nombres de las variables, sin valores.
- **Sin secretos nuevos:** la seguridad no necesita ningún secreto nuevo.
- **Pendiente de revisar por el propietario:**
  - `NEXT_PUBLIC_ADMIN_PASS` y `ADMIN_PASS` (en `.env`) no se usan en ningún archivo. Conviene borrarlas de `.env` y de Vercel. Si esa contraseña se usa en algún otro sitio, cámbiala.
  - `PENAI_API_KEY` tampoco se usa.

## Incidencias pendientes (fuera de esta etapa)

1. **`/api/autor/train`:** sigue rota (`connectToDB` sin definir, y `samples` y `styleJson` sin declarar). Ahora está protegida con `withAuth`; su lógica no se ha tocado.
2. **`/api/mangas/[id]/pages`:** usa `CLOUD_NAME`, `CLOUD_API_KEY` y `CLOUD_SECRET`, que no existen en `.env`. Las demás rutas usan `CLOUDINARY_*`.
3. **`GET /api/mangas`:** devuelve también los mangas en borrador (`visibility: "draft"`).
4. **Mensajes de error:** las rutas de IA, manga y vídeo siguen devolviendo `error.message` a usuarios autenticados.
5. **Página de login:** consulta `/api/auth/me` para detectar una sesión existente; sin sesión, el navegador muestra un 401 en la consola (es esperado).
