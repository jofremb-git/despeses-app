# Despeses

A personal expense tracker you host yourself. It reads your bank accounts, sorts each transaction into a category and shows where your money goes. It installs on your phone like an app.

[Español](README.es.md) · Technical notes (Catalan): [docs/desenvolupament.md](docs/desenvolupament.md)

- **Your own copy.** It runs on your Cloudflare account, with your database. Nobody else has access, and there is no tracking.
- **Your banks, read-only,** through [Enable Banking](https://enablebanking.com), twice a day. You can also add transactions by hand or import CSV and Excel files.
- **It learns from you.** Categories follow your rules and what you chose last time.
- **Shared expenses,** refunds and money people owe you.
- **Meal card with Apple Pay** (optional): an iPhone shortcut adds each Edenred payment on its own. [How to set it up](docs/apple-pay.md).
- **Works offline,** and sends your changes when you're back online.
- **Seven languages:** Catalan, Spanish, English, French, Italian, Portuguese and German.

## Before you start

You need free accounts on GitHub, Cloudflare and Enable Banking, and some patience: nobody will run it for you.

**Enable Banking's free mode is for personal, non-commercial use, and only reads accounts that belong to you and that you have linked in its panel.** Check its terms before you sign up. Without it, the app still works with manual entries and imported files.

The app uses one currency. Accounts and transactions in other currencies are skipped.

## Install

### 1. Copy the code

Press **Fork** at the top of this page. Your fork only holds code. Your data and keys never go there.

### 2. Publish it on Cloudflare

1. In [Cloudflare](https://dash.cloudflare.com), go to **Workers & Pages → Create application → Continue with GitHub** and pick your fork. If it isn't in the list, give Cloudflare's GitHub app access to it, under **Only select repositories**, and reload the page.
2. Set the project name to `despeses`, exactly. Set the build command to `npm run build` and the deploy command to `npx wrangler deploy`. Turn **Enable Preview builds** off.
3. Press **Deploy**. Cloudflare creates an empty database with it.
4. Open the Worker's address (it ends in `workers.dev`). The app is locked until you set a key.

### 3. Pin your database

This makes sure an update can never start with a new, empty database.

1. In Cloudflare, open **Storage & databases → D1**, choose the database created in step 2 and copy its **Database ID**.
2. In the Worker, go to **Settings → Builds**. Under **Variables and secrets**, add the build variable `D1_DATABASE_ID` with that ID.
3. In the same place, change the deploy command to `npm run deploy` and press **Save**.

### 4. Set your key

1. Open your app's address. It suggests a long key, made on your device. Copy it and save it in your password manager.
2. In the Worker, go to **Settings → Variables and Secrets → Add**. Choose the type **Secret**, name it `CLAU_ENTRADA` and paste the key.
3. Press **Deploy**, go back to the app and sign in.

Each device signs in once. On iPhone, open the address in Safari, choose **Share → Add to Home Screen**, and sign in from there.

### 5. Follow the app

It asks for your language, country, currency and categories. Then it explains how to connect Enable Banking and checks each step for you. You will add two more secrets in the same place as your key:

| Secret | What it is |
| --- | --- |
| `EB_APP_ID` | The ID of your Enable Banking application (the name of the `.pem` file). |
| `EB_PRIVATE_KEY` | Everything inside the `.pem` file. |

## Update

In the app, **Settings → Version** tells you if there is a new version. To get it, open your fork on GitHub and press **Sync fork**. Cloudflare publishes it in a few minutes. Your data and settings stay as they are.

Updates may change the database and can't be undone, so keep backups on.

## Backups

Cloudflare keeps 7 days of history on the free plan ([D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)). The app can also save a weekly copy to a **private** GitHub repository of yours:

1. Create a private repository.
2. Create a fine-grained token that can only access that repository, with **Contents: read and write**.
3. In the Worker, add the variable `BACKUP_REPO` (`user/repository`) and the secret `GITHUB_BACKUP_TOKEN`.

## If something fails

- **"The access key is missing".** The secret isn't there, or isn't a long random key like the one the app suggests.
- **The build says `D1_DATABASE_ID` is missing.** Nothing was published. Go back to step 3.
- **The bank connects but there are no accounts.** Link them first in Enable Banking, with **Link accounts**.
- **A bank stops working after you connect it somewhere else.** Some banks keep only the latest permission. Connect it again in **Settings → Banks and accounts**.
- **You lost your key.** Change the secret in Cloudflare. Every device will have to sign in again.

## Contributing and licence

The app is written in Catalan and Spanish. No native speaker has reviewed the other translations yet: if something sounds wrong, open an issue.

Security problems: see [SECURITY.md](SECURITY.md). Never put real bank data in an issue.

[AGPL-3.0](LICENSE). If you let other people use a modified version, you must offer them its source code. Bank names and logos belong to their owners. This project isn't linked to Enable Banking, Cloudflare or any bank, and comes with no warranty.
