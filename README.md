# Freelance Log

An Android app for freelancers: start and end tasks, keep a daily timesheet, and turn the time into bills.

- **Tasks** have a subject, a project, progress and any number of subtasks. Only one timer runs at a time.
- **End** records the end time, the progress reached and a note about what got done.
- **Timesheet** shows each day's work and total, and shares it as a CSV file for Excel.
- **Bills** price finished, billable time at the project's hourly rate. Billed time is locked, so it cannot be billed twice.
- **Backup** saves all data to one JSON file and restores it. Data stays on the phone; there is no account.

Install [apk/freelance-log-1.0.0.apk](apk/freelance-log-1.0.0.apk) on Android 8.0 or newer.

## Development

Built with TypeScript, Vite and Capacitor. Needs Node 24+, JDK 21 and Android SDK 37.

```
npm install
npm test
npm run dev                                # in a browser
npm run sync                               # copy the web build into android/
cd android && ./gradlew assembleRelease
```

Release signing reads `android/keystore.properties` (`storeFile`, `password`, `alias`). That file and the keystore are not in the repository. Without them the release APK is unsigned.
