import { utils } from './state.js';

const TOAST_STACK_ID = 'escToastStack';
const MAX_VISIBLE_TOASTS = 5;

const TOAST_ICONS = {
    info: 'bi-info-circle-fill',
    success: 'bi-check-circle-fill',
    warning: 'bi-exclamation-triangle-fill',
    error: 'bi-x-circle-fill'
};

function normalizeToastType(type) {
    const raw = String(type || 'info').toLowerCase().trim();
    if (raw === 'danger' || raw === 'error') return 'error';
    if (raw === 'warn' || raw === 'warning') return 'warning';
    if (raw === 'success' || raw === 'ok') return 'success';
    return 'info';
}

function getOrCreateToastStack() {
    let stack = document.getElementById(TOAST_STACK_ID);
    if (!stack) {
        stack = document.createElement('div');
        stack.id = TOAST_STACK_ID;
        stack.className = 'esc-toast-stack';
        stack.setAttribute('aria-live', 'polite');
        stack.setAttribute('aria-relevant', 'additions removals');
        document.body.appendChild(stack);
    }
    return stack;
}

/**
 * Display a sleek, non-blocking, theme-aware stacked toast notification.
 * @param {string} message
 * @param {'info'|'success'|'warning'|'error'|'danger'} [type='info']
 * @param {{ durationMs?: number }} [options]
 */
export function showToast(message, type = 'info', options = {}) {
    const text = String(message ?? '').trim();
    if (!text) return null;

    const normalizedType = normalizeToastType(type);
    const stack = getOrCreateToastStack();

    while (stack.children.length >= MAX_VISIBLE_TOASTS) {
        const oldest = stack.firstElementChild;
        if (!oldest) break;
        oldest.remove();
    }

    const toast = document.createElement('div');
    toast.className = `esc-toast is-${normalizedType}`;
    toast.setAttribute('role', normalizedType === 'error' ? 'alert' : 'status');

    const iconWrap = document.createElement('span');
    iconWrap.className = 'esc-toast-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    const icon = document.createElement('i');
    icon.className = `bi ${TOAST_ICONS[normalizedType]}`;
    iconWrap.appendChild(icon);

    const body = document.createElement('div');
    body.className = 'esc-toast-body';
    body.textContent = text;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'esc-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    const closeIcon = document.createElement('i');
    closeIcon.className = 'bi bi-x-lg';
    closeIcon.setAttribute('aria-hidden', 'true');
    closeBtn.appendChild(closeIcon);

    toast.append(iconWrap, body, closeBtn);
    stack.appendChild(toast);

    const defaultDuration = normalizedType === 'error' || text.length > 110 ? 5200 : 4000;
    const durationMs = typeof options.durationMs === 'number' && options.durationMs >= 0
        ? options.durationMs
        : defaultDuration;

    let dismissTimer = null;
    let closed = false;

    const dismiss = () => {
        if (closed) return;
        closed = true;
        if (dismissTimer) {
            clearTimeout(dismissTimer);
            dismissTimer = null;
        }
        toast.classList.add('is-leaving');
        window.setTimeout(() => {
            toast.remove();
        }, 200);
    };

    const scheduleDismiss = () => {
        if (durationMs === 0 || closed) return;
        if (dismissTimer) clearTimeout(dismissTimer);
        dismissTimer = window.setTimeout(dismiss, durationMs);
    };

    closeBtn.addEventListener('click', dismiss);
    toast.addEventListener('mouseenter', () => {
        if (dismissTimer) {
            clearTimeout(dismissTimer);
            dismissTimer = null;
        }
    });
    toast.addEventListener('mouseleave', scheduleDismiss);
    toast.addEventListener('focusin', () => {
        if (dismissTimer) {
            clearTimeout(dismissTimer);
            dismissTimer = null;
        }
    });
    toast.addEventListener('focusout', scheduleDismiss);

    requestAnimationFrame(() => {
        toast.classList.add('is-visible');
    });
    scheduleDismiss();

    return { dismiss, element: toast };
}

// =============================================================================
// Shared Accessible Backdrop-Blurred Modal Infrastructure
// =============================================================================

function getFocusableElements(container) {
    return Array.from(
        container.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
    ).filter((el) => {
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
    });
}

