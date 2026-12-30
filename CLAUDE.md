# Despeses

App personal de despeses que cadascú s'instal·la al seu compte de Cloudflare: web app per a l'iPhone, amb dades bancàries reals. Com s'instal·la, al [README](README.md) i al [README en castellà](README.es.md) (els dos diuen el mateix: si en canvies un, canvia l'altre). Com funciona, a [docs/desenvolupament.md](docs/desenvolupament.md).

El repositori és públic. Res de personal al codi, als exemples, a les proves ni als commits: ni noms, ni comptes, ni dades de banc de debò.

## Desplegament

**Fusionar a `main` publica l'app** de qui manté el repositori (Cloudflare Workers Builds), i arriba a la resta quan premen «Sync fork». La primera petició migra la base real, sense marxa enrere. Per això, abans de fusionar:

```bash
npm test && npm run typecheck && npm run build
```

Les previsualitzacions de branca de Workers Builds estan apagades expressament: no les tornis a activar. Per això les PR no tenen check de Cloudflare. El build de `main` de vegades queda «queued» una bona estona.

## Provar en local

Amb `.dev.vars` creat (docs/desenvolupament.md), `npm run dev` obre l'app amb una base local buida. Fes servir `http://127.0.0.1:8787`: a `localhost` no s'activa el mode sense connexió. Després de cada canvi a `web/` cal tornar-lo a executar.

Per omplir-la amb dades inventades, amb el servidor en marxa (la primera crida a l'API crea les taules):

```bash
curl -s http://127.0.0.1:8787/api/resum > /dev/null && node scripts/demo-seed.mjs > .wrangler/demo.sql && npx wrangler d1 execute DB --local --file .wrangler/demo.sql
```

Només es pot fer un cop, perquè els identificadors són fixos. Per repetir-ho: atura el servidor, esborra `.wrangler/state`, torna'l a engegar i executa l'ordre. Les proves, mai contra la base real. Si una cosa falla a l'app publicada, diagnostica-la amb dades (`sync_log`, D1), no amb suposicions.

## Fitxers locals

- `CLAUDE.local.md`: el que només val per a la teva instal·lació (comptes, adreces, com hi entres). És fora de Git.
- `drecera/`: les dreceres d'iPhone signades porten la clau secreta. És fora de Git i no se n'ha de fer mai commit.

## Pantalles

- El disseny és universal: prova a 393×852 i a 440×956, i en alemany i francès, que són els més llargs. Som exigents: simetria i marges iguals, mesos de 3 lletres, res que salti o parpellegi, reordenar arrossegant (no amb botons), logos reals dels bancs i cap pista de gestos a la pantalla.
- Després de tocar-ne una, mira-la en un iPhone o emulat; `qa.config.cjs` té la configuració de la skill `qa-iphone`. Si canvies una classe que hi surt, actualitza-la.
- `scripts/qa-iphone-*.cjs`: cadascun prova casos propis i diu a dalt com s'executa; necessiten Playwright (`NODE_PATH` cap a on el tinguis).
- L'app s'obre des de la còpia del mòbil (`web/sw.js`) i s'actualitza sola (`web/src/versio.ts`): uns segons, una versió antiga pot parlar amb l'API nova. L'API ha d'entendre sempre la versió anterior; si no pot ser, `src/shared/compat.ts`. Després de tocar-ho, `node scripts/velocitat/actualitzar.mjs`.
- Un element que no s'ha de perdre en actualitzar-se l'app (i no és un full ni un camp de text) porta `data-ocupat`.
- Sense connexió es llegeix l'última còpia. Els canvis en moviments (afegir, editar, repartir, confirmar, esborrar) passen per la cua (`web/src/cua.ts`): escrits al mòbil abans de tancar el full i enviats després, en ordre i un sol cop. La resta d'escriptures necessiten connexió.
- Una escriptura nova que hi passi ha d'afegir `opStmts(c)` a la seva transacció del Worker i, si canvia una llista, el seu efecte a `cua-vista.ts`. Després de tocar-ho, `node scripts/velocitat/cua.mjs`.
- `web/src/swipe.ts` és l'únic àrbitre de gestos: un gest nou hi entra, no en crea un altre.

## Dades

- L'estructura inicial (`BASE`, a `src/worker/schema.ts`) és la versió 9 i no es toca mai. Els canvis s'afegeixen al final de `MIGRATIONS`, des de la 10.
- Imports en cèntims enters amb signe. Les imputacions d'un moviment sumen sempre el seu import.
- Obrir l'app no consulta mai el banc: la quota diària és petita.
- Un canvi a la classificació pot afectar moviments ja revisats: digues-ho abans.

## Idioma i Git

- Tot text de l'app va dins de `t`, `tn` o `rich` (`web/src/idioma.ts`), i al servidor dins de `T(c, …)` o `new Avis(…)`: el català és la clau i les traduccions són a `web/src/idiomes/` i `src/worker/textos.ts`. `test/idiomes.test.ts` falla si en falta una. No es tradueix res del que ha escrit la persona.
- Interfície en català, de tu, frases curtes i sense tecnicismes. Comentaris nous, en català.
- Una PR per canvi, amb squash. Títol: «Pantalla: què canvia».
