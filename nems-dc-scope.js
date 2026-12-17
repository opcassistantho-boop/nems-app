'use strict';

const locations = Object.freeze(['DC BS', 'DC WAWA', 'DC GS']);
const isDcAccount = user => user?.role === 'AS' && locations.includes(user.store_name);
const readPaths = new Set([
    '/api/me', '/api/dashboard', '/api/stores', '/api/scale/monitoring',
    '/api/scale/task-tracker', '/api/scale/task-tracker/options',
    '/api/scale/employee-history', '/api/store/remarks'
]);

function canAccess(method, path) {
    return (method === 'GET' && readPaths.has(path)) ||
        (method === 'POST' && path === '/api/password/change');
}

function scope(alias) {
    return { sql: `UPPER(TRIM(${alias}.store_name)) = ANY($1::text[])`, args: [locations] };
}

module.exports = { locations, isDcAccount, canAccess, scope };
