'use strict';

document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;

    const field = event.target.closest?.('input[data-entry-column]');
    const grid = field?.closest('[data-entry-grid]');
    const row = field?.closest('[data-entry-row]');
    if (!grid || !row) {
        const choices = event.target.closest?.('[data-keyboard-choices]');
        if (choices && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
            const buttons = [...choices.querySelectorAll('button:not(:disabled)')];
            const index = buttons.indexOf(event.target);
            if (index >= 0) {
                event.preventDefault();
                const direction = event.key === 'ArrowLeft' ? -1 : 1;
                buttons[(index + direction + buttons.length) % buttons.length].focus();
            }
        }
        return;
    }

    const rows = [...grid.querySelectorAll('[data-entry-row]')];
    const fieldsFor = entry => [...entry.querySelectorAll('input[data-entry-column]')]
        .filter(input => !input.matches(':disabled,[readonly]') && input.getClientRects().length);
    const fields = fieldsFor(row);
    let next;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        for (let index = rows.indexOf(row) + direction; rows[index] && !next; index += direction) {
            next = fieldsFor(rows[index]).find(input => input.dataset.entryColumn === field.dataset.entryColumn);
        }
    } else if (event.key === 'Enter') {
        next = fields[fields.indexOf(field) + 1];
        for (let index = rows.indexOf(row) + 1; rows[index] && !next; index++) {
            next = fieldsFor(rows[index])[0];
        }
    } else {
        next = fields[fields.indexOf(field) + (event.key === 'ArrowLeft' ? -1 : 1)];
    }

    // Keep the arrows from changing a quantity or a date when a grid edge is reached.
    event.preventDefault();
    if (next) next.focus();
});
