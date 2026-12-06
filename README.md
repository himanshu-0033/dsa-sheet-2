# DSA Desk accounts

A multi-user edition of the 682-question A2Z sheet. Each account has its own completed questions, bookmarks, revisit choices and roadmap notes. The Flask API uses MongoDB for accounts and progress, scrypt password hashes and expiring server-side sessions. The browser authenticates with an HTTP-only cookie. Google tokens are verified on the server.

## Deploy this repository on Vercel

1. Import **himanshu-0033/dsa-sheet-2** as a new Vercel project, using the repository root and the Flask preset.
2. In MongoDB Atlas, create a database user with read/write access to the application database. Allow connections from your deployment's outbound addresses in Atlas Network Access.
3. In this project's Vercel environment variables, set **MONGODB_URI** to the Atlas driver connection string with the database user's credentials. Set **MONGODB_DB** to your database name (default `dsa_sheet_2`).
4. In Google Cloud Console, configure the OAuth consent screen and create an OAuth client of type **Web application**. Add your exact frontend origin, such as `https://your-project.vercel.app`, to **Authorized JavaScript origins**. For a testing-only consent screen, add your testers. Set **GOOGLE_CLIENT_ID** in Vercel to this client ID.
5. Deploy or redeploy after setting the variables. Register a login ID and password or use Continue with Google. In **My account**, you can link the other sign-in method to the same account. Using the same email text alone does not link two identities.

## Local development

Install Python 3.12 or 3.13 and run `python -m pip install -r requirements.txt` in a virtual environment. Set the variables listed in `.env.example` in your terminal. Use a development MongoDB database. Run `python -m flask --app app run --port 5000` and open http://localhost:5000. For local Google sign-in, register this origin with Google too.

## Import progress from the original sheet

Progress on the old sheet lives in the browser profile and site address where it was recorded. In the new sheet, sign in to the intended account and open **My account → Import previous progress**.

- If both versions have used the same origin, choose **Import progress from this browser** when available.
- For a different origin, drag **Export DSA progress** to the bookmarks bar. Open the original sheet in the browser profile containing your saved progress, click the bookmark, and save the JSON backup. Return to the new account and choose that file.
- Import combines completed questions and bookmarks and fills missing notes and revisit choices. Re-importing the same backup is safe. Personal progress stays in the account database and backup file.

## Verification

With dependencies installed and a local MongoDB running, set `DSA_TEST_MONGODB_URI` to a disposable server URI. Run `python -m unittest discover -s tests`. The suite uses a generated test database and removes it afterward. Google tests substitute a verified identity for the external provider. Verify the real Google popup on the registered deployment origin.
