'use strict';
const path = require('node:path');
const { query } = require('../src/platform/database');
const runner = require('./migration-runner');
const requiredTables = Object.freeze([
  'tab_usuarios',
  'tab_atendein',
  'tab_filain',
  'tab_encerrain',
  'tab_logs',
  'tab_ativo',
  'tab_templates',
  'tab_statusen',
  'app_sessions',
  'app_inbox',
  'app_outbox',
  'app_receipts',
  'app_audit',
  'app_quick_replies',
  'app_schema_migrations',
  'crm_customers',
  'app_patients',
  'app_patient_contacts',
  'app_patient_contact_links',
  'app_conversation_patient_contexts',
  'app_attendance_requests',
  'app_agenda_settings',
  'app_agenda_professionals',
  'app_professional_access',
  'app_agenda_services',
  'app_agenda_hours',
  'app_agenda_blocks',
  'app_agenda_bookings',
  'app_agenda_booking_events',
  'app_agenda_reminder_policy',
  'app_agenda_reminder_permissions',
  'app_agenda_reminder_opposition',
  'app_agenda_reminder_jobs',
  'app_agenda_reminder_targets',
  'app_agenda_reminder_responses',
  'app_agenda_booking_confirmations',
  'app_agenda_pilot_handling',
  'app_agenda_wait_entries',
  'app_agenda_recovery_offers',
  'app_agenda_recovery_tasks',
  'app_agenda_recovery_task_events',
  'app_response_intakes',
  'app_response_messages',
  'app_response_calendars',
  'app_journey_channels',
  'app_journey_versions',
  'app_journey_sectors',
  'app_journey_sessions',
  'app_journey_metrics',
  'app_teams',
  'app_team_members',
  'app_team_journey_mappings',
  'app_team_work_events',
  'app_work_contingency',
  'app_work_coverage',
  'app_access_profile_drafts',
  'app_access_policy_state',
  'app_access_profile_revisions',
  'app_access_subjects',
  'app_access_operations',
]);
async function assertCompatible(
  database,
  { migrations = runner.loadMigrations(path.join(__dirname, 'migrations')) } = {},
) {
  const rows = await query(
    database,
    'SELECT TABLE_NAME,ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()',
  );
  const tables = new Map(rows.map((row) => [row.TABLE_NAME, row.ENGINE]));
  const pending = runner.planMigrations(migrations, await runner.history(database));
  if (pending.length)
    throw Error(
      'Migrações pendentes: ' + pending.map((migration) => migration.filename).join(', '),
    );
  if (requiredTables.some((name) => tables.get(name) !== 'InnoDB'))
    throw Error(
      'Esquema incompatível ou tabelas não transacionais. Ensaiar as migrações numa cópia restaurada.',
    );
  const columns = await query(
    database,
    "SELECT TABLE_NAME,COLUMN_NAME,CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('tab_usuarios','tab_ativo','tab_atendein','app_teams','app_audit','app_quick_replies')",
  );
  const password = columns.find(
    (column) => column.TABLE_NAME === 'tab_usuarios' && column.COLUMN_NAME === 'senha',
  );
  if (Number(password?.CHARACTER_MAXIMUM_LENGTH) < 255 || !password)
    throw Error('Coluna de senha incompatível. Nenhuma alteração automática foi executada.');
  for (const [table, column] of [
    ['tab_ativo', 'codigo_template'],
    ['tab_atendein', 'work_team_id'],
    ['tab_usuarios', 'work_absent'],
    ['app_teams', 'retired_at'],
    ['app_audit', 'details'],
    ['tab_atendein', 'work_revision'],
    ['app_quick_replies', 'user_id'],
    ['app_quick_replies', 'position'],
    ['app_quick_replies', 'message'],
  ])
    if (!columns.some((entry) => entry.TABLE_NAME === table && entry.COLUMN_NAME === column))
      throw Error('Coluna obrigatória ausente: ' + table + '.' + column);
  const indexes = await query(
    database,
    "SELECT COLUMN_NAME,NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='tab_usuarios' AND INDEX_NAME='uq_users_username' ORDER BY SEQ_IN_INDEX",
  );
  if (
    indexes.length !== 1 ||
    indexes[0].COLUMN_NAME !== 'usuario' ||
    Number(indexes[0].NON_UNIQUE) !== 0
  )
    throw Error('Restrição de unicidade do login incompatível.');
  return { compatible: true, migrations: migrations.map((migration) => migration.filename) };
}
module.exports = { assertCompatible, requiredTables };
