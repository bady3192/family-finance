# Налаштування Firebase — покроково

Firebase — це безкоштовний сервіс Google, де зберігатимуться твої дані (рахунки, операції)
і який відповідає за вхід через Google. Безкоштовного тарифу (Spark) для сім'ї вистачить з запасом.

Знадобиться ~15 хвилин. Зручніше робити з комп'ютера.

## 1. Створи проєкт

1. Відкрий https://console.firebase.google.com і увійди своїм Google-акаунтом.
2. Натисни **Create a project** (Створити проєкт).
3. Назва: `family-finance` → **Continue**.
4. Google Analytics можна **вимкнути** (не потрібен) → **Create project** → **Continue**.

## 2. Додай веб-застосунок і скопіюй ключі

1. На головній сторінці проєкту натисни іконку **`</>`** (Web).
2. Назва застосунку: `family-finance`. Галочку «Firebase Hosting» **не став**. → **Register app**.
3. З'явиться код з блоком `const firebaseConfig = { ... }`. Скопіюй значення
   `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.
4. Встав їх у файл **`js/firebase-config.js`** замість `ВСТАВ_СЮДИ`
   (або просто надішли їх мені в чат — я вставлю сам).

> Ці ключі не секретні: вони лише кажуть застосунку, до якого проєкту під'єднатися.
> Твої дані захищають правила безпеки з кроку 5.

## 3. Увімкни вхід через Google

1. Ліве меню → **Build → Authentication** → **Get started**.
2. Вкладка **Sign-in method** → **Google** → перемкни **Enable**.
3. Обери **Project support email** (свій email) → **Save**.
4. Вкладка **Settings → Authorized domains** → **Add domain** → впиши
   `bady3192.github.io` → **Add**.
   (Без цього вхід на сайті не спрацює.)

## 4. Створи базу даних Firestore

1. Ліве меню → **Build → Firestore Database** → **Create database**.
2. Location: обери **`eur3 (europe-west)`** або `europe-central2 (Warsaw)` → **Next**.
3. Обери **Start in production mode** → **Create**.

## 5. Встав правила безпеки

1. У Firestore Database відкрий вкладку **Rules**.
2. Видали весь текст, що там є.
3. Скопіюй увесь вміст файлу **`firestore.rules`** з репозиторію і встав.
4. Натисни **Publish**.

Ці правила означають: кожен бачить лише свої рахунки й ті, якими з ним поділилися.

## 6. Готово

Відкрий https://bady3192.github.io/family-finance/ на телефоні → **Увійти через Google**.

### Як поділитися рахунком з дружиною
1. Дружина один раз заходить на сайт зі свого Google-акаунта.
2. Ти відкриваєш **Рахунки** → потрібний рахунок → **Спільний доступ** → вписуєш її Gmail → **Додати** → **Зберегти**.
3. Рахунок одразу з'являється в неї.

### Якщо щось не працює
- «auth/unauthorized-domain» — не додано `bady3192.github.io` (крок 3.4).
- «Missing or insufficient permissions» — не опубліковано правила (крок 5).
- Сторінка пише «Майже готово» — ключі не вставлено в `js/firebase-config.js` (крок 2).
