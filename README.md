# mini-storyboard-studio

A tool for preparing storyboards. You paste a scene, Gemini splits it into shots, and code checks every shot: duration, characters, line length and dialogue text.

What it does: paste a scene and get a board with its shots in order. For every shot you can generate images (simulated, at most 3 at a time for the whole app), compare takes, approve one, and edit the shot. The takes shown on the board can be approved at once, with an undo; shots that still need attention are skipped. Shots that wait for generation can be reordered in the queue, by dragging or from the keyboard. Characters can be added and edited, and are shared by all scenes. Statuses and progress update without a reload. Scenes are listed by day in the sidebar with their progress; a scene can be archived, restored or deleted for good, and its text can be changed and split again as a new scene. The settings page holds the shot duration limits, the speech rate, the number of correction requests and the Gemini model, chosen from saved models, which you can add, edit and delete. An optional reserve model takes over when the main one is overloaded, does not answer or has reached its request limit.

## Run

Requires Node.js 20.19+ or 22.12+.

```
npm install
npm run dev
```

Open http://localhost:5173. The server uses port 3001.

To split scenes you need a Gemini key: copy `.env.example` to `.env`, set `GEMINI_API_KEY` (get one at https://aistudio.google.com/apikey) and restart. Without a key the app starts, tells you what is missing and lets you change the settings, but cannot split a scene or add a model. A new database starts with the model `gemini-3.8-flash` selected. The simulated images are loaded from picsum.photos, so they need the internet.

Data is stored in `data/storyboard.db`, generated images in `data/images`. To start from scratch, stop the app and delete the `data` folder.

## Checks

```
npm run typecheck
npm test
```

Tests use a substitute LLM and need neither a key nor the network.

## Architecture

- `apps/server`: Fastify and SQLite. Routes, database access, scene breakdown through Gemini with a correction loop, a generation queue, live events (SSE).
- `apps/web`: React, Vite, Tailwind, TanStack Query.
- `packages/shared`: types, Zod schemas and validation rules shared by server and client.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and all the rules in [docs/ARCHITECTURE_DETAILS.md](docs/ARCHITECTURE_DETAILS.md).

## Рішення і компроміси
1. Чистий SQL без ORM. Як для тестового завдання - кількість таблиць невелика, також немає дуже великих і складних запитів в БД. Щоб зробити запити type-safe, а також легші для підтримання - я б додав ORM. Ціна: Помилки у запитах відловлюються тестами, а не TypeScript.
2. Без Docker. Щоб залишити проєкт якомога простим, і запуск з `npm run dev`. У випадку рішення робити цей проект повноцінним production-ready - Docker буде потрібний. Ціна: Потрібно мати правильну встановлену версію Node.js.
3. Черга у сервері, без Redis. Працює з одним сервером і зберігає простоту для тестового завдання, особливо без Docker. Для реального продакшн-застосунку щось накшталт BullMQ з Redis є кращим варіантом. Ціна: Працює тільки з одним сервером.
4. SSE замість WebSocket. Оновлення у реальному часі йдуть тільки від сервера до клієнта.
5. 90 секундний таймаут та резервна модель. Gemini часто повертає 503 або 429 для перевантаження та досягнення денного ліміту відповідно. Додав резервну модель, щоб менше відволікатися на ці помилки під час тестування. Ціна: Повільний, але правильна відповідь відкидається.
6. Нумерація рядків. Щоб покрити кейси, коли ШІ може відкинути репліки персонажів, які не були прописані, або відокремлені абзацом - рядки нумеруються і потім перевіряються на існування. Ціна: Трохи більше коду й трохи більше використання токенів.
7. Занадто довгі репліки розділяються на декілька шотів. Ціна: Більше шотів, більше логіки.
 
