# Sveltia CMS Authenticator

## About this fork

This is the [walkthru.earth](https://walkthru.earth) fork of [sveltia/sveltia-cms-auth](https://github.com/sveltia/sveltia-cms-auth). It signs people in with GitHub for Sveltia CMS and Decap CMS on sites that use [Open Authoring](https://sveltiacms.app/en/docs/workflows/open) with a public repository. Open Authoring does not work with a GitHub App, so this fork is used with a GitHub **OAuth app**. Follow [Deploy](#deploy) to set it up, and skip [Step 2](#step-2-register-the-worker-as-a-github-app) below, which registers a GitHub App.

What is different from upstream.

- `ALLOWED_DOMAINS` is required, and its entries are checked strictly. [Deploy](#deploy) has the rules.
- A token goes only to an allowed site on `https://`. Only `localhost` may use `http://`.
- The Worker asks GitHub for the `public_repo` scope only. It leaves out `repo` and `user`. The `workflow` scope is off by default.
- The Worker tells GitHub its own callback URL, `https://<worker host>/callback`.
- The state cookie and the popup page are more strict.
- The sign-in uses PKCE, which GitHub recommends for OAuth apps.
- Decap CMS shows the reason when a sign-in fails.
- There are tests.

### CMS configuration

```yaml
backend:
  name: github
  repo: owner/repository
  branch: main
  base_url: https://<worker host>
  open_authoring: true
  auth_scope: public_repo
publish_mode: editorial_workflow
```

Open Authoring needs `publish_mode: editorial_workflow`. Decap CMS stops with an error without it.

`auth_endpoint` is not needed. Both CMSs use `/auth` by default.

### Tokens that expire

An OAuth app that is registered on GitHub.com on or after January 5, 2027 [supports only tokens that expire](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#expiring-access-tokens). For an app registered before that date, GitHub sends a refresh token only if **Expire user access tokens** is switched on for the app.

Such a token ends after eight hours. Sveltia CMS then gets a new one through this Worker. Decap CMS 3.20.0 does not renew GitHub tokens, so its users sign in again. With an app registered on or after January 5, 2027, every Decap CMS user of this Worker has to sign in again after eight hours, and no setting turns that off.

## Deploy

The owner follows this list by hand. No workflow deploys this Worker. The Worker name is `sveltia-cms-auth`, the same as in `wrangler.toml`. Every command names it, so no other Worker is touched. The Worker has its own address, separate from the old one, which is now switched off.

The Worker is live since 2026-12-26, so a new deploy reaches the sites that use it at once. For a new deploy, do only steps 1, 4, 5 and 6, and step 8 if a test fails.

1. **Before you start.** Check out a commit of `main` that has been reviewed and has a green CI run. Then install, test, and sign in to the right Cloudflare account.

   ```bash
   git switch main && git pull --ff-only && git status
   pnpm install --frozen-lockfile
   pnpm test
   pnpm wrangler login
   pnpm wrangler whoami
   ```

   Find the subdomain of the account in the Cloudflare dashboard under **Workers & Pages**. `<worker host>` below is [`sveltia-cms-auth.<account subdomain>.workers.dev`](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).

2. **Create a fresh GitHub OAuth app.** It must be an OAuth app and not a GitHub App, because Open Authoring does not work with a GitHub App. Do not reuse the app of the old sign in worker. In the settings of the organization, open **Developer settings**, **OAuth apps**, **New OAuth App** ([GitHub guide](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)).
   - **Application name** is any name that people will recognize on the consent screen. **Homepage URL** is the address of your site, for example `https://opensensor.space`. Both are public.
   - **Authorization callback URL** is exactly `https://<worker host>/callback`. Keep [wildcard matching](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#redirect-urls) off for it.
   - **Expire user access tokens** stays on. See [Tokens that expire](#tokens-that-expire) for the rule from January 5, 2027.
   - **Enable Device Flow** stays off.
   - After you register the app, note the client ID and generate a client secret.

3. **Set the two secrets.** Wrangler asks for each value and hides it. Paste it only there, never into a file, a command line or an issue. The first command asks if it may create the Worker. Answer yes.

   ```bash
   pnpm wrangler secret put GITHUB_CLIENT_ID --name sveltia-cms-auth
   pnpm wrangler secret put GITHUB_CLIENT_SECRET --name sveltia-cms-auth
   ```

   The code reads two more variables. Both are optional and not secret. If you need one, add it under `[vars]` in `wrangler.toml`.

   | Variable | Default | Use |
   | --- | --- | --- |
   | `GITHUB_HOSTNAME` | `github.com` | The host of a GitHub Enterprise Server |
   | `GITHUB_ALLOW_WORKFLOW_SCOPE` | off | Only the value `true` lets a site ask for the `workflow` scope on top of `public_repo` |

4. **Check the allowed hosts.** `ALLOWED_DOMAINS` in `wrangler.toml` lists the sites that may sign in, separated by commas. Before you go on, write down every site that used the old worker, now switched off. The host of each one has to be in `ALLOWED_DOMAINS`. A site that breaks a rule below has to move to its own host or stop using sign in before the cleanup in step 7. A change to the list is a pull request, then a new deploy. A deploy replaces a value that you set only in the Cloudflare dashboard.
   - Write only the host name, like `cms.example.com`, without `https://`, a port or a path. Capital letters and one final dot are accepted.
   - `*.example.com` matches every subdomain, but not `example.com` itself. A `*` anywhere else is wrong, and so is a wildcard over a top level name, like `*.com`.
   - One wrong entry closes the whole list, and so does an empty list. Nobody can sign in then. The Worker log shows the first wrong entry in quotes.
   - A wildcard for a well known shared host, like `*.github.io`, or for a part of an IP address is refused. The Worker does not know every shared host, so never list a wildcard for a host where strangers can get a subdomain.
   - Never list a host that serves many unrelated sites under paths. Every page on a listed host can ask for a token, so list only hosts where you trust every page.
   - The `site_id` that the CMS sends has to be in lower case and without a final dot.

5. **Deploy.** If the Worker is already live, first write down the ID of the version that has 100% of the traffic. You need it to go back in step 8.

   ```bash
   pnpm wrangler deployments status --name sveltia-cms-auth
   ```

   Then look at the dry run before you deploy.

   ```bash
   pnpm wrangler deploy --dry-run --name sveltia-cms-auth
   pnpm wrangler deploy --name sveltia-cms-auth
   ```

   Wrangler prints the address. It must be `https://<worker host>`, the same host as in the callback URL of step 2. It is the `base_url` of each [CMS configuration](#cms-configuration). If a CMS page has a Content-Security-Policy, add the address to `connect-src`, because token renewal calls it from the page.

6. **Test against real GitHub.** These need no browser. Replace `opensensor.space` if you test another listed host.

   ```bash
   WORKER='https://<worker host>'
   # A. A listed host may start
   curl -si "$WORKER/auth?provider=github&site_id=opensensor.space"
   # B. Any other host may not
   curl -si "$WORKER/auth?provider=github&site_id=not-listed.example"
   # C. A wrong state, then a missing state
   curl -si "$WORKER/callback?code=test&state=wrong"
   curl -si "$WORKER/callback?code=test"
   # D. Renewal from a host that is not listed, then from a listed one without a token
   curl -si -X POST -H 'Origin: https://not-listed.example' "$WORKER/auth"
   curl -si -X POST -H 'Origin: https://opensensor.space' "$WORKER/auth"
   ```

   - [ ] A gives `302` to `https://github.com/login/oauth/authorize`, with your callback URL, `scope=public_repo` and `code_challenge_method=S256`. If it gives `200` with `MISCONFIGURED_CLIENT`, a secret is missing.
   - [ ] B gives `200` with `UNSUPPORTED_DOMAIN` in the page and no `Location` header.
   - [ ] C gives `200` with `CSRF_DETECTED`, then `200` with `AUTH_CODE_REQUEST_FAILED`.
   - [ ] D gives `403` with `unsupported_domain`, then `400` with `invalid_request`.

   This part needs a browser. Open a page, paste the code into its console and sign in. It prints only the kind of each message and never the token.

   ```js
   addEventListener('message', ({ data, origin, source }) => {
     if (origin !== 'https://<worker host>') return;
     console.log(data.slice(0, 28));
     if (data === 'authorizing:github') source.postMessage(data, origin);
   });
   open('https://<worker host>/auth?provider=github&site_id=opensensor.space');
   ```

   - [ ] On `https://opensensor.space` it prints `authorizing:github`, then `authorization:github:success`. The consent screen of the first sign-in asks for public repositories only.
   - [ ] On `https://example.com`, which is not listed, it prints only `authorizing:github`. The token stays in the popup.

   The rest needs a CMS page that uses the new Worker. Do it right after you switch the first site in step 7, with Sveltia CMS.

   - [ ] Sign in from the CMS page works.
   - [ ] The token is renewed. Wait eight hours, or in the browser tools change one character of `token` in the local storage entry `sveltia-cms.user` and reload the page. The network list shows a `POST` to `/auth` with `200`, and you stay signed in.
   - [ ] An account without write access can sign in, accept the fork, save an entry and choose Send for Review. A pull request from the fork opens. Close it after the test.

7. **Switch the sites.** Set `base_url` of one site to the new address, finish the tests above, then switch the other sites. When every site on your list from step 4 works, clean up in this order.
   - Make sure the user tokens of the old OAuth app are revoked. Look for a control for this in the settings of the app. The GitHub docs do not describe one, so if there is none, ask each user to revoke the app under **Settings**, **Applications**, **Authorized OAuth Apps**. Do not skip this, because the GitHub docs do not say that deleting an app ends its tokens.
   - Delete the old OAuth app under **Advanced**, **Delete application**.
   - Retire the old worker for good with `pnpm wrangler delete --name <old worker name>`. This cannot be undone.

8. **If something goes wrong.** If a test fails after a new deploy, go back to the version ID that you wrote down in step 5.

   ```bash
   pnpm wrangler rollback <version ID> --name sveltia-cms-auth
   ```

   - This brings back the code, the variables and the compatibility date of that version together. Check `ALLOWED_DOMAINS` right after, as in [Take sign in offline](#take-sign-in-offline), and repeat the tests of step 6.
   - A rollback does not change `wrangler.toml` or the code in this repo. Revert the change in a pull request before the next deploy, or that deploy takes it live again.
   - If sign in has to stop at once, [take sign in offline](#take-sign-in-offline) and do not use a rollback.

   After the first deploy there is no earlier version to go back to. If the old worker still runs then, you can set the old `base_url` again until the cleanup in step 7. If it is switched off, as it is now, or after the cleanup, fix the new Worker or [take sign in offline](#take-sign-in-offline).

### Take sign in offline

Set `ALLOWED_DOMAINS = ""` in `wrangler.toml` and run the deploy command from step 5 again. In an emergency the owner may do this before the pull request is merged. The Worker then refuses every new sign-in, every sign-in that has already started and every token renewal. It does not revoke tokens that people already have.

Do not use a rollback to take sign in offline. `pnpm wrangler rollback --name sveltia-cms-auth` makes an earlier [version](https://developers.cloudflare.com/workers/versions-and-deployments/#versions) live again, and a version holds the variables as well as the code. So it also brings back the `ALLOWED_DOMAINS` of that version, which can turn sign in on again or allow a host that you removed. Roll back only when you know that the old version is safe, and check the list right after. Look at `ALLOWED_DOMAINS` in the settings of the Worker in the Cloudflare dashboard, and repeat request A from step 6 with each host that you removed. It must be refused as in B. After the first deploy there is no earlier version that can sign people in.

## About the authenticator

This section and the rest of this file are from upstream, with small changes for this fork.

This simple [Cloudflare Workers](https://workers.cloudflare.com/) script allows [Sveltia CMS](https://sveltiacms.app/en/) users to authenticate with GitHub through a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/about-creating-github-apps).

Unlike an OAuth app, a GitHub App only gets access to the repositories it’s installed on, with the permissions it needs, so users no longer have to grant access to all of their repositories, including private ones, just to edit one site.

<!-- prettier-ignore-start -->
> [!IMPORTANT]
> **In most cases, you don’t need this authenticator**. Sveltia CMS supports multiple authentication methods for GitHub and GitLab, so you can choose the one that best suits your needs without having to set up this OAuth client.

> [!TIP]
> **We now recommend [Sveltia CMS Additions](https://sveltiacms.app/en/docs/additions) instead.** Like this authenticator, it runs on Cloudflare Workers for free and signs users in with a GitHub App, but its setup wizard registers the app for you, so there are no credentials to copy by hand. On top of that, it adds user roles, sign-in without a GitHub account, real-time entry locks, comments and shared API keys. It requires Sveltia CMS v0.271.0 or later and doesn’t support GitHub Enterprise Server yet. This authenticator remains available for those who only need GitHub sign-in.
<!-- prettier-ignore-end -->

## When to use it

### You don’t need it if…

- You’re migrating from Netlify CMS or Decap CMS
  - Your site is being deployed to Netlify
    - You can keep using Netlify’s built-in OAuth client for Sveltia CMS without any changes to your CMS configuration.
  - You already use [another 3rd party OAuth client](https://decapcms.org/docs/external-oauth-clients/)
    - You can keep using it for Sveltia CMS without any changes to your CMS configuration.
- You’re using GitHub
  - You or technical users are the only users of your CMS instance
    - Use the [access token method](https://sveltiacms.app/en/docs/backends/github#access-token) instead.
- You’re using GitLab
  - This authenticator only supports GitHub. Use the [access token method](https://sveltiacms.app/en/docs/backends/gitlab#access-token) or [client-side PKCE authorization](https://sveltiacms.app/en/docs/backends/gitlab#pkce-authorization) instead.

### You may need it only if…

- You’re using GitHub
  - Non-technical users need to sign into the CMS
    - Consider [Sveltia CMS Additions](https://sveltiacms.app/en/docs/additions) first. It provides the same GitHub sign-in with an easier setup, along with sign-in without a GitHub account and other features for teams.
    - This authenticator still suits a site that only needs GitHub sign-in, or one on GitHub Enterprise Server. It provides a better user experience than the access token method, which requires users to create and manage their own personal access tokens.

## How to use it

### Step 1. Deploy this project to Cloudflare Workers

Sign up with Cloudflare, then follow [Deploy](#deploy) above. If you use a GitHub App in place of the OAuth app, register it as described in Step 2 and use its client ID and secret there.

### Step 2. Register the Worker as a GitHub App

Open the [Register new GitHub App page](https://github.com/settings/apps/new?name=Sveltia+CMS+Auth+for+YOUR_SITE&url=https://github.com/sveltia/sveltia-cms-auth&webhook_active=false&contents=write&pull_requests=write) on GitHub ([details](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)). This link pre-fills most fields for you. To register the app under an organization instead of your personal account, replace `https://github.com/settings/apps/new` in the link with `https://github.com/organizations/YOUR_ORG/settings/apps/new`.

Edit these two fields:

- **GitHub App name**: Replace `YOUR_SITE` with your site name, or use any name you like. It must be unique on GitHub and up to 34 characters long
- **Redirect URI**: Enter `<YOUR_WORKER_URL>/callback`, using your Worker URL, as described in [Deploy](#deploy)

Review the other fields, which should already be set as follows:

- Expire user authorization tokens: Checked (recommended; see the note below)
- Request user authorization (OAuth) during installation: Unchecked
- Enable Device Flow: Unchecked
- Webhook > Active: Unchecked
- Repository permissions:
  - Contents: **Read and write** (pre-filled)
  - Metadata: **Read-only** (selected automatically)
  - Pull requests: **Read and write** (pre-filled; required for the [editorial workflow](https://sveltiacms.app/en/docs/workflows/editorial))
  - Workflows: **No access**; change it to **Read and write** only if users need to edit files under `.github/workflows`
- Where can this GitHub App be installed: **Only on this account**; change it to **Any account** if your site repository belongs to another account, such as an organization

Click **Create GitHub App**. Once registered, the app’s **Client ID** will be displayed. Copy and paste it to a text editor. We’ll use it in Step 3 below.

Select **Credentials** in the sidebar and click **New secret**. Keep the page open and paste the secret only into the Wrangler prompt in Step 3 below.

Install the app on the account that owns your site repository:

1. Select **Install App** in the sidebar, and click **Install** next to the account.
1. Under **for these repositories**, choose **Only select repositories**, click **Select repositories** and select your site repository.
1. Under **with these permissions**, make sure the app requests read access to metadata and read and write access to code and pull requests, plus workflows if you enabled them.
1. Click **Install**.

Anyone with write access to the repository can then sign into the CMS; they only need to authorize the app on their first sign-in, without installing it themselves. The authorization can be reviewed or revoked under **Settings** > **Applications** > **Authorized GitHub Apps**.

<!-- prettier-ignore-start -->
> [!NOTE]
> With token expiration enabled, a user access token expires after 8 hours, and Sveltia CMS refreshes it automatically through this authenticator using a refresh token, which is valid for 6 months. A user only has to sign in again after not using the CMS for that long. If you disable token expiration, the access token remains valid until it’s revoked, which is less secure.
<!-- prettier-ignore-end -->

<!-- prettier-ignore-start -->
> [!NOTE]
> The `auth_scope` backend option in Sveltia CMS has no effect with a GitHub App, because the app’s access is determined by its permissions and installations rather than OAuth scopes. Also, [Open Authoring](https://sveltiacms.app/en/docs/workflows/open) is not supported, as the app would have to be installed on each contributor’s fork.
<!-- prettier-ignore-end -->

### Step 3. Configure the Worker

Set the client ID and secret from Step 2 as secrets, and list your sites in `ALLOWED_DOMAINS`. [Deploy](#deploy) has the commands, the optional variables and the rules of the list.

The list stops other sites from using your Worker at your expense. It also stops them from obtaining an access token, because the authenticator releases a token only to a page served from one of these hostnames. The list doesn’t stop someone who already has a user’s refresh token from refreshing it through the Worker outside a browser, so a refresh token should be kept as secret as the access token.

### Step 4. Update your CMS configuration

Open `admin/config.yml` locally or remotely, and add your Worker URL as the `base_url` property under `backend`, as in [CMS configuration](#cms-configuration) above. Leave out `open_authoring` with a GitHub App.

Commit the change. Once deployed, you can sign into Sveltia CMS remotely with GitHub!

## FAQ

### How do I move to Sveltia CMS Additions?

Follow the [setup guide](https://sveltiacms.app/en/docs/additions/setup). When it comes to the CMS configuration, add `auth_type: additions` under `backend`, and replace `base_url` with the URL of the new Worker. The setup wizard then registers a new GitHub App; the one you registered for this authenticator isn’t reused. GitHub sign-in doesn’t create accounts by itself, so [add your users](https://sveltiacms.app/en/docs/additions/users) with their GitHub usernames on the Administration page, or let the members of a GitHub organization in with a sign-up rule. Users then sign in again, through the service. Once everything works, you can delete this authenticator’s Worker and its GitHub App. Before you delete the app, make sure the user tokens it issued are revoked. Each user can revoke the app under **Settings**, **Applications**, **Authorized GitHub Apps**.

### I’ve been using this authenticator with an OAuth app. How do I migrate to a GitHub App?

Register and install a GitHub App as described in Step 2, with the same `<YOUR_WORKER_URL>/callback` redirect URI as the OAuth app, then replace the `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` environment variables with the GitHub App’s credentials. No changes to your CMS configuration are needed. Users will be asked to authorize the new app on their next sign-in. Once everything works, make sure the user tokens of the old OAuth app are revoked, as in step 7 of [Deploy](#deploy), then delete the app.

An OAuth app still works with this authenticator, and this fork needs one for Open Authoring. See [Deploy](#deploy).

### How do I sign in from a local development server with `ALLOWED_DOMAINS` set?

When running on `localhost`, Sveltia CMS sends `cms.netlify.com` to the authenticator as the site domain instead of `localhost`, unless the [`site_domain`](https://sveltiacms.app/en/docs/backends#site-domain) backend option is set. The authenticator also checks the hostname of the page that receives the token, which is `localhost` in this case. To sign in locally, do one of the following:

- Add both `localhost` and `cms.netlify.com` to `ALLOWED_DOMAINS`, e.g. `www.example.com, localhost, cms.netlify.com`
- Add `localhost` to `ALLOWED_DOMAINS`, and set the `site_domain` option to `localhost` in your local CMS configuration. Don’t deploy this configuration, or your live site will send `localhost` as well and fail to sign in

Don’t include a port number, such as `localhost:5173`, in `ALLOWED_DOMAINS`, as only the hostname is compared.

### What happened to GitLab support?

It has been removed. GitLab supports [client-side PKCE authorization](https://sveltiacms.app/en/docs/backends/gitlab#pkce-authorization), which doesn’t require a server like this one.

### Why do I have to set this thing up in the first place?

Technically, we could host Sveltia CMS Authenticator on our own server and let anyone use it, just like Netlify does. The cost probably wouldn’t matter because it’s just a small, short-lived script. However, running such a **service** certainly comes with legal, privacy and security liabilities that we cannot afford. Remember that Sveltia CMS is nothing more than [@kyoshino](https://github.com/kyoshino)’s personal project. That’s why the authenticator is not offered as SaaS and you have to install it yourself.

## Acknowledgements

This project was inspired by [`netlify-cms-oauth-firebase`](https://github.com/Herohtar/netlify-cms-oauth-firebase).
