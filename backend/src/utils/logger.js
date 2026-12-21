const env = require('../config/env');

function createLogger() {
  const format = (level, message, meta = {}) =>
    JSON.stringify({
      ts: new Date().toISOString(),
      level,
      message,
      ...meta,
    });

  return {
    info: (msg, meta) => {
      if (env.nodeEnv !== 'test') console.log(format('INFO', msg, meta));
    },
    warn: (msg, meta) => {
      if (env.nodeEnv !== 'test') console.warn(format('WARN', msg, meta));
    },
    error: (msg, meta) => {
      console.error(format('ERROR', msg, meta));
    },
  };
}

module.exports = createLogger();
