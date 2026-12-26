'use strict';

// Disk hits bypass this queue. Each consumer owns its own cancellation signal.
class MediaJobs {
  constructor(limit) {
    this.limit = limit;
    this.active = 0;
    this.byKey = new Map();
    this.waiting = new Set();
  }

  request(key, signal, work) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    let job = this.byKey.get(key);
    if (!job) {
      job = { key, work, controller: new AbortController(), consumers: new Set() };
      this.byKey.set(key, job);
      this.waiting.add(job);
    }
    return new Promise((resolve, reject) => {
      const cancel = () => {
        job.consumers.delete(client);
        reject(signal.reason);
        if (job.consumers.size) return;
        this.waiting.delete(job);
        this.byKey.delete(key);
        job.controller.abort();
      };
      const client = { resolve, reject, signal, cancel };
      job.consumers.add(client);
      signal?.addEventListener('abort', cancel, { once:true });
      this.pump();
    });
  }

  pump() {
    while (this.active < this.limit && this.waiting.size) {
      const job = this.waiting.values().next().value;
      this.waiting.delete(job);
      this.active++;
      this.run(job);
    }
  }

  async run(job) {
    const {signal} = job.controller;
    try {
      const result = await job.work(signal);
      for (const client of job.consumers) client.resolve(result);
    } catch (error) {
      for (const client of job.consumers) client.reject(error);
    } finally {
      for (const client of job.consumers) client.signal?.removeEventListener('abort', client.cancel);
      if (this.byKey.get(job.key) === job) this.byKey.delete(job.key);
      this.active--;
      this.pump();
    }
  }
}
module.exports = MediaJobs;
