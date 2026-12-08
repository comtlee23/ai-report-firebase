// Firebase 연결 설정. 값은 .env(배포 시에는 Netlify 환경 변수)에서 읽어 온다.
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

export const ALLOWED_DOMAIN = String(import.meta.env.VITE_ALLOWED_DOMAIN || '').trim().toLowerCase();
export const ADMIN_UIDS = String(import.meta.env.VITE_ADMIN_UIDS || '')
  .split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);

export const provider = new GoogleAuthProvider();
// 구글 계정 선택 창에서 학교 계정을 먼저 보여 준다 (실제 제한은 아래 isAllowedUser와 보안 규칙이 한다).
if (ALLOWED_DOMAIN) provider.setCustomParameters({ hd: ALLOWED_DOMAIN, prompt: 'select_account' });
else provider.setCustomParameters({ prompt: 'select_account' });

export function isAdmin(user) {
  return !!user && ADMIN_UIDS.includes(user.uid);
}

/** 학교 계정(또는 관리자)만 쓸 수 있다. */
export function isAllowedUser(user) {
  if (!user || !user.email) return false;
  if (isAdmin(user)) return true;
  if (!ALLOWED_DOMAIN) return true;
  return user.email.toLowerCase().endsWith('@' + ALLOWED_DOMAIN);
}

/** 로그인 상태가 정해질 때까지 기다린다 (처음 한 번). */
export function waitForUser() {
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, (user) => { stop(); resolve(user); });
  });
}
