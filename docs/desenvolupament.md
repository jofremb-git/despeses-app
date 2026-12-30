# Notes tècniques

Per instal·lar l'app, al [README](../README.md). Aquí, com funciona per dins i com es prova.

## Estructura

- `src/worker/`: l'API (Hono), la sincronització, el client d'Enable Banking, l'entrada i l'esquema de la base, que es posa al dia sola a la primera petició.
- `src/shared/`: lògica pura (lectura de moviments, classificació, repartiment, mètriques), amb proves a `test/`.
- `web/`: la interfície (Preact i Vite), instal·lable.

## En local

```bash
npm install
cp .dev.vars.example .dev.vars   # DEV_NO_AUTH=1 treu l'entrada, només amb `npm run dev`
npm test
npm run dev                      # http://127.0.0.1:8787
```

## Com funciona

- **Sincronització.** Cada dia a les 6:00 i a les 18:00 UTC, per finestres de 14 dies i amb un màxim d'una consulta per compte i execució: alguns bancs només en deixen unes quatre al dia. Obrir l'app no consulta mai el banc. El botó «Sincronitzar» marca la consulta com a feta per la persona present (PSD2), que no gasta aquesta quota. Només arriben moviments comptabilitzats, amb 1-3 dies de retard.
- **Classificació,** en aquest ordre: les teves regles → el que més has triat amb aquell comerç → el tipus que diu el concepte (nòmina, Bizum, devolució) → targeta de menjar → pistes del nom del comerç → categoria del banc → en blanc. Mai no proposa més d'una categoria.
- **Codis, no noms** (`src/shared/codis.ts`): canviar el nom d'una categoria no canvia les propostes, les icones ni els colors. Les preferències de cada persona són al setting `classificador`.
- **El teu nom als bancs** (`owner_names`): alguns bancs posen el titular com a contrapart en transferències i Bizums; amb això no es confon amb una altra persona.
- **Importar extractes** (CSV o Excel) no duplica entre fitxers. Si després el compte es connecta, els moviments s'hi enganxen.
- **Moviments d'abans d'un tall:** amb el setting `tall`, els moviments de bancs d'aquella data o abans es conserven però no compten. `transactions.historic` ho canvia per a un moviment (`NULL` segons el tall, `0` compta sempre, `1` mai).

## Configuració

Tot es posa al panell del Worker (Settings → Variables and Secrets), mai a `wrangler.toml`; `keep_vars` fa que publicar no ho esborri.

| Què | On |
| --- | --- |
| `D1_DATABASE_ID` | Variable de build de Workers Builds, amb `npm run deploy` com a ordre de desplegament. Si falta, no es publica res, per no acabar en una base buida. |
| `CLAU_ENTRADA` | Secret. Com la que proposa `/entrar`: 32 lletres i números a l'atzar, en grups de quatre. |
| `ACCESS_TEAM`, `ACCESS_AUD` | Variables, si es fa servir Cloudflare Access en comptes de la clau: l'equip de `<equip>.cloudflareaccess.com` i l'AUD de l'aplicació. |
| `EB_APP_ID`, `EB_PRIVATE_KEY` | L'aplicació d'Enable Banking i el contingut del seu `.pem`. |
| `EB_REDIRECT_URL` | Opcional. Si no hi és, `https://<worker>/api/banc/tornada`. Ha d'estar registrada a Enable Banking. |
| `BACKUP_REPO`, `GITHUB_BACKUP_TOKEN` | Repositori privat de les còpies, `usuari/repo`, i token *fine-grained* amb permís només de Contents. |

## Entrar un cop per dispositiu

Hi ha dues maneres d'entrar i cada instal·lació en fa servir una: una clau pròpia o Cloudflare Access. Si hi ha Access, la clau no compta. Sense cap de les dues, l'API ho rebutja tot. En passar d'una a l'altra, o en canviar la clau, cal tornar a entrar a cada dispositiu.

1. A `/entrar` es demana la clau, o Access demana el login i el Worker en comprova el JWT. El dispositiu rep una galeta pròpia (`__Host-despeses`, HttpOnly, Secure, SameSite=Lax, 400 dies que es renoven mentre s'usa). A D1 (taula `devices`) només se'n desa el hash SHA-256.
2. Cada crida a `/api/*` necessita aquesta galeta o un JWT d'Access vàlid. Amb galeta, les escriptures que vénen d'una altra web es rebutgen. Única excepció: `GET /api/banc/tornada`, perquè alguns bancs acaben en un altre dispositiu (un QR al mòbil). Només completa, un sol cop i abans d'una hora, una autorització que ha començat l'app; no recorda el dispositiu ni ensenya res.
3. Ajustos → Dispositius permet donar-ne de baixa: deixen d'entrar a l'instant.

Amb clau (`src/worker/entrar.ts`) s'admeten 10 errors per adreça cada quart d'hora. Amb 100 en total, ja no es compten més, però la clau es continua comprovant: així ningú no et pot deixar fora, i una clau de 160 bits no s'endevina. Els dispositius recordats entren sempre.

Amb Access, només cal protegir `/entrar` (i `/api/edenred/pagament`, amb un token de servei). La resta del domini pot tenir una política «Bypass»: l'app (HTML i JS) no porta dades i és el Worker qui protegeix l'API.

A l'iPhone, l'app instal·lada té les galetes separades de Safari: cal entrar-hi un cop des de la mateixa app.

## Targeta de menjar amb Apple Pay (opcional, només amb Access)

Edenred no té API per a particulars. Si pagues amb la seva targeta des d'Apple Wallet, una automatització de Dreceres pot enviar cada pagament a `POST /api/edenred/pagament`. Queda a Revisar. Com es munta, pas a pas: [apple-pay.es.md](apple-pay.es.md) o, en anglès, [apple-pay.md](apple-pay.md).

- **Què s'hi envia.** `{"id", "data", "comerc", "import"}` (disparador «Transacció»), o `{"id", "data", "b64"}` amb el text de la notificació en base64 (disparador «Notificació»), que llegeix `parseWalletNotice`. Amb `"prova": 1` només es desa al registre. L'`id` evita duplicats; un cos buit no fa res.
- **Rebutjats.** «Transacció» salta abans que respongui el banc: un pagament rebutjat també arriba. Per això surt «Per confirmar», amb «No s'ha cobrat», i si el mateix import entra per un altre compte a ±1 dia es marca com a probablement rebutjat.
- **Autenticació.** Un token de servei de Cloudflare Access (capçaleres `CF-Access-Client-Id` i `CF-Access-Client-Secret`), que només pot cridar aquesta ruta. Una drecera signada porta el secret a dins: no l'has de compartir ni desar a Git.

## Còpies de seguretat

- **Time Travel de D1,** 7 dies al pla gratuït. Restaurar sobreescriu la base i dona un *bookmark* per desfer-ho: `npx wrangler d1 time-travel restore <base> --timestamp=<ISO>`.
- **Còpia setmanal** (`src/worker/backup.ts`), diumenge a les 3:00 UTC: JSON de totes les taules (sense els hash dels dispositius) a `copies/AAAA/AAAA-MM-DD.json` del repositori de `BACKUP_REPO`. `GET /api/copia` en dona l'estat i `POST /api/copia` en fa una ara. Si falla, o fa més de 8 dies de l'última, surt un avís a Inici.
- **Restaurar-la** en una base buida: per a cada taula de `tables`, executa el seu `schema` i insereix-hi les `rows`; després, executa `extres` (índexs i vistes). La taula `devices` deixa-la buida: caldrà tornar a entrar.
- Una base anterior a la versió 9 no s'obre ni es toca.
