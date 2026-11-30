# Diseño técnico: temporadas, importación desde ChatGPT, memoria narrativa y exportación

> **Estado: PROPUESTA pendiente de aprobación.** Este documento no implica cambios en modelos ni datos.
> Los datos citados salen de una lectura de producción hecha el 30-11-2026 (solo lectura).

## 0. Objetivo y flujo de trabajo

**Flujo de trabajo:**

```
ChatGPT escribe la temporada
  → descargas UN archivo (.md o .json) con los capítulos completos (y opcionalmente la memoria)
  → App Novelas: Admin → Importar → eliges novela y temporada → subes el archivo
  → la app valida la integridad, detecta capítulos, especiales, duplicados y huecos
  → revisas una vista previa editable → confirmas
  → los capítulos aparecen en la novela, agrupados por temporada
  → al empezar la temporada siguiente: Exportar → "Contexto para ChatGPT" → lo adjuntas a un chat nuevo
```

**Principios:**
1. El texto narrativo nunca se modifica: se guarda byte a byte como llega.
2. Nada se sobrescribe sin una confirmación explícita, capítulo por capítulo.
3. La memoria nunca se inventa: solo entra desde un archivo que tú subes o desde tu edición manual.
4. Todo cambio en la base de datos es aditivo y reversible.
5. Las URL y el progreso de lectura actuales siguen funcionando.

## 1. Situación actual (datos reales)

| Dato | Valor |
|---|---|
| Novelas / capítulos | 10 / 188 |
| Tamaño de un capítulo | mediana 20 KB, p95 26,5 KB, máximo 38,9 KB |
| Novela más grande | "El último acorde": 50 capítulos, 1,15 MB |
| Capacidad de un documento (16 MB) a ese ritmo | unos 700 capítulos. Con capítulos de 60 KB, unos 260 |
| Títulos con "Capítulo N" | 179 de 188. 9 son solo un nombre ("El Nuevo Horizonte"…) |
| Numeración inconsistente | "El último acorde": **falta el 36** (de la posición 36 en adelante dice N+1). "La sangre oculta de la noche": **"Capítulo 8" está dos veces** |
| Formatos de título | `Capítulo N — Título`, `Capítulo N: Título`, `CAPÍTULO N: TÍTULO` |
| Contenido que repite el encabezado | 0 (el título vive solo en `title`) |
| Referencias externas a capítulos | `mangas.sourceChapters`: 0 referencias. `ChapterEmbedding`: modelo sin uso. Lector y admin: por **posición** (índice 0-based) |

Estos dos fallos de numeración muestran el riesgo real: un capítulo puede perderse o duplicarse sin que nadie lo note. El importador debe detectarlo.

## 2. Alternativas de almacenamiento

### A. Seguir con los capítulos dentro del documento de la novela (más un array `seasons`)
- **Ventajas:**
  - el cambio mínimo;
  - una sola lectura por novela;
  - las escrituras de un documento son atómicas.
- **Riesgos:**
  - el límite de 16 MB (de 260 a 700 capítulos, según el tamaño), sin margen para la memoria ni las revisiones;
  - cada guardado reescribe la novela entera, hasta varios MB;
  - un solo conflicto bloquea toda la novela;
  - importar 30 capítulos exige un documento enorme por petición, y Vercel admite como máximo unos 4,5 MB por petición;
  - no permite índices únicos por número de capítulo.

### B. Colección `chapters` (un documento por capítulo) y colección `seasons` — **RECOMENDADA**
- **Ventajas:**
  - sin límite práctico (cada capítulo tiene su propio límite de 16 MB);
  - escrituras pequeñas por capítulo;
  - índices únicos `(novelId, slot)` y `(novelId, number, kind)` para evitar duplicados;
  - la importación por lotes es idempotente;
  - el índice de capítulos se consulta sin cargar el texto;
  - conflictos por capítulo y no por novela.
- **Riesgos:**
  - **migración de datos**, mitigada copiando en vez de mover: el array original queda intacto;
  - las operaciones sobre varios documentos no son atómicas, mitigado con trabajos de importación por estados y capítulos ocultos hasta confirmar;
  - más cambios en el lector y el admin.

### C. Híbrido: lo existente embebido y lo nuevo en una colección
- **Ventaja:** no migra lo existente.
- **Riesgos:** dos caminos de código para siempre, el orden mezclado entre fuentes y errores difíciles de rastrear. **Descartada.**

### D. Texto en almacenamiento externo (GridFS o Cloudinary raw)
- **Ventaja:** sin límites.
- **Riesgos:** complejidad, latencia y otra dependencia; innecesario con capítulos de 20–40 KB. **Descartada.**

**Recomendación: B**, con una migración de **copia** y un interruptor por novela (`chapterStore`) para volver atrás al instante.

## 3. Numeración y orden: cuatro conceptos separados

Hoy un solo valor (la posición en el array) hace de URL, de orden y de "número". Esa es la causa de los problemas. Propuesta:

