import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import vm from 'node:vm';
import worker from '../src/index.js';

const WORKER = 'https://auth.example.com';
const SITE = 'https://cms.example.org';
const EVIL = 'https://evil.example';
const HANDSHAKE = 'authorizing:github';
const TOKEN = 'test-access-token';
const REFRESH_TOKEN = 'test-refresh-token';

const ENV = {
  GITHUB_CLIENT_ID: 'client-id',
  GITHUB_CLIENT_SECRET: 'client-secret',
  ALLOWED_DOMAINS: 'cms.example.org, *.example.net',
};

/**
 * Mock of `fetch`, so no test reaches the network.
 * @type {import('node:test').Mock<typeof fetch>}
 */
let github;

beforeEach(() => {
  github = mock.method(globalThis, 'fetch', async () =>
    Response.json({ access_token: TOKEN, refresh_token: REFRESH_TOKEN }),
  );
  mock.method(console, 'warn', () => {});
  mock.method(console, 'error', () => {});
});

afterEach(() => mock.restoreAll());

/**
 * Send a request to the worker.
 * @param {string} path - Path and query.
 * @param {RequestInit} [init] - Request options.
 * @param {{ [key: string]: string }} [env] - Environment variables.
 * @returns {Promise<Response>} Response.
 */
const send = (path, init, env = ENV) => worker.fetch(new Request(`${WORKER}${path}`, init), env);

/**
 * Start a sign-in.
 * @param {Record<string, string>} [params] - Query parameters to override.
 * @param {{ [key: string]: string }} [env] - Environment variables.
 * @returns {Promise<Response>} Response.
 */
const startAuth = (params = {}, env = ENV) => {
  const query = { provider: 'github', site_id: 'cms.example.org', scope: 'public_repo', ...params };

  return send(`/auth?${new URLSearchParams(query)}`, {}, env);
};

/**
 * Get the query parameters of the GitHub URL the user is sent to.
 * @param {Response} response - Response of the `auth` method.
 * @returns {Record<string, string>} Parameters.
 */
const getAuthorizeParams = (response) => {
  assert.equal(response.status, 302);

  return Object.fromEntries(new URL(response.headers.get('Location') ?? '').searchParams);
};

/**
 * Go through a whole sign-in, with the same variables in both steps unless told otherwise.
 * @param {{ [key: string]: string }} [env] - Environment variables of the callback.
 * @returns {Promise<Response>} Response of the `callback` method.
 */
const signIn = async (env = ENV) => {
  const response = await startAuth();
  const { state } = getAuthorizeParams(response);
  const Cookie = (response.headers.get('Set-Cookie') ?? '').split(';')[0];

  return send(`/callback?code=good-code&state=${state}`, { headers: { Cookie } }, env);
};

/**
 * Run the script of the popup page with a fake window that records what the opener receives.
 * @param {Response} response - Response with HTML.
 * @returns {Promise<{ sent: { data: string, target: string }[], receive: (event: object) => void
 * }>} Messages sent to the opener, and a function to deliver a message to the popup.
 */
const runPopup = async (response) => {
  const [, script] = (await response.text()).match(/<script[^>]*>([\s\S]*)<\/script>/) ?? [];
  /** @type {{ data: string, target: string }[]} */
  const sent = [];
  /** @type {((event: object) => void)[]} */
  const listeners = [];

  const opener = {
    /**
     * Record a message.
     * @param {string} data - Message.
     * @param {string} target - Target origin.
     */
    postMessage: (data, target) => {
      sent.push({ data, target });
    },
  };

  const window = {
    opener,
    /**
     * Keep a listener.
     * @param {string} _type - Event type.
     * @param {(event: object) => void} listener - Listener.
     */
    addEventListener: (_type, listener) => {
      listeners.push(listener);
    },
  };

  vm.runInNewContext(script, { window, URL, RegExp });

  return {
    sent,
    /**
     * Deliver a message to the popup.
     * @param {object} event - Event properties to override.
     */
    receive: (event) => {
      listeners.forEach((listener) =>
        listener({ data: HANDSHAKE, origin: SITE, source: opener, ...event }),
      );
    },
  };
};

/**
 * Assert that a popup page gives the opener nothing but the handshake, whoever answers it.
 * @param {Response} response - Response with HTML.
 * @param {string[]} origins - Origins to answer from.
 */
