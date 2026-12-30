# Security

Please report security problems privately: in this repository, **Security → Report a vulnerability**. Don't open a public issue, and don't include real bank data, keys or tokens.

Only the latest version of `main` is supported. This is a personal project: there is no guaranteed response time.

## How an installation is protected

- Every installation belongs to one person, on their own Cloudflare account. There is no central server.
- The API rejects every request until sign-in is configured: a long random key (`CLAU_ENTRADA`) or Cloudflare Access. The only request accepted from a device that isn't signed in is the bank's return, and only to finish, once and within an hour, a connection started in the app.
- Each device gets its own cookie (`HttpOnly`, `Secure`, `SameSite=Lax`). Only its hash is stored, and it can be revoked in Settings.
- Wrong keys are limited per address. The real protection is the key itself: 160 random bits.
- Bank access is read-only. Keys live in Cloudflare secrets, never in the repository.

## If you think a key has leaked

1. Change `CLAU_ENTRADA` in Cloudflare. Every device is signed out.
2. In Enable Banking, revoke the application and create a new one.
3. On GitHub, delete the backup token.
