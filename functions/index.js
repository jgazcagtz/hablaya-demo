// Firebase Cloud Functions placeholder.
//
// Previously hosted billing webhook + access-check helpers; both were removed
// when HablaYa! went fully free. Admin SDK init stays so the deploy pipeline
// still has a valid entry file and new functions can be added here later.
const admin = require('firebase-admin');
admin.initializeApp();