| Campo | Qué es | ¿Cambia? |
|---|---|---|
| `slot` | Identificador estable dentro de la novela, usado en la URL `/novel/[id]/[slot]` | **Nunca.** Los capítulos existentes reciben `slot` = su índice actual, así que **todas las URL y el progreso guardado siguen funcionando**. Los nuevos reciben `max(slot)+1` |
| `order` | Clave de orden de lectura (enteros con hueco: 1000, 2000…) | Sí, al insertar un prólogo o reordenar. Permite insertar sin tocar los demás (1500) |
| `number` | Número global del capítulo ("Capítulo 31") | Solo con tu edición. `null` en prólogos, epílogos, interludios y especiales |
| `seasonId` + `seasonOrder` | Temporada y posición dentro de ella | Al asignar o reordenar la temporada |

- **`kind`:** `chapter` | `prologue` | `epilogue` | `interlude` | `special` | `extra`.
- **Anterior y siguiente:** por `order`.
- **Indicador del lector:** "Temporada 2 · 12 / 30 · Capítulo 42".
- **Especiales:** un prólogo insertado más tarde no cambia ni URL ni números: recibe `slot` nuevo, `order` antes del capítulo 1 y `number: null`.

**Validación de la numeración global** (al importar y en un informe del admin):
- huecos (falta el 36);
- duplicados (dos "Capítulo 8");
- número del título distinto del campo `number`;
- capítulos fuera de orden.

Son **avisos, nunca correcciones automáticas**: el usuario decide.

## 4. Esquemas propuestos (todo aditivo)

### 4.1 `seasons` (colección nueva)
```js
{
  _id, novelId: ObjectId,            // índice
  number: Number,                     // 1, 2, 3… único por novela
  title: String, description: String,
  status: "planned" | "writing" | "complete",
  declaredChapterCount: Number|null,  // lo que dice el archivo ("30 capítulos")
  createdAt, updatedAt
}
// índices: { novelId: 1, number: 1 } único
```

### 4.2 `chapters` (colección nueva)
```js
{
  _id,                       // capítulos migrados: el MISMO _id del subdocumento actual
  novelId: ObjectId,
  slot: Number,              // estable, para la URL
  order: Number,             // orden de lectura
  kind: "chapter"|"prologue"|"epilogue"|"interlude"|"special"|"extra",
  number: Number|null,       // número global
  seasonId: ObjectId|null, seasonOrder: Number|null,
  title: String,
  content: String,           // texto ORIGINAL, sin modificar (máx. 2 MB validado)
  contentHash: String,       // sha256 del contenido, para duplicados e integridad
  wordCount: Number,
  status: "published" | "draft" | "importing",
  source: { type: "legacy"|"manual"|"import", importJobId: ObjectId|null, fileName: String|null },
  createdAt, updatedAt
}
// índices:
//   { novelId: 1, slot: 1 }            único
//   { novelId: 1, order: 1 }
//   { novelId: 1, kind: 1, number: 1 } único parcial (solo si number != null) → impide dos "Capítulo 8"
//   { novelId: 1, contentHash: 1 }
//   { "source.importJobId": 1 }
```

### 4.3 `novels`: solo campos opcionales nuevos
```js
chapterStore: "embedded" | "collection",  // ausente = "embedded" (comportamiento actual)
chapterCount: Number, lastChapterNumber: Number|null,
chaptersVersion: Number                    // sube con cada cambio de capítulos (control de conflictos)
// `chapters` (array actual) NO se borra ni se modifica: queda como copia de respaldo.
```

### 4.4 `chapterrevisions` (colección nueva): copia anterior de un capítulo antes de reemplazarlo
```js
{ _id, chapterId, novelId, title, content, contentHash, replacedAt, replacedBy, reason: "import"|"edit", importJobId }
```

### 4.5 `importjobs` (colección nueva): cada importación es un trabajo con estados
```js
{
  _id, novelId, seasonId, createdBy,
  file: { name, sizeBytes, sha256, format: "json"|"markdown"|"text", formatVersion },
  status: "analyzed" | "importing" | "completed" | "failed" | "rolled_back",
  plan: [{                       // lo que confirmaste en la vista previa
    key: String,                 // id estable del elemento en el archivo
    kind, number, title, seasonOrder, order, slot,   // slot reservado al confirmar
    contentHash, wordCount,
    action: "create" | "skip" | "replace",
    targetChapterId: ObjectId|null,                  // solo para replace
    done: Boolean
  }],
  batches: { size: Number, total: Number, completed: [Number] },
  warnings: [String], errors: [{ at, message }],
  memory: { items: Number, done: Boolean },
  createdAt, updatedAt, completedAt
}
```

