import {DatabaseSync} from 'node:sqlite';

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY, type TEXT NOT NULL, threat TEXT NOT NULL, reason TEXT NOT NULL,
      attachment_name TEXT, attachment BLOB, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
      target TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      code TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_batch ON jobs(batch_id, id);
    CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status, id);
  `);
  if (!db.prepare('PRAGMA table_info(batches)').all().some(column => column.name === 'source')) {
    db.exec("ALTER TABLE batches ADD COLUMN source TEXT NOT NULL DEFAULT 'archived'");
  } else {
    db.exec("UPDATE batches SET source='archived' WHERE source NOT IN ('archived','integration')");
  }
  const now = () => new Date().toISOString();
  function transaction(run) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const touch = (id, date) => db.prepare('UPDATE batches SET updated_at=? WHERE id=?').run(date, id);
  return {
    create(batch) {
      return transaction(() => {
        const date = now();
        const {lastInsertRowid: id} = db.prepare(`
          INSERT INTO batches(type,threat,reason,attachment_name,attachment,created_at,updated_at,source)
          VALUES(?,?,?,?,?,?,?,'integration')
        `).run(batch.type, batch.threat, batch.reason, batch.attachment?.name ?? null,
          batch.attachment?.data ?? null, date, date);
        const insert = db.prepare(`
          INSERT INTO jobs(batch_id,target,status,error,created_at,updated_at) VALUES(?,?,?,?,?,?)
        `);
        for (const job of batch.jobs) {
          insert.run(id, job.target, job.error ? 'Invalid' : 'Pending', job.error, date, date);
        }
        return id;
      });
    },
    history() {
      return db.prepare(`
        SELECT b.id,b.type,b.source,b.created_at,b.updated_at,COUNT(j.id) AS total
        FROM batches b JOIN jobs j ON j.batch_id=b.id GROUP BY b.id ORDER BY b.id DESC
      `).all();
    },
    batch(id) {
      const batch = db.prepare(`
        SELECT id,type,threat,reason,attachment_name,created_at,updated_at,source FROM batches WHERE id=?
      `).get(id);
      if (!batch) return null;
      return {...batch, jobs: db.prepare('SELECT * FROM jobs WHERE batch_id=? ORDER BY id').all(id)};
    },
    claim() {
      return transaction(() => {
        const date = now();
        const job = db.prepare(`
          UPDATE jobs SET status='Processing',attempts=attempts+1,updated_at=?
          WHERE id=(SELECT j.id FROM jobs j JOIN batches b ON b.id=j.batch_id
            WHERE j.status='Pending' AND b.source='integration' ORDER BY j.id LIMIT 1) RETURNING *
        `).get(date);
        if (!job) return null;
        touch(job.batch_id, date);
        const batch = db.prepare(`
          SELECT type,threat,reason,attachment_name,attachment FROM batches WHERE id=?
        `).get(job.batch_id);
        return {job, batch};
      });
    },
    finish(job, result) {
      transaction(() => {
        const date = now();
        db.prepare(`
          UPDATE jobs SET status=?,code=?,error=?,updated_at=? WHERE id=? AND status='Processing'
        `).run(result.status, result.code ?? null, result.error ?? null, date, job.id);
        touch(job.batch_id, date);
      });
    },
    retry(id) {
      return transaction(() => {
        const date = now();
        const job = db.prepare(`
          UPDATE jobs SET status='Pending',error=NULL,code=NULL,updated_at=?
          WHERE id=? AND status='Failed' AND batch_id IN
            (SELECT id FROM batches WHERE source='integration') RETURNING batch_id
        `).get(date, id);
        if (job) touch(job.batch_id, date);
        return job;
      });
    },
    recover() {
      transaction(() => {
        const date = now();
        const interrupted = db.prepare(`
          UPDATE jobs SET status='Unknown',error='Processing was interrupted. Outcome is unknown.',updated_at=?
          WHERE status='Processing' AND batch_id IN
            (SELECT id FROM batches WHERE source='integration') RETURNING batch_id
        `).all(date);
        for (const id of new Set(interrupted.map(job => job.batch_id))) touch(id, date);
      });
    },
    close: () => db.close()
  };
}