function mountDialog({ title, subtitle = '', size = 'sm', closeOnBackdrop = true, onCancel }) {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const backdrop = document.createElement('div');
    backdrop.className = 'esc-dialog-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('div');
    dialog.className = `esc-dialog-card esc-dialog-${size}`;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const titleId = `escDialogTitle_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    dialog.setAttribute('aria-labelledby', titleId);

    const header = document.createElement('div');
    header.className = 'esc-dialog-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'esc-dialog-title-wrap';

    const heading = document.createElement('h5');
    heading.className = 'esc-dialog-title';
    heading.id = titleId;
    heading.textContent = title || 'Notice';
    titleWrap.appendChild(heading);

    if (subtitle) {
        const subEl = document.createElement('div');
        subEl.className = 'esc-dialog-subtitle';
        subEl.textContent = subtitle;
        titleWrap.appendChild(subEl);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'esc-dialog-close';
    closeBtn.setAttribute('aria-label', 'Close dialog');
    const closeIcon = document.createElement('i');
    closeIcon.className = 'bi bi-x-lg';
    closeIcon.setAttribute('aria-hidden', 'true');
    closeBtn.appendChild(closeIcon);

    header.append(titleWrap, closeBtn);

    const body = document.createElement('div');
    body.className = 'esc-dialog-body';

    const footer = document.createElement('div');
    footer.className = 'esc-dialog-footer';

    dialog.append(header, body, footer);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    let destroyed = false;

    const onKeyDown = (e) => {
        if (destroyed) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel?.();
            return;
        }
        if (e.key === 'Tab') {
            const focusables = getFocusableElements(dialog);
            if (focusables.length === 0) {
                e.preventDefault();
                return;
            }
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey) {
                if (document.activeElement === first || !dialog.contains(document.activeElement)) {
                    e.preventDefault();
                    last.focus();
                }
            } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
                e.preventDefault();
                first.focus();
            }
        }
    };

    document.addEventListener('keydown', onKeyDown, true);

    closeBtn.addEventListener('click', () => onCancel?.());

    if (closeOnBackdrop) {
        backdrop.addEventListener('mousedown', (e) => {
            if (e.target === backdrop) {
                onCancel?.();
            }
        });
    }

    requestAnimationFrame(() => {
        backdrop.classList.add('is-open');
    });

    const destroy = () => {
        if (destroyed) return;
        destroyed = true;
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.classList.remove('is-open');
        window.setTimeout(() => {
            backdrop.remove();
            if (previousFocus && document.contains(previousFocus)) {
                try {
                    previousFocus.focus({ preventScroll: true });
                } catch {
                    // Ignore focus restoration errors
                }
            }
        }, 140);
    };

    return { backdrop, dialog, body, footer, destroy };
}

/**
 * Themed confirmation modal replacing native browser confirm dialogs.
 * @param {{ title?: string, message: string, confirmText?: string, cancelText?: string, danger?: boolean }} options
 * @returns {Promise<boolean>}
 */
export function showConfirm({
    title = 'Confirm Action',
    message = '',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    danger = false
} = {}) {
    return new Promise((resolve) => {
        let settled = false;
        let dialogHandle = null;

        const finish = (result) => {
            if (settled) return;
            settled = true;
            document.removeEventListener('keydown', onEnterConfirm, true);
            dialogHandle?.destroy();
            resolve(Boolean(result));
        };

        dialogHandle = mountDialog({
            title,
            size: 'sm',
            onCancel: () => finish(false)
        });

        const msgEl = document.createElement('p');
        msgEl.className = 'esc-dialog-message';
        msgEl.textContent = String(message || '');
        dialogHandle.body.appendChild(msgEl);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-outline-secondary btn-sm esc-dialog-btn';
        cancelBtn.textContent = cancelText;
        cancelBtn.addEventListener('click', () => finish(false));

        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm esc-dialog-btn`;
        confirmBtn.textContent = confirmText;
        confirmBtn.addEventListener('click', () => finish(true));

        dialogHandle.footer.append(cancelBtn, confirmBtn);

        const onEnterConfirm = (e) => {
            if (settled || e.key !== 'Enter') return;
            const active = document.activeElement;
            if (active === cancelBtn || active?.classList.contains('esc-dialog-close')) return;
            e.preventDefault();
            e.stopPropagation();
            finish(true);
        };
        document.addEventListener('keydown', onEnterConfirm, true);

        requestAnimationFrame(() => {
            (danger ? cancelBtn : confirmBtn).focus();
        });
    });
}

/**
 * Themed prompt / copyable-value modal replacing native browser prompt dialogs.
 * @param {{
 *   title?: string,
 *   message?: string,
 *   placeholder?: string,
 *   defaultValue?: string,
 *   confirmText?: string,
 *   cancelText?: string,
 *   multiline?: boolean,
 *   readOnly?: boolean
 * }} options
 * @returns {Promise<string|null>}
 */
