# Setting up sync (optional)

Sync keeps a copy of your data in your own iCloud or Google Drive, so it survives a lost phone and stays the same across devices. There is no server: the app writes one hidden file, `build-manager-data.json`, into a private app folder that only Build Manager can see. Photos are not synced; they stay on the phone that took them.

Sync only works in the real iPhone build, not in Expo Go or the web preview.

## iCloud

iCloud needs no sign-in screen; it uses the Apple ID the phone is already signed in to.

1. `app.json` already includes the `react-native-cloud-storage` plugin, which turns on iCloud Documents for the bundle ID `com.dissonic.buildmanager`. Its container is `iCloud.com.dissonic.buildmanager`.
2. Make a new build: `npm run build:ios:dev`. EAS adds the iCloud capability to the app ID. If it asks, let it create the iCloud container. If the build fails on the iCloud entitlement, create the container yourself in the [Apple Developer portal](https://developer.apple.com/account) under **Identifiers > iCloud Containers**, attach it to the app ID, and build again.
3. On the phone, make sure **Settings > [your name] > iCloud > iCloud Drive** is on. Then in the app, open **Settings > Sync** and tap **Sync with iCloud**.

## Google Drive

Google sign-in only gives the app access to its own hidden Drive folder (the `drive.appdata` permission). It cannot see any of your other files.

1. In [Google Cloud Console](https://console.cloud.google.com), create a project (free).
2. Go to **APIs & Services > Library**, search for **Google Drive API**, and enable it.
3. Go to **APIs & Services > OAuth consent screen**. Fill in the app name and your email, and add the scope `.../auth/drive.appdata`. While the app is in testing, add your own Google account under **Test users**.
4. Go to **Credentials > Create credentials > OAuth client ID**, pick **iOS**, and enter the bundle ID `com.dissonic.buildmanager`. Copy the **Client ID** and the **iOS URL scheme** it shows (it starts with `com.googleusercontent.apps.`).
5. In `app.json`:
   - set `expo.extra.googleIosClientId` to the Client ID
   - add the Google plugin to `expo.plugins`, using the URL scheme from step 4:

     ```json
     ["@react-native-google-signin/google-signin", { "iosUrlScheme": "com.googleusercontent.apps.XXXX" }]
     ```

6. Make a new build: `npm run build:ios:dev`. The **Continue with Google** button then appears in **Settings > Sync**.

## How sync works

- When you turn sync on, the app compares this phone with the cloud copy. If only one has data, that copy is used. If both changed, the app asks which one to keep.
- After that, each change uploads a few seconds after you save it. When you come back to the app, it checks for changes made on another device.
- You use one service at a time. Turning on iCloud signs you out of Google, and the other way round.
- **Stop syncing** keeps both copies. **Delete cloud copy** removes the file from your iCloud or Google Drive and stops syncing. Data on the phone is never deleted by either one.
