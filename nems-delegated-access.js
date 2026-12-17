'use strict';

const ownerEmail = 'opcassistant.ho@cardindogrosir.com';
const normalizeEmail = value => String(value || '').trim().toLowerCase();

module.exports = function registerDelegatedAccess({ app, pool, authenticate }) {
    const isOwner = user => user?.role === 'ADMIN' && normalizeEmail(user.email) === ownerEmail;

    async function permissions(user) {
        if (user.role === 'ADMIN') return { add_users: true, add_stores: true };
        const result = await pool.query(
            `SELECT d.add_users, d.add_stores
             FROM public.nems_delegated_access d
             JOIN public.users u ON LOWER(u.email)=d.account_email AND u.auth_user_id=d.auth_user_id
             WHERE d.account_email=$1 AND u.status='ACTIVE'`,
            [normalizeEmail(user.email)]
        );
        return result.rows[0] || { add_users: false, add_stores: false };
    }

    const requirePermission = permission => async (req, res, next) => {
        try {
            if (!(await permissions(req.user))[permission]) {
                return res.status(403).json({ error: 'This action requires delegated access from OPC.' });
            }
            next();
        } catch (error) {
            console.error('[NEMS delegated access]', error.code || error.name);
            res.status(503).json({ error: 'Could not verify delegated access.' });
        }
    };

    app.get('/api/delegated-access', authenticate, async (req, res) => {
        try {
            res.json({ ...await permissions(req.user), can_manage: isOwner(req.user) });
        } catch (error) {
            res.status(503).json({ error: 'Could not load delegated access.' });
        }
    });

    app.get('/api/delegated-access/locations', authenticate, requirePermission('add_stores'), async (_req, res) => {
        try {
            const { rows } = await pool.query(`
                SELECT p.dc_name
                FROM public.nems_pending_dc_users p
                WHERE NOT EXISTS (
                    SELECT 1 FROM public.stores s WHERE UPPER(TRIM(s.store_name))=p.dc_name
                )
                ORDER BY p.dc_name
            `);
            res.json(rows.map(row => row.dc_name));
        } catch (error) {
            res.status(503).json({ error: 'Could not check DC registration.' });
        }
    });

    app.get('/api/delegated-access/pending-dc-users', authenticate, requirePermission('add_users'), async (_req, res) => {
        try {
            const { rows } = await pool.query(`
                SELECT p.dc_name
                FROM public.nems_pending_dc_users p
                WHERE NOT EXISTS (
                    SELECT 1 FROM public.users u
                    WHERE UPPER(TRIM(u.store_name))=p.dc_name AND u.role='STORE'
                )
                ORDER BY p.dc_name
            `);
            res.json(rows.map(row => row.dc_name));
        } catch (error) {
            res.status(503).json({ error: 'Could not load pending DC users.' });
        }
    });

    app.get('/api/delegated-access/grants', authenticate, async (req, res) => {
        if (!isOwner(req.user)) return res.status(403).json({ error: 'OPC owner access required.' });
        try {
            const { rows } = await pool.query(
                'SELECT account_email, add_users, add_stores FROM public.nems_delegated_access ORDER BY account_email'
            );
            res.json(rows);
        } catch (error) {
            res.status(503).json({ error: 'Could not load granted access.' });
        }
    });

    app.put('/api/delegated-access/grants', authenticate, async (req, res) => {
        if (!isOwner(req.user)) return res.status(403).json({ error: 'OPC owner access required.' });
        const email = normalizeEmail(req.body?.email);
        const { add_users, add_stores } = req.body || {};
        if (!email || typeof add_users !== 'boolean' || typeof add_stores !== 'boolean') {
            return res.status(400).json({ error: 'Enter an account email and select its permissions.' });
        }
        try {
            if (!add_users && !add_stores) {
                await pool.query('DELETE FROM public.nems_delegated_access WHERE account_email=$1', [email]);
                return res.json({ message: 'Delegated access removed.' });
            }
            const result = await pool.query(
                `INSERT INTO public.nems_delegated_access(account_email,auth_user_id,add_users,add_stores)
                 SELECT $1,auth_user_id,$2,$3 FROM public.users
                 WHERE LOWER(email)=$1 AND status='ACTIVE' AND role<>'ADMIN' AND auth_user_id IS NOT NULL
                 ON CONFLICT(account_email) DO UPDATE SET auth_user_id=EXCLUDED.auth_user_id, add_users=EXCLUDED.add_users,
                   add_stores=EXCLUDED.add_stores,changed_at=now() RETURNING account_email`,
                [email, add_users, add_stores]
            );
            if (!result.rowCount) return res.status(404).json({ error: 'Choose an active NEMS account below Admin.' });
            res.json({ message: 'Delegated permissions saved.' });
        } catch (error) {
            console.error('[NEMS delegated grant]', error.code || error.name);
            res.status(503).json({ error: 'Could not save delegated permissions.' });
        }
    });

    return { requirePermission };
};