### 4.6 `memoryitems` (colección nueva): memoria narrativa separada del texto
Cada dato es un documento propio, con estado y procedencia. **No es un documento único gigante:** así se puede editar, filtrar y auditar.
```js
{
  _id, novelId, seasonId: ObjectId|null,
  category: "character" | "relationship" | "psychology" | "ability" | "power_level" | "place" |
            "organization" | "event" | "timeline" | "conflict" | "mystery" | "revelation" |
            "next_chapter_plan" | "forbidden_yet" | "world_rule" | "continuity_rule" |
            "character_state" | "chapter_summary" | "synopsis" | "note",
  status: "canon" | "planned" | "pending" | "discarded",
  name: String,              // "Kael", "La Torre Negra", "Sistema de rangos"
  text: String,              // descripción tal como la escribió el autor o ChatGPT
  data: Object,              // campos estructurados según la categoría (ver §6)
  evidence: [{ chapterNumber, chapterId }],  // OBLIGATORIO si status = "canon"
  plannedFor: { seasonNumber, chapterNumber } | null,    // para "planned"
  asOfChapter: Number|null,  // character_state: "estado al final del capítulo 30"
  origin: { type: "import"|"manual", importJobId, fileName },
  supersededBy: ObjectId|null,   // un estado nuevo reemplaza al anterior sin borrarlo
  createdAt, updatedAt
}
// índices: { novelId: 1, status: 1, category: 1 }, { novelId: 1, seasonId: 1 }
```

## 5. Formato de intercambio JSON (versión 1)

**Reglas:**
- `format` y `version` son obligatorios.
- Los capítulos llevan su texto **completo**.
- La memoria separa `canon`, `pending` y `planned`.
- Lo marcado como `canon` necesita `evidence` (capítulos donde ocurrió).
- ChatGPT **no** calcula hashes: la integridad se comprueba con números de capítulo declarados, recuentos de palabras aproximados y un marcador de fin por capítulo.

```json
{
  "format": "app-novelas.season",
  "version": 1,
  "generatedAt": "2026-12-15",
  "generator": "ChatGPT",
  "novel": {
    "id": null,
    "title": "Noctis — Rey Fantasma",
    "synopsis": "Kael, un heredero dado por muerto, despierta como espectro en el reino que lo traicionó.",
    "genres": ["Fantasía oscura"]
  },
  "season": {
    "number": 1,
    "title": "El despertar",
    "description": "Kael descubre su naturaleza fantasma y la conspiración del Consejo.",
    "status": "complete",
    "declaredChapterCount": 3,
    "firstChapterNumber": 1,
    "lastChapterNumber": 2,
    "includesSpecials": ["prologue"]
  },
  "chapters": [
    {
      "kind": "prologue",
      "number": null,
      "seasonOrder": 1,
      "title": "Prólogo — La noche de las campanas",
      "content": "Las campanas de Velmora sonaron trece veces aquella noche.\n\n—Nadie toca trece campanadas —susurró la guardia.",
      "wordCount": 18,
      "complete": true,
      "end": "FIN DEL PRÓLOGO"
    },
    {
      "kind": "chapter",
      "number": 1,
      "seasonOrder": 2,
      "title": "Capítulo 1 — El despertar",
      "content": "Kael abrió los ojos en una cripta sin puertas.\n\n***\n\nSus manos atravesaron la piedra.",
      "wordCount": 17,
      "complete": true,
      "end": "FIN DEL CAPÍTULO 1"
    },
    {
      "kind": "chapter",
      "number": 2,
      "seasonOrder": 3,
      "title": "Capítulo 2: La traición",
      "content": "El Consejo celebraba su coronación falsa.\n\n—Él está muerto —dijo Liria—. Lo enterré yo misma.",
      "wordCount": 17,
      "complete": true,
      "end": "FIN DEL CAPÍTULO 2"
    }
  ],
  "memory": {
    "asOfChapter": 2,
    "canon": {
      "characters": [
        {
          "name": "Kael",
          "appearance": "Alto, cabello negro, ojos grises que brillan al usar su poder.",
          "currentState": "Espectro; no puede tocar objetos vivos.",
          "evolution": "De heredero confiado a superviviente desconfiado.",
          "abilities": ["Atravesar materia inerte"],
          "evidence": [1]
        }
      ],
      "relationships": [
        { "between": ["Kael", "Liria"], "type": "antigua prometida", "state": "Ella cree que él murió", "evidence": [2] }
      ],
      "places": [{ "name": "Velmora", "description": "Capital del reino", "evidence": [0, 1] }],
      "organizations": [{ "name": "El Consejo", "description": "Gobierna tras la muerte del rey", "evidence": [2] }],
      "powerSystem": {
        "description": "Los espectros dominan la materia inerte; la materia viva les resiste.",
        "levels": [{ "name": "Eco", "order": 1 }, { "name": "Sombra", "order": 2 }],
        "evidence": [1]
      },
      "events": [
        { "chapter": 1, "summary": "Kael despierta en la cripta como espectro.", "important": true }
      ],
      "timeline": [{ "when": "Noche de las trece campanadas", "event": "Muerte aparente de Kael", "evidence": [0] }],
      "worldRules": [{ "rule": "Un espectro no puede cruzar agua bendita.", "evidence": [1] }],
      "characterStates": [{ "name": "Kael", "asOfChapter": 2, "state": "Oculto en la cripta, nivel Eco." }],
      "chapterSummaries": [
        { "chapter": 0, "kind": "prologue", "summary": "La noche de las trece campanadas." },
        { "chapter": 1, "summary": "Kael despierta y descubre que atraviesa la piedra." },
        { "chapter": 2, "summary": "El Consejo celebra una coronación; Liria afirma haber enterrado a Kael." }
      ]
    },
    "pending": {
      "mysteries": [{ "name": "¿Quién tocó la decimotercera campanada?", "introducedIn": 0 }]
    },
    "planned": {
      "revelations": [{ "summary": "Liria tocó la campanada para salvar a Kael.", "plannedFor": { "season": 2, "chapter": 40 } }],
      "nextChapters": [{ "chapter": 3, "plan": "Kael sale de la cripta por los túneles." }],
      "mustNotHappenYet": [{ "summary": "Kael no debe recuperar el cuerpo antes de la temporada 3." }]
    },
    "continuityRules": ["Kael no puede hablar con los vivos hasta alcanzar el nivel Sombra."]
  },
  "integrity": {
    "declaredChapterCount": 3,
    "chapterNumbers": [1, 2],
    "specials": ["prologue"],
    "endMarkers": true,
    "notes": "Temporada completa."
  }
}
```

