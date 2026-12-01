// Production-only lazy Firebase compatibility bundle for the classic landing
// script. Loaded on first auth intent from the fingerprinted asset manifest.
import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';

window.firebase = firebase;