const assertWithheld = async (response, origins) => {
  const { sent, receive } = await runPopup(response);

  origins.forEach((origin) => receive({ origin }));
  assert.deepEqual(sent, [{ data: HANDSHAKE, target: '*' }]);
};

/**
 * Read the result a popup page passes to a trusted opener.
 * @param {Response} response - Response with HTML.
 * @returns {Promise<{ status: string, content: Record<string, string> }>} Result.
 */
const readResult = async (response) => {
  const { sent, receive } = await runPopup(response);

  receive({});
  assert.equal(sent.length, 2);
  assert.equal(sent[1].target, SITE);

  const [, status, json] = sent[1].data.match(/^authorization:github:(\w+):(.+)$/) ?? [];

  return { status, content: JSON.parse(json) };
};

/**
 * Send a token refresh request.
 * @param {object} [options] - Options.
 * @param {string | null} [options.origin] - `Origin` header.
 * @param {string} [options.body] - Request body.
 * @param {{ [key: string]: string }} [options.env] - Environment variables.
 * @returns {Promise<Response>} Response.
 */
const refresh = ({
  origin = SITE,
  body = JSON.stringify({ grant_type: 'refresh_token', client_id: '', refresh_token: 'old' }),
  env = ENV,
} = {}) =>
  send('/auth', { method: 'POST', headers: origin === null ? {} : { Origin: origin }, body }, env);

/**
 * Values of `ALLOWED_DOMAINS` that list no hostname.
 */
const EMPTY_LISTS = [undefined, '', ' ', ' , ,'].map(
  (ALLOWED_DOMAINS) => /** @type {Record<string, string>} */ ({ ...ENV, ALLOWED_DOMAINS }),
);

/**
 * Hosts where a wildcard has to be refused. This is a copy of the list in the worker, and a test
 * compares the two, so a change in only one of them fails. The worker cannot export its list,
 * because Cloudflare expects every export of the main module to be a handler.
 */
const SHARED_HOSTS = [
  'github.io',
  'gitlab.io',
  'workers.dev',
  'pages.dev',
  'r2.dev',
  'netlify.app',
  'vercel.app',
  'web.app',
  'firebaseapp.com',
  'herokuapp.com',
  'onrender.com',
  'fly.dev',
  'deno.dev',
  'surge.sh',
  'glitch.me',
  'azurestaticapps.net',
  'azurewebsites.net',
  'web.core.windows.net',
  'cloudfront.net',
  'amazonaws.com',
  's3.amazonaws.com',
  'co.uk',
  'org.uk',
  'com.eg',
  'com.au',
  'com.br',
  'com.cn',
  'com.mx',
  'com.tr',
  'co.in',
  'co.jp',
  'co.kr',
  'co.nz',
  'co.za',
];

describe('without ALLOWED_DOMAINS', () => {
  test('the log says that the list is empty', async () => {
    const log = mock.method(console, 'error', () => {});

    await Promise.all(EMPTY_LISTS.map((env) => refresh({ env })));
    assert.deepEqual(
      log.mock.calls.map(({ arguments: [message] }) => message),
      EMPTY_LISTS.map(() => 'ALLOWED_DOMAINS is not set, so no site can sign in.'),
    );
  });

  test('nobody can start a sign-in', async () => {
    const responses = await Promise.all(EMPTY_LISTS.map((env) => startAuth({}, env)));

    await Promise.all(
      responses.map(async (response) => {
        assert.equal(response.headers.get('Location'), null);
        assert.equal((await readResult(response)).content.errorCode, 'UNSUPPORTED_DOMAIN');
      }),
    );
  });

  test('no token is requested for a sign-in that has already started', async () => {
    const responses = await Promise.all(EMPTY_LISTS.map((env) => signIn(env)));

    await Promise.all(
      responses.map(async (response) =>
        assert.equal((await readResult(response)).content.errorCode, 'UNSUPPORTED_DOMAIN'),
      ),
    );
    assert.equal(github.mock.callCount(), 0);
  });

  test('nobody can renew a token', async () => {
    const responses = await Promise.all(EMPTY_LISTS.map((env) => refresh({ env })));

    responses.forEach(({ status }) => assert.equal(status, 403));
    assert.equal(github.mock.callCount(), 0);
  });
});

