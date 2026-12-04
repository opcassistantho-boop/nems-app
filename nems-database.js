'use strict';

const { X509Certificate } = require('node:crypto');

function normalizeCa(value) {
    const pem = value.replace(/\\r\\n|\\n|\\r/g, '\n');
    const pattern = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g;
    const blocks = [...pem.matchAll(pattern)];
    if (!blocks.length || pem.replace(pattern, '').trim()) {
        throw new Error('NEMS_DATABASE_CA_CERT must contain PEM certificates.');
    }
    return blocks.map(([, body]) => {
        const base64 = body.replace(/\s/g, '');
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) ||
            Buffer.from(base64, 'base64').toString('base64') !== base64) {
            throw new Error('NEMS_DATABASE_CA_CERT contains invalid certificate text.');
        }
        try {
            return new X509Certificate(Buffer.from(base64, 'base64')).toString();
        } catch {
            throw new Error('NEMS_DATABASE_CA_CERT contains an unreadable certificate.');
        }
    }).join('\n');
}

module.exports = function databaseConnectionOptions() {
    const connectionString = process.env.DATABASE_URL;
    const ca = process.env.NEMS_DATABASE_CA_CERT;
    if (ca && connectionString) {
        const url = new URL(connectionString);
        for (const key of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
            url.searchParams.delete(key);
        }
        return { connectionString: url.href, ssl: { ca: normalizeCa(ca), rejectUnauthorized: true } };
    }
    if (process.env.NEMS_AUTH_MODE === 'local') {
        throw new Error('Set NEMS_DATABASE_CA_CERT to the database CA certificate in local Auth mode');
    }
    return { connectionString, ssl: process.env.PGSSL_DISABLE === 'true' ? false : { rejectUnauthorized: false } };
};
