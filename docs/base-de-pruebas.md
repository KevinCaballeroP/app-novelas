# Base de datos de pruebas

Las pruebas que escriben datos **nunca** se ejecutan contra producción. Usan una base aparte, configurada en `.env.test`. Ese archivo está ignorado por git (regla `.env*`).

Las pruebas crean usuarios y novelas sintéticos (`it-…@example.test`) y los borran al terminar. **No se copia ningún dato real.**

## Opción A: Docker en tu PC (recomendada para empezar)

1. Abre Docker Desktop.
2. Arranca un MongoDB temporal, solo accesible desde tu PC:
   ```
   docker run --rm -d --name app-novelas-mongo-test -p 127.0.0.1:27017:27017 mongo:7
   ```
3. Crea `.env.test` con:
   ```
   MONGODB_URI_TEST=mongodb://127.0.0.1:27017/app_novelas_test
   ```
4. Cuando termines, detén el contenedor: `docker stop app-novelas-mongo-test`. Al pararlo se borra todo.

## Opción B: MongoDB Atlas (otra base en tu clúster)

1. En Atlas, ve a **Database Access** → **Add New Database User**.
2. Asígnale un rol con alcance limitado: **readWrite** solo sobre la base `app_novelas_test`. No le des acceso a la base de producción.
3. Copia la cadena de conexión, pon `app_novelas_test` como base y guárdala en `.env.test`:
   ```
   MONGODB_URI_TEST=mongodb+srv://<usuario-pruebas>:<contraseña>@<tu-cluster>/app_novelas_test?retryWrites=true&w=majority
   ```
4. No pegues esta URI en chats, issues ni commits.

## Protecciones de los scripts

- Se niegan a ejecutarse si:
  - el nombre de la base no contiene `test`;
  - la URI de pruebas apunta a la misma base que `MONGODB_URI` (producción).
- Muestran solo el host y el nombre de la base, nunca usuario ni contraseña.

## Ejecutar las pruebas de integración

```
npm run dev:test            # terminal 1: servidor en http://localhost:3100 con la base de pruebas
npm run test:integration    # terminal 2
```

Detén antes cualquier `npm run dev` en marcha, porque ambos usan la carpeta `.next`.

**Qué comprueban:**
- **Login:**
  - correcto con un hash bcrypt de coste 10, como las cuentas existentes;
  - incorrecto, y con un usuario inexistente que recibe el mismo mensaje.
- **Cookie:** `HttpOnly` y `SameSite`, y el token no se guarda en la base.
- **Escrituras:**
  - acceso autorizado;
  - 403 si el contenido es de otro usuario;
  - 400 si llevan operadores de MongoDB;
  - 409 con una versión antigua;
  - confirmación obligatoria al quitar capítulos.
- **Sesión:** sesión caducada y cierre de sesión.
- **Panel:** `/admin` con y sin sesión.
- **Límite de intentos:** bloqueo por usuario e IP.
- **Nombre público** de autor.
- **Registro de eventos:** no contiene contraseñas ni tokens.

**Sin escrituras:** `npm run test` (pruebas unitarias con modelos falsos), `npm run test:smoke` (lector) y `npm run test:smoke-auth` (seguridad). Los dos smoke son seguros aunque el servidor esté conectado a producción.
