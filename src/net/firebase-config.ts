// Firebase web config for the shared online farm (planned M8.5 "Farm in the cloud", not wired up yet).
// This is public by design (it ships in the website); the Firestore rules are what protect farms.
// Project: rooftop-acres (Spark plan) · Auth: Email/Password · Firestore: (default), production mode.
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAy3n-RYyR0Exs-Rktbg86GKIh80iblZW4',
  authDomain: 'rooftop-acres.firebaseapp.com',
  projectId: 'rooftop-acres',
  storageBucket: 'rooftop-acres.firebasestorage.app',
  messagingSenderId: '783000857730',
  appId: '1:783000857730:web:58d61bd82a7dfb2ad1189b',
};
