# Printvault (Printables built in)

No API keys and no database.

Put it online free:
1. Upload these files to a GitHub repo.
2. render.com > New > Web Service > pick the repo.
3. Build command `echo ok`, start command `node server.js`, plan Free.
4. Deploy and open the .onrender.com link.

Or run it locally: `node server.js`, then open http://localhost:3000

Notes
- Uses the API the Printables website itself uses. It's unofficial and can change without notice.
- Downloading files requires a Printables sign-in, so that button opens the model on Printables. Open the downloaded STL in STL lab.
- Accounts, favorites and the print queue are stored in the browser, per device.
