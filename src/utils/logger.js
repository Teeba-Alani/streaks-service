/** One place for structured logs: always the console (JSON, one line each); also CloudWatch Logs when configured. */
const CloudWatchSink = require('./cloudwatchSink');

let sink = null;

function log(fields) {
  const line = { time: new Date().toISOString(), service: 'streaks-service', ...fields };
  console.log(JSON.stringify(line));            // stdout is what AWS container platforms collect
  if (sink) sink.write(line);
}

/** Call once at startup. A CloudWatch problem must not stop the service, so it only warns. */
async function initLogging() {
  const group = process.env.CLOUDWATCH_LOG_GROUP;
  if (!group) return false;
  const candidate = new CloudWatchSink({ group });
  try {
    await candidate.start();
    sink = candidate;
    console.log(`Sending logs to CloudWatch Logs group ${group}`);
    return true;
  } catch (err) {
    console.error(`CloudWatch Logs not available (${err.message}); logging to the console only.`);
    return false;
  }
}

async function closeLogging() { if (sink) { await sink.close(); sink = null; } }

module.exports = { log, initLogging, closeLogging };