describe('ALLOWED_DOMAINS entries', () => {
  /**
   * Check whether a site can start a sign-in.
   * @param {string} ALLOWED_DOMAINS - List of hostnames.
   * @param {string} hostname - Hostname of the site.
   * @returns {Promise<boolean>} Result.
   */
  const canStart = async (ALLOWED_DOMAINS, hostname) =>
    (await startAuth({ site_id: hostname }, { ...ENV, ALLOWED_DOMAINS })).status === 302;

  test('a wildcard stands for whole labels', async () => {
    const list = '*.example.com';

    assert.equal(await canStart(list, 'www.example.com'), true);
    assert.equal(await canStart(list, 'docs.api.example.com'), true);
    assert.equal(await canStart(list, 'example.com'), false);
    assert.equal(await canStart(list, 'my-example.com'), false);
    assert.equal(await canStart(list, 'www.example.com.evil.example'), false);
  });

  test('capital letters and one final dot are accepted', async () => {
    assert.equal(await canStart('CMS.Example.org.', 'cms.example.org'), true);
    assert.equal(await canStart('*.Example.com.', 'www.example.com'), true);
    assert.equal(await canStart('cms.example.org..', 'cms.example.org'), false);
  });

  test('the site_id of a request is compared strictly', async () => {
    assert.equal(await canStart('cms.example.org', 'CMS.example.org'), false);
    assert.equal(await canStart('cms.example.org', 'cms.example.org.'), false);
  });

  test('the list of shared hosts here is the same as in the worker', async () => {
    const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
    const [, list = ''] = source.match(/^const SHARED_HOSTS = \[([^\]]*)\];$/m) ?? [];
    const hosts = [...list.matchAll(/'([^']+)'/g)].map(([, host]) => host);

    assert.deepEqual(hosts, SHARED_HOSTS);
  });

  SHARED_HOSTS.forEach((host) => {
    test(`a wildcard for ${host} is refused`, async () => {
      assert.equal(await canStart(`*.${host}`, `someone.${host}`), false);
      assert.equal(await canStart(`*.${host.toUpperCase()}.`, `someone.${host}`), false);
      assert.equal(await canStart(`cms.example.org, *.${host}`, 'cms.example.org'), false);
    });

    test(`a name on ${host} and a name that only ends like it are accepted`, async () => {
      assert.equal(await canStart(`our-org.${host}`, `our-org.${host}`), true);
      assert.equal(await canStart(`*.our-org.${host}`, `cms.our-org.${host}`), true);
      assert.equal(await canStart(`*.evil${host}`, `cms.evil${host}`), true);
    });
  });

  test('a subdomain of a shared host has to be named', async () => {
    assert.equal(await canStart('our-org.github.io', 'our-org.github.io'), true);
    assert.equal(await canStart('our-org.github.io', 'someone.github.io'), false);
    assert.equal(await canStart('*.our-org.workers.dev', 'cms.our-org.workers.dev'), true);
  });

  test('a wildcard for a part of an IP address is refused', async () => {
    assert.equal(await canStart('*.0.0.1', '127.0.0.1'), false);
    assert.equal(await canStart('*.0.1', '127.0.0.1'), false);
    assert.equal(await canStart('cms.example.org, *.0.0.1', 'cms.example.org'), false);
    assert.equal(await canStart('127.0.0.1', '127.0.0.1'), true);
    assert.equal(await canStart('*.123.example', 'cms.123.example'), true);
    assert.equal(await canStart('*.example.123.org', 'cms.example.123.org'), true);
  });

  test('a lone dot does not hide the entries after it', async () => {
    const attempts = [
      ['.', ''],
      ['., *', 'evil.example'],
      ['., *.github.io', 'someone.github.io'],
      ['., cms.example.org', 'cms.example.org'],
      ['cms.example.org, .', 'cms.example.org'],
    ];

    const results = await Promise.all(
      attempts.map(async ([ALLOWED_DOMAINS, hostname]) => {
        const env = { ...ENV, ALLOWED_DOMAINS };

        return [
          await canStart(ALLOWED_DOMAINS, hostname),
          (await refresh({ origin: `https://${hostname || 'evil.example'}`, env })).status,
          (await readResult(await signIn(env))).status,
        ];
      }),
    );

    assert.deepEqual(
      results,
      attempts.map(() => [false, 403, 'error']),
    );
    assert.equal(github.mock.callCount(), 0);
  });

  test('the log quotes the invalid entry as it was written', async () => {
    const log = mock.method(console, 'error', () => {});

    await refresh({ env: { ...ENV, ALLOWED_DOMAINS: 'cms.example.org, .' } });
    await refresh({ env: { ...ENV, ALLOWED_DOMAINS: '*.GitHub.io, *' } });
    assert.deepEqual(
      log.mock.calls.map(({ arguments: [message] }) => message),
      ['"."', '"*.GitHub.io"'].map(
        (entry) => `ALLOWED_DOMAINS has an invalid entry, so no site can sign in: ${entry}`,
      ),
    );
  });

  test('one invalid entry closes the whole list', async () => {
    const entries = [
      '.',
      '..',
      '*.github.io',
      '*.0.0.1',
      '*',
      '*.*',
      '*.com',
      '*example.org',
      'cms*.example.org',
      'cms.*.org',
      'cms.example.*',
      '*.*.example.org',
      '.example.org',
      'https://cms.example.org',
      'cms.example.org:443',
      'cms.example.org/',
      'cms_test.example.org',
      'cms.example.org other.example.org',
    ];

    const results = await Promise.all(
      entries.map(async (entry) => {
        const ALLOWED_DOMAINS = `cms.example.org, ${entry}`;
        const env = { ...ENV, ALLOWED_DOMAINS };

        return [
          await canStart(ALLOWED_DOMAINS, 'cms.example.org'),
          (await refresh({ env })).status,
          (await readResult(await signIn(env))).status,
        ];
      }),
    );

    results.forEach((result) => assert.deepEqual(result, [false, 403, 'error']));
    assert.equal(github.mock.callCount(), 0);
  });
});

