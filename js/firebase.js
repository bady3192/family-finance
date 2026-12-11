// Підключення до Firebase (вхід + база даних).
const V = "13.5.0";
const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const authMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const fs = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
import { firebaseConfig } from "./firebase-config.js";

export const configMissing = firebaseConfig.apiKey.includes("ВСТАВ");

export const app = configMissing ? null : initializeApp(firebaseConfig);
export const auth = app ? authMod.getAuth(app) : null;
export const db = app
  ? fs.initializeFirestore(app, {
      // Дані зберігаються і на телефоні, тож застосунок працює навіть без інтернету.
      localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() })
    })
  : null;

export { authMod, fs };
