# Prueba manual del login y el administrador con tus cuentas

Esta guía es para probar en **local**, con tus cuentas reales, antes de autorizar el despliegue.

**Aviso:** tu servidor local usa la base de **producción** (`MONGODB_URI` de `.env`). Al iniciar sesión se crean documentos en las colecciones nuevas `sessions`, `securityevents` y, si fallas la contraseña, `loginattempts`:
- no modifican tus usuarios, novelas ni mangas;
- se crean sin índices TTL mientras no se ejecute `migrate:auth`;
- se pueden borrar con `npm run migrate:auth -- down --target prod --confirm`.

Si prefieres que la prueba no cree nada en producción, no sigas esta guía todavía y dímelo.

Durante la prueba:
- **No edites ni borres contenido real**, salvo que quieras hacerlo de verdad: los guardados son reales.
- **Para probar el guardado,** basta con abrir una novela y guardarla sin cambios.

## 1. Preparación

```
git switch feature/lector-importacion
npm run build
npm run start
```

Abre `http://localhost:3000`. Con `npm run start`, la cookie se comporta como en producción (`Secure` y prefijo `__Host-`), y Chrome, Edge y Firefox la aceptan en `localhost`.

## 2. Lista de comprobación

| # | Paso | Resultado esperado |
|---|---|---|
| 1 | Abre `/admin` sin haber iniciado sesión | Te lleva a `/login`. No aparece "Regístrate". |
| 2 | Escribe una contraseña incorrecta | "Usuario o contraseña incorrectos". |
| 3 | Inicia sesión con tu usuario y tu contraseña de siempre | Entras en el panel. Arriba aparece "Sesión: tu usuario". |
| 4 | Revisa las listas de novelas y mangas | Solo aparecen los tuyos, como antes. |
| 5 | Herramientas del navegador (F12) → Application/Almacenamiento → Cookies | `__Host-spt_session` marcada como HttpOnly, Secure y SameSite=Lax. En la consola, `document.cookie` no la muestra. |
| 6 | Abre una novela y pulsa **Actualizar** sin cambiar nada | "Novela guardada". |
| 7 | Abre la misma novela en dos pestañas; guarda en la primera y luego en la segunda | La segunda muestra "La novela cambió desde que la abriste…" y no sobrescribe nada. |
| 8 | Abre una novela, pulsa **- Quitar** y luego **Actualizar** | Aparece un aviso que pide confirmar la eliminación. **Pulsa Cancelar** para no perder el capítulo. |
| 9 | Escribe un **Nombre público de autor** y pulsa **Guardar nombre** | "Nombre público guardado". En `/novel/<id>` aparece "Por <tu nombre>" y ya no tu correo. |
| 10 | En la portada, revisa la lista de mangas | Ya no aparece tu correo. |
| 11 | Usa una función de IA o de subida que utilices a menudo (subir portada, generar capítulo, storyboard o vídeo) | Funciona como antes. |
| 12 | Pulsa **Cerrar sesión** y vuelve a `/admin` | Te lleva a `/login`. |
| 13 | Inicia sesión con las otras cuentas | Cada una ve solo su contenido. |
| 14 | Opcional: 5 contraseñas incorrectas seguidas con la misma cuenta | El 6.º intento responde "Demasiados intentos…". Para desbloquear: `npm run accounts -- unlock <usuario> --target prod`, o esperar 15 minutos. |

Si algo no coincide, anota el número de paso y el mensaje. Si la API devolvió un `requestId`, dímelo también: con él se localiza el error en el log del servidor.

## 3. Generación de vídeo y voz

Las descargas solo aceptan:
- **Imágenes y vídeos:** tu cuenta de Cloudinary (`CLOUDINARY_CLOUD_NAME`) o imágenes y vídeos `data:` con tamaño limitado.
- **Audio:** el servidor FastAPI (`AI_SERVER_URL`, por defecto `http://localhost:8000`), solo bajo `/static/`.

Si usas FastAPI en otra dirección o puerto, añade `AI_SERVER_URL` a `.env.local`. Si un vídeo falla con "Origen de medio no permitido", envíame el mensaje.

## 4. Al terminar

- Detén el servidor con Ctrl+C.
- Nada se publica: no hay push ni despliegue.
- La migración de producción (`npm run migrate:auth -- up --target prod`) queda pendiente de tu autorización.
