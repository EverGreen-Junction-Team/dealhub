// Errors only, each naming its sub-account; webhook errors cut to one short line.
process.env.LOG_LEVEL = 'error';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgres://stub/stub';
const { requestFields, oneLineErr, slimWebhookLine, logContext, logger } = await import('../logger.js');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL', m); } else console.log('ok', m); };

ok(logger.level === 'error', 'default level is error');
ok(!logger.isLevelEnabled('warn') && !logger.isLevelEnabled('info'), 'info and warn are off');

const r = requestFields({ method: 'PATCH', originalUrl: '/api/ops/jobs/J123?x=1', session: { locationId: 'LOC1' } });
ok(r.locationId === 'LOC1' && r.route === 'PATCH /api/ops/jobs/J123', 'request gives sub-account and route');
ok(requestFields({ method: 'POST', url: '/webhooks/ghl', body: { locationId: 'LOC2' } }).locationId === 'LOC2', 'webhook body gives sub-account');
ok(requestFields({ method: 'POST', url: '/webhooks/ghl', body: Buffer.from('{}') }).locationId === undefined, 'raw body is skipped');
ok(JSON.stringify(requestFields(undefined)) === '{}', 'no request, no fields');

const axiosErr = Object.assign(new Error('Request failed with status code 422'), { response: { status: 422, data: { message: ['contactId must be a string'] } } });
const line = oneLineErr(axiosErr);
ok(line === '422 · Request failed with status code 422 · CRM: contactId must be a string', 'one-line error: ' + line);
const w = slimWebhookLine({ err: axiosErr, event: { type: 'ContactUpdate', id: 'c1', customFields: [1, 2] }, eventId: 'e1', locationId: 'LOC3' });
ok(typeof w.err === 'string' && w.eventType === 'ContactUpdate' && !w.event && w.locationId === 'LOC3', 'webhook line keeps sub-account, event type, reason');

// End to end through pino, in a child process: pino writes straight to the
// file descriptor, so its output is read from the child's stdout.
if (process.argv[2] === '--emit') {
  logContext.run({ req: { method: 'GET', originalUrl: '/api/deals', locationId: 'LOCX' } }, () => {
    logger.info('hidden');
    logger.warn('hidden too');
    logger.error({ err: new Error('boom') }, 'deals: load failed');
  });
  logContext.run({ req: { method: 'POST', originalUrl: '/webhooks/ghl', body: { locationId: 'LOCW' } } }, () => {
    logger.error({ err: axiosErr, event: { type: 'NoteCreate' } }, 'webhook: note writer failed');
  });
  await new Promise((res) => setTimeout(res, 50));
  process.exit(0);
}
const { execFileSync } = await import('node:child_process');
const out = execFileSync(process.execPath, [new URL(import.meta.url).pathname, '--emit'], { encoding: 'utf8' })
  .split('\n').filter((l) => l.startsWith('{'));
ok(out.length === 2, 'only the two errors were written');
const a = JSON.parse(out[0] || '{}'); const b = JSON.parse(out[1] || '{}');
ok(a.locationId === 'LOCX' && a.route === 'GET /api/deals' && a.err?.stack, 'app error has sub-account, route and stack');
ok(b.locationId === 'LOCW' && b.eventType === 'NoteCreate' && !b.err?.stack && !b.event, 'webhook error is one short line with sub-account');
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