describe('sign-in', () => {
  test('a listed site gets the token and the refresh token', async () => {
    const { status, content } = await readResult(await signIn());

    assert.equal(status, 'success');
    assert.deepEqual(content, { provider: 'github', token: TOKEN, refreshToken: REFRESH_TOKEN });

    const [url, init] = github.mock.calls[0].arguments;

    assert.equal(url, 'https://github.com/login/oauth/access_token');
    assert.equal(JSON.parse(String(init?.body)).code, 'good-code');
  });

  test('GitHub is told to come back to this worker', async () => {
    const uri = `${WORKER}/callback`;

    assert.equal(getAuthorizeParams(await startAuth()).redirect_uri, uri);
    await signIn();
    assert.equal(JSON.parse(String(github.mock.calls[0].arguments[1]?.body)).redirect_uri, uri);
  });

  test('an origin that is not listed gets nothing', async () => {
    await assertWithheld(await signIn(), [
      EVIL,
      'null',
      '',
      'https://cms.example.org.evil.example',
      'https://evil-cms.example.org',
      'https://example.net',
      'https://cmsxexample.org',
      'http://cms.example.org',
    ]);
  });

  test('localhost may use plain HTTP when it is listed', async () => {
    const env = { ...ENV, ALLOWED_DOMAINS: 'cms.example.org, localhost' };
    const origin = 'http://localhost:5173';
    const { sent, receive } = await runPopup(await signIn(env));

    receive({ origin });
    assert.equal(sent[1].target, origin);
    assert.equal((await refresh({ origin, env })).status, 200);
    await assertWithheld(await signIn(), [origin]);
  });

  test('a site that is not listed cannot start a sign-in', async () => {
    const response = await startAuth({ site_id: 'evil.example' });

    assert.equal(response.status, 200);
    assert.equal((await readResult(response)).content.errorCode, 'UNSUPPORTED_DOMAIN');
  });

  test('an error has the fields that Sveltia CMS and Decap CMS show', async () => {
    const { status, content } = await readResult(await send('/callback?state=s'));
    const text = 'Failed to receive an authorization code. Please try again later.';

    assert.equal(status, 'error');
    assert.deepEqual(content, {
      provider: 'github',
      error: text,
      errorCode: 'AUTH_CODE_REQUEST_FAILED',
      message: text,
    });
  });

  test('GitLab is not supported', async () => {
    const response = await startAuth({ provider: 'gitlab' });

    assert.equal(response.headers.get('Location'), null);
    assert.match(await response.text(), /UNSUPPORTED_BACKEND/);
  });

  test('values cannot break out of the script', async () => {
    const error = '</script><script>alert(1)</script><!--';

    github.mock.mockImplementation(async () => Response.json({ error }));

    const response = await signIn();
    const html = await response.clone().text();

    assert.equal(html.match(/<\/?script/g)?.length, 2);
    assert.equal(html.includes('<!--'), false);
    assert.equal((await readResult(response)).content.error, error);
  });
});