export function showPrompt({
    title = 'Enter Value',
    message = '',
    placeholder = '',
    defaultValue = '',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    multiline = false,
    readOnly = false
} = {}) {
    return new Promise((resolve) => {
        let settled = false;
        let dialogHandle = null;

        const finish = (value) => {
            if (settled) return;
            settled = true;
            dialogHandle?.destroy();
            resolve(value);
        };

        dialogHandle = mountDialog({
            title,
            size: multiline ? 'md' : 'sm',
            onCancel: () => finish(null)
        });

        if (message) {
            const msgEl = document.createElement('p');
            msgEl.className = 'esc-dialog-message';
            msgEl.textContent = String(message);
            dialogHandle.body.appendChild(msgEl);
        }

        const input = document.createElement(multiline ? 'textarea' : 'input');
        input.className = `form-control esc-dialog-input${readOnly ? ' is-readonly' : ''}`;
        if (!multiline) {
            input.type = 'text';
        } else {
            input.rows = 5;
        }
        input.placeholder = placeholder || '';
        input.value = String(defaultValue ?? '');
        if (readOnly) {
            input.readOnly = true;
            input.setAttribute('aria-readonly', 'true');
            input.addEventListener('focus', () => input.select());
        }
        dialogHandle.body.appendChild(input);

        if (readOnly) {
            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'btn btn-outline-primary btn-sm esc-dialog-btn';
            copyBtn.innerHTML = '<i class="bi bi-clipboard me-1" aria-hidden="true"></i>Copy';
            copyBtn.addEventListener('click', async () => {
                let copied = false;
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(input.value);
                        copied = true;
                    }
                } catch {
                    copied = false;
                }
                if (!copied) {
                    input.focus();
                    input.select();
                    try {
                        copied = document.execCommand('copy');
                    } catch {
                        copied = false;
                    }
                }
                if (copied) {
                    copyBtn.innerHTML = '<i class="bi bi-check2 me-1" aria-hidden="true"></i>Copied!';
                    showToast('Copied to clipboard!', 'success');
                } else {
                    input.focus();
                    input.select();
                    showToast('Selected — press Ctrl+C / Cmd+C to copy.', 'info');
                }
            });

            const doneBtn = document.createElement('button');
            doneBtn.type = 'button';
            doneBtn.className = 'btn btn-primary btn-sm esc-dialog-btn';
            doneBtn.textContent = confirmText === 'Confirm' ? 'Done' : confirmText;
            doneBtn.addEventListener('click', () => finish(input.value));

            dialogHandle.footer.append(copyBtn, doneBtn);

            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !multiline) {
                    e.preventDefault();
                    finish(input.value);
                }
            });

            requestAnimationFrame(() => {
                input.focus();
                input.select();
            });
            return;
        }

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-outline-secondary btn-sm esc-dialog-btn';
        cancelBtn.textContent = cancelText;
        cancelBtn.addEventListener('click', () => finish(null));

        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'btn btn-primary btn-sm esc-dialog-btn';
        confirmBtn.textContent = confirmText;
        confirmBtn.addEventListener('click', () => finish(input.value));

        dialogHandle.footer.append(cancelBtn, confirmBtn);

        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                finish(input.value);
            }
        });

        requestAnimationFrame(() => {
            input.focus();
            input.select();
        });
    });
}

/**
 * Searchable country picker modal with live filter, country flags, and keyboard navigation.
 * Used for Big 5 + Host and Classic 37 presets instead of typing a country name in a native dialog.
 * @param {{
 *   title?: string,
 *   message?: string,
 *   countries: string[],
 *   defaultCountry?: string,
 *   confirmText?: string,
 *   cancelText?: string
 * }} options
 * @returns {Promise<string|null>}
 */
