// Safe deployment diagnostics: identifiers and presence only, never credentials.
const required = ['FIREBASE_ADMIN_PROJECT_ID', 'FIREBASE_ADMIN_CLIENT_EMAIL', 'FIREBASE_ADMIN_PRIVATE_KEY'];
console.log(JSON.stringify({
  firebaseProject: process.env.FIREBASE_ADMIN_PROJECT_ID || null,
  publicFirebaseProject: process.env.PUBLIC_FIREBASE_PROJECT_ID || null,
  emulatorConfigured: Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST),
  adminConfigurationReady: required.every(key => Boolean(process.env[key])),
  missingAdminVariables: required.filter(key => !process.env[key]),
  cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
  scopedReportSecretConfigured: Boolean(process.env.ACQUISITION_REPORT_SECRET?.trim()),
  scopedReportSecretHasLineBreaks: /[\r\n]/.test(process.env.ACQUISITION_REPORT_SECRET || ''),
}, null, 2));
