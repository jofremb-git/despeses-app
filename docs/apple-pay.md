# Meal card with Apple Pay

[Español](apple-pay.es.md) · [Back to the guide](../README.md)

Edenred (Ticket Restaurant) has no API for private users. If you pay with that card from Apple Wallet, an iPhone automation can send each payment to the app. It lands in the review tab, ready to confirm.

**What you need**

- An iPhone with the card in Wallet. The automation reads Wallet's notification, which needs iOS 27.
- **Cloudflare Access as your way in,** instead of the key (`CLAU_ENTRADA`). The shortcut doesn't work with the key.
- It has been tested with Edenred Spain, in euros and with the iPhone in Spanish. Other cards are ignored.

## 1. Sign in with Cloudflare Access

Skip this if you already use Access.

1. In Cloudflare, open **Zero Trust → Access controls → Applications → Create new application** and choose **Self-hosted and private**.
2. Add these two addresses **to the same application**, with your Worker's hostname. Don't protect the rest of the app: it checks every request itself.
   - `<your-worker>.workers.dev/entrar`
   - `<your-worker>.workers.dev/api/edenred/pagament`
3. Add a policy with the action **Allow** that includes only your email address.
4. In the Worker, go to **Settings → Variables and Secrets** and add:
   - `ACCESS_TEAM`: your team name, the first part of `<team>.cloudflareaccess.com`.
   - `ACCESS_AUD`: the application's **Application Audience (AUD) Tag**, under **Additional settings**.
5. Open the app and sign in again on each device. From now on the key is not used.

If you get locked out, delete both variables and the key works again.

## 2. Create a token for the shortcut

1. Go to **Zero Trust → Access controls → Service credentials → Create Service Token**. Copy the **Client ID** and the **Client Secret**: the secret is shown only once. Note when it expires, because the shortcut stops working that day.
2. In the application from step 1, add a policy with the action **Service Auth** that includes only that token.

This token can only add meal card payments. It can't read anything.

## 3. Create the shortcut

In **Shortcuts**, create one called «Despeses» that receives **any input**, with these actions:

1. **Date**: current date.
2. **Format Date**: custom format `yyyy-MM-dd'T'HH:mm:ss`.
3. **Text**: the **Shortcut Input**.
4. **Base64 Encode** that text, with line breaks set to **None**.
5. **Text**, on a single line. Put the date from action 2 in both places, and the result of action 4 in the last one:

   ```
   {"id":"DATE","data":"DATE","b64":"BASE64"}
   ```

6. **Append to Text File**: add that text to `despeses-pendents.txt`, on a new line.
7. **Get File** `despeses-pendents.txt`, without showing the picker and without failing if it isn't there.
8. **Split Text** by new lines.
9. **Repeat with Each** line:
   - **Get Contents of URL** `https://<your-worker>.workers.dev/api/edenred/pagament`. Method **POST**, request body **File**, with **Repeat Item** as the file. Headers:

     | Header | Value |
     | --- | --- |
     | `CF-Access-Client-Id` | the Client ID |
     | `CF-Access-Client-Secret` | the Client Secret |
     | `Content-Type` | `application/json` |

   - **Get Dictionary Value** `missatge`.
   - **Show Notification** with that value.
10. **Delete Files**: the file from action 7, without confirmation.

The file is a queue: with no connection, the payment stays there and goes out next time. The app never adds the same payment twice.

## 4. Create the automation

1. In **Shortcuts → Automation**, create one with the **Notification** trigger, for Wallet, that runs immediately.
2. Make it run the shortcut from step 3, and pass it the notification as input. Pick the existing shortcut: a new blank one does nothing.
3. On the first payment, choose **Always Allow** for both the file and the connection.

To try it without adding anything, put `"prova":1,` right after the first `{` in action 5. The notification then shows what the app understood. Take it out afterwards.

## Good to know

- **Declined payments** are not added.
- **The Transaction trigger** also works, sending `{"id", "data", "comerc", "import"}` (shop and amount) instead of `b64`. It fires before the bank answers, so declined payments come in too: mark them **Not charged** when you review them.
- **Never share the shortcut** or upload it anywhere: your secret is inside. If it gets out, use **Rotate secret** in Cloudflare and put the new one in the shortcut.
