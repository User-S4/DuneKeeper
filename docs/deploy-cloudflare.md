# Deploying DuneKeeper on Cloudflare (free plan, from GitHub)

One Cloudflare Worker serves both the web app and the API. Cloudflare builds and deploys it from GitHub on every push to `main`. Everything here stays within Cloudflare's free plan: Workers, D1 (database), static assets and cron triggers. No R2 and no paid add-ons.

> Dashboard menu names change from time to time, so look for the closest match. To try the Cloudflare version on your own machine first, run `npm run cf:dev`.

## What runs where

| Piece | Cloudflare product | Notes |
|---|---|---|
| Web app (the PWA) | Worker static assets | Built from `apps/web` into `apps/web/dist`. |
| API (`/api/*`) | The same Worker | Same address as the web app, so no cross-site setup. |
| Database | D1 (`dunekeeper`) | Free plan: 500 MB. Scan photos are deleted once a scan is decided. |
| Retries and clean-up | Cron trigger, every minute | Re-runs photo checks that failed during an outage; deletes old photos. |
| API keys, staff token | Worker secrets | Set in the dashboard. Never in the repo. |

## Part A: do now

1. **Domain:** in the Cloudflare dashboard, open your domain and check that its status is **Active**.
2. **Database:** go to **Storage & databases → D1 → Create database**. Name it `dunekeeper` and pick the nearest location. Open it and copy the **Database ID**. Put it in `wrangler.jsonc` as `database_id` (replacing the zeros), then commit and push. The ID is not a secret.
3. **GitHub access:** nothing to do yet. Cloudflare asks for access when you connect the repo in Part B. Grant it to this repository only.

## Part B: connect GitHub (after the database ID is pushed)

4. **Create the Worker from GitHub:** go to **Workers & Pages → Create → Import a repository** and choose this repository.
   - **Project name:** `dunekeeper`. It must match `name` in `wrangler.jsonc`, or the build fails.
   - **Production branch:** `main`
   - **Root directory:** `/`
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler d1 migrations apply dunekeeper --remote && npx wrangler deploy`. This updates the database tables, then publishes.
5. **Secrets:** open the Worker, then **Settings → Variables and secrets → Add**. Add each of these as type **Secret**:
   - `GEMINI_API_KEY`
   - `ANTHROPIC_API_KEY`
   - `STAFF_TOKEN`: the dashboard password, any text you choose of at least 12 characters. Make it long and random: whoever has it can change the whole app.
   - `DEV_TOKEN`: the dev mode password, also at least 12 characters. Without it, dev mode is switched off and the app runs as production preview.

   The non-secret settings (`APP_PROFILE`, `VLM_PROVIDER`, the models) live in `wrangler.jsonc`. Change them there and push. The staff dashboard can switch to another model without a deployment.
6. **Deploy:** go to **Deployments**. The first build starts when you connect the repo. If it ran before the secrets were added, choose **Retry build** or push any commit.
7. **Your subdomain:** go to **Settings → Domains & routes → Add → Custom domain** and enter your subdomain (for example `app.example.com`). Cloudflare creates the DNS record and certificate. Keeping the domain in the dashboard, not in `wrangler.jsonc`, keeps it out of the public repo.
8. **Check it:** open `https://<your subdomain>/api/config`. It should show the profile and the vision model. Then open the app on your phone.

## Day to day

- **Deploying:** push to `main`. Watch progress under **Deployments**. A failed build leaves the previous version running.
- **Logs:** the Worker's **Logs** tab, or **Observability**.
- **Changing an API key:** edit the secret in the dashboard. It applies at once, no redeploy needed.
- **Free plan limits to know:**
  - 100,000 requests a day
  - 10 ms of processor time per request (time spent waiting for the AI doesn't count)
  - 500 MB of database storage
- **Where the app works:** add service areas, stations and rewards in the staff dashboard (`/staff`). They are stored in D1, so they need no deployment and never reach GitHub.
- **Going live:** add at least one service area first, then set `APP_PROFILE` to `production` in `wrangler.jsonc` and push. Without an area, a production server tells everyone they are outside any service area.

## If the build fails

- **"name does not match"**: the Worker's name in the dashboard must be `dunekeeper`, the same as in `wrangler.jsonc`.
- **Database ID error**: `database_id` in `wrangler.jsonc` still holds the zeros. Paste the real ID, push again.
- **Not authorised for D1** during `migrations apply`: open the Worker's **Settings → Builds**, edit the build's API token, and add **D1: Edit**.
- **Missing packages** (for example "wrangler: not found"): change the build command to `npm ci && npm run build`.
- **The site answers `server_misconfigured`**: a secret is missing or misspelled. The message names it. Add it in **Variables and secrets**; no redeploy needed.
