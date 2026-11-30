# Importar capítulos desde ChatGPT (M1)

**Admin → «📥 Importar capítulos desde archivo»** (`/admin/importar`)

## Cómo funciona

1. **Elige la novela de destino.** Los capítulos se añaden **al final**; los existentes no cambian de posición, título ni texto.
2. **Sube el archivo** (`.md`, `.txt` o `.json`) o pega el texto. El análisis se hace en el navegador y **no guarda nada**.
3. **Revisa el resultado:**
   - **Detección:** capítulos detectados, números, prólogos, epílogos y especiales.
   - **Avisos:** huecos, duplicados, capítulos cortados y frases de ChatGPT.
   - **Texto:** el de cada capítulo, original o como en el lector.
4. **Marca qué capítulos importar.** Por defecto se marcan los válidos.
   - Un capítulo cuyo **número ya existe** o cuyo **texto es idéntico** a uno existente no se puede importar: nunca se sobrescribe nada.
   - De dos capítulos con el mismo número en el archivo, solo puedes elegir uno.
5. **Elige cómo quedan:**
   - **📝 Borrador** (opción por defecto): no se ven en la web.
   - **✅ Publicados**: visibles al confirmar.
6. **Si hay avisos** (hueco en la numeración, texto posiblemente cortado…), marca «He revisado los avisos».
7. **Pulsa Importar y confirma.**
   - El servidor vuelve a analizar el archivo y añade todos los capítulos en **una sola operación**: o se añaden todos o ninguno.
   - Si la conexión falla, puedes reintentar: la misma importación nunca se duplica.
8. **Publica** desde el historial de la pantalla de importación («Publicar N») o desde el editor de la novela (botón «Publicar» de cada borrador, o «Publicar todos los borradores»).
9. **Deshacer** solo está disponible mientras sea seguro:
   - los capítulos importados siguen siendo los últimos;
   - siguen en borrador;
   - no se han editado.

   Al deshacer, se guarda una copia de lo retirado en el historial.

## Lectura y URL

- **Borradores:** no aparecen en la portada, en la página de la novela, en el índice ni en el lector. Abrir su URL da 404.
- **URL estables:** cada capítulo conserva su posición real en la URL (`/novel/<id>/<posición>`). Ocultar o publicar borradores no cambia la URL de ningún otro capítulo, así que el progreso de lectura guardado sigue siendo válido.
- **Numeración visible:** el lector muestra «N / total» contando solo los publicados. «Anterior» y «Siguiente» se saltan los borradores.

## Límites

- **Por importación:** hasta **4 MB de archivo**, unos 150 capítulos de tamaño habitual. Si es más grande, divídelo en partes.
- **Por novela:** **15,5 MB** como máximo (MongoDB admite 16 MB por documento). Se comprueba con el tamaño BSON real antes de guardar. Al ritmo actual (unos 23 KB por capítulo) caben unos 650 capítulos; antes de llegar ahí se hará la migración a la colección `chapters`, ya aprobada en el diseño.

## Antes de la primera importación REAL (producción)

> ⚠️ **Importante.** La versión publicada hoy en Vercel **no conoce los borradores**.
> - Si importas en la base de producción mientras esa versión sigue activa, los borradores **serían visibles** en la web.
> - Si alguien guarda la novela desde el admin antiguo, perderían su estado y se publicarían.
>
> **Las importaciones reales solo deben hacerse después de desplegar esta versión.**

**Vista previa de Vercel aislada.** En vista previa (`VERCEL_ENV=preview`) la app solo usa `MONGODB_URI_PREVIEW`:
- si falta, o si apunta a la misma base que `MONGODB_URI`, no se conecta (`lib/dbTarget.js`);
- así, una vista previa nunca escribe en producción, aunque `MONGODB_URI` esté compartida entre entornos.

**Prueba en seco con un archivo real**, en la base de pruebas: `node scripts/dry-run-import.mjs <archivo> --existing 20`. Crea una novela ficticia con los 20 primeros capítulos del archivo, importa el resto, comprueba duplicados, borradores, publicación, lectura, navegación y guardado del admin, y lo borra todo al terminar.

**Pasos recomendados:**

1. **Prueba en seco, sin tocar producción.** Con la base de pruebas (`docs/base-de-pruebas.md`):
   ```
   docker start app-novelas-mongo-test
   npm run dev:test
   ```
   - Crea una cuenta de prueba: `npm run accounts -- create prueba@example.test --target test`.
   - Crea una novela ficticia en `http://localhost:3100/admin`.
   - Importa en ella tu archivo real de ChatGPT.
   - Comprueba los capítulos detectados, los avisos y la lectura.
2. **Autoriza el despliegue de esta rama.** Mejor primero en una URL de vista previa de Vercel.
3. **Aplica las migraciones aditivas en producción** (las ejecutas tú o me lo autorizas):
   ```
   npm run migrate:auth -- up --target prod
   npm run migrate:imports -- up --target prod
   ```
4. **Primera importación real:**
   - en la novela real, **como borrador**;
   - revisa los capítulos en el editor;
   - publícalos y ábrelos en el lector.
5. **Si algo no te convence:** «Deshacer» mientras sigan en borrador.

## Cómo pedir el archivo a ChatGPT

En la pantalla de importación, **«Copiar instrucciones para ChatGPT»**:

- Le pide el texto **completo y literal**, en el formato documentado, en partes de hasta 5 capítulos si hace falta.
- Si ChatGPT no puede recuperar un capítulo antiguo, debe escribir `<!-- falta: capitulo N -->` en lugar de inventarlo. La app lo avisa.

## Pruebas

| Comando | Qué hace |
|---|---|
| `npm test` | Unitarias, sin base de datos |
| `npm run dev:test` + `npm run test:integration-import` | Integración con la base de pruebas: importa 1, 10, 30 y 50 capítulos y prueba duplicados, avisos, borradores, publicación, navegación, guardado del admin, deshacer, límite BSON, permisos y CSRF |
| `node scripts/analyze-file.mjs <archivo>` | Analiza un archivo desde la terminal, sin guardar nada |
