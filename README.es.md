# Despeses

Una app de gastos personales que alojas tú. Lee tus cuentas del banco, clasifica cada movimiento y te enseña adónde va el dinero. Se instala en el móvil como una app.

[English](README.md) · Notas técnicas (en catalán): [docs/desenvolupament.md](docs/desenvolupament.md)

- **Tu propia copia.** Funciona en tu cuenta de Cloudflare, con tu base de datos. Nadie más tiene acceso y no hay seguimiento.
- **Tus bancos, sólo lectura,** con [Enable Banking](https://enablebanking.com), dos veces al día. También puedes añadir movimientos a mano o importar archivos CSV y Excel.
- **Aprende de ti.** Las categorías siguen tus reglas y lo que elegiste la última vez.
- **Gastos compartidos,** reembolsos y dinero que te deben.
- **Tarjeta de comida con Apple Pay** (opcional): un atajo del iPhone añade solo cada pago de Edenred. [Cómo configurarlo](docs/apple-pay.es.md).
- **Funciona sin conexión** y envía los cambios cuando la recuperas.
- **Siete idiomas:** catalán, español, inglés, francés, italiano, portugués y alemán.

## Antes de empezar

Necesitas cuentas gratuitas en GitHub, Cloudflare y Enable Banking, y algo de paciencia: nadie la mantendrá por ti.

**El modo gratuito de Enable Banking es para uso personal y no comercial, y sólo lee cuentas tuyas que hayas vinculado en su panel.** Mira sus condiciones antes de registrarte. Sin él, la app funciona igual con movimientos a mano y archivos importados.

La app usa una sola moneda. Las cuentas y los movimientos en otras monedas no se añaden.

## Instalar

### 1. Copia el código

Pulsa **Fork** arriba en esta página. Tu copia sólo guarda código. Tus datos y claves nunca van ahí.

### 2. Publícala en Cloudflare

1. En [Cloudflare](https://dash.cloudflare.com), ve a **Workers & Pages → Create application → Continue with GitHub** y elige tu copia. Si no sale en la lista, da acceso a la aplicación de Cloudflare en GitHub, en **Only select repositories**, y recarga la página.
2. En el nombre del proyecto pon `despeses`, tal cual. En build command pon `npm run build` y en deploy command, `npx wrangler deploy`. Apaga **Enable Preview builds**.
3. Pulsa **Deploy**. Cloudflare crea a la vez una base de datos vacía.
4. Abre la dirección del Worker (acaba en `workers.dev`). La app está cerrada hasta que pongas una clave.

### 3. Fija tu base de datos

Así una actualización nunca puede empezar con una base nueva y vacía.

1. En Cloudflare, abre **Storage & databases → D1**, elige la base creada en el paso 2 y copia su **Database ID**.
2. En el Worker, ve a **Settings → Builds**. En **Variables and secrets**, añade la variable de build `D1_DATABASE_ID` con ese identificador.
3. En el mismo sitio, cambia el deploy command a `npm run deploy` y pulsa **Save**.

### 4. Pon tu clave

1. Abre la dirección de tu app. Te propone una clave larga, creada en tu dispositivo. Cópiala y guárdala en el gestor de contraseñas.
2. En el Worker, ve a **Settings → Variables and Secrets → Add**. Elige el tipo **Secret**, ponle el nombre `CLAU_ENTRADA` y pega la clave.
3. Pulsa **Deploy**, vuelve a la app y entra.

En cada dispositivo se entra una vez. En el iPhone, abre la dirección en Safari, elige **Compartir → Añadir a pantalla de inicio** y entra desde ahí.

### 5. Sigue lo que dice la app

Te pide idioma, país, moneda y categorías. Después explica cómo conectar Enable Banking y comprueba cada paso. Tendrás que añadir dos secretos más, en el mismo sitio que la clave:

| Secreto | Qué es |
| --- | --- |
| `EB_APP_ID` | El identificador de tu aplicación de Enable Banking (el nombre del archivo `.pem`). |
| `EB_PRIVATE_KEY` | Todo el contenido del archivo `.pem`. |

## Actualizar

En la app, **Ajustes → Versión** te dice si hay una versión nueva. Para tenerla, abre tu copia en GitHub y pulsa **Sync fork**. Cloudflare la publica en unos minutos. Tus datos y ajustes se quedan como están.

Una actualización puede cambiar la base de datos y no tiene marcha atrás: ten las copias activadas.

## Copias de seguridad

Cloudflare guarda 7 días de historial en el plan gratuito ([D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)). La app también puede guardar una copia semanal en un repositorio **privado** tuyo de GitHub:

1. Crea un repositorio privado.
2. Crea un token *fine-grained* que sólo acceda a ese repositorio, con **Contents: read and write**.
3. En el Worker, añade la variable `BACKUP_REPO` (`usuario/repositorio`) y el secreto `GITHUB_BACKUP_TOKEN`.

## Si algo falla

- **«Falta la clave de entrada».** El secreto no está, o no es una clave larga al azar como la que propone la app.
- **La publicación dice que falta `D1_DATABASE_ID`.** No se ha publicado nada. Vuelve al paso 3.
- **El banco se conecta pero no hay cuentas.** Vincúlalas antes en Enable Banking, con **Link accounts**.
- **Un banco deja de funcionar tras conectarlo en otro sitio.** Algunos bancos sólo mantienen el último permiso. Vuelve a conectarlo en **Ajustes → Bancos y cuentas**.
- **Has perdido la clave.** Cambia el secreto en Cloudflare. Habrá que volver a entrar en cada dispositivo.

## Colaborar y licencia

La app está escrita en catalán y castellano. Las demás traducciones no las ha revisado aún ningún nativo: si algo suena mal, abre una incidencia.

Problemas de seguridad: mira [SECURITY.md](SECURITY.md). No pongas nunca datos reales del banco en una incidencia.

[AGPL-3.0](LICENSE). Si dejas que otras personas usen una versión modificada, tienes que ofrecerles su código. Los nombres y logos de los bancos son de sus dueños. Este proyecto no tiene relación con Enable Banking, Cloudflare ni ningún banco, y no ofrece garantías.
