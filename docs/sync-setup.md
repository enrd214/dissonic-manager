# Setting up sync (optional)

Sync keeps a copy of your data in your own Google Drive, so it survives a lost phone and stays the same across devices. There is no server: the app writes one hidden file, `build-manager-data.json`, into a private app folder in your Drive that only Build Manager can see. Photos are not synced; they stay on the phone that took them.

Google sign-in only gives the app access to that hidden folder (the `drive.appdata` permission). It cannot see any of your other files.

**Export to Drive** (Settings > Sync) is separate. It writes one visible file, `Build Manager export.csv`, to My Drive, with your builds, inventory, part sales, expenses and totals. Each export replaces the file. The first time, Google asks for the `drive.file` permission, which only lets the app see files it created. Other tools you connect to your Drive, such as an AI assistant, can read this file.

Sync works in any phone build of the app, signed or not. It does not work in Expo Go or the web preview.

## One-time Google setup

1. In [Google Cloud Console](https://console.cloud.google.com), create a project (free).
2. Go to **APIs & Services > Library**, search for **Google Drive API**, and enable it.
3. Go to **APIs & Services > OAuth consent screen**. Fill in the app name and your email, and add the scopes `.../auth/drive.appdata` and `.../auth/drive.file`. While the app is in testing, add each Google account that will use sync under **Test users**.
4. Go to **Credentials > Create credentials > OAuth client ID**, pick **iOS**, and enter the bundle ID `com.dissonic.buildmanager`. Copy the **Client ID** and the **iOS URL scheme** it shows (it starts with `com.googleusercontent.apps.`).
5. In `app.json`:
   - set `expo.extra.googleIosClientId` to the Client ID
   - add the Google plugin to `expo.plugins`, using the URL scheme from step 4:

     ```json
     ["@react-native-google-signin/google-signin", { "iosUrlScheme": "com.googleusercontent.apps.XXXX" }]
     ```

6. Make a new build: `npm run build:ios:dev`. The **Continue with Google** button then appears in **Settings > Sync**.

## How sync works

- When you turn sync on, the app compares this phone with the Drive copy. If only one has data, that copy is used. If both changed, the app asks which one to keep.
- After that, each change uploads a few seconds after you save it. When you come back to the app, it checks for changes made on another device.
- **Stop syncing** signs out and keeps both copies. **Delete cloud copy** removes the file from your Google Drive and stops syncing. Data on the phone is never deleted by either one.
