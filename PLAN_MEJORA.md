# Plan de mejora — Backend Restaurante Ortuzar

> Documento de estudio y hoja de ruta para llevar este backend de "funciona" a
> "profesional, seguro y desplegable".
>
> **Fecha:** 29/11/2026
> **Base analizada:** `src/`, `database_setup.sql`, `package.json`, `README.md`
> **Stack actual:** Node.js + Express 5 + TypeScript + PostgreSQL (`pg`) + JWT + Zod + bcrypt

---

## Índice

1. [Resumen ejecutivo](#1-resumen-ejecutivo)
2. [Diagnóstico del estado actual](#2-diagnóstico-del-estado-actual)
3. [Hallazgos priorizados](#3-hallazgos-priorizados)
4. [Hoja de ruta por fases](#4-hoja-de-ruta-por-fases)
5. [Librerías recomendadas](#5-librerías-recomendadas)
6. [Ejemplos de implementación](#6-ejemplos-de-implementación)
7. [Plan de estudio](#7-plan-de-estudio)
8. [Checklist final](#8-checklist-final)
9. [Qué evitar por ahora](#9-qué-evitar-por-ahora)
10. [Recursos](#10-recursos)

---

## 1. Resumen ejecutivo

### Lo que ya está bien

Este backend tiene una base mejor de lo que suele verse en proyectos de estudio:

- **TypeScript con `strict: true`**, tipos en controladores y schemas.
- **Zod en los límites de la API**: body y params validados, con normalización
  (trim, lowercase, coerción de números, fechas).
- **SQL parametrizado** en todas las consultas: no hay inyección SQL directa.
- **Contraseñas con bcrypt** y defensa contra contraseñas guardadas en texto plano.
- **Access token de corta duración + refresh token en cookie `httpOnly`**:
  es el patrón correcto frente a guardar ambos tokens en `localStorage`.
- **Separación público/admin**, versión en la URL (`/api/v1`) y middleware de
  autenticación.
- **Manejo central de errores de Zod** y respuestas 4xx para JSON mal formado.
- **Columnas explícitas** en la mayoría de los `SELECT` (evita filtrar columnas
  internas por accidente).
- **Índices únicos case-insensitive** en categorías y validación de duplicados.
- **Cierre elegante** del servidor con `SIGINT` y script CLI para crear admins.

### La brecha principal

Hoy el proyecto es un **CRUD funcional con autenticación**, pero todavía le faltan
las piezas que separan un proyecto de estudio de uno profesional:

| Área | Estado actual | Nivel profesional |
|---|---|---|
| Seguridad HTTP | Básica (CORS + JWT) | Helmet, rate limit, límites de body, CORS allowlist, HSTS |
| Sesiones | Refresh stateless de 7 días | Rotación, revocación, detección de reuso, `maxAge` |
| Errores | Formatos mezclados (`error` / `message`) | Código estable + mensaje + detalles + requestId |
| Arquitectura | Controladores con SQL | Rutas → controlador → servicio → repositorio |
| Base de datos | Script SQL manual | Migraciones versionadas, constraints, índices, soft delete |
| Tests | `npm test` falla | Unitarios + integración + CI |
| Observabilidad | `console.log` | Logs estructurados, request ID, health checks, Sentry |
| API | CRUD sin paginar | Paginación, filtros, orden seguro, OpenAPI |
| DevOps | `npm run dev` | Docker, CI/CD, backups, deploy reproducible |
| Dominio | Menú + reservas básicas | Disponibilidad, capacidad, mesas, emails, reportes |

### Las 7 prioridades si solo tienes tiempo para 7 cosas

1. **Arreglar la sesión**: refresh token con rotación/revocación y `maxAge`.
2. **Quitar el admin por defecto** (`admin@example.com` / `admin123`) del seed.
3. **Filtrar productos no disponibles** en el menú público y permitir editarlos.
4. **Validar variables de entorno al arrancar** (fallar rápido, no en runtime).
5. **Agregar tests** de auth, menú y reservas + CI que los ejecute.
6. **Separar capas** (servicio/repositorio) y centralizar errores.
7. **Endurecer HTTP**: Helmet, rate limit, límites, logs y health checks.

---

## 2. Diagnóstico del estado actual

### 2.1 Fortalezas concretas

| Archivo / zona | Por qué está bien |
|---|---|
| `src/schemas/common.ts` | Reutilización de validadores, mensajes en español, fechas sin bugs de `Date` |
| `src/middleware/validate.ts` | Patrón correcto: validar antes del controlador y delegar errores con `next(error)` |
| `src/app.ts` | Error handler central, 404 y distinción entre error de cliente y error interno |
| `src/controlers/admin/auth/createToken.ts` | Mensaje genérico en login, bcrypt, cookie `httpOnly`, `secure` en producción |
| `src/lib/pgErrors.ts` | Mapear códigos de PostgreSQL a respuestas HTTP es una práctica madura |
| `database_setup.sql` | Índice único `lower(nombre)` para categorías: evita duplicados por mayúsculas |
| `scripts/create-admin.js` | Hash bcrypt, verificación final y modo interactivo: muy por encima de la media |

### 2.2 Debilidades de diseño

- **Carpeta `controlers`** (typo de `controllers`) y archivos que mezclan HTTP con SQL.
- **Sin capa de servicios**: las reglas de negocio viven en los controladores.
- **Sin capa de repositorio**: cambiar de PostgreSQL a otro motor obliga a tocar HTTP.
- **Errores repetidos** en cada controlador (`try/catch` + `console.error` + `res.status`).
- **Respuestas inconsistentes**: a veces `{ error }`, a veces `{ message }`, a veces
  un array plano, a veces `{ message, reservation }`.
- **Sin DTOs de salida**: el contrato de respuesta no está tipado ni validado.
- **Sin migraciones**: `database_setup.sql` no sirve para evolucionar una base ya
  desplegada; no hay historial de cambios.
- **Sin tests**: no hay red de seguridad para refactorizar.
- **Sin lint/format**: el estilo depende del editor.

---

## 3. Hallazgos priorizados

Severidad: **Crítica** = riesgo de seguridad o pérdida de datos; **Alta** = bug
funcional o deuda que bloquea producción; **Media** = calidad/rendimiento;
**Baja** = mejora incremental.

| ID | Sev. | Dónde | Problema | Impacto | Solución |
|---|---|---|---|---|---|
| C1 | Alta | `refreshToken.ts` + `createToken.ts` | El refresh token solo lleva `{ id }`; el access token renovado pierde `email` | `req.user.email` queda `undefined` tras refrescar; auditoría/permisos rotos | Incluir `email` o recargar el admin desde la BD al refrescar |
| C2 | Alta | `createToken.ts` / `refreshToken.ts` | El refresh token es stateless y no se revoca; logout solo borra la cookie | Un token robado sigue válido 7 días | Tabla `refresh_tokens` + rotación + revocación + detección de reuso |
| C3 | Crítica | `database_setup.sql` | Seed con `admin@example.com` / `admin123` | Backdoor si se despliega tal cual | Quitar el seed; crear admin por CLI o variable de entorno |
| C4 | Alta | `createToken.ts` | Sin rate limit en login | Fuerza bruta de contraseñas | `express-rate-limit` + bloqueo temporal |
| C5 | Media | `app.ts` | Sin Helmet, sin límite explícito de body, CORS con un solo origen fijo | Headers débiles, abuso de payload, difícil multi-origen | `helmet`, `express.json({ limit })`, allowlist de orígenes |
| C6 | Media | `middleware/auth.ts` | `jwt.verify` sin `algorithms`, `issuer` ni `audience` | Menos defensa ante confusión de algoritmos/claims | Fijar `algorithms: ['HS256']`, `issuer`, `audience` |
| C7 | Alta | `config/db.ts`, `server.ts` | No se validan las variables de entorno; `JWT_SECRET as string` puede ser `undefined` | La app arranca y falla en runtime | `env.ts` con Zod y `process.exit(1)` si falta algo |
| C8 | Alta | `controlers/principal/v1/menu.ts` | El menú público no filtra `p.disponible = true` | Se muestran productos agotados | Agregar `WHERE p.disponible = true` |
| C9 | Alta | `controlers/admin/CRUD/menu.ts` | El CRUD admin no lee ni escribe `disponible` | No se puede marcar un producto como agotado | Incluirlo en `PRODUCT_COLUMNS`, schema y create/update |
| C10 | Alta | `database_setup.sql` | `products.category_id ... ON DELETE CASCADE` | Borrar una categoría borra todos sus productos | `ON DELETE RESTRICT` + soft delete |
| C11 | Media | `database_setup.sql` | `reservations.date` es `TIMESTAMP` sin zona | Bugs de hora según servidor/cliente | `DATE` + `TIME` o `TIMESTAMPTZ`; idealmente `slot_id` |
| C12 | Media | `getReservations` | Devuelve todas las reservas sin paginar | Memoria/latencia crecientes | `page`/`limit` + `COUNT(*) OVER()` |
| C13 | Media | `middleware/validate.ts` | No valida `query`; el resultado de `params.parse()` se descarta | Query sin validar y coerciones perdidas | Añadir `query` y guardar el resultado validado |
| C14 | Media | Controladores + `app.ts` | Formatos de error mezclados | Frontend con lógica distinta por endpoint | Envelope único + `AppError` + códigos estables |
| C15 | Baja | `principal/v1/reservation.ts` | `RETURNING *` | Expone columnas internas si la tabla cambia | Lista explícita de columnas |
| C16 | Media | `createToken.ts` | Si el email no existe, no se ejecuta bcrypt | Timing attack para enumerar usuarios | Comparar contra un hash dummy |
| C17 | Media | `createToken.ts` | Cookie sin `maxAge` | La cookie muere al cerrar el navegador aunque el JWT dure 7 días | `maxAge: 7 * 24 * 60 * 60 * 1000` |
| C18 | Baja | `refreshToken.ts` | Devuelve `200 { accessToken: null }` si no hay cookie | Cliente con lógica ambigua | Devolver `401` |
| C19 | Media | Login + `create-admin.js` | Se consulta `lower(email)` pero el índice único es sobre `email` | `Seq Scan` en una tabla que crecerá | Índice `ON admins (lower(email))` |
| C20 | Media | `database_setup.sql` | `status` sin `CHECK`/enum; `reservations` sin `updated_at` | Estados inválidos y sin auditoría | `CHECK` o enum + `updated_at` |
| C21 | Media | DELETE de menú/categorías/reservas | Borrado físico | Se pierde historial y referencias futuras | `deleted_at` (soft delete) |
| C22 | Alta | `package.json` | `npm test` es un placeholder; sin lint | No hay calidad automatizada | Vitest + Supertest + ESLint + CI |
| C23 | Media | `server.ts` | Solo `SIGINT`; no cierra el pool; no hay `SIGTERM` | Shutdown incompleto en Render/Railway/Docker | `SIGTERM` + `db.end()` + timeout |
| C24 | Baja | `tsconfig.json` | `jsx: react-jsx` y `declaration: true` innecesarios | Ruido y `dist` más pesado | Limpiar opciones |
| C25 | Baja | Estructura | `controlers`, interfaces en minúscula (`products`, `category`) | Confusión y estilo inconsistente | Renombrar a `controllers`, `Product`, `Category` |
| C26 | Media | `package.json` | `ts-node` + `nodemon` + `tsx` instalados; solo se usa uno | Dependencias y scripts duplicados | Quedarse con `tsx watch` |
| C27 | Media | Toda la API | Sin OpenAPI/Swagger | Contrato no documentado | `zod-to-openapi` + Swagger UI |
| C28 | Media | `app.ts` / `server.ts` | Sin request ID, logs estructurados ni health checks | Diagnóstico difícil en producción | `pino-http`, `x-request-id`, `/health/live`, `/health/ready` |
| C29 | Media | `database_setup.sql` | `precio INTEGER` | No se pueden representar 8.50 | `NUMERIC(10,2)` o centavos enteros |
| C30 | Baja | `getReservations` | `ORDER BY date DESC` muestra primero las más lejanas | UX admin mejorable | Orden configurable; por defecto próximas primero |

> **Nota:** C1, C2, C3, C8, C9, C10 y C17 son los que yo arreglaría en la primera
> semana. El resto puede esperar sin bloquear el aprendizaje.

---

## 4. Hoja de ruta por fases

> Regla de oro: **una fase, un objetivo, tests y un commit por tarea**. No intentes
> hacer todo en una sola rama gigante. Si algo se rompe, quieres saber qué cambio
> fue.

### Fase 0 — Correcciones críticas (semana 1)

**Objetivo:** que la autenticación y el menú sean correctos antes de agregar cosas.

- [ ] Unificar el payload del access token: `{ sub, email, role }` tanto en login
      como en refresh.
- [ ] En `refreshToken`, verificar que el admin siga existiendo y activo.
- [ ] Agregar `maxAge` a la cookie del refresh token.
- [ ] Devolver `401` (no `200 null`) cuando no hay refresh válido.
- [ ] Implementar revocación de refresh token (aunque sea con una tabla simple).
- [ ] Eliminar el admin de ejemplo del `database_setup.sql`.
- [ ] Agregar `WHERE p.disponible = true` al menú público.
- [ ] Incluir `disponible` en el CRUD admin (listar, crear, actualizar).
- [ ] Cambiar `ON DELETE CASCADE` por `ON DELETE RESTRICT` en `products.category_id`.
- [ ] Agregar tests de regresión para login, refresh, logout y menú público.

**Criterio de aceptación:**

- Login → refresh → endpoint admin funciona y `req.user.email` sigue presente.
- Después de logout, el refresh token viejo ya no sirve.
- El menú público no devuelve productos con `disponible = false`.
- No existe ningún admin con contraseña conocida en el seed.

### Fase 1 — Endurecimiento HTTP y configuración (semana 2)

**Objetivo:** que la app falle rápido si está mal configurada y resista abuso básico.

- [ ] Crear `src/config/env.ts` con Zod y usarlo en todo el proyecto.
- [ ] `helmet()` con configuración razonable para una API.
- [ ] `express-rate-limit` global + uno estricto para `/login` y reservas públicas.
- [ ] CORS con allowlist (varios orígenes separados por coma) y métodos/headers explícitos.
- [ ] `express.json({ limit: '10kb' })` y límite para `urlencoded`.
- [ ] `app.set('trust proxy', 1)` si vas a desplegar detrás de un proxy.
- [ ] Centralizar errores con `AppError` y un único formato de respuesta.
- [ ] Request ID + logs estructurados con `pino`/`pino-http`.
- [ ] `/health/live` y `/health/ready` (este último hace `SELECT 1`).
- [ ] Graceful shutdown con `SIGTERM`, `SIGINT`, `server.close()` y `db.end()`.
- [ ] Configurar el pool: `max`, `idleTimeoutMillis`, `connectionTimeoutMillis`,
      `statement_timeout`, `application_name` y listener de `error`.
- [ ] Ocultar `x-powered-by` (Helmet ya lo hace).

**Criterio de aceptación:**

- La app no arranca si falta `JWT_SECRET`, `DB_PASSWORD`, etc.
- El login devuelve `429` después de N intentos.
- `curl -I` muestra headers de Helmet.
- `GET /health/ready` devuelve `200` con la BD arriba y `503` con la BD caída.
- Un `SIGTERM` cierra el servidor y el pool sin dejar conexiones colgadas.

### Fase 2 — Tests, lint y CI (semanas 3–4)

**Objetivo:** poder refactorizar sin miedo y que GitHub valide cada push.

- [ ] Vitest + Supertest.
- [ ] Base de datos de test (`ortuzar_test`) y migraciones antes de los tests.
- [ ] Tests unitarios de schemas (fechas pasadas, emails, ids, campos vacíos).
- [ ] Tests de integración de auth, menú y reservas.
- [ ] ESLint (flat config) + `typescript-eslint` + Prettier.
- [ ] Scripts: `lint`, `format`, `typecheck`, `test`, `test:coverage`.
- [ ] GitHub Actions: lint + typecheck + test + build con PostgreSQL como servicio.
- [ ] Cobertura mínima acordada (70–80 % en módulos críticos, no en todo).
- [ ] Opcional: Husky + lint-staged + commitlint.

**Criterio de aceptación:**

- `npm test` pasa en local y en CI.
- Un PR con un error de tipos o un test roto no se puede mergear.
- Hay al menos un test por cada bug de la Fase 0.

### Fase 3 — Arquitectura por capas y migraciones (semanas 5–6)

**Objetivo:** separar HTTP, negocio y persistencia; poder evolucionar la BD.

- [ ] Reorganizar por módulos:

  ```text
  src/
    modules/
      auth/
        auth.routes.ts
        auth.controller.ts
        auth.service.ts
        auth.repository.ts
        auth.schema.ts
      menu/
      reservations/
    shared/
      errors/
      middleware/
      db/
      http/
  ```

- [ ] Controlador: solo lee `req`, llama al servicio y responde.
- [ ] Servicio: reglas de negocio, lanza `AppError`, no conoce Express.
- [ ] Repositorio: solo SQL, recibe y devuelve tipos del dominio.
- [ ] `asyncHandler` para no repetir `try/catch` en cada controlador.
- [ ] `AppError` + `errorHandler` global con códigos estables.
- [ ] Transacciones para operaciones de varios pasos (`BEGIN`/`COMMIT`/`ROLLBACK`).
- [ ] Migraciones con `node-pg-migrate` (o Prisma/Drizzle si prefieres).
- [ ] Separar `seed` de `schema`; seeds solo para desarrollo.
- [ ] Renombrar `controlers` → `controllers`.
- [ ] Constantes para códigos PostgreSQL (`23505`, `23503`, etc.).

**Criterio de aceptación:**

- Ningún controlador contiene SQL.
- Los servicios se pueden testear sin levantar HTTP.
- `npm run db:migrate` crea la BD desde cero y `npm run db:rollback` revierte.
- Los tests siguen pasando después del refactor.

### Fase 4 — API profesional (semana 7)

**Objetivo:** que la API sea predecible, documentada y cómoda para el frontend.

- [ ] Envelope consistente:

  ```json
  { "data": {}, "meta": {} }
  ```

  ```json
  {
    "error": {
      "code": "RESERVATION_NOT_FOUND",
      "message": "Reservación no encontrada",
      "details": [],
      "requestId": "..."
    }
  }
  ```

- [ ] Paginación en listados: `?page=1&limit=20`, `meta.total`, `meta.pages`.
- [ ] Filtros: `status`, `dateFrom`, `dateTo`, `search`.
- [ ] Orden seguro: `sort=date&order=asc` mapeado a una allowlist de columnas.
- [ ] `PATCH` para actualizaciones parciales (o documentar que `PUT` es parcial).
- [ ] `201` + `Location` al crear; `204` al borrar (o mantener `200` con mensaje,
      pero sé consistente).
- [ ] OpenAPI 3.1 generado desde Zod + Swagger UI en `/docs` (protegido o solo dev).
- [ ] Idempotency-Key para crear reservas (opcional, pero muy didáctico).
- [ ] Documentar códigos de error y límites de rate limit.

**Criterio de aceptación:**

- `/docs` muestra todos los endpoints con ejemplos.
- Los listados tienen paginación y filtros.
- El frontend puede distinguir errores por `code`, no por texto.

### Fase 5 — Dominio del restaurante (semanas 8–10)

**Objetivo:** que el backend resuelva problemas reales del negocio, no solo CRUD.

- [ ] **Disponibilidad y capacidad**: franjas horarias, cupo por franja y validación
      transaccional para no sobrevender.
- [ ] **Mesas y zonas**: `tables`, `zones`, asignación de mesa a reserva.
- [ ] **Estados con reglas**: `pending → confirmed/cancelled`; `cancelled` es
      terminal; no se puede confirmar una reserva cancelada.
- [ ] **Emails**: confirmación al crear y aviso al cambiar estado (Nodemailer o
      Resend). En desarrollo, usar Ethereal o log.
- [ ] **Imágenes de productos**: `multer` + `sharp` + S3/Cloudinary; validar MIME,
      tamaño y nombre.
- [ ] **Roles**: `admin`, `manager`, `host`, `kitchen`; middleware `requireRole`.
- [ ] **Auditoría**: tabla `audit_log` con actor, acción, entidad, antes/después,
      IP y user agent.
- [ ] **Reportes**: reservas por día, ocupación, productos más pedidos.
- [ ] **Pedidos** (opcional, siguiente nivel): `orders`, `order_items`, estados,
      cocina (SSE/WebSocket).
- [ ] **Multi-sucursal** (opcional, más adelante): `branch_id` en todas las tablas.

**Criterio de aceptación:**

- No se puede reservar por encima del cupo de una franja.
- El cliente recibe un email de confirmación.
- Un usuario con rol `host` no puede borrar productos.
- Cada cambio de estado queda auditado.

### Fase 6 — DevOps y observabilidad (semanas 11–12)

**Objetivo:** desplegar de forma reproducible y poder diagnosticar en producción.

- [ ] `Dockerfile` multi-stage, usuario no root, healthcheck.
- [ ] `docker-compose.yml` con app + PostgreSQL para desarrollo.
- [ ] `.dockerignore`.
- [ ] CI/CD: build de imagen, migraciones y deploy (Render/Railway/Fly.io).
- [ ] Variables de entorno separadas por entorno (dev/staging/prod).
- [ ] Backups automáticos de PostgreSQL y **prueba de restauración**.
- [ ] Sentry (o similar) para errores, con scrub de PII.
- [ ] Métricas con `prom-client` (latencia, errores, pool) y `/metrics` protegido.
- [ ] Logs JSON con request ID y redacción de `authorization`, `cookie`, `password`.
- [ ] Documentación: arquitectura, endpoints, errores, auth, deploy, troubleshooting.
- [ ] `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`.

**Criterio de aceptación:**

- Un `docker compose up` levanta todo desde cero.
- El deploy corre migraciones antes de arrancar la app.
- Un error en producción se puede rastrear por `requestId`.
- Existe un backup restaurado con éxito al menos una vez.

---

## 5. Librerías recomendadas

| Paquete | Para qué | Fase | Nota |
|---|---|---|---|
| `helmet` | Headers de seguridad | 1 | Configuración por defecto sirve para API |
| `express-rate-limit` | Rate limit global/login/reservas | 1 | En multi-instancia necesita store Redis |
| `pino` + `pino-http` | Logs estructurados | 1 | Redactar tokens y cookies |
| `compression` | Compresión gzip | 1 | Útil para JSON grande |
| `zod` | Validación | Ya está | Mantener una sola fuente de verdad |
| `vitest` + `supertest` | Tests | 2 | Vitest es rápido con TS |
| `eslint` + `typescript-eslint` + `prettier` | Calidad | 2 | Flat config |
| `node-pg-migrate` | Migraciones SQL | 3 | Simple y transparente |
| `swagger-ui-express` + `zod-to-openapi` | Documentación | 4 | Verificar compatibilidad con Zod 4 |
| `nodemailer` o `resend` | Emails | 5 | En dev, Ethereal |
| `multer` + `sharp` | Subida de imágenes | 5 | Validar tipo y tamaño |
| `ioredis` | Rate limit distribuido/caché | 6 | Solo si hay más de una instancia |
| `bullmq` | Colas de emails/reportes | 6 | Cuando el envío bloquee requests |
| `@sentry/node` | Errores en producción | 6 | Scrub de PII |
| `prom-client` | Métricas | 6 | `/metrics` protegido |
| `argon2` | Hash de contraseñas | Opcional | bcrypt está bien; Argon2id es más moderno |

Instalación sugerida (no toda de una vez):

```bash
npm i helmet express-rate-limit pino pino-http compression
npm i -D vitest supertest @types/supertest eslint typescript-eslint prettier
npm i -D node-pg-migrate
```

---

## 6. Ejemplos de implementación

> Son ejemplos para estudiar y adaptar, no código listo para pegar sin revisar.
> Ajusta nombres y tipos a tu proyecto.

### 6.1 Validación de entorno con Zod

`src/config/env.ts`:

```ts
import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  DB_HOST: z.string().min(1).default('localhost'),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  REFRESH_SECRET: z.string().min(32, 'REFRESH_SECRET debe tener al menos 32 caracteres'),

  CLIENT_URL: z.string().min(1),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Variables de entorno inválidas:');
  console.error(parsed.error.issues);
  process.exit(1);
}

export const env = parsed.data;
```

Ventaja: si falta una variable, el proceso muere al arrancar con un mensaje claro,
no cuando un usuario intenta hacer login a las 3 de la mañana.

### 6.2 `AppError` + `asyncHandler` + error handler único

`src/shared/errors/AppError.ts`:

```ts
export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = 'APP_ERROR',
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}
```

`src/shared/http/asyncHandler.ts`:

```ts
import type { RequestHandler } from 'express';

export const asyncHandler =
  (fn: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
```

`src/shared/errors/errorHandler.ts`:

```ts
import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from './AppError';

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const requestId = res.getHeader('x-request-id');

  if (error instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Datos inválidos',
        details: error.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          message: issue.message,
        })),
        requestId,
      },
    });
  }

  if (error instanceof AppError) {
    return res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        requestId,
      },
    });
  }

  req.log?.error({ err: error }, 'Error no manejado');

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Error interno del servidor',
      requestId,
    },
  });
};
```

Con esto, los controladores quedan así:

```ts
router.get(
  '/api/admin/v1/reservations/:id',
  authenticateToken,
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const reservation = await reservationService.getById(Number(req.params.id));
    res.json({ data: reservation });
  })
);
```

### 6.3 Validación de `query` en Express 5

**Cuidado:** en Express 5, `req.query` es un getter. No lo reasignes directamente
(`req.query = ...` puede lanzar `TypeError` en modo estricto). Guarda el resultado
validado en un espacio propio:

```ts
export interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

export const validate =
  (schemas: ValidationSchemas) =>
  (req: Request, res: Response, next: NextFunction): void => {
    try {
      if (schemas.params) res.locals.params = schemas.params.parse(req.params);
      if (schemas.query) res.locals.query = schemas.query.parse(req.query);
      if (schemas.body) req.body = schemas.body.parse(req.body);
      next();
    } catch (error) {
      next(error);
    }
  };
```

Luego en el controlador usa `res.locals.query` (tipado con un genérico o un
`declare global`). Alternativa: aumentar `Request` con `req.validatedQuery`.

### 6.4 Refresh token con rotación y revocación

Esquema SQL:

```sql
CREATE TABLE refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    family_id UUID NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    replaced_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX refresh_tokens_admin_id_idx ON refresh_tokens (admin_id);
CREATE INDEX refresh_tokens_family_id_idx ON refresh_tokens (family_id);
```

Idea:

1. Al login, genera un refresh token, guarda **solo su hash** (`sha256`) y una
   `family_id`.
2. Al refrescar, busca por hash. Si no existe o expiró → `401`.
3. Si existe pero está revocado → **posible reuso**: revoca toda la familia → `401`.
4. Si es válido, marca el actual como revocado, crea uno nuevo en la misma familia
   y actualiza la cookie.
5. Al logout, revoca el token actual (y opcionalmente la familia).

Así un token robado deja de servir en cuanto el usuario legítimo lo usa, y el
logout es real, no solo cosmético.

### 6.5 Paginación segura

Schema:

```ts
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
```

Repositorio:

```ts
const offset = (page - 1) * limit;

const { rows } = await db.query(
  `SELECT id, name, email, phone, date, persons, status, created_at,
          COUNT(*) OVER() AS total_count
   FROM reservations
   WHERE ($1::text IS NULL OR status = $1)
   ORDER BY date ASC
   LIMIT $2 OFFSET $3`,
  [status ?? null, limit, offset]
);

const total = rows[0]?.total_count ? Number(rows[0].total_count) : 0;
```

Respuesta:

```json
{
  "data": [],
  "meta": { "page": 1, "limit": 20, "total": 57, "pages": 3 }
}
```

Para ordenar, **nunca** interpoles el string del cliente. Usa un mapa:

```ts
const SORT_COLUMNS = {
  date: 'date',
  name: 'name',
  created_at: 'created_at',
} as const;

const column = SORT_COLUMNS[sort] ?? 'date';
const direction = order === 'desc' ? 'DESC' : 'ASC';
// `column` y `direction` salen de una allowlist, no del input crudo.
```

### 6.6 Capas: controlador → servicio → repositorio

```ts
// reservations.repository.ts
export const reservationRepository = {
  findById: async (id: number) => {
    const { rows } = await db.query(
      `SELECT id, name, email, phone, date, persons, special, status, created_at
       FROM reservations WHERE id = $1`,
      [id]
    );
    return rows[0] ?? null;
  },
};

// reservations.service.ts
export const reservationService = {
  getById: async (id: number) => {
    const reservation = await reservationRepository.findById(id);
    if (!reservation) {
      throw new AppError(404, 'Reservación no encontrada', 'RESERVATION_NOT_FOUND');
    }
    return reservation;
  },
};

// reservations.controller.ts
export const getReservationById = asyncHandler(async (req, res) => {
  const reservation = await reservationService.getById(Number(req.params.id));
  res.json({ data: reservation });
});
```

La regla: el controlador **no sabe SQL**; el repositorio **no sabe HTTP**; el
servicio **no sabe Express**.

### 6.7 Test de integración con Supertest

```ts
import request from 'supertest';
import { describe, it, expect } from 'vitest';
import app from '../src/app';

describe('POST /api/principal/v1/reservation', () => {
  it('rechaza una fecha pasada', async () => {
    const res = await request(app)
      .post('/api/principal/v1/reservation')
      .send({
        name: 'Ana',
        phone: '123456789',
        date: '2020-01-01',
        persons: 2,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('crea una reserva válida', async () => {
    const res = await request(app)
      .post('/api/principal/v1/reservation')
      .send({
        name: 'Ana',
        phone: '123456789',
        date: '2030-01-01',
        persons: 2,
      });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Ana', persons: 2 });
  });
});
```

Para tests con BD: usa una base `ortuzar_test`, corre migraciones en `beforeAll`,
limpia tablas entre tests y cierra el pool en `afterAll`.

### 6.8 Dockerfile multi-stage

```dockerfile
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s \
  CMD node -e "fetch('http://localhost:3000/health/live').then(r=>process.exit(r.ok?0:1))"
CMD ["node", "dist/server.js"]
```

Nota: `bcrypt` es un módulo nativo. Si usas Alpine, necesitarás herramientas de
compilación; con `bookworm-slim` (glibc) suele haber binarios precompilados.

### 6.9 CI con GitHub Actions

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  quality:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_USER: postgres
          POSTGRES_PASSWORD: postgres
          POSTGRES_DB: ortuzar_test
        ports: ['5432:5432']
        options: >-
          --health-cmd pg_isready
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5
    env:
      NODE_ENV: test
      DB_HOST: localhost
      DB_PORT: 5432
      DB_NAME: ortuzar_test
      DB_USER: postgres
      DB_PASSWORD: postgres
      JWT_SECRET: test-secret-at-least-32-characters-long
      REFRESH_SECRET: test-refresh-secret-at-least-32-chars
      CLIENT_URL: http://localhost:5173
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm run db:migrate
      - run: npm test
      - run: npm run build
```

---

## 7. Plan de estudio

Este orden está pensado para que cada semana aprendas un concepto y lo apliques
inmediatamente. No avances de fase sin tests verdes.

| Semana | Fase | Concepto principal | Entregable |
|---|---|---|---|
| 1 | 0 | Correctitud de auth y negocio | Bugs C1, C2, C3, C8, C9, C10, C17 corregidos |
| 2 | 1 | Seguridad HTTP y configuración | `env.ts`, Helmet, rate limit, logs, health, shutdown |
| 3 | 2 | Testing | Vitest + Supertest, primeros tests de auth |
| 4 | 2 | CI y calidad | ESLint, Prettier, GitHub Actions, cobertura |
| 5 | 3 | Arquitectura por capas | Módulos, servicio, repositorio, `AppError` |
| 6 | 3 | Base de datos | Migraciones, constraints, índices, transacciones |
| 7 | 4 | Diseño de API | Paginación, filtros, envelope, OpenAPI |
| 8 | 5 | Dominio | Disponibilidad, capacidad, estados |
| 9 | 5 | Integraciones | Emails, imágenes, roles, auditoría |
| 10 | 5 | Reportes | Consultas agregadas y dashboard |
| 11 | 6 | DevOps | Docker, compose, deploy |
| 12 | 6 | Observabilidad | Sentry, métricas, backups, documentación |

### Cómo estudiar cada tema

1. **Lee la documentación oficial** del paquete (no solo tutoriales).
2. **Implementa lo mínimo** que resuelva el problema.
3. **Escribe un test** que demuestre que funciona y otro que demuestre que falla
   cuando debe.
4. **Documenta** la decisión en el README o en un ADR corto.
5. **Refactoriza** solo con tests verdes.

### Conceptos que este proyecto te permite practicar

- Autenticación vs autorización.
- Sesiones stateful vs stateless.
- Validación en el borde vs validación en el dominio.
- Errores esperados vs errores inesperados.
- Transacciones y condiciones de carrera.
- Índices y planes de consulta (`EXPLAIN ANALYZE`).
- Paginación offset vs cursor.
- Idempotencia.
- Rate limiting y `trust proxy`.
- Logging estructurado y correlación.
- Testing piramidal.
- Migraciones y evolución de esquema.
- Docker y despliegue.

---

## 8. Checklist final

### Seguridad

- [ ] No hay credenciales por defecto en el repositorio.
- [ ] Secretos de al menos 32 bytes, distintos por entorno.
- [ ] Helmet activo.
- [ ] Rate limit en login y endpoints públicos.
- [ ] CORS con allowlist y credenciales controladas.
- [ ] Body limit configurado.
- [ ] JWT con `algorithms`, `issuer`, `audience`, expiración corta.
- [ ] Refresh con rotación, revocación y detección de reuso.
- [ ] Cookies `httpOnly`, `secure` en producción, `sameSite` adecuado, `maxAge`.
- [ ] Contraseñas con bcrypt (rondas 12) o Argon2id.
- [ ] Sin logs de tokens, cookies, contraseñas ni PII.
- [ ] Consultas parametrizadas en el 100 % del código.
- [ ] Validación de body, params y query.
- [ ] Errores sin stack traces ni SQL en producción.
- [ ] Dependencias auditadas (`npm audit`, Dependabot).
- [ ] Backups y prueba de restauración.
- [ ] Política de retención de datos de reservas.

### Calidad

- [ ] `strict: true` y sin `any` innecesarios.
- [ ] ESLint + Prettier.
- [ ] Tests unitarios e integración.
- [ ] Cobertura en módulos críticos.
- [ ] CI verde en cada PR.
- [ ] Migraciones versionadas.
- [ ] Seeds separados y solo para desarrollo.
- [ ] Nombres consistentes (`controllers`, `Product`, etc.).
- [ ] README actualizado con arquitectura y endpoints.

### Operación

- [ ] `/health/live` y `/health/ready`.
- [ ] Logs JSON con request ID.
- [ ] Graceful shutdown con `SIGTERM`.
- [ ] Pool configurado y cerrado correctamente.
- [ ] Dockerfile no root.
- [ ] `docker compose up` funciona desde cero.
- [ ] Deploy reproducible.
- [ ] Migraciones en el release.
- [ ] Sentry/errores monitoreados.
- [ ] Métricas básicas.
- [ ] Documentación de troubleshooting.

### Producto

- [ ] Menú público solo con productos disponibles.
- [ ] Admin puede marcar productos agotados.
- [ ] Reservas con validación de capacidad.
- [ ] Estados con transiciones válidas.
- [ ] Email de confirmación.
- [ ] Panel admin con paginación y filtros.
- [ ] Roles y permisos.
- [ ] Auditoría de acciones administrativas.

---

## 9. Qué evitar por ahora

Como estás estudiando, es fácil caer en sobreingeniería. **No agregues esto
todavía** salvo que el proyecto lo justifique:

| Tentación | Por qué esperar |
|---|---|
| Microservicios | Un monolito modular bien hecho es más fácil de entender, testear y desplegar |
| Kubernetes | Docker + un PaaS (Render/Railway/Fly.io) alcanza para este proyecto |
| GraphQL | REST + OpenAPI cubre perfectamente el caso |
| Kafka/RabbitMQ | Una cola simple (`bullmq`) o incluso un `outbox` en BD es suficiente |
| Redis | Solo cuando tengas varias instancias o necesites caché real |
| CQRS/Event Sourcing | Complejidad alta para un CRUD de restaurante |
| Multi-tenant | Agrega `branch_id` cuando exista la necesidad real |
| DI container | Pasar dependencias por parámetro es suficiente |
| 100 % de cobertura | Mejor 80 % en lo crítico que 100 % de código trivial |

La madurez no se mide por la cantidad de tecnologías, sino por **cuántos problemas
reales resuelves con el menor coste de mantenimiento**.

---

## 10. Recursos

- **OWASP API Security Top 10** — riesgos reales de APIs.
- **Express Security Best Practices** — documentación oficial.
- **PostgreSQL Documentation** — índices, transacciones, `EXPLAIN ANALYZE`.
- **Zod Documentation** — schemas, refinements, coerción.
- **jsonwebtoken README** — `algorithms`, `issuer`, `audience`, expiración.
- **OWASP Cheat Sheet: Session Management** — cookies y refresh tokens.
- **OWASP Cheat Sheet: Password Storage** — bcrypt/Argon2.
- **Vitest + Supertest** — testing de APIs Node.
- **node-pg-migrate** — migraciones SQL.
- **The Twelve-Factor App** — configuración, logs, procesos.
- **Google API Design Guide** — paginación, errores, versionado.

---

## Cierre

Este backend ya tiene lo más difícil: una base correcta y ganas de hacer las cosas
bien. Lo que sigue no es "agregar más librerías", sino **agregar criterio**:

1. Que los errores sean predecibles.
2. Que la seguridad no dependa de que nadie encuentre el fallo.
3. Que los cambios se puedan hacer sin miedo.
4. Que el despliegue sea aburrido y repetible.
5. Que el dominio del restaurante esté bien modelado.

Si completas las fases 0 a 3, tendrás un backend que puedes mostrar con orgullo en
un portafolio. Las fases 4 a 6 lo convierten en un sistema que podría usar un
restaurante real.
