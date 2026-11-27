import pino from 'pino';

const isProd = process.env.NODE_ENV === 'production';
const targets = [
  isProd
    ? { target: 'pino/file', level: process.env.LOG_LEVEL || 'info', options: { destination: 1 } }
    : {
        target: 'pino-pretty',
        level: process.env.LOG_LEVEL || 'info',
        options: { colorize: true, translateTime: 'HH:MM:ss Z', ignore: 'pid,hostname' }
      }
];

// Centralised JSON log file (ship to Logtail/ELK with a sidecar); correlationId is in every line.
if (process.env.LOG_FILE) {
  targets.push({
    target: 'pino/file',
    level: process.env.LOG_LEVEL || 'info',
    options: { destination: process.env.LOG_FILE, mkdir: true }
  });
}

export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: process.env.SERVICE_NAME || undefined },
  transport: { targets }
});