**Validación del JSON** (con un validador propio, sin dependencias):
- `format` y `version` conocidos;
- tipos y longitudes;
- `content` no vacío;
- `number` entero o `null` según `kind`;
- `seasonOrder` sin repeticiones;
- `canon` sin `evidence` → aviso, y el elemento se importa como `pending` salvo que lo confirmes;
- `planned` con `plannedFor` en un capítulo ya importado → aviso "¿ya ocurrió?", sin cambiarlo solo.

## 6. Formato Markdown compatible (versión 1)

Pensado para que ChatGPT lo genere sin errores y para que se pueda leer a simple vista.

```markdown
---
formato: app-novelas.temporada
version: 1
novela: Noctis — Rey Fantasma
temporada: 1
titulo_temporada: El despertar
estado: completa
capitulos_declarados: 3
---

# Sinopsis
Kael, un heredero dado por muerto, despierta como espectro en el reino que lo traicionó.

# Capítulos

## Prólogo — La noche de las campanas
Las campanas de Velmora sonaron trece veces aquella noche.

—Nadie toca trece campanadas —susurró la guardia.
<!-- fin: prologo -->

## Capítulo 1 — El despertar
Kael abrió los ojos en una cripta sin puertas.

***

Sus manos atravesaron la piedra.
<!-- fin: capitulo 1 -->

## Capítulo 2: La traición
El Consejo celebraba su coronación falsa.

—Él está muerto —dijo Liria—. Lo enterré yo misma.
<!-- fin: capitulo 2 -->

# Memoria narrativa (hasta el capítulo 2)

## Canon confirmado
### Personajes
- **Kael** — Alto, cabello negro, ojos grises. Espectro; no puede tocar objetos vivos. (caps. 1, 2)
### Lugares
- **Velmora** — Capital del reino. (prólogo, cap. 1)
### Reglas del mundo
- Un espectro no puede cruzar agua bendita. (cap. 1)
### Estado de los personajes al final
- **Kael** — Oculto en la cripta, nivel Eco.

## Información pendiente
- ¿Quién tocó la decimotercera campanada? (introducido en el prólogo)

## Planes futuros
- [revelación · T2 cap. 40] Liria tocó la campanada para salvar a Kael.
- [no antes de T3] Kael no debe recuperar el cuerpo.
- [cap. 3] Kael sale de la cripta por los túneles.
```

**Reglas del Markdown:**
- Cabecera `---` con `clave: valor`, una por línea; no hace falta YAML completo.
- Cada capítulo empieza con un encabezado `##` que coincide con un patrón reconocido y termina con `<!-- fin: … -->`.
  - El comentario no se ve en los visores de Markdown, pero permite detectar capítulos cortados.
- Dentro de un capítulo se permiten `###` o más, separadores `***` y diálogos con raya (—).
  - Un `##` interno solo se toma como capítulo nuevo si coincide con un patrón de capítulo.
- La sección `# Memoria narrativa` es opcional. El estado de cada elemento sale de la sección donde está:
  - `Canon confirmado` → `canon`;
  - `Información pendiente` → `pending`;
  - `Planes futuros` → `planned`.
- Para memoria muy estructurada se recomienda el JSON. El Markdown se importa como elementos de texto dentro de su categoría.

## 7. Detección de capítulos (archivos con o sin formato)

El analizador (`lib/import/`) es JavaScript puro y compartido: corre en el navegador para la vista previa y en el servidor para volver a validar.

