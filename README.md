# Sveltia CMS Authenticator

## About this fork

This is the [walkthru.earth](https://walkthru.earth) fork of [sveltia/sveltia-cms-auth](https://github.com/sveltia/sveltia-cms-auth). It signs people in with GitHub for Sveltia CMS and Decap CMS on sites that use [Open Authoring](https://sveltiacms.app/en/docs/workflows/open) with a public repository. Open Authoring does not work with a GitHub App, so this fork is used with a GitHub **OAuth app**. Skip Step 2 below, which registers a GitHub App.

What is different from upstream.

- `ALLOWED_DOMAINS` is required. If it is empty, or one entry is wrong, nobody can sign in. The Worker log shows the first wrong entry in quotes.
- A wildcard is only allowed as the first part of a host name, like `*.example.com`.
- A wildcard for some well known shared hosts, like `*.github.io`, is refused. So is a wildcard for a part of an IP address, like `*.0.0.1`.
- A token goes only to an allowed site on `https://`. Only `localhost` may use `http://`.
- The Worker asks GitHub for the `public_repo` scope only. It leaves out `repo` and `user`. The `workflow` scope is off by default.
- The Worker tells GitHub its own callback URL, `https://<worker host>/callback`.
- The state cookie and the popup page are more strict.
- The sign-in uses PKCE, which GitHub recommends for OAuth apps.
- Decap CMS shows the reason when a sign-in fails.
- There are tests.

### Set up

1. Register the callback URL `https://<worker host>/callback` in the GitHub OAuth app. Turn off wildcard matching for it.
2. Run `pnpm install`.
3. Write the host names of your sites in `ALLOWED_DOMAINS` in `wrangler.toml`. A deploy replaces a value that you set only in the Cloudflare dashboard. List only sites where you trust every page, because each page on the host can ask for a token. Never list a wildcard for a host where strangers can get a subdomain, such as `*.github.io`, `*.workers.dev` or a public suffix like `*.co.uk`. Their sites would get tokens. The Worker refuses the most common ones, but it does not know all of them. Use the full host name instead, for example `our-org.github.io`. Capital letters and one final dot in an entry are accepted, so `CMS.Example.org.` means `cms.example.org`. The `site_id` that the CMS sends is compared strictly. It has to be in lower case and without a final dot.
4. Add the secrets. Use the same Worker name in every command.

   ```bash
   pnpm wrangler secret put GITHUB_CLIENT_ID --name <worker name>
   pnpm wrangler secret put GITHUB_CLIENT_SECRET --name <worker name>
   ```

5. Run `pnpm test` and `pnpm wrangler deploy --dry-run`, then `pnpm wrangler deploy --name <worker name>`.

### Replace an existing sign in worker

These steps keep the address of the existing Worker, so the `base_url` of each site stays the same. `wrangler.toml` has the name `sveltia-cms-auth`, so a plain deploy never touches another Worker.

1. List every site that uses the existing Worker. Check that each one is on `https://` and has the CMS configuration below.
2. Add the secrets `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` to the existing Worker. Do not remove its old secrets yet.

   ```bash
   pnpm wrangler secret put GITHUB_CLIENT_ID --name <existing worker name>
   pnpm wrangler secret put GITHUB_CLIENT_SECRET --name <existing worker name>
   ```

3. Write the host names of all these sites in `ALLOWED_DOMAINS` in `wrangler.toml`. Use bare host names, for example `cms.example.com`, without `https://`, a port or a path.
4. Register `https://<worker host>/callback` in the GitHub OAuth app. Keep the old callback URL until the new Worker is proven.
5. Run `pnpm test` and `pnpm wrangler deploy --dry-run`.
6. At the moment of the switch, and not before, deploy with the existing name.

   ```bash
   pnpm wrangler deploy --name <existing worker name>
   ```

7. Sign in on every site from step 1. If one fails, prefer to fix the new Worker, or take sign in offline until it is fixed. To do that, the owner sets `ALLOWED_DOMAINS = ""` in `wrangler.toml` and deploys again with the command from step 6. With an empty list the Worker refuses every new sign-in, every sign-in that has already started and every token renewal. It does not revoke tokens that people already have. `pnpm wrangler rollback --name <existing worker name>` brings back the old code, so use it only when you know that the old code is safe.
8. When all sites work, remove the old secrets and the old callback URL.
9. If you also moved to a new OAuth app, delete the old app or revoke all its user tokens. Its tokens stay valid until then.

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

An OAuth app that is registered on GitHub.com on or after January 5, 2027 [supports only tokens that expire](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#expiring-access-tokens). For an app registered before that date, GitHub sends a refresh token only if tokens that expire are switched on in the settings of the app.

Such a token ends after eight hours. Sveltia CMS then gets a new one through this Worker. Decap CMS 3.20.0 does not renew GitHub tokens, so its users sign in again. With an app registered on or after January 5, 2027, every Decap CMS user of this Worker has to sign in again after eight hours, and no setting turns that off.

## Deploy

The owner deploys by hand with `wrangler deploy`, from a checked out commit that has been reviewed. No workflow deploys this Worker.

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

Sign up with Cloudflare, then follow [Deploy](#deploy) above.

Once deployed, open your Cloudflare Workers dashboard, select the `sveltia-cms-auth` service, then the Worker URL (`https://sveltia-cms-auth.<SUBDOMAIN>.workers.dev`) will be displayed. Copy it for Step 2. It will also be used in Step 4.

### Step 2. Register the Worker as a GitHub App

Open the [Register new GitHub App page](https://github.com/settings/apps/new?name=Sveltia+CMS+Auth+for+YOUR_SITE&url=https://github.com/sveltia/sveltia-cms-auth&webhook_active=false&contents=write&pull_requests=write) on GitHub ([details](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)). This link pre-fills most fields for you. To register the app under an organization instead of your personal account, replace `https://github.com/settings/apps/new` in the link with `https://github.com/organizations/YOUR_ORG/settings/apps/new`.

Edit these two fields:

- **GitHub App name**: Replace `YOUR_SITE` with your site name, or use any name you like. It must be unique on GitHub and up to 34 characters long
- **Redirect URI**: Enter `<YOUR_WORKER_URL>/callback`, using your Worker URL from Step 1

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

Select **Credentials** in the sidebar and click **New secret**. Copy and paste the generated secret to a text editor. We’ll use it in Step 3 below.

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

Go back to the `sveltia-cms-auth` service page on the Cloudflare dashboard, select **Settings** > **Runtime variables and secrets**, and add the following environment variables to your Worker ([details](https://developers.cloudflare.com/workers/configuration/environment-variables/#add-environment-variables-via-the-dashboard)):

- `GITHUB_CLIENT_ID`: **Client ID** from Step 2
- `GITHUB_CLIENT_SECRET`: Secret from Step 2; check **Secret** next to the value to hide it
- `GITHUB_HOSTNAME`: Required only if you’re using GitHub Enterprise Server. Default: `github.com`
- `ALLOWED_DOMAINS`: Your site’s hostname, e.g. `www.example.com`
  - Multiple hostnames can be defined as a comma-separated list, e.g. `www.example.com, www.example.org`
  - A wildcard (`*`) can be used to match any subdomain, e.g. `*.example.com`, which matches `www.example.com`, `blog.example.com`, `docs.api.example.com`, etc. (but not `example.com`)
  - A wildcard has to be the whole first label. `*`, `*example.com` and `*.com` are invalid, and an invalid entry closes the whole list
  - To match a `www`-less naked domain and all the subdomains, use `example.com, *.example.com`
  - The list serves two purposes: it stops other sites from using your Worker at your expense (anti-abuse), and it stops them from obtaining an access token through it (security), because the authenticator releases a token only to a page served from one of these hostnames. Note that the list doesn’t stop someone who already has a user’s refresh token from refreshing it through the Worker outside a browser, so a refresh token should be kept as secret as the access token

<!-- prettier-ignore-start -->
> [!IMPORTANT]
> `ALLOWED_DOMAINS` is required. Without it, nobody can sign in.
<!-- prettier-ignore-end -->

Save and deploy.

### Step 4. Update your CMS configuration

Open `admin/config.yml` locally or remotely, and add your Worker URL from Step 1 as the new `base_url` property under `backend`:

```diff
 backend:
   name: github
   repo: username/repo
   branch: main
+  base_url: <YOUR_WORKER_URL>
```

Commit the change. Once deployed, you can sign into Sveltia CMS remotely with GitHub!

## FAQ

### How do I move to Sveltia CMS Additions?

Follow the [setup guide](https://sveltiacms.app/en/docs/additions/setup). When it comes to the CMS configuration, add `auth_type: additions` under `backend`, and replace `base_url` with the URL of the new Worker. The setup wizard then registers a new GitHub App; the one you registered for this authenticator isn’t reused. GitHub sign-in doesn’t create accounts by itself, so [add your users](https://sveltiacms.app/en/docs/additions/users) with their GitHub usernames on the Administration page, or let the members of a GitHub organization in with a sign-up rule. Users then sign in again, through the service. Once everything works, you can delete this authenticator’s Worker and its GitHub App, which also revokes the tokens the app issued.

### I’ve been using this authenticator with an OAuth app. How do I migrate to a GitHub App?

Register and install a GitHub App as described in Step 2, with the same `<YOUR_WORKER_URL>/callback` redirect URI as the OAuth app, then replace the `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` environment variables with the GitHub App’s credentials. No changes to your CMS configuration are needed. Users will be asked to authorize the new app on their next sign-in. Once everything works, you can delete the old OAuth app, which also revokes the tokens it issued.

An OAuth app still works with this authenticator, but it’s no longer documented here. If you keep using one, the optional `GITHUB_ALLOW_WORKFLOW_SCOPE` environment variable can be set to `true` to let a site request the `workflow` scope with Sveltia CMS’s `auth_scope` option. This fork always requests `public_repo`. It adds `workflow` only if this variable is `true` and the site asks for it, and it requests no other scope.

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
