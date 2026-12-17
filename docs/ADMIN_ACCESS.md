# Admin Access

Admin access in FitMart v2.0.0 is a **Firebase custom claim**:

```json
{ "admin": true }
```

There is no admin UID list, no admin email, and no environment variable that
grants admin rights. The claim is set on the Firebase user record and arrives in
the user's signed ID token, which both the server and the client verify.

## Why claims instead of UIDs

The previous implementation read `ADMIN_UID`, `SUPER_ADMIN_UID`,
`DEV_ADMIN_EMAIL`, and `VITE_ADMIN_UID`. Those values were:

- duplicated across server, client, CI, and docs;
- baked into the client bundle, where anyone can read them;
- impossible to revoke without a redeploy; and
- bypassable by a development email check.

A custom claim is issued by Firebase, signed, and verified by the Admin SDK without requiring a redeploy. Note that revoking the claim is not instant: any previously issued Firebase ID token retains `admin: true` and will still be accepted by the backend API until it expires (typically 1 hour). A forced token refresh (or signing out and back in) only issues a new token on the client—it does not invalidate previously issued tokens.

## Grant or revoke access

Run from `server/` with valid Firebase Admin credentials configured (the same
`FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` used by
the API):

```bash
# Grant admin
npm run admin:claim -- <uid-or-email>

# Revoke admin
npm run admin:claim -- <uid-or-email> --revoke
```

The script accepts either a Firebase UID or an email address.

**Granting or revoking access is not instant for active sessions.** The affected user should sign out and sign in again (or trigger a forced token refresh) to obtain a new ID token with the updated claim—because the client reads claims on auth state changes, a simple page refresh is not enough. However, when revoking access, a forced refresh (or signing out and back in) only issues a new token on the client; it does **not** invalidate any previously issued ID token, which retains `admin: true` and can still be accepted by the backend API until it expires (typically 1 hour).

## How it is enforced

| Layer | File | Behaviour |
|---|---|---|
| Token verification | `server/middleware/requireAuth.ts` | Verifies the Firebase ID token, rejects unverified email addresses, exposes `req.user` |
| Admin check | `server/middleware/requireAdmin.ts` | Requires `req.user.admin === true`; otherwise `403` |
| Profile ownership | `server/routes/user.js` | `isAdminUser()` reads the same claim, so admins can act on other profiles |
| Client hook | `client/src/auth/useAuth.js` | Subscribes to `onAuthStateChanged` and reads `getIdTokenResult().claims.admin` |
| Client guard | `client/src/components/AdminRoute.jsx` | Uses `useAuth` to redirect unauthenticated or non-admin users away from admin pages |
| Client redirect | `client/src/components/NonAdminRoute.jsx` | Uses `useAuth` to send claim-holding admins to `/admin/dashboard` |
| Login routing | `client/src/pages/Authentication.jsx` | Sends claim-holding admins to the dashboard after sign-in |

### How client and server work together

1. **`useAuth` (`client/src/auth/useAuth.js`)** listens to Firebase auth state changes and inspects `user.getIdTokenResult().claims.admin === true` to expose `{ user, isAdmin, loading }`.
2. **`AdminRoute` (`client/src/components/AdminRoute.jsx`)** reads `useAuth()` and blocks non-admin users from rendering admin pages in React Router (redirecting unauthenticated users to `/auth` and non-admins to `/home`).
3. **Backend API (`requireAuth` + `requireAdmin`)** acts as the real security boundary: every admin endpoint verifies the Bearer Firebase ID token in `requireAuth`, and `requireAdmin` verifies that `req.user.admin === true` in the decoded ID token before allowing access. Hiding a button or guarding a route in React is a user-experience decision, never a security boundary.

## Local development

Use a real Firebase account:

1. Sign in to the app locally with the account you want to be an admin.
2. Find its UID in the Firebase console (Authentication → Users).
3. Run `npm run admin:claim -- <uid>` from `server/`.
4. Sign out and sign in again.

There is no `/dev-login` route and no `dev_token` fallback. Those were removed in
v2.0.0 because they created a second, weaker authentication path.

## CI

CI does not need admin credentials. Tests mock `requireAuth` and `requireAdmin`,
so no admin UID or claim is set in the workflow.
