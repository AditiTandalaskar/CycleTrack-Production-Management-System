/**
 * Break-glass recovery for the Plant Owner account.
 *
 * Staff passwords are reset inside the app (supervisors reset operators, the
 * owner resets everyone else). Nobody can reset the owner from the web page.
 * If the owner forgets their password, someone with access to the computer
 * that runs CycleTrack (and its .env file) runs:
 *
 *   npm run reset-owner-password              (when there is one owner account)
 *   npm run reset-owner-password -- owner01   (to choose the account)
 *
 * It sets a new starting password, forces a change at the next sign-in and
 * writes the reset to the audit log.
 */
import 'dotenv/config';
import { createInterface } from 'node:readline';
import { hashPassword, validateNewPassword } from '../server/auth.ts';
import { getPool } from '../server/db.ts';

interface OwnerRow {
  id: number;
  username: string;
  full_name: string;
}

/** Asks questions on one console, without showing what is typed. */
function createHiddenPrompt() {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  const internals = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
  let muted = false;
  internals._writeToOutput = (s: string) => {
    if (!muted) internals.output.write(s);
    else if (s.includes('\n') || s.includes('\r')) internals.output.write('\n');
  };
  const lines: string[] = [];
  const waiting: Array<(line: string) => void> = [];
  rl.on('line', (line) => {
    const next = waiting.shift();
    if (next) next(line);
    else lines.push(line);
  });
  return {
    ask(question: string): Promise<string> {
      muted = false;
      internals.output.write(question);
      muted = true;
      const buffered = lines.shift();
      if (buffered !== undefined) return Promise.resolve(buffered);
      return new Promise((resolve) => waiting.push(resolve));
    },
    close() {
      rl.close();
    },
  };
}

async function main(): Promise<void> {
  const pool = getPool();
  const wanted = process.argv[2]?.trim().toLowerCase();
  const [rows] = await pool.query(
    `SELECT u.id, u.username, u.full_name
     FROM users u JOIN roles r ON r.id = u.role_id
     WHERE r.role_key = 'owner' ${wanted ? 'AND LOWER(u.username) = ?' : ''}
     ORDER BY u.id`,
    wanted ? [wanted] : []
  );
  const owners = rows as OwnerRow[];

  if (owners.length === 0) {
    console.error(wanted ? `No owner account named "${wanted}".` : 'No owner account found.');
    process.exitCode = 1;
    return;
  }
  if (owners.length > 1) {
    console.error('There is more than one owner account. Choose one:');
    for (const o of owners) console.error(`  npm run reset-owner-password -- ${o.username}   (${o.full_name})`);
    process.exitCode = 1;
    return;
  }

  const owner = owners[0];
  console.log(`Resetting the password of ${owner.full_name} (${owner.username}).`);
  const prompt = createHiddenPrompt();
  const password = await prompt.ask('New starting password: ');
  const confirm = await prompt.ask('Type it again: ');
  prompt.close();
  if (!process.stdin.isTTY) console.log('');

  if (password !== confirm) {
    console.error('The two passwords do not match. Nothing was changed.');
    process.exitCode = 1;
    return;
  }
  const policyError = validateNewPassword(password);
  if (policyError) {
    console.error(`${policyError} Nothing was changed.`);
    process.exitCode = 1;
    return;
  }

  await pool.query('UPDATE users SET password_hash = ?, must_change_password = 1, is_active = 1 WHERE id = ?', [
    hashPassword(password),
    owner.id,
  ]);
  await pool.query(
    `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
     VALUES ('user', ?, 'OWNER_PASSWORD_RECOVERED', ?, NULL, NULL,
             'Owner password reset with the recovery script on the server computer.')`,
    [owner.id, owner.id]
  );
  console.log('Done. Sign in with the new starting password; you will be asked to choose your own.');
}

main()
  .catch((err) => {
    console.error('Recovery failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await getPool().end().catch(() => undefined);
  });