describe('scope', () => {
  /**
   * Get the scope the worker asks GitHub for.
   * @param {string} scope - Scope the CMS asks for.
   * @param {Record<string, string>} [extra] - Extra environment variables.
   * @returns {Promise<string>} Scope.
   */
  const getRequestedScope = async (scope, extra = {}) =>
    getAuthorizeParams(await startAuth({ scope }, { ...ENV, ...extra })).scope;

  test('only public_repo is requested, whatever the CMS asks for', async () => {
    const scopes = await Promise.all(
      [
        'public_repo',
        'public_repo,user',
        'repo,user',
        'repo',
        'admin:org delete_repo',
        'public_repo,workflow',
        '',
      ].map((scope) => getRequestedScope(scope)),
    );

    assert.deepEqual([...new Set(scopes)], ['public_repo']);
  });

  test('the workflow scope needs GITHUB_ALLOW_WORKFLOW_SCOPE', async () => {
    const scope = 'public_repo,user,workflow';
    const allow = { GITHUB_ALLOW_WORKFLOW_SCOPE: 'true' };

    assert.equal(await getRequestedScope(scope, allow), 'public_repo,workflow');
    assert.equal(await getRequestedScope('repo,workflow,user', allow), 'public_repo,workflow');
    assert.equal(await getRequestedScope('workflow', allow), 'public_repo,workflow');
    assert.equal(await getRequestedScope('repo,user', allow), 'public_repo');
    assert.equal(
      await getRequestedScope(scope, { GITHUB_ALLOW_WORKFLOW_SCOPE: 'false' }),
      'public_repo',
    );
  });
});

