# Lịch (Calendar)

[Tiếng Việt](README.md) | **English**

A self-hosted calendar web app with a familiar week-view interface. It supports multiple user accounts, stores data in SQLite, connects to **Google Tasks** and **Notion**, has a **Tech Blog** written by AI every morning, and a **Moments** page for sharing photos with friends. The interface is in Vietnamese.

## Demo video

[![Watch the demo video](docs/demo/demo-week.png)](docs/demo/demo.webm)

Click the image to watch the [demo video (41 seconds)](docs/demo/demo.webm): creating an account, dragging to create events, switching views, the Tech Blog, and adding a friend and posting a photo in Moments.

| Tech Blog | Moments |
|---|---|
| ![Tech Blog](docs/demo/demo-blog.png) | ![Moments](docs/demo/demo-moments.png) |

The video is recorded automatically with Playwright by [scripts/record-demo.js](scripts/record-demo.js). To record it again after changing the UI:

```powershell
npm i --no-save playwright
npx playwright install chromium
npm run demo:video
```

The script runs its own server with temporary data and does not touch your `data/` folder. The video and screenshots are written to `docs/demo/`.

## Features

- **Views:** Day, Week, 4 days, Month, Year, Schedule; search; mini calendar in the sidebar.
- **Events:** drag to create, drag to move, drag the edge to resize; all-day and multi-day events; custom colors; location; description.
- **Recurring events:** daily, weekly, monthly, yearly or custom. When editing or deleting, choose "this event", "this and following events" or "all events".
- **Guests and RSVP** (Yes / No / Maybe), **reminders** (in-app and desktop notifications).
- **Tasks, appointment schedules, multiple calendars** (create, rename, recolor, show/hide), **Vietnamese holidays** (including lunar-calendar holidays).
- **Import/export .ics files**, notes, guest contacts, location map.
- **Accounts:** login required; the first account becomes the administrator; admins can create, lock, delete, change roles of and reset passwords for users; each user has their own data.
- **Google Tasks:** view, add, complete and delete tasks; tasks with a due date appear on the calendar.
- **Notion:** pages in a Notion database (with a Date property) appear on the calendar; copy events from the calendar to Notion.
- **Tech Blog:** every morning a scheduled task in Claude desktop summarizes tech news in Vietnamese and writes it to `blog/YYYY-MM-DD.json`; the app reads the file and shows it as a blog. No API key needed.
- **Moments** (Locket-style): take a square photo with the camera or pick one, add a caption, share it with friends on the same server, react with emoji.
- Works on mobile.

## Run locally

Requires **Node.js 22.5 or newer** (check with `node -v`) and Git. No other dependencies.

```powershell
git clone https://github.com/HieuNM2809/calender_client.git
cd calender_client
npm start
```

Open <http://localhost:5173>. On first run you will see the **Create administrator account** screen.

Data lives in the `data/` folder: `calendar.db` plus Moments photos in `data/moments/`. To back up, copy the whole `data` folder.

Docker:

```powershell
docker build -t lich .
docker run -p 8080:8080 -v lich-data:/data lich
```

## Documentation (Vietnamese)

| Document | Contents |
|---|---|
| [User guide](docs/HUONG-DAN-SU-DUNG.md) | How to use each feature, keyboard shortcuts, user management |
| [Google Tasks and Notion](docs/TICH-HOP.md) | Creating a Google OAuth Client ID and a Notion integration; the Tech Blog scheduled task |
| [Deploy to a free server](docs/DEPLOY.md) | Oracle Cloud / Google Cloud free tier, HTTPS, domain name, backups |
| [Blog file format](blog/README.md) | JSON structure written by the Claude scheduled task |

## Configuration

Set environment variables, or create a `.env` file next to `serve.js` (see [.env.example](.env.example)):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5173` | Server port |
| `HOST` | all addresses | Set to `127.0.0.1` when running behind Caddy/Nginx |
| `DATA_DIR` | `./data` | Folder for `calendar.db` and photos |
| `TRUST_PROXY` | off | Set to `1` when running behind a reverse proxy |
| `COOKIE_SECURE` | off | Set to `1` when served over https |
| `GOOGLE_CLIENT_ID` | empty | Enables Google Tasks |
| `BLOG_DIR` | `./blog` | Folder containing blog issues `YYYY-MM-DD.json` |

Forgot the admin password? Run `node serve.js reset-password <username>` on the server; it prints a new random password.

## Source layout

| File | Role |
|---|---|
| `serve.js` | Node server: static files, auth API, data API, Notion proxy, SQLite |
| `index.html` | Page shell |
| `app.js` | The calendar UI: views, drag and drop, recurring events, editor, settings, .ics |
| `account.js` | Login screen, account and user management, app startup |
| `gtasks.js` | Google Tasks (runs in the browser) |
| `notion.js` | Notion (through the server) |
| `blog.js` | Tech Blog page |
| `moments.js` | Moments page: camera, photos, friends, reactions |
| `blog/` | Blog issues written by the Claude scheduled task |
| `scripts/record-demo.js` | Records the demo video with Playwright |
| `docs/` | Documentation, demo video and screenshots |
| `styles.css`, `styles-ext.css` | Styles |

## Security

- Passwords are hashed with scrypt and a per-user salt.
- Session tokens are stored as SHA-256 hashes and expire after 30 days.
- Every state-changing request (POST/PUT/PATCH/DELETE) must send the header `X-Requested-With: cal` (CSRF protection).
- After 10 failed logins, that IP is blocked for 15 minutes.
- The server only serves the app's own files; the database and server code cannot be downloaded.
- The Notion integration token is stored only on the server. The Google token stays in browser memory and is never saved.
- Moments photos are only returned to their owner and accepted friends, and are not cached by the browser. The server only accepts JPEG files up to 4 MB.
- Blog content is sanitized before display: plain text only, links must be http/https.

The full API list is in the [Vietnamese README](README.md#api).
