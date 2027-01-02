# Velocitat

Mesures de desembre de 2026: abans, després i quin rang és bo. Tot en local, amb unes 6.500 files inventades; mai contra la base real.

## Resultat

«Usable» és quan la pantalla d'Inici ja surt amb dades i es pot tocar. Els temps són Chromium / WebKit (el motor de Safari).

| Què | Abans | Ara | Rang bo | D'on surt |
|---|---|---|---|---|
| Obrir l'app instal·lada, xarxa bona | 77 / 82 ms | 32 / 45 ms | < 100 ms es nota instantani | [Nielsen](https://www.nngroup.com/articles/response-times-3-important-limits/) |
| Ídem, 4G lenta (Chromium amb CPU ÷4) | 260 / 216 ms | 133 / 45 ms | < 1 s | Nielsen (no talla el fil) |
| Ídem, xarxa molt dolenta (1 s d'anada i tornada) | 1.061 / 1.080 ms | 30 / 45 ms | < 1 s | Nielsen |
| Primera vegada, xarxa bona | 652 / 665 ms | 270 / 271 ms | primer contingut ≤ 1,8 s | [FCP](https://web.dev/articles/fcp) |
| Primera vegada, 4G lenta | 1.438 / 1.395 ms | 971 / 942 ms | ≤ 1,8 s (i contingut principal ≤ 2,5 s) | FCP, [LCP](https://web.dev/articles/lcp) |
| Desar: del toc al full tancat, xarxa bona | 335 ms afegir, 200 ms editar | 37 / 42 ms | < 100 ms | Nielsen, [RAIL](https://web.dev/articles/rail) |
| Ídem, 4G lenta | 434 / 329 ms | 38 / 44 ms | < 100 ms | ídem |
| Ídem, xarxa molt dolenta | 1.330 / 1.176 ms | 36 / 48 ms | < 100 ms | ídem |
| Resposta als tocs (CPU ÷4) | 32–48 ms; obrir el + 112 ms | 24–48 ms; obrir el + 48–176 ms | ≤ 200 ms | [INP](https://web.dev/articles/inp) |
| Fotogrames perduts en lliscar (CPU ÷4) | 0 %, el pitjor 17 ms | igual | ≤ 16 ms per fotograma | RAIL |
| Salts del disseny | 0 | 0 | ≤ 0,1 | [CLS](https://web.dev/articles/cls) |
| Feina que bloqueja en obrir | ≤ 28 ms | ≤ 44 ms | < 200 ms | [TBT](https://web.dev/articles/tbt) |
| Pes per pintar (HTML, CSS i JS, gzip) | 68 kB | 73 kB | < 170 kB | [pressupost](https://web.dev/articles/your-first-performance-budget) |
| JS i CSS que Inici no fa servir | 71 % i 73 % | igual | < 50 % | criteri propi |
| Tornar a primer pla | 6 peticions, 1 repetida, 14 kB | 6, cap repetida, 13 kB | cap repetida | criteri propi |
| Viatges en sèrie a D1 per petició | 2–8 (10 amb el Worker acabat d'arrencar) | 2 (3) | ≤ 2, un per comprovar qui ets i un per les dades | criteri propi |
| Viatges en sèrie en desar | 6 | 4, però ja no s'esperen | — | criteri propi |

Fora de rang només queda el codi que Inici no fa servir. No s'ha tocat: ja és al mòbil i no hi ha cap tasca llarga, així que partir-lo complicaria l'app sense notar-se. Tampoc s'han afegit índexs: la consulta més pesada llegeix uns 8.000 registres i no se'n veu l'efecte.

## Què s'ha canviat

- **Obrir** (`web/sw.js`, `web/src/versio.ts`): s'obre sempre la còpia del mòbil i la versió nova es posa sola quan no molesta.
- **Desar** (`web/src/cua.ts`): el canvi s'escriu al mòbil, el full es tanca i s'envia per sota.
- **Dades** (`src/worker/index.ts`): cada petició comprova qui ets i després ho demana tot de cop.

## Per què un canvi no es perd

1. El full només es tanca quan IndexedDB confirma que el canvi és al disc.
2. S'esborra de la cua només quan el servidor diu que l'ha desat. Si no, es torna a enviar.
3. L'identificador es desa a la mateixa transacció que el canvi: repetit, no s'aplica dos cops.
4. Un canvi més antic que l'últim del mateix moviment no el trepitja: avisa i decideixes tu.
5. Si es confirma una targeta, s'envia el que s'hi veia.

## Si hi ha connexió i els canvis no surten

Comprova primer que la xarxa arribi al Worker (`curl -m 8 https://<la teva adreça>/api/cataleg`; un 401 és que hi arriba). A Espanya, alguns operadors bloquegen adreces de Cloudflare durant els partits de futbol: la resta d'internet va bé i l'app no (vist el 02-01-2027; historial a hayahora.futbol). L'app ho diu a l'avís de dalt i ho torna a provar sola. «Enviar ara» talla l'intent que estigui penjat i en comença un de nou.

Mentre no s'envien, les etiquetes noves ja es poden triar (`withTags`, a `cua-vista.ts`). Els totals i els moviments afegits a mà, en canvi, no surten a les pantalles fins que arriben al servidor.

Límit: si esborres l'app o les dades del lloc amb canvis per enviar, aquells es perden.

## Repetir-ho

Cal Playwright (amb `NODE_PATH` cap a on el tinguis) i el port 8791 lliure. Cada ordre triga menys d'un minut.

```bash
node scripts/velocitat/mesura.mjs pes          # pes i codi sense usar
node scripts/velocitat/mesura.mjs api          # viatges a D1, files llegides, consultes sense índex
node scripts/velocitat/mesura.mjs obrir        # obrir, a Chromium i WebKit, amb tres xarxes
node scripts/velocitat/mesura.mjs tocar        # tocs, gestos i desar
node scripts/velocitat/actualitzar.mjs         # el pas d'una versió a la següent
node scripts/velocitat/cua.mjs                 # matar el navegador mentre desa
```

La xarxa se simula dins del servidor local (40 ms i 20 Mbit/s; 150 ms i 1,6 Mbit/s; 1 s i 1,6 Mbit/s), perquè així també val per al service worker i WebKit. Cada viatge a D1 hi costa 25 ms: és una suposició. Els temps varien uns quants mil·lisegons entre passades.

## Què no es pot saber sense l'iPhone

El temps que triga iOS a obrir l'app abans de carregar-la, la fluïdesa a 120 Hz i quan iOS buida la memòria. Tampoc s'ha mesurat l'app publicada ni la distància real a D1.