**Patrones de encabezado reconocidos** (con o sin `#`, `**…**` o MAYÚSCULAS):

| Patrón | Resultado |
|---|---|
| `Capítulo 12 — Título`, `Capítulo 12: Título`, `Capítulo 12. Título`, `CAPÍTULO 12 - TÍTULO`, `Cap. 12`, `Chapter 12` | `kind: chapter`, `number: 12` |
| `Capítulo doce`, `Capítulo XII` | número convertido (en letras hasta 199, romanos), con aviso |
| `Prólogo`, `Prefacio` | `prologue` |
| `Epílogo` | `epilogue` |
| `Interludio`, `Intermedio` | `interlude` |
| `Capítulo especial`, `Extra`, `Especial: …`, `Bonus` | `special` / `extra` |
| `Capítulo 12.5` | `special`, sin número (aviso) |

**Modos:**
1. **Estricto:** el archivo trae la cabecera `formato: app-novelas.temporada` o es JSON v1. Se exige el marcador de fin.
2. **Flexible:** cualquier `.md` o `.txt` (un chat pegado tal cual). Usa los patrones de arriba y marca cada decisión dudosa para revisarla.

**Ambigüedades que se marcan para revisión en vez de resolverlas solo:**
- texto antes del primer encabezado (¿sinopsis o capítulo sin título?);
- encabezados de capítulo dentro de un diálogo o cita;
- dos encabezados seguidos sin texto;
- un capítulo con menos de 300 palabras o con más de 4 veces la mediana (¿falta una división?);
- el mismo número dos veces;
- frases de ChatGPT que no son narrativa, como "¿Quieres que continúe?", "Aquí tienes el capítulo", "[continúa]", "(resto igual)", "…y así sucesivamente" o "Resumen del capítulo".
  - Se **señalan**, nunca se borran; puedes recortarlas en la vista previa.

## 8. Integridad del archivo y contenido incompleto

ChatGPT no siempre puede recuperar textos antiguos de una conversación larga: puede resumirlos, recortarlos o parafrasearlos. El sistema **no puede saber** si un texto es idéntico al que se escribió en el chat, pero sí detectar señales:

| Comprobación | Resultado |
|---|---|
| Números de capítulo: huecos y duplicados respecto al propio archivo **y** a lo ya publicado | Error (bloquea), salvo que lo aceptes explícitamente |
| `declaredChapterCount` frente a capítulos detectados | Error si no coinciden |
| Falta el marcador de fin, o el capítulo termina a mitad de frase | Aviso: "posible capítulo cortado" |
| `wordCount` declarado frente a palabras reales (±25 %) | Aviso |
| Capítulo mucho más corto que la mediana de la novela | Aviso: "¿es un resumen?" |
| Frases de relleno de ChatGPT (§7) | Aviso con la línea exacta |
| El capítulo ya existe con el mismo hash | Se propone "omitir" (duplicado exacto) |
| El capítulo existe con el mismo número y otro texto | Conflicto: hay que elegir |
| Texto muy parecido a un capítulo existente (similitud ≥ 0,8 en una muestra) | Aviso: "posible versión reescrita de X" |
| El mismo archivo (mismo SHA-256) ya se importó | Aviso con enlace a esa importación |

**Recomendación de flujo para no depender de la memoria de ChatGPT:** exportar **por bloques mientras escribes**, en vez de pedir 30 capítulos al final.
- El importador acepta **varios archivos de la misma temporada** y los une por número.
- Admite importaciones incrementales: los capítulos 1–10 hoy y los 11–20 la semana próxima.
- Avisa de los huecos entre importaciones.

## 9. Pantalla de importación (Admin → "Importar temporada")

Un asistente de 6 pasos:

