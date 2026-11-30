/**
 * Required secrets. Reads lazily (at call time, after dotenv has run) and NEVER falls back to a
 * guessable default: a missing secret is a startup/config error, not a silent "change-me" key.
 */
const PLACEHOLDER = /^change-?me/i;

export function getSecret(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Required environment variable ${name} is not set. Define it in .env (see .env.example).`);
  }
  if (process.env.NODE_ENV === 'production' && PLACEHOLDER.test(value)) {
    throw new Error(`${name} still has its placeholder value; set a real secret before running in production.`);
  }
  return value;
}

/** Call once from each service's start() so a misconfigured service fails immediately, not on first request. */
export function assertRequiredSecrets(names = ['INTERNAL_API_KEY']) {
  for (const name of names) getSecret(name);
}
