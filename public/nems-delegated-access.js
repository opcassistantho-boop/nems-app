(() => {
    const nav = document.getElementById('navigation');
    const launch = document.createElement('button');
    launch.type = 'button';
    launch.textContent = 'Account and Store Setup';
    launch.hidden = true;
    nav.appendChild(launch);

    let checkNumber = 0;
    async function updateButton() {
        const check = ++checkNumber;
        const email = currentUser?.email;
        launch.hidden = true;
        if (!email) return;
        try {
            const access = await api('/api/delegated-access');
            if (check === checkNumber && currentUser?.email === email) {
                launch.hidden = !access.add_users && !access.add_stores && !access.can_manage;
            }
        } catch (error) {
            if (check === checkNumber) launch.hidden = true;
        }
    }

    async function showPendingDcUsers() {
        if (currentUser?.role !== 'ADMIN') return;
        const email = currentUser.email;
        const page = document.getElementById('page-users');
        const count = document.getElementById('nemsUserCount');
        if (!page || !count) return;
        let section = page.querySelector('[data-pending-dc-users]');
        if (!section) {
            section = document.createElement('section');
            section.dataset.pendingDcUsers = '';
            const title = document.createElement('h3');
            title.textContent = 'Pending DC users';
            const list = document.createElement('ul');
            section.append(title, list);
            count.after(section);
        }
        const list = section.querySelector('ul');
        try {
            const names = await api('/api/delegated-access/pending-dc-users');
            if (currentUser?.email !== email) return;
            list.replaceChildren(...names.map(name => {
                const item = document.createElement('li');
                item.textContent = name + ' — AS-style DC access · Pending login setup';
                return item;
            }));
            section.hidden = names.length === 0;
        } catch (error) {
            if (currentUser?.email !== email) return;
            const item = document.createElement('li');
            item.textContent = error.message;
            list.replaceChildren(item);
        }
    }

    const originalShowPage = showPage;
    showPage = function (...args) {
        const result = originalShowPage.apply(this, args);
        void updateButton();
        if (args[0] === 'users') void showPendingDcUsers();
        return result;
    };

    launch.onclick = async () => {
        const accountEmail = currentUser?.email;
        if (!accountEmail) return;
        let access;
        try {
            access = await api('/api/delegated-access');
        } catch (error) {
            showMessage(error.message, true);
            return;
        }
        if (currentUser?.email !== accountEmail || (!access.add_users && !access.add_stores)) return;

        const dialog = document.createElement('dialog');
        dialog.style.cssText = 'width:min(650px,90vw);max-height:85vh;overflow:auto;padding:22px';
        dialog.innerHTML = `
            <h2>Account and Store Setup</h2>
            <p data-status role="status"></p>
            ${access.can_manage ? `<form data-grants>
                <h3>Custom Access</h3>
                <label>Existing grants <select name="existing"><option value="">Choose an existing grant</option></select></label>
                <label>NEMS account email <input name="email" type="email" required></label>
                <label><input name="add_users" type="checkbox"> Add Users</label>
                <label><input name="add_stores" type="checkbox"> Add Stores</label>
                <p>Clear both permissions and save to remove delegated access.</p>
                <button>Save permissions</button>
            </form>` : ''}
            ${access.add_stores ? `<form data-store>
                <h3>Add store or DC</h3>
                <label>DCs awaiting registration <select name="pending"><option value="">Choose a DC if applicable</option></select></label>
                <label>Location name <input name="store_name" maxlength="255" required></label>
                <label>Location email <input name="store_email" type="email" maxlength="255" required></label>
                <button>Register location</button>
            </form>` : ''}
            ${access.add_users ? `<form data-user>
                <h3>Add Store user</h3>
                <label>Location <select name="store_id" required><option value="">Choose a location</option></select></label>
                <label>Full name <input name="full_name" maxlength="255" required></label>
                <label>Registered location email <input name="email" type="email" required maxlength="255"></label>
                <p>Admin approval is required before the new account can sign in.</p>
                <button>Create Store account</button>
            </form>` : ''}
            <button type="button" data-close>Close</button>`;
        document.body.appendChild(dialog);
        const status = dialog.querySelector('[data-status]');
        const store = dialog.querySelector('[data-store]');
        const user = dialog.querySelector('[data-user]');
        const grants = dialog.querySelector('[data-grants]');
        const fillOptions = (select, rows, label) => {
            const selected = select.value;
            select.replaceChildren(new Option(label, ''), ...rows.map(([id, text]) => new Option(text, id)));
            select.value = rows.some(([id]) => String(id) === selected) ? selected : '';
        };
        async function refreshLocations() {
            if (store) {
                const pending = await api('/api/delegated-access/locations');
                fillOptions(store.elements.pending, pending.map(name => [name, name]), 'Choose a DC if applicable');
            }
            if (user) {
                const locations = await api('/api/delegated-access/user-locations');
                fillOptions(user.elements.store_id, locations.map(row => [row.store_id, row.store_name]), 'Choose a location');
            }
        }
        async function refreshGrants() {
            if (!grants) return;
            const rows = await api('/api/delegated-access/grants');
            fillOptions(grants.elements.existing, rows.map(row => [row.account_email, row.account_email]), 'Choose an existing grant');
            grants.elements.existing.onchange = () => {
                const entry = rows.find(row => row.account_email === grants.elements.existing.value);
                if (!entry) return;
                grants.elements.email.value = entry.account_email;
                grants.elements.add_users.checked = entry.add_users;
                grants.elements.add_stores.checked = entry.add_stores;
            };
        }
        function bind(form, url, method, payload, refresh) {
            if (!form) return;
            form.onsubmit = async event => {
                event.preventDefault();
                if (currentUser?.email !== accountEmail) return;
                const button = form.querySelector('button');
                button.disabled = true;
                status.textContent = '';
                try {
                    const result = await api(url, { method, body: JSON.stringify(payload(form.elements)) });
                    status.textContent = result.message || 'Saved.';
                    form.reset();
                    try { await refresh(); } catch (error) {
                        status.textContent += ' Close and reopen this window to refresh the list.';
                    }
                } catch (error) {
                    status.textContent = error.message;
                } finally {
                    button.disabled = false;
                }
            };
        }
        if (store) store.elements.pending.onchange = () => {
            if (store.elements.pending.value) store.elements.store_name.value = store.elements.pending.value;
        };
        bind(grants, '/api/delegated-access/grants', 'PUT', e => ({
            email: e.email.value, add_users: e.add_users.checked, add_stores: e.add_stores.checked
        }), refreshGrants);
        bind(store, '/api/admin/stores', 'POST', e => ({
            store_name: e.store_name.value, store_email: e.store_email.value
        }), refreshLocations);
        bind(user, '/api/admin/users', 'POST', e => ({
            store_id: Number(e.store_id.value), full_name: e.full_name.value, email: e.email.value, role: 'STORE',
            password: Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('')
        }), refreshLocations);
        dialog.querySelector('[data-close]').onclick = () => dialog.close();
        dialog.addEventListener('close', () => { dialog.remove(); launch.focus(); }, { once: true });
        dialog.showModal();
        try { await Promise.all([refreshLocations(), refreshGrants()]); }
        catch (error) { status.textContent = error.message; }
    };
    void updateButton();
})();