```
┌─ Importar temporada ───────────────────────────────────────────────────────┐
│ ① Destino   ② Archivo   ③ Análisis   ④ Revisión   ⑤ Memoria   ⑥ Importar   │
├────────────────────────────────────────────────────────────────────────────┤
│ ① Novela: [Noctis — Rey Fantasma ▼]  (o + Nueva novela)                    │
│   Temporada: [Temporada 1 · El despertar ▼]  (o + Nueva temporada)         │
│   Estado al importar: (•) Publicados  ( ) Borrador                         │
│                                                                            │
│ ② [ Arrastra aquí .md / .json / .txt — o pega el texto ]  (varios archivos)│
│                                                                            │
│ ③ Resultado del análisis                                                   │
│   ✔ 31 elementos: 1 prólogo · 30 capítulos (1–30) · 0 especiales           │
│   ✖ Falta el capítulo 17 (declarados: 31)          [Ver detalle]           │
│   ⚠ Cap. 22: sin marcador de fin, termina en "y entonces"                  │
│   ⚠ Cap. 9: contiene "¿Quieres que continúe?" (línea 212)                  │
│   ⚠ Cap. 3: idéntico al ya publicado → se omitirá                          │
│                                                                            │
│ ④ Revisión (editable)                                                      │
│  #  Tipo      Nº  Título                       Palabras Estado     Acción   │
│  1  Prólogo   –   Prólogo — La noche de…        1.210  Nuevo      [Crear▼] │
│  2  Capítulo  1   Capítulo 1 — El despertar     3.402  Nuevo      [Crear▼] │
│  4  Capítulo  3   Capítulo 3 — El regreso       3.010  Duplicado  [Omitir▼]│
│  9  Capítulo  8   Capítulo 8: La torre          2.980  Conflicto  [Elegir▼]│
│     ▸ Ver texto  ▸ Comparar con el publicado  ▸ Dividir aquí  ▸ Unir con anterior│
│  Editable: tipo, número, título, orden y temporada. El TEXTO es de solo    │
│  lectura (dividir y unir no cambian ni un carácter).                       │
│                                                                            │
│ ⑤ Memoria: 42 elementos — Canon 30 · Pendiente 5 · Planes 7                │
│   [✓] Importar memoria   ⚠ 3 elementos "canon" sin capítulo de evidencia   │
│                                                                            │
│ ⑥ Resumen: crear 29 · omitir 1 · reemplazar 0 · conflictos sin resolver 0  │
│   [Importar]  → barra por lotes: 3/4 ✓ … [Reintentar] [Cancelar]           │
│   Al terminar: [Ver temporada] [Deshacer esta importación]                 │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Reemplazar** solo aparece en los conflictos y exige escribir el número del capítulo para confirmar. La versión anterior se guarda en `chapterrevisions`.
- **Errores bloqueantes** (hueco, recuento declarado distinto): el botón Importar queda desactivado hasta que los resuelvas o marques "Importar de todos modos (temporada incompleta)".
- **Borrador local:** la vista previa se guarda en el navegador, así que una recarga no pierde la revisión.

## 10. Importación por lotes y recuperación ante errores

1. **Análisis en el navegador.** El archivo no viaja entero al servidor: evita el límite de 4,5 MB por petición de Vercel.
2. `POST /api/admin/imports` → crea el `importjob` con el **plan** (sin textos):
   - el servidor vuelve a validar;
   - reserva los `slot`;
   - comprueba duplicados frente a la base de datos.
3. `PUT /api/admin/imports/{id}/batches/{n}` → lotes de **10 capítulos o 2 MB como máximo**:
   - el servidor comprueba que el `contentHash` de cada texto coincide con el plan;
   - inserta con `status: "importing"`, de forma **idempotente** (`upsert` por `novelId + slot`): reenviar un lote no duplica nada.
4. **Fallo de red o del servidor:**
   - la barra muestra el lote fallido y **Reintentar** reenvía solo los lotes pendientes (`batches.completed`);
   - si cierras la pestaña, "Importaciones pendientes" permite **Reanudar** (vuelves a elegir el mismo archivo y se comprueba su SHA-256) o **Deshacer**.
5. `POST /api/admin/imports/{id}/memory` → elementos de memoria en lotes.
6. `POST /api/admin/imports/{id}/complete`:
   - comprueba que todos los lotes están hechos;
   - pasa los capítulos de `importing` a `published` o `draft`;
   - actualiza los contadores de la novela y la temporada (`chaptersVersion`+1).
   - **Hasta este paso los lectores no ven nada:** no hay temporadas a medias publicadas.
7. `POST /api/admin/imports/{id}/rollback`:
   - borra los capítulos y la memoria creados por ese trabajo;
   - restaura las revisiones reemplazadas;
   - el trabajo queda como `rolled_back`, como historial.

No se asume atomicidad entre peticiones: el estado del trabajo es la única fuente de verdad.

## 11. Memoria narrativa: canon frente a planes

| Estado | Significado | Regla |
|---|---|---|
| `canon` | Ya ocurrió en los capítulos | Exige `evidence` (capítulo). Se muestra en verde |
| `pending` | Misterio o dato aún no revelado | Se muestra en ámbar |
| `planned` | Idea a futuro: revelaciones, próximos capítulos, "no debe ocurrir todavía" | Se muestra en azul con la etiqueta **PLAN**. Nunca aparece en el bloque "Canon" del contexto |
| `discarded` | Plan descartado o canon retirado | Oculto por defecto, no se borra |

- **Un plan no pasa a canon solo:** cuando importas el capítulo para el que estaba previsto (`plannedFor`), la app pregunta "¿Ocurrió?" con los botones Sí (pasa a canon con evidencia), No o Aplazar.
- **Estados de personaje** (`character_state`) con `asOfChapter`: el nuevo sustituye al anterior mediante `supersededBy`, sin borrarlo, así que queda la historia de cómo evolucionó el personaje.
- **Resúmenes por capítulo** (`chapter_summary`): viven en la memoria, nunca dentro del capítulo.
- **Edición en el admin:** pestaña "Memoria" con filtros por categoría, estado y temporada.
- **IA:** la app **no** genera memoria con IA en esta fase. Si más adelante se añade, sus propuestas entrarían como `pending` con el origen `ai-suggestion` y requerirían tu aprobación.

## 12. Exportación

| Qué | Formatos | Notas |
|---|---|---|
| Capítulo | MD, JSON | |
| Temporada | MD, JSON (formato v1) | Opcional: incluir la memoria de esa temporada |
| Novela completa | MD, JSON | Por temporadas, con los especiales en su sitio |
| Memoria | MD, JSON | Por estado: Canon / Pendiente / Planes |
| Paquete | JSON v1 o MD (capítulos + memoria en un solo archivo) | Sin ZIP para no añadir dependencias; un ZIP sin compresión es posible más adelante |

- **Exportación sin límites:** el navegador pide los capítulos en páginas de 50 (`GET /api/admin/novels/{id}/chapters?from=&limit=`) y monta el archivo localmente. Así no hay límite de respuesta en Vercel ni memoria excesiva en el servidor.
- **Ida y vuelta:** exportar e importar el mismo archivo da "0 cambios, todo duplicado exacto". Habrá una prueba automática.

### Archivo de contexto para continuar en ChatGPT

Un `.md` pensado para adjuntarlo a un chat nuevo. Tamaño configurable (objetivo menos de 60.000 palabras):

1. **Instrucciones para ChatGPT:**
   - qué es canon y qué es plan;
   - no contradecir el canon y no adelantar lo marcado como "no debe ocurrir todavía";
   - al terminar cada bloque, entregarlo en el formato v1 (incluye la plantilla).
2. **Ficha:** sinopsis, géneros y temporadas con su resumen.
3. **Canon:**
   - personajes con su estado al último capítulo;
   - relaciones, lugares y organizaciones;
   - sistema de poder;
   - reglas del mundo y de continuidad;
   - cronología.
4. **Pendiente:** misterios abiertos.
5. **Planes:** revelaciones futuras, planes de próximos capítulos y lo que no debe ocurrir todavía (en una sección separada y rotulada).
6. **Resúmenes** de todos los capítulos (una o dos líneas cada uno).
7. **Texto completo de los últimos N capítulos** (por defecto 2) para conservar tono y estilo.
8. **Siguiente capítulo esperado:** "Capítulo 31 (Temporada 2, posición 1)".

## 13. Compatibilidad con las novelas existentes

1. **Sin migrar, nada cambia:** las novelas sin `chapterStore` (todas hoy) siguen leyendo del array como ahora. La lectura se centraliza en `lib/novelQueries.js`, que ya existe.
2. **Migración de COPIA** (`scripts/migrations/2026-12-chapters-collection.mjs`, primero `--target test`):
   - por cada capítulo del array crea un documento en `chapters` con el **mismo `_id`**, `slot` = índice actual, `order` = (índice+1)·1000, título y texto **idénticos**, `contentHash`, `source.type = "legacy"`;
   - `number`: el número del título cuando es inequívoco; `null` y un aviso en el informe cuando hay conflicto (el 36 que falta, el 8 repetido);
   - `kind`: según el título (Prólogo, Epílogo…), y `chapter` por defecto;
   - `seasonId`: `null`, que se muestra como "Sin temporada" (ver decisión 3);
   - verificación por novela: misma cantidad, mismo orden y mismo SHA-256 para cada capítulo;
   - solo si todo coincide pone `chapterStore: "collection"` en esa novela.
3. **El array `chapters` no se toca**, como respaldo. Su eliminación sería otra decisión futura y explícita.
4. **URL y progreso:** `/novel/[id]/45` busca `slot 45`, que es el mismo capítulo de siempre, y el progreso guardado (índice) sigue siendo válido.
5. **Admin:** el editor de novela deja de cargar y guardar todos los capítulos de una vez y pasa a editar capítulo a capítulo, con su propia versión (409).
   - Mientras una novela siga en `embedded`, el editor actual sigue funcionando.
6. **IA:** `generate-chapter` y el resto de rutas de IA reciben los capítulos desde el admin; se adapta solo la forma de obtenerlos.
7. **Mangas:** sin cambios (no hay referencias a capítulos de novela).

## 14. Plan de implementación por etapas

Cada etapa lleva su propio commit, pruebas e informe, y espera tu aprobación.

| Etapa | Contenido | Toca la base |
|---|---|---|
| **T1. Analizador y validador** | `lib/import/` (JSON v1, Markdown v1, modo flexible, integridad, frases de relleno), plantillas y "prompt para ChatGPT", página **"Probar archivo"** que solo analiza, sin guardar | No |
| **T2. Modelo de capítulos y temporadas** | Esquemas, migración de colecciones e índices (up/down), copia de capítulos y verificación en la **base de pruebas**, lectura dual según `chapterStore`, smoke de equivalencia | Solo la de pruebas |
| **T3. Temporadas y editor por capítulo** | CRUD de temporadas, lector agrupado por temporada, admin capítulo a capítulo, informe de numeración | Solo la de pruebas |
| **T4. Importador** | `importjobs`, lotes idempotentes, reanudar, deshacer, revisiones, pantalla de 6 pasos | Solo la de pruebas |
| **T5. Memoria narrativa** | `memoryitems`, importación desde JSON y MD, editor, "¿Ocurrió?" | Solo la de pruebas |
| **T6. Exportación y contexto** | MD, JSON, paquete y contexto para ChatGPT; prueba de ida y vuelta | No |
| **T7. Paso a producción** (con tu autorización explícita) | `migrate:auth up` y migración de colecciones; copia de capítulos novela a novela con verificación; despliegue | **Sí** |

Haciendo **T1 primero** puedes probar archivos reales de ChatGPT y ajustar el formato antes de tocar la base de datos.

## 15. Pruebas necesarias

**Analizador:**
- los tres estilos de título reales, más MAYÚSCULAS, negritas, `#`, romanos y números en letras;
- prólogo, epílogo, interludio, especial y 12.5;
- texto previo al primer capítulo;
- encabezados dentro de diálogos;
- archivo de 200 capítulos (rendimiento);
- CRLF y BOM;
- frases de relleno;
- capítulos cortados sin marcador.

