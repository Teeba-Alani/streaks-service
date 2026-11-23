/**
 * Sends log lines to AWS CloudWatch Logs (Floci locally). Batches lines and flushes every couple of seconds.
 * It must NEVER slow down or break a request: failures are reported on the console and the lines are dropped.
 * Turned on only when CLOUDWATCH_LOG_GROUP is set.
 */
const crypto = require('crypto');
const {
  CloudWatchLogsClient, CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand,
} = require('@aws-sdk/client-cloudwatch-logs');

const MAX_BUFFER = 5000;      // memory guard: drop the oldest lines if CloudWatch is unreachable for long
const MAX_BATCH = 500;        // well below the API limit of 10,000 events per call

class CloudWatchSink {
  constructor({ group, stream, client, flushMs = 2000 }) {
    this.group = group;
    this.stream = stream || `streaks-service/${crypto.randomUUID()}`;
    this.client = client || new CloudWatchLogsClient({
      region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1',
      endpoint: process.env.AWS_ENDPOINT_URL || undefined,
    });
    this.flushMs = flushMs;
    this.buffer = [];
    this.flushing = false;
    this.warned = false;
  }

  async start() {
    for (const cmd of [new CreateLogGroupCommand({ logGroupName: this.group }),
      new CreateLogStreamCommand({ logGroupName: this.group, logStreamName: this.stream })]) {
      try { await this.client.send(cmd); } catch (err) {
        if (err.name !== 'ResourceAlreadyExistsException') throw err;   // "already there" is fine
      }
    }
    this.timer = setInterval(() => this.flush(), this.flushMs);
    this.timer.unref();                                                // never keeps the process alive
  }

  write(obj) {
    this.buffer.push({ timestamp: Date.now(), message: JSON.stringify(obj) });
    if (this.buffer.length > MAX_BUFFER) this.buffer.shift();
    if (this.buffer.length >= 100) this.flush();
  }

  async flush() {
    if (this.flushing || this.buffer.length === 0) return;
    this.flushing = true;
    const batch = this.buffer.splice(0, MAX_BATCH);                    // events are already in time order
    try {
      await this.client.send(new PutLogEventsCommand({
        logGroupName: this.group, logStreamName: this.stream, logEvents: batch,
      }));
      this.warned = false;
    } catch (err) {
      if (!this.warned) console.error(`[cloudwatch] could not send logs, dropping them: ${err.message}`);
      this.warned = true;
    } finally {
      this.flushing = false;
    }
  }

  async close() {
    clearInterval(this.timer);
    while (this.buffer.length) { const before = this.buffer.length; await this.flush(); if (this.buffer.length === before) break; }
  }
}

module.exports = CloudWatchSink;
