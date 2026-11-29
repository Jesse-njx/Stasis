# Stasis

**Live demo:** https://csclub.uwaterloo.ca/~j49ni/stasis/ (use the Admin, Client or Contractor / worker demo login; no password).

**Don't organize. Just dump.** Stasis gets a small manufacturer ready for ISO 9001 certification from the mess it
already has (K-Dub Hacks 2026, Track 3, "Audit-Ready, Faster").

- The application and its full documentation are in [app/](app/README.md).
- The demo video script and judging plan are in [docs/demo-script.md](docs/demo-script.md); the pitch script is in
  [docs/pitch-script.md](docs/pitch-script.md).

## Run it

With Docker:

```bash
cd app
cp .env.example .env   # add LLM_API_KEY, or leave it empty for offline mode; STASIS_DEMO_LOGIN=1 shows one-click sign-in
docker compose up --build   # http://localhost:4100
```

Without Docker (Node 23.6+):

```bash
cd app
npm install
cp .env.example .env
npm start              # http://localhost:4100
```