**Integridad:**
- hueco en la numeración (como el 36);
- número duplicado (como el 8);
- recuento declarado distinto;
- `wordCount` desviado;
- canon sin evidencia;
- un plan cuyo capítulo ya existe.

**Preservación:** el texto importado es igual byte a byte al del archivo (SHA-256), incluidos espacios, rayas y `***`.

**Duplicados:** duplicado exacto, mismo número con otro texto, texto muy parecido y el mismo archivo importado dos veces.

**Lotes:**
- reenviar el mismo lote no duplica;
- fallo a mitad y reanudar;
- deshacer restaura los reemplazos;
- nada es visible antes de `complete`.

**Migración** (base de pruebas):
- copia idéntica, con el mismo `_id`, `slot` = índice y el mismo SHA-256;
- ejecutarla dos veces no duplica;
- `down` vuelve a `embedded`;
- las URL antiguas y el progreso guardado siguen funcionando.

**Límites:**
- una novela de 1.000 capítulos sintéticos de 40 KB: índice, lectura, importación y exportación;
- ningún documento pasa de 16 MB.

**Permisos:** las rutas `/api/admin/*` nuevas protegidas con `withAuth` y comprobación de dueño (incluidas en `routeInventory.test.js`).

**Exportación:** ida y vuelta sin cambios; el contexto separa canon y planes; el tamaño respeta el límite.

