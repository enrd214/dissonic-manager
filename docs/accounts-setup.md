# Setting up accounts (optional)

Accounts let you sign in with Apple or Google, sync your data between devices, and keep a copy of it in the cloud. They are optional. Until you finish these steps, the app works exactly as before and Settings shows "Accounts are not set up yet".

Accounts run on [Supabase](https://supabase.com) (the free tier is enough). Photos are not synced; they stay on the phone that took them.

## 1. Create the Supabase project

1. Sign up at supabase.com and create a new project.
2. Open **SQL Editor**, paste the contents of [`supabase/schema.sql`](../supabase/schema.sql), and run it. This creates the `app_data` table, locks each row to its owner, and adds the in-app account deletion function.
3. Open **Project Settings > API** and copy the **Project URL** and the **anon public** key.

## 2. Allow the app's sign-in redirect

In **Authentication > URL Configuration**, add this to **Redirect URLs**:

```
buildmanager://auth-callback
```

## 3. Turn on Google sign-in

1. In [Google Cloud Console](https://console.cloud.google.com), create a project, then go to **APIs & Services > OAuth consent screen** and fill in the app name and your email.
2. Go to **Credentials > Create credentials > OAuth client ID** and pick **Web application**.
3. Under **Authorized redirect URIs**, add the callback URL shown in Supabase under **Authentication > Providers > Google** (it looks like `https://<your-project>.supabase.co/auth/v1/callback`).
4. Copy the **Client ID** and **Client secret** into that Google provider page in Supabase and turn it on.

## 4. Turn on Apple sign-in

The App Store requires Sign in with Apple in any app that offers Google sign-in.

1. In the [Apple Developer portal](https://developer.apple.com/account), under **Certificates, Identifiers & Profiles**:
   - Create a **Services ID** (for example `com.dissonic.buildmanager.signin`), enable **Sign in with Apple**, and add the same Supabase callback URL as the return URL.
   - Create a **Key** with **Sign in with Apple** enabled and download the `.p8` file.
2. In Supabase, go to **Authentication > Providers > Apple**. Enter the Services ID, your Team ID, the Key ID and the contents of the `.p8` key, then turn it on.

## 5. Connect the app

In `app.json`, fill in the two values under `expo.extra`:

```json
"supabaseUrl": "https://<your-project>.supabase.co",
"supabaseAnonKey": "<anon public key>"
```

The anon key is meant to ship inside apps. The table rules from step 1 keep each person's data private.

## 6. Make a new build

This change adds a native module (`expo-web-browser`) and a URL scheme, so the current dev build won't pick it up. Make a new one:

```
npm run build:ios:dev
```

## How sync works

- When you sign in, the app compares this phone with your account. If only one has data, that copy is used. If both changed, the app asks which one to keep.
- After that, every change uploads a few seconds later. When the app comes back to the front, it checks for changes made on another device.
- Signing out keeps your data on the phone. **Delete account** in Settings removes the account and its cloud copy, but not the data on the phone.
