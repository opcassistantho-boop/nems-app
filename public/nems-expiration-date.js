'use strict';

(function(root) {
    const min = '2020-01-01';
    const max = '2099-12-31';
    const warning = 'Enter a real expiration date with a four-digit year from 2020 to 2099.';

    function isValid(value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
            value < min || value > max) return false;
        const date = new Date(value + 'T00:00:00Z');
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }

    function expiredDates(values, now = new Date()) {
        const parts = new Intl.DateTimeFormat('en', {
            timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'
        }).formatToParts(now);
        const today = ['year','month','day'].map(type=>parts.find(part=>part.type===type).value).join('-');
        return [...new Set(values.filter(value=>isValid(value) && value < today))];
    }

    function confirmDate(date) {
        const dialog = document.createElement('dialog');
        dialog.setAttribute('aria-label','Confirm expired item');
        dialog.style.cssText = 'width:min(460px,90%);padding:20px';
        dialog.innerHTML = `<form method="dialog">
            <h2>Is this item already expired?</h2>
            <p>Expiration date entered: <strong data-expiry-value></strong></p>
            <div data-expiry-confirm>
                <button value="yes">Yes</button>
                <button type="button" data-expiry-no>No</button>
            </div>
            <div data-expiry-reasons hidden>
                <p>Why did you enter this expiration date?</p>
                <button type="button" data-expiry-reason="missing">No expiration date</button>
                <button type="button" data-expiry-reason="unreadable">Can't find the expiration date</button>
                <button value="correct">I entered the wrong date</button>
            </div>
            <p data-expiry-status role="alert"></p>
            <button data-expiry-back value="back" hidden>Back to entry</button>
        </form>`;
        dialog.querySelector('[data-expiry-value]').textContent = date;
        const prompt = dialog.querySelector('[data-expiry-confirm]');
        const reasons = dialog.querySelector('[data-expiry-reasons]');
        const back = dialog.querySelector('[data-expiry-back]');
        dialog.querySelector('[data-expiry-no]').onclick = ()=>{
            prompt.hidden = true;
            reasons.hidden = false;
            reasons.querySelector('button').focus();
        };
        for (const reason of reasons.querySelectorAll('[data-expiry-reason]')) {
            reason.onclick = ()=>{
                reasons.hidden = true;
                dialog.querySelector('[data-expiry-status]').textContent =
                    'Entry rejected. Verify the actual expiration date before saving this item.';
                back.hidden = false;
                back.focus();
            };
        }
        return new Promise(resolve=>{
            dialog.addEventListener('close',()=>{
                const accepted = dialog.returnValue==='yes';
                dialog.remove();
                resolve(accepted);
            },{once:true});
            document.body.append(dialog);
            dialog.showModal();
        });
    }

    async function confirmExpired(values) {
        for (const date of expiredDates(values)) {
            if (!await confirmDate(date)) return false;
        }
        return true;
    }

    const rule = {isValid,warning,expiredDates,confirmExpired};
    if (typeof module === 'object' && module.exports) module.exports = rule;
    else root.NemsExpirationDate = rule;
})(globalThis);
