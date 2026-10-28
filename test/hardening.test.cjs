'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  crypto = require('node:crypto'),
  fs = require('node:fs'),
  vm = require('node:vm');
const security = require('../lib/security'),
  { authorize, known } = require('../lib/socket-policy'),
  reporting = require('../lib/reporting'),
  messaging = require('../lib/messaging');
const { transaction } = require('../lib/db');
const operator = { id: 'operator-1', nome: 'Ana', perfil: 3 },
  supervisor = { id: 'supervisor-1', perfil: 2 };
const fake = (fn) => ({
  query(sql, params, cb) {
    try {
      cb(null, fn(sql, params));
    } catch (err) {
      cb(err);
    }
  },
});
test('senhas novas: salt único, verificação correta e rejeição de senha curta', async () => {
  const a = await security.hashPassword('Uma senha longa 123'),
    b = await security.hashPassword('Uma senha longa 123');
  assert.notEqual(a, b);
  assert.equal(await security.verifyPassword('Uma senha longa 123', a), true);
  assert.equal(await security.verifyPassword('errada', a), false);
  await assert.rejects(security.hashPassword('123'), { code: 'VALIDATION' });
  assert.equal(await security.verifyPassword('x', 'scrypt$999999999$8$1$x$x'), false);
});
test('MD5 legado só é verificado para migração, nunca gerado como senha nova', async () => {
  assert.equal(
    await security.verifyPassword('abc', crypto.createHash('md5').update('abc').digest('hex')),
    true,
  );
});
test('origem, cookie e telefone rejeitam valores forjados', () => {
  assert.equal(
    security.allowedOrigin({ origin: 'https://ccs.example', host: 'ccs.example' }),
    true,
  );
  for (const origin of ['https://evil.example', 'null', undefined, 'javascript:x'])
    assert.equal(security.allowedOrigin({ origin, host: 'ccs.example' }), false);
  assert.equal(security.cookieToken({ cookie: 'lm_session=evil' }), null);
  assert.equal(security.mobile('5511999999999'), '5511999999999');
  assert.throws(() => security.mobile('1 OR 1=1'));
});
test('polling sem Origin exige Referer permitido e metadado same-origin', () => {
  assert.equal(
    security.allowedSocketOrigin({
      host: 'localhost:8085',
      referer: 'http://localhost:8085/supervisor/dashboard.html',
      'sec-fetch-site': 'same-origin',
    }),
    true,
  );
  assert.equal(
    security.allowedSocketOrigin({
      host: 'localhost:8085',
      referer: 'https://evil.example/',
      'sec-fetch-site': 'cross-site',
    }),
    false,
  );
  assert.equal(security.allowedSocketOrigin({ host: 'localhost:8085' }), false);
  assert.equal(
    security.allowedSocketOrigin({
      host: 'localhost:8085',
      origin: 'https://evil.example',
      referer: 'http://localhost:8085/',
      'sec-fetch-site': 'same-origin',
    }),
    false,
  );
});
test('identidade vem da sessão e operador não administra contas nem exporta', async () => {
  const p = await authorize(
    'bi-questions',
    { fkid: 'outra-pessoa', fkname: 'Gestor' },
    operator,
    fake(() => []),
  );
  assert.equal(p.fkid, operator.id);
  for (const event of [
    'add_agent',
    'upd_agent',
    'del_agent',
    'bi-report1toxlsx',
    'force_disconnect',
    'sentinel_message_send',
    'bi-auth',
  ])
    await assert.rejects(
      authorize(
        event,
        {},
        operator,
        fake(() => []),
      ),
      { code: 'FORBIDDEN' },
    );
  await assert.rejects(
    authorize(
      'upd_agent',
      {},
      supervisor,
      fake(() => []),
    ),
    { code: 'FORBIDDEN' },
  );
});
test('mensagem e histórico exigem vínculo com atendimento', async () => {
  for (const event of ['send_chat', 'bi-historyone', 'bi-livehistory'])
    await assert.rejects(
      authorize(
        event,
        { mobile: '5511999999999', message: 'Olá', sessionid: 'abc' },
        operator,
        fake(() => []),
      ),
      { code: 'FORBIDDEN' },
    );
});
test('todo comando registrado tem política explícita ou está deliberadamente bloqueado', () => {
  const source = fs
    .readFileSync(require.resolve('../appMaria'), 'utf8')
    .replace(/^\s*\/\/.*$/gm, '');
  for (const [, event] of source.matchAll(/socket\.on\(['"]([^'"]+)/g))
    assert.ok(known.has(event) || ['bi-auth', 'sentinel_message_send'].includes(event), event);
});
test('relatórios usam parâmetros, período limitado e filtro do próprio operador', () => {
  const f = reporting.filters(
    { nome: "' OR 1=1 --", start: '2026-10-01 00:00:00', end: '2026-10-22 23:59:59' },
    operator,
  );
  assert.ok(!f.sql.includes('OR 1=1'));
  assert.ok(f.params.includes("%' OR 1=1 --%"));
  assert.equal(f.params.at(-1), operator.id);
  assert.throws(() => reporting.filters({ params: 'DROP TABLE tab_logs' }), { code: 'VALIDATION' });
  assert.throws(
    () => reporting.filters({ start: '2020-01-01 00:00:00', end: '2026-01-01 00:00:00' }),
    { code: 'VALIDATION' },
  );
});
test('dashboard reconcilia carteiras online, offline e sem responsável e calcula TMA em segundos', async () => {
  const db = fake((sql) =>
    sql.includes('GROUP BY')
      ? [
          { fkto: 'on', total: 3 },
          { fkto: 'off', total: 44 },
          { fkto: null, total: 1 },
        ]
      : [{ active: 48, waiting: 0, closed: 10, tma_seconds: 763 }],
  );
  const m = await reporting.dashboard(db, ['on']);
  assert.equal(m.active, m.assigned_online + m.assigned_offline + m.unassigned);
  assert.equal(m.tma_seconds, 763);
});
test('callback valida lote inteiro e não aceita telefone ou mídia inválidos', () => {
  const valid = {
    message_id: 'provider-1',
    phone: '5511999999999',
    username: 'Maria',
    payload: { type: 'text', body: 'Olá' },
  };
  assert.equal(messaging.normalizeBatch([valid], 'message', 'account')[0].body, 'Olá');
  assert.throws(
    () => messaging.normalizeBatch([valid, { ...valid, phone: 'errado' }], 'message', 'a'),
    { code: 'VALIDATION' },
  );
  assert.throws(
    () =>
      messaging.normalizeBatch(
        [{ ...valid, payload: { type: 'image', body: { file: 'javascript:alert(1)' } } }],
        'message',
        'a',
      ),
    { code: 'VALIDATION' },
  );
});
test('callback exige token ou assinatura sobre os bytes originais', () => {
  process.env.WEBHOOK_TOKEN = 'test-secret';
  let status,
    next = 0;
  const res = {
    status(n) {
      status = n;
      return this;
    },
    json() {},
  };
  messaging.webhookAuth({ headers: {} }, res, () => next++);
  assert.equal(status, 401);
  messaging.webhookAuth({ headers: { authorization: 'Bearer test-secret' } }, res, () => next++);
  assert.equal(next, 1);
  delete process.env.WEBHOOK_TOKEN;
  process.env.WEBHOOK_SIGNING_SECRET = 'signing';
  const rawBody = Buffer.from('{"a":1}');
  messaging.webhookAuth(
    {
      headers: {
        'x-hub-signature-256':
          'sha256=' + crypto.createHmac('sha256', 'signing').update(rawBody).digest('hex'),
      },
      rawBody,
    },
    res,
    () => next++,
  );
  assert.equal(next, 2);
  delete process.env.WEBHOOK_SIGNING_SECRET;
});
test('transação desfaz falhas e sempre devolve conexão', async () => {
  const calls = [];
  const conn = {
    beginTransaction: (cb) => {
      calls.push('begin');
      cb();
    },
    commit: (cb) => {
      calls.push('commit');
      cb();
    },
    rollback: (cb) => {
      calls.push('rollback');
      cb();
    },
    release: () => calls.push('release'),
  };
  await assert.rejects(
    transaction({ getConnection: (cb) => cb(null, conn) }, async () => {
      throw Error('erro');
    }),
  );
  assert.deepEqual(calls, ['begin', 'rollback', 'release']);
});
test('deadlock repete somente após rollback e libera cada conexão uma vez', async () => {
  let attempts = 0,
    released = 0,
    rolledBack = 0,
    committed = 0;
  const pool = {
    getConnection: (cb) =>
      cb(null, {
        beginTransaction: (cb) => cb(),
        commit: (cb) => {
          committed++;
          cb();
        },
        rollback: (cb) => {
          rolledBack++;
          cb();
        },
        release: () => released++,
      }),
  };
  const result = await transaction(pool, async () => {
    if (++attempts < 3) throw Object.assign(Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' });
    return 'ok';
  });
  assert.equal(result, 'ok');
  assert.equal(attempts, 3);
  assert.equal(released, 3);
  assert.equal(rolledBack, 2);
  assert.equal(committed, 1);
});
test('inbox deduplica evento com chave estável e só retorna depois do commit', async () => {
  const keys = new Set(),
    steps = [];
  const conn = {
    ...fake((sql, p) => {
      keys.add(p[1]);
      return { affectedRows: 1 };
    }),
    beginTransaction: (cb) => cb(),
    commit: (cb) => {
      steps.push('commit');
      cb();
    },
    rollback: (cb) => cb(),
    release() {},
  };
  const pool = { getConnection: (cb) => cb(null, conn) },
    body = [{ message_id: 'm1', phone: '5511999999999', payload: { type: 'text', body: 'Oi' } }];
  await messaging.receiveBatch(pool, body, 'message', 'a');
  await messaging.receiveBatch(pool, body, 'message', 'a');
  assert.equal(keys.size, 1);
  assert.deepEqual(steps, ['commit', 'commit']);
});
test('outbox rejeita reutilização do identificador com outro conteúdo', async () => {
  process.env.OTIMA_TEXT_URL = 'https://provider.example/text';
  let stored;
  const db = fake((sql, p) => {
    if (sql.startsWith('INSERT')) stored = stored || { id: p[0], payload_hash: p[4] };
    return [stored];
  });
  const options = { url: process.env.OTIMA_TEXT_URL, body: { text: 'Oi' } };
  const a = await messaging.enqueue(db, options, 'unique-client-id'),
    b = await messaging.enqueue(db, options, 'unique-client-id');
  assert.equal(a.body, b.body);
  await assert.rejects(
    messaging.enqueue(db, { ...options, body: { text: 'outro' } }, 'unique-client-id'),
    { code: 'CONFLICT' },
  );
  delete process.env.OTIMA_TEXT_URL;
});
test('envios ficam desligados sem habilitação explícita', async () => {
  delete process.env.ENABLE_PROVIDER_SENDS;
  await messaging.deliverOutbox(
    fake(() => {
      throw Error('não deve consultar');
    }),
    () => {
      throw Error('não deve enviar');
    },
  );
});
test('renderização escapa HTML, bloqueia URL executável e preserva duração maior que 24h', () => {
  const window = { location: { origin: 'http://localhost' } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/security-client'), 'utf8'), {
    window,
    URL,
  });
  assert.equal(
    window.LMSecurity.escapeText('<img onerror="x">'),
    '&lt;img onerror=&quot;x&quot;&gt;',
  );
  assert.equal(window.LMSecurity.safeUrl('javascript:alert(1)'), '');
  assert.equal(window.LMSecurity.duration(90061), '25:01:01');
  assert.equal(window.LMSecurity.duration(null), '—');
});
