# DSA Desk

**Project owner and contributor:** [Himanshu Malik (@himanshu-0033)](https://github.com/himanshu-0033) · [LinkedIn](https://www.linkedin.com/in/himanshu-malik-a3aa0331a/) · [View contributions](https://github.com/himanshu-0033/dsa-sheet-2/commits/main/?author=himanshu-0033)

A web app for working through **687 data structures and algorithms problems across 21 topics**. Open a problem on LeetCode or GeeksforGeeks, solve it there, then check it off in your sheet. Bookmarks, revision choices, and roadmap notes follow your account across devices.

**[Open DSA Desk](https://himanshumalik0033.tech/) · [Explore problems without signing in](https://himanshumalik0033.tech/preview.html) · [Privacy policy](https://himanshumalik0033.tech/privacy.html)**

![Practice workspace showing topic filters, bookmarks, and completion progress for a sample account](docs/images/workspace.png)

## From a problem to a practice plan

| Workspace | What you can do |
| --- | --- |
| Practice sheet | Search by topic or problem, open its original platform, and mark it complete with one click. |
| Study roadmap | Choose a pattern, read its cue, draw up to ten fresh problems, and keep a revision note. |
| Bookmarks and completed | Return to saved problems or review work you have already finished. |
| Profile dashboard | See daily completion counts for the last seven days, overall completion, and the share of solved questions at each difficulty. Time averages and solving speed use previously logged durations. Checking a question today records completion only. |

![Practice dashboard with a sample difficulty distribution and historical timing data](docs/images/dashboard.png)

Both screenshots use synthetic progress. The public preview uses real links from the question catalog.

## How the app fits together

The browser renders the sheet with plain JavaScript. Vercel hosts the Flask app, which serves the frontend and provides the account API. MongoDB stores per-account state. External coding platforms host the exercises.

```mermaid
flowchart TD
    V[Visitor] --> P[Public problem preview]
    V --> W[Practice workspace]
    P --> X[LeetCode or GeeksforGeeks]
    W --> X
    W --> C[Static question catalog]
    W --> G[Google Identity Services]
    G -->|Signed ID token| W
    W -->|Session and progress requests| F[Flask API on Vercel]
    F -->|Verify token and nonce| A[Google Auth library]
    F -->|PyMongo| M[(MongoDB Atlas)]
    M --> U[Users and progress]
    M --> S[Expiring sessions]
    M --> L[Temporary rate limits]
```

### What happens when you check a problem

```mermaid
sequenceDiagram
    actor Learner
    participant UI as Practice sheet
    participant Q as Browser save queue
    participant API as Flask API
    participant DB as MongoDB
    Learner->>UI: Check a problem
    UI->>UI: Update completion and counts
    UI->>Q: Queue the change by problem ID
    Q->>API: POST /api/index with session cookie
    API->>API: Check session, account and problem ID
    API->>DB: Update progress if version matches
    DB-->>API: Write result
    API-->>Q: Return saved progress
    Q-->>UI: Show saved status
```

If another device writes first, the API reloads the record and retries the change against the newer version. A failed browser save stays queued for retry. On refresh, the app checks the session before choosing the workspace or sign-in screen.

### Question catalog by difficulty

```mermaid
pie showData
    title All 687 practice questions
    "Basic" : 51
    "Easy" : 200
    "Medium" : 351
    "Hard" : 85
```

## Repository map

```text
dsa-sheet-2/
├── app.py                    Flask routes, Google verification, sessions and progress writes
├── public/
│   ├── index.html            Sign-in, practice workspace, roadmap and dashboard
│   ├── app.js                Catalog rendering, filters, study sets and completion controls
│   ├── account.js            Session restore, save queue, imports and dashboard charts
│   ├── catalog.json          Problem IDs, topics, difficulty and original links
│   ├── style.css             Responsive application styles
│   ├── preview.html          Public sample problems and project information
│   ├── privacy.html          Public data-use policy
│   ├── robots.txt            Crawler instructions
│   └── sitemap.xml           Public pages submitted for indexing
├── tests/test_accounts.py    Account isolation, imports and authentication tests
├── docs/images/              Screenshots used in this guide
├── .env.example              Configuration variable names
├── requirements.txt          Python runtime dependencies
└── vercel.json               Deployment configuration and static asset inclusion
```

## Run locally

Use Python 3.12 or 3.13, a development MongoDB database, and a Google OAuth client of type **Web application**. Add `http://localhost:5000` to that client's **Authorized JavaScript origins**. The following commands use PowerShell from the repository root.

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
$env:MONGODB_URI = "mongodb://localhost:27017"
$env:MONGODB_DB = "dsa_desk_dev"
$env:GOOGLE_CLIENT_ID = "your-web-client-id.apps.googleusercontent.com"
.\.venv\Scripts\python -m flask --app app run --port 5000
```

Open [the local workspace](http://localhost:5000) to test sign-in, or [the local preview](http://localhost:5000/preview.html) to browse sample problems. The backend reads the environment variables directly. The public preview can be opened without Google or database credentials.

## Deploy on Vercel

1. Import the repository using the root directory and the Flask preset.
2. Give the application's MongoDB user read/write access to its database and allow connections from the deployment's outbound addresses.
3. Set `MONGODB_URI`, `MONGODB_DB` (default `dsa_sheet_2`), and `GOOGLE_CLIENT_ID` in the target Vercel environment. Use a properly URL-encoded Atlas connection string.
4. Register each production HTTPS origin with the same Google web client. The apex domain and its `www` address are separate origins.
5. Deploy, open the public preview, then sign in and check that a completion survives a refresh. Redeploy after changing environment variables.

## Account data and imports

Login ID accounts use a full name and a salted password hash. Google accounts use a separate workspace. For Google sign-in, Google verifies identity. Flask checks the token and sign-in nonce and issues an HTTP-only session cookie. The verified email appears in the private workspace. A stable Google identifier keeps progress attached to the same account when its email changes. The [privacy policy](https://himanshumalik0033.tech/privacy.html) explains storage and deletion requests.

To bring progress from the original browser-based sheet, open **My account → Import previous progress**. Choose **Import progress from this browser** when offered. For another site address, use the export bookmark described in the import panel on the original sheet, then select the exported JSON in the new account. Imports combine bookmarks and completions and fill missing notes and revision choices. Existing entries take priority.

## Tests and contributions

The integration suite needs a disposable MongoDB server. It creates a uniquely named database, substitutes a test Google identity, and removes its test database afterward.

```powershell
$env:DSA_TEST_MONGODB_URI = "mongodb://localhost:27017"
.\.venv\Scripts\python -m unittest discover -s tests -v
```

Without the test URI the integration tests are skipped. For Google client or domain changes, also test the real sign-in flow on the registered origin.

**Maintainer:** [Himanshu Malik (@himanshu-0033)](https://github.com/himanshu-0033). To contribute, open an issue with the affected question or workflow, or submit a focused pull request. For catalog corrections, preserve existing question IDs so learners keep their saved progress. Include before-and-after screenshots for interface changes and describe how you tested the change.
