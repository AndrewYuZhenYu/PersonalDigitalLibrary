import type { FirebaseConfig } from './firebase-client';

// Firebase Web config contains public project identifiers; access is enforced by Auth and Rules.
export const defaultFirebaseConfig = {
  apiKey: 'AIzaSyChNC1d_4k4Lg5HFrrvQyI9M57H8lm4hIU',
  authDomain: 'personaldigitallibrary-71d3f.firebaseapp.com',
  projectId: 'personaldigitallibrary-71d3f',
  appId: '1:657999232760:web:b3b7e5b1455841fef9850d',
} satisfies FirebaseConfig;
