'use strict';

// A write to the lock row serializes the protected work in the same transaction.
async function initialize(pool) {
    await pool.query(`CREATE TABLE IF NOT EXISTS public.nems_transaction_locks (
        lock_key text PRIMARY KEY, version bigint NOT NULL DEFAULT 0
    )`);
    await pool.query(`INSERT INTO public.nems_transaction_locks(lock_key)
        VALUES ('meeting-reports'), ('overdue-worker')
        ON CONFLICT (lock_key) DO NOTHING`);
}

async function acquire(client, key) {
    await client.query(`INSERT INTO public.nems_transaction_locks(lock_key)
        VALUES ($1)
        ON CONFLICT (lock_key) DO UPDATE
        SET version = nems_transaction_locks.version + 1`, [key]);
}

async function tryAcquire(client, key) {
    const result = await client.query(`SELECT lock_key FROM public.nems_transaction_locks
        WHERE lock_key = $1 FOR UPDATE SKIP LOCKED`, [key]);
    if (!result.rowCount) return false;
    await client.query(`UPDATE public.nems_transaction_locks SET version = version + 1
        WHERE lock_key = $1`, [key]);
    return true;
}

module.exports = { initialize, acquire, tryAcquire };