**Regresión:** smoke del lector (232), smoke de seguridad (108) e integración (60).

## 16. Riesgos y reversión

| Riesgo | Mitigación | Reversión |
|---|---|---|
| Error en la copia de capítulos | Verificación por hash antes de cambiar `chapterStore`; el array original intacto | `chapterStore` → `embedded` (al instante, por novela) |
| Capítulos creados después del cambio no están en el array | `scripts/…chapters-collection.mjs down` los vuelve a añadir al array si caben, y si no, avisa | Script `down` |
| Importación a medias | Capítulos `importing` invisibles, trabajo con estados | "Deshacer importación" |
| Reemplazo por error | Confirmación escrita y `chapterrevisions` | Restaurar la revisión |
| ChatGPT entrega texto resumido o cortado | Avisos de integridad, comparación con lo publicado y flujo por bloques | Deshacer o reemplazar con la revisión |
| La memoria confunde plan y canon | Estados separados, `evidence` obligatoria, "¿Ocurrió?" | Cambiar estado (sin borrar) |
| Colecciones nuevas | Migraciones up/down, solo aditivas | `down` borra solo las colecciones nuevas |
| Límite de 4,5 MB de Vercel | Análisis en el navegador y lotes de 2 MB o menos | — |

## 17. Decisiones que necesito de ti

1. **Almacenamiento:** ¿apruebas la opción **B** (colecciones `chapters` y `seasons`, copia no destructiva y `chapterStore` por novela)?
2. **Número de los capítulos existentes:** ¿sacarlo del título cuando es inequívoco y dejar en `null` los conflictos, con un informe para revisarlos? Recomendado. La alternativa es dejarlo siempre en `null`.
3. **Capítulos existentes:** ¿quedan en "Sin temporada" hasta que los asignes, o la migración crea una "Temporada 1" con todos? Recomiendo "Sin temporada" más una herramienta para asignar rangos.
4. **Capítulos importados:** ¿se publican al confirmar, o quedan en borrador por defecto? Recomiendo elegirlo en el paso ①, con "Publicados" por defecto.
5. **Orden de etapas:** ¿empezamos por **T1** (analizador y "Probar archivo", sin tocar la base de datos)?