describe('popup page', () => {
  test('a message from a window other than the opener is ignored', async () => {
    const { sent, receive } = await runPopup(await signIn());

    receive({ source: {} });
    assert.equal(sent.length, 1);
    receive({});
    assert.equal(sent.length, 2);
  });

  test('no response cuts the popup off from the CMS', async () => {
    const responses = [
      await startAuth(),
      await startAuth({ site_id: 'evil.example' }),
      await signIn(),
      await send('/callback?code=c&state=s'),
    ];

    responses.forEach(({ headers }) => {
      assert.equal(headers.get('Cross-Origin-Opener-Policy'), null);
    });
  });

  test('only its own script may run, and not in a frame', async () => {
    const responses = [await signIn(), await signIn()];
    const policies = responses.map(({ headers }) => headers.get('Content-Security-Policy') ?? '');
    const html = await responses[0].text();
    const [, nonce] = html.match(/<script nonce="([\w-]{36})">/) ?? [];

    assert.ok(policies[0].includes(`default-src 'none'; script-src 'nonce-${nonce}';`));
    assert.ok(policies[0].includes(`frame-ancestors 'none'`));
    assert.ok(policies[0].includes(`form-action 'none'`));
    assert.ok(policies[0].includes(`base-uri 'none'`));
    assert.notEqual(policies[0], policies[1]);
    assert.equal(responses[0].headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(responses[0].headers.get('X-Content-Type-Options'), 'nosniff');
  });
});

describe('state', () => {
  test('each sign-in has a new state', async () => {
    const states = await Promise.all(
      [1, 2].map(async () => getAuthorizeParams(await startAuth()).state),
    );

    assert.match(states[0], /^[0-9a-f]{32}$/);
    assert.notEqual(states[0], states[1]);
  });

  test('a callback needs the state of the same browser', async () => {
    const response = await startAuth();
    const { state } = getAuthorizeParams(response);
    const cookie = (response.headers.get('Set-Cookie') ?? '').split(';')[0];
    const other = 'f'.repeat(32);

    const attempts = await Promise.all([
      send(`/callback?code=c&state=${state}`),
      send(`/callback?code=c&state=${other}`, { headers: { Cookie: cookie } }),
    ]);

    await Promise.all(
      attempts.map(async (attempt) =>
        assert.equal((await readResult(attempt)).content.errorCode, 'CSRF_DETECTED'),
      ),
    );
    assert.equal(github.mock.callCount(), 0);
  });

  test('PKCE ties the code to the browser that started the sign-in', async () => {
    const response = await startAuth();
    const params = getAuthorizeParams(response);
    const cookie = (response.headers.get('Set-Cookie') ?? '').split(';')[0];

    await send(`/callback?code=c&state=${params.state}`, { headers: { Cookie: cookie } });

    const { code_verifier: verifier } = JSON.parse(String(github.mock.calls[0].arguments[1]?.body));

    assert.match(verifier, /^[0-9a-f]{64}$/);
    assert.equal(params.code_challenge_method, 'S256');
    assert.equal(params.code_challenge, createHash('sha256').update(verifier).digest('base64url'));
    // The verifier is useless if someone who sees the URL can work it out
    assert.equal(verifier.includes(params.state), false);
    assert.equal(response.headers.get('Location')?.includes(verifier), false);
  });

  test('the cookie is locked to this host', async () => {
    const response = await startAuth();
    const { state } = getAuthorizeParams(response);
    const [pair, ...attributes] = (response.headers.get('Set-Cookie') ?? '').split('; ');

    assert.match(pair, new RegExp(`^__Host-csrf-token=github_${state}_[0-9a-f]{64}$`));
    assert.deepEqual(attributes.sort(), [
      'HttpOnly',
      'Max-Age=600',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
  });

  test('a cookie with a similar name is ignored', async () => {
    const state = 'a'.repeat(32);

    const responses = await Promise.all(
      ['csrf-token', 'x-csrf-token', 'x__Host-csrf-token'].map((name) =>
        send(`/callback?code=c&state=${state}`, {
          headers: { Cookie: `${name}=github_${state}_${'b'.repeat(64)}` },
        }),
      ),
    );

    await Promise.all(
      responses.map(async (response) =>
        assert.equal((await readResult(response)).content.errorCode, 'CSRF_DETECTED'),
      ),
    );
  });

  test('a cookie with a longer value is ignored', async () => {
    const state = 'a'.repeat(32);
    const Cookie = `__Host-csrf-token=github_${state}_${'b'.repeat(64)}`;
    const path = `/callback?code=c&state=${state}`;
    const longer = await send(path, { headers: { Cookie: `${Cookie}0` } });

    assert.equal((await readResult(longer)).content.errorCode, 'CSRF_DETECTED');
    assert.equal(github.mock.callCount(), 0);
    assert.equal((await readResult(await send(path, { headers: { Cookie } }))).status, 'success');
  });

  test('the cookie is removed after success and after failure', async () => {
    const responses = [await signIn(), await send('/callback?code=c&state=s')];

    responses.forEach((response) => {
      const cookie = response.headers.get('Set-Cookie') ?? '';

      assert.match(cookie, /^__Host-csrf-token=deleted; .*Max-Age=0; Path=\/; .*Secure$/);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
    });
  });
});

describe('refresh', () => {
  test('a listed site can renew its token', async () => {
    const response = await refresh();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), SITE);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), { access_token: TOKEN, refresh_token: REFRESH_TOKEN });
    assert.deepEqual(JSON.parse(String(github.mock.calls[0].arguments[1]?.body)), {
      grant_type: 'refresh_token',
      refresh_token: 'old',
      client_id: 'client-id',
      client_secret: 'client-secret',
    });
  });

  test('other origins are refused before GitHub is asked', async () => {
    const responses = await Promise.all(
      [EVIL, 'http://cms.example.org', 'null', null].map((origin) => refresh({ origin })),
    );

    responses.forEach((response) => {
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
    });
    assert.equal(github.mock.callCount(), 0);
  });

  test('only the refresh grant is accepted', async () => {
    const bodies = [
      { grant_type: 'authorization_code', code: 'stolen-code', refresh_token: 'old' },
      { grant_type: 'refresh_token' },
      { grant_type: 'refresh_token', refresh_token: '' },
      { grant_type: 'refresh_token', refresh_token: { a: 1 } },
      null,
    ].map((body) => JSON.stringify(body));

    const responses = await Promise.all([...bodies, 'not json'].map((body) => refresh({ body })));

    responses.forEach(({ status }) => assert.equal(status, 400));
    assert.equal(github.mock.callCount(), 0);
  });

  test('a preflight request is answered for listed sites only', async () => {
    const [good, bad] = await Promise.all(
      [SITE, EVIL].map((Origin) => send('/auth', { method: 'OPTIONS', headers: { Origin } })),
    );

    assert.equal(good.headers.get('Access-Control-Allow-Origin'), SITE);
    assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);
  });
});
