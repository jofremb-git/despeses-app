# Tarjeta de comida con Apple Pay

[English](apple-pay.md) · [Volver a la guía](../README.es.md)

Edenred (Ticket Restaurant) no tiene API para particulares. Si pagas con esa tarjeta desde Apple Wallet, una automatización del iPhone puede enviar cada pago a la app. Entra en la pestaña de revisar, listo para confirmar.

**Qué necesitas**

- Un iPhone con la tarjeta en Cartera. La automatización lee la notificación de Cartera, y eso necesita iOS 27.
- **Entrar con Cloudflare Access,** en vez de con la clave (`CLAU_ENTRADA`). El atajo no funciona con la clave.
- Está probado con Edenred España, en euros y con el iPhone en español. Las demás tarjetas se ignoran.

## 1. Entra con Cloudflare Access

Sáltate este paso si ya usas Access.

1. En Cloudflare, abre **Zero Trust → Access controls → Applications → Create new application** y elige **Self-hosted and private**.
2. Añade estas dos direcciones **a la misma aplicación**, con el dominio de tu Worker. No protejas el resto de la app: ella misma comprueba cada petición.
   - `<tu-worker>.workers.dev/entrar`
   - `<tu-worker>.workers.dev/api/edenred/pagament`
3. Añade una política con la acción **Allow** que incluya sólo tu correo.
4. En el Worker, ve a **Settings → Variables and Secrets** y añade:
   - `ACCESS_TEAM`: el nombre de tu equipo, la primera parte de `<equipo>.cloudflareaccess.com`.
   - `ACCESS_AUD`: el **Application Audience (AUD) Tag** de la aplicación, en **Additional settings**.
5. Abre la app y vuelve a entrar en cada dispositivo. Desde ahora la clave no se usa.

Si te quedas fuera, borra las dos variables y vuelve a valer la clave.

## 2. Crea un token para el atajo

1. Ve a **Zero Trust → Access controls → Service credentials → Create Service Token**. Copia el **Client ID** y el **Client Secret**: el secreto sólo se enseña una vez. Apunta cuándo caduca, porque ese día el atajo deja de funcionar.
2. En la aplicación del paso 1, añade una política con la acción **Service Auth** que incluya sólo ese token.

Este token sólo puede añadir pagos de la tarjeta de comida. No puede leer nada.

## 3. Crea el atajo

En **Atajos**, crea uno llamado «Despeses» que reciba **cualquier entrada**, con estas acciones:

1. **Fecha**: la fecha actual.
2. **Formatear fecha**: formato personalizado `yyyy-MM-dd'T'HH:mm:ss`.
3. **Texto**: la **Entrada del atajo**.
4. **Codificar en Base64** ese texto, con los saltos de línea en **Ninguno**.
5. **Texto**, en una sola línea. Pon la fecha de la acción 2 en los dos sitios, y el resultado de la acción 4 en el último:

   ```
   {"id":"FECHA","data":"FECHA","b64":"BASE64"}
   ```

6. **Añadir a archivo de texto**: añade ese texto a `despeses-pendents.txt`, en una línea nueva.
7. **Obtener archivo** `despeses-pendents.txt`, sin mostrar el selector y sin dar error si no existe.
8. **Dividir texto** por líneas nuevas.
9. **Repetir con cada** línea:
   - **Obtener contenido de URL** `https://<tu-worker>.workers.dev/api/edenred/pagament`. Método **POST**, cuerpo de tipo **Archivo**, con **Ítem de repetición** como archivo. Cabeceras:

     | Cabecera | Valor |
     | --- | --- |
     | `CF-Access-Client-Id` | el Client ID |
     | `CF-Access-Client-Secret` | el Client Secret |
     | `Content-Type` | `application/json` |

   - **Obtener valor del diccionario** `missatge`.
   - **Mostrar notificación** con ese valor.
10. **Eliminar archivos**: el archivo de la acción 7, sin pedir confirmación.

El archivo es una cola: sin conexión, el pago se queda ahí y sale la próxima vez. La app nunca añade dos veces el mismo pago.

## 4. Crea la automatización

1. En **Atajos → Automatización**, crea una con el disparador **Notificación**, de Cartera, que se ejecute inmediatamente.
2. Haz que ejecute el atajo del paso 3 y que le pase la notificación como entrada. Elige el atajo que ya existe: uno nuevo en blanco no hace nada.
3. En el primer pago, elige **Permitir siempre** tanto para el archivo como para la conexión.

Para probarlo sin añadir nada, pon `"prova":1,` justo después de la primera `{` de la acción 5. La notificación enseñará lo que ha entendido la app. Quítalo después.

## Conviene saber

- **Los pagos rechazados** no se añaden.
- **El disparador Transacción** también sirve, enviando `{"id", "data", "comerc", "import"}` (comercio e importe) en vez de `b64`. Salta antes de que responda el banco, así que también entran los pagos rechazados: al revisarlos, márcalos con **No se ha cobrado**.
- **No compartas nunca el atajo** ni lo subas a ningún sitio: lleva tu secreto dentro. Si se escapa, usa **Rotate secret** en Cloudflare y pon el nuevo en el atajo.