export function showCountryPicker({
    title = 'Select Host Country',
    message = 'Choose the host country (auto-qualified for the Grand Final).',
    countries = [],
    defaultCountry = 'Switzerland',
    confirmText = 'Select Host',
    cancelText = 'Cancel'
} = {}) {
    return new Promise((resolve) => {
        const cleanCountries = Array.from(new Set((countries || []).filter(Boolean)))
            .sort((a, b) => a.localeCompare(b));

        let settled = false;
        let dialogHandle = null;

        const finish = (country) => {
            if (settled) return;
            settled = true;
            dialogHandle?.destroy();
            resolve(country);
        };

        dialogHandle = mountDialog({
            title,
            size: 'md',
            onCancel: () => finish(null)
        });

        if (message) {
            const msgEl = document.createElement('p');
            msgEl.className = 'esc-dialog-message';
            msgEl.textContent = String(message);
            dialogHandle.body.appendChild(msgEl);
        }

        const searchWrap = document.createElement('div');
        searchWrap.className = 'esc-country-search-wrap';

        const searchIcon = document.createElement('i');
        searchIcon.className = 'bi bi-search esc-country-search-icon';
        searchIcon.setAttribute('aria-hidden', 'true');

        const searchInput = document.createElement('input');
        searchInput.type = 'search';
        searchInput.id = 'escCountryPickerSearch';
        searchInput.className = 'form-control esc-country-search-input';
        searchInput.placeholder = 'Search countries...';
        searchInput.setAttribute('aria-label', 'Search host country');
        searchInput.setAttribute('autocomplete', 'off');

        searchWrap.append(searchIcon, searchInput);

        const listEl = document.createElement('div');
        listEl.className = 'esc-country-picker-list';
        listEl.setAttribute('role', 'listbox');
        listEl.setAttribute('aria-label', 'Available countries');

        dialogHandle.body.append(searchWrap, listEl);

        const defaultMatch = cleanCountries.find(
            (c) => c.toLowerCase() === String(defaultCountry || '').toLowerCase()
        ) || cleanCountries[0] || null;

        let filtered = [...cleanCountries];
        let activeIndex = defaultMatch ? Math.max(0, filtered.indexOf(defaultMatch)) : 0;

        const renderList = (scrollActiveIntoView = false) => {
            listEl.innerHTML = '';
            if (filtered.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'esc-country-picker-empty';
                empty.textContent = 'No matching countries found.';
                listEl.appendChild(empty);
                confirmBtn.disabled = true;
                return;
            }

            confirmBtn.disabled = false;
            if (activeIndex < 0) activeIndex = 0;
            if (activeIndex >= filtered.length) activeIndex = filtered.length - 1;

            const frag = document.createDocumentFragment();
            filtered.forEach((country, idx) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = `esc-country-picker-item${idx === activeIndex ? ' is-active' : ''}`;
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', idx === activeIndex ? 'true' : 'false');
                item.dataset.country = country;

                const left = document.createElement('span');
                left.className = 'esc-country-picker-item-main';

                const rawCode = utils.getCountryCode ? utils.getCountryCode(country) : 'unknown';
                const safeCode = utils.sanitizeCssIdent ? utils.sanitizeCssIdent(String(rawCode || 'unknown').toLowerCase()) : 'unknown';
                const flag = document.createElement('span');
                flag.className = `flag-icon flag-icon-${safeCode}`;
                flag.setAttribute('aria-hidden', 'true');

                const label = document.createElement('span');
                label.className = 'esc-country-picker-name';
                label.textContent = country;

                left.append(flag, label);
                item.appendChild(left);

                if (defaultMatch && country === defaultMatch) {
                    const tag = document.createElement('span');
                    tag.className = 'esc-country-picker-tag';
                    tag.textContent = 'Default';
                    item.appendChild(tag);
                }

                item.addEventListener('mouseenter', () => {
                    if (activeIndex === idx) return;
                    const prev = listEl.querySelector('.esc-country-picker-item.is-active');
                    if (prev) {
                        prev.classList.remove('is-active');
                        prev.setAttribute('aria-selected', 'false');
                    }
                    activeIndex = idx;
                    item.classList.add('is-active');
                    item.setAttribute('aria-selected', 'true');
                });

                item.addEventListener('click', () => finish(country));

                frag.appendChild(item);
            });

            listEl.appendChild(frag);

            if (scrollActiveIntoView) {
                const activeEl = listEl.querySelector('.esc-country-picker-item.is-active');
                if (activeEl) {
                    activeEl.scrollIntoView({ block: 'nearest' });
                }
            }
        };

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-outline-secondary btn-sm esc-dialog-btn';
        cancelBtn.textContent = cancelText;
        cancelBtn.addEventListener('click', () => finish(null));

        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'btn btn-primary btn-sm esc-dialog-btn';
        confirmBtn.textContent = confirmText;
        confirmBtn.addEventListener('click', () => {
            const chosen = filtered[activeIndex];
            if (chosen) finish(chosen);
        });

        dialogHandle.footer.append(cancelBtn, confirmBtn);

        searchInput.addEventListener('input', () => {
            const q = searchInput.value.trim().toLowerCase();
            filtered = q
                ? cleanCountries.filter((c) => c.toLowerCase().includes(q))
                : [...cleanCountries];
            if (!q && defaultMatch) {
                activeIndex = Math.max(0, filtered.indexOf(defaultMatch));
            } else {
                activeIndex = 0;
            }
            renderList(true);
        });

        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (filtered.length > 0) {
                    activeIndex = (activeIndex + 1) % filtered.length;
                    renderList(true);
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (filtered.length > 0) {
                    activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
                    renderList(true);
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const chosen = filtered[activeIndex];
                if (chosen) finish(chosen);
            }
        });

        renderList(true);

        requestAnimationFrame(() => {
            searchInput.focus();
            const activeEl = listEl.querySelector('.esc-country-picker-item.is-active');
            if (activeEl) {
                activeEl.scrollIntoView({ block: 'center' });
            }
        });
    });
}

window.ESC = Object.assign(window.ESC || {}, {
    dialogs: {
        showToast,
        showConfirm,
        showPrompt,
        showCountryPicker
    }
});
