import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const projects = process.argv.slice(2);
const languages = projects.length > 0 ? projects : ['pl', 'en'];
if (languages.some((project) => project !== 'pl' && project !== 'en')) {
  throw new Error('Usage: pnpm test:e2e [pl|en]');
}

function run(executable, args, { env = process.env, capture = false } = {}) {
  const result = spawnSync(executable, args, {
    cwd: root,
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(executable + ' exited with status ' + result.status);
  return result.stdout ?? '';
}

async function loopbackPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function main() {
  const context = run('docker', ['context', 'show'], { capture: true }).trim();
  const endpoint = run('docker', [
    'context', 'inspect', context, '--format', '{{.Endpoints.docker.Host}}',
  ], { capture: true }).trim();
  if (!endpoint.startsWith('unix://') && !endpoint.startsWith('npipe://')) {
    throw new Error('Browser tests require a local Docker Engine.');
  }

  const docker = (args, options) => run('docker', ['--context', context, ...args], options);
  const stackId = 'finoryt-e2e-' + randomBytes(6).toString('hex');
  const image = stackId + ':local';
  const compose = (project, env, args, capture = false) => docker([
    'compose', '--project-name', project,
    '--env-file', 'tests/e2e/compose.env',
    '-f', 'compose.yaml', '-f', 'tests/e2e/compose.override.yaml',
    ...args,
  ], { env, capture });
  let imageBuilt = false;

  try {
    for (const language of languages) {
      const project = stackId + '-' + language;
      const port = await loopbackPort();
      const env = {
        ...process.env,
        COMPOSE_PROFILES: '',
        DOMAIN: 'localhost',
        POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
        AUTH_SECRET: randomBytes(48).toString('base64'),
        CREDENTIALS_KEYS: 'v1:' + randomBytes(32).toString('base64'),
        TELEGRAM_BOT_TOKEN: '',
        TELEGRAM_BOT_USERNAME: '',
        FINORYT_E2E_IMAGE: image,
        FINORYT_E2E_PORT: String(port),
      };
      if (!imageBuilt) {
        compose(project, env, ['build', 'api']);
        imageBuilt = true;
      }

      try {
        compose(project, env, ['up', '--no-build', '--wait', '--wait-timeout', '120']);
        // Docker is still settling host network interfaces right after the previous stack's teardown and this
        // stack's start; Chromium aborts in-flight requests with ERR_NETWORK_CHANGED if it starts too early.
        await delay(10_000);
        const logs = compose(project, env, ['logs', '--no-log-prefix', 'api'], true);
        const token = [...logs.matchAll(/one-time setup token:\s+([\w-]+)/g)].at(-1)?.[1];
        if (!token) throw new Error('The disposable Finoryt API did not generate a setup token.');

        run(process.execPath, [
          'node_modules/@playwright/test/cli.js', 'test',
          '--config', 'tests/e2e/playwright.config.ts', '--project', language,
        ], {
          env: {
            ...process.env,
            FINORYT_E2E_SETUP_TOKEN: token,
            FINORYT_E2E_BASE_URL: 'https://localhost:' + port,
          },
        });
      } catch (error) {
        compose(project, env, ['ps', '--all']);
        throw error;
      } finally {
        compose(project, env, ['down', '--volumes', '--remove-orphans']);
      }
    }
  } finally {
    if (imageBuilt) docker(['image', 'rm', image]);
  }
}

await main();
