# Configurar la base aislada para la vista previa de Vercel

En la vista previa de Vercel, la app **solo** usa la variable `MONGODB_URI_PREVIEW`:
- si no existe, o si apunta a la misma base que producción, **no se conecta** a nada (`lib/dbTarget.js`);
- `MONGODB_URI` (producción) no se toca.

## 1. Crear la base aislada en MongoDB Atlas

**Opción recomendada: un clúster gratuito aparte.**

1. En [cloud.mongodb.com](https://cloud.mongodb.com), entra en tu organización y elige **New Project**, con el nombre `app-novelas-preview`.
2. **Create** → tipo **M0 (Free)**, con el nombre `preview`.
3. **Database Access** → **Add New Database User**:
   - **Usuario:** `preview-app`.
   - **Contraseña:** pulsa **Autogenerate** y guárdala en tu gestor de contraseñas.
   - **Permisos:** *Specific Privileges* → `readWrite` sobre la base `app_novelas_preview`.
4. **Network Access** → **Add IP Address** → `0.0.0.0/0`.
   - Vercel no tiene IP fija.
   - Al ser un clúster aparte, sin datos de producción, el riesgo queda acotado a esta base.
5. **Connect** → **Drivers** → copia la cadena y **añade el nombre de la base** antes del `?`:
   ```
   mongodb+srv://preview-app:<contraseña>@preview.xxxxx.mongodb.net/app_novelas_preview?retryWrites=true&w=majority
   ```

**Alternativa más rápida:** en tu clúster actual, otra base, `app_novelas_preview`, con un usuario nuevo que solo tenga `readWrite` sobre ella.
- La app la acepta porque es otra base distinta de la de producción.
- Pero comparte el clúster, así que el aislamiento es menor.

## 2. Añadir la variable en Vercel

1. [vercel.com](https://vercel.com) → proyecto **app-novelas** → **Settings** → **Environment Variables**.
2. **Add New**:
   - **Key:** `MONGODB_URI_PREVIEW`
   - **Value:** la cadena del paso 1.5
   - **Environments:** marca **solo «Preview»**. No marques Production ni Development.
   - **Sensitive:** activado.
3. **No edites** `MONGODB_URI` ni ninguna otra variable existente.
4. En la misma página, comprueba que esté activa la opción **«Automatically expose System Environment Variables»**. Hace falta para que la app sepa que está en vista previa (`VERCEL_ENV`).

## 3. Preparar la base de la vista previa

Desde tu PC, con la cadena de la vista previa en `.env.test` (`MONGODB_URI_TEST=…/app_novelas_preview`):

```
npm run migrate:auth -- up --target test
npm run migrate:imports -- up --target test
npm run accounts -- create tu-usuario-de-prueba@ejemplo.com --target test
```

- Los scripts rechazan cualquier base que esté en el mismo clúster que producción. Con la alternativa rápida (mismo clúster), crea la cuenta de la vista previa desde el panel de Atlas o pídemelo.
- La base de la vista previa empieza vacía: crea una novela de prueba desde `/admin` antes de importar.

## 4. Avisarme

Cuando esté hecho, dímelo y yo:
1. hago el push de `feature/lector-importacion`;
2. compruebo que la vista previa compila y lee desde la base aislada;
3. te paso el enlace para probar el login y la importación desde el navegador.
